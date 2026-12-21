import type { Query } from "./db-projections.ts";
import type { Business, Data } from "../shared.ts";
import { blank } from "./business.ts";
export const schemas = {
  clients:
    "id text,name text NOT NULL,active boolean,tax_id text,alias text,email text,phone text,postal text,address text,city text,uf text,contact text,registration text,terms integer,rev integer NOT NULL",
  sales:
    "id text,client text NOT NULL,at text NOT NULL,due text NOT NULL,warehouse text NOT NULL,status text NOT NULL,rev integer NOT NULL",
  sale_lines:
    "id text,sale text NOT NULL,sku text NOT NULL,qty integer NOT NULL CHECK(qty>0),cents bigint NOT NULL CHECK(cents>0)",
  collections:
    "id text,sale text NOT NULL,ref text NOT NULL,at text NOT NULL,cents bigint NOT NULL CHECK(cents>0)",
  budgets:
    "id text,name text NOT NULL,month text NOT NULL,cents bigint NOT NULL CHECK(cents>0),rev integer NOT NULL",
  expenses:
    "id text,budget text NOT NULL,label text NOT NULL,at text NOT NULL,cents bigint NOT NULL CHECK(cents>0)",
  seen: "id text,who_id text NOT NULL,notice text NOT NULL",
};
type Name = keyof typeof schemas;
const names = Object.keys(schemas) as Name[],
  key = "zone,company,branch",
  scope = "zone=$1 AND company=$2 AND branch=$3";
const parent: Partial<Record<Name, [string, string]>> = {
  sales: ["client", "clients"],
  sale_lines: ["sale", "sales"],
  collections: ["sale", "sales"],
  expenses: ["budget", "budgets"],
};
export const commercialTables = names.map((k) => "edy_" + k + "_v1");
export function commercialSchema(prefix: string, policies: string) {
  const statements = names.flatMap((n, i) => {
    const table = commercialTables[i],
      link = parent[n];
    return [
      `CREATE TABLE IF NOT EXISTS ${table} (${prefix},pos integer NOT NULL,${schemas[n]},PRIMARY KEY(${key},id),FOREIGN KEY(${key}) REFERENCES edy_branch_v1(${key})${link ? ", FOREIGN KEY(" + key + "," + link[0] + ") REFERENCES edy_" + link[1] + "_v1(" + key + ",id)" : ""})`,
      `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
      `ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`,
      `DROP POLICY IF EXISTS edy_scope ON ${table}`,
      `CREATE POLICY edy_scope ON ${table} USING (${policies}) WITH CHECK (${policies})`,
    ];
  });
  statements.push(
    "CREATE UNIQUE INDEX IF NOT EXISTS edy_collect_once ON edy_collections_v1(zone,company,branch,ref)",
    "CREATE UNIQUE INDEX IF NOT EXISTS edy_client_tax ON edy_clients_v1(zone,company,branch,tax_id)",
    "CREATE UNIQUE INDEX IF NOT EXISTS edy_budget_month ON edy_budgets_v1(zone,company,branch,lower(name),month)",
  );
  return {
    version: 6,
    name: "clientes, vendas, itens, recebimentos, orçamentos e despesas",
    statements,
    local: [
      "GRANT SELECT,INSERT,UPDATE,DELETE ON " +
        commercialTables.join(",") +
        " TO edy_local_app",
    ],
  };
}
export async function saveBusiness(
  q: Query,
  ids: string[],
  b: Business | undefined,
  reset = false,
) {
  if (reset)
    for (const table of [...commercialTables].reverse())
      await q("DELETE FROM " + table + " WHERE " + scope, ids);
  if (!b) return;
  const sets: Record<Name, object[]> = {
    clients: b.customers.map((c) => ({ ...c, tax_id: c.taxId })),
    sales: b.sales,
    sale_lines: b.sales.flatMap((s) =>
      s.lines.map((l, i) => ({ ...l, id: s.id + "-" + i, sale: s.id })),
    ),
    collections: b.sales.flatMap((s) =>
      s.payments.map((p) => ({ ...p, sale: s.id })),
    ),
    budgets: b.budgets,
    expenses: b.budgets.flatMap((b) =>
      b.expenses.map((e) => ({ ...e, budget: b.id })),
    ),
    seen: b.seen.map((n) => ({
      id: JSON.stringify([n.who, n.id]),
      who_id: n.who,
      notice: n.id,
    })),
  };
  for (const n of names) {
    if (!sets[n].length) continue;
    const fields =
      "pos integer," +
      schemas[n]
        .split(",")
        .map((f) => f.split(" ").slice(0, 2).join(" "))
        .join(",");
    const cols = fields.split(",").map((f) => f.split(" ")[0]);
    const sql = `INSERT INTO edy_${n}_v1 AS old (${key},${cols.join(",")}) SELECT $1,$2,$3,${cols.join(",")} FROM jsonb_to_recordset($4::jsonb) AS rows(${fields}) ON CONFLICT (${key},id) DO UPDATE SET ${cols
      .filter((k) => k !== "id")
      .map((k) => k + "=EXCLUDED." + k)
      .join(",")} WHERE old IS DISTINCT FROM EXCLUDED`;
    await q(sql, [
      ...ids,
      JSON.stringify(sets[n].map((r, pos) => ({ ...r, pos }))),
    ]);
  }
}
export async function loadBusiness(q: Query, ids: string[], d: Data) {
  if (
    !(await q("SELECT to_regclass('edy_clients_v1') IS NOT NULL AS present"))
      .rows[0].present
  )
    return;
  const b = (d.business = blank());
  const sql =
    names
      .map(
        (n) =>
          `SELECT '${n}' kind,pos,to_jsonb(t)-'zone'-'company'-'branch'-'pos' doc FROM edy_${n}_v1 t WHERE ${scope}`,
      )
      .join(" UNION ALL ") + " ORDER BY pos";
  const { rows } = await q(sql, ids);
  for (const { kind, doc } of rows) {
    if (kind === "clients") {
      const { tax_id, ...c } = doc;
      for (const k of Object.keys(c)) if (c[k] === null) delete c[k];
      b.customers.push({ ...c, ...(tax_id ? { taxId: tax_id } : {}) });
    }
    if (kind === "sales") b.sales.push({ ...doc, lines: [], payments: [] });
    if (kind === "budgets") b.budgets.push({ ...doc, expenses: [] });
    if (kind === "seen") b.seen.push({ who: doc.who_id, id: doc.notice });
  }
  const sales = new Map(b.sales.map((s) => [s.id, s])),
    budgets = new Map(b.budgets.map((s) => [s.id, s]));
  for (const { kind, doc } of rows) {
    const { sale, budget, ...row } = doc;
    if (kind === "sale_lines")
      sales
        .get(sale)!
        .lines.push({ sku: doc.sku, qty: doc.qty, cents: doc.cents });
    if (kind === "collections") sales.get(sale)!.payments.push(row);
    if (kind === "expenses") budgets.get(budget)!.expenses.push(row);
  }
}

import type { Query } from "./db-projections.ts";
import type { Data } from "../shared.ts";

const scope = "zone=$1 AND company=$2 AND branch=$3";
const keys = "zone,company,branch";
const definitions = {
  receipt_lines: [
    "receipts",
    "sku text,invoice integer,count integer,damaged integer,accepted integer,expected integer",
  ],
  invoice_lines: ["invoices", "sku text,qty integer,cents bigint"],
  request_lines: [
    "requests",
    "sku text,qty integer,cents bigint,received integer,cancelled integer",
  ],
  offers: ["requests", "supplier_id text,days integer,amount bigint"],
  offer_lines: [
    "requests",
    "supplier_id text,sku text,qty integer,cents bigint,received integer,cancelled integer",
  ],
} as const;
type Table = keyof typeof definitions;
const names = Object.keys(definitions) as Table[];
export const procurementTables = names.map((k) => "edy_" + k + "_v1");

export function procurementSchema(prefix: string, policies: string) {
  const statements = names.flatMap((k, i) => {
    const [group, fields] = definitions[k];
    const table = procurementTables[i];
    const child = k === "offer_lines";
    const identity = child
      ? "supplier_id,sku"
      : k === "offers"
        ? "supplier_id"
        : "sku";
    const parent = child
      ? "FOREIGN KEY(" +
        keys +
        ",document_id,supplier_id) REFERENCES edy_offers_v1(" +
        keys +
        ",document_id,supplier_id) ON DELETE CASCADE"
      : "FOREIGN KEY(" +
        keys +
        ",collection,document_id) REFERENCES edy_documents_v1(" +
        keys +
        ",collection,document_id) ON DELETE CASCADE";
    return [
      `CREATE TABLE ${table} (${prefix},collection text NOT NULL DEFAULT '${group}' CHECK(collection='${group}'),document_id text NOT NULL,pos integer NOT NULL CHECK(pos>=0),${fields}, PRIMARY KEY(${keys},document_id,${identity}),${parent})`,
      `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`,
      `ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`,
      `CREATE POLICY edy_scope ON ${table} USING (${policies}) WITH CHECK (${policies})`,
    ];
  });
  return {
    version: 7,
    name: "itens de entrada, faturas, requisições e cotações",
    statements,
    local: [
      `GRANT SELECT,INSERT,UPDATE,DELETE ON ${procurementTables.join(",")} TO edy_local_app`,
    ],
  };
}

type Part = { collection: string; document_id: string; document: any };
const groups = ["receipts", "invoices", "requests"];
export function header(row: Part) {
  if (!groups.includes(row.collection)) return row;
  const { lines, offers, ...document } = row.document;
  return { ...row, document };
}
export async function writeParts(q: Query, ids: string[], rows: Part[]) {
  for (const k of names) {
    const [group, fields] = definitions[k];
    const docs = rows.filter((x) => x.collection === group);
    if (!docs.length) continue;
    if (k !== "offer_lines")
      await q(
        `DELETE FROM edy_${k}_v1 WHERE ${scope} AND document_id=ANY($4::text[])`,
        [...ids, docs.map((d) => d.document_id)],
      );
    const parts = docs.flatMap(({ document_id, document }) => {
      if (!Array.isArray(document.lines) || !document.lines.length)
        throw Error("Documento sem itens.");
      if (k === "offers")
        return document.offers.map((o: any, pos: number) => ({
          document_id,
          pos,
          supplier_id: o.supplierId,
          days: o.days,
          amount: o.amount,
        }));
      if (k === "offer_lines")
        return document.offers.flatMap((o: any) =>
          o.lines.map((l: any, pos: number) => ({
            ...l,
            document_id,
            pos,
            supplier_id: o.supplierId,
          })),
        );
      return document.lines.map((l: any, pos: number) => ({
        ...l,
        document_id,
        pos,
      }));
    });
    if (!parts.length) continue;
    const typed = "document_id text,pos integer," + fields;
    const cols = typed
      .split(",")
      .map((s) => s.split(" ")[0])
      .join(",");
    await q(
      `INSERT INTO edy_${k}_v1 (${keys},${cols}) SELECT $1,$2,$3,${cols} FROM jsonb_to_recordset($4::jsonb) AS items(${typed})`,
      [...ids, JSON.stringify(parts)],
    );
  }
}

export async function splitExisting(q: Query, ids: string[]) {
  const { rows } = await q(
    `SELECT collection,document_id,document FROM edy_documents_v1 WHERE ${scope} AND collection=ANY($4::text[]) AND document ? 'lines'`,
    [...ids, groups],
  );
  if (rows.length) {
    await writeParts(q, ids, rows);
    await q(
      `UPDATE edy_documents_v1 SET document=document-'lines'-'offers' WHERE ${scope} AND collection=ANY($4::text[]) AND document ? 'lines'`,
      [...ids, groups],
    );
  }
}

export async function loadParts(q: Query, ids: string[], data: Data) {
  const docs = new Map<string, any>();
  for (const group of ["requests", "invoices", "receipts"] as const) {
    for (const doc of data[group]) {
      if (Array.isArray(doc.lines)) continue;
      doc.lines = [];
      if (group === "requests") Object.assign(doc, { offers: [] });
      docs.set(group + ":" + doc.id, doc);
    }
  }
  if (!docs.size) return;
  const sql =
    names
      .map(
        (k, i) =>
          `SELECT ${i} kind,collection,document_id,pos,jsonb_strip_nulls(to_jsonb(t)-'zone'-'company'-'branch'-'collection'-'document_id'-'pos') item FROM edy_${k}_v1 t WHERE ${scope}`,
      )
      .join(" UNION ALL ") + " ORDER BY kind,pos";
  const { rows } = await q(sql, ids);
  for (const r of rows) {
    const d = docs.get(r.collection + ":" + r.document_id);
    if (!d) throw Error("Item sem documento correspondente.");
    const { supplier_id, ...line } = r.item;
    if (names[r.kind] === "offers")
      d.offers.push({ ...line, supplierId: supplier_id, lines: [] });
    else if (names[r.kind] === "offer_lines")
      d.offers.find((o: any) => o.supplierId === supplier_id).lines.push(line);
    else d.lines.push(line);
  }
  for (const d of docs.values())
    if (!d.lines.length) throw Error("Documento sem itens vinculados.");
}

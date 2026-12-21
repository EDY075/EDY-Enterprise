import type { Data } from "../shared.ts";

export type Query = (
  sql: string,
  params?: unknown[],
) => Promise<{ rows: any[] }>;
const keys = "zone,company,branch";
const filter = "zone=$1 AND company=$2 AND branch=$3";
const projected = [
  "edy_orders_v1",
  "edy_lines_v1",
  "edy_moves_v1",
  "edy_payables_v1",
  "edy_settlements_v1",
];
export async function setContext(q: Query, ids: string[], local: boolean) {
  if (local) await q("SET LOCAL ROLE edy_local_app");
  await q(
    `SELECT set_config('edy.zone',$1,true),set_config('edy.company',$2,true),set_config('edy.branch',$3,true)`,
    ids,
  );
}

import { hydrate } from "./db-documents.ts";
export async function project(
  q: Query,
  ids: string[],
  data: Data,
  reset = false,
  changedOrders?: Set<string>,
  delta?: {
    version: number;
    documents: Map<string, Set<string>>;
    partial: boolean;
  },
) {
  if (reset)
    for (const t of [...projected].reverse())
      await q(`DELETE FROM ${t} WHERE ${filter}`, ids);
  const dirty = changedOrders
    ? data.orders.filter((o) => changedOrders.has(o.id))
    : data.orders;
  const orders = dirty.map((o, i) => ({
    sort_key: delta ? i - delta.version * 1000000 : i,
    order_id: o.id,
    supplier: o.supplierId,
    document: o,
    created_at: o.at,
    status: o.status,
  }));
  const lines = dirty.flatMap((o) =>
    o.lines.map((l) => ({ order_id: o.id, ...l })),
  );
  const moves = data.moves
    .filter((m) => !delta || delta.documents.get("moves")!.has(m.id))
    .map((m) => ({
      move_id: m.id,
      order_id: m.orderId,
      sku: m.sku,
      warehouse: m.warehouse,
      kind: m.kind,
      qty: m.qty,
      posted_at: m.at,
      receipt: m.receiptId,
      origin: m.originId,
    }));
  const revised = data.invoices.filter(
    (i) => !delta || delta.documents.get("invoices")!.has(i.id),
  );
  const bills = revised.map((i) => ({
    invoice_id: i.id,
    order_id: i.orderId,
    number: i.number,
    status: i.status,
    due: i.due,
    amount_cents: i.lines
      .reduce((sum, l) => sum + BigInt(l.qty) * BigInt(l.cents), 0n)
      .toString(),
  }));
  const payments = revised.flatMap((i) =>
    [...(i.reversals ?? []), ...(i.payment ? [i.payment] : [])].map((p) => ({
      invoice_id: i.id,
      reference: p.reference,
      amount_cents: p.amountCents,
      paid_at: p.paidAt,
      reversed_at: p.reversedAt,
    })),
  );
  async function insert(
    table: string,
    fields: string,
    values: object[],
    update: string,
  ) {
    if (!values.length) return;
    if (values.length > 1500) {
      for (let i = 0; i < values.length; i += 1500)
        await insert(table, fields, values.slice(i, i + 1500), update);
      return;
    }
    const names = fields
      .split(",")
      .map((pair) => pair.split(" ")[0])
      .join(",");
    await q(
      `INSERT INTO ${table} (${keys},${names}) SELECT $1,$2,$3,${names}
    FROM jsonb_to_recordset($4::jsonb) AS rows(${fields}) ON CONFLICT ${update}`,
      [...ids, JSON.stringify(values)],
    );
  }
  await insert(
    "edy_orders_v1",
    "order_id text,supplier text,status text,document jsonb,created_at timestamptz,sort_key bigint",
    orders,
    `(${keys},order_id) DO UPDATE SET status=EXCLUDED.status,document=EXCLUDED.document,created_at=EXCLUDED.created_at,sort_key=coalesce(edy_orders_v1.sort_key,EXCLUDED.sort_key) WHERE edy_orders_v1.sort_key IS NULL OR edy_orders_v1.document IS DISTINCT FROM EXCLUDED.document`,
  );
  if (orders.length >= 5000) await q("ANALYZE edy_orders_v1");
  await insert(
    "edy_lines_v1",
    "order_id text,sku text,qty bigint,received bigint,cancelled bigint,cents bigint",
    lines,
    `(${keys},order_id,sku) DO UPDATE SET received=EXCLUDED.received,cancelled=EXCLUDED.cancelled WHERE (edy_lines_v1.received,edy_lines_v1.cancelled)<>(EXCLUDED.received,EXCLUDED.cancelled)`,
  );
  if (lines.length >= 5000) await q("ANALYZE edy_lines_v1");
  await insert(
    "edy_moves_v1",
    "move_id text,order_id text,sku text,warehouse text,kind text,qty bigint,posted_at timestamptz,receipt text,origin text",
    moves,
    "DO NOTHING",
  );
  await insert(
    "edy_payables_v1",
    "invoice_id text,order_id text,number text,status text,due date,amount_cents bigint",
    bills,
    `(${keys},invoice_id) DO UPDATE SET status=EXCLUDED.status WHERE edy_payables_v1.status<>EXCLUDED.status`,
  );
  await insert(
    "edy_settlements_v1",
    "invoice_id text,reference text,amount_cents bigint,paid_at date,reversed_at timestamptz",
    payments,
    `(${keys},reference) DO UPDATE SET reversed_at=EXCLUDED.reversed_at WHERE edy_settlements_v1.reversed_at IS NULL AND EXCLUDED.reversed_at IS NOT NULL`,
  );
  await verify(q, ids, data, delta?.partial);
}

// Cruza saldo recebido, movimentos por linha, títulos e baixas líquidas.
export async function verify(
  q: Query,
  ids: string[],
  data: Data,
  partial = false,
) {
  if (!Array.isArray(data.orders)) await hydrate(q, ids, data);
  const lineScope = partial ? " AND order_id=ANY($4::text[])" : "";
  const row = (
    await q(
      `WITH
   lines AS (SELECT * FROM edy_lines_v1 WHERE ${filter}${lineScope}),
   moves AS (SELECT * FROM edy_moves_v1 WHERE ${filter}),
   bills AS (SELECT * FROM edy_payables_v1 WHERE ${filter}),
   paid AS (SELECT * FROM edy_settlements_v1 WHERE ${filter} AND reversed_at IS NULL)
   SELECT
    (SELECT count(*) FROM lines) AS n_lines,
    (SELECT count(*) FROM moves) AS n_moves,
    (SELECT count(*) FROM bills) AS n_bills,
    (SELECT coalesce(sum(qty),0) FROM moves) AS stock,
    (SELECT coalesce(sum(received*cents),0) FROM lines) AS forecast,
    (SELECT coalesce(sum(amount_cents),0) FROM bills WHERE status='liberada') AS payable,
    (SELECT coalesce(sum(amount_cents),0) FROM paid) AS settled,
    EXISTS (SELECT FROM lines l LEFT JOIN (SELECT order_id,sku,sum(qty) AS net FROM moves GROUP BY order_id,sku) m USING(order_id,sku)
      WHERE l.received<>coalesce(m.net,0)) AS bad_stock,
    EXISTS (SELECT FROM bills b LEFT JOIN paid p USING(invoice_id) WHERE
      (b.status='baixada')<>(p.reference IS NOT NULL) OR b.amount_cents<>p.amount_cents) AS bad_payment`,
      partial ? [...ids, data.orders.map((o) => o.id)] : ids,
    )
  ).rows[0];
  const lines = data.orders.flatMap((o) => o.lines);
  const total = (items: bigint[]) => items.reduce((a, b) => a + b, 0n);
  const amounts = (status: string) =>
    total(
      data.invoices
        .filter((i) => i.status === status)
        .flatMap((i) => i.lines.map((l) => BigInt(l.qty) * BigInt(l.cents))),
    );
  if (
    row.bad_stock ||
    row.bad_payment ||
    Number(row.n_lines) !== lines.length ||
    Number(row.n_moves) !== data.moves.length ||
    Number(row.n_bills) !== data.invoices.length ||
    BigInt(row.stock) !== total(data.moves.map((m) => BigInt(m.qty))) ||
    BigInt(row.forecast) !==
      total(lines.map((l) => BigInt(l.received) * BigInt(l.cents))) ||
    BigInt(row.payable) !== amounts("liberada") ||
    BigInt(row.settled) !== amounts("baixada")
  )
    throw Error(
      "Projeções de estoque ou financeiro divergentes. Operação revertida.",
    );
  return row;
}

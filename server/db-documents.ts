import { header, writeParts, loadParts } from "./procurement-db.ts";
import { loadBusiness } from "./commercial-db.ts";
import type { Data, Action } from "../shared.ts";
import type { Query } from "./db-projections.ts";
const collections = [
  "items",
  "suppliers",
  "receipts",
  "moves",
  "issues",
  "adjustments",
  "invoices",
  "requests",
  "events",
  "jobs",
] as const;
type Collection = (typeof collections)[number];
type Index = Map<string, string>;
const scope = "zone=$1 AND company=$2 AND branch=$3";
const idOf = (k: Collection, item: any) => (k === "items" ? item.sku : item.id);
export function metadata(d: Data) {
  return JSON.stringify({
    warehouses: d.warehouses,
    restrictions: d.restrictions,
    limitCents: d.limitCents,
    storageVersion: 5,
  });
}
export function baseline(d: Data) {
  const index: Index = new Map();
  for (const k of collections)
    for (const item of d[k])
      index.set(k + ":" + idOf(k, item), JSON.stringify(item));
  return index;
}
export async function persistDocuments(
  q: Query,
  ids: string[],
  d: Data,
  version: number,
  previous?: Index,
  reset = false,
) {
  if (reset) await q("DELETE FROM edy_documents_v1 WHERE " + scope, ids);
  const updates = [];
  const changed = new Map<string, Set<string>>();
  for (const collection of collections) {
    const seen = new Set();
    const modified = new Set<string>();
    changed.set(collection, modified);
    const rows = d[collection];
    for (let i = 0; i < rows.length; i++) {
      const document = rows[i],
        document_id = idOf(collection, document);
      if (!document_id || seen.has(document_id))
        throw Error("Identificador de documento ausente ou repetido.");
      seen.add(document_id);
      const key = collection + ":" + document_id;
      const prior = previous?.get(key);
      previous?.delete(key);
      if (prior !== undefined && prior === JSON.stringify(document)) continue;
      if (
        previous &&
        [
          "requests",
          "receipts",
          "issues",
          "adjustments",
          "invoices",
          "jobs",
        ].includes(collection)
      )
        Object.assign(document, { rev: version });
      modified.add(document_id);
      // A operação insere registros novos no início e mantém a ordem dos anteriores.
      updates.push({
        collection,
        document_id,
        sort_key: previous ? i - version * 1000000 : i,
        document,
      });
    }
  }
  if (previous?.size) throw Error("Remoção de documento não permitida.");
  for (let i = 0; i < updates.length; i += 1500)
    await q(
      `INSERT INTO edy_documents_v1
   (zone,company,branch,collection,document_id,sort_key,document)
   SELECT $1,$2,$3,collection,document_id,sort_key,document FROM jsonb_to_recordset($4::jsonb)
    AS r(collection text, document_id text, sort_key bigint, document jsonb)
   ON CONFLICT (zone,company,branch,collection,document_id)
   DO UPDATE SET document=excluded.document WHERE edy_documents_v1.document IS DISTINCT FROM excluded.document`,
      [...ids, JSON.stringify(updates.slice(i, i + 1500).map(header))],
    );
  await writeParts(q, ids, updates);
  return changed;
}

export async function hydrate(
  q: Query,
  ids: string[],
  d: Data,
  partial?: Action,
  workspace = false,
) {
  if (Array.isArray(d.orders)) return false;
  if ((d as Data & { storageVersion: number }).storageVersion !== 5)
    throw Error("Versão de documentos não reconhecida.");
  delete (d as Data & { storageVersion?: number }).storageVersion;
  await loadBusiness(q, ids, d);
  for (const k of collections) d[k] = [];
  const rows = (
    await q(
      "SELECT collection,document FROM edy_documents_v1 WHERE " +
        scope +
        " ORDER BY collection,sort_key,document_id",
      ids,
    )
  ).rows;
  for (const r of rows) {
    const k = r.collection as Collection;
    if (!collections.includes(k)) throw Error("Coleção não reconhecida.");
    d[k].push(r.document);
  }
  await loadParts(q, ids, d);
  // Somente ações sem geração de identificadores de pedido ou regra global de alçada.
  if (workspace) {
    const recent = await q(
      "SELECT order_id FROM edy_orders_v1 WHERE " +
        scope +
        " ORDER BY sort_key,order_id LIMIT 51",
      ids,
    );
    const limited = recent.rows.length > 50;
    const wanted = new Set(
      recent.rows.slice(0, limited ? 25 : 50).map((r) => r.order_id),
    );
    for (const r of [...d.invoices, ...d.receipts, ...d.issues])
      wanted.add(r.orderId);
    d.orders = (
      await q(
        "SELECT document FROM edy_orders_v1 WHERE " +
          scope +
          " AND (order_id=ANY($4::text[]) OR status='aprovacao') ORDER BY sort_key,order_id",
        [...ids, [...wanted]],
      )
    ).rows.map((r) => r.document);
    return limited;
  }
  let target: unknown;
  if (partial?.type === "buy.decide")
    target = d.receipts.find((r) => r.id === partial.id)?.orderId;
  if (partial?.type === "buy.receive") target = partial.orderId;
  if (
    partial?.type === "buy.approveOrder" ||
    partial?.type === "buy.cancelOrder"
  )
    target = partial.id;
  const subset = typeof target === "string";
  const params = subset
    ? [...ids, [...new Set([target, ...d.invoices.map((i) => i.orderId)])]]
    : ids;
  const where = subset ? " AND order_id=ANY($4::text[])" : "";
  d.orders = (
    await q(
      "SELECT document FROM edy_orders_v1 WHERE " +
        scope +
        where +
        " ORDER BY sort_key,order_id",
      params,
    )
  ).rows.map((r) => r.document);
  return subset;
}

export function orderSearch(n: number) {
  return ` AND (
  strpos(lower(order_id),lower($${n}))>0 OR strpos(lower(supplier),lower($${n}))>0
  OR supplier IN (SELECT document_id FROM edy_documents_v1 WHERE ${scope} AND collection='suppliers' AND strpos(lower(document->>'name'),lower($${n}))>0)
  OR order_id IN (SELECT order_id FROM edy_lines_v1 WHERE ${scope} AND (
   strpos(lower(sku),lower($${n}))>0 OR sku IN (
    SELECT document_id FROM edy_documents_v1 WHERE ${scope} AND collection='items' AND strpos(lower(document->>'name'),lower($${n}))>0
   )
  ))
 )`;
}

import type { Data, Actor } from "../shared.ts";
export function scopeData(data: Data, actor: Actor): Data {
  data = {
    ...data,
    business:
      data.business &&
      ["admin", "gestor", "auditor", "financeiro"].includes(actor.role)
        ? {
            ...data.business,
            seen: data.business.seen.filter((n) => n.who === actor.id),
          }
        : undefined,
    restrictions: actor.role === "admin" ? data.restrictions : undefined,
    requests: data.requests.filter(
      (r) => r.status !== "rascunho" || r.author === actor.id,
    ),
  };
  if (["gestor", "auditor", "admin"].includes(actor.role)) return data;
  const scoped = { ...data, jobs: [] };
  if (actor.role === "solicitante") {
    return {
      ...scoped,
      requests: data.requests
        .filter((r) => r.author === actor.id)
        .map((r) => ({ ...r, offers: [] })),
      suppliers: [],
      warehouses: [],
      orders: [],
      receipts: [],
      invoices: [],
      issues: [],
      moves: [],
      adjustments: [],
      events: [],
    };
  }
  if (actor.role !== "comprador") scoped.requests = [];
  if (actor.role !== "financeiro") scoped.events = [];
  if (actor.role === "conferente") {
    scoped.invoices = [];
    scoped.adjustments = scoped.adjustments.filter(
      (a) => a.author === actor.id,
    );
    scoped.issues = scoped.issues.filter((i) => !i.invoiceId);
  } else {
    scoped.receipts = scoped.receipts.map(({ photo, ...receipt }) => receipt);
    scoped.adjustments = [];
    if (actor.role === "comprador")
      scoped.invoices = scoped.invoices.map(
        ({ id, orderId, number, due, lines, status, at, author }) => ({
          id,
          orderId,
          number,
          due,
          lines,
          status,
          at,
          author,
        }),
      );
  }
  return scoped;
}

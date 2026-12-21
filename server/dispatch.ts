import { business } from "./business.ts";
import type { Action, Actor, Data } from "../shared.ts";
import { buy } from "./buy.ts";
import { ledger, reconcile } from "./ledger.ts";

function trace(data: Data) {
  const items = new Map<string, string>();
  for (const group of [
    "orders",
    "receipts",
    "requests",
    "invoices",
    "moves",
    "issues",
    "adjustments",
  ] as const) {
    for (const row of data[group]) {
      const key = String(row.id);
      const summary = [
        row.status || row.kind,
        row.qty,
        row.offers?.length != null ? row.offers.length + " propostas" : null,
        row.approvals?.length != null
          ? row.approvals.length + " aprovações"
          : null,
        row.owner,
        row.due,
        row.lines
          ?.map((l: any) =>
            [l.sku, l.received ?? l.accepted ?? l.qty].join(" × "),
          )
          .join(", "),
      ]
        .filter((v) => v != null)
        .join(" · ");
      items.set(key, summary);
    }
  }
  return items;
}

export function dispatch(data: Data, actor: Actor, a: Action): string {
  if (!a || typeof a.type !== "string" || actor.role === "auditor")
    throw Error("Ação não permitida para este perfil.");
  const before = trace(data),
    at = new Date().toISOString(),
    id = crypto.randomUUID();
  let message: string;
  if (
    actor.role === "financeiro" &&
    actor.finance &&
    a.type.startsWith("ledger.") &&
    !actor.finance.includes(a.type.slice(7))
  )
    throw Error("Seu vínculo financeiro não autoriza esta operação.");
  if (["buy.order", "buy.choose"].includes(a.type) && data.limitCents <= 0)
    throw Error("Configure a alçada da filial antes de criar uma compra.");
  if (a.type.startsWith("biz.")) message = business(data, actor, a, at);
  else if (a.type.startsWith("buy.")) message = buy(data, actor, a);
  else if (a.type.startsWith("ledger.")) message = ledger(data, actor, a);
  else if (actor.role === "admin" && a.type === "admin.access") {
    const allowed = [
      "ledger.invoice",
      "ledger.cancelInvoice",
      "ledger.release",
      "ledger.settle",
      "ledger.reverse",
    ];
    if (
      typeof a.id !== "string" ||
      a.id === actor.id ||
      !["active", "suspended", "readonly"].includes(a.mode) ||
      !Array.isArray(a.denied) ||
      !a.denied.every(
        (x: unknown) => typeof x === "string" && allowed.includes(x),
      ) ||
      typeof a.reason !== "string" ||
      a.reason.trim().length < 5 ||
      a.reason.length > 160
    )
      throw Error("Confira o usuário, as restrições e o motivo.");
    const rules = data.restrictions ?? [];
    const prev = rules.find((r) => r.id === a.id);
    const next = {
      id: a.id,
      mode: a.mode,
      denied: [...new Set<string>(a.denied)].sort(),
    };
    data.restrictions = [...rules.filter((r) => r.id !== a.id), next];
    const label = (mode: string) =>
      mode === "active"
        ? "ativo"
        : mode === "readonly"
          ? "consulta"
          : "suspenso";
    message =
      "Acesso de " +
      a.id +
      " · " +
      label(prev?.mode ?? "active") +
      " → " +
      label(next.mode) +
      " · bloqueios " +
      (prev?.denied.join(", ") || "nenhum") +
      " → " +
      (next.denied.join(", ") || "nenhum") +
      " · " +
      a.reason.trim();
  } else if (actor.role === "admin" && a.type === "admin.limit") {
    if (!Number.isSafeInteger(a.cents) || a.cents < 1 || a.cents > 1e11)
      throw Error("Informe um limite positivo de até R$ 1 bilhão.");
    if (data.orders.some((o) => o.status === "aprovacao"))
      throw Error("Conclua as aprovações em curso antes de alterar a regra.");
    const money = (n: number) =>
      (n / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    message =
      "Alçada alterada de " +
      money(data.limitCents) +
      " para " +
      money(a.cents) +
      ".";
    data.limitCents = a.cents;
  } else if (
    actor.id === "edy-connector" &&
    actor.role === "admin" &&
    a.type === "connector.result"
  ) {
    const job = data.jobs.find((j) => j.id === a.id && j.eventId === a.eventId);
    if (!job || job.protocol)
      throw Error("Tarefa já contabilizada ou inválida.");
    job.attempts++;
    if (a.protocol) {
      if (
        typeof a.protocol !== "string" ||
        !/^[A-Za-z0-9._/-]{1,96}$/.test(a.protocol) ||
        data.jobs.some(
          (j) => j.target === job.target && j.protocol === a.protocol,
        )
      )
        throw Error("Protocolo inválido ou repetido.");
      job.status = "confirmado";
      job.protocol = a.protocol;
      delete job.nextAt;
      message = job.target + " · confirmação " + job.protocol;
    } else {
      job.status = "falha";
      job.nextAt = new Date(
        Date.now() + 30000 * 2 ** Math.min(job.attempts, 6),
      ).toISOString();
      message =
        job.target + " · aguardando reconciliação do evento " + job.eventId;
    }
  } else if (actor.role === "admin" && a.type === "admin.sync") {
    const job = data.jobs.find((j) => j.id === a.id);
    if (!job || job.protocol)
      throw Error("Protocolo inexistente ou já confirmado.");
    job.attempts++;
    if (a.failure === true) {
      job.status = "falha";
      job.nextAt = new Date(
        Date.now() + Math.min(2 ** job.attempts, 120) * 30000,
      ).toISOString();
      message = "Falha simulada no envio para " + job.target + ".";
    } else {
      job.status = "confirmado";
      delete job.nextAt;
      job.protocol = "SIM-" + job.eventId.toUpperCase();
      message = "Entrega simulada · " + job.target + " · " + job.protocol;
    }
  } else if (a.type === "report.export") {
    if (
      !["admin", "gestor", "financeiro"].includes(actor.role) ||
      ![
        "pedidos",
        "entradas",
        "faturas",
        "divergencias",
        "vendas",
        "orcamento",
      ].includes(a.report)
    )
      throw Error("Sem autorização para exportar.");
    message = "Exportação solicitada · " + a.report;
  } else throw Error("Comando não disponível para o perfil.");
  if (
    ["buy.order", "buy.choose"].includes(a.type) &&
    (actor.managers ?? 2) < data.orders[0].required
  )
    throw Error(
      "Cadastre gestores suficientes nesta filial antes de emitir a compra.",
    );
  reconcile(data);
  const changes: string[] = [];
  let ref = "";
  for (const [key, summary] of trace(data)) {
    if (summary === before.get(key)) continue;
    if (!ref) ref = key;
    changes.push(key + " · " + (before.get(key) || "Novo") + " → " + summary);
  }
  data.events.unshift({
    id,
    at,
    userId: actor.id,
    actor: actor.name,
    role: actor.role,
    type: a.type,
    ref,
    message,
    changes,
  });
  if (
    /^(buy|ledger)\./.test(a.type) &&
    !(a.type === "buy.request" && a.draft === true)
  ) {
    const target = [
      "buy.receive",
      "buy.order",
      "buy.choose",
      "buy.request",
      "buy.submitRequest",
      "ledger.count",
      "ledger.return",
      "ledger.reverse",
    ].includes(a.type)
      ? "Fluig"
      : "Protheus";
    const changed = (key: string) =>
      changes.some((c) => c.startsWith(key + " · "));
    const document =
      a.type === "buy.choose" || a.type === "buy.order"
        ? data.orders[0]
        : a.type === "buy.receive" || a.type === "buy.decide"
          ? data.receipts.find((r) => changed(r.id))
          : a.type === "ledger.invoice"
            ? data.invoices[0]
            : ([...data.requests, ...data.invoices, ...data.orders].find(
                (r) => r.id === a.id && changed(r.id),
              ) ??
              [...data.requests, ...data.invoices, ...data.receipts].find((r) =>
                changed(r.id),
              ) ??
              data.orders.find((r) => changed(r.id)));
    const items = (document?.lines ?? []).map(
      (l: {
        sku: string;
        qty?: number;
        accepted?: number;
        cents?: number;
      }) => ({
        sku: l.sku,
        qty: l.accepted ?? l.qty ?? 0,
        ...(l.cents !== undefined ? { cents: l.cents } : {}),
      }),
    );
    data.jobs.unshift({
      payload: {
        version: 1,
        action: a.type,
        reference: document?.id || ref || id,
        orderId:
          document?.orderId ??
          (document?.id?.startsWith("PC-") ? document.id : undefined),
        items,
      },
      id: crypto.randomUUID(),
      eventId: id,
      target,
      status: "pendente",
      at,
      attempts: 0,
    });
  }
  return message;
}

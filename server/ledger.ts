import type { Data, Actor, Action, Move, Invoice } from "../shared.ts";

function check(test: unknown, message: string): asserts test {
  if (!test) throw Error(message);
}
function str(value: unknown, field: string, max = 240) {
  check(
    typeof value === "string" &&
      value.trim().length &&
      value.trim().length <= max &&
      !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value),
    `${field} deve ter entre 1 e ${max} caracteres.`,
  );
  return value.trim();
}
function integer(x: unknown, field: string, min = 1, max = 1_000_000) {
  check(
    typeof x === "number" && Number.isSafeInteger(x) && x >= min && x <= max,
    `${field} deve ser inteiro entre ${min} e ${max}.`,
  );
  return x;
}
function date(v: unknown) {
  const text = str(v, "Data", 10);
  const t = Date.parse(text + "T00:00:00Z");
  check(
    /^\d{4}-\d\d-\d\d$/.test(text) &&
      Number.isFinite(t) &&
      new Date(t).toISOString().slice(0, 10) === text,
    "Data inválida.",
  );
  return text;
}
const localDay = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const key = (prefix: string) => prefix + "-" + crypto.randomUUID().slice(0, 12);
function balance(d: Data, sku: string, warehouse: string) {
  return d.moves.reduce(
    (n, m) => (m.sku === sku && m.warehouse === warehouse ? n + m.qty : n),
    0,
  );
}
function remaining(d: Data, m: Move) {
  return (
    m.qty + d.moves.reduce((n, x) => (x.originId === m.id ? n + x.qty : n), 0)
  );
}
const total = (i: Pick<Invoice, "lines">) =>
  i.lines.reduce((n, l) => n + l.cents * l.qty, 0);
function ordered(d: Data, id: unknown) {
  const order = d.orders.find((o) => o.id === id);
  check(order, "Pedido não encontrado.");
  return order;
}
function invoice(d: Data, id: unknown) {
  const inv = d.invoices.find((i) => i.id === id);
  check(inv, "Fatura não encontrada.");
  return inv;
}

// Títulos pagos conservam seus vínculos mesmo após devolução física.
export function reconcile(d: Data) {
  const rank = {
    baixada: 0,
    liberada: 1,
    conciliada: 2,
    bloqueada: 2,
    substituida: 3,
    cancelada: 3,
  };
  const orders = new Map(d.orders.map((o) => [o.id, o]));
  const used = new Map<string, Map<string, number>>();
  const active = d.invoices.filter(
    (i) => i.status !== "substituida" && i.status !== "cancelada",
  );
  active.sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      a.at.localeCompare(b.at) ||
      a.id.localeCompare(b.id),
  );
  for (const inv of active) {
    const o = orders.get(inv.orderId);
    const allocated = used.get(inv.orderId) ?? new Map<string, number>();
    used.set(inv.orderId, allocated);
    const reasons: string[] = [];
    if (!o || ["cancelado", "aprovacao"].includes(o.status))
      reasons.push("Pedido indisponível.");
    if (inv.supplierId && inv.supplierId !== o?.supplierId)
      reasons.push("Fornecedor divergente.");
    for (const l of inv.lines) {
      const item = o?.lines.find((x) => x.sku === l.sku);
      if (!item) {
        reasons.push(l.sku + " fora do pedido.");
        continue;
      }
      if (l.cents !== item.cents)
        reasons.push(l.sku + " com preço divergente.");
      const pending = l.qty + (allocated.get(l.sku) ?? 0) - item.received;
      if (pending > 0)
        reasons.push(`${l.sku} com ${pending} un. sem recebimento disponível.`);
    }
    inv.reason = reasons.join(" ");
    if (inv.status !== "baixada") {
      if (reasons.length) inv.status = "bloqueada";
      else if (inv.status !== "liberada") inv.status = "conciliada";
    }
    if (inv.status !== "bloqueada")
      for (const l of inv.lines)
        allocated.set(l.sku, l.qty + (allocated.get(l.sku) ?? 0));
  }
}

function registerInvoice(d: Data, actor: Actor, a: Action, at: string) {
  const order = ordered(d, a.orderId);
  check(
    ["aberto", "parcial", "concluido"].includes(order.status),
    "O pedido precisa estar emitido.",
  );
  check(
    a.supplierId === undefined || a.supplierId === order.supplierId,
    "Fornecedor divergente do pedido.",
  );
  const code = (x: unknown, label: string) => str(x, label, 32).toUpperCase();
  const number = code(a.number, "Número da fatura");
  const series = code(a.series ?? "1", "Série");
  const issued = date(a.issued ?? localDay()),
    due = date(a.due);
  check(
    issued <= localDay() && due >= issued,
    "Use emissão até hoje e vencimento na emissão ou depois dela.",
  );
  const previous = a.replaces ? invoice(d, a.replaces) : null;
  if (previous)
    check(
      previous.orderId === order.id &&
        ["bloqueada", "conciliada"].includes(previous.status),
      "Substituição exige fatura pendente do mesmo pedido.",
    );
  check(
    !d.invoices.some(
      (i) =>
        (i.supplierId ??
          d.orders.find((o) => o.id === i.orderId)?.supplierId) ===
          order.supplierId &&
        i.number.toUpperCase() === number &&
        (i.series ?? "1").toUpperCase() === series,
    ),
    "Número e série já registrados para o fornecedor.",
  );
  check(
    Array.isArray(a.lines) &&
      a.lines.length > 0 &&
      a.lines.length <= order.lines.length,
    "Selecione itens do pedido.",
  );
  const seen = new Set();
  const lines = a.lines.map((l: any) => {
    const item = order.lines.find((x) => x.sku === l?.sku);
    check(item && !seen.has(item.sku), "SKU repetido ou fora do pedido.");
    seen.add(item.sku);
    const qty = integer(l.qty, "Quantidade");
    const cents = integer(l.cents, "Preço em centavos", 1, 100_000_000);
    const charged = d.invoices
      .filter(
        (i) =>
          i.orderId === order.id &&
          i !== previous &&
          i.status !== "substituida" &&
          i.status !== "cancelada",
      )
      .reduce(
        (n, i) => n + (i.lines.find((x) => x.sku === item.sku)?.qty ?? 0),
        0,
      );
    check(
      charged + qty <= item.qty - item.cancelled,
      `${item.sku} excede o saldo faturável de ${Math.max(0, item.qty - item.cancelled - charged)} un.`,
    );
    return { sku: item.sku, qty, cents };
  });
  check(
    Number.isSafeInteger(total({ lines })),
    "Total acima do limite permitido.",
  );
  if (a.nfeKey !== undefined) {
    const vendor = d.suppliers.find((s) => s.id === order.supplierId);
    check(
      typeof a.nfeKey === "string" &&
        /^\d{44}$/.test(a.nfeKey) &&
        a.nfeKey.slice(6, 20) === vendor?.taxId &&
        a.nfeKey.slice(20, 22) === "55",
      "A chave não corresponde ao CNPJ do fornecedor e ao modelo 55.",
    );
    check(!d.invoices.some((i) => i.nfeKey === a.nfeKey), "NF-e já importada.");
    check(
      Number(a.nfeKey.slice(22, 25)) === Number(series) &&
        Number(a.nfeKey.slice(25, 34)) === Number(number),
      "Série ou número divergente da chave.",
    );
  }
  const inv: Invoice = {
    ...(a.nfeKey ? { nfeKey: a.nfeKey } : {}),
    id: key("FT"),
    at,
    number,
    series,
    due,
    issued,
    author: actor.id,
    lines,
    status: "bloqueada",
    orderId: order.id,
    supplierId: order.supplierId,
  };
  if (previous) {
    inv.note = str(a.note, "Motivo da substituição");
    inv.replaces = previous.id;
    previous.status = "substituida";
    previous.replacedBy = inv.id;
  }
  d.invoices.unshift(inv);
  reconcile(d);
  if (inv.reason.includes("preço divergente")) {
    d.issues.unshift({
      id: key("PD"),
      at,
      orderId: order.id,
      owner: "Financeiro e Compras",
      status: "aberta",
      invoiceId: inv.id,
      due: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
      text: `Confirmar preço com o fornecedor da fatura ${inv.number}. ${inv.reason}`,
    });
  }
  return `Fatura ${number} do pedido ${order.id} ${inv.status}.`;
}
function queue(
  d: Data,
  actor: Actor,
  type: string,
  note: unknown,
  extra: Record<string, unknown>,
) {
  const task = {
    ...extra,
    id: key("AJ"),
    at: new Date().toISOString(),
    author: actor.id,
    kind: type,
    status: "pendente",
    note: str(note, "Motivo"),
  };
  d.adjustments.unshift(task);
  return `Solicitação ${task.id} enviada ao gestor.`;
}
function posting(
  d: Data,
  actor: Actor,
  at: string,
  row: Omit<Move, "at" | "id" | "author">,
) {
  d.moves.unshift({ id: key("MV"), at, author: actor.id, ...row } as Move);
}
function returnCheck(d: Data, id: unknown, qty: number) {
  const source = d.moves.find((m) => m.id === id && m.kind === "entrada");
  check(source && source.orderId, "Entrada não encontrada.");
  const order = ordered(d, source.orderId);
  const item = order.lines.find((l) => l.sku === source.sku);
  check(
    item && item.received >= qty && remaining(d, source) >= qty,
    "A devolução excede o recebimento líquido.",
  );
  check(
    balance(d, source.sku, source.warehouse) >= qty,
    "Saldo insuficiente no depósito de origem.",
  );
  return { source, order, item };
}
function decide(d: Data, actor: Actor, a: Action, at: string) {
  const task = d.adjustments.find(
    (x) => x.id === a.id && x.status === "pendente",
  );
  check(task, "Solicitação indisponível.");
  check(typeof a.approve === "boolean", "Escolha aprovar ou recusar.");
  check(
    task.author !== actor.id,
    "Não é permitido aprovar ou recusar a própria solicitação.",
  );
  if (!a.approve) task.reason = str(a.note, "Motivo da recusa");
  else if (task.kind === "inventário") {
    const { sku, warehouse, before, qty } = task;
    const latest = d.moves.find(
      (m) => m.sku === sku && m.warehouse === warehouse,
    );
    check(
      balance(d, sku, warehouse) === before &&
        (latest?.id ?? null) === task.lastId,
      "Estoque alterado desde a contagem. Recuse e solicite nova contagem.",
    );
    if (qty !== before)
      posting(d, actor, at, {
        sku,
        warehouse,
        qty: qty - before,
        kind: "inventário",
        note: task.note,
        adjustmentId: task.id,
      });
  } else if (task.kind === "devolução") {
    const { source, order, item } = returnCheck(d, task.moveId, task.qty);
    const { sku, warehouse, receiptId } = source;
    item.received -= task.qty;
    if (task.cancel) item.cancelled += task.qty;
    order.status = order.lines.every((l) => l.qty === l.received + l.cancelled)
      ? order.lines.some((l) => l.received)
        ? "concluido"
        : "cancelado"
      : order.lines.some((l) => l.received)
        ? "parcial"
        : "aberto";
    posting(d, actor, at, {
      sku,
      warehouse,
      qty: -task.qty,
      orderId: order.id,
      receiptId,
      kind: "devolução",
      originId: source.id,
      note: task.note,
      adjustmentId: task.id,
    });
    reconcile(d);
    for (const i of d.invoices.filter(
      (x) => x.orderId === order.id && x.reason && x.status === "baixada",
    )) {
      if (
        !d.issues.some((x) => x.status === "aberta" && x.invoiceId === i.id)
      ) {
        d.issues.unshift({
          id: key("PD"),
          at,
          orderId: order.id,
          owner: "Financeiro",
          due: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
          status: "aberta",
          invoiceId: i.id,
          text: `Solicitar crédito ou ressarcimento da fatura ${i.number} após devolução. ${i.reason}`,
        });
      }
    }
  } else if (task.kind === "estorno") {
    const i = invoice(d, task.invoiceId);
    check(
      i.status === "baixada" && i.payment?.reference === task.reference,
      "Baixa indisponível para estorno.",
    );
    i.reversals = [
      ...(i.reversals ?? []),
      {
        ...i.payment,
        reversedAt: at,
        reversedBy: actor.id,
        note: task.note,
        adjustmentId: task.id,
      },
    ];
    delete i.payment;
    i.status = "bloqueada";
    reconcile(d);
  } else throw Error("Tipo de solicitação inválido.");
  Object.assign(task, {
    status: a.approve ? "aprovada" : "recusada",
    decidedBy: actor.id,
    decidedAt: at,
  });
  return `Solicitação ${task.id} ${task.status}.`;
}

export function ledger(d: Data, actor: Actor, a: Action): string {
  const at = new Date().toISOString();
  const requireRole = (role: Actor["role"]) =>
    check(actor.role === role, "Perfil sem permissão para esta operação.");
  if (actor.role === "financeiro" && actor.finance !== undefined) {
    check(
      Array.isArray(actor.finance) &&
        actor.finance.includes(a.type.slice("ledger.".length)),
      "Perfil sem permissão para esta operação financeira.",
    );
  }
  switch (a.type) {
    case "ledger.invoice":
      requireRole("financeiro");
      return registerInvoice(d, actor, a, at);
    case "ledger.cancelInvoice": {
      requireRole("financeiro");
      const inv = invoice(d, a.id);
      check(
        inv.status === "bloqueada" || inv.status === "conciliada",
        "Só é possível cancelar faturas bloqueadas ou conciliadas.",
      );
      const note = str(a.note, "Motivo do cancelamento");
      inv.cancellation = { by: actor.id, at, note, previousStatus: inv.status };
      inv.status = "cancelada";
      reconcile(d);
      return (
        "Fatura " +
        inv.number +
        " do pedido " +
        inv.orderId +
        " cancelada pelo financeiro."
      );
    }
    case "ledger.release": {
      requireRole("financeiro");
      reconcile(d);
      const inv = invoice(d, a.id);
      check(
        inv.status === "conciliada",
        "Somente faturas conciliadas podem ser liberadas.",
      );
      inv.status = "liberada";
      inv.releasedBy = actor.id;
      inv.releasedAt = at;
      return `Título da fatura ${inv.number} liberado.`;
    }
    case "ledger.settle": {
      requireRole("financeiro");
      reconcile(d);
      const inv = invoice(d, a.id);
      check(inv.status === "liberada", "Baixa exige título liberado.");
      const paidAt = date(a.paidAt);
      check(
        paidAt <= localDay() && (!inv.issued || paidAt >= inv.issued),
        "Informe a data de pagamento entre a emissão e hoje.",
      );
      const reference = str(
        a.reference,
        "Referência do pagamento",
        80,
      ).toUpperCase();
      check(
        !d.invoices.some(
          (i) =>
            i.payment?.reference === reference ||
            i.reversals?.some((r: any) => r.reference === reference),
        ),
        "Referência de pagamento já utilizada.",
      );
      check(
        total(inv) === a.amountCents,
        "A baixa deve corresponder ao valor integral do título.",
      );
      inv.payment = {
        reference,
        paidAt,
        amountCents: a.amountCents,
        author: actor.id,
        at,
      };
      inv.status = "baixada";
      return `Baixa da fatura ${inv.number} registrada sem movimentação bancária.`;
    }
    case "ledger.reverse": {
      requireRole("financeiro");
      const inv = invoice(d, a.id);
      check(inv.status === "baixada" && inv.payment, "Baixa não encontrada.");
      check(
        !d.adjustments.some(
          (x) => x.status === "pendente" && x.invoiceId === inv.id,
        ),
        "Já existe um pedido de estorno.",
      );
      return queue(d, actor, "estorno", a.note, {
        invoiceId: inv.id,
        reference: inv.payment.reference,
        invoiceNumber: inv.number,
        amountCents: inv.payment.amountCents,
      });
    }
    case "ledger.warehouse": {
      requireRole("admin");
      const name = str(a.name, "Nome do depósito", 50);
      check(
        !d.warehouses.some((x) => x.toUpperCase() === name.toUpperCase()),
        "Depósito já cadastrado.",
      );
      d.warehouses.push(name);
      return `Depósito ${name} cadastrado.`;
    }
    case "ledger.transfer":
    case "ledger.count": {
      requireRole("conferente");
      const { warehouse, sku, to } = a;
      check(
        d.warehouses.includes(warehouse) &&
          d.items.some((item) => item.sku === sku),
        "Depósito ou produto inválido.",
      );
      const before = balance(d, sku, warehouse);
      const count = a.type === "ledger.count";
      const qty = integer(a.qty, "Quantidade", count ? 0 : 1, 100_000_000);
      if (count) {
        check(
          !d.adjustments.some(
            (x) =>
              x.status === "pendente" &&
              x.kind === "inventário" &&
              x.sku === sku &&
              x.warehouse === warehouse,
          ),
          "Já existe uma contagem pendente.",
        );
        const lastId =
          d.moves.find((m) => m.warehouse === warehouse && m.sku === sku)?.id ??
          null;
        return queue(d, actor, "inventário", a.note, {
          warehouse,
          sku,
          qty,
          before,
          lastId,
        });
      }
      check(
        warehouse !== to && d.warehouses.includes(to),
        "Escolha outro depósito de destino.",
      );
      check(before >= qty, "Saldo insuficiente para transferência.");
      const link = key("TR");
      const note = str(a.note, "Motivo");
      posting(d, actor, at, {
        warehouse,
        sku,
        qty: -qty,
        kind: "transferência",
        note,
        link,
      });
      posting(d, actor, at, {
        warehouse: to,
        sku,
        qty,
        kind: "transferência",
        note,
        link,
      });
      return `Transferência ${link} registrada.`;
    }
    case "ledger.return": {
      requireRole("conferente");
      const qty = integer(a.qty, "Quantidade");
      check(typeof a.cancel === "boolean", "Defina reposição ou cancelamento.");
      const { source } = returnCheck(d, a.moveId, qty);
      check(
        !d.adjustments.some(
          (x) => x.status === "pendente" && x.moveId === source.id,
        ),
        "Já existe uma devolução pendente para esta entrada.",
      );
      return queue(d, actor, "devolução", a.note, {
        moveId: source.id,
        orderId: source.orderId,
        sku: source.sku,
        warehouse: source.warehouse,
        qty,
        cancel: a.cancel,
      });
    }
    case "ledger.decide":
      requireRole("gestor");
      return decide(d, actor, a, at);
    default:
      throw Error("Ação de estoque ou financeiro desconhecida.");
  }
}

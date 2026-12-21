import { gap as differs } from "../src/gap.ts";
import type { Action, Actor, Data, Line, Order, Role } from "../shared.ts";

function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
function txt(value: unknown, name: string, required = true, max = 300) {
  requireThat(typeof value === "string" || value == null, "Campo inválido.");
  const s = (value || "").trim();
  requireThat(!required || s, "Informe " + name + ".");
  requireThat(s.length <= max && !s.includes("\0"), "Revise " + name + ".");
  return s;
}
function positive(value: unknown, allowZero = false, max = 1000000): number {
  requireThat(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= (allowZero ? 0 : 1) &&
      value <= max,
    "Quantidade ou preço inválido.",
  );
  return value;
}
function date(value: unknown) {
  const s = txt(value, "a data");
  requireThat(
    /^\d{4}-\d\d-\d\d$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
    "Data inválida.",
  );
  return s;
}
function get<T extends { id: string }>(items: T[], id: unknown) {
  const row = items.find((v) => v.id === id);
  requireThat(row, "Documento indisponível.");
  return row;
}
function next(rows: { id: string }[], prefix: string) {
  let n = 0;
  for (const row of rows)
    if (
      row.id.startsWith(prefix + "-") &&
      /^\d{1,10}$/.test(row.id.slice(prefix.length + 1))
    )
      n = Math.max(n, Number(row.id.slice(prefix.length + 1)));
  return prefix + "-" + String(n + 1).padStart(4, "0");
}
function unique(rows: unknown): asserts rows is Record<string, unknown>[] {
  requireThat(
    Array.isArray(rows) && rows.length > 0 && rows.length <= 40,
    "Informe de 1 a 40 itens.",
  );
  requireThat(
    rows.every((r) => r && typeof r.sku === "string") &&
      new Set(rows.map((r) => r.sku)).size === rows.length,
    "Cada SKU deve aparecer uma única vez.",
  );
}
function linesOf(data: Data, rows: unknown, prices = true): Line[] {
  unique(rows);
  const result = rows.map((l) => {
    const item = data.items.find((i) => i.sku === l.sku && i.active !== false);
    requireThat(item, "Produto não cadastrado ou inativo.");
    return {
      sku: item.sku,
      qty: positive(l.qty),
      cents: prices ? positive(l.cents, false, 100000000) : 0,
      received: 0,
      cancelled: 0,
    };
  });
  requireThat(
    Number.isSafeInteger(total(result)),
    "O total excede o limite de precisão.",
  );
  return result;
}
const total = (lines: Line[]) => lines.reduce((n, l) => n + l.cents * l.qty, 0);
const remain = (l: Line) => l.qty - l.received - l.cancelled;
const open = (o: Order) => o.status === "aberto" || o.status === "parcial";
function receiveLines(o: Order, input: unknown) {
  unique(input);
  const active = o.lines.filter((l) => remain(l) > 0);
  requireThat(
    input.length === active.length,
    "Confira todas as linhas em aberto.",
  );
  return active.map((l) => {
    const row = input.find((r) => r.sku === l.sku);
    requireThat(row, "Confira o produto " + l.sku + ".");
    const count = positive(row.count, true),
      damaged = positive(row.damaged, true),
      accepted = positive(row.accepted, true);
    requireThat(
      damaged <= count && accepted <= Math.min(remain(l), count - damaged),
      "Aceite acima da quantidade íntegra ou do saldo de " + l.sku + ".",
    );
    return {
      sku: l.sku,
      invoice: positive(row.invoice, true),
      expected: remain(l),
      count,
      damaged,
      accepted,
    };
  });
}
function photoData(v: unknown) {
  if (!v) return undefined;
  requireThat(
    typeof v === "string" &&
      v.length <= 350000 &&
      /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(v),
    "Envie uma foto JPEG compactada.",
  );
  const bytes = Uint8Array.from(atob(v.slice(23)),c=>c.charCodeAt(0));
  requireThat(
    bytes.length > 32 &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217,
    "Arquivo JPEG inválido.",
  );
  return v;
}
type Offer = {
  supplierId: string;
  lines: Line[];
  days: number;
  amount: number;
};

export function buy(data: Data, actor: Actor, a: Action): string {
  const at = new Date().toISOString(),
    author = actor.id;
  const allow = (...roles: Role[]) =>
    requireThat(
      roles.includes(actor.role),
      "Perfil sem permissão para esta ação.",
    );
  const independent = (id: string) =>
    requireThat(author !== id, "A decisão exige outra pessoa.");
  const why = () => txt(a.note, "o motivo");
  const pending = (id: string) =>
    data.receipts.some((r) => r.orderId === id && r.status === "revisao");
  const supplier = () => {
    const s = get(data.suppliers, a.supplierId);
    requireThat(s.active !== false, "Fornecedor inativo.");
    return s.id;
  };
  const issue = (orderId: string, text: string, owner = "Compras") =>
    data.issues.unshift({
      id: next(data.issues, "PD"),
      orderId,
      text,
      owner,
      at,
      status: "aberta",
      due: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
    });
  function create(
    supplierId: string,
    lines: Line[],
    note: string,
    requestId?: string,
  ) {
    const id = next(data.orders, "PC");
    const required = total(lines) > data.limitCents ? 2 : 1;
    data.orders.unshift({
      id,
      author,
      at,
      lines,
      supplierId,
      approvals: [],
      status: "aprovacao",
      note,
      required,
      requestId,
    });
    return id + " enviado para aprovação.";
  }
  switch (a.type) {
    case "buy.item": {
      allow("comprador", "admin");
      const sku = txt(a.sku, "o SKU", true, 30).toUpperCase();
      requireThat(
        /^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(sku),
        "Use letras, números, hífen, ponto ou sublinhado no SKU.",
      );
      requireThat(!data.items.some((i) => i.sku === sku), "SKU já cadastrado.");
      data.items.unshift({ sku, name: txt(a.name, "o produto", true, 80) });
      return "Produto cadastrado · " + sku;
    }
    case "buy.supplier": {
      allow("comprador", "admin");
      const name = txt(a.name, "o fornecedor", true, 80);
      requireThat(
        !data.suppliers.some(
          (s) => s.name.toLowerCase() === name.toLowerCase(),
        ),
        "Fornecedor já cadastrado.",
      );
      const id = next(data.suppliers, "FN");
      data.suppliers.unshift({ name, id });
      return "Fornecedor cadastrado · " + id;
    }
    case "buy.request": {
      allow("solicitante", "comprador");
      const id = next(data.requests, "RQ");
      data.requests.unshift({
        id,
        status: a.draft === true ? "rascunho" : "enviada",
        at,
        author,
        lines: linesOf(data, a.lines, false),
        center: txt(a.center, "o centro de custo", true, 80),
        purpose: txt(a.purpose, "a finalidade"),
        need: date(a.need),
        offers: [],
      });
      return (
        id + (a.draft === true ? " salva em rascunho." : " enviada ao gestor.")
      );
    }
    case "buy.submitRequest":
    case "buy.cancelRequest":
    case "buy.reviewRequest":
    case "buy.quote":
    case "buy.choose": {
      const r = get(data.requests, a.id);
      if (a.type === "buy.submitRequest" || a.type === "buy.cancelRequest") {
        allow("solicitante", "comprador");
        requireThat(
          author === r.author &&
            ["rascunho", "devolvida", "enviada", "autorizada"].includes(
              r.status,
            ),
          "Solicitação indisponível para alteração.",
        );
        if (a.type === "buy.cancelRequest") {
          r.note = why();
          r.status = "cancelada";
          return r.id + " cancelada.";
        }
        requireThat(
          ["rascunho", "devolvida"].includes(r.status),
          "Solicitação já enviada.",
        );
        const revision = {
          lines: linesOf(data, a.lines, false),
          purpose: txt(a.purpose, "a finalidade"),
          need: date(a.need),
          center: txt(a.center, "o centro de custo", true, 80),
        };
        Object.assign(r, revision, { status: "enviada" });
        return r.id + " enviada ao gestor.";
      }
      if (a.type === "buy.reviewRequest") {
        allow("gestor");
        independent(r.author);
        requireThat(
          r.status === "enviada" && ["approve", "return"].includes(a.decision),
          "Solicitação indisponível para decisão.",
        );
        r.note = a.decision === "return" ? why() : "";
        r.status = a.decision === "return" ? "devolvida" : "autorizada";
        r.reviewer = author;
        return r.id + " " + r.status + ".";
      }
      allow("comprador");
      requireThat(
        r.status === "autorizada",
        "A requisição precisa de autorização.",
      );
      const offers: Offer[] = r.offers;
      const supplierId = supplier();
      if (a.type === "buy.quote") {
        requireThat(
          !offers.some((q) => q.supplierId === supplierId),
          "Fornecedor já participou desta cotação.",
        );
        const lines = linesOf(data, a.lines);
        requireThat(
          lines.length === r.lines.length &&
            lines.every((l) =>
              r.lines.some((v: Line) => v.sku === l.sku && v.qty === l.qty),
            ),
          "Cotação incompatível com os itens autorizados.",
        );
        offers.push({
          supplierId,
          lines,
          days: positive(a.days, true, 3650),
          amount: total(lines),
        });
        return "Proposta registrada · " + r.id;
      }
      const chosen = offers.find((v) => v.supplierId === supplierId);
      requireThat(chosen, "Proposta indisponível.");
      const note = txt(
        a.note,
        "a justificativa da escolha",
        offers.length === 1 || offers.some((v) => v.amount < chosen.amount),
      );
      const result = create(
        supplierId,
        linesOf(data, chosen.lines),
        note,
        r.id,
      );
      r.status = "atendida";
      r.orderId = data.orders[0].id;
      return result;
    }
    case "buy.order": {
      allow("comprador");
      return create(supplier(), linesOf(data, a.lines), why());
    }
    case "buy.approveOrder": {
      allow("gestor");
      const o = get(data.orders, a.id);
      independent(o.author);
      requireThat(
        o.status === "aprovacao" && !o.approvals.includes(author),
        "Pedido já decidido ou aguardando outro gestor.",
      );
      o.approvals.push(author);
      if (
        o.approvals.length <
        (o.required ?? (total(o.lines) > data.limitCents ? 2 : 1))
      )
        return o.id + " aguarda o segundo gestor.";
      o.status = "aberto";
      return o.id + " liberado para recebimento.";
    }
    case "buy.cancelOrder": {
      allow("gestor");
      const o = get(data.orders, a.id);
      independent(o.author);
      requireThat(
        (open(o) || o.status === "aprovacao") && !pending(o.id),
        "Pedido encerrado ou em conferência.",
      );
      o.closingReason = why();
      for (const l of o.lines) l.cancelled += remain(l);
      o.status = o.lines.some((l) => l.received) ? "concluido" : "cancelado";
      return o.id + " · saldo cancelado.";
    }
    case "buy.receive": {
      allow("conferente");
      const order = get(data.orders, a.orderId);
      requireThat(
        open(order) && !pending(order.id),
        "Pedido encerrado ou em análise.",
      );
      requireThat(
        data.warehouses.includes(a.warehouse),
        "Selecione um depósito válido.",
      );
      const lines = receiveLines(order, a.lines);
      const note = txt(
        a.note,
        "a justificativa da divergência",
        lines.some(differs),
      );
      const id = next(data.receipts, "RC");
      const previous = data.receipts.find((r) => r.orderId === order.id);
      data.receipts.unshift({
        id,
        at,
        author,
        orderId: order.id,
        warehouse: a.warehouse,
        lines,
        note,
        status: "revisao",
        photo: photoData(a.photo),
        replaces: previous?.status === "devolvido" ? previous.id : undefined,
      });
      return order.id + " · " + id + " enviada para aprovação.";
    }
    case "buy.decide": {
      allow("gestor");
      const r = get(data.receipts, a.id),
        o = get(data.orders, r.orderId);
      independent(r.author);
      requireThat(
        open(o) &&
          r.status === "revisao" &&
          ["approve", "return", "reject"].includes(a.decision),
        "Conferência indisponível para decisão.",
      );
      const note = txt(a.note, "o motivo da decisão", a.decision !== "approve");
      if (a.decision === "approve") {
        const lines = receiveLines(o, r.lines);
        const gap = r.lines.some(differs) || lines.some(differs);
        requireThat(
          lines.some((l) => l.accepted > 0),
          "Sem unidades aptas. Devolva ou rejeite a conferência.",
        );
        for (const line of lines) {
          if (!line.accepted) continue;
          const item = o.lines.find((l) => l.sku === line.sku)!;
          item.received += line.accepted;
          data.moves.unshift({
            id: next(data.moves, "MV"),
            at,
            sku: line.sku,
            warehouse: r.warehouse,
            qty: line.accepted,
            kind: "entrada",
            author,
            orderId: o.id,
            receiptId: r.id,
          });
        }
        o.status = o.lines.some((l) => remain(l) > 0) ? "parcial" : "concluido";
        if (gap)
          issue(
            o.id,
            r.id +
              " · " +
              (o.status === "parcial"
                ? "Cobrar complemento. "
                : "Revisar divergência. ") +
              r.note,
          );
        r.status = "aprovado";
      } else {
        r.status = a.decision === "return" ? "devolvido" : "rejeitado";
        if (r.status === "rejeitado")
          issue(o.id, r.id + " · Conferência rejeitada. " + note);
      }
      r.decision = note;
      r.decidedBy = author;
      r.decidedAt = at;
      return o.id + " · " + r.id + " · recebimento " + r.status + ".";
    }
    case "buy.issue": {
      allow("gestor", "comprador", "financeiro");
      const i = get(data.issues, a.id);
      const change = {
        at,
        author,
        owner: txt(a.owner, "o responsável", true, 80),
        due: date(a.due),
        status:
          a.resolve === true ? ("resolvida" as const) : ("aberta" as const),
        note: why(),
      };
      i.history = [...(i.history || []), change];
      i.status = change.status;
      i.owner = change.owner;
      i.due = change.due;
      return i.id + " · " + i.status + ".";
    }
    default:
      throw new Error("Ação de compras inválida.");
  }
}

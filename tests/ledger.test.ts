import { test } from "node:test";
import assert from "node:assert/strict";
import { ledger, reconcile } from "../server/ledger.ts";
import type { Actor, Data, Role } from "../shared.ts";

function fixture(received = 95) {
  const d: Data = {
    suppliers: [{ id: "f", name: "Fornecedor" }],
    items: [{ sku: "A", name: "Produto" }],
    warehouses: ["P", "R"],
    requests: [],
    limitCents: 100000,
    events: [],
    jobs: [],
    issues: [],
    adjustments: [],
    receipts: [],
    invoices: [],
    orders: [
      {
        id: "PC",
        supplierId: "f",
        at: "2026-01-01",
        author: "c",
        approvals: ["g"],
        status: received === 100 ? "concluido" : "parcial",
        lines: [{ sku: "A", qty: 100, cents: 7990, received, cancelled: 0 }],
      },
    ],
    moves: [
      {
        id: "MV",
        orderId: "PC",
        receiptId: "REC",
        at: "2026-01-01",
        kind: "entrada",
        author: "g",
        qty: received,
        sku: "A",
        warehouse: "P",
      },
    ],
  };
  const act = (
    type: string,
    payload: Record<string, unknown>,
    role: Role = "financeiro",
    id: string = role,
  ) => {
    const actor: Actor = { id, name: id, branchId: "sp", role };
    const msg = ledger(d, actor, { type: "ledger." + type, ...payload });
    reconcile(d);
    return msg;
  };
  const bill = (number: string, qty = 100, cents = 7990, fields = {}) => {
    act("invoice", {
      orderId: "PC",
      number,
      due: "2026-07-31",
      issued: "2026-04-01",
      lines: [{ sku: "A", qty, cents }],
      ...fields,
    });
    return d.invoices[0]!;
  };
  const pay = (id: string, reference = "PG01", amountCents = 799000) =>
    act("settle", { id, reference, amountCents, paidAt: "2026-05-01" });
  const decide = () =>
    act("decide", { id: d.adjustments[0].id, approve: true }, "gestor");
  return { d, act, bill, pay, decide };
}
test("100 faturados e 95 recebidos bloqueiam pagamento até o complemento", () => {
  const { d, bill, act, pay } = fixture();
  const i = bill("F001");
  assert.equal(i.status, "bloqueada");
  assert.match(i.reason, /5 un/);
  assert.throws(() => act("release", { id: i.id }), /conciliadas/);
  assert.throws(() => pay(i.id), /liberado/);
  d.orders[0]!.lines[0]!.received = 100;
  reconcile(d);
  assert.equal(i.status, "conciliada");
  assert.throws(() => act("release", { id: i.id }, "gestor"), /permissão/);
  act("release", { id: i.id });
  assert.throws(() => pay(i.id, "PG02", 100), /integral/);
  pay(i.id);
  assert.equal(i.status, "baixada");
  assert.throws(() => pay(i.id), /liberado/);
  assert.equal(i.payment.amountCents, 799000);
});
test("faturamento parcial reserva o recebido, bloqueia cobrança repetida e valida série", () => {
  const { d, act, bill, pay } = fixture();
  const first = bill("F2", 95);
  assert.equal(first.status, "conciliada");
  act("release", { id: first.id });
  pay(first.id, "PG00", 759050);
  assert.throws(() => bill(" f2 ", 5), /já registrados/);
  assert.throws(() => bill("F3", 95), /saldo faturável/);
  const second = bill("F3", 5);
  assert.equal(second.status, "bloqueada");
  d.orders[0]!.lines[0]!.received += 5;
  reconcile(d);
  act("release", { id: second.id });
  assert.throws(() => pay(second.id, "pg00", 39950), /já utilizada/);
  pay(second.id, "PG02", 39950);
  assert.equal(first.payment.amountCents + second.payment.amountCents, 799000);
});
test("divergência de um centavo exige correção vinculada e não altera entrada", () => {
  const { bill, d } = fixture(100);
  const bad = bill("F1", 100, 7991);
  assert.match(bad.reason, /preço/);
  assert.equal(bad.status, "bloqueada");
  assert.throws(() => bill("F2", 100, 7990, { replaces: bad.id }), /Motivo/);
  const fixed = bill("F2", 100, 7990, {
    replaces: bad.id,
    note: "Preço da compra",
  });
  assert.equal(bad.replacedBy, fixed.id);
  assert.equal(fixed.replaces, bad.id);
  assert.equal(bad.status, "substituida");
  assert.equal(fixed.status, "conciliada");
  assert.equal(d.moves.length, 1);
});
test("devolução vinculada desconta saldo, exige autorização e bloqueia título liberado", () => {
  const { d, bill, act, decide } = fixture(100);
  const i = bill("F1");
  act("release", { id: i.id });
  const request = {
    moveId: "MV",
    qty: 15,
    note: "Avaria oculta",
    cancel: false,
  };
  act("return", request, "conferente");
  assert.equal(d.moves.length, 1);
  assert.throws(
    () =>
      act(
        "decide",
        { id: d.adjustments[0].id, approve: true },
        "gestor",
        "conferente",
      ),
    /própria/,
  );
  decide();
  assert.equal(i.status, "bloqueada");
  assert.equal(d.orders[0]!.lines[0]!.received, 85);
  assert.equal(d.moves[0]!.originId, "MV");
  assert.equal(d.moves[0]!.qty, -15);
  assert.throws(decide, /indisponível/);
  assert.throws(
    () => act("return", { ...request, qty: 86 }, "conferente"),
    /líquido/,
  );
});
test("devolução após baixa abre ressarcimento sem apagar o pagamento; estorno exige gestor", () => {
  const { d, bill, act, pay, decide } = fixture(100);
  const i = bill("F1");
  act("release", { id: i.id });
  pay(i.id);
  act(
    "return",
    { moveId: "MV", qty: 5, note: "Erro de entrega", cancel: true },
    "conferente",
  );
  decide();
  assert.equal(i.status, "baixada");
  assert.equal(d.orders[0]!.lines[0]!.cancelled, 5);
  assert.equal(d.issues[0]!.invoiceId, i.id);
  act("reverse", { id: i.id, note: "Crédito acordado" });
  assert.throws(
    () => act("reverse", { id: i.id, note: "Crédito" }),
    /já existe/i,
  );
  decide();
  assert.equal(i.status, "bloqueada");
  assert.equal(i.payment, undefined);
  assert.equal(i.reversals[0].reference, "PG01");
});
test("transferência conserva saldo e invalida contagem antiga, mesmo após retorno", () => {
  const { d, act, decide } = fixture();
  const fields = { warehouse: "P", sku: "A", qty: 10, note: "Reposição" };
  act("count", { ...fields, qty: 94 }, "conferente");
  assert.throws(
    () => act("transfer", { ...fields, to: "R", qty: 96 }, "conferente"),
    /insuficiente/,
  );
  act("transfer", { ...fields, to: "R" }, "conferente");
  assert.equal(d.moves[0]!.link, d.moves[1]!.link);
  assert.equal(
    d.moves.reduce((n, m) => n + m.qty, 0),
    95,
  );
  act("transfer", { ...fields, warehouse: "R", to: "P" }, "conferente");
  assert.throws(decide, /alterado/);
  act(
    "decide",
    { id: d.adjustments[0].id, approve: false, note: "Recontagem necessária" },
    "gestor",
  );
  act("count", { ...fields, qty: 94 }, "conferente");
  decide();
  assert.equal(d.moves[0]!.qty, -1);
  assert.equal(
    d.moves.reduce((n, m) => n + m.qty, 0),
    94,
  );
});
test("dados inválidos e perfis sem autorização não criam lançamentos", () => {
  const { d, bill, act } = fixture();
  assert.throws(() => bill("F", 1, 1, { due: "2026-02-31" }), /inválida/);
  assert.throws(() => bill("F", 1, 1, { supplierId: "outro" }), /Fornecedor/);
  assert.throws(() => bill("F", 1.2), /inteiro/);
  assert.throws(
    () => act("warehouse", { name: "Novo" }, "auditor"),
    /permissão/,
  );
  act("warehouse", { name: "Novo" }, "admin");
  assert.throws(
    () => act("warehouse", { name: "novo" }, "admin"),
    /já cadastrado/,
  );
  assert.equal(d.invoices.length, 0);
  assert.equal(d.warehouses.length, 3);
});
test("cancelar fatura bloqueada preserva a trilha e libera alocação para a correção", () => {
  const { d, act, bill } = fixture();
  const i = bill("FX");
  const cmd = { id: i.id, note: "Preço e quantidade serão corrigidos" };
  assert.throws(() => act("cancelInvoice", cmd, "gestor"), /permissão/);
  assert.throws(() => act("cancelInvoice", { ...cmd, note: "   " }), /Motivo/);
  assert.equal(i.status, "bloqueada");
  act("cancelInvoice", cmd);
  assert.equal(i.status, "cancelada");
  assert.equal(i.cancellation.note, cmd.note);
  assert.equal(i.cancellation.by, "financeiro");
  assert.equal(i.cancellation.previousStatus, "bloqueada");
  assert.ok(Date.parse(i.cancellation.at));
  assert.throws(() => act("cancelInvoice", cmd), /cancelar/);
  assert.throws(() => bill("FX", 95), /já registrados/);
  const replacement = bill("FY", 95);
  assert.equal(replacement.status, "conciliada");
  assert.equal(d.moves.length, 1);
  assert.equal(d.invoices.length, 2);
  assert.throws(() => act("release", { id: i.id }), /conciliadas/);
});
test("cancelamento após devolução total extingue a fatura bloqueada sem alterar estoque", () => {
  const { d, act, bill, decide } = fixture(100);
  const i = bill("F1");
  act(
    "return",
    { moveId: "MV", qty: 100, note: "Defeito", cancel: true },
    "conferente",
  );
  decide();
  assert.equal(d.orders[0]?.status, "cancelado");
  assert.equal(i.status, "bloqueada");
  act("cancelInvoice", { id: i.id, note: "Devolução completa" });
  assert.equal(i.status, "cancelada");
  assert.equal(
    d.moves.reduce((n, m) => n + m.qty, 0),
    0,
  );
});
test("fatura conciliada pode ser cancelada antes da liberação, mas não após liberação ou baixa", () => {
  const { act, bill, pay } = fixture(100);
  const original = bill("F1");
  act("cancelInvoice", { id: original.id, note: "Documento incorreto" });
  assert.equal(original.cancellation.previousStatus, "conciliada");
  const i = bill("F2");
  const cmd = { id: i.id, note: "Documento incorreto" };
  act("release", { id: i.id });
  assert.throws(() => act("cancelInvoice", cmd), /cancelar/);
  pay(i.id);
  assert.throws(() => act("cancelInvoice", cmd), /cancelar/);
  assert.equal(i.status, "baixada");
});
test("permissões financeiras explícitas restringem cada comando do perfil", () => {
  const { d, bill } = fixture(100);
  const inv = bill("AB");
  const a: Actor = {
    id: "a",
    name: "A",
    branchId: "sp",
    role: "financeiro",
    finance: ["release"],
  };
  for (const type of ["invoice", "cancelInvoice", "reverse", "settle"]) {
    assert.throws(
      () =>
        ledger(d, a, {
          type: "ledger." + type,
          id: inv.id,
          note: "Solicitação",
        }),
      /permissão/,
    );
  }
  assert.throws(
    () =>
      ledger(d, { ...a, finance: [] }, { type: "ledger.release", id: inv.id }),
    /permissão/,
  );
  ledger(d, a, { type: "ledger.release", id: inv.id });
  assert.equal(inv.status, "liberada");
});

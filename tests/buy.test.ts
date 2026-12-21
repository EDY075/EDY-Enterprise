import { gap } from "../src/gap.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { seed } from "../seed.ts";
import type { Actor, Data, Role, Action } from "../shared.ts";
import { buy } from "../server/buy.ts";

const person = (role: Role, id: string = role): Actor => ({
  role,
  id,
  name: id,
  branchId: "sp",
});
const input = (sku: string, qty: number, cents: number) => ({
  sku,
  qty,
  cents,
});
const mouse = input("MOU-100", 100, 7990);
const keyboard = input("TEC-042", 50, 9900);
const purchase = {
  type: "buy.order",
  supplierId: "FOR-1",
  lines: [mouse, keyboard],
  note: "Reposição urgente",
};
const count = (
  sku: string,
  invoice: number,
  n: number,
  damaged = 0,
  accepted = n - damaged,
) => ({ sku, invoice, count: n, damaged, accepted });
const receipt = {
  type: "buy.receive",
  orderId: "PC-1048",
  warehouse: "Principal",
  lines: [count("MOU-100", 100, 95)],
  note: "Faltaram 5",
};
const find = (d: Data, id = "PC-1048") => d.orders.find((o) => o.id === id)!;
function step(d: Data, role: Role, action: Action, id?: string) {
  return buy(d, person(role, id), action);
}

test("Autorização por ação, validação de cadastros e referências", () => {
  const d = seed("sp");
  const sku = { type: "buy.item", sku: "cab-987", name: "Cabo de energia" };
  assert.throws(() => step(d, "conferente", sku), /permissão/);
  step(d, "admin", sku);
  assert.equal(d.items[0].sku, "CAB-987");
  assert.throws(() => step(d, "comprador", sku), /SKU já/);
  assert.throws(
    () => step(d, "comprador", { ...purchase, supplierId: "Inexistente" }),
    /indisponível/,
  );
  for (const lines of [
    [mouse, mouse],
    [],
    [{ ...mouse, cents: 1.6 }],
    [{ ...mouse, sku: "Inexistente" }],
    [{ ...mouse, qty: 0 }],
    [{ ...mouse, qty: 1e10 }],
  ]) {
    assert.throws(() => step(d, "comprador", { ...purchase, lines }));
  }
  assert.throws(
    () => step(d, "comprador", { ...purchase, note: "  " }),
    /motivo/,
  );
  assert.equal(d.orders.length, 10);
});

test("Requisição devolvida, corrigida e autorizada. Três propostas e alçada dupla", () => {
  const d = seed("sp");
  const request = {
    type: "buy.request",
    lines: purchase.lines,
    center: "TI",
    purpose: "Modernização",
    need: "2027-02-20",
    draft: true,
  };
  step(d, "solicitante", request);
  const r = d.requests[0];
  const review = { type: "buy.reviewRequest", id: r.id, decision: "approve" };
  const send = { ...request, type: "buy.submitRequest", id: r.id };
  assert.equal(r.status, "rascunho");
  assert.throws(() => step(d, "gestor", review));
  assert.throws(() => step(d, "solicitante", send, "outra pessoa"));
  step(d, "solicitante", send);
  step(d, "gestor", { ...review, decision: "return", note: "Detalhar motivo" });
  step(d, "solicitante", { ...send, purpose: "Substituir itens danificados" });
  step(d, "gestor", review);
  assert.equal(r.status, "autorizada");
  const offer = {
    type: "buy.quote",
    id: r.id,
    supplierId: "FOR-1",
    days: 3,
    lines: [mouse, keyboard],
  };
  assert.throws(() => step(d, "comprador", { ...offer, lines: [mouse] }));
  step(d, "comprador", offer);
  const choose = { type: "buy.choose", id: r.id, supplierId: "FOR-1" };
  assert.throws(() => step(d, "comprador", choose), /justificativa/);
  step(d, "comprador", {
    ...offer,
    supplierId: "FOR-2",
    lines: [{ ...mouse, cents: 7000 }, keyboard],
  });
  step(d, "comprador", { ...offer, supplierId: "FOR-3", days: 5 });
  assert.throws(() => step(d, "comprador", choose), /justificativa/);
  step(d, "comprador", { ...choose, note: "Entrega mais rápida" });
  assert.throws(() => step(d, "comprador", choose));
  const o = d.orders[0];
  assert.equal(o.requestId, r.id);
  assert.equal(o.lines[0].cents, 7990);
  assert.equal(o.status, "aprovacao");
  const approve = { type: "buy.approveOrder", id: o.id };
  assert.throws(() => step(d, "gestor", approve, o.author), /outra pessoa/);
  step(d, "gestor", approve);
  assert.equal(o.status, "aprovacao");
  assert.throws(() => step(d, "gestor", approve));
  step(d, "gestor", approve, "gestor2");
  assert.equal(o.status, "aberto");
});

test("Contagem parcial, recontagem, complemento e bloqueio de repetição", () => {
  const d = seed("sp");
  const moves = d.moves.length;
  const receive = (a = receipt) => step(d, "conferente", a);
  const decide = (a: Action) => step(d, "gestor", a);
  assert.throws(() => receive({ ...receipt, note: "" }), /justificativa/);
  assert.throws(() => step(d, "comprador", receipt), /permissão/);
  receive();
  assert.throws(() => receive(), /em análise/);
  const action = {
    type: "buy.decide",
    id: d.receipts[0].id,
    decision: "approve",
  };
  assert.throws(() => step(d, "gestor", action, "conferente"), /outra pessoa/);
  assert.throws(() => decide({ ...action, decision: "return" }), /motivo/);
  decide({ ...action, decision: "return", note: "Recontar o último volume" });
  assert.equal(d.moves.length, moves);
  receive();
  const second = { ...action, id: d.receipts[0].id };
  assert.throws(() => decide(action));
  decide(second);
  assert.throws(() => decide(second));
  assert.equal(d.moves.length, moves + 1);
  assert.equal(d.moves[0].qty, 95);
  assert.equal(d.moves[0].receiptId, second.id);
  assert.equal(find(d).status, "parcial");
  assert.equal(d.issues[0].orderId, receipt.orderId);
  assert.throws(() => receive(), /saldo/);
  receive({ ...receipt, lines: [count("MOU-100", 5, 5)] });
  decide({ ...action, id: d.receipts[0].id });
  assert.equal(d.moves[0].qty, 5);
  assert.equal(find(d).lines[0].received, 100);
  assert.equal(find(d).status, "concluido");
  assert.throws(() => receive());
  const issue = {
    type: "buy.issue",
    id: d.issues[0].id,
    due: "2027-01-20",
    owner: "Compras",
    resolve: true,
    note: "Complemento chegou",
  };
  step(d, "comprador", issue);
  assert.equal(d.issues[0].status, "resolvida");
  assert.equal(d.moves.length, moves + 2);
});

test("Múltiplos itens, avaria, excesso, saldo trancado e cancelamento parcial", () => {
  const d = seed("sp");
  step(d, "comprador", purchase);
  const o = d.orders[0];
  for (const id of ["g1", "g2"])
    step(d, "gestor", { type: "buy.approveOrder", id: o.id }, id);
  const receive = (lines: ReceiptLines) =>
    step(d, "conferente", { ...receipt, orderId: o.id, lines });
  const l1 = count(mouse.sku, 100, 110, 5, 100),
    l2 = count(keyboard.sku, 50, 50, 2);
  assert.throws(() => receive([l1]));
  assert.throws(() => receive([{ ...l1, accepted: 101 }, l2]));
  assert.throws(() => receive([l1, { ...l2, accepted: 49 }]));
  receive([l1, l2]);
  const close = {
    type: "buy.cancelOrder",
    id: o.id,
    note: "Fornecedor sem estoque",
  };
  assert.throws(() => step(d, "gestor", close));
  step(d, "gestor", {
    type: "buy.decide",
    id: d.receipts[0].id,
    decision: "approve",
  });
  assert.deepEqual(
    o.lines.map((l) => l.received),
    [100, 48],
  );
  assert.equal(d.moves.filter((m) => m.orderId === o.id).length, 2);
  step(d, "gestor", close);
  assert.equal(o.status, "concluido");
  assert.equal(o.lines[1].cancelled, 2);
});

type ReceiptLines = typeof receipt.lines;
test("Vazio, anexos inválidos, rejeição e rastreabilidade", () => {
  const d = seed("sp");
  const before = d.moves.length;
  assert.throws(() =>
    step(d, "conferente", {
      ...receipt,
      photo: "data:image/svg+xml;base64,aA==",
    }),
  );
  step(d, "conferente", { ...receipt, lines: [count(mouse.sku, 100, 0)] });
  const decision = {
    type: "buy.decide",
    id: d.receipts[0].id,
    decision: "approve",
  };
  assert.throws(() => step(d, "gestor", decision), /Sem unidades/);
  step(d, "gestor", { ...decision, decision: "reject", note: "Veículo vazio" });
  assert.equal(d.moves.length, before);
  assert.equal(d.issues[0].orderId, receipt.orderId);
  assert.equal(d.receipts[0].status, "rejeitado");
});

test("Falta em relação ao saldo com nota e contagem iguais preserva o esperado no histórico", () => {
  const d = seed("sp");
  const partial = {
    ...receipt,
    lines: [{ ...count(mouse.sku, 95, 95), expected: 95 }],
  };
  assert.throws(
    () => step(d, "conferente", { ...partial, note: "" }),
    /justificativa/,
  );
  step(d, "conferente", partial);
  const first = d.receipts[0];
  assert.equal(first.lines[0].expected, 100);
  assert.equal(gap(first.lines[0]), true);
  step(d, "gestor", { type: "buy.decide", id: first.id, decision: "approve" });
  assert.equal(d.issues[0].orderId, receipt.orderId);
  step(d, "conferente", {
    ...receipt,
    note: "",
    lines: [count(mouse.sku, 5, 5)],
  });
  const second = d.receipts[0];
  assert.equal(second.lines[0].expected, 5);
  assert.equal(gap(second.lines[0]), false);
  step(d, "gestor", { type: "buy.decide", id: second.id, decision: "approve" });
  assert.equal(gap(first.lines[0]), true);
  assert.equal(gap(count(mouse.sku, 5, 5)), false);
  assert.equal(gap(count(mouse.sku, 5, 5, 1, 5)), true);
  assert.equal(gap(count(mouse.sku, 5, 6, 0, 5)), true);
  assert.equal(gap(count(mouse.sku, 5, 5, 0, 4)), true);
});

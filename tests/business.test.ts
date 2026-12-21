import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatch } from "../server/dispatch.ts";
import { openStore } from "../server/db.ts";
import { seed } from "../seed.ts";
import { today, due } from "../server/business.ts";
import type { Role, Action } from "../shared.ts";
test("Ciclo comercial, estoque, recebimentos, saldos e versões de documento", async () => {
  const db = await openStore({
    dir: ":memory:",
    demo: true,
    branches: [{ id: "sp", name: "Sede", company: "Teste" }],
    seed,
    execute: dispatch,
  });
  const run = async (role: Role, a: Action, v?: number) =>
    db.apply(
      { id: role, role, name: role, branchId: "sp" },
      a,
      v ?? (await db.read("sp")).version,
      crypto.randomUUID(),
    );
  try {
    const start = await db.read("sp");
    const decide = (id: string) => ({
      type: "buy.decide",
      id,
      decision: "approve",
      rev: 0,
    });
    const one = await db.apply(
      { id: "gestor", name: "Gestor", role: "gestor", branchId: "sp" },
      decide("REC-2046"),
      start.version,
      crypto.randomUUID(),
      true,
    );
    const two = await db.apply(
      { id: "gestor", name: "Gestor", role: "gestor", branchId: "sp" },
      decide("REC-2044"),
      start.version,
      crypto.randomUUID(),
      true,
    );
    assert.equal(two.changedOrderIds, undefined);
    assert.equal(two.data.orders.length, start.data.orders.length);
    assert.equal(
      two.data.receipts.find((r) => r.id === "REC-2046")?.status,
      "aprovado",
    );
    assert.equal(
      two.data.receipts.find((r) => r.id === "REC-2044")?.status,
      "aprovado",
    );
    await assert.rejects(
      run("gestor", decide("REC-2046"), start.version),
      /alterado/,
    );
    await assert.rejects(
      run("gestor", decide("REC-2046"), two.version),
      /alterado/,
    );
    assert.equal(one.version + 1, two.version);
    const initial = await db.read("sp");
    const [x, y] = initial.data.business!.budgets;
    const update = (r: typeof x) => ({
      type: "biz.budget",
      name: r.name,
      id: r.id,
      rev: r.rev,
      month: r.month,
      cents: r.cents + 100,
    });
    await run("gestor", update(x), initial.version);
    await run("gestor", update(y), initial.version);
    await assert.rejects(run("gestor", update(x), initial.version), /alterado/);
    await assert.rejects(
      run("financeiro", {
        type: "biz.expense",
        id: x.id,
        rev: x.rev + 1,
        label: "Excesso",
        cents: x.cents + 101,
      }),
      /saldo/,
    );
    const party = {
      type: "biz.party",
      kind: "customer",
      name: "Cliente de teste",
      taxId: "11111111111",
    };
    await run("gestor", party);
    await assert.rejects(run("gestor", party), /duplicado/);
    const data = (await db.read("sp")).data;
    const client = data.business!.customers.find(
      (c) => c.name === party.name,
    )!.id;
    const sale = {
      type: "biz.sale",
      client,
      warehouse: "Principal",
      due: today(),
      lines: [{ sku: "FON-115", qty: 2, cents: 400 }],
    };
    await assert.rejects(run("conferente", sale));
    await run("gestor", sale);
    const { id } = (await db.read("sp")).data.business!.sales.find(
      (s) => s.client === client,
    )!;
    await run("gestor", { type: "biz.bill", id, rev: 1 });
    assert.equal(
      (await db.read("sp")).data.moves.find((m) => m.saleId === id)?.qty,
      -2,
    );
    const payment = {
      type: "biz.collect",
      id,
      cents: 500,
      ref: "PG01",
      rev: 2,
    };
    await assert.rejects(run("gestor", payment));
    await run("financeiro", payment);
    await assert.rejects(run("financeiro", { ...payment, rev: 3, cents: 300 }));
    await assert.rejects(
      run("financeiro", { ...payment, rev: 3, ref: "PG02" }),
    );
    await run("financeiro", { ...payment, rev: 3, ref: "PG02", cents: 300 });
    assert.equal(
      due((await db.read("sp")).data.business!.sales.find((s) => s.id === id)!),
      0,
    );
  } finally {
    await db.close();
  }
});

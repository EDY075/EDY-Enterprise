import { test } from "node:test";
import assert from "node:assert/strict";
import { seed } from "../seed.ts";
import { dispatch } from "../server/dispatch.ts";
import { openStore } from "../server/db.ts";
import { drain } from "../server/simulation.ts";
import type { Actor } from "../shared.ts";
const actor: Actor = {
  role: "comprador",
  id: "C",
  name: "Laura",
  branchId: "sp",
};
const lines = [{ sku: "MOU-100", qty: 100, cents: 7990 }];
const request = {
  type: "buy.request",
  draft: true,
  lines,
  need: "2099-01-10",
  center: "TI",
  purpose: "Reposição de equipamentos",
};
const order = {
  type: "buy.order",
  supplierId: "FOR-1",
  lines,
  note: "Reposição",
};
test("Rascunho privado não produz integração. Submissão produz tarefa no simulador Fluig.", () => {
  const d = seed("sp");
  dispatch(d, actor, request);
  assert.equal(d.jobs.length, 0);
  dispatch(d, actor, {
    ...request,
    draft: false,
    type: "buy.submitRequest",
    id: d.requests[0].id,
  });
  assert.equal(d.jobs[0].target, "Fluig");
  assert.equal(d.jobs.length, 1);
});
test("Limite e aprovadores válidos são necessários antes de emitir compra", () => {
  const d = seed("sp");
  d.limitCents = 0;
  assert.throws(() => dispatch(d, actor, order), /alçada/);
  d.limitCents = 1000;
  assert.throws(
    () => dispatch(d, { ...actor, managers: 1 }, order),
    /gestores/,
  );
});
test("Financeiro sem permissão de baixa não pode usar o comando, comprador não exporta", () => {
  const d = seed("sp");
  assert.throws(
    () =>
      dispatch(
        d,
        { ...actor, role: "financeiro", finance: ["invoice"] },
        { type: "ledger.settle", id: "TEST" },
      ),
    /vínculo/,
  );
  assert.throws(
    () => dispatch(d, actor, { type: "report.export", report: "faturas" }),
    /autoriza/,
  );
});
test("Tentativa com falha respeita espera, não duplica e fica conciliada", async (t) => {
  const branches = [{ id: "sp", name: "Matriz", company: "Demonstração" }];
  const db = await openStore({
    dir: ":memory:",
    demo: true,
    branches,
    seed,
    execute: dispatch,
  });
  t.after(() => db.close());
  const res = await db.apply(actor, order, 1, crypto.randomUUID());
  const job = res.data.jobs[0];
  await db.apply(
    { ...actor, role: "admin" },
    { type: "admin.sync", failure: true, id: job.id },
    2,
    crypto.randomUUID(),
  );
  assert.equal(await drain(db, branches), 0);
  assert.equal(await drain(db, branches, Date.now() + 90000), 1);
  assert.equal(await drain(db, branches), 0);
  const { data } = await db.read("sp");
  assert.equal(data.jobs[0].attempts, 2);
  assert.equal(data.jobs[0].protocol, "SIM-" + job.eventId.toUpperCase());
});

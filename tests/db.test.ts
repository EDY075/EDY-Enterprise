import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { openStore } from "../server/db.ts";
import { setContext, verify, type Query } from "../server/db-projections.ts";
import { dispatch } from "../server/dispatch.ts";
import { seed } from "../seed.ts";
import type { Action, Role } from "../shared.ts";

test("Projeções transacionais, estorno, devolução, conciliação e RLS", async () => {
  const root = resolve(".cache");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(resolve(root, "db-prova-"));
  const branches = [
    { id: "sp", name: "Sede", company: "Aurora" },
    { id: "rio", name: "Sede", company: "Outra" },
  ];
  const db = await openStore({
    dir,
    branches,
    seed,
    demo: true,
    execute: (d, u, a) => {
      if (a.type === "teste.inconsistente") {
        d.orders[0].lines[0].received++;
        return "Inválido";
      }
      return dispatch(d, u, a);
    },
  });
  const run = async (role: Role, a: Action) =>
    db.apply(
      { role, id: role, name: role, branchId: "sp" },
      a,
      (await db.read("sp")).version,
      randomUUID(),
    );
  try {
    const initial = await db.read("sp");
    await assert.rejects(
      run("admin", { type: "teste.inconsistente" }),
      /divergentes/,
    );
    assert.deepEqual(await db.read("sp"), initial);
    const inv = initial.data.invoices.find((i) => i.status === "conciliada")!;
    const id = inv.id,
      amountCents = inv.lines.reduce((v, l) => v + l.qty * l.cents, 0);
    await run("financeiro", { type: "ledger.release", id });
    await run("financeiro", {
      type: "ledger.settle",
      id,
      amountCents,
      paidAt: inv.issued,
      reference: "REC-001",
    });
    const undo = await run("financeiro", {
      type: "ledger.reverse",
      id,
      note: "Correção da baixa",
    });
    await run("gestor", {
      type: "ledger.decide",
      id: undo.data.adjustments[0].id,
      approve: true,
    });
    const move = initial.data.moves.find((m) => m.orderId === inv.orderId)!;
    const ret = await run("conferente", {
      type: "ledger.return",
      moveId: move.id,
      qty: 1,
      cancel: false,
      note: "Produto avariado",
    });
    await run("gestor", {
      type: "ledger.decide",
      id: ret.data.adjustments[0].id,
      approve: true,
    });
    const copy = await db.dump();
    assert.equal(copy.branches[0].requests.length, 6);
    assert.equal(copy.branches[1].version, 1);
  } finally {
    await db.close();
  }

  const sql = await PGlite.create(resolve(dir, "pg"));
  try {
    await sql.transaction(async (tx) => {
      const q: Query = (query, params = []) => tx.query(query, params);
      await setContext(q, ["demo", "Aurora", "sp"], true);
      assert.equal(
        (await q("SELECT current_user AS name")).rows[0].name,
        "edy_local_app",
      );
      const state = (await q("SELECT * FROM edy_branch_v1")).rows;
      assert.equal(state.length, 1);
      assert.equal(state[0].branch, "sp");
      const totals = await verify(q, ["demo", "Aurora", "sp"], state[0].data);
      assert.equal(Number(totals.stock), 165);
      assert.equal(Number(totals.settled), 0);
      assert.equal(
        (
          await q(
            "SELECT * FROM edy_settlements_v1 WHERE reversed_at IS NOT NULL",
          )
        ).rows.length,
        1,
      );
      assert.equal(
        (
          await q(
            "SELECT * FROM edy_moves_v1 WHERE kind='devolução' AND qty=-1 AND origin IS NOT NULL",
          )
        ).rows.length,
        1,
      );
      await setContext(q, ["demo", "Outra", "rio"], true);
      for (const table of [
        "orders",
        "lines",
        "requests",
        "settlements",
        "moves",
        "branch",
        "payables",
      ]) {
        assert.equal(
          (await q("SELECT * FROM edy_" + table + "_v1 WHERE branch='sp'")).rows
            .length,
          0,
        );
      }
      await setContext(q, ["oidc", "Aurora", "sp"], true);
      assert.equal((await q("SELECT * FROM edy_branch_v1")).rows.length, 0);
    });
    await assert.rejects(
      sql.transaction(async (tx) => {
        await setContext(
          (q, p = []) => tx.query(q, p),
          ["demo", "Aurora", "sp"],
          true,
        );
        await tx.query(
          "INSERT INTO edy_branch_v1 VALUES ('demo','Outra','teste',1,'{}')",
        );
      }),
      /row-level security/i,
    );
    await sql.transaction(async (tx) => {
      await tx.query("SET LOCAL ROLE edy_local_app");
      assert.equal(
        (await tx.query("SELECT * FROM edy_branch_v1")).rows.length,
        0,
      );
    });
  } finally {
    await sql.close();
    if (dir.startsWith(resolve(root, "db-prova-")))
      rmSync(dir, { recursive: true, force: true });
  }
});

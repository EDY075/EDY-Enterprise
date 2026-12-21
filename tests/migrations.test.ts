import { procurementTables } from "../server/procurement-db.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { openStore } from "../server/db.ts";
import { migrate } from "../server/migrations.ts";
import { seed } from "../seed.ts";
import { dispatch } from "../server/dispatch.ts";

const roots = resolve(".cache");
const branches = [{ id: "sp", company: "Exemplo", name: "Matriz" }];
const actor = {
  id: "admin",
  name: "Alex",
  role: "admin" as const,
  branchId: "sp",
};
const options = { demo: true, branches, seed, execute: dispatch };
const action = { type: "admin.limit", cents: 53200 };
const manifest = "SELECT * FROM edy_schema_migrations ORDER BY version";

test("esquema novo, falha transacional, reaplicação e histórico alterado", async () => {
  const db = await PGlite.create();
  const exists = async () =>
    (await db.query("SELECT to_regclass('edy_schema_migrations') AS tab"))
      .rows[0];
  const start = () =>
    db.transaction((tx) => migrate((s, p = []) => tx.query(s, p), true));
  try {
    await assert.rejects(
      db.transaction((tx) =>
        migrate(async (s, p = []) => {
          if (s.includes("CREATE TABLE IF NOT EXISTS edy_payables_v1"))
            throw Error("interrupção simulada");
          return tx.query(s, p);
        }, true),
      ),
      /interrupção simulada/,
    );
    assert.deepEqual(await exists(), { tab: null });
    assert.deepEqual(
      (await db.query("SELECT to_regclass('edy_branch_v1') AS tab")).rows,
      [{ tab: null }],
    );
    await start();
    const history = (await db.query<any>(manifest)).rows;
    assert.deepEqual(
      history.map((r) => r.version),
      [1, 2, 3, 4, 5, 6, 7],
    );
    assert.ok(
      history.every(
        (r) =>
          r.name &&
          r.applied_at &&
          r.applied_by &&
          /^[a-f0-9]{64}$/.test(r.checksum),
      ),
    );
    await start();
    assert.deepEqual((await db.query(manifest)).rows, history);
    await db.query(
      "UPDATE edy_schema_migrations SET checksum='adulterado' WHERE version=1",
    );
    await assert.rejects(start(), /Histórico de migrações incompatível/);
    await db.query(
      "UPDATE edy_schema_migrations SET checksum=$1 WHERE version=1",
      [history[0].checksum],
    );
    await db.query("DELETE FROM edy_schema_migrations WHERE version=2");
    await assert.rejects(start(), /Histórico de migrações incompatível/);
  } finally {
    await db.close();
  }
});

test("adoção do banco sem histórico preserva pedidos, revisão e idempotência", async () => {
  mkdirSync(roots, { recursive: true });
  const dir = mkdtempSync(resolve(roots, "migracao-"));
  const open = (sourceOnly = false) =>
    openStore({ ...options, dir, sourceOnly });
  const id = randomUUID();
  try {
    await assert.rejects(open(true), /ausente/);
    const initial = await open();
    const original = await (async () => {
      try {
        await initial.apply(actor, action, 1, id);
        return await initial.dump();
      } finally {
        await initial.close();
      }
    })();
    // A estrutura anterior possuía as tabelas de negócio sem o manifesto.
    const pg = await PGlite.create(resolve(dir, "pg"));
    try {
      await pg.query("UPDATE edy_branch_v1 SET data=$1::jsonb", [
        JSON.stringify(original.branches[0].data),
      ]);
      for (const table of procurementTables.toReversed())
        await pg.query("DROP TABLE " + table);
      await pg.query("DROP TABLE edy_documents_v1");
      await pg.query("ALTER TABLE edy_orders_v1 DROP COLUMN sort_key");
      await pg.query("DROP TABLE edy_schema_migrations");
    } finally {
      await pg.close();
    }
    const source = await open(true);
    try {
      assert.deepEqual(await source.dump(), original);
      await assert.rejects(source.restore(original), /somente para exportação/);
      await assert.rejects(
        source.apply(actor, action, 2, randomUUID()),
        /somente para exportação/,
      );
    } finally {
      await source.close();
    }
    const check = await PGlite.create(resolve(dir, "pg"));
    try {
      assert.deepEqual(
        (
          await check.query(
            "SELECT to_regclass('edy_schema_migrations') AS tab",
          )
        ).rows,
        [{ tab: null }],
      );
      await check.query(
        "ALTER TABLE edy_orders_v1 DROP COLUMN document, DROP COLUMN created_at",
      );
    } finally {
      await check.close();
    }
    const upgraded = await open();
    try {
      assert.deepEqual(await upgraded.dump(), original);
      assert.equal((await upgraded.apply(actor, action, 1, id)).replayed, true);
      const slice = await upgraded.listOrders("sp", () => ({
        start: 0,
        limit: 2,
        status: undefined,
        token: String,
      }));
      assert.equal(slice.items.length, 2);
      assert.ok(slice.items.every((order: any) => order.id));
    } finally {
      await upgraded.close();
    }
    const after = await open(true);
    try {
      assert.deepEqual(await after.dump(), original);
    } finally {
      await after.close();
    }
  } finally {
    if (dir.startsWith(resolve(roots, "migracao-")))
      rmSync(dir, { recursive: true, force: true });
  }
});

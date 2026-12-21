import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  existsSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import jpeg from "jpeg-js";
import { config } from "../server/config.ts";
import { openStore } from "../server/db.ts";
import { seed } from "../seed.ts";
import { dispatch } from "../server/dispatch.ts";
import { backupCycle } from "../server/backup-cycle.ts";
import { restoreBackup, exportBackup } from "../server/backup.ts";

function setup() {
  const base = resolve(import.meta.dirname, "../.cache");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(resolve(base, "ledger-backup-"));
  const env = {
    EDY_MODE: "demo",
    EDY_DATA_DIR: resolve(dir, "source"),
    EDY_BACKUP_DIR: resolve(dir, "backups"),
    EDY_BACKUP_WORK_DIR: resolve(dir, "work"),
  };
  const cfg = config(env);
  return { env, cfg, dir };
}

test("falhas de origem, volumes sobrepostos ou destino inválido não confirmam ciclos", async () => {
  const { dir, env, cfg } = setup();
  await assert.rejects(
    exportBackup(resolve(dir, "ausente.json"), cfg),
    /ausente/,
  );
  assert.equal(existsSync(cfg.dir), false);
  await assert.rejects(
    backupCycle({ ...env, EDY_BACKUP_DIR: resolve(cfg.dir, "pg") }),
    /separados/,
  );
  await assert.rejects(
    backupCycle({ ...env, EDY_BACKUP_WORK_DIR: env.EDY_BACKUP_DIR }),
    /separados/,
  );
  const file = resolve(dir, "original");
  writeFileSync(file, "preservado");
  await assert.rejects(backupCycle({ ...env, EDY_BACKUP_DIR: file }));
  await assert.rejects(exportBackup(file, cfg), /já existe/);
  assert.equal(readFileSync(file, "utf8"), "preservado");
  const result = spawnSync(process.execPath, ["server/backup-cycle.ts"], {
    env: { ...process.env, ...env, EDY_DATABASE_URL: "" },
    cwd: resolve(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stderr.trim()).verified, false);
  assert.equal(existsSync(cfg.dir), false);
  for (const cycle of readdirSync(env.EDY_BACKUP_DIR))
    assert.equal(
      existsSync(resolve(env.EDY_BACKUP_DIR, cycle, "verified.json")),
      false,
    );
});

test("ciclo completo verifica filiais, anexo, idempotência e persistência de banco reaberto sem alterar originais", async () => {
  const { env, cfg, dir } = setup();
  const actor = {
    id: "admin",
    name: "Teste",
    role: "admin" as const,
    branchId: "sp",
  };
  const options = {
    demo: true,
    dir: cfg.dir,
    branches: cfg.access().branches,
    execute: dispatch,
    seed: (id: string) => {
      const data = seed(id);
      if (id === "sp") {
        const bytes = jpeg.encode({
          width: 2,
          height: 2,
          data: Buffer.alloc(16, 128),
        }).data;
        data.receipts[0]!.photo =
          "data:image/jpeg;base64," + bytes.toString("base64");
      }
      return data;
    },
  };
  const db = await openStore(options);
  const requestId = randomUUID();
  const action = { type: "admin.limit", cents: 45678 };
  try {
    await db.apply(actor, action, 1, requestId);
    await assert.rejects(backupCycle(env), /em uso/);
  } finally {
    await db.close();
  }
  const work = env.EDY_BACKUP_WORK_DIR;
  const witness = resolve(work, "preservar.txt");
  writeFileSync(witness, "antes");
  const result = await backupCycle(env);
  assert.equal(result.verified, true);
  assert.equal(result.requests, 1);
  assert.equal(result.branches, 4);
  assert.deepEqual(readdirSync(work), ["preservar.txt"]);
  const folder = resolve(env.EDY_BACKUP_DIR, result.cycle);
  const proof = JSON.parse(
    readFileSync(resolve(folder, "verified.json"), "utf8"),
  );
  assert.deepEqual(proof, result);
  const archive = resolve(folder, "backup.json");
  const original = readFileSync(archive, "utf8");
  const edited = JSON.parse(original);
  assert.match(
    edited.payload.branches[0].data.receipts[0].photo,
    /^data:image\/jpeg;base64,/,
  );
  edited.payload.branches[0].version = 10;
  const forged = resolve(dir, "alterado.json");
  writeFileSync(forged, JSON.stringify(edited));
  const target = resolve(dir, "restored");
  await assert.rejects(restoreBackup(forged, target, cfg), /inválida/);
  assert.equal(existsSync(target), false);
  await assert.rejects(restoreBackup(archive, cfg.dir, cfg), /destino/);
  await restoreBackup(archive, target, cfg);
  await assert.rejects(restoreBackup(archive, target, cfg), { code: "EEXIST" });
  const copy = await openStore({ ...options, dir: target });
  try {
    assert.equal(
      (await copy.apply(actor, action, 1, requestId)).replayed,
      true,
    );
    assert.equal((await copy.read("sp")).version, 2);
    assert.equal((await copy.read("sp")).data.limitCents, 45678);
  } finally {
    await copy.close();
  }
  assert.equal(readFileSync(archive, "utf8"), original);
  assert.equal(readFileSync(witness, "utf8"), "antes");
});

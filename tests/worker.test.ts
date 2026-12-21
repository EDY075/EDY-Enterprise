import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { openStore } from "../server/db.ts";
import { dispatch } from "../server/dispatch.ts";
import { seed } from "../seed.ts";
import { simulationCycle, type QueueStore } from "../server/simulation.ts";
import { processQueue, workerConfig } from "../server/worker.ts";

const base = {
  EDY_SIMULATOR: "1",
  EDY_DATABASE_URL: "postgresql://postgres.invalid/laboratorio",
};
const clean = { confirmed: 0, conflicts: 0, failures: 0, exhausted: 0 };

test("Worker separado recusa ambiente, conector e banco incompatíveis antes de conectar", () => {
  assert.equal(workerConfig(base).connector, "simulation");
  for (const change of [
    { EDY_SIMULATOR: undefined },
    { EDY_SIMULATOR: "0" },
    { EDY_MODE: "oidc" },
    { EDY_ENV: "staging" },
    { EDY_ENV: "production" },
    { EDY_CONNECTOR: "externo" },
    { EDY_DATABASE_URL: undefined },
    { EDY_DATABASE_URL: "file:///tmp/worker" },
    { EDY_DATABASE_URL: "postgresql://teste.invalid/" },
  ])
    assert.throws(() => workerConfig({ ...base, ...change }));
  const secret = randomUUID();
  const run = spawnSync(process.execPath, ["server/worker.ts"], {
    cwd: new URL("../", import.meta.url),
    env: {
      SystemRoot: process.env.SystemRoot,
      EDY_SIMULATOR: "1",
      EDY_DATABASE_URL: "file:///" + secret,
    },
    windowsHide: true,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Worker indisponível/);
  assert.ok(!(run.stderr + run.stdout).includes(secret));
});

test("Dois ciclos na mesma revisão registram um único envio e preservam o isolamento", async (t) => {
  const branches = [
    { id: "sp", company: "A", name: "Sede" },
    { id: "rio", company: "B", name: "Filial" },
  ];
  const db = await openStore({
    dir: ":memory:",
    demo: true,
    branches,
    seed,
    execute: dispatch,
  });
  t.after(() => db.close());
  async function enqueue(branchId: string, label: string) {
    const { version } = await db.read(branchId);
    const res = await db.apply(
      { id: "operador", branchId, name: "Comprador", role: "comprador" },
      { type: "buy.item", sku: label, name: "Produto de teste" },
      version,
      randomUUID(),
    );
    return res.data.jobs[0];
  }
  const oldest = await enqueue("sp", "PRIMEIRO");
  const second = await enqueue("sp", "SEGUNDO");
  const snapshot = await db.read("sp");
  const same: QueueStore = { ...db, read: async () => snapshot };
  const active = branches.slice(0, 1);
  const both = await Promise.all([
    simulationCycle(same, active),
    simulationCycle(same, active),
  ]);
  assert.equal(both[0].confirmed + both[1].confirmed, 1);
  assert.equal(both[0].conflicts + both[1].conflicts, 1);
  const state = await db.read("sp");
  assert.equal(state.version, snapshot.version + 1);
  assert.equal(
    state.data.jobs[1].protocol,
    "SIM-" + oldest.eventId.toUpperCase(),
  );
  assert.equal(state.data.jobs[0].attempts, 0);
  assert.equal(
    state.data.events.filter((e) => e.type === "admin.sync").length,
    1,
  );
  assert.deepEqual((await db.read("rio")).data.jobs, []);

  const stale: QueueStore = {
    ...db,
    read: async () => ({ ...state, version: snapshot.version }),
  };
  assert.equal((await simulationCycle(stale, active)).conflicts, 1);
  const actor = {
    role: "admin" as const,
    id: "admin",
    name: "Administrador",
    branchId: "sp",
  };
  for (let i = 0; i < 5; i++) {
    const version = (await db.read("sp")).version;
    await db.apply(
      actor,
      { type: "admin.sync", id: second.id, failure: true },
      version,
      randomUUID(),
    );
  }
  await enqueue("rio", "TERCEIRO");
  const stats = await simulationCycle(db, branches, Date.now() + 3600000);
  assert.deepEqual(stats, { ...clean, confirmed: 1, exhausted: 1 });
  assert.equal((await db.read("sp")).data.jobs[0].attempts, 5);
  await enqueue("rio", "QUARTO");
  const unavailable: QueueStore = {
    ...db,
    read: async (id) => {
      if (id === "sp") throw Error("Filial indisponível");
      return db.read(id);
    },
  };
  assert.deepEqual(await simulationCycle(unavailable, branches), {
    ...clean,
    confirmed: 1,
    failures: 1,
  });
});

test("Uma falha transitória usa espera progressiva limitada, sem revelar detalhes", async () => {
  const stop = new AbortController();
  const delays: number[] = [];
  const logs: string[] = [];
  let attempt = 0;
  const secret = randomUUID();
  await processQueue(
    async () => {
      if (++attempt <= 8) throw Error(secret);
      if (attempt === 9) return { ...clean, confirmed: 1 };
      return clean;
    },
    stop.signal,
    (s) => logs.push(s),
    async (ms) => {
      delays.push(ms);
      if (delays.length === 10) stop.abort();
    },
  );
  assert.deepEqual(
    delays,
    [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 500, 5000],
  );
  assert.equal(logs.length, 9);
  assert.ok(!logs.join("").includes(secret));
});

test("O encerramento aguarda a operação ativa e dispensa novo ciclo", async () => {
  const controller = new AbortController();
  let finished = false;
  let started = 0;
  const job = processQueue(
    async () => {
      started++;
      controller.abort();
      await new Promise<void>((resolve) => setImmediate(resolve));
      finished = true;
      return clean;
    },
    controller.signal,
    () => {},
    async () => assert.fail("Espera após saída"),
  );
  assert.equal(finished, false);
  await job;
  assert.equal(finished, true);
  assert.equal(started, 1);
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { openStore } from "../server/db.ts";
import { buildApp } from "../server/api.ts";
import { config, demoAccess } from "../server/config.ts";
import { dispatch } from "../server/dispatch.ts";
import { empty } from "../seed.ts";

const url = process.env.EDY_LOAD_TEST_URL;
if (url !== undefined) {
  const target = URL.parse(url);
  if (
    !target ||
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    target.hostname !== "127.0.0.1" ||
    target.pathname !== "/edy_load_disposable" ||
    target.hash ||
    (target.search && target.search !== "?sslmode=disable")
  )
    throw Error(
      "Use somente PostgreSQL local 127.0.0.1/edy_load_disposable ou omita EDY_LOAD_TEST_URL para PGlite.",
    );
}
const rounds = 10;
const branches = [
  { ...demoAccess.branches[0], company: "Concorrência " + randomUUID() },
];
const users = Array.from({ length: 50 }, (_, n) => ({
  id: "gestor-" + n,
  name: "Gestor " + n,
  role: "gestor",
  branches: ["sp"],
}));
const cfg = config({});
cfg.access = () => ({ branches, users });
const sku = "TEST-100",
  cents = 7990;
const qtyFor = (i) => (i % 2 === 0 ? 95 : 100);
function fixture() {
  const d = empty();
  d.items.push({ sku, name: "Item de teste" });
  d.suppliers.push({ id: "FOR", name: "Fornecedor de teste" });
  for (let i = 0; i < rounds; i++) {
    const orderId = "PC-" + i,
      at = new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      count = qtyFor(i);
    d.orders.push({
      id: orderId,
      at,
      author: "comprador",
      approvals: ["aprovador"],
      supplierId: "FOR",
      status: "aberto",
      lines: [{ sku, cents, qty: 100, received: 0, cancelled: 0 }],
    });
    d.receipts.push({
      id: "RC-" + i,
      orderId,
      at,
      warehouse: "Principal",
      author: "conferente",
      status: "revisao",
      lines: [
        {
          sku,
          expected: 100,
          invoice: 100,
          count,
          accepted: count,
          damaged: 0,
        },
      ],
      note: count === 100 ? "" : "Entrega parcial",
    });
    d.invoices.push({
      id: "FAT-" + i,
      number: String(100 + i),
      orderId,
      at,
      due: "2026-03-31",
      author: "financeiro",
      status: "bloqueada",
      lines: [{ sku, cents, qty: 100 }],
    });
  }
  return d;
}
const times = { read: [], write: [], stale: [], replay: [], reused: [] };
const percentile = (values) =>
  Math.ceil(
    [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1],
  );
const db = await openStore({
  dir: ":memory:",
  url,
  branches,
  seed: fixture,
  execute: dispatch,
  demo: true,
});
let app;
try {
  app = await buildApp(db, cfg, false);
  const base = (await app.listen({ host: "127.0.0.1", port: 0 })) + "/api/v1";
  const sessions = await Promise.all(
    users.map(async (user) => {
      const res = await fetch(base + "/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id }),
      });
      assert.equal(res.status, 200);
      const { actor, csrf } = await res.json();
      assert.equal(actor.id, user.id);
      return {
        actor: actor.id,
        headers: {
          "x-branch": "sp",
          "x-csrf": csrf,
          cookie: res.headers.get("set-cookie").split(";")[0],
        },
      };
    }),
  );
  assert.equal(new Set(sessions.map((s) => s.headers.cookie)).size, 50);
  async function decision(cmd, body = { decision: "approve" }) {
    const started = performance.now();
    const response = await fetch(
      base + "/receipts/RC-" + cmd.index + "/decisions",
      {
        method: "POST",
        headers: {
          ...cmd.session.headers,
          "Content-Type": "application/json",
          "If-Match": '"' + cmd.version + '"',
          "Idempotency-Key": cmd.key,
          Prefer: "return=changes",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      },
    );
    const json = await response.json();
    const ms = performance.now() - started;
    const { status } = response;
    if (status === 412) times.stale.push(ms);
    else if (status === 409) times.reused.push(ms);
    else if (status === 200) times[json.replayed ? "replay" : "write"].push(ms);
    else assert.fail("Decisão HTTP " + status + " · " + json.error);
    return { status, json, cmd };
  }
  async function read(session, version) {
    const started = performance.now();
    const res = await fetch(base + "/orders?limit=50", {
      headers: session.headers,
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(res.status, 200);
    const { items } = await res.json();
    times.read.push(performance.now() - started);
    const current = Number(JSON.parse(res.headers.get("etag")));
    assert.ok(current === version || current === version + 1);
    assert.equal(items.length, rounds);
    for (let i = 0; i < rounds; i++) {
      const order = items.find((o) => o.id === "PC-" + i);
      const accepted = i < current - 1 ? qtyFor(i) : 0;
      assert.equal(order.lines[0].received, accepted);
      assert.equal(
        order.status,
        !accepted ? "aberto" : accepted === 100 ? "concluido" : "parcial",
      );
    }
  }
  const winners = [];
  const start = performance.now();
  for (let index = 0; index < rounds; index++) {
    const version = index + 1;
    // Disputa da mesma revisão com dez chaves distintas. Leitores veem um dos dois estados completos.
    const results = await Promise.all(
      sessions.map((session, n) =>
        n % 5 === index % 5
          ? decision({ session, index, version, key: randomUUID() })
          : read(session, version),
      ),
    );
    const writes = results.filter(Boolean);
    assert.equal(writes.filter((r) => r.status === 412).length, 9);
    const accepted = writes.filter((r) => r.status === 200);
    assert.equal(accepted.length, 1);
    const { cmd, json } = accepted[0];
    assert.equal(json.replayed, false);
    assert.equal(json.version, version + 1);
    assert.equal(json.revision, version + 1);
    assert.equal(json.data.orders.length, 1);
    assert.equal(json.data.orders[0].lines[0].received, qtyFor(index));
    winners.push(cmd);
    const [duplicate, conflict] = await Promise.all([
      decision(cmd),
      decision(cmd, { decision: "return", note: "Outro comando" }),
    ]);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.json.replayed, true);
    assert.equal(duplicate.json.revision, version + 1);
    assert.equal(conflict.status, 409);
  }
  const late = await decision(winners[0]);
  assert.equal(late.json.replayed, true);
  assert.equal(late.json.revision, 2);
  assert.equal(late.json.version, rounds + 1);
  const duration = Math.ceil(performance.now() - start);
  const snapshot = await db.dump();
  assert.equal(snapshot.branches.length, 1);
  const { version, data, requests } = snapshot.branches[0];
  assert.equal(version, rounds + 1);
  for (const rows of [data.events, data.moves, data.jobs, requests])
    assert.equal(rows.length, rounds);
  assert.equal(new Set(data.moves.map((m) => m.id)).size, rounds);
  assert.equal(new Set(data.events.map((e) => e.id)).size, rounds);
  assert.equal(data.issues.length, rounds / 2);
  for (const { index, session, key } of winners) {
    const orderId = "PC-" + index,
      receiptId = "RC-" + index,
      qty = qtyFor(index);
    const req = requests.find((x) => x.request_id === key);
    assert.equal(req.actor, session.actor);
    assert.equal(req.revision, index + 2);
    const receipt = data.receipts.find((r) => r.id === receiptId);
    assert.equal(receipt.status, "aprovado");
    assert.equal(receipt.decidedBy, session.actor);
    const entries = data.moves.filter((m) => m.receiptId === receiptId);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].qty, qty);
    assert.equal(entries[0].orderId, orderId);
    assert.equal(
      data.orders.find((o) => o.id === orderId).lines[0].received,
      qty,
    );
    assert.equal(
      data.invoices.find((i) => i.orderId === orderId).status,
      qty === 100 ? "conciliada" : "bloqueada",
    );
    const event = data.events.find((e) => e.ref === orderId);
    assert.equal(event.type, "buy.decide");
    assert.equal(event.userId, session.actor);
    assert.equal(data.jobs.filter((j) => j.eventId === event.id).length, 1);
  }
  const stock = data.moves.reduce((n, m) => n + m.qty, 0);
  assert.equal(stock, 975);
  const counts = Object.fromEntries(
    Object.entries(times).map(([k, v]) => [k, v.length]),
  );
  assert.deepEqual(counts, {
    read: 400,
    write: 10,
    stale: 90,
    replay: 11,
    reused: 10,
  });
  console.log(
    JSON.stringify({
      driver: url ? "PostgreSQL" : "PGlite memory",
      concurrentSessions: 50,
      rounds,
      counts,
      p95_ms: Object.fromEntries(
        Object.entries(times).map(([k, v]) => [k, percentile(v)]),
      ),
      duration_ms: duration,
      version,
      entries: data.moves.length,
      events: data.events.length,
      jobs: data.jobs.length,
      stock,
      forecastCents: stock * cents,
      verified: true,
    }),
  );
} finally {
  try {
    await app?.close();
  } finally {
    await db.close();
  }
}

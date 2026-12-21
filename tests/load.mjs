import { openStore } from "../server/db.ts";
import { config, demoAccess } from "../server/config.ts";
import { dispatch } from "../server/dispatch.ts";
import { buildApp } from "../server/api.ts";
import { seed } from "../seed.ts";
import assert from "node:assert/strict";

const url = process.env.EDY_LOAD_TEST_URL;
if (
  !url ||
  new URL(url).hostname !== "127.0.0.1" ||
  new URL(url).pathname !== "/edy_load_disposable"
)
  throw Error("Use somente banco local dedicado edy_load_disposable.");
const size = Number(process.env.EDY_LOAD_N || 100000);
const branches = [
  { ...demoAccess.branches[0], company: "Laboratório " + crypto.randomUUID() },
];
function fixture() {
  const d = seed("sp");
  const order = d.orders[0];
  for (let i = 0; i < size - 10; i++)
    d.orders.push({
      ...order,
      id: "PC-" + (20000 + i),
      at: new Date(1770000000000 - i * 3600000).toISOString(),
    });
  return d;
}
console.time("prepare");
const db = await openStore({
  url,
  dir: ":memory:",
  branches,
  seed: fixture,
  execute: dispatch,
  demo: true,
});
console.timeEnd("prepare");
const cfg = config({});
cfg.access = () => ({ branches, users: demoAccess.users });
const app = await buildApp(db, cfg, false);
try {
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const headers = await Promise.all(
    Array.from({ length: 50 }, async () => {
      const res = await fetch(base + "/api/v1/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: "gestor" }),
      });
      assert.equal(res.status, 200);
      const { csrf } = await res.json();
      return {
        "x-branch": "sp",
        "x-csrf": csrf,
        cookie: res.headers.get("set-cookie").split(";")[0],
      };
    }),
  );
  const timings = [];
  await Promise.all(
    headers.map(async (h, i) => {
      let next = "";
      for (let pass = 0; pass < 5; pass++) {
        const start = performance.now();
        const res = await fetch(
          base +
            "/api/v1/orders?limit=50" +
            (i % 2 ? "&status=aberto" : "") +
            next,
          { headers: h },
        );
        const body = await res.json();
        assert.equal(res.status, 200);
        assert.equal(body.items.length, 50);
        assert.ok(body.nextCursor);
        next = "&cursor=" + body.nextCursor;
        timings.push(performance.now() - start);
      }
    }),
  );
  timings.sort((a, b) => a - b);
  console.log({
    orders: size,
    concurrentSessions: 50,
    requests: timings.length,
    pageSize: 50,
    p95_ms: Math.ceil(timings[Math.ceil(timings.length * 0.95) - 1]),
    max_ms: Math.ceil(timings.at(-1)),
  });
  for (const [i, id] of ["REC-2044", "REC-2046", "REC-2043"].entries()) {
    const start = performance.now();
    const res = await fetch(base + "/api/v1/receipts/" + id + "/decisions", {
      method: "POST",
      headers: {
        ...headers[i],
        Prefer: "return=changes",
        "Content-Type": "application/json",
        "If-Match": '"' + (i + 1) + '"',
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({ decision: "approve" }),
    });
    const bytes = await res.arrayBuffer();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Preference-Applied"), "return=changes");
    assert.ok(bytes.byteLength < 50000);
    assert.equal(JSON.parse(Buffer.from(bytes)).data.orders.length, 1);
    console.log({
      decision: id,
      ms: Math.ceil(performance.now() - start),
      bytes: bytes.byteLength,
    });
  }
} finally {
  await app.close();
  await db.close();
}

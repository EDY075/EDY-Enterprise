import assert from "node:assert/strict";
const base = "http://127.0.0.1:" + (process.env.EDY_PORT || 3280);
for (const [route, status] of [
  ["/health/live", "ok"],
  ["/health/ready", "ready"],
]) {
  const response = await fetch(base + route, {
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, status);
}
const resp = await fetch(base + "/api/v1/login", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ userId: "gestor" }),
});
assert.equal(resp.status, 200);
const { actor, csrf } = await resp.json();
assert.equal(actor.branchId, "sp");
const result = await fetch(base + "/api/v1/orders?limit=2", {
  headers: {
    cookie: resp.headers.get("set-cookie").split(";")[0],
    "x-branch": actor.branchId,
    "x-csrf": csrf,
  },
});
assert.equal(result.status, 200);
assert.equal((await result.json()).items.length, 2);
assert.equal((await fetch(base + "/api/v1/state")).status, 401);
console.log(
  "Implantação local conferida. Saúde, autenticação, autorização e consulta de pedidos.",
);

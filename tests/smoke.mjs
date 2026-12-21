import assert from "node:assert/strict";
import { openStore } from "../server/db.ts";
import { buildApp } from "../server/api.ts";
import { config, demoAccess } from "../server/config.ts";
import { dispatch } from "../server/dispatch.ts";
import { seed } from "../seed.ts";

const db = await openStore({
  demo: true,
  dir: ":memory:",
  branches: demoAccess.branches,
  seed,
  execute: dispatch,
});
const app = await buildApp(db, config({}));
try {
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const html = await (await fetch(base)).text();
  assert.match(html, /EDY Enterprise/);
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
  assert.ok(assets.length >= 2);
  for (const [, asset] of assets) {
    const res = await fetch(base + asset);
    assert.equal(res.status, 200);
    assert.ok((await res.arrayBuffer()).byteLength > 0);
  }
  const login = await fetch(base + "/api/v1/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId: "gestor" }),
  });
  assert.equal(login.status, 200);
  const { csrf, actor } = await login.json();
  const headers = {
    "x-branch": actor.branchId,
    "x-csrf": csrf,
    cookie: login.headers.get("set-cookie").split(";")[0],
  };
  const state = await (await fetch(base + "/api/v1/state", { headers })).json();
  assert.equal(
    state.data.orders.find((o) => o.id === "PC-1048").lines[0].qty,
    100,
  );
  console.log("Interface, arquivos, sessão, filial e PC-1048 disponíveis.");
} finally {
  await app.close();
  await db.close();
}

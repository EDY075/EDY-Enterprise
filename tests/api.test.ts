import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../server/api.ts";
import { config, demoAccess } from "../server/config.ts";
import { openStore } from "../server/db.ts";
import { seed } from "../seed.ts";
import { dispatch } from "../server/dispatch.ts";
import type { Actor } from "../shared.ts";

const opts = {
  demo: true,
  dir: ":memory:",
  branches: demoAccess.branches,
  seed,
  execute: dispatch,
};
const admin: Actor = {
  id: "admin",
  role: "admin",
  name: "Bianca Lopes",
  branchId: "sp",
};
const action = { type: "admin.limit", cents: 65500 };

test("API local, segregação entre filiais, sessão e repetição", async (t) => {
  const db = await openStore(opts);
  const cfg = config({});
  const users = structuredClone(demoAccess);
  cfg.access = () => users;
  const api = await buildApp(db, cfg, false);
  t.after(async () => {
    await api.close();
    await db.close();
  });
  type Headers = Record<string, string>;
  const get = (path: string, headers: Headers = {}) =>
    api.inject({ url: "/api/v1/" + path, headers });
  const post = (path: string, payload: object, headers: Headers = {}) =>
    api.inject({ method: "POST", url: "/api/v1/" + path, headers, payload });
  async function login(userId: string) {
    const res = await post("login", { userId });
    assert.equal(res.statusCode, 200, res.body);
    const cookie = "edy_session=" + res.cookies[0].value;
    return {
      cookie,
      "x-csrf": res.json().csrf,
      "x-branch": res.json().actor.branchId,
    };
  }
  await t.test(
    "Acesso por filial, encerramento imediato e operações restritas",
    async () => {
      const admin = await login("admin");
      const original = await login("financeiro");
      const manager = await login("gestor");
      const h = async () => ({
        ...admin,
        "if-match": '"' + (await db.read("sp")).version + '"',
        "idempotency-key": randomUUID(),
      });
      const change = (mode: string) => ({
        type: "admin.access",
        id: "financeiro",
        mode,
        reason: "Revisão periódica",
        denied: ["ledger.settle"],
      });
      assert.equal((await get("operations", manager)).statusCode, 403);
      assert.equal((await get("operations", admin)).statusCode, 200);
      assert.equal(
        (
          await post("action", change("suspended"), {
            ...(await h()),
            ...manager,
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (await post("action", { ...change("active"), id: "admin" }, await h()))
          .statusCode,
        403,
      );
      assert.equal(
        (await post("action", change("suspended"), await h())).statusCode,
        200,
      );
      assert.equal((await get("state", original)).statusCode, 401);
      assert.equal(
        (await get("state", await login("financeiro"))).statusCode,
        403,
      );
      assert.equal((await db.read("rio")).data.restrictions, undefined);
      assert.equal(
        (await post("action", change("readonly"), await h())).statusCode,
        200,
      );
      const user = await login("financeiro");
      assert.equal(
        (await get("state", user)).json().data.restrictions,
        undefined,
      );
      assert.equal(
        (
          await post(
            "action",
            { type: "report.export", report: "pedidos" },
            { ...(await h()), ...user },
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (await post("action", change("active"), await h())).statusCode,
        200,
      );
      assert.equal(
        (
          await post(
            "action",
            { type: "ledger.settle" },
            { ...(await h()), ...(await login("financeiro")) },
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (await get("state", admin)).json().data.restrictions[0].mode,
        "active",
      );
    },
  );
  await t.test(
    "bloqueia origem externa, host falso e sessão ausente",
    async () => {
      assert.equal(
        (await get("session", { host: "empresa.invalid" })).statusCode,
        403,
      );
      assert.equal(
        (
          await post(
            "login",
            { userId: "admin" },
            { origin: "https://empresa.invalid" },
          )
        ).statusCode,
        403,
      );
      assert.equal((await get("state")).statusCode, 401);
      assert.equal(
        (await post("login", { userId: "desconhecido" })).statusCode,
        401,
      );
      assert.equal((await get("session")).json().actor, null);
      assert.equal(
        (await post("login", { userId: "a".repeat(600 * 1024) })).statusCode,
        413,
      );
    },
  );
  await t.test("rotação de sessão, CSRF, escopo e revogação", async () => {
    const hdr = await login("conferente-sp");
    assert.equal(
      (await post("branch", { branchId: "rio" }, hdr)).statusCode,
      403,
    );
    assert.equal(
      (await get("state", { ...hdr, "x-branch": "campinas" })).statusCode,
      409,
    );
    assert.equal(
      (await post("logout", {}, { ...hdr, "x-csrf": "invalido" })).statusCode,
      403,
    );
    assert.equal((await post("logout", {}, hdr)).statusCode, 200);
    assert.equal((await get("state", hdr)).statusCode, 401);
    const global = await login("comprador");
    const branch = await post("branch", { branchId: "rio" }, global);
    assert.equal(branch.json().actor.branchId, "rio");
    assert.equal((await get("state", global)).statusCode, 401);
    const revoked = await login("conferente-niteroi");
    users.users = users.users.filter((u) => u.id !== "conferente-niteroi");
    assert.equal((await get("state", revoked)).statusCode, 401);
  });
  await t.test(
    "duas abas não compartilham contexto obsoleto no mesmo navegador",
    async () => {
      const original = await login("gestor");
      const login2 = await post("login", { userId: "comprador" }, original);
      const active = {
        ...original,
        cookie: "edy_session=" + login2.cookies[0].value,
      };
      assert.equal((await get("state", original)).statusCode, 401);
      assert.equal((await get("state", active)).statusCode, 403);
      assert.equal((await post("action", action, active)).statusCode, 403);
      const valid = { ...active, "x-csrf": login2.json().csrf };
      assert.equal((await get("state", valid)).statusCode, 200);
      const switched = await post("branch", { branchId: "rio" }, valid);
      const newHeaders = {
        ...valid,
        cookie: "edy_session=" + switched.cookies[0].value,
        "x-csrf": switched.json().csrf,
      };
      assert.equal((await get("state", newHeaders)).statusCode, 409);
      assert.equal((await post("action", action, newHeaders)).statusCode, 409);
      const next = await post("login", { userId: "financeiro" }, newHeaders);
      assert.equal(next.json().actor.branchId, "rio");
    },
  );
  await t.test(
    "restringe requisições em rascunho, compras e documentos financeiros",
    async () => {
      const h = await login("solicitante");
      const state = (await get("state", h)).json();
      assert.equal(state.data.orders.length, 0);
      assert.equal(state.data.invoices.length, 0);
      const sku = state.data.items[0].sku;
      const draft = await post(
        "action",
        {
          type: "buy.request",
          draft: true,
          center: "Logística",
          purpose: "Teste",
          need: "2028-01-01",
          lines: [{ sku, qty: 5 }],
        },
        {
          ...h,
          "if-match": '"' + state.version + '"',
          "idempotency-key": randomUUID(),
        },
      );
      assert.equal(draft.statusCode, 200, draft.body);
      const id = draft.json().data.requests[0].id;
      const manager = (await get("state", await login("gestor"))).json();
      assert.equal(
        manager.data.requests.some((r: { id: string }) => r.id === id),
        false,
      );
      const clerk = (await get("state", await login("conferente"))).json();
      assert.equal(clerk.data.invoices.length, 0);
      const buyer = (await get("state", await login("comprador"))).json();
      assert.equal(buyer.data.orders.length, manager.data.orders.length);
      assert.equal(buyer.data.invoices.length, manager.data.invoices.length);
    },
  );
  const limitKey = randomUUID();
  await t.test("confere alçada, versão, idempotência e auditoria", async () => {
    const h = await login("admin");
    const current = await get("state", h);
    assert.equal(current.statusCode, 200, current.body);
    const version = current.json().version;
    const before = current.json().data.events.length;
    const key = limitKey;
    const headers = {
      ...h,
      prefer: "return=changes",
      "if-match": '"' + version + '"',
      "idempotency-key": key,
    };
    assert.equal(
      (await post("action", action, { ...h, "idempotency-key": key }))
        .statusCode,
      428,
    );
    assert.equal(
      (
        await post("action", action, {
          ...headers,
          ...(await login("auditor")),
        })
      ).statusCode,
      403,
    );
    assert.equal(
      (
        await post("action", action, {
          ...headers,
          ...(await login("comprador")),
        })
      ).statusCode,
      422,
    );
    const pair = await Promise.all([
      post("action", action, headers),
      post("action", action, headers),
    ]);
    assert.equal(pair[0].statusCode, 200, pair[0].body);
    for (const res of pair) {
      const body = res.json();
      if (body.replayed) {
        assert.ok(body.data.orders.length);
        assert.equal(body.mergeOrders, undefined);
      } else {
        assert.equal(body.mergeOrders, true);
        assert.deepEqual(body.data.orders, []);
      }
    }
    assert.deepEqual(pair.map((x) => x.json().replayed).sort(), [false, true]);
    assert.equal(
      (await post("action", { ...action, cents: 5000 }, headers)).statusCode,
      409,
    );
    assert.equal(
      (
        await post("action", action, {
          ...headers,
          "idempotency-key": randomUUID(),
        })
      ).statusCode,
      412,
    );
    const after = (await get("state", h)).json();
    assert.equal(after.version, version + 1);
    assert.equal(after.data.events.length, before + 1);
    assert.equal(after.data.limitCents, action.cents);
    assert.notEqual((await db.read("rio")).data.limitCents, action.cents);
  });
  await t.test(
    "OpenAPI, paginação e comandos com idempotência por REST",
    async () => {
      const spec = (await get("openapi.json")).json();
      assert.equal(spec.openapi, "3.1.0");
      assert.ok(spec.paths["/receipts/{id}/decisions"].post);
      const hdr = await login("conferente");
      assert.equal(
        (await get("warehouses/Principal", hdr)).json().item.name,
        "Principal",
      );
      const first = (await get("orders?limit=1", hdr)).json();
      assert.equal(first.items.length, 1);
      const second = (
        await get("orders?cursor=" + first.nextCursor + "&limit=1", hdr)
      ).json();
      assert.notEqual(first.items[0].id, second.items[0].id);
      assert.equal((await get("orders?limit=300", hdr)).statusCode, 400);
      const order = (await get("orders/PC-1048", hdr)).json().item;
      assert.equal(order.id, "PC-1048");
      const action = {
        warehouse: "Principal",
        lines: [
          { sku: "MOU-100", count: 95, accepted: 95, damaged: 0, invoice: 100 },
        ],
        note: "Falta de 5.",
      };
      const headers = {
        ...hdr,
        "idempotency-key": randomUUID(),
        "if-match": '"' + first.version + '"',
      };
      const path = "orders/PC-1048/receipts";
      assert.equal(
        (await post(path, { ...action, orderId: "PC-1047" }, headers))
          .statusCode,
        400,
      );
      const approved = await post(path, action, headers);
      assert.equal(approved.statusCode, 200, approved.body);
      assert.equal((await post(path, action, headers)).json().replayed, true);
      assert.equal(
        (await get("orders?cursor=" + first.nextCursor, hdr)).statusCode,
        409,
      );
      const filtered = (await get("receipts?status=revisao", hdr)).json();
      assert.equal(
        filtered.items.filter(
          (r: { orderId: string }) => r.orderId === order.id,
        ).length,
        1,
      );
    },
  );
  await t.test(
    "cópia lógica restaura dados e chaves de repetição em outro banco",
    async () => {
      const copy = await db.dump();
      const isolated = await openStore(opts);
      try {
        await isolated.restore(copy);
        assert.deepEqual(await isolated.dump(), copy);
        await assert.rejects(isolated.restore(copy), /utilizado/);
        const saved = copy.branches[0].requests.find(
          (r: { request_id: string }) => r.request_id === limitKey,
        );
        const result = await isolated.apply(admin, action, 1, saved.request_id);
        assert.equal(result.replayed, true);
      } finally {
        await isolated.close();
      }
    },
  );
});

test("configuração inválida de identidade falha antes do acesso", () => {
  assert.throws(() => config({ EDY_MODE: "oidc" }), /EDY_ORIGIN/);
  assert.throws(() => config({ EDY_MODE: "oidkc" }), /EDY_MODE/);
});
test(
  "PostgreSQL nativo, comandos concorrentes em filial descartável",
  { skip: !process.env.EDY_TEST_DATABASE_URL },
  async () => {
    const branch = {
      id: "teste-" + randomUUID(),
      company: "Teste",
      name: "Isolada",
    };
    const db = await openStore({
      ...opts,
      branches: [branch],
      url: process.env.EDY_TEST_DATABASE_URL,
    });
    try {
      const actor = { ...admin, branchId: branch.id };
      const run = () => db.apply(actor, action, 1, randomUUID());
      const results = await Promise.allSettled([run(), run()]);
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal((await db.read(branch.id)).version, 2);
    } finally {
      await db.close();
    }
  },
);

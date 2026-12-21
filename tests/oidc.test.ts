import { test } from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { writeFileSync, unlinkSync } from "node:fs";
import { buildApp } from "../server/api.ts";
import { config } from "../server/config.ts";
import { openStore } from "../server/db.ts";
import { dispatch } from "../server/dispatch.ts";
import { seed } from "../seed.ts";

// Somente o provedor é simulado. A sessão usa Fastify e o cliente OIDC real.
test("OIDC local, vínculo e ciclo da sessão", async (t) => {
  const issuer = "https://identidade.invalid";
  const host = "empresa.invalid";
  const origin = "https://" + host;
  const clientId = "app-local";
  const file = new URL("./.oidc-" + randomUUID() + ".json", import.meta.url);
  const acl = {
    branches: [{ id: "matriz", company: "Exemplo", name: "Matriz" }],
    users: [
      {
        id: "gestor",
        name: "Pessoa de teste",
        role: "gestor",
        subject: "s1",
        branches: ["matriz"],
      },
    ],
  };
  const save = () => writeFileSync(file, JSON.stringify(acl));
  save();
  t.after(() => unlinkSync(file));
  const cfg = config({
    EDY_MODE: "oidc",
    EDY_ORIGIN: origin,
    EDY_OIDC_ISSUER: issuer,
    EDY_OIDC_CLIENT_ID: clientId,
    EDY_OIDC_SECRET: randomUUID(),
    EDY_ACCESS_FILE: fileURLToPath(file),
  });
  const db = await openStore({
    dir: ":memory:",
    demo: false,
    branches: cfg.access().branches,
    seed,
    execute: dispatch,
  });
  t.after(async () => db.close());

  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const headers = { alg: "RS256", kid: "local", typ: "JWT" };
  let nonce = "",
    challenge = "",
    subject = "s1",
    amr = ["mfa"],
    acr = "",
    exchanges = 0;
  const blocked: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      if (req.url === issuer + "/.well-known/openid-configuration") {
        return Response.json({
          issuer,
          authorization_endpoint: issuer + "/authorize",
          token_endpoint: issuer + "/token",
          jwks_uri: issuer + "/jwks",
          response_types_supported: ["code"],
          id_token_signing_alg_values_supported: ["RS256"],
          subject_types_supported: ["public"],
        });
      }
      if (req.url === issuer + "/jwks")
        return Response.json({
          keys: [
            {
              ...publicKey.export({ format: "jwk" }),
              kid: "local",
              alg: "RS256",
              use: "sig",
            },
          ],
        });
      if (req.url !== issuer + "/token") {
        blocked.push(req.url);
        throw Error("Destino inesperado");
      }
      const fields = new URLSearchParams(await req.text());
      assert.equal(fields.get("grant_type"), "authorization_code");
      assert.equal(
        fields.get("redirect_uri"),
        origin + "/api/v1/oidc/callback",
      );
      assert.equal(
        createHash("sha256")
          .update(fields.get("code_verifier") || "")
          .digest("base64url"),
        challenge,
      );
      exchanges++;
      const iat = Math.floor(Date.now() / 1000);
      const claims = {
        iss: issuer,
        aud: clientId,
        sub: subject,
        iat,
        exp: iat + 60,
        nonce,
        amr,
        acr,
      };
      const payload = encode(headers) + "." + encode(claims);
      const id_token =
        payload +
        "." +
        sign("RSA-SHA256", Buffer.from(payload), privateKey).toString(
          "base64url",
        );
      return Response.json({
        id_token,
        access_token: randomUUID(),
        token_type: "Bearer",
        expires_in: 60,
      });
    },
  );
  const app = await buildApp(db, cfg, false);
  t.after(async () => app.close());
  const get = (url: string, cookie = "") =>
    app.inject({ url: "/api/v1/" + url, headers: { host, cookie } });
  async function begin() {
    const r = await get("oidc/login");
    assert.equal(r.statusCode, 302, r.body);
    const next = new URL(r.headers.location!);
    assert.equal(next.origin, issuer);
    const query = next.searchParams;
    nonce = query.get("nonce")!;
    challenge = query.get("code_challenge")!;
    assert.ok(nonce && challenge && query.get("state"));
    assert.equal(query.get("code_challenge_method"), "S256");
    const cookie =
      "__Host-edy-oidc=" +
      r.cookies.find((c) => c.name === "__Host-edy-oidc")!.value;
    const url =
      "oidc/callback?code=" +
      randomUUID() +
      "&state=" +
      encodeURIComponent(query.get("state")!);
    return { url, cookie, query, finish: () => get(url, cookie) };
  }
  await t.test(
    "perfil de demonstração indisponível e lista de pessoas oculta",
    async () => {
      const res = await get("session");
      assert.deepEqual(res.json().users, []);
      assert.equal(res.json().demo, false);
      assert.equal(
        (
          await app.inject({
            url: "/api/v1/login",
            method: "POST",
            headers: { host },
            payload: { userId: "gestor" },
          })
        ).statusCode,
        403,
      );
    },
  );
  await t.test(
    "rejeita state incorreto, reutilização e nonce incorreto",
    async () => {
      const flow = await begin();
      assert.equal((await get(flow.url + "x", flow.cookie)).statusCode, 401);
      assert.equal((await flow.finish()).statusCode, 401);
      assert.equal(exchanges, 0);
      const second = await begin();
      nonce = "incorreto";
      assert.equal((await second.finish()).statusCode, 401);
    },
  );
  await t.test("recusa usuário sem vínculo e gestor sem MFA", async () => {
    subject = "sem-vinculo";
    const denied = await (await begin()).finish();
    assert.equal(denied.statusCode, 403, denied.body);
    assert.match(denied.json().error, /vínculo/);
    subject = "s1";
    amr = ["pwd"];
    const res = await (await begin()).finish();
    assert.equal(res.statusCode, 403, res.body);
    assert.match(res.json().error, /multifator/);
  });
  await t.test(
    "aceita MFA, cria cookie protegido e encerra sessão",
    async () => {
      amr = ["pwd", "mfa"];
      const flow = await begin();
      const result = await flow.finish();
      assert.equal(result.statusCode, 302, result.body);
      assert.equal((await flow.finish()).statusCode, 401);
      const c = result.cookies.find((c) => c.name === "__Host-edy")!;
      assert.equal(c.secure, true);
      assert.equal(c.httpOnly, true);
      assert.equal(c.path, "/");
      const cookie = c.name + "=" + c.value;
      const session = (await get("session", cookie)).json();
      assert.equal(session.actor.id, "gestor");
      assert.equal(session.actor.branchId, "matriz");
      const out = await app.inject({
        url: "/api/v1/logout",
        method: "POST",
        headers: { host, cookie, "x-csrf": session.csrf },
        payload: {},
      });
      assert.equal(out.statusCode, 200);
      assert.equal((await get("session", cookie)).json().actor, null);
    },
  );
  await t.test(
    "ACR configurado prevalece e remoção do vínculo revoga a sessão",
    async () => {
      cfg.oidc!.acr = "mfa-forte";
      const denied = await begin();
      assert.equal(denied.query.get("acr_values"), "mfa-forte");
      assert.equal((await denied.finish()).statusCode, 403);
      acr = "mfa-forte";
      const result = await (await begin()).finish();
      assert.equal(result.statusCode, 302);
      const c = result.cookies.find((c) => c.name === "__Host-edy")!;
      const cookie = c.name + "=" + c.value;
      assert.equal((await get("session", cookie)).json().actor.id, "gestor");
      acl.users.length = 0;
      save();
      assert.equal((await get("session", cookie)).json().actor, null);
      assert.equal((await get("state", cookie)).statusCode, 401);
    },
  );
  assert.deepEqual(blocked, []);
});

import { swagger } from "./swagger.ts";
import { operations } from "./operations.ts";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import files from "@fastify/static";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as oidc from "openid-client";
import type { Actor, Action, Data } from "../shared.ts";
import { Problem, type Store } from "./db.ts";
import {
  commands,
  mapCommand,
  openapi,
  paginate,
  pageWindow,
  resources,
} from "./routes.ts";
import type { Account, Config } from "./config.ts";

type Session = {
  actor: Actor;
  subject?: string;
  csrf: string;
  expires: number;
};
const token = () => randomBytes(32).toString("base64url");
const prefix = "/api/v1";
const ttl = 8 * 3600;
const fail = (code: number, msg: string): never => {
  throw new Problem(code, msg);
};

import { scopeData } from "./scope.ts";
export async function buildApp(store: Store, cfg: Config, serve = true) {
  const app = Fastify({
    bodyLimit: 600 * 1024,
    requestTimeout: 30000,
    connectionTimeout: 30000,
  });
  const metrics = operations(
    app,
    cfg.env !== "development" || process.env.EDY_HTTP_LOG === "1",
  );
  const sessions = new Map<string, Session>();
  const pending = new Map<
    string,
    { nonce: string; state: string; verifier: string; expires: number }
  >();
  const auth = cfg.oidc;
  const cookieId = auth
    ? "__Host-edy"
    : serve
      ? "edy_demo_rc3_" + cfg.port
      : "edy_session";
  const common = {
    secure: !!auth,
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
  };
  await app.register(cookie);
  app.addHook("onRequest", async (req, reply) => {
    reply.headers({
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "content-security-policy":
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    const host = req.headers.host;
    const origin = auth?.origin ?? "http://" + host;
    if (
      !host ||
      (auth
        ? host !== new URL(origin).host
        : !/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host))
    )
      fail(403, "Host não autorizado.");
    if (req.headers.origin && req.headers.origin !== origin)
      fail(403, "Origem não autorizada.");
    if (req.method === "POST") {
      if (req.headers["sec-fetch-site"] === "cross-site")
        fail(403, "Origem não autorizada.");
      if (
        req.headers["content-type"]?.split(";")[0].trim() !== "application/json"
      )
        fail(415, "Envie um objeto JSON.");
    }
  });
  app.setErrorHandler((e: any, req, reply) => {
    if (e instanceof Problem)
      return reply.code(e.statusCode).send({ error: e.message });
    if (e.statusCode === 400 || e.statusCode === 413)
      return reply.code(e.statusCode).send({
        error:
          e.statusCode === 413 ? "Arquivo grande demais." : "JSON inválido.",
      });
    console.error("Falha de serviço", req.id, e.code || "INTERNAL");
    return reply.code(500).send({
      error:
        "Não foi possível concluir. Verifique a situação antes de repetir.",
      traceId: req.id,
    });
  });
  app.setNotFoundHandler((_, reply) =>
    reply.code(404).send({ error: "Recurso inexistente." }),
  );
  const prune = () => {
    const now = Date.now();
    for (const [id, s] of sessions) if (s.expires <= now) sessions.delete(id);
    for (const [id, s] of pending) if (s.expires <= now) pending.delete(id);
  };
  const resolveSession = (req: FastifyRequest) => {
    const key = req.cookies[cookieId];
    const session = key ? sessions.get(key) : undefined;
    if (!session || !key) return;
    const user = cfg.access().users.find((u) => u.id === session.actor.id);
    if (
      !user ||
      user.subject !== session.subject ||
      user.role !== session.actor.role ||
      JSON.stringify(user.finance) !== JSON.stringify(session.actor.finance) ||
      !user.branches.includes(session.actor.branchId) ||
      Date.now() >= session.expires
    ) {
      sessions.delete(key);
      return;
    }
    return session;
  };
  const requireSession = (req: FastifyRequest, branch = false) => {
    const s =
      resolveSession(req) ?? fail(401, "Sessão expirada. Entre novamente.");
    if (
      (req.method === "POST" || req.headers["x-csrf"] !== undefined) &&
      s.csrf !== req.headers["x-csrf"]
    )
      fail(403, "Sessão alterada. Atualize a página.");
    if (branch && s.actor.branchId !== req.headers["x-branch"])
      fail(409, "Filial alterada. Atualize a página.");
    return s;
  };
  app.addHook("preHandler", async (req) => {
    const s = resolveSession(req);
    if (
      !s ||
      ["/login", "/logout", "/branch"].some(
        (p) => req.routeOptions.url === prefix + p,
      ) ||
      !req.url.startsWith(prefix + "/")
    )
      return;
    const rule = await store.restriction(s.actor);
    if (rule?.mode === "suspended") {
      sessions.delete(req.cookies[cookieId]!);
      fail(403, "Acesso suspenso nesta filial.");
    }
    if (req.method === "POST" && rule?.mode === "readonly")
      fail(403, "Acesso somente para consulta nesta filial.");
  });
  app.get(prefix + "/operations", async (req) => {
    const { actor } = requireSession(req, true);
    if (actor.role !== "admin")
      return fail(403, "Acesso restrito à administração.");
    const state = await store.read(actor.branchId, true);
    return metrics(state.data.jobs);
  });
  const describe = (s?: Session) => {
    const acl = cfg.access();
    const allowed = acl.users.find((u) => u.id === s?.actor.id)?.branches ?? [];
    return {
      actor: s?.actor ?? null,
      env: cfg.env,
      members:
        s?.actor.role === "admin"
          ? acl.users
              .filter((u) => u.branches.includes(s.actor.branchId))
              .map(({ id, name, role, finance }) => ({
                id,
                name,
                role,
                finance,
              }))
          : undefined,
      users: auth
        ? []
        : acl.users.map(({ id, name, role }) => ({ id, name, role })),
      branches: acl.branches.filter((b) => allowed.includes(b.id)),
      demo: !auth,
      csrf: s?.csrf ?? "",
    };
  };
  const setSession = (
    req: FastifyRequest,
    reply: FastifyReply,
    user: Account,
    branchId = user.branches[0],
  ) => {
    prune();
    sessions.delete(req.cookies[cookieId] ?? "");
    if (sessions.size >= 4096) fail(429, "Limite de sessões atingido.");
    const id = token();
    const actor = {
      finance: user.finance,
      id: user.id,
      name: user.name,
      role: user.role,
      branchId,
    };
    const s: Session = {
      actor,
      subject: user.subject,
      csrf: token(),
      expires: Date.now() + ttl * 1000,
    };
    sessions.set(id, s);
    reply.setCookie(cookieId, id, { ...common, maxAge: ttl });
    return describe(s);
  };
  app.get(prefix + "/session", async (req) => describe(resolveSession(req)));
  app.post<{ Body: { userId: string } }>(
    prefix + "/login",
    async (req, reply) => {
      if (auth) fail(403, "Use o acesso corporativo.");
      const user =
        cfg.access().users.find((u) => u.id === req.body?.userId) ??
        fail(401, "Perfil inválido.");
      const current = resolveSession(req)?.actor.branchId;
      return setSession(
        req,
        reply,
        user,
        current && user.branches.includes(current) ? current : undefined,
      );
    },
  );
  app.post(prefix + "/logout", async (req, reply) => {
    requireSession(req);
    sessions.delete(req.cookies[cookieId]!);
    reply.clearCookie(cookieId, common);
    return describe();
  });
  app.post<{ Body: { branchId: string } }>(
    prefix + "/branch",
    async (req, reply) => {
      const s = requireSession(req);
      const user = cfg.access().users.find((u) => u.id === s.actor.id);
      if (!user || !user.branches.includes(req.body?.branchId))
        return fail(403, "Filial não autorizada.");
      return setSession(req, reply, user, req.body.branchId);
    },
  );
  if (auth) {
    const config = await oidc.discovery(
      new URL(auth.issuer),
      auth.clientId,
      auth.secret,
    );
    const redirect_uri = auth.origin + prefix + "/oidc/callback";
    const flowCookie = "__Host-edy-oidc";
    app.get(prefix + "/oidc/login", async (req, reply) => {
      prune();
      if (pending.size >= 512) fail(429, "Tente entrar novamente mais tarde.");
      const id = token(),
        nonce = oidc.randomNonce(),
        state = oidc.randomState(),
        verifier = oidc.randomPKCECodeVerifier();
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri,
        scope: "openid",
        nonce,
        state,
        code_challenge_method: "S256",
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        ...(auth.acr ? { acr_values: auth.acr } : {}),
      });
      pending.set(id, { nonce, state, verifier, expires: Date.now() + 300000 });
      reply.setCookie(flowCookie, id, { ...common, maxAge: 300 });
      return reply.redirect(url.href);
    });
    app.get(prefix + "/oidc/callback", async (req, reply) => {
      const id = req.cookies[flowCookie] ?? "";
      const flow = pending.get(id);
      pending.delete(id);
      reply.clearCookie(flowCookie, common);
      if (!flow || flow.expires <= Date.now())
        return fail(401, "Autorização expirada.");
      const current = new URL(redirect_uri);
      current.search = new URL(req.url, auth.origin).search;
      const tokens = await oidc
        .authorizationCodeGrant(config, current, {
          expectedNonce: flow.nonce,
          expectedState: flow.state,
          pkceCodeVerifier: flow.verifier,
          idTokenExpected: true,
        })
        .catch(() => fail(401, "Identidade não validada."));
      const claims = tokens.claims();
      const user = cfg.access().users.find((u) => u.subject === claims?.sub);
      if (!user || !claims) return fail(403, "Usuário sem vínculo ativo.");
      if (
        ["admin", "gestor", "financeiro"].includes(user.role) &&
        !(auth.acr
          ? claims.acr === auth.acr
          : Array.isArray(claims.amr) && claims.amr.includes("mfa"))
      )
        fail(403, "Exigida autenticação multifator.");
      setSession(req, reply, user);
      return reply.redirect("/");
    });
  }
  app.get<{ Params: { branch: string; id: string } }>(
    prefix + "/evidence/:branch/:id",
    async (req, reply) => {
      const { actor } = requireSession(req);
      if (
        req.params.branch !== actor.branchId ||
        !["gestor", "conferente", "admin", "auditor"].includes(actor.role)
      )
        return fail(403, "Acesso ao anexo recusado.");
      const file = await store.evidence(actor.branchId, req.params.id);
      if (!file) return fail(404, "Evidência indisponível.");
      return reply
        .type("image/jpeg")
        .header("Cross-Origin-Resource-Policy", "same-origin")
        .send(file);
    },
  );
  app.get("/health/live", async () => ({ status: "ok" }));
  app.get("/health/ready", async (_req, reply) => {
    try {
      const branch = cfg.access().branches[0];
      await store.listOrders(branch.id, () => ({
        start: 0,
        limit: 1,
        status: undefined,
        token: () => "",
      }));
      return { status: "ready" };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });
  app.get(prefix + "/state", async (req, reply) => {
    const s = requireSession(req, true);
    const state = await store.read(
      s.actor.branchId,
      req.headers["x-orders"] === "workspace",
    );
    reply.header("etag", '"' + state.version + '"');
    const data = scopeData(state.data, s.actor);
    return { ...state, data };
  });
  swagger(app);
  app.get(prefix + "/openapi.json", async () => openapi(!auth));
  for (const name of Object.keys(resources) as (keyof typeof resources)[]) {
    for (const route of ["/" + name, "/" + name + "/:id"]) {
      app.get<{
        Params: { id?: string };
        Querystring: Record<string, unknown>;
      }>(prefix + route, async (req, reply) => {
        const { actor } = requireSession(req, true);
        if (
          name === "orders" &&
          !req.params.id &&
          actor.role !== "solicitante"
        ) {
          const result = await store.listOrders(actor.branchId, (v) =>
            pageWindow(req.query, actor, name, v),
          );

          reply.header("etag", '"' + result.version + '"');
          return result;
        }
        const { data, version } = await store.read(actor.branchId);
        reply.header("etag", '"' + version + '"');
        return paginate(
          scopeData(data, actor),
          actor,
          version,
          name,
          req.query,
          req.params.id,
        );
      });
    }
  }
  for (const path of ["/action", ...Object.keys(commands)]) {
    app.post<{ Body: Action; Params: { id?: string } }>(
      prefix + path,
      async (req, reply) => {
        const s = requireSession(req, true);
        if (s.actor.role === "auditor")
          fail(403, "Auditoria é somente leitura.");
        const action = mapCommand(req.body, commands[path], req.params.id);
        if (
          typeof action.type !== "string" ||
          !action.type ||
          action.type.length > 80
        )
          fail(400, "Ação inválida.");
        if (
          action.type.startsWith("connector.") ||
          (auth && action.type === "admin.sync")
        )
          return fail(403, "Operação reservada ao serviço de integração.");
        if (action.type === "admin.access") {
          const member = cfg
            .access()
            .users.find(
              (u) =>
                u.id === action.id && u.branches.includes(s.actor.branchId),
            );
          if (
            s.actor.role !== "admin" ||
            !member ||
            member.role === "admin" ||
            !Array.isArray(action.denied) ||
            (member.role !== "financeiro" && action.denied.length)
          )
            return fail(403, "Este vínculo não pode ser alterado.");
        }
        const id = req.headers["idempotency-key"];
        if (
          typeof id !== "string" ||
          !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)
        )
          return fail(400, "Chave de repetição inválida.");
        const match = /^"(\d+)"$/.exec(req.headers["if-match"] ?? "");
        if (!match) return fail(428, "Informe a versão do registro.");
        const managers = cfg
          .access()
          .users.filter(
            (u) => u.role === "gestor" && u.branches.includes(s.actor.branchId),
          ).length;
        const result = await store.apply(
          { ...s.actor, managers },
          action,
          Number(match[1]),
          id,
          req.headers.prefer === "return=changes",
        );
        reply.header("etag", '"' + result.version + '"');
        if (action.type === "admin.access" && !result.replayed)
          for (const [key, entry] of sessions) {
            if (
              entry.actor.id === action.id &&
              entry.actor.branchId === s.actor.branchId
            )
              sessions.delete(key);
          }
        const { changedOrderIds, ...response } = result;
        const data = scopeData(result.data, s.actor);
        if (
          req.headers.prefer === "return=changes" &&
          changedOrderIds &&
          !result.replayed
        ) {
          reply.header("Preference-Applied", "return=changes");
          data.orders = data.orders.filter((order) =>
            changedOrderIds.has(order.id),
          );
          return { ...response, data, mergeOrders: true };
        }
        return { ...response, data };
      },
    );
  }
  if (serve)
    await app.register(files, {
      root: fileURLToPath(new URL("../dist/", import.meta.url)),
      dotfiles: "deny",
      cacheControl: false,
    });
  return app;
}

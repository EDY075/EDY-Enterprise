import { test } from "node:test";
import assert from "node:assert/strict";
import { cycle, deliver, mapEvent } from "../server/connectors.ts";
import { openStore } from "../server/db.ts";
import { dispatch } from "../server/dispatch.ts";
import { demoAccess, config } from "../server/config.ts";
import { buildApp } from "../server/api.ts";
import { seed } from "../seed.ts";
import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";
const branch = demoAccess.branches[0];
test("Adaptadores EDY · resposta perdida, consulta de protocolo, escopo e recusa de confirmação manual", async (t) => {
  mkdirSync(".cache", { recursive: true });
  const tokenFile = ".cache/token-test-" + crypto.randomUUID();
  const token = crypto.randomUUID();
  writeFileSync(tokenFile, token, { flag: "wx" });
  t.after(() => unlinkSync(tokenFile));
  const cfg = {
    Fluig: { origin: "https://fluig.invalid", process: "compras", tokenFile },
    Protheus: { origin: "https://protheus.invalid", tokenFile },
    branches: {
      sp: { company: branch.company, companyCode: "01", branchCode: "001" },
    },
  };
  const db = await openStore({
    dir: ":memory:",
    demo: true,
    branches: [branch],
    seed,
    execute: dispatch,
  });
  t.after(() => db.close());
  const api = await buildApp(db, config({}), false);
  t.after(() => api.close());
  const user = {
    id: "conferente",
    role: "conferente" as const,
    name: "Equipe",
    branchId: "sp",
  };
  const first = await db.apply(
    user,
    {
      type: "buy.receive",
      orderId: "PC-1048",
      warehouse: "Principal",
      lines: [
        { sku: "MOU-100", invoice: 100, count: 95, damaged: 0, accepted: 95 },
      ],
      note: "Falta de cinco.",
    },
    1,
    crypto.randomUUID(),
  );
  const job = first.data.jobs[0];
  assert.equal(job.target, "Fluig");
  assert.throws(() => mapEvent(job, { ...branch, company: "Outra" }, cfg));
  const form = mapEvent(job, branch, cfg);
  assert.ok("workflow" in form);
  assert.equal(form.workflow.formFields.purchaseOrder, "PC-1048");
  assert.equal(JSON.parse(form.workflow.formFields.lines)[0].qty, 95);
  const accepted = new Map();
  let sends = 0;
  const mock: typeof fetch = async (input, opts) => {
    assert.ok(
      String(input).startsWith("https://fluig.invalid/edy/v1/fluig/events/") ||
        String(input).startsWith(
          "https://protheus.invalid/edy/v1/protheus/events/",
        ),
    );
    const headers = new Headers(opts?.headers);
    assert.equal(headers.get("authorization"), "Bearer " + token);
    const key = headers.get("idempotency-key");
    if (opts?.method === "GET")
      return accepted.has(key)
        ? Response.json(accepted.get(key))
        : new Response("", { status: 404 });
    assert.equal(opts?.method, "PUT");
    sends++;
    const body = JSON.parse(String(opts.body));
    assert.equal(key, body.eventId);
    const ack = { ...body, protocol: "LAB-" + sends };
    accepted.set(key, ack);
    if (sends === 1) throw Error("Interrupção após confirmação");
    return Response.json(ack);
  };
  await assert.rejects(deliver(job, branch, cfg, mock), /Interrupção/);
  const run = () =>
    cycle(db, [branch], cfg, new AbortController().signal, mock);
  assert.equal((await run()).confirmed, 1);
  assert.equal((await run()).confirmed, 0);
  assert.equal(sends, 1);
  const after = await db.read("sp");
  assert.equal(after.data.jobs[0].protocol, "LAB-1");
  const second = await db.apply(
    { ...user, role: "gestor", id: "gestor" },
    { type: "buy.decide", id: after.data.receipts[0].id, decision: "approve" },
    after.version,
    crypto.randomUUID(),
  );
  const posting = mapEvent(second.data.jobs[0], branch, cfg);
  assert.ok("posting" in posting);
  assert.equal(posting.posting.lines[0].quantity, 95);
  await assert.rejects(
    deliver(second.data.jobs[0], branch, cfg, async () =>
      Response.json({ ...posting, branchCode: "002", protocol: "FALSO" }),
    ),
    /divergente/,
  );
  assert.equal((await run()).confirmed, 1);
  assert.equal(sends, 2);
  const login = await api.inject({
    url: "/api/v1/login",
    method: "POST",
    payload: { userId: "admin" },
  });
  const forged = await api.inject({
    url: "/api/v1/action",
    method: "POST",
    headers: {
      "x-branch": "sp",
      "x-csrf": login.json().csrf,
      cookie: "edy_session=" + login.cookies[0].value,
    },
    payload: { type: "connector.result", protocol: "FALSO" },
  });
  assert.equal(forged.statusCode, 403);
});

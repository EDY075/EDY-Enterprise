import { readFileSync } from "node:fs";
import type { Branch, Store } from "./db.ts";
import type { Data } from "../shared.ts";
import { processQueue } from "./worker.ts";
import { config } from "./config.ts";
import { openStore } from "./db.ts";
import { seed } from "../seed.ts";
import { dispatch } from "./dispatch.ts";
import { z } from "zod";

type Job = Data["jobs"][number];
const endpoint = z.object({
  origin: z.string().url(),
  tokenFile: z.string().min(1),
});
const settings = z.object({
  Fluig: endpoint.extend({ process: z.string().min(1) }),
  Protheus: endpoint,
  branches: z.record(
    z.string(),
    z.object({
      company: z.string().min(1),
      companyCode: z.string().min(1),
      branchCode: z.string().min(1),
    }),
  ),
});
type Settings = z.infer<typeof settings>;
const ack = z.object({
  eventId: z.string(),
  target: z.string(),
  companyCode: z.string(),
  branchCode: z.string(),
  protocol: z.string().regex(/^[A-Za-z0-9._/-]{1,96}$/),
});
export function mapEvent(job: Job, branch: Branch, settings: Settings) {
  const scope = settings.branches[branch.id];
  if (
    !scope ||
    scope.company !== branch.company ||
    !job.payload ||
    job.payload.version !== 1
  )
    throw Error("Evento sem contrato ou filial divergente.");
  const { companyCode, branchCode } = scope;
  const { reference, action, orderId, items } = job.payload;
  const common = {
    schema: "edy.v1",
    eventId: job.eventId,
    target: job.target,
    companyCode,
    branchCode,
    occurredAt: job.at,
  };
  if (job.target === "Fluig")
    return {
      ...common,
      workflow: {
        processId: settings.Fluig.process,
        formFields: {
          edyEvent: job.eventId,
          document: reference,
          action,
          purchaseOrder: orderId,
          lines: JSON.stringify(items),
        },
      },
    };
  if (job.target === "Protheus")
    return {
      ...common,
      posting: {
        operation: action,
        document: reference,
        purchaseOrder: orderId,
        lines: items.map((i) => ({
          product: i.sku,
          quantity: i.qty,
          unitCents: i.cents,
        })),
      },
    };
  throw Error("Destino não autorizado.");
}
export async function deliver(
  job: Job,
  branch: Branch,
  cfg: Settings,
  transport: typeof fetch = fetch,
) {
  const body = mapEvent(job, branch, cfg);
  const destination = job.target === "Fluig" ? cfg.Fluig : cfg.Protheus;
  const base = new URL(destination.origin);
  if (base.protocol !== "https:" || base.href !== base.origin + "/")
    throw Error("Origem inválida.");
  const token = readFileSync(destination.tokenFile, "utf8").trim();
  if (!token) throw Error("Credencial ausente.");
  const path =
    base.origin +
    "/edy/v1/" +
    job.target.toLowerCase() +
    "/events/" +
    encodeURIComponent(job.eventId);
  const request = (method: string) =>
    transport(path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: "Bearer " + token,
        "Idempotency-Key": job.eventId,
        "Content-Type": "application/json",
      },
      body: method === "PUT" ? JSON.stringify(body) : undefined,
    });
  let response = await request("GET");
  if (response.status === 404) response = await request("PUT");
  if (!response.ok) throw Error("Confirmação indisponível.");
  const result = ack.parse(await response.json());
  if (
    result.eventId !== job.eventId ||
    result.target !== job.target ||
    result.companyCode !== body.companyCode ||
    result.branchCode !== body.branchCode
  )
    throw Error("Protocolo com vínculo divergente.");
  return result.protocol;
}
export async function cycle(
  db: Store,
  branches: Branch[],
  settings: Settings,
  signal: AbortSignal,
  transport: typeof fetch = fetch,
) {
  const stats = { confirmed: 0, conflicts: 0, failures: 0, exhausted: 0 };
  for (const branch of branches) {
    if (signal.aborted) break;
    try {
      const { version, data } = await db.read(branch.id, true);
      const job = data.jobs.findLast((j) => !j.protocol);
      if (!job) continue;
      if (job.attempts >= 5) {
        stats.exhausted++;
        continue;
      }
      if (job.nextAt && Date.parse(job.nextAt) > Date.now()) continue;
      let protocol;
      try {
        protocol = await deliver(job, branch, settings, transport);
      } catch {
        stats.failures++;
      }
      const result = await db.apply(
        {
          id: "edy-connector",
          name: "Conector EDY",
          role: "admin",
          branchId: branch.id,
        },
        {
          type: "connector.result",
          id: job.id,
          eventId: job.eventId,
          protocol,
        },
        version,
        protocol ? job.id : crypto.randomUUID(),
        true,
      );
      if (result.replayed) stats.conflicts++;
      else if (protocol) stats.confirmed++;
    } catch (err: any) {
      if (err.statusCode === 412) stats.conflicts++;
      else stats.failures++;
    }
  }
  return stats;
}
async function main() {
  const cfg = config();
  if (
    cfg.env !== "staging" ||
    !cfg.oidc ||
    process.env.EDY_CONNECTOR !== "gateway" ||
    !process.env.EDY_CONNECTORS_FILE
  )
    throw Error("Conector inativo");
  const adapters = settings.parse(
    JSON.parse(readFileSync(process.env.EDY_CONNECTORS_FILE, "utf8")),
  );
  const branches = cfg.access().branches;
  const controller = new AbortController();
  for (const sig of ["SIGTERM", "SIGINT"] as const)
    process.once(sig, () => controller.abort());
  const db = await openStore({
    ...cfg,
    branches,
    demo: false,
    seed,
    execute: dispatch,
  });
  try {
    await processQueue(
      (s) => cycle(db, branches, adapters, s),
      controller.signal,
    );
  } finally {
    await db.close();
  }
}
if (import.meta.main)
  main().catch(() => {
    console.error(
      "Conector indisponível. Confira ambiente, credenciais e mapeamento.",
    );
    process.exitCode = 1;
  });

import { setTimeout as sleep } from "node:timers/promises";
import { config } from "./config.ts";
import { openStore } from "./db.ts";
import { dispatch } from "./dispatch.ts";
import { seed } from "../seed.ts";
import { simulationCycle, type Cycle } from "./simulation.ts";

type Runner = (stop: AbortSignal) => Promise<Cycle>;

export function workerConfig(env: NodeJS.ProcessEnv) {
  if (
    (env.EDY_ENV ?? "development") !== "development" ||
    (env.EDY_MODE ?? "demo") !== "demo" ||
    env.EDY_SIMULATOR !== "1"
  ) {
    throw Error(
      "O worker simulado exige desenvolvimento, demonstração e EDY_SIMULATOR=1.",
    );
  }
  const connector = env.EDY_CONNECTOR ?? "simulation";
  if (connector !== "simulation") throw Error("Conector indisponível.");
  const cfg = config(env);
  const url = URL.parse(cfg.url ?? "");
  if (
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    url.pathname.length < 2
  )
    throw Error("O worker separado exige uma base PostgreSQL nativa.");
  return { cfg, connector } as const;
}

async function wait(ms: number, signal: AbortSignal) {
  try {
    await sleep(ms, undefined, { signal });
  } catch (err) {
    if (!signal.aborted) throw err;
  }
}

export async function processQueue(
  cycle: Runner,
  stop: AbortSignal,
  log: (message: string) => void = console.log,
  delay = wait,
) {
  let failures = 0;
  let previousExhausted = 0;
  while (!stop.aborted) {
    let result: Cycle;
    try {
      result = await cycle(stop);
    } catch {
      result = { confirmed: 0, conflicts: 0, failures: 1, exhausted: 0 };
    }
    failures = result.failures ? Math.min(7, failures + 1) : 0;
    const ms = failures
      ? Math.min(60000, 1000 * 2 ** (failures - 1))
      : result.confirmed || result.conflicts
        ? 500
        : 5000;
    if (
      result.confirmed ||
      result.failures ||
      result.conflicts ||
      result.exhausted !== previousExhausted
    ) {
      log(
        JSON.stringify({
          service: "edy-worker",
          confirmed: result.confirmed,
          conflicts: result.conflicts,
          failures: result.failures,
          exhausted: result.exhausted,
          waitMs: ms,
        }),
      );
    }
    previousExhausted = result.exhausted;
    if (!stop.aborted) await delay(ms, stop);
  }
}

async function main() {
  const { cfg, connector } = workerConfig(process.env);
  const branches = cfg.access().branches;
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    const db = await openStore({
      ...cfg,
      branches,
      demo: true,
      seed,
      execute: dispatch,
    });
    try {
      const adapters: Record<typeof connector, Runner> = {
        simulation: (signal) =>
          simulationCycle(db, branches, Date.now(), signal),
      };
      console.log("Worker de demonstração iniciado. Fila simulada local.");
      await processQueue(adapters[connector], controller.signal);
    } finally {
      await db.close();
    }
    console.log("Worker encerrado.");
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}

if (import.meta.main) {
  main().catch(() => {
    console.error(
      "Worker indisponível. Confira o ambiente, o conector e o PostgreSQL de demonstração.",
    );
    process.exitCode = 1;
  });
}

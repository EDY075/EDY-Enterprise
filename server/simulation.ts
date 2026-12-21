import type { Store, Branch } from "./db.ts";

export type QueueStore = Pick<Store, "read" | "apply">;
export type Cycle = {
  confirmed: number;
  conflicts: number;
  failures: number;
  exhausted: number;
};

// O simulador só produz efeitos dentro da transação local.
export async function simulationCycle(
  db: QueueStore,
  branches: Branch[],
  clock = Date.now(),
  stop?: AbortSignal,
): Promise<Cycle> {
  const stats = { confirmed: 0, conflicts: 0, failures: 0, exhausted: 0 };
  for (const branch of branches) {
    if (stop?.aborted) break;
    try {
      const { version, data } = await db.read(branch.id);
      if (stop?.aborted) break;
      stats.exhausted += data.jobs.filter(
        (j) => !j.protocol && j.attempts >= 5,
      ).length;
      // Os mais antigos ficam no fim da fila.
      const job = data.jobs.findLast(
        (j) =>
          !j.protocol &&
          j.attempts < 5 &&
          (!j.nextAt || Date.parse(j.nextAt) <= clock),
      );
      if (!job) continue;
      const actor = {
        id: "service-local",
        role: "admin" as const,
        name: "Simulador local",
        branchId: branch.id,
      };
      // Uma chave fixa por tarefa evita confirmação dupla entre processos.
      const result = await db.apply(
        actor,
        { type: "admin.sync", id: job.id },
        version,
        job.id,
      );
      if (result.replayed) stats.conflicts++;
      else stats.confirmed++;
    } catch (error) {
      if (
        error instanceof Error &&
        "statusCode" in error &&
        error.statusCode === 412
      ) {
        stats.conflicts++;
      } else {
        // Uma filial indisponível não interrompe o restante do ciclo.
        stats.failures++;
      }
    }
  }
  return stats;
}

export async function drain(db: Store, branches: Branch[], clock = Date.now()) {
  const stats = await simulationCycle(db, branches, clock);
  if (stats.failures) throw Error("Falha ao processar fila simulada.");
  return stats.confirmed;
}

export function simulator(db: Store, branches: Branch[]) {
  let running: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (!running)
      running = drain(db, branches)
        .then(() => {})
        .catch(() => console.error("Falha ao processar fila simulada."))
        .finally(() => {
          running = undefined;
        });
  }, 10000);
  timer.unref();
  return async () => {
    clearInterval(timer);
    await running;
  };
}

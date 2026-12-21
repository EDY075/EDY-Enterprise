import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
const minutes = Number(process.env.EDY_BACKUP_MINUTES ?? 60);
if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080)
  throw Error("Intervalo inválido");
do {
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ["server/backup-cycle.ts"], {
      stdio: "inherit",
    });
    child.once("close", resolve);
  });
  console.log(
    JSON.stringify({
      event: "backup",
      success: code === 0,
      at: new Date().toISOString(),
    }),
  );
  if (code !== 0) process.exit(1);
  await wait(minutes * 60000);
} while (true);

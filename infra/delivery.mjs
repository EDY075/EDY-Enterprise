import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL("../", import.meta.url)));
function run(command, ...args) {
  const { status, error } = spawnSync(command, args, {
    stdio: "inherit",
    windowsHide: true,
  });
  if (error) throw error;
  if (status !== 0)
    throw Error("Etapa falhou: " + command + " " + args.join(" "));
}
const docker = (...args) => run("docker", "compose", ...args);
run(process.execPath, "infra/prepare.mjs");
docker("config", "--quiet");
docker("up", "-d", "--build", "--wait", "--wait-timeout", "120", "api");
run(process.execPath, "infra/check-deployment.mjs");
docker(
  "--profile",
  "ops",
  "run",
  "--rm",
  "--no-deps",
  "backup",
  "node",
  "server/backup-cycle.ts",
);

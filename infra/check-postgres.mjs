import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import "./prepare.mjs";
const name = "edy-test-" + randomUUID().slice(0, 12);
function docker(...args) {
  const r = spawnSync("docker", args, { encoding: "utf8", windowsHide: true });
  if (r.status !== 0) throw Error("Docker: " + r.stderr);
  return r.stdout.trim();
}
const mount = (file, target) => [
  "--mount",
  "type=bind,readonly,source=" + resolve(file) + ",target=" + target,
];
const command = (...args) =>
  docker(
    "exec",
    name,
    "psql",
    "-v",
    "ON_ERROR_STOP=1",
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-c",
    ...args,
  );
docker(
  "run",
  "-d",
  "--rm",
  "--name",
  name,
  "--publish",
  "127.0.0.1::5432",
  ...mount(".cache/compose/admin", "/run/secrets/admin_password"),
  ...mount(".cache/compose/app", "/run/secrets/app_password"),
  ...mount("infra/init-db.sh", "/docker-entrypoint-initdb.d/01-edy.sh"),
  "-e",
  "POSTGRES_PASSWORD_FILE=/run/secrets/admin_password",
  "postgres:18.6",
);
try {
  for (let i = 0; i < 60; i++) {
    try {
      docker(
        "exec",
        name,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "edyapp",
        "-d",
        "edy",
      );
      break;
    } catch {
      await wait(500);
    }
  }
  command("CREATE DATABASE edy_load_disposable OWNER edyapp");
  const port = docker("port", name, "5432/tcp").split(":").at(-1);
  const base =
    "postgres://edyapp:" +
    readFileSync(".cache/compose/app", "utf8") +
    "@127.0.0.1:" +
    port +
    "/";
  for (const args of [
    ["--test", "--test-concurrency=3", "tests/*.test.ts"],
    ["tests/concurrency.mjs"],
    ["tests/load.mjs"],
  ]) {
    const check = spawnSync(process.execPath, args, {
      stdio: "inherit",
      windowsHide: true,
      env: {
        ...process.env,
        EDY_TEST_DATABASE_URL: base + "edy",
        EDY_LOAD_TEST_URL: base + "edy_load_disposable",
      },
    });
    if (check.status !== 0) throw Error("Falha ao executar " + args.join(" "));
  }
} finally {
  docker("stop", name);
}

import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  lstatSync,
  rmSync,
  writeFileSync,
  readFileSync,
  renameSync,
} from "node:fs";
import { dirname, resolve, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "./config.ts";
import { canonical, exportBackup, nested, restoreBackup } from "./backup.ts";

const root = resolve(import.meta.dirname, "..");
function dedicated(folder: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  if (
    realpathSync.native(folder) !== folder ||
    !lstatSync(folder).isDirectory()
  )
    throw Error("Destino de cópia inválido.");
}

// Nunca remove o volume, uma cópia ou uma pasta fornecida pelo operador.
function temporary(work: string) {
  const path = mkdtempSync(resolve(work, "restore-"));
  const owner = randomUUID();
  const marker = resolve(path, ".edy-owner");
  const stamp = lstatSync(path, { bigint: true });
  writeFileSync(marker, owner, { flag: "wx", mode: 0o600 });
  return {
    path,
    dispose() {
      const current = lstatSync(path, { bigint: true });
      if (
        dirname(path) !== work ||
        !/^restore-[A-Za-z0-9]{6}$/.test(basename(path)) ||
        realpathSync.native(path) !== path ||
        !current.isDirectory() ||
        current.isSymbolicLink() ||
        current.dev !== stamp.dev ||
        current.ino !== stamp.ino ||
        current.uid !== stamp.uid ||
        (process.getuid && BigInt(process.getuid()) !== current.uid) ||
        !lstatSync(marker).isFile() ||
        readFileSync(marker, "utf8") !== owner
      )
        throw Error(
          "Identidade do diretório de ensaio alterada. Revisão manual necessária.",
        );
      rmSync(path, { recursive: true, maxRetries: 3, retryDelay: 150 });
    },
  };
}

export async function backupCycle(env: NodeJS.ProcessEnv = process.env) {
  const cfg = config(env);
  const startedAt = new Date().toISOString();
  const dest = canonical(env.EDY_BACKUP_DIR ?? resolve(root, "data/backups"));
  const work = canonical(
    env.EDY_BACKUP_WORK_DIR ?? resolve(root, ".cache/backup-verify"),
  );
  const source = canonical(cfg.dir);
  const overlaps = (a: string, b: string) => nested(a, b) || nested(b, a);
  if (
    overlaps(dest, work) ||
    (!cfg.url && (overlaps(source, work) || overlaps(source, dest)))
  )
    throw Error("Os volumes de origem, cópia e ensaio devem ser separados.");
  if (
    (env.EDY_BACKUP_DIR !== undefined && !env.EDY_BACKUP_DIR.trim()) ||
    (env.EDY_BACKUP_WORK_DIR !== undefined && !env.EDY_BACKUP_WORK_DIR.trim())
  )
    throw Error("Diretório vazio.");
  dedicated(dest);
  dedicated(work);
  const cycle = mkdtempSync(
    resolve(dest, "edy-" + startedAt.replace(/[:.]/g, "-") + "-"),
  );
  const file = resolve(cycle, "backup.json");
  const backup = await exportBackup(file, cfg);
  const trial = temporary(work);
  let proof: Awaited<ReturnType<typeof restoreBackup>>;
  try {
    proof = await restoreBackup(
      file,
      resolve(trial.path, "database"),
      cfg,
      backup.sha256,
    );
  } finally {
    trial.dispose();
  }
  const result = {
    format: "edy-verified-1",
    cycle: basename(cycle),
    startedAt,
    finishedAt: new Date().toISOString(),
    file: "backup.json",
    ...backup,
    requests: proof.requests,
    verified: true,
  };
  const partial = resolve(cycle, "verified.json.partial");
  writeFileSync(partial, JSON.stringify(result, null, 2), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  renameSync(partial, resolve(cycle, "verified.json"));
  return result;
}

if (import.meta.main) {
  try {
    if (process.argv.length > 2)
      throw Error("O ciclo usa apenas variáveis de ambiente.");
    const result = await backupCycle();
    console.log(JSON.stringify(result));
  } catch (error) {
    const raw = (error as NodeJS.ErrnoException)?.code;
    const code = raw && /^[A-Z0-9_]{1,24}$/.test(raw) ? raw : "BACKUP_ERROR";
    console.error(
      JSON.stringify({
        verified: false,
        code,
        at: new Date().toISOString(),
        message:
          "Falha na cópia verificada. Confira origem disponível e exclusiva em PGlite, acesso e espaço nos volumes, configuração de filiais e integridade da cópia.",
      }),
    );
    process.exitCode = 1;
  }
}

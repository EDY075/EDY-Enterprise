import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  statSync,
  realpathSync,
} from "node:fs";
import { resolve, dirname, relative, isAbsolute, sep } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { config, type Config } from "./config.ts";
import { openStore, empty, type Store } from "./db.ts";

type Payload = Awaited<ReturnType<Store["dump"]>>;
type Archive = { at: string; sha256: string; payload: Payload };

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

function options(cfg: Config) {
  return {
    dir: cfg.dir,
    url: cfg.url,
    branches: cfg.access().branches,
    demo: !cfg.oidc,
    seed: empty,
    execute: (): string => {
      throw new Error("Acesso somente para cópias.");
    },
  };
}

// Resolve também os ancestrais já existentes de um destino ainda não criado.
export function canonical(path: string): string {
  const target = resolve(path);
  let base = target;
  while (!existsSync(base)) {
    const parent = dirname(base);
    if (parent === base) throw new Error("Volume indisponível.");
    base = parent;
  }
  return resolve(realpathSync.native(base), relative(base, target));
}

export function nested(root: string, child: string) {
  const rel = relative(root, child);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

function guardDestination(path: string, cfg: Config) {
  if (!cfg.url && nested(canonical(cfg.dir), canonical(path)))
    throw new Error("Use um destino fora do banco de origem.");
}

export async function exportBackup(path: string, cfg = config()) {
  guardDestination(path, cfg);
  if (existsSync(path)) throw Error("Arquivo de destino já existe.");
  if (!cfg.url && !existsSync(resolve(cfg.dir, "pg", "PG_VERSION")))
    throw Error("Banco de origem local ausente.");
  const db = await openStore({ ...options(cfg), sourceOnly: true });
  let payload: Payload;
  try {
    payload = await db.dump();
  } finally {
    await db.close();
  }
  const archive: Archive = {
    at: new Date().toISOString(),
    sha256: digest(payload),
    payload,
  };
  mkdirSync(dirname(resolve(path)), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(archive), {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
  return {
    at: archive.at,
    sha256: archive.sha256,
    branches: payload.branches.length,
    bytes: statSync(path).size,
  };
}

function readBackup(path: string): Archive {
  if (!statSync(path).isFile()) throw Error("Cópia inválida.");
  let archive: Archive;
  try {
    archive = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    throw Error("Cópia ilegível.");
  }
  if (!archive?.payload || digest(archive.payload) !== archive.sha256)
    throw Error("Cópia inválida.");
  return archive;
}

export async function restoreBackup(
  path: string,
  target: string,
  cfg = config(),
  expectedHash?: string,
) {
  const archive = readBackup(path);
  if (expectedHash !== undefined && expectedHash !== archive.sha256)
    throw Error("A cópia foi alterada.");
  const dir = resolve(target);
  guardDestination(dir, cfg);
  const opts = { ...options(cfg), dir, url: undefined };
  mkdirSync(dir, { mode: 0o700 });
  const db = await openStore(opts);
  try {
    await db.restore(archive.payload);
  } finally {
    await db.close();
  }
  // Reabre o banco em disco para verificar persistência, anexos e projeções.
  const reader = await openStore({ ...opts, sourceOnly: true });
  try {
    const verified = await reader.dump();
    if (!isDeepStrictEqual(verified, archive.payload))
      throw Error("Divergência na releitura do banco restaurado.");
    return {
      sha256: archive.sha256,
      branches: verified.branches.length,
      requests: verified.branches.reduce((n, b) => n + b.requests.length, 0),
    };
  } finally {
    await reader.close();
  }
}

if (import.meta.main) {
  const [action, path, target, ...other] = process.argv.slice(2);
  try {
    if (action === "export" && path && !target) {
      const result = await exportBackup(path);
      console.log("Cópia gravada.", result.branches, "filiais.");
    } else if (action === "restore" && path && target && !other.length) {
      const result = await restoreBackup(path, target);
      console.log(
        "Restauração conferida em PGlite independente.",
        result.branches,
        "filiais.",
      );
    } else {
      console.error(
        "Use node server/backup.ts export arquivo.json ou restore arquivo.json nova-pasta",
      );
      process.exitCode = 2;
    }
  } catch {
    console.error(
      "Falha na cópia ou restauração. Confira origem, integridade, acesso aos volumes e destino inédito.",
    );
    process.exitCode = 1;
  }
}

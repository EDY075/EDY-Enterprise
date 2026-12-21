import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Role } from "../shared.ts";
import type { Branch } from "./db.ts";

export type Account = {
  id: string;
  name: string;
  role: Role;
  branches: string[];
  subject?: string;
  finance?: string[];
};
export type Access = { branches: Branch[]; users: Account[] };
export type Oidc = {
  issuer: string;
  clientId: string;
  secret: string;
  acr?: string;
  origin: string;
};
export type Config = {
  env: string;
  host: string;
  access: () => Access;
  oidc?: Oidc;
  port: number;
  dir: string;
  url?: string;
};
export const localDir = fileURLToPath(
  new URL("../data/rc3", import.meta.url),
);
import { demoAccess } from "./demo.ts";
export { demoAccess };
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,72}$/);
const acl = z.object({
  branches: z
    .array(
      z.object({ id, name: z.string().min(1), company: z.string().min(1) }),
    )
    .min(1),
  users: z.array(
    z.object({
      id,
      subject: z.string().min(1),
      name: z.string().min(1),
      role: z.enum([
        "gestor",
        "conferente",
        "admin",
        "solicitante",
        "auditor",
        "financeiro",
        "comprador",
      ]),
      branches: z.array(id).min(1),
      finance: z
        .array(
          z.enum(["invoice", "release", "settle", "reverse", "cancelInvoice"]),
        )
        .optional(),
    }),
  ),
});
function load(file: string) {
  const parsed = acl.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) throw new Error("Arquivo de acessos inválido.");
  const data = parsed.data;
  const ids = data.branches.map((b) => b.id);
  if (
    new Set(ids).size !== ids.length ||
    new Set(data.users.map((u) => u.id)).size !== data.users.length ||
    new Set(data.users.map((u) => u.subject)).size !== data.users.length ||
    data.users.some((u) => u.branches.some((b) => !ids.includes(b)))
  )
    throw new Error("Vínculo de usuário inválido.");
  return {
    ...data,
    users: data.users.map((u) => ({
      ...u,
      finance: u.role === "financeiro" ? (u.finance ?? []) : undefined,
    })),
  };
}

export function config(env: NodeJS.ProcessEnv = process.env): Config {
  env = { ...env };
  for (const key of ["EDY_OIDC_SECRET", "EDY_DATABASE_URL"]) {
    const file = env[key + "_FILE"];
    if (!file) continue;
    if (env[key] !== undefined)
      throw Error("Defina uma única origem para " + key + ".");
    const value = readFileSync(file, "utf8").trimEnd();
    if (!value.trim()) throw Error("Arquivo vazio para " + key + ".");
    env[key] = value;
  }
  const stage = env.EDY_ENV ?? "development";
  const host = env.EDY_HOST ?? "127.0.0.1";
  if (!["development", "staging", "production"].includes(stage))
    throw Error("EDY_ENV inválido.");
  if (!["127.0.0.1", "0.0.0.0"].includes(host))
    throw Error("EDY_HOST inválido.");
  if (stage !== "development") {
    if (env.EDY_MODE !== "oidc") throw Error("EDY_MODE=oidc obrigatório.");
    if (env.EDY_SIMULATOR === "1")
      throw Error("EDY_SIMULATOR proibido neste ambiente.");
    try {
      const db = new URL(env.EDY_DATABASE_URL ?? "");
      if (
        !["postgres:", "postgresql:"].includes(db.protocol) ||
        !db.hostname ||
        db.pathname.length < 2
      )
        throw Error();
    } catch {
      throw Error("EDY_DATABASE_URL precisa apontar para uma base PostgreSQL.");
    }
  }
  const required = (key: string) => {
    if (!env[key]) throw new Error("Defina " + key + ".");
    return env[key];
  };
  const port = Number(env.PORT ?? 3281);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("PORT inválida.");
  const base = {
    env: stage,
    host,
    port,
    dir: env.EDY_DATA_DIR || localDir,
    url: env.EDY_DATABASE_URL,
  };
  const mode = env.EDY_MODE ?? "demo";
  if (mode === "demo") return { ...base, access: () => demoAccess };
  if (mode !== "oidc") throw new Error("EDY_MODE deve ser demo ou oidc.");
  const origin = new URL(required("EDY_ORIGIN"));
  const issuer = new URL(required("EDY_OIDC_ISSUER"));
  if (
    origin.protocol !== "https:" ||
    origin.href !== origin.origin + "/" ||
    issuer.protocol !== "https:"
  )
    throw new Error("OIDC exige HTTPS.");
  const file = required("EDY_ACCESS_FILE");
  const initial = load(file);
  const access = () => {
    const current = load(file);
    if (JSON.stringify(initial.branches) !== JSON.stringify(current.branches))
      throw new Error("Reinicie o servidor após alterar filiais.");
    return current;
  };
  return {
    ...base,
    access,
    oidc: {
      origin: origin.origin,
      issuer: required("EDY_OIDC_ISSUER"),
      clientId: required("EDY_OIDC_CLIENT_ID"),
      secret: required("EDY_OIDC_SECRET"),
      acr: env.EDY_MFA_ACR,
    },
  };
}

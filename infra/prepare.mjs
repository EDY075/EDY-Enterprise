import { randomBytes } from "node:crypto";
import {
  statSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const dir = fileURLToPath(new URL("../.cache/compose/", import.meta.url));
mkdirSync(dir, { recursive: true, mode: 0o700 });
// A montagem individual precisa ser legível pelos UIDs distintos do Node e do PostgreSQL.
if (process.platform !== "win32" && (statSync(dir).mode & 0o077) !== 0)
  throw Error("Proteja o diretório de credenciais locais com modo 0700.");
const put = (name, value) =>
  writeFileSync(join(dir, name), value, {
    flag: "wx",
    mode: process.platform === "win32" ? 0o600 : 0o444,
  });
const names = ["admin", "app", "database"];
if (names.some((n) => existsSync(join(dir, n)))) {
  if (
    !names.every((n) => existsSync(join(dir, n))) ||
    readFileSync(join(dir, "database"), "utf8") !==
      "postgresql://edyapp:" +
        readFileSync(join(dir, "app"), "utf8") +
        "@db:5432/edy"
  )
    throw Error(
      "Credenciais locais incompletas ou inconsistentes. Restaure os arquivos do volume existente.",
    );
} else {
  const pass = randomBytes(32).toString("hex");
  put("admin", randomBytes(32).toString("hex"));
  put("app", pass);
  put("database", "postgresql://edyapp:" + pass + "@db:5432/edy");
}
console.log("Credenciais locais disponíveis para o Compose.");

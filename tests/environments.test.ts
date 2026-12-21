import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "../server/config.ts";

// Estes testes só carregam configuração. Não abrem portas nem conectam ao banco.
function fixture(t: TestContext, env: string) {
  const dir = mkdtempSync(join(import.meta.dirname, ".env-test-"));
  const files: string[] = [];
  t.after(() => {
    for (const file of files) unlinkSync(file);
    rmdirSync(dir);
  });
  const write = (name: string, contents: string) => {
    const file = join(dir, name);
    writeFileSync(file, contents, { flag: "wx", mode: 0o600 });
    files.push(file);
    return file;
  };
  const acl = {
    branches: [
      { id: "sp", name: "Filial SP", company: "Organização fictícia" },
    ],
    users: [
      {
        id: "leitor",
        name: "Leitor de teste",
        subject: "oidc-teste",
        role: "auditor",
        branches: ["sp"],
      },
    ],
  };
  const settings: NodeJS.ProcessEnv = {
    EDY_ENV: env,
    EDY_MODE: "oidc",
    EDY_ORIGIN: "https://app.invalid",
    EDY_OIDC_ISSUER: "https://id.invalid/organizacao",
    EDY_OIDC_CLIENT_ID: "cliente-de-teste",
    EDY_OIDC_SECRET: randomUUID(),
    EDY_ACCESS_FILE: write("acessos.json", JSON.stringify(acl)),
    EDY_DATABASE_URL: "postgresql://teste.invalid/ambiente_de_teste",
  };
  return { settings, write };
}

test("desenvolvimento local é o padrão explícito ou implícito", () => {
  for (const settings of [{}, { EDY_ENV: "development" }]) {
    const cfg = config(settings);
    assert.equal(cfg.env, "development");
    assert.equal(cfg.host, "127.0.0.1");
    assert.equal(cfg.oidc, undefined);
    assert.equal(cfg.url, undefined);
  }
});

test("ambiente ou endereço desconhecido não recua para o padrão", () => {
  for (const EDY_ENV of ["prod", "homologacao", "stage", "PRODUCTION", ""])
    assert.throws(() => config({ EDY_ENV }), EDY_ENV);
  for (const EDY_HOST of ["localhost", "10.1.1.1", "127.0.0.1:3276", "::1"])
    assert.throws(() => config({ EDY_HOST }), EDY_HOST);
});

test("desenvolvimento pode testar OIDC isolado com armazenamento local", (t) => {
  const { settings } = fixture(t, "development");
  delete settings.EDY_DATABASE_URL;
  const cfg = config(settings);
  assert.equal(cfg.oidc?.issuer, settings.EDY_OIDC_ISSUER);
  assert.equal(cfg.url, undefined);
});

for (const tier of ["staging", "production"]) {
  test(
    tier + " exige identidade corporativa e URL PostgreSQL, sem simulador",
    (t) => {
      const { settings, write } = fixture(t, tier);
      for (const protocol of ["postgres", "postgresql"]) {
        const url = protocol + "://teste.invalid/app";
        const cfg = config({
          ...settings,
          EDY_HOST: "0.0.0.0",
          EDY_DATABASE_URL: url,
        });
        assert.equal(cfg.env, tier);
        assert.equal(cfg.host, "0.0.0.0");
        assert.equal(cfg.oidc?.origin, settings.EDY_ORIGIN);
        assert.equal(cfg.oidc?.secret, settings.EDY_OIDC_SECRET);
        assert.equal(cfg.url, url);
        assert.equal(cfg.access().users[0].id, "leitor");
      }
      for (const key of [
        "EDY_DATABASE_URL",
        "EDY_MODE",
        "EDY_ORIGIN",
        "EDY_OIDC_ISSUER",
        "EDY_OIDC_CLIENT_ID",
        "EDY_OIDC_SECRET",
        "EDY_ACCESS_FILE",
      ]) {
        const missing = { ...settings };
        delete missing[key];
        assert.throws(() => config(missing), "Ausência de " + key);
      }
      for (const change of [
        { EDY_MODE: "demo" },
        { EDY_SIMULATOR: "1" },
        { EDY_DATABASE_URL: "sqlite:///tmp/base" },
        { EDY_DATABASE_URL: "https://teste.invalid/db" },
        { EDY_DATABASE_URL: "base-local" },
        { EDY_DATABASE_URL: "postgres:///sem-host" },
        { EDY_DATABASE_URL: "postgresql://teste.invalid/" },
        { EDY_DATABASE_URL: "" },
        { EDY_ORIGIN: "http://app.invalid" },
        { EDY_OIDC_ISSUER: "http://id.invalid" },
        { EDY_ACCESS_FILE: write("invalido.json", "{}") },
      ])
        assert.throws(
          () => config({ ...settings, ...change }),
          Object.keys(change)[0],
        );
    },
  );

  test(
    tier +
      " aceita arquivos individuais e rejeita origem duplicada ou ilegível",
    (t) => {
      const { settings, write } = fixture(t, tier);
      const viaFile = { ...settings };
      for (const key of ["EDY_DATABASE_URL", "EDY_OIDC_SECRET"]) {
        const path = write(key, settings[key] + "\r\n");
        const name = key + "_FILE";
        assert.throws(
          () => config({ ...settings, [name]: path }),
          "Duplicação de " + key,
        );
        delete viaFile[key];
        viaFile[name] = path + ".inexistente";
        assert.throws(() => config(viaFile), "Caminho ausente " + key);
        viaFile[name] = write(key + "-vazio", "\n");
        assert.throws(() => config(viaFile), "Arquivo vazio " + key);
        viaFile[name] = path;
        const cfg = config(viaFile);
        assert.equal(cfg.oidc?.secret, settings.EDY_OIDC_SECRET);
        assert.equal(cfg.url, settings.EDY_DATABASE_URL);
      }
    },
  );
}

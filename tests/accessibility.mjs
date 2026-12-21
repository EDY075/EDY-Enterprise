import { chromium } from "playwright";
import axe from "axe-core";
const { source } = axe;
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { buildApp } from "../server/api.ts";
import { config, demoAccess } from "../server/config.ts";
import { openStore } from "../server/db.ts";
import { seed } from "../seed.ts";
import { dispatch } from "../server/dispatch.ts";
mkdirSync(".cache", { recursive: true });
const store = await openStore({
  demo: true,
  dir: ":memory:",
  branches: demoAccess.branches,
  seed,
  execute: dispatch,
});
const app = await buildApp(store, config({}));
const browser = await chromium.launch({ channel: "chrome" });
const issues = [];
try {
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const p = await browser.newPage({
    viewport: { width: 1366, height: 800 },
    locale: "pt-BR",
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(7000);
  p.on("pageerror", (e) => issues.push(e.message));
  p.on("dialog", (d) => d.accept());
  await p.goto(url);
  await p.evaluate(source);
  const audit = async (page) => {
    const problems = await p.evaluate(async () =>
      (
        await window.axe.run(document, {
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
          },
        })
      ).violations.map((v) => [
        v.id,
        v.nodes.length,
        v.nodes[0].target,
        v.nodes[0].failureSummary,
      ]),
    );
    if (problems.length) issues.push({ page, problems });
  };
  const btn = (name) => p.getByRole("button", { name, exact: true });
  await btn("Entrar na demonstração").waitFor();
  await audit("login");
  await btn("Entrar na demonstração").click();
  await p.locator(".desk").waitFor();
  await audit("fila");
  for (const id of [
    "dashboard",
    "sales",
    "parties",
    "budgets",
    "cash",
    "alerts",
    "integrations",
    "receivables",
    "reports",
    "home",
  ]) {
    await p.locator('aside a[href="#' + id + '"]').click();
    await p.locator('aside a[aria-current][href="#' + id + '"]').waitFor();
    await audit(id);
    if (id === "reports") {
      for (const format of ["PDF", "Excel"]) {
        const [file] = await Promise.all([
          p.waitForEvent("download"),
          btn(format).first().click(),
        ]);
        await file.saveAs(
          ".cache/relatorio." + (format === "PDF" ? "pdf" : "xlsx"),
        );
        assert.equal(await file.failure(), null);
      }
    }
  }
  await p.keyboard.press("Control+k");
  const field = p.getByLabel("Pesquisar na filial");
  await field.fill("PC-1048");
  await p
    .getByRole("option", { name: /PC-1048/ })
    .first()
    .waitFor();
  await audit("busca");
  await p.getByText("Buscando pedidos…").waitFor({ state: "hidden" });
  await p.screenshot({ path: ".cache/busca.png" });
  await p.keyboard.press("Enter");
  await p
    .locator("details[open] summary")
    .filter({ hasText: "PC-1048" })
    .waitFor();
  await p.keyboard.press("Alt+1");
  await p.locator(".desk").waitFor();
  for (const theme of ["Areia", "Índigo"]) {
    await p.selectOption("[aria-label=Tema]", theme);
    await p.waitForFunction(
      (t) => document.documentElement.dataset.theme === t,
      theme,
    );
    await audit(theme);
  }
  await p.selectOption(".profile select", "admin");
  await p.waitForFunction(
    () => document.querySelector(".profile select")?.value === "admin",
  );
  await p.locator('aside a[href="#settings"]').click();
  await p.getByText("Saúde do serviço").waitFor();
  await p.getByLabel("Profissional").selectOption("financeiro");
  await p.getByLabel("Registrar baixa").check();
  await p.getByLabel("Motivo da alteração").fill("Ensaio de acesso");
  await btn("Salvar acesso").click();
  await p.getByRole("status").filter({ hasText: "Acesso de" }).waitFor();
  assert.deepEqual((await store.read("sp")).data.restrictions[0].denied, [
    "ledger.settle",
  ]);
  await audit("admin");
  for (const width of [320, 390, 768, 1280]) {
    await p.setViewportSize({ width, height: 800 });
    await btn("Buscar").click();
    await field.fill("fatura");
    assert.ok(await field.evaluate((el) => document.activeElement === el));
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    );
    await p.keyboard.press("Escape");
    if (await field.isVisible()) await p.keyboard.press("Escape");
    await field.waitFor({ state: "hidden" });
  }
  console.log(JSON.stringify(issues));
  assert.equal(issues.length, 0);
} finally {
  await browser.close();
  await app.close();
  await store.close();
}

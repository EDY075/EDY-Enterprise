import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
mkdirSync(".cache", { recursive: true });
const local = process.argv[2]
  ? null
  : await preview({
      preview: { host: "127.0.0.1", port: 3282 },
      build: { outDir: "dist-public" },
    });
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({
    viewport: { width: 1440, height: 900 },
    locale: "pt-BR",
  });
  p.setDefaultTimeout(5500);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("request", (r) => {
    if (r.url().includes("/api/v1")) errors.push(r.url());
  });
  const shot = async (id) =>
    p.screenshot({ path: ".cache/pub-" + id + ".png", animations: "disabled" });
  await p.goto(process.argv[2] || local.resolvedUrls.local[0]);
  await p.waitForSelector("select[name=user]");
  await shot("login");
  await p.selectOption("select[name=user]", "gestor");
  await p.getByText("Entrar na demonstração").click();
  await p.waitForSelector('aside [href="#dashboard"][aria-current]');
  await p.evaluate(() => document.fonts.ready);
  const map = p.locator(".branch-map");
  await map.locator("summary").click();
  assert.equal(await map.locator("section").count(), 2);
  await map.locator("input").fill("niteroi");
  assert.equal(await map.locator("button").count(), 1);
  p.once("dialog", dialog => dialog.dismiss());
  await map.locator("button").click();
  assert.equal(await p.locator('[aria-label="Filial"]').inputValue(), "sp");
  p.once("dialog", dialog => dialog.accept());
  await map.locator("button").click();
  await p.waitForFunction(() => document.querySelector('header .branch select')?.value === 'niteroi');
  p.once("dialog", dialog => dialog.accept());
  await p.selectOption('[aria-label="Filial"]', "sp");
  await p.waitForFunction(() => document.querySelector('header .branch select')?.value === 'sp');
  const nav = async (id) => {
    await p.evaluate((id) => (location.hash = id), id);
    await p.waitForSelector('aside [href="#' + id + '"][aria-current]', {
      state: "attached",
    });
    await p.waitForTimeout(90);
  };
  for (const id of await p
    .locator("aside nav a")
    .evaluateAll((a) => a.map((x) => x.hash.slice(1)))) {
    await nav(id);
    await shot(id);
    for (const w of [320, 390, 768, 1050, 1440]) {
      await p.setViewportSize({ width: w, height: 900 });
      const bad = await p.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      if (bad > 1) errors.push([id, w, bad]);
    }
    if (
      await p
        .getByText("Não foi possível exibir esta área.", { exact: false })
        .count()
    )
      errors.push(id);
  }
  await p.selectOption(
    'header [aria-label="Perfil de demonstração"]',
    "financeiro",
  );
  await p.waitForURL(/#home/);
  console.log("layouts", errors);
  await nav("xml");
  await p.locator("input[type=file]").setInputFiles("public/exemplo-nfe.xml");
  await p.getByText("Importar e conciliar").waitFor();
  await shot("xml");
  await p.getByText("Importar e conciliar").click();
  await p.waitForURL(/#invoices/);
  await p.reload();
  await p.waitForSelector("main h1");
  assert.ok(
    await p.evaluate(() =>
      JSON.parse(
        sessionStorage.getItem("edy.rc3.public"),
      ).states.sp.data.invoices.some((i) => i.nfeKey),
    ),
  );
  assert.deepEqual(errors, []);
  console.log(
    "OK · navegação, telas, isolamento HTTP, importação e persistência na aba",
  );
} finally {
  await b.close();
  await local?.close();
}

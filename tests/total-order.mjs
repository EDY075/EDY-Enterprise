import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
mkdirSync(".cache", { recursive: true });
const local = await preview({
  preview: { host: "127.0.0.1", port: 3298 },
  build: { outDir: "dist-public" },
});
const b = await chromium.launch({ channel: "chrome" });
try {
  const p = await b.newPage({ locale: "pt-BR", reducedMotion: "reduce" });
  p.setDefaultTimeout(9500);
  p.on("dialog", (dialog) => dialog.accept());
  await p.clock.install({ time: new Date("2026-12-20T22:45:00-03:00") });
  const click = (name) =>
    p.getByRole("button", { name, exact: true }).first().click();
  const total = async (value) =>
    assert.equal(
      (await p.locator(".orderTotal strong").innerText()).replaceAll(
        "\u00a0",
        " ",
      ),
      value,
    );
  await p.goto(process.argv[2] || local.resolvedUrls.local[0]);
  await p.selectOption("select[name=user]", "gestor");
  await click("Entrar na demonstração");
  await p.locator(".metrics button").first().click();
  await click("Nova venda");
  await total("R$ 0,00");
  await p.fill("[name=qty0]", "6");
  await p.fill("[name=price0]", "200");
  await total("R$ 1.200,00");
  await click("Adicionar item");
  await p.fill("[name=price1]", "19.95");
  await p.fill("[name=qty1]", "2");
  await total("R$ 1.239,90");
  for (const [width, height, scale = 1] of [
    [320, 640],
    [390, 844],
    [844, 390],
    [768, 1024],
    [1366, 768],
    [1920, 1080],
    [640, 480, 2],
    [390, 844, 2],
  ]) {
    await p.setViewportSize({ width, height });
    await p.evaluate(
      (scale) => (document.documentElement.style.fontSize = scale * 100 + "%"),
      scale,
    );
    const ok = await p.evaluate(
      () =>
        [
          ...document.querySelectorAll("main form button,.orderTotal strong"),
        ].every((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth + 1 && r.height > 0;
        }) && document.documentElement.scrollWidth <= innerWidth + 1,
    );
    console.log({ width, height, scale, ok });
    await p
      .locator("main form")
      .screenshot({ path: `.cache/order-${width}-${scale}.png` });
    assert.ok(ok);
  }
  await click("Remover último");
  await total("R$ 1.200,00");
  await click("Fechar pedido");
  await click("Nova venda");
  await total("R$ 0,00");
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.evaluate(() => (document.documentElement.style.fontSize = "100%"));
  await p.selectOption("[name=client]", "CLI-002");
  await p.selectOption("[name=sku0]", "FON-115");
  await p.fill("[name=qty0]", "6");
  await p.fill("[name=price0]", "200");
  const save = async (name) => {
    await click(name);
    await p.waitForSelector(".toast");
    assert.equal(await p.locator(".toast.error").count(), 0);
    await p.locator(".toast").click();
  };
  await save("Registrar pedido");
  const row = p.locator(".gridData tbody tr").first();
  const id = await row.locator("td").first().innerText();
  await row.locator("summary").click();
  await save("Faturar");
  await p.locator('aside nav a[href="#stock"]').click();
  await p
    .getByRole("combobox", { name: "Produto", exact: true })
    .first()
    .selectOption("FON-115");
  const movement = await p
    .locator("main tr")
    .filter({ hasText: id })
    .first()
    .innerText();
  assert.ok(movement.includes("20/12/2026"), movement);
  await p.selectOption(".profile select", "financeiro");
  await p.waitForURL("**/#home");
  await p.locator('aside nav a[href="#receivables"]').click();
  await row.locator("summary").click();
  await p.fill("[name=amount]", "500");
  await p.fill("[name=ref]", "PIX-TESTE");
  await save("Registrar recebimento");
  await p.locator('aside nav a[href="#cash"]').click();
  await p.waitForURL("**/#cash");
  const entry = await row.innerText();
  assert.ok(
    entry.includes(id) &&
      entry.includes("20/12/2026") &&
      entry.includes("500,00"),
    entry,
  );
  console.log("Recebimento noturno conferido no caixa.");
} finally {
  await b.close();
  await local.close();
}

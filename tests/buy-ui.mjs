import { chromium } from "playwright";
import assert from "node:assert/strict";
import { openStore } from "../server/db.ts";
import { buildApp } from "../server/api.ts";
import { config, demoAccess } from "../server/config.ts";
import { seed } from "../seed.ts";
import { dispatch } from "../server/dispatch.ts";
const db = await openStore({
  demo: true,
  dir: ":memory:",
  branches: demoAccess.branches,
  seed,
  execute: dispatch,
});
const server = await buildApp(db, config({}));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const p = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  locale: "pt-BR",
});
p.setDefaultTimeout(5000);
p.on("dialog", (d) => d.accept());
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
const dims = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [939, 800],
  [941, 760],
  [1024, 768],
  [1280, 720],
  [1920, 1080],
];
const widths = async (area) => {
  for (const [width, height] of dims) {
    await p.setViewportSize({ width, height });
    for (const scale of [1, 2]) {
      const overflow = await p.evaluate((n) => {
        document.documentElement.style.fontSize = 16 * n + "px";
        return document.documentElement.scrollWidth > innerWidth + 1;
      }, scale);
      if (overflow) errors.push([area, width, scale]);
    }
  }
  await p.evaluate(() => (document.documentElement.style.fontSize = ""));
  await p.setViewportSize({ width: 1440, height: 900 });
};
const click = (s) => p.getByRole("button", { name: s, exact: true }).click();
const run = async (s) => {
  const [response] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith("/api/v1/action"), {
      timeout: 6000,
    }),
    click(s),
  ]);
  const result = await response.json();
  assert.equal(response.ok(), true, result.error);
  return result.data;
};
const nav = async (page) => {
  await p.locator('aside a[href="#' + page + '"]').click();
  await p.locator('aside a[aria-current][href="#' + page + '"]').waitFor();
};
const switchTo = async (id, page) => {
  await p.selectOption('header [aria-label="Perfil de demonstração"]', id);
  await p.locator('aside a[aria-current][href="#home"]').waitFor();
  await nav(page);
};
const expand = async (selector) => {
  const s = p.locator("summary").filter({ hasText: selector }).first();
  if (!(await s.evaluate((e) => e.parentElement.open))) await s.click();
};
try {
  const url = await server.listen({ port: 0, host: "127.0.0.1" });
  await p.goto(url);
  await p.selectOption("select[name=user]", "solicitante");
  await click("Entrar na demonstração");
  await nav("requests");
  await expand("Nova requisição");
  await p.fill("[name=center]", "TI");
  await p.fill("[name=need]", "2027-02-14");
  await p.fill("[name=purpose]", "Reposição de itens");
  await p.selectOption("[name=sku]", "MOU-100");
  await p.fill("[name=qty]", "100");
  await click("Adicionar item");
  await p.locator("[name=sku]").last().selectOption("TEC-042");
  await p.locator("[name=qty]").last().fill("50");
  await widths("requisição");
  const id = (await run("Salvar requisição")).requests[0].id;
  await switchTo("gestor", "requests");
  await expand(id);
  await run("Autorizar cotação");
  await switchTo("comprador", "requests");
  await expand(id);
  for (const [i, supplier] of ["FOR-1", "FOR-2", "FOR-3"].entries()) {
    await p.selectOption("[name=supplierId]", supplier);
    await p.fill("[name=days]", "4");
    await p
      .locator("[name=price]")
      .first()
      .fill(String(80 + i));
    await p.locator("[name=price]").last().fill("90,50");
    await run("Registrar proposta");
  }
  await widths("cotação");
  await p.getByRole("button", { name: "Gerar pedido" }).first().click();

  await p
    .getByText(/RQ-.*atendida/)
    .first()
    .waitFor();
  const order = (await db.read("sp")).data.orders[0];
  assert.equal(order.requestId, id);
  assert.equal(order.required, 2);
  for (const role of ["gestor", "gestor2"]) {
    await switchTo(role, "orders");
    await expand(order.id);
    await run("Aprovar pedido");
  }
  assert.equal((await db.read("sp")).data.orders[0].status, "aberto");
  await switchTo("conferente", "receipts");
  await p
    .getByRole("combobox", { name: "Pedido", exact: true })
    .selectOption(order.id);
  await p.getByLabel("Contagem física").first().fill("95");
  await p.getByLabel("Contagem física").last().fill("50");
  await p.getByLabel("Justificativa").fill("Faltaram cinco.");
  const fixture = await p.screenshot({
    type: "jpeg",
    quality: 45,
    clip: { x: 260, y: 220, width: 260, height: 220 },
  });
  await p.locator("input[type=file]").setInputFiles({
    name: "amostra.jpg",
    mimeType: "image/jpeg",
    buffer: fixture,
  });
  await p.getByRole("img", { name: "Foto da entrega" }).waitFor();
  await p.reload();
  await p
    .getByRole("combobox", { name: "Pedido", exact: true })
    .selectOption(order.id);
  await p.getByRole("img", { name: "Foto da entrega" }).waitFor();
  assert.equal(
    await p.getByLabel("Contagem física").first().inputValue(),
    "95",
  );
  await widths("contagem");
  await run("Enviar para aprovação");
  await switchTo("gestor", "approvals");
  await click(order.id);
  await expand("Ver evidência");
  await p.getByRole("img", { name: "Evidência de recebimento" }).waitFor();
  await p.waitForFunction(() =>
    [...document.images].some(
      (img) => img.alt === "Evidência de recebimento" && img.naturalWidth > 0,
    ),
  );
  const photo = (await db.read("sp")).data.receipts[0].photo;
  assert.match(photo, /^\/api\/v1\/evidence\/sp\//);
  assert.equal(
    (await p.request.get(url + photo.replace("/sp/", "/rio/"))).status(),
    403,
  );
  const backup = await db.dump();
  const copy = await openStore({
    demo: true,
    dir: ":memory:",
    branches: demoAccess.branches,
    seed,
    execute: dispatch,
  });
  try {
    await copy.restore(backup);
    assert.deepEqual(await copy.dump(), backup);
  } finally {
    await copy.close();
  }
  await widths("decisão");
  await run("Aprovar 145 un.");
  assert.equal((await db.read("sp")).data.orders[0].status, "parcial");
  await nav("issues");
  await widths("pendências");
  assert.deepEqual(errors, []);
  console.log(
    "Compras validadas · 3 propostas, 2 gestores, 2 produtos e 80 verificações de largura.",
  );
} finally {
  await browser.close();
  await server.close();
  await db.close();
}

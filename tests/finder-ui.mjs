import { chromium } from "playwright";
import assert from "node:assert/strict";
import { openStore } from "../server/db.ts";
import { buildApp } from "../server/api.ts";
import { dispatch } from "../server/dispatch.ts";
import { seed } from "../seed.ts";
import { config, demoAccess } from "../server/config.ts";
const db = await openStore({
  dir: ":memory:",
  demo: true,
  branches: demoAccess.branches,
  execute: dispatch,
  seed: (id) => {
    const d = seed(id);
    if (id === "sp")
      for (let i = 0; i < 80; i++)
        d.orders.push({
          ...d.orders[0],
          id: "PC-" + (7000 + i),
          at: new Date(1500000000000 + i * 1000).toISOString(),
        });
    return d;
  },
});
const app = await buildApp(db, config({}));
const browser = await chromium.launch({ channel: "chrome" });
try {
  const url = await app.listen({ host: "127.0.0.1", port: 0 });
  const p = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    locale: "pt-BR",
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(5500);
  await p.goto(url);
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const [res] = await Promise.all([
    p.waitForResponse((r) => r.url().endsWith("/state")),
    click("Entrar na demonstração"),
  ]);
  const initial = await res.json();
  assert.ok(initial.ordersPartial && initial.data.orders.length < 50);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const slow = Promise.withResolvers();
  const sent = Promise.withResolvers();
  const item = initial.data.orders[0];
  const results = (id, version = initial.version) => ({
    json: { items: [{ ...item, id }], version, nextCursor: null },
  });
  await p.route("**/api/v1/orders?*", async (route) => {
    const term = new URL(route.request().url()).searchParams.get("q");
    if (term === "antigo") {
      sent.resolve();
      await slow.promise;
      await route.fulfill(results("PC-ANTIGO"));
    } else if (term === item.id) {
      await route.fulfill(results("PC-DIVERGENTE", initial.version + 1));
    } else if (term === "falha") {
      await route.fulfill({ status: 500, json: { error: "Erro simulado" } });
    } else if (term === "vazio") {
      await route.fulfill({
        json: { items: [], version: initial.version, nextCursor: null },
      });
    } else await route.fulfill(results("PC-NOVO"));
  });
  await p.keyboard.press("Control+k");
  const finder = p.getByRole("dialog", { name: "Busca global" });
  const field = finder.getByRole("combobox");
  await field.fill(item.id);
  await finder.getByText("Buscando pedidos…").waitFor();
  assert.equal(await finder.getByRole("option").count(), 0);
  const warning = finder.getByText(
    "A fila mudou. Feche a busca e atualize a filial.",
  );
  await warning.waitFor();
  assert.equal(await finder.getByRole("option").count(), 0);
  await matrix(
    p,
    warning,
    "busca",
    [410, 480, 540, 560, 680, 840, 1030, 1180, 1200, 1260],
  );
  await field.fill("falha");
  await finder.getByText("Consulta de pedidos indisponível.").waitFor();
  await field.fill("vazio");
  await finder.getByText("Nenhum resultado nesta filial.").waitFor();
  await field.fill("antigo");
  await finder.getByText("Buscando pedidos…").waitFor();
  await Promise.race([
    sent.promise,
    p.waitForTimeout(5000).then(() => {
      throw Error("Consulta não iniciada");
    }),
  ]);
  await field.fill("novo");
  await finder.getByRole("option", { name: /PC-NOVO/ }).waitFor();
  slow.resolve();
  await p.waitForLoadState("networkidle");
  assert.equal(
    await finder.getByRole("option", { name: /PC-ANTIGO/ }).count(),
    0,
  );
  assert.ok(await finder.getByRole("option", { name: /PC-NOVO/ }).isVisible());
  await p.keyboard.press("Escape");
  await finder.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log(
    "Busca: versão divergente, falha, vazio e resposta antiga descartada.",
  );
} finally {
  await browser.close();
  await app.close();
  await db.close();
}

async function matrix(p, target, flow, breakpoints) {
  const sizes = [
    [320, 568],
    [360, 800],
    [390, 844],
    [430, 932],
    [768, 1024],
    [820, 1180],
    [844, 390],
    [1024, 768],
    [1024, 600],
    [1280, 720],
    [1280, 800],
    [1366, 768],
    [1440, 900],
    [1536, 864],
    [1920, 1080],
    [2560, 1440],
    [3840, 2160],
    ...breakpoints.flatMap((w) => [
      [w - 1, 800],
      [w + 1, 800],
    ]),
  ];
  const errors = [];
  for (const [width, height] of sizes) {
    await p.setViewportSize({ width, height });
    for (const scale of [320, 390, 768, 1280].includes(width) ? [1, 2] : [1]) {
      await p.evaluate((s) => {
        document.documentElement.style.fontSize = s === 1 ? "" : "200%";
      }, scale);
      await target.scrollIntoViewIfNeeded();
      const issues = await target.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [
          document.documentElement.scrollWidth > innerWidth + 1 && "documento",
          (r.left < -1 ||
            r.right > innerWidth + 1 ||
            el.scrollWidth > el.clientWidth + 1) &&
            "largura",
          (r.top < -1 ||
            r.bottom > innerHeight + 1 ||
            el.scrollHeight > el.clientHeight + 1) &&
            "altura",
          !el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          ) && "sobreposição",
        ].filter(Boolean);
      });
      if (issues.length) errors.push({ width, height, scale, issues });
      if ([390, 1440].includes(width) && scale === 1)
        await p.screenshot({ path: ".cache/" + flow + "-" + width + ".png" });
    }
  }
  await p.setViewportSize({ width: 1280, height: 800 });
  assert.deepEqual(errors, []);
  console.log(sizes.length + " dimensões e 4 testes com texto ampliado.");
}

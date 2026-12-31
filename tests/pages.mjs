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
  await p.locator('aside a[href="#orders"]').click();
  await p.locator('aside a[href="#orders"][aria-current]').waitFor();
  await p.locator("main details summary").filter({hasText: "PC-"}).first().waitFor();
  assert.equal(await p.locator("main details").count(), 8);
  await click("Próxima");
  await p.getByText("Página 2", { exact: true }).waitFor();
  await click("Anterior");
  await p.getByText("Página 1", { exact: true }).waitFor();
  await p.getByRole("searchbox").fill("PC-7001");
  await p.locator("summary").filter({ hasText: "PC-7001" }).waitFor();
  assert.equal(await p.locator("main details").count(), 1);
  await p.getByRole("searchbox").fill("Teclado");
  await p.locator("summary").filter({ hasText: "PC-1047" }).waitFor();
  await p.locator('aside a[href="#reports"]').click();
  const pager = p.getByRole("group", { name: "Paginação de pedidos" });
  await pager.waitFor();
  const rows = p.locator(".gridData tbody tr");
  const button = (name) => pager.getByRole("button", { name });
  assert.equal(await rows.count(), 25);
  assert.ok(await button("Primeira página").isDisabled());
  await button("Próxima página").focus();
  await p.keyboard.press("Enter");
  await pager.getByText(/Página 2 de/).waitFor();
  await click("Última página");
  assert.ok(await button("Próxima página").isDisabled());
  assert.ok((await rows.count()) > 0 && (await rows.count()) <= 25);
  await click("Página anterior");
  await click("Primeira página");
  await click("Próxima página");
  await p.getByPlaceholder("Filtrar linhas").fill("PC-70");
  await pager.getByText(/Página 1 de/).waitFor();
  await click("Próxima página");
  await p.locator(".gridData th button").first().click();
  await pager.getByText(/Página 1 de/).waitFor();
  await click("Última página");
  const [download] = await Promise.all([
    p.waitForEvent("download"),
    click("CSV"),
  ]);
  const stream = (await download.createReadStream()).setEncoding("utf8");
  let csv = "";
  for await (const chunk of stream) csv += chunk;
  assert.ok(
    csv.includes("PC-7000") &&
      csv.includes("PC-7079") &&
      !csv.includes("PC-1048"),
  );
  await p.locator(".gridData summary").click();
  await p.getByLabel("Filtrar por Pedido").fill("PC-7");
  await pager.getByText(/Página 1 de/).waitFor();
  await p.locator(".gridData summary").click();
  await p.emulateMedia({ reducedMotion: "reduce" });
  const sizes = [
    [320, 568],
    [360, 800],
    [390, 844],
    [430, 932],
    [568, 320],
    [768, 1024],
    [820, 1180],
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
    ...[480, 560, 680, 840, 1030, 1180].flatMap((w) => [
      [w - 1, 844],
      [w + 1, 844],
    ]),
  ];
  for (const scale of [100, 200]) {
    await p.evaluate(
      (s) => (document.documentElement.style.fontSize = s + "%"),
      scale,
    );
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      await p.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(resolve)),
      );
      const overflow = await pager.evaluate(
        (el) => el.scrollWidth - el.clientWidth,
      );
      assert.ok(overflow <= 1, "Paginação em " + width + " / " + scale);
      const documentOverflow = await p.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      assert.ok(
        documentOverflow <= 1,
        "Documento em " +
          width +
          " / " +
          scale +
          " excedeu " +
          documentOverflow,
      );
      if ((width === 390 || width === 1440) && scale === 100)
        await pager.screenshot({ path: ".cache/pagination-" + width + ".png" });
    }
  }
  await p.evaluate(() => (document.documentElement.style.fontSize = ""));
  await p.setViewportSize({ width: 1280, height: 800 });
  await p.getByPlaceholder("Filtrar linhas").fill("Inexistente");
  await p.getByText("Nenhum registro com esses filtros.").waitFor();
  assert.ok(await pager.isHidden());
  await p.getByPlaceholder("Filtrar linhas").fill("PC-7001");
  await p.getByText("PC-7001", { exact: true }).first().waitFor();
  console.log(
    "90 pedidos, navegação por cursor, busca por código e produto, relatório integral confirmados.",
  );
} finally {
  await browser.close();
  await app.close();
  await db.close();
}

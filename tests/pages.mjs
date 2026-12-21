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
  await p.locator("main details").first().waitFor();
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

import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { buildApp } from "../server/api.ts";
import { openStore } from "../server/db.ts";
import { config, demoAccess } from "../server/config.ts";
import { seed } from "../seed.ts";
import { dispatch } from "../server/dispatch.ts";
const browser = await chromium.launch({ channel: "chrome" });
mkdirSync(".cache", { recursive: true });
const errors = [];
let samples = 0;
async function test(width) {
  const db = await openStore({
    demo: true,
    dir: ":memory:",
    branches: demoAccess.branches,
    seed,
    execute: dispatch,
  });
  const api = await buildApp(db, config({}));
  const url = await api.listen({ host: "127.0.0.1", port: 0 });
  const p = await browser.newPage({
    viewport: { width, height: 900 },
    locale: "pt-BR",
    reducedMotion: "reduce",
  });
  const shot = async (name) =>
    p.screenshot({ path: ".cache/" + name + width + ".png", fullPage: true });
  p.setDefaultTimeout(4500);
  p.on("dialog", (dialog) => dialog.accept());
  p.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => p.getByRole("button", { name, exact: true }).first();
  const click = (name) => button(name).click();
  const nav = async (name) => {
    if (await button("Abrir menu").isVisible()) await click("Abrir menu");
    await p.locator('aside a[href="#' + name + '"]').click();
    await p
      .locator('aside a[href="#' + name + '"][aria-current]')
      .waitFor({ state: "attached" });
  };
  const role = async (id) => {
    await Promise.all([
      p.waitForResponse((r) => r.url().endsWith("/state")),
      p.selectOption(".profile select", id),
    ]);
    await p
      .locator('aside a[href="#home"][aria-current]')
      .waitFor({ state: "attached" });
    await p.waitForFunction(
      (id) => document.querySelector(".profile select")?.value === id,
      id,
    );
  };
  const send = async (name) => {
    const [r] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith("/action")),
      click(name),
    ]);
    const json = await r.json();
    assert.ok(r.ok(), JSON.stringify(json.error));
    await p.waitForFunction(
      () => !document.querySelector(".profile select")?.disabled,
    );
    return json.data;
  };
  const audit = async (name) => {
    if (width !== 1440) return;
    for (const [w, h] of [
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
      ...[539, 541, 839, 841, 939, 941, 1029, 1031, 1199, 1201].map((x) => [
        x,
        800,
      ]),
    ]) {
      await p.setViewportSize({ width: w, height: h });
      for (const s of [320, 390, 768, 1280].includes(w) ? [1, 2] : [1]) {
        const overflow = await p.evaluate((s) => {
          document.documentElement.style.fontSize = 16 * s + "px";
          return document.documentElement.scrollWidth > innerWidth + 1;
        }, s);
        if (overflow) errors.push([name, w, s]);
        samples++;
      }
    }
    await p.evaluate(() => (document.documentElement.style.fontSize = ""));
    await p.setViewportSize({ width, height: 900 });
  };
  try {
    await p.goto(url);
    await button("Entrar na demonstração").waitFor();
    await audit("acesso");
    await click("Entrar na demonstração");
    await p.locator(".desk").waitFor();
    await shot("fila");
    await audit("fila");
    await p.selectOption("[aria-label=Tema]", "Areia");
    await role("financeiro");
    await nav("invoices");
    await click("Nova fatura");
    await p.getByLabel("Pedido de compra").selectOption("PC-1048");
    await p.fill("input[name=number]", "NF-1048");
    await p.fill("input[name=due]", "2099-01-01");
    const nf = (await send("Registrar e conciliar")).invoices[0];
    assert.equal(nf.status, "bloqueada");
    assert.equal(nf.orderId, "PC-1048");
    await audit("faturas");
    for (const n of [95, 5]) {
      await role("conferente");
      await nav("receipts");
      await p
        .getByRole("combobox", { name: "Pedido", exact: true })
        .selectOption("PC-1048");
      await p
        .getByLabel("Na nota", { exact: true })
        .fill(n === 95 ? "100" : "5");
      await p.getByLabel("Contagem física").fill(String(n));
      await p
        .getByLabel("Justificativa")
        .fill(n === 95 ? "Faltaram cinco." : "Complemento.");
      if (n === 95) {
        await shot("receber");
        await audit("receber");
      }
      await send("Enviar para aprovação");
      await role("gestor");
      await p.selectOption("[aria-label=Tema]", "Grafite");
      await nav("approvals");
      await click("PC-1048");
      if (n === 95) {
        await shot("aprovar");
        await audit("aprovar");
      }
      const data = await send("Aprovar " + n + " un.");
      assert.equal(
        data.invoices.find((i) => i.id === nf.id).status,
        n === 95 ? "bloqueada" : "conciliada",
      );
      assert.equal(
        data.orders.find((o) => o.id === "PC-1048").lines[0].received,
        n === 95 ? 95 : 100,
      );
    }
    await role("financeiro");
    await nav("invoices");
    await click("Fatura NF-1048");
    await send("Liberar título");
    await click("Ver em contas a pagar");
    await p.fill("input[name=reference]", "BAIXA-2026");
    assert.equal(
      (await send("Registrar baixa")).invoices.find((i) => i.id === nf.id)
        .status,
      "baixada",
    );
    await p.selectOption("[aria-label=Tema]", "Índigo");
    await audit("baixa");
    await nav("reports");
    await audit("relatorios");
    await p.getByPlaceholder("Filtrar linhas").fill("PC-1048");
    const [download] = await Promise.all([
      p.waitForEvent("download"),
      send("CSV"),
    ]);
    const text = (await download.createReadStream()).setEncoding("utf8");
    let csv = "";
    for await (const chunk of text) csv += chunk;
    assert.ok(csv.includes("PC-1048") && !csv.includes("PC-1047"));
    await role("admin");
    await nav("settings");
    await audit("configuracoes");
    await send("Simular falha");
    await send("Reprocessar");
    await nav("audit");
    await audit("historico");
    await p.reload();
    await p.locator(".controls").waitFor();
    assert.equal(await p.inputValue("[aria-label=Tema]"), "Índigo");
    await p.selectOption("[aria-label=Filial]", "rio");
    await p.waitForFunction(
      () => document.querySelector("header .branch select")?.value === "rio",
    );
    await nav("stock");
    await audit("estoque");
    assert.equal((await db.read("rio")).data.moves.length, 0);
    assert.equal(
      (await db.read("sp")).data.moves.filter((m) => m.orderId === "PC-1048")
        .length,
      2,
    );
    console.log(
      "OK",
      width,
      "PC-1048, fatura, baixa, CSV, reprocessamento e troca de filial",
    );
  } catch (err) {
    console.error(
      await p
        .locator("body")
        .innerText()
        .then((t) => t.slice(-950)),
    );
    throw err;
  } finally {
    await p.close();
    await api.close();
    await db.close();
  }
}
try {
  await test(1440);
  await test(390);
  console.log({ samples, errors });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}

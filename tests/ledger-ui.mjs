import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
import { seed } from "../seed.ts";
import { ledger, reconcile } from "../server/ledger.ts";

// O teste usa dados descartáveis e intercepta a API da aplicação.
const vite = await createServer({
  server: { host: "127.0.0.1", port: 0, hmr: false },
  cacheDir: ".cache/ledger-ui",
  logLevel: "error",
});
const browser = await chromium.launch({ channel: "chrome" });
try {
  await vite.listen();
  const base = "http://127.0.0.1:" + vite.httpServer.address().port;
  for (const width of [390, 1440]) {
    const d = seed("sp");
    reconcile(d);
    let actor;
    const errors = [];
    const p = await browser.newPage({
      viewport: { width, height: 850 },
      locale: "pt-BR",
    });
    p.setDefaultTimeout(5000);
    p.setDefaultNavigationTimeout(20000);
    p.on("dialog", (dialog) => dialog.accept());
    p.on("pageerror", (e) => errors.push(e.message));
    await p.route("**/api/v1/*", async (route) => {
      const method = route.request().url().split("/").pop();
      if (method === "session")
        return route.fulfill({
          json: {
            actor,
            branches: [{ name: "Matriz", id: "sp" }],
            users: [actor],
            csrf: "teste",
            demo: true,
          },
        });
      let message;
      if (method === "action") {
        try {
          message = ledger(d, actor, route.request().postDataJSON());
          reconcile(d);
        } catch (e) {
          errors.push(e.message);
          return route.fulfill({ status: 400, json: { error: e.message } });
        }
      }
      await route.fulfill({ json: { data: d, version: 1, message } });
    });
    async function load(role, page) {
      actor = { id: role, name: role, role, branchId: "sp" };
      await p.goto(base + "/?actor=" + role + "#" + page);
      await p.locator("main#content h1").waitFor();
    }
    async function audit() {
      for (const [w, h, scale] of [
        [320, 568, 1],
        [390, 844, 1],
        [768, 1024, 1],
        [1024, 768, 1],
        [1366, 768, 1],
        [1440, 900, 1],
        [320, 568, 2],
        [768, 1024, 2],
      ]) {
        await p.setViewportSize({ width: w, height: h });
        const overflow = await p.evaluate((s) => {
          document.documentElement.style.fontSize = 16 * s + "px";
          return document.documentElement.scrollWidth > innerWidth + 1;
        }, scale);
        if (overflow)
          errors.push(p.url() + " · " + w + " × " + h + " · " + scale);
      }
      await p.setViewportSize({ width, height: 850 });
      await p.evaluate(() =>
        document.documentElement.style.removeProperty("font-size"),
      );
    }
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).first().click();
    async function post(name) {
      await Promise.all([
        p.waitForResponse((r) => r.url().endsWith("/action")),
        click(name),
      ]);
      assert.deepEqual(errors, []);
    }
    await load("conferente", "stock");
    await click("Transferir");
    await p.locator("select[name=sku]").selectOption("FON-115");
    await p.locator("input[name=qty]").fill("2");
    await p.locator("input[name=note]").fill("Atender demanda");
    await audit();
    await post("Confirmar transferência");
    assert.equal(d.moves[0].warehouse, "Reserva");
    assert.equal(d.moves[0].qty, 2);
    await click("Inventário");
    await p.locator("select[name=sku]").selectOption("FON-115");
    await p.locator("input[name=qty]").fill("21");
    await p.locator("input[name=note]").fill("Recontagem do depósito");
    await post("Enviar contagem");
    await load("gestor", "stock");
    await post("Aprovar solicitação");
    assert.equal(d.moves[0].qty, -1);
    await load("financeiro", "invoices");
    await click("Nova fatura");
    await p.locator("input[name=number]").fill("F-001");
    await p.locator("input[name=due]").fill("2099-01-01");
    await audit();
    await post("Registrar e conciliar");
    assert.equal(d.invoices[0].status, "bloqueada");
    await click("Fatura 6197");
    await post("Liberar título");
    await click("Ver em contas a pagar");
    await p.locator("input[name=reference]").fill("Comprovante 002");
    await audit();
    await post("Registrar baixa");
    assert.equal(
      d.invoices.find((i) => i.number === "6197").payment.reference,
      "COMPROVANTE 002",
    );
    await click("Solicitar estorno");
    await p.locator("input[name=note]").fill("Revisar comprovante");
    await post("Enviar pedido de estorno");
    await load("gestor", "payments");
    await post("Aprovar solicitação");
    assert.equal(
      d.invoices.find((i) => i.number === "6197").status,
      "conciliada",
    );
    assert.deepEqual(errors, []);
    await p.close();
    console.log("Estoque e financeiro · " + width + " px · OK");
  }
} finally {
  await browser.close();
  await vite.close();
}

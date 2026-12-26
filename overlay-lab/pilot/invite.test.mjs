import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";

test("Overlay recusa link incompleto e aceita novo convite na mesma aba", async (t) => {
  const browser = await chromium.launch({
    executablePath: "/usr/lib/chromium/chromium",
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const origin = "https://live.streamerspace.com.br";
  const prefix = origin + "/teste-overlay/#";
  const files = {
    "/teste-overlay/": "../../public/teste-overlay/index.html",
    "/teste-chat/receiver.js": "../receiver.js",
    "/teste-chat/teste.css": "../../public/teste-chat/teste.css",
    "/local-overlay/overlay.css": "../../public/local-overlay/overlay.css",
    "/teste-overlay/fonte.css": "../../public/teste-overlay/fonte.css",
  };
  if (process.env.PUBLIC_TEST !== "yes")
    await page.route(origin + "/**", (r) =>
      r.fulfill({ path: files[new URL(r.request().url()).pathname] }),
    );
  await page.addInitScript(() => {
    window.sockets = [];
    window.WebSocket = class {
      constructor(url, protocols) {
        sockets.push(this);
        this.protocols = protocols;
      }
      close() {}
    };
  });
  await page.goto(prefix + "incompleto");
  await page.getByText(/Convite inválido/).waitFor();
  assert.equal(await page.evaluate(() => sockets.length), 0);
  const grant = "a".repeat(64) + "." + "b".repeat(64);
  const code = crypto.randomUUID() + ":" + grant;
  await page.locator("#invite").fill(prefix + code);
  await page.locator("button").click();
  assert.deepEqual(await page.evaluate(() => sockets[0].protocols), [
    "ss-v1",
    grant,
  ]);
  await page.getByText("Conectando", { exact: true }).waitFor();
  assert.equal(await page.locator("form").isVisible(), false);
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  await page.evaluate(() =>
    sockets[0].onmessage({ data: JSON.stringify({ type: "ready" }) }),
  );
  await page.getByText("Aguardando aplicativo").waitFor();
  await page.evaluate(() => sockets[0].onclose({ code: 4003 }));
  await page.getByText(/Sessão encerrada/).waitFor();
  await page.goto(prefix + encodeURIComponent(code));
  await page.waitForFunction(() => sockets.length === 2);
  await page.evaluate(() => {
    location.hash =
      crypto.randomUUID() + ":" + "c".repeat(64) + "." + "d".repeat(64);
  });
  await page.waitForFunction(
    () => sockets.length === 1 && sockets[0].protocols[1].startsWith("ccc"),
  );
  await page.getByText("Conectando", { exact: true }).waitFor();
  assert.equal(await page.locator("form").isVisible(), false);
});

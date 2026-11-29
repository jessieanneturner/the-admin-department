import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const mime = { ".js": "text/javascript; charset=utf-8", ".html": "text/html; charset=utf-8", ".json": "application/json; charset=utf-8" };

async function startServer() {
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      const requested = resolve(root, "." + pathname);
      if (requested !== root && !requested.startsWith(root + sep)) return response.writeHead(403).end("Forbidden");
      const filePath = pathname.endsWith("/") ? resolve(requested, "index.html") : requested;
      const body = await readFile(filePath);
      response.writeHead(200, { "content-type": mime[extname(filePath)] || "application/octet-stream", "cache-control": "no-store" });
      response.end(body);
    } catch { response.writeHead(404).end("Not found"); }
  });
  await new Promise((resolveListen, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolveListen); });
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test("first-run setup, recovery ceremony, manual lock and passphrase unlock work in Chromium", async () => {
  const { server, url } = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();
    const browserErrors = [];
    page.on("pageerror", error => browserErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") browserErrors.push(message.text()); });
    await page.goto(url + "/v2/");
    try {
      await page.getByRole("heading", { name: "Create your private space." }).waitFor({ timeout: 8000 });
    } catch (error) {
      throw new Error("Vault setup screen did not appear. Browser errors: " + browserErrors.join(" | ") + ". " + error.message);
    }

    const passphrase = "Browser-only-lock-test-passphrase-2026!";
    await page.locator("#tad-new-pass").fill(passphrase);
    await page.locator("#tad-confirm-pass").fill(passphrase);
    await page.getByRole("button", { name: "Create my private space" }).click();

    await page.getByRole("heading", { name: "Keep your recovery key safe." }).waitFor();
    const recoveryKey = await page.locator("[data-recovery]").textContent();
    assert.ok(recoveryKey && recoveryKey.length > 30, "a high-entropy recovery key is displayed once");
    await page.locator('input[name="confirmed"]').check();
    await page.getByRole("button", { name: "Continue to unlock" }).click();
    await page.getByRole("heading", { name: "Welcome back." }).waitFor();

    await page.locator("#tad-passphrase").fill(passphrase);
    await page.getByRole("button", { name: "Unlock T.A.D." }).click();
    await page.locator("#tad-vault-gate").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Lock T.A.D." }).click();
    await page.getByRole("heading", { name: "Welcome back." }).waitFor();

    await page.locator("#tad-passphrase").fill("wrong passphrase");
    await page.getByRole("button", { name: "Unlock T.A.D." }).click();
    await page.getByText(/operation|decrypt|data/i).waitFor();
    await page.locator("#tad-passphrase").fill(passphrase);
    await page.getByRole("button", { name: "Unlock T.A.D." }).click();
    await page.locator("#tad-vault-gate").waitFor({ state: "hidden" });

    const persisted = await page.evaluate(async () => {
      const dbs = await indexedDB.databases();
      const tadDb = dbs.find(db => db.name === "tad-v2-private-vault");
      if (!tadDb) return { databaseExists: false };
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(tadDb.name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const descriptor = await new Promise((resolve, reject) => {
        const request = db.transaction("vault-meta").objectStore("vault-meta").get("descriptor");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return { databaseExists: true, hasWrappedRecoveryKey: Boolean(descriptor?.recoveryWrap), hasPlainRecoveryKey: JSON.stringify(descriptor).includes("recoveryKey") };
    });
    assert.equal(persisted.databaseExists, true);
    assert.equal(persisted.hasWrappedRecoveryKey, true);
    assert.equal(persisted.hasPlainRecoveryKey, false);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => server.close(resolveClose));
  }
});

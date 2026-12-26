// Exercise the real dialogs and storage with an isolated account and simulator.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  for (const width of [1280, 360]) {
    const page = await browser.newPage({ viewport: { width, height: 720 } });
    page.setDefaultTimeout(4000);
    await page.route("**/*", async route => {
      const file = new URL(route.request().url()).pathname.slice(1);
      const stubs = {
        "access.js": 'export const accountId = () => "alice", offlineOwner = accountId;',
        "auth.js": `export const currentClient = () => ({ auth: { getSession: async () => ({
          data: { session: { user: { id: "alice" }, access_token: "test" } }
        }) } });`,
        "project.js": 'export const member = () => true, SUPABASE_URL = "", SUPABASE_PUBLISHABLE_KEY = "";',
        "adventure-presence.js": "export function connectPeople() {}",
      };
      if (!file) return route.fulfill({ contentType: "text/html",
        body: '<link rel="stylesheet" href="adventure-sync.css"><body data-account="alice">' });
      if (!(file in stubs) && file !== "adventure-cloud.js" && !/^adventure-sync\.(js|css)$/.test(file)) return route.abort();
      await route.fulfill({
        contentType: file.endsWith(".css") ? "text/css" : "text/javascript",
        body: stubs[file] ?? await readFile(new URL("../crates/pyren3d-viewer/" + file, import.meta.url)),
      });
    });
    await page.goto("https://game.test/");
    await page.evaluate(async () => {
      const { startAdventure, saveKey } = await import("./adventure-sync.js");
      const payload = x => JSON.stringify({ runner: { x, y: 1 }, simulation: {} });
      window.key = saveKey("alice");
      window.events = [];
      window.joins = [];
      window.addEventListener("adventure-joined", ({ detail }) => joins.push(detail.created));
      window.fetch = async (_, options) => {
        const f = JSON.parse(options.body);
        events.push(f.p_action || "sync");
        if (f.p_action === "claim") return Response.json({ revision: 0, busy: true });
        if (f.p_action === "history") return Response.json({ revision: 0, payload: payload(5) });
        if (f.p_replace) return Response.json({
          revision: 3, payload: f.p_payload, id: f.p_adventure, write: f.p_write,
        });
        return Response.json({ revision: 2, id: "id", write: "write", payload: payload(10) });
      };
      window.pyren3dCourse = raw => {
        events.push(JSON.parse(raw).action);
        return '{"paused":true}';
      };
      window.start = () => startAdventure(() => { throw Error("Unexpected avatar"); });
      window.opening = start();
    });
    const click = name => page.getByRole("button", { name, exact: true }).click();
    await click("Reprendre ici");
    await page.evaluate(async () => { window.game = await opening; window.managing = game.manage(); });
    await click("Historique des sauvegardes");
    await click("Restaurer cette sauvegarde");
    await click("Restaurer");
    await page.waitForFunction(() => JSON.parse(localStorage.getItem(key)).runner.x === 5);
    assert.deepEqual(await page.evaluate(() => events.filter(e => e !== "validate-adventure").slice(0, 3)),
      ["claim", "takeover", "join-adventure"]);
    assert.deepEqual(await page.evaluate(() => joins), [false, false]);
    await page.context().setOffline(true);
    await page.evaluate(async () => {
      await managing;
      game.close();
    });
    await page.waitForFunction(async () => !(await navigator.locks.query()).held.length && !navigator.onLine);
    await page.evaluate(async () => {
      events.length = 0;
      window.game = await start();
    });
    assert.deepEqual(await page.evaluate(() => events), ["validate-adventure", "join-adventure"]);
    // Advance offline, then reopen with no concurrent changes on the account.
    await page.evaluate(() => {
      game.close();
      window.base = localStorage.getItem(key);
      localStorage.setItem(key, base.replace('"x":5', '"x":9'));
    });
    await page.context().setOffline(false);
    await page.waitForFunction(async () => !(await navigator.locks.query()).held.length && navigator.onLine);
    await page.evaluate(async () => {
      events.length = 0;
      const receipt = JSON.parse(localStorage.getItem(key + ".receipt"));
      window.fetch = async (_, options) => {
        const f = JSON.parse(options.body);
        events.push(f.p_action || "sync");
        if (f.p_action === "renew") return Response.json({ revision: 0, busy: true });
        if (f.p_action === "claim")
          return Response.json({ revision: 3, id: receipt.id, write: "old", payload: base });
        const sha = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(f.p_payload));
        const payloadSha256 = Array.from(new Uint8Array(sha), b => b.toString(16).padStart(2, "0")).join("");
        return Response.json({ revision: 4, id: receipt.id, write: f.p_write, conflict: false, payloadSha256 });
      };
      window.game = await start();
    });
    assert.deepEqual(await page.evaluate(() => events.filter(e => e !== "validate-adventure")),
      ["claim", "sync", "join-adventure"]);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForFunction(() => game.status().includes("autre appareil"));
    await page.close();
    console.log("Session, restauration et reprise hors ligne validées à", width, "px");
  }
} finally {
  await browser.close();
}

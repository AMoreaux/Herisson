import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { accountReturn, installRenderRecovery, isMobileDevice, loaders, start } from "./startup.js";

test("a lost device keeps the page alive, a WebGPU panic offers an explicit one-shot 2D restart", () => {
  const win = new EventTarget();
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { hidden: true, dataset: {} });
    return nodes.get(id);
  };
  const storage = new Map();
  win.sessionStorage = {
    setItem: (key, value) => storage.set(key, value),
    getItem: key => storage.get(key),
    removeItem: key => storage.delete(key),
  };
  let reloads = 0;
  win.location = { search: "?aventure=" + "a".repeat(24), hash: "#aventure", reload: () => reloads++ };
  win.document = { getElementById: node, documentElement: node("root"), querySelector: node };
  win.setTimeout = () => {};
  installRenderRecovery(win);
  win.dispatchEvent(new Event("pyren3d-render-mode"));
  assert.equal(node("fatal").hidden, true);
  assert.equal(node("render-notice").hidden, false);
  win.dispatchEvent(new Event("pyren3d-render-aborted"));
  assert.equal(node("fatal").hidden, false);
  assert.equal(node("retry-map").hidden, false);
  assert.equal(reloads, 0);
  node("retry-map").onclick();
  assert.equal(reloads, 1);
  assert.equal(win.location.search, "?aventure=" + "a".repeat(24));
  installRenderRecovery(win);
  assert.equal(node("viewport").dataset.forceMap, "");
  assert.equal(storage.size, 0);
});

test("terrain preloads match the viewer's resource revision", () => {
  const app = readFileSync(new URL("./src/app.rs", import.meta.url), "utf8");
  const startup = readFileSync(new URL("./startup.js", import.meta.url), "utf8");
  const [, revision] = app.match(/const TERRAIN_REVISION: &str = "([^"]+)"/);
  for (const file of ["tiles/index.json", "terrain-v2.bin"]) {
    assert.ok(startup.includes(file + "?v=" + revision));
  }
});

test("phones keep the lightweight experience in landscape and with a mouse connected", () => {
  for (const userAgent of ["iPhone", "Android 15", "Firefox Mobile"]) {
    assert.equal(isMobileDevice({ userAgent }, false), true);
  }
  assert.equal(isMobileDevice({ userAgentData: { mobile: true } }, false), true);
});

test("tablets include desktop-mode iPadOS and touch-only browsers", () => {
  assert.equal(isMobileDevice({ userAgentData: { mobile: false, platform: "Android" } }, false), true);
  assert.equal(isMobileDevice({ userAgent: "Macintosh", maxTouchPoints: 5 }, false), true);
  assert.equal(isMobileDevice({ userAgent: "Linux", maxTouchPoints: 5 }, true), true);
});

test("computers stay available in small windows and with touchscreens", () => {
  for (const userAgent of ["Windows NT 10.0", "CrOS", "Macintosh", "Linux x86_64"]) {
    assert.equal(isMobileDevice({ userAgent, maxTouchPoints: 0 }, false), false);
  }
  assert.equal(isMobileDevice({ userAgent: "Windows NT 10.0", maxTouchPoints: 10 }, true), false);
  assert.equal(isMobileDevice({ userAgent: "Linux", maxTouchPoints: 10 }, false), false);
});

test("mobile sign-in returns load the account without intercepting race invitations", () => {
  assert.equal(accountReturn("?token_hash=example&type=magiclink", ""), true);
  assert.equal(accountReturn("", "#access_token=test&refresh_token=sample"), true);
  assert.equal(accountReturn("?error_code=otp_expired", ""), true);
  assert.equal(accountReturn("", "#error=invalid"), true);
  assert.equal(accountReturn("", "#competition/abcdef"), false);
  assert.equal(accountReturn("?next=token_hash", "#athlete"), false);
});

test("the athlete sheet and account actions share one lightweight runtime", async () => {
  const calls = [];
  const runtime = loaders(
    async () => calls.push("world"),
    async () => calls.push("profile"),
    () => calls.push("restart"),
  );
  await Promise.all([runtime.profile(), runtime.profile()]);
  assert.deepEqual(calls, ["profile"]);
  await runtime.world();
  assert.deepEqual(calls, ["profile", "restart"]);
});

test("an existing viewer also serves the profile without another account session", async () => {
  const calls = [];
  const runtime = loaders(
    async () => calls.push("world"),
    async () => calls.push("profile"),
    () => calls.push("restart"),
  );
  await Promise.all([runtime.world(), runtime.profile(), runtime.world()]);
  assert.deepEqual(calls, ["world"]);
});

test("legacy visitor and offline URLs never load a game without an account", async t => {
  const redirects = [];
  const body = { dataset: {} };
  const globals = {
    document: { body, documentElement: { dataset: {} } },
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: () => null },
    location: { hash: "#aventure", replace: url => redirects.push(url) },
  };
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  for (const search of ["?visiteur=aventure", "?aventure=" + "a".repeat(24)]) {
    location.search = search;
    await start();
    assert.deepEqual(redirects.splice(0), ["/#accueil"]);
    assert.deepEqual(body.dataset, {});
  }
});

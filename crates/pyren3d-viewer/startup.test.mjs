import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { accountReturn, compileWorld, installRenderRecovery, isMobileDevice, loaders, renderPreferences, start } from "./startup.js";

function graphicsWindow(search = "") {
  const win = new EventTarget();
  const values = new Map();
  win.localStorage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  win.document = { documentElement: { dataset: {} } };
  win.location = new URL("https://game.test/" + search + "#accueil");
  win.history = { replaceState: (state, title, url) => { win.location = url; } };
  win.navigator = { gpu: { requestAdapter: async () => ({}) } };
  return win;
}

test("the browser remembers an explicit map, with no adapter request or automatic restart", async () => {
  const win = graphicsWindow();
  let probes = 0;
  win.navigator.gpu.requestAdapter = async () => { probes++; return {}; };
  assert.equal(renderPreferences(win).choose("2d"), true);
  const settings = renderPreferences(win);
  await settings.checkAdapter();
  assert.equal(probes, 0);
  assert.equal(settings.canUse3D, false);
  assert.equal(settings.begin(false), true);
  settings.choose("3d");
  assert.equal(settings.active, "2d");
  assert.equal(settings.canSwitch, true);
  assert.equal(renderPreferences(win).begin(false), false);
});

test("Auto uses the map when WebGPU is missing or refuses an adapter, 3D still allows recovery", async () => {
  for (const gpu of [undefined, { requestAdapter: async () => null }, { requestAdapter: async () => { throw Error(); } }]) {
    const win = graphicsWindow();
    win.navigator.gpu = gpu;
    const auto = renderPreferences(win);
    await auto.checkAdapter();
    assert.equal(auto.value, "auto");
    assert.equal(auto.canUse3D, false);
    assert.equal(auto.begin(false), true);
    const preferred = renderPreferences(win);
    preferred.choose("3d");
    assert.equal(preferred.begin(false), false);
    win.document.documentElement.dataset.renderMode = "2d";
    assert.equal(preferred.active, "2d");
    assert.equal(preferred.canUse3D, false);
  }
});

test("a map URL takes precedence without changing the saved choice or other parameters", () => {
  const win = graphicsWindow("?qualite=eco");
  renderPreferences(win).choose("3d");
  win.location.searchParams.set("rendu", "2d");
  const settings = renderPreferences(win);
  assert.equal(settings.value, "2d");
  assert.equal(win.localStorage.getItem("pyren3d.renderMode"), "3d");
  settings.choose("auto");
  assert.equal(win.location.search, "?qualite=eco");
  assert.equal(win.location.hash, "#accueil");
  assert.equal(settings.canUse3D, true);
  assert.equal(settings.begin(false), false);
  settings.choose("2d");
  assert.equal(settings.active, "3d");
  assert.equal(settings.canSwitch, true);
});

test("an offline URL is untouched even when preferences cannot be saved", () => {
  const win = graphicsWindow("?aventure=" + "a".repeat(24));
  win.location.hash = "#aventure";
  const url = win.location.href;
  Object.defineProperty(win, "localStorage", { get() { throw Error("blocked"); } });
  const settings = renderPreferences(win);
  assert.equal(settings.choose("2d"), false);
  assert.equal(settings.begin(false), true);
  assert.equal(win.location.href, url);
});

test("a lost device keeps the page alive, a WebGPU panic offers an explicit one-shot 2D restart", () => {
  const win = new EventTarget();
  win.navigator = { gpu: { requestAdapter: async () => ({}) } };
  win.localStorage = { getItem: () => "3d" };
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
  assert.equal(node("viewport").dataset.forceMap, undefined);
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
    window: new EventTarget(),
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

test("world compilation overlaps imports and preserves the bindings' MIME fallback", async () => {
  const empty = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
  const served = new Response(empty, { headers: { "Content-Type": "application/wasm" } });
  assert.ok(await compileWorld(served) instanceof WebAssembly.Module);
  for (const other of [new Response(empty), new Response("", { status: 404 })]) {
    assert.equal(compileWorld(other), other);
    assert.equal(other.bodyUsed, false);
  }
});

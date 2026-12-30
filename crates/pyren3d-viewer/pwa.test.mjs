import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { accessMarkup } from "./access.js";
import { navigation } from "./home.js";
import { lastBib, watchVersion } from "./pwa.js";

const read = file => readFileSync(new URL(file, import.meta.url));

const current = "a".repeat(24), next = "b".repeat(24);
function mobileApp() {
  const events = {}, stored = new Map();
  const listen = (name, callback) => { events[name] = callback; };
  return {
    events, requests: [], version: current,
    document: { hidden: false, addEventListener: listen, querySelector: () => null },
    navigator: { onLine: true },
    location: { hash: "#accueil", search: "", reloads: 0, reload() { this.reloads++; } },
    sessionStorage: {
      getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value),
      removeItem: key => stored.delete(key),
    },
    addEventListener: listen,
    async fetch(path, options) {
      this.requests.push({ path, ...options });
      return Response.json({ version: this.version });
    },
  };
}

test("launch and foreground checks only reload a different release once", async () => {
  const app = mobileApp();
  await watchVersion(current, app);
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].path, "/version.json");
  assert.equal(app.requests[0].cache, "no-store");
  assert.equal(app.requests[0].credentials, "omit");
  assert.equal(app.location.reloads, 0);
  app.version = next;
  app.document.hidden = true;
  await app.events.visibilitychange();
  assert.equal(app.requests.length, 1);
  app.document.hidden = false;
  await app.events.visibilitychange();
  assert.equal(app.location.reloads, 1);
  await watchVersion(current, app); // A stale HTML response after reload.
  await watchVersion(next, app);
  assert.equal(app.location.reloads, 1);
});

test("offline, failed and malformed version checks do not interrupt startup", async () => {
  const app = mobileApp();
  app.navigator.onLine = false;
  await watchVersion(current, app);
  assert.equal(app.requests.length, 0);
  app.navigator.onLine = true;
  const fetch = app.fetch;
  app.fetch = async () => { throw new Error("offline"); };
  await app.events.online();
  app.fetch = async () => Response.json({ version: next }, { status: 503 });
  await app.events.online();
  app.fetch = fetch;
  app.version = "invalid";
  await app.events.online();
  assert.equal(app.location.reloads, 0);
  app.version = next;
  await app.events.online();
  assert.equal(app.location.reloads, 1);
});

test("defer updates for callbacks, bibs, edits and races, even during a slow check", async () => {
  const app = mobileApp();
  app.version = next;
  app.location.search = "?code=callback";
  await watchVersion(current, app);
  app.location.search = "";
  for (const hash of ["#athlete", "#competition/123", "#course/aneto", "#explorer", "#dossard/123"]) {
    app.location.hash = hash;
    await app.events.visibilitychange();
  }
  assert.equal(app.requests.length, 0);
  app.location.hash = "#accueil";
  const pending = app.events.visibilitychange();
  app.location.hash = "#explorer";
  await pending;
  assert.equal(app.location.reloads, 0);
  app.location.hash = "#competitions";
  await app.events.hashchange();
  assert.equal(app.location.reloads, 1);
});

test("Hérisson uses the same compact mark on entry, home and offline", () => {
  const html = read("./index.html").toString();
  const manifest = JSON.parse(read("./race.webmanifest"));
  assert.equal(manifest.name, "Hérisson");
  assert.equal(manifest.short_name, manifest.name);
  assert.match(html, /name="apple-mobile-web-app-title" content="Hérisson"/);
  const mark = html.match(/rel="icon" [^>]*href="([^"]+)"/)[1];
  const png = read("." + mark);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [128, 128]);
  for (const screen of [accessMarkup(), navigation("accueil"), read("./offline.html").toString()]) {
    assert.ok(screen.includes(`src="${mark}"`));
    assert.ok(screen.includes(manifest.name));
  }
});

test("the installed app opens Home with real icons, independently of paired bibs", () => {
  const manifest = JSON.parse(read("./race.webmanifest"));
  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/#accueil");
  assert.equal(manifest.display, "standalone");
  const html = read("./index.html").toString();
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\/assets\/app\/icon-180.png"/);
  for (const size of [180, 192, 512]) {
    const src = "/assets/app/icon-" + size + ".png";
    if (size !== 180) assert.ok(manifest.icons.some(icon => icon.src === src));
    const png = read("." + src);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size]);
  }
  const launches = [...html.matchAll(/rel="apple-touch-startup-image" .*?href="([^"]+)"/g)];
  assert.ok(launches.length > 0);
  for (const [, path] of launches) assert.equal(read("." + path).readUInt16BE(0), 0xffd8);
  const id = "b".repeat(32);
  assert.equal(lastBib("x=1; anetoLast=" + id + "; y=2"), id);
  assert.equal(lastBib("anetoLast=" + id + "/extra"), undefined);
  assert.equal(lastBib("otheranetoLast=" + id), undefined);
});

test("offline mode stores only public assets and leaves auth, APIs and online navigation alone", async () => {
  const handlers = {}, stored = new Map(), origin = "https://game.test";
  const self = {
    location: { origin },
    addEventListener: (key, fn) => { handlers[key] = fn; },
    skipWaiting: async () => {},
  };
  const caches = {
    async open() {
      return { async addAll(requests) {
        for (const { url, credentials } of requests) {
          assert.equal(credentials, "omit");
          stored.set(url, read("." + url).toString());
        }
      } };
    },
    match: async path => stored.get(path),
  };
  let online = true;
  runInNewContext(read("./race-worker.js").toString(), {
    self, caches, URL,
    Request: class { constructor(url, options) { Object.assign(this, { url }, options); } },
    fetch: async () => { if (!online) throw Error("offline"); return "online"; },
  });
  let ready;
  handlers.install({ waitUntil: p => { ready = p; } });
  await ready;
  assert.deepEqual([...stored.keys()].sort(), [
    "/assets/app/mark.png", "/assets/cretes-panorama.webp", "/assets/itineraries.json",
    "/itineraries.js", "/language.js", "/locales/common.js", "/locales/translate.js",
    "/offline.css", "/offline.html", "/offline.js",
  ]);
  function load(path, options = {}) {
    let reply;
    const request = { url: new URL(path, origin).href, mode: "navigate", method: "GET", headers: new Headers(), ...options };
    handlers.fetch({ request, respondWith: p => { reply = p; } });
    return reply;
  }
  assert.equal(await load("/"), "online");
  online = false;
  assert.match(await load("/"), /Itinéraires hors connexion/);
  assert.equal(await load("/offline.js", { mode: "cors" }), stored.get("/offline.js"));
  assert.equal(load("/api/aneto"), undefined);
  assert.equal(load("https://elsewhere.test/"), undefined);
  assert.equal(load("/", { method: "POST" }), undefined);
  assert.equal(load("/", { headers: new Headers({ Authorization: "Bearer mock" }) }), undefined);
  assert.equal(load("/auth.js", { mode: "cors" }), undefined);
  assert.equal(load("/offline.js?token=example"), undefined);
});

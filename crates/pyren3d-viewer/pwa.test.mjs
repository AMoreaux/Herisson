import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { lastBib } from "./pwa.js";

const read = file => readFileSync(new URL(file, import.meta.url));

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
    "/assets/app/icon-180.png", "/assets/cretes-panorama.webp", "/assets/itineraries.json",
    "/itineraries.js", "/offline.css", "/offline.html", "/offline.js",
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

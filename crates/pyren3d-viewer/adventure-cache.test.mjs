import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const studioFiles = [
  "runner-portrait.js",
  "runner-equipment.js",
  "runner-sprites.js",
  "runner-textiles.js",
  "assets/runner-base.webp",
  ...["top", "middle", "jacket", "shorts", "shoes"]
    .flatMap(kind => ["m", "f"].map(sex => "assets/runner-" + kind + "-" + sex + ".webp")),
  "assets/runner-vest.webp",
  "assets/runner-alpine.webp",
  "assets/runner-tools.webp",
  "assets/runner-gear.webp",
  "assets/athlete-sommet.webp",
  "assets/athlete-cretes.webp",
  "assets/adventure-studio.bin",
  "assets/gear-clothes.bin",
  "assets/gear-alpine.bin",
  "assets/gear-supplies.bin",
  "assets/gear-camp.bin",
  "assets/adventure-character.webp",
  "assets/adventure-gear.webp",
  "assets/adventure-goal.webp",
  "assets/adventure-skills.webp",
  "assets/adventure-techniques.webp",
];

function build(t) {
  const dist = mkdtempSync(join(tmpdir(), "aventure-"));
  t.after(() => rmSync(dist, { force: true, recursive: true }));
  mkdirSync(join(dist, "tiles"));
  mkdirSync(join(dist, "climbing"));
  mkdirSync(join(dist, "sports"));
  mkdirSync(join(dist, "assets/sons"), { recursive: true });
  mkdirSync(join(dist, "assets/huts"));
  mkdirSync(join(dist, "assets/climbing"));
  const file = (name, value) => writeFileSync(join(dist, name), value);
  file("startup.js", 'preload("terrain-v2.bin?v=4275");preload("tiles/index.json?v=4275")');
  for (const name of [
    "adventure-sync.js",
    "climbing/game.js",
    "climbing/grip.js",
    "climbing/gear.js",
    "climbing/prepare.js",
    "climbing/sites.js",
    "climbing/contact.js",
    "climbing/contact-data.js",
    "climbing/balance.js",
    "three-license.txt",
    "climbing/three.js",
    "climbing/three.core.js",
    "climbing/rig.js",
    "climbing/rig-data.js",
    "climbing/anatomy.js",
    "climbing/crag.js",
    "climbing/orbit.js",
    "climbing/approach.js",
    "climbing/transfer.js",
    "climbing/dynamics.js",
    "climbing/rope.js",
    "climbing/wall-mesh.js",
    "climbing/wall-mesh-data.js",
    "assets/climbing/sky-zirben.webp",
    "assets/climbing/scree.webp",
    "climbing/motion.js",
    "climbing/lighting.js",
    "assets/climbing/climber.webp",
    "assets/climbing/head.webp",
    "assets/climbing/quickdraw.webp",
    "climbing/zirben-data.js",
    "climbing/elcap.js",
    "climbing/elcap-data.js",
    "climbing/aerial.js",
    "climbing/map-data.js",
    "assets/climbing/drone-zirben.webp",
    "assets/climbing/drone-elcap.webp",
    "assets/climbing/drone-pyrenees.webp",
    "assets/climbing/map-zirben.webp",
    "assets/climbing/map-elcap.webp",
    "assets/climbing/map-pyrenees.webp",
    "assets/climbing/zirben-david.webp",
    "assets/climbing/zirben-heidi.webp",
    "assets/climbing/zirben-klupa.webp",
    "assets/climbing/elcap.webp",
    "assets/climbing/elcap-strip.webp",
    "assets/climbing/granite.webp",
    "assets/climbing/kit.webp",
    "assets/climbing/kit-light.webp",
    "assets/climbing/pack.webp",
    "assets/climbing/pack-light.webp",
    "assets/climbing/valley.webp",
    "sports/alpine.js",
    "sports/wing.js",
    "wing-school_bg.wasm",
    "foley.js",
    "assets/sons/massif.mp3",
    "assets/tampon.mp3",
    "assets/relief-loading.svg",
    "assets/refuge-services.svg",
    "assets/huts/common.bin",
    "assets/huts/aneto.webp",
    ...studioFiles,
    "assets/refuge-quests.svg",
    "pyren3d-viewer-abc_bg.wasm",
    "tiles/index.json",
    "tiles/private.u16",
    "race-worker.js",
    "profile.json",
    "session.html",
  ])
    file(name, "static");
  const stamp = fileURLToPath(new URL("../../scripts/stamp-version.mjs", import.meta.url));
  return (terrain, analytics = "") => {
    file("index.html", "<head></head>");
    file("terrain-v2.bin", terrain);
    for (const name of ["version.json", "adventure-cache.json"]) rmSync(join(dist, name), { force: true });
    execFileSync(process.execPath, [stamp, dist], { env: { ...process.env, HERISSON_ANALYTICS: analytics } });
    const read = (path) => readFileSync(join(dist, path.split("?")[0]), "utf8");
    return { data: JSON.parse(read("adventure-cache.json")), read };
  };
}

test("analytics is opt-in at build time and changes the offline revision", t => {
  const stamp = build(t);
  const off = stamp("terrain");
  assert.doesNotMatch(off.read("index.html"), /herisson-analytics/);
  const on = stamp("terrain", "1");
  assert.match(on.read("index.html"), /<meta name="herisson-analytics" content="1">/);
  assert.notEqual(on.data.version, off.data.version);
});

function worker() {
  const origin = "https://game.test",
    handlers = {},
    stores = new Map(),
    clients = new Map();
  const self = {
    location: { origin },
    addEventListener(event, fn) {
      handlers[event] = fn;
    },
    clients: { get: async (id) => clients.get(id), matchAll: async () => [...clients.values()] },
  };
  const caches = {
    keys: async () => [...stores.keys()],
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const files = stores.get(name);
      return {
        match: async (path) => files.get(path)?.clone(),
        delete: async (path) => files.delete(path),
        put: async (path, response) => files.set(path, response),
        keys: async () => [...files.keys()].map((path) => ({ url: new URL(path, origin).href })),
      };
    },
    match: async (path, opts) => stores.get(opts.cacheName)?.get(path)?.clone(),
    delete: async (name) => stores.delete(name),
  };
  let online;
  runInNewContext(readFileSync(new URL("./race-worker.js", import.meta.url), "utf8"), {
    self,
    caches,
    URL,
    crypto,
    Response,
    fetch: (path, options) => {
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      return online(path, options.cache);
    },
  });
  return {
    stores,
    clients,
    origin,
    async settled() {
      let pending, answer;
      handlers.message({
        data: { type: "check-adventure" },
        waitUntil: (p) => {
          pending = p;
        },
        source: {
          postMessage: (result) => {
            answer = result;
          },
        },
      });
      await pending;
      return answer?.type;
    },
    async install(version, serve) {
      let pending, answer;
      online = serve;
      handlers.message({
        data: { type: "prepare-adventure", version },
        waitUntil: (p) => {
          pending = p;
        },
        source: {
          postMessage: (result) => {
            answer = result;
          },
        },
      });
      await pending;
      return answer.ready;
    },
    load(path, mode = "navigate") {
      let result;
      handlers.fetch({
        clientId: "app",
        request: { url: new URL(path, origin).href, method: "GET", headers: new Headers(), mode },
        respondWith: (p) => {
          result = p;
        },
      });
      return result;
    },
  };
}

test("bundle pins terrain, engine and static files, keeps the previous release on a bad update", async (t) => {
  const publish = build(t);
  const old = publish("terrain A");
  const path = "/index.html?aventure=" + old.data.version;
  assert.ok(old.data.files.some((file) => file.path === "/terrain-v2.bin?v=4275"));
  assert.ok(!old.data.files.some((file) => /private|profile|session|race-worker/.test(file.path)));
  const sw = worker();
  assert.ok(await sw.install(old.data.version, (path) => new Response(old.read(path))));
  sw.clients.set("app", { url: sw.origin + path });
  const next = publish("terrain B");
  assert.notEqual(old.data.version, next.data.version);
  assert.equal(
    await sw.install(
      next.data.version,
      (path) => new Response(path.startsWith("/terrain-v2") ? "wrong release" : next.read(path)),
    ),
    false,
  );
  assert.match(await (await sw.load(path)).text(), new RegExp(old.data.version));
  assert.equal(await (await sw.load("/terrain-v2.bin?v=4275", "cors")).text(), "terrain A");
  assert.equal(await (await sw.load("/climbing/game.js", "cors")).text(), "static");
  assert.equal(await (await sw.load("/climbing/grip.js", "cors")).text(), "static");
  assert.equal(await (await sw.load("/three-license.txt", "cors")).text(), "static");
  for (const file of ["three", "three.core", "rig", "rig-data", "anatomy", "crag", "orbit", "approach",
    "transfer", "dynamics", "rope", "wall-mesh", "wall-mesh-data", "gear", "prepare", "sites", "balance", "motion", "lighting", "contact", "contact-data",
    "zirben-data", "elcap", "elcap-data", "aerial", "map-data"])
    assert.equal(await (await sw.load("/climbing/" + file + ".js", "cors")).text(), "static");
  for (const file of ["sky-zirben", "scree", "granite", "climber", "head", "kit", "kit-light", "pack", "pack-light", "valley",
    "zirben-david", "zirben-heidi", "zirben-klupa", "elcap", "elcap-strip",
    "drone-zirben", "drone-elcap", "drone-pyrenees", "map-zirben", "map-elcap", "map-pyrenees"])
    assert.equal(await (await sw.load("/assets/climbing/" + file + ".webp", "cors")).text(), "static");
  assert.equal(await (await sw.load("/sports/alpine.js", "cors")).text(), "static");
  assert.equal(await (await sw.load("/sports/wing.js", "cors")).text(), "static");
  assert.equal(await (await sw.load("/wing-school_bg.wasm", "cors")).text(), "static");
  assert.equal(await (await sw.load("/assets/sons/massif.mp3", "cors")).text(), "static");
  assert.equal(await (await sw.load("/assets/tampon.mp3", "cors")).text(), "static");
  for (const file of ["common.bin", "aneto.webp"])
    assert.equal(await (await sw.load("/assets/huts/" + file, "cors")).text(), "static");
  for (const file of studioFiles)
    assert.equal(await (await sw.load("/" + file, "cors")).text(), "static", file);
  assert.equal(sw.load("/api/aneto", "cors"), undefined);
  assert.equal(sw.load("/index.html?token=secret", "cors"), undefined);
  assert.equal(sw.load("/startup.js?code=secret", "cors"), undefined);
  const cached = sw.stores.get("pyrenees3d-adventure-" + old.data.version);
  cached.delete("/terrain-v2.bin?v=4275");
  assert.equal((await sw.load(path)).status, 503);
  assert.ok(await sw.install(next.data.version, (path) => new Response(next.read(path))));
  assert.match(
    await (await sw.load("/index.html?aventure=" + next.data.version)).text(),
    new RegExp(next.data.version),
  );
});

test("offline setup reuses the loaded engine and refreshes stale HTTP entries before pinning", async t => {
  const { data, read } = build(t)("terrain");
  const sw = worker();
  const seen = new Map();
  const wasm = "/pyren3d-viewer-abc_bg.wasm";
  const serve = (path, mode) => {
    if (!seen.has(path)) seen.set(path, []);
    seen.get(path).push(mode);
    if (path === wasm && mode !== "force-cache") throw Error("engine already loaded");
    if (path === "/startup.js" && mode === "force-cache") return new Response("outdated");
    return new Response(read(path));
  };
  assert.ok(await sw.install(data.version, serve));
  assert.deepEqual(seen.get("/adventure-cache.json"), ["reload"]);
  assert.deepEqual(seen.get(wasm), ["force-cache"]);
  assert.deepEqual(seen.get("/startup.js"), ["force-cache", "reload"]);
  sw.clients.set("app", { url: sw.origin + "/index.html?aventure=" + data.version });
  assert.equal(await (await sw.load("/startup.js", "cors")).text(), read("/startup.js"));
});

test("an interrupted update reuses checked files, repairs corruption and leaves the open release intact", async t => {
  const publish = build(t);
  const old = publish("terrain A");
  const sw = worker();
  assert.ok(await sw.install(old.data.version, path => new Response(old.read(path))));
  sw.clients.set("app", { url: sw.origin + "/index.html?aventure=" + old.data.version });
  const next = publish("terrain B");
  const terrain = "/terrain-v2.bin?v=4275";
  const wasm = "/pyren3d-viewer-abc_bg.wasm";
  const cache = "pyrenees3d-adventure-" + next.data.version;
  const requested = new Set();
  assert.equal(await sw.install(next.data.version, path => {
    requested.add(path);
    return new Response(path === terrain ? "corrupted" : next.read(path));
  }), false);
  assert.deepEqual(requested, new Set(["/adventure-cache.json", "/index.html", terrain]));
  const partial = sw.stores.get(cache);
  assert.equal(partial.has("/adventure-cache.json"), false);
  assert.equal(await (await sw.load(terrain, "cors")).text(), "terrain A");
  assert.equal(await partial.get(wasm).clone().text(), "static");
  partial.set("/index.html", new Response("corrupted"));
  sw.stores.get("pyrenees3d-adventure-" + old.data.version).delete(wasm);
  requested.clear();
  assert.ok(await sw.install(next.data.version, path => {
    requested.add(path);
    return new Response(next.read(path));
  }));
  assert.deepEqual(requested, new Set(["/adventure-cache.json", "/index.html", terrain]));
  assert.equal(await (await sw.load(terrain, "cors")).text(), "terrain A");
  sw.clients.set("app", { url: sw.origin + "/index.html?aventure=" + next.data.version });
  assert.equal(await (await sw.load(terrain, "cors")).text(), "terrain B");
  assert.equal(await (await sw.load(wasm, "cors")).text(), "static");
});

test("a manifest cannot download private, signed or third-party resources", async (t) => {
  const { data } = build(t)("terrain");
  for (const path of ["/api/me", "/viewer.js?token=secret", "https://other.test/x.js",
    "/assets/gear-private.bin", "/assets/adventure-private.webp", "/assets/runner-private.webp",
    "/assets/athlete-private.webp"]) {
    const sw = worker();
    const seen = [];
    assert.equal(
      await sw.install(data.version, (url) => {
        seen.push(url);
        return Response.json({ ...data, files: [...data.files, { path, sha: "0".repeat(64) }] });
      }),
      false,
    );
    assert.deepEqual(seen, ["/adventure-cache.json"]);
  }
});

test("an offline reader waits for the in-flight cache marker after leaving the game", async (t) => {
  const sw = worker();
  const packet = build(t)("terrain A");
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const installing = sw.install(packet.data.version, async (path) => {
    if (path.startsWith("/terrain-v2.bin")) {
      started.resolve();
      await release.promise;
    }
    return new Response(packet.read(path));
  });
  await started.promise;
  let notified = false;
  const reader = sw.settled().then((type) => {
    notified = true;
    return type;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notified, false);
  release.resolve();
  assert.ok(await installing);
  assert.equal(await reader, "adventure-checked");
  assert.ok(sw.stores.get("pyrenees3d-adventure-" + packet.data.version).has("/adventure-cache.json"));
});

test("a cached release that allowed guest play cannot be resumed or reinstalled", async t => {
  const { data, read } = build(t)("terrain");
  const sw = worker();
  assert.equal(data.accountRequired, true);
  assert.ok(await sw.install(data.version, path => new Response(read(path))));
  const cache = sw.stores.get("pyrenees3d-adventure-" + data.version);
  delete data.accountRequired;
  cache.set("/adventure-cache.json", Response.json(data));
  assert.equal((await sw.load("/index.html?aventure=" + data.version)).status, 503);
  assert.equal(await sw.install(data.version, () => Response.json(data)), false);
});

test("offline terrain uses only verified, versioned CloudFront responses", async t => {
  const { data, read } = build(t)("terrain");
  const terrain = data.files.find(file => file.path.startsWith("/terrain-v2.bin"));
  terrain.cdn = true;
  const remote = "https://d32bwtbv445ml9.cloudfront.net/public/" + terrain.sha + "/terrain-v2.bin";
  const sw = worker();
  const serve = path => path === "/adventure-cache.json" ? Response.json(data)
    : new Response(read(path === remote ? terrain.path : path));
  assert.equal(await sw.install(data.version, serve), true);
  sw.clients.set("app", { url: sw.origin + "/index.html?aventure=" + data.version });
  assert.equal((await sw.load("/index.html?aventure=" + data.version)).status, 200);
  assert.equal(await (await sw.load(remote, "cors")).text(), "terrain");
  assert.equal(sw.load(remote + "?token=secret", "cors"), undefined);
  assert.equal(sw.load(remote.replace("cloudfront.net", "other.test"), "cors"), undefined);
  assert.equal((await sw.load(remote.replace(terrain.sha, "0".repeat(64)), "cors")).type, "error");
  data.files.find(file => file.path === "/startup.js").cdn = true;
  assert.equal(await worker().install(data.version, serve), false);
});

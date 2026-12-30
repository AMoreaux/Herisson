// The public catalogue and the optional, versioned Aventure bundle are
// independent. Never cache requests from player sessions or API responses.
const files = [
  "/offline.html", "/offline.css", "/offline.js", "/itineraries.js",
  "/language.js", "/locales/common.js", "/locales/translate.js",
  "/assets/itineraries.json", "/assets/cretes-panorama.webp", "/assets/app/mark.png",
];
const prefix = "pyrenees3d-trails-";
const version = prefix + "catalogue-v1";

const adventurePrefix = "pyrenees3d-adventure-";
const manifest = "/adventure-cache.json";
const release = /^[a-f0-9]{24}$/;
const installing = new Map();
const publicFile = path => typeof path === "string" && (
  /^\/(?:index\.html|(?!race-worker\.js$)[\w.-]+\.(?:js|css)|pyren3d-viewer(?:-[\da-f]+)?_bg\.wasm)$/.test(path)
  || /^\/(?:terrain-v2\.bin|tiles\/index\.json)\?v=\d+$/.test(path)
  || path === "/assets/adventure-studio.bin"
  || /^\/assets\/runner-(?:base|vest|alpine|tools|gear|(?:top|middle|jacket|shorts|shoes)-[mf])\.webp$/.test(path)
  || path === "/assets/athlete-sommet.webp" || path === "/assets/athlete-cretes.webp"
  || /^\/assets\/gear-(?:clothes|alpine|supplies|camp)\.bin$/.test(path)
  || /^\/assets\/adventure-(?:character|skills|techniques|goal|gear)\.webp$/.test(path)
  || /^\/assets\/huts\/[\w-]+\.(?:webp|bin)$/.test(path)
  || /^\/assets\/climbing\/[\w-]+\.webp$/.test(path)
  || /^\/assets\/(?:[\w-]+\.geojson|waterways\.json|runner\.glb|(?:atlas|relief|style-illustre|style-diorama|style-realiste)\.webp|(?:relief-loading|navigation|race-pack|refuge-quests|refuge-services)\.svg|app\/(?:mark\.png|dawn\.svg|logo\.webp)|fonts\/[\w-]+\.woff2|faune\/[\w-]+\.mp3|sons\/massif\.mp3|tampon\.mp3)$/.test(path)
  || /^\/(?:climbing|sports|locales)\/[\w-]+\.js$/.test(path)
  || path === "/wing-school_bg.wasm"
  || path === "/climbing/three.core.js" || path === "/three-license.txt"
  || /^\/supabase\/functions\/_shared\/coros\/[\w-]+\.js$/.test(path)
  || path === "/donnees/catalogue-equipements.v1.json"
);
// Only the fixed public origin is eligible. Derive URLs from validated paths
// and digests, never from arbitrary URLs provided by an offline manifest.
const publicOrigin = "https://d32bwtbv445ml9.cloudfront.net";
function cacheKey({ path, sha, cdn }) {
  return cdn ? publicOrigin + "/public/" + sha + path.split("?")[0] : path;
}
const staticFetch = (path, cache = "reload") => fetch(path, { credentials: "omit", cache, redirect: "error" });

async function verified(resource, sha) {
  if (!resource?.ok) return false;
  const digest = await crypto.subtle.digest("SHA-256", await resource.clone().arrayBuffer());
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") === sha;
}

// Only inspect the newest pinned release. Match the exact public URL and
// digest, then recheck the bytes before copying them into another release.
async function previousAssets(name) {
  for (const key of (await caches.keys()).reverse()) {
    if (key === name || !key.startsWith(adventurePrefix)) continue;
    const cache = await caches.open(key);
    const marker = await cache.match(manifest);
    const data = await marker?.json().catch(() => null);
    if (data?.accountRequired !== true || key !== adventurePrefix + data.version || !Array.isArray(data.files)) continue;
    const hashes = new Map(data.files.filter(file => publicFile(file?.path)).map(file => [cacheKey(file), file.sha]));
    return { cache, hashes };
  }
}

async function pinAsset(cache, partial, previous, file) {
  const key = cacheKey(file);
  if (partial.has(new URL(key, self.location.origin).href) && await verified(await cache.match(key), file.sha)) return;
  if (previous?.hashes.get(key) === file.sha) {
    const saved = await previous.cache.match(key);
    if (await verified(saved, file.sha)) return cache.put(key, saved);
  }
  // The page has already downloaded the Wasm engine and the base terrain.
  // An HTTP cache hit can be stale, so always verify it against the fresh manifest.
  for (const mode of ["force-cache", "reload"]) {
    const resource = await staticFetch(key, mode);
    if (await verified(resource, file.sha)) return cache.put(key, resource);
  }
  throw Error("incompatible resource");
}

async function completeAdventure(cache, expected) {
  const marker = await cache.match(manifest);
  if (!marker) return false;
  const data = await marker.json();
  if (data.accountRequired !== true || data.version !== expected) return false;
  const keys = new Set((await cache.keys()).map(key => key.url));
  return data.files.every(file => keys.has(file.cdn ? cacheKey(file) : self.location.origin + file.path));
}

async function prepareAdventure(expected) {
  const name = adventurePrefix + expected;
  const cache = await caches.open(name);
  if (await completeAdventure(cache, expected)) return;
  // Only a fully verified release gets a marker. A deployment halfway
  // through a download must leave the preceding complete release available.
  await cache.delete(manifest);
  const response = await staticFetch(manifest);
  if (!response.ok) throw Error("manifest");
  const data = await response.json();
  const assets = data.files;
  if (data.accountRequired !== true || data.version !== expected || !Array.isArray(assets) ||
      !assets.every(({ path, sha, cdn }) => publicFile(path) && /^[a-f0-9]{64}$/.test(sha) &&
        (cdn === undefined || (cdn === true && !/\.(?:js|css|html|wasm)$/.test(path)))) ||
      !["/index.html", "/startup.js", "/adventure-sync.js", "/terrain-v2.bin?v=", "/tiles/index.json?v="]
        .every(file => assets.some(({ path }) => path.startsWith(file))) ||
      !assets.some(({ path }) => /^\/pyren3d-viewer(?:-[\da-f]+)?_bg\.wasm$/.test(path))) throw Error("incompatible bundle");
  const partial = new Set((await cache.keys()).map(key => key.url));
  const previous = await previousAssets(name);
  let next = 0;
  const load = async () => {
    while (next < assets.length) {
      try {
        await pinAsset(cache, partial, previous, assets[next++]);
      } catch (error) {
        next = assets.length;
        throw error;
      }
    }
  };
  // Finish any outstanding writes before an interrupted install can be retried.
  const results = await Promise.allSettled(Array.from({ length: 4 }, load));
  if (results.some(result => result.status === "rejected")) throw Error("incomplete bundle");
  await cache.put(manifest, Response.json(data));
  const open = await self.clients.matchAll();
  for (const key of await caches.keys()) {
    if (!key.startsWith(adventurePrefix) || key === name) continue;
    const old = key.slice(adventurePrefix.length);
    if (!installing.has(old) && !open.some(client => releaseOf(client.url) === old)) await caches.delete(key);
  }
}

function releaseOf(url) {
  if (!url) return;
  const page = new URL(url);
  if (page.origin === self.location.origin && page.pathname === "/index.html")
    return /^\?aventure=([a-f0-9]{24})$/.exec(page.search)?.[1];
}

async function resumeAdventure(id) {
  const cache = await caches.open(adventurePrefix + id);
  if (await completeAdventure(cache, id)) return cache.match("/index.html");
  return await caches.match("/offline.html", { cacheName: version }) ||
    new Response("Terrain incomplet. Reconnecte-toi pour reprendre Aventure.", { status: 503 });
}

async function prepare() {
  const cache = await caches.open(version);
  await cache.addAll(files.map(path => new Request(path, { credentials: "omit", cache: "reload", redirect: "error" })));
}

// Retry after an interrupted install or eviction by the OS.
self.addEventListener("message", event => {
  const data = event.data;
  if (data?.type === "prepare-adventure" && release.test(data.version)) {
    const id = data.version;
    if (!installing.has(id)) installing.set(id, prepareAdventure(id).finally(() => installing.delete(id)));
    event.waitUntil(installing.get(id).then(() => true, () => false).then(ready =>
      event.source?.postMessage({ type: "adventure-cache", version: id, ready })));
    return;
  }
  // The reader can open while the previous window is still filling its
  // cache. Wait only for ongoing writes, never start a download offline.
  if (data?.type === "check-adventure") {
    event.waitUntil(Promise.allSettled([...installing.values()]).then(() =>
      event.source?.postMessage({ type: "adventure-checked" })));
    return;
  }
  if (event.data !== "check-catalogue") return;
  event.waitUntil(caches.match("/offline.html", { cacheName: version })
    .then(hit => hit || prepare()).catch(() => {}));
});

self.addEventListener("install", event => {
  // A full device should not prevent race alerts from being activated.
  event.waitUntil(prepare().catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    if (!await caches.match("/offline.html", { cacheName: version })) return;
    const old = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== version);
    await Promise.all(old.map(key => caches.delete(key)));
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("authorization")) return;
  const url = new URL(request.url);
  if (url.origin === publicOrigin && !url.search && /^\/public\/[a-f0-9]{64}\//.test(url.pathname)) {
    if (!event.clientId) return;
    event.respondWith((async () => {
      const client = await self.clients.get(event.clientId);
      const id = releaseOf(client?.url);
      if (id) return await caches.match(url.href, { cacheName: adventurePrefix + id }) || Response.error();
      return fetch(request);
    })());
    return;
  }
  if (url.origin !== self.location.origin) return;
  const navigation = request.mode === "navigate" && ["/", "/index.html"].includes(url.pathname);
  if (navigation && releaseOf(request.url)) {
    event.respondWith(resumeAdventure(releaseOf(request.url)));
    return;
  }
  const path = url.pathname + url.search;
  if (!navigation && event.clientId && publicFile(path)) {
    event.respondWith((async () => {
      const client = await self.clients.get(event.clientId);
      const id = releaseOf(client?.url);
      if (id) return await caches.match(path, { cacheName: adventurePrefix + id }) || Response.error();
      if (files.includes(path)) return fetch(request).catch(() => caches.match(path, { cacheName: version }));
      return fetch(request);
    })());
    return;
  }
  if (!navigation && (url.search || !files.includes(url.pathname))) return;
  const fallback = navigation ? "/offline.html" : url.pathname;
  if (self.navigator?.onLine === false) {
    event.respondWith(caches.match(fallback, { cacheName: version }).then(hit => hit || fetch(request)));
    return;
  }
  event.respondWith(fetch(request).catch(async error => {
    const cached = await caches.match(fallback, { cacheName: version });
    if (!cached) throw error;
    return cached;
  }));
});

self.addEventListener("push", (event) => {
  if (!event.data) return;
  const { id, text, key, mobile } = event.data.json();
  if (!/^[a-f0-9]{32}$/.test(id) || typeof text !== "string") return;
  event.waitUntil(
    self.registration.showNotification("Compétition · Hérisson", {
      body: text,
      icon: "/assets/app/icon-192.png",
      tag: "aneto-" + id + (key === "test" ? "-test" : ""),
      data: { id, key, mobile },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { id, key, mobile } = event.notification.data;
  if (!/^[a-f0-9]{32}$/.test(id)) return;
  const url = new URL(mobile ? "/#dossard/" + id : "/#competition/" + id, self.location.origin);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      const page = list.find((c) => c.url === url.href);
      if (page) {
        await page.focus();
        page.postMessage({ type: "race-alert", id, key });
        return;
      }
      if (key) url.searchParams.set("decision", key);
      return self.clients.openWindow(url.href);
    }),
  );
});

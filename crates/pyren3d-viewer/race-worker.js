// Only these public resources can enter Cache Storage. Never store pages
// from a session, credentials, API responses, shared URLs or terrain tiles.
const files = [
  "/offline.html", "/offline.css", "/offline.js", "/itineraries.js",
  "/assets/itineraries.json", "/assets/cretes-panorama.webp", "/assets/app/icon-180.png",
];
const prefix = "pyrenees3d-trails-";
const version = prefix + "catalogue-v1";

async function prepare() {
  const cache = await caches.open(version);
  await cache.addAll(files.map(path => new Request(path, { credentials: "omit", cache: "reload", redirect: "error" })));
}

// Retry after an interrupted install or eviction by the OS.
self.addEventListener("message", event => {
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
  if (url.origin !== self.location.origin) return;
  const navigation = request.mode === "navigate" && ["/", "/index.html"].includes(url.pathname);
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
    self.registration.showNotification("Compétition · Pyrénées 3D", {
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

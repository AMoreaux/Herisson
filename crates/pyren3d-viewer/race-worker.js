self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  if (!event.data) return;
  const { id, text, key, mobile } = event.data.json();
  if (!/^[a-f0-9]{32}$/.test(id) || typeof text !== "string") return;
  event.waitUntil(
    self.registration.showNotification("Compétition · Pyrénées 3D", {
      body: text,
      icon: "/assets/favicon.svg",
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

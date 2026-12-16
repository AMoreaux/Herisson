self.addEventListener("push", (event) => {
  if (!event.data) return;
  const { id, text } = event.data.json();
  if (!/^[a-f0-9]{32}$/.test(id)) return;
  event.waitUntil(
    self.registration.showNotification("Aneto · Pyrénées 3D", {
      body: text,
      icon: "/assets/favicon.svg",
      tag: "aneto-" + id,
      data: { id },
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { id } = event.notification.data;
  if (!/^[a-f0-9]{32}$/.test(id)) return;
  const url = new URL("/#competition/" + id, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const page = list.find((c) => c.url === url);
      return page ? page.focus() : self.clients.openWindow(url);
    }),
  );
});

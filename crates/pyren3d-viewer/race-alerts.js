import { accountToken, accountId } from "./access.js";
export function alertsMarkup() {
  return `<details class="an-alert"><summary>Alertes de course</summary>
 <p>Sur cet appareil, même en quittant le jeu. Sur iPhone, ouvre le jeu depuis l’écran d’accueil.</p>
 <select aria-label="Fréquence des alertes"><option value="key">Départ, ravito et arrivée</option><option value="all">Aussi les duels, la fatigue et la pluie</option><option value="off">Désactiver pour cette course</option></select>
 <button type="button">Activer les alertes</button><p aria-live="polite"></p></details>`;
}
export function wireAlerts(root, r, notify, signal) {
  const panel = root.querySelector(".an-alert");
  if (!panel) return;
  const b = panel.querySelector("button"),
    choice = panel.querySelector("select"),
    info = panel.querySelector("[aria-live]");
  const key = "aneto.alerts." + accountId() + "." + r.id;
  try {
    const current = localStorage.getItem(key);
    if (current) {
      choice.value = current;
      b.textContent = "Modifier les alertes";
      info.textContent = "Alertes activées sur cet appareil.";
    }
  } catch {}
  async function call(op, fields = {}) {
    const response = await fetch("/api/aneto", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await accountToken()) },
      signal,
      body: JSON.stringify({ id: r.id, op, ...fields }),
    });
    if (!response.ok) throw Error();
    return response.json();
  }
  b.onclick = async () => {
    b.disabled = true;
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        info.textContent = "Notifications indisponibles dans ce navigateur.";
        return;
      }
      const level = choice.value;
      if (level !== "off" && (await Notification.requestPermission()) !== "granted") {
        info.textContent = "Notifications non autorisées sur cet appareil.";
        return;
      }
      const reg = await navigator.serviceWorker.register("/race-worker.js");
      await navigator.serviceWorker.ready;
      let subscription = await reg.pushManager.getSubscription();
      if (!subscription && level !== "off") {
        const { publicKey } = await call("push-key");
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey,
        });
      }
      if (subscription) await call("alerts", { level, subscription: subscription.toJSON() });
      const message = level === "off" ? "Alertes désactivées." : "Alertes activées sur cet appareil.";
      info.textContent = message;
      notify(message);
      b.textContent = level === "off" ? "Activer les alertes" : "Modifier les alertes";
      try {
        if (level === "off") localStorage.removeItem(key);
        else localStorage.setItem(key, level);
      } catch {}
    } catch {
      info.textContent = "Impossible de modifier les alertes. Vérifie ton réseau et les autorisations.";
    } finally {
      b.disabled = false;
    }
  };
}

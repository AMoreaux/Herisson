import { accountToken, accountId } from "./access.js";
const levels = {
  off: ["Silencieux", "Aucune alerte automatique."],
  key: ["Essentiel", "Départ, décisions, ravito, sommet, dernier kilomètre et arrivée."],
  all: ["Immersif", "Les alertes essentielles, plus la pluie, la fatigue et les dépassements."],
};

export function alertsMarkup() {
  return `<section class="an-alert" data-race-alerts tabindex="-1" aria-label="Alertes de course">
  <div class="an-alert-heading"><b>Alertes de course</b>
  <button type="button" data-test-alert aria-label="Tester mes notifications" title="Envoyer un test sans changer le niveau">Tester</button></div>
  <div data-settings role="group" aria-label="Niveau des alertes">${Object.entries(levels)
    .map(([value, [label, detail]]) => `<button type="button" data-level="${value}" title="${detail}">${label}</button>`)
    .join("")}</div>
  <p data-detail></p><p data-note></p><p data-alert-status aria-live="polite"></p></section>`;
}

export function needsInstallation(nav, standalone) {
  return (
    !standalone &&
    !nav.standalone &&
    (/iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1))
  );
}

// A notification can focus a running tab or launch a new one. Only highlight
// a control. The player must still confirm the decision in the current race.
let incoming = new URLSearchParams(globalThis.location?.search).get("decision");
export function decisionTarget(key) {
  if (/^lamp[0-9]+$/.test(key)) return "[data-light]";
  if (/^decision[0-9]+$/.test(key)) return `[data-decision="${key.slice(8)}"]`;
  if (key === "aid") return "[data-race-act=refill]:not([hidden]), [data-race-act=cup]";
  if (key === "rain") return "[data-race-act=jacket]";
  if (key === "tired")
    return "[data-race-act=eat]:enabled:not([hidden]), [data-race-act=bar]:enabled:not([hidden]), [data-race-act=puree]:enabled:not([hidden])";
  if (["summit", "last"].includes(key) || /^pass\d+$/.test(key)) return "[data-pace-slider]";
  if (key === "soon") return ".an-edit summary";
  if (key === "test") return "[data-race-alerts]";
}
export function wireAlerts(root, r, signal, phone) {
  const panel = root.querySelector("[data-race-alerts]");
  if (!panel) return;
  const test = panel.querySelector("[data-test-alert]"),
    choices = panel.querySelectorAll("[data-level]"),
    note = panel.querySelector("[data-note]"),
    info = panel.querySelector("[data-alert-status]"),
    settings = panel.querySelector("[data-settings]");
  const key = "aneto.alerts." + (phone ? "phone" : accountId()) + "." + r.id;
  const sw = navigator.serviceWorker;
  function show(key) {
    const selector = decisionTarget(key);
    if (!selector || !panel.isConnected) return;
    if (root.classList.contains("is-live")) root.querySelector('.tv-mobile [data-pane="run"]')?.click();
    const target = root.querySelector(selector);
    if (!target || target.disabled || target.closest("[hidden]")) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "center" });
    target.classList.add("an-decision");
    setTimeout(() => target.classList.remove("an-decision"), 4500);
  }
  sw?.addEventListener(
    "message",
    ({ data }) => {
      if (data?.type === "race-alert" && data.id === r.id && panel.isConnected) show(data.key);
    },
    { signal },
  );
  if (incoming) {
    const decision = incoming;
    incoming = null;
    requestAnimationFrame(() => show(decision));
  }
  let saved = "off";
  try {
    const current = localStorage.getItem(key);
    if (globalThis.Notification?.permission === "granted" && (current === "key" || current === "all"))
      saved = current;
  } catch {}
  function paint() {
    for (const button of choices) button.setAttribute("aria-pressed", String(button.dataset.level === saved));
    panel.querySelector("[data-detail]").textContent = levels[saved][1];
  }
  async function call(op, fields = {}) {
    const response = await fetch("/api/aneto", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: phone?.authorization ?? "Bearer " + (await accountToken()),
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      redirect: "error",
      cache: "no-store",
      body: JSON.stringify({ id: r.id, op, ...fields }),
    });
    const data = await response.json();
    if (!response.ok) {
      if (phone && response.status === 401) phone.stop(data.error);
      throw new Error(data.error || "Envoi impossible.");
    }
    return data;
  }
  function rememberLast(until) {
    document.cookie =
      "anetoLast=" +
      r.id +
      "; Max-Age=" +
      Math.max(0, Math.floor((until - Date.now()) / 1000)) +
      "; Secure; SameSite=Strict; Path=/";
  }
  if (needsInstallation(navigator, matchMedia("(display-mode: standalone)").matches)) {
    settings.hidden = test.hidden = true;
    note.textContent =
      "Pour activer les alertes, ajoute le jeu à l’écran d’accueil via Partager, puis ouvre son icône.";
    if (phone) {
      const save = document.createElement("button");
      save.type = "button";
      save.textContent = "Préparer mon dossard";
      settings.replaceWith(save);
      note.textContent =
        "Prépare ton dossard, puis choisis Partager et Sur l’écran d’accueil. Ouvre l’icône pour activer les alertes.";
      save.onclick = async () => {
        save.disabled = true;
        try {
          const { until } = await call("remember-phone");
          rememberLast(until);
          note.textContent = "";
          info.textContent = "Dossard prêt. Ajoute le jeu à l’écran d’accueil depuis le menu Partager.";
        } catch {
          info.textContent = "Impossible de préparer le dossard. Réessaie.";
          save.disabled = false;
        }
      };
    }
    return;
  }
  if (!sw || !("PushManager" in window) || !("Notification" in window)) {
    settings.hidden = test.hidden = true;
    note.textContent = "Notifications indisponibles dans ce navigateur. Ton plan reste actif.";
    return;
  }
  if (phone) note.textContent = "Activer ou tester permet de rouvrir ce dossard sur cet appareil jusqu’à expiration.";
  paint();
  function busy(value) {
    test.disabled = value;
    for (const button of choices) button.disabled = value;
  }
  async function apply(level, testing = false) {
    const silent = !testing && level === "off";
    busy(true);
    info.textContent = testing ? "Envoi du test…" : "Enregistrement…";
    try {
      if (
        !silent &&
        Notification.permission !== "granted" &&
        (await Notification.requestPermission()) !== "granted"
      )
        throw new Error("Autorise les notifications dans les réglages de ton appareil.");
      const reg = await sw.register("/race-worker.js");
      await sw.ready;
      let subscription = await reg.pushManager.getSubscription();
      if (!subscription && !silent) {
        const { publicKey } = await call("push-key");
        subscription = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey,
        });
        // A brand new FCM endpoint can return 410 before registration propagates.
        if (new URL(subscription.endpoint).hostname === "fcm.googleapis.com")
          await new Promise((resolve) => setTimeout(resolve, 6000));
      }
      if (subscription) {
        const { until } = await call(testing ? "test-alert" : "alerts", {
          level,
          subscription: subscription.toJSON(),
        });
        if (phone && until && (navigator.standalone || matchMedia("(display-mode: standalone)").matches))
          rememberLast(until);
      }
      if (testing) {
        info.textContent = "Test envoyé.";
        return;
      }
      saved = level;
      try {
        if (silent) localStorage.removeItem(key);
        else localStorage.setItem(key, level);
      } catch {}
      paint();
      info.textContent = "";
    } catch (error) {
      info.textContent =
        error.name === "Error"
          ? error.message
          : "Vérifie ta connexion et les autorisations de notification, puis réessaie.";
    } finally {
      busy(false);
    }
  }
  for (const button of choices) {
    button.onclick = () => {
      if (button.dataset.level === saved) info.textContent = "";
      else apply(button.dataset.level);
    };
  }
  test.onclick = () => apply(saved, true);
}

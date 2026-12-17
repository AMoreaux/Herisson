import { accountToken, accountId } from "./access.js";
const levels = {
  key: ["Essentiel", "Décisions de course, départ, ravito, sommet, dernier kilomètre et arrivée."],
  all: ["Immersif", "Les moments essentiels, la pluie, la fatigue et les dépassements."],
  off: ["Silencieux", "Aucune alerte automatique. Ton plan reste actif."],
};

export function alertsMarkup() {
  return `<details class="an-alert"><summary>Alertes de course <span></span></summary>
  <div data-settings>
  <select aria-label="Niveau des alertes">${Object.entries(levels)
    .map(([v, [label]]) => `<option value="${v}">${label}</option>`)
    .join("")}</select>
  <p data-detail></p>
  <button type="button" data-save-alerts>Activer les alertes</button>
  <button type="button" data-test-alert>Tester mes notifications</button>
  </div>
  <p data-note></p><p data-alert-status aria-live="polite"></p></details>`;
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
  if (["summit", "last"].includes(key) || /^pass\d+$/.test(key)) return "[data-pace-set]";
  if (key === "soon") return ".an-edit summary";
  if (key === "test") return ".an-alert summary";
}
export function wireAlerts(root, r, notify, signal, phone) {
  const panel = root.querySelector(".an-alert");
  if (!panel) return;
  const save = panel.querySelector("[data-save-alerts]"),
    test = panel.querySelector("[data-test-alert]"),
    choice = panel.querySelector("select"),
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
    if (key === "test") panel.open = true;
    if (key === "aid") target.closest("details").open = true;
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
  choice.value = saved;
  function paint() {
    panel.querySelector("summary span").textContent = levels[saved][0];
    panel.querySelector("[data-detail]").textContent = levels[choice.value][1];
    save.textContent =
      choice.value === "off"
        ? saved === "off"
          ? "Garder le mode silencieux"
          : "Couper les alertes"
        : saved === "off"
          ? "Activer les alertes"
          : "Enregistrer le niveau";
  }
  paint();
  choice.onchange = () => {
    info.textContent = "";
    paint();
  };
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
    settings.hidden = true;
    note.textContent =
      "Sur iPhone ou iPad, ajoute Pyrénées 3D à l’écran d’accueil via Partager, puis ouvre son icône pour activer les alertes.";
    if (phone) {
      settings.hidden = false;
      settings.replaceChildren(save);
      save.textContent = "Préparer mon dossard pour l’installation";
      note.textContent =
        "Prépare ton dossard, puis choisis Partager et Sur l’écran d’accueil. Ouvre l’icône pour activer les alertes.";
      save.onclick = async () => {
        save.disabled = true;
        try {
          const { until } = await call("remember-phone");
          rememberLast(until);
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
    settings.hidden = true;
    note.textContent = "Notifications indisponibles dans ce navigateur. Ton plan reste actif.";
    return;
  }
  note.textContent =
    "Le test envoie une seule notification sans modifier ton niveau." +
    (phone ? " Activer ou tester permet de rouvrir ce dossard sur cet appareil jusqu’à expiration." : "");
  async function apply(testing) {
    const level = choice.value;
    const silent = !testing && level === "off";
    save.disabled = test.disabled = choice.disabled = true;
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
        info.textContent = "Test envoyé. Vérifie les notifications du téléphone.";
        return;
      }
      saved = level;
      try {
        if (silent) localStorage.removeItem(key);
        else localStorage.setItem(key, level);
      } catch {}
      paint();
      info.textContent = silent ? "Alertes coupées pour cette course." : "Alertes activées sur cet appareil.";
      if (!panel.open) notify(info.textContent);
    } catch (error) {
      info.textContent =
        error.name === "Error"
          ? error.message
          : "Vérifie ta connexion et les autorisations de notification, puis réessaie.";
    } finally {
      save.disabled = test.disabled = choice.disabled = false;
    }
  }
  save.onclick = () => apply(false);
  test.onclick = () => apply(true);
}

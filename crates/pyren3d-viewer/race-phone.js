import { gameText } from "./language.js";
import { competitionFetch } from "./competition-api.js";
import { assetUrl } from "./public-assets.js";
import { accountToken } from "./access.js";

const phoneIcon =
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5.5" y="2" width="13" height="20" rx="3"/><path d="M10 18.5h4"/></svg>';

export function phoneButton() {
  return `<button type="button" class="an-phone" data-phone aria-label="Mon dossard sur mobile" title="Mon dossard sur mobile">${phoneIcon}<span>Mon dossard sur mobile</span></button>`;
}

export function bibRoute(hash) {
  const match = /^#dossard\/([a-f0-9]{32})(?:\/([a-f0-9]{64}))?$/.exec(hash);
  return match && { id: match[1], code: match[2] };
}

async function exchange(id, op, authorization, signal) {
  const response = await competitionFetch({
    method: "POST",
    cache: "no-store",
    redirect: "error",
    credentials: authorization === "Dossard appareil" ? "same-origin" : "omit",
    headers: { "Content-Type": "application/json", Authorization: authorization },
    body: JSON.stringify({ id, op }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Accès mobile indisponible.");
  return result;
}

// Render locally so neither a QR provider nor an HTTP access log sees the code.
export function pairingDialog(id, read, accept, signal) {
  const dialog = document.createElement("dialog");
  dialog.className = "an-pair";
  dialog.setAttribute("aria-labelledby", "an-pair-title");
  dialog.innerHTML = `<form method="dialog"><button aria-label="Fermer">×</button></form>
    <div class="an-pair-kicker">COMPÉTITION · ACCÈS PRIVÉ</div>
    <h2 id="an-pair-title">Mon dossard sur mobile</h2>
    <p data-hint></p><img hidden alt="QR code personnel à scanner avec ton téléphone">
    <strong data-expiry></strong><p role="status"></p><button type="button" class="hm-primary" hidden></button>`;
  document.getElementById("home").append(dialog);
  const hint = dialog.querySelector("[data-hint]"),
    image = dialog.querySelector("img"),
    status = dialog.querySelector("[role=status]"),
    expiry = dialog.querySelector("[data-expiry]"),
    action = dialog.querySelector(".hm-primary");
  const abort = new AbortController();
  let deadline = 0,
    connected = false,
    busy = false;
  const clear = () => {
    image.hidden = true;
    image.removeAttribute("src");
    expiry.textContent = "";
    deadline = 0;
  };
  function update() {
    const race = read();
    if (!dialog.open || busy) return;
    if (race.me?.phoneUntil > (race.serverNow ?? race.now)) {
      if (!connected) {
        clear();
        connected = true;
        hint.textContent = "Téléphone associé. Tu peux piloter ton dossard depuis les deux écrans.";
        status.textContent =
          "Accès limité à cette course, pendant 24 h maximum. Active les alertes sur ton téléphone pour rouvrir le dossard.";
        action.textContent = "Déconnecter le téléphone";
        action.hidden = false;
      }
    } else if (connected || (deadline && performance.now() >= deadline)) {
      clear();
      status.textContent = connected ? "Téléphone déconnecté." : "Ce QR code a expiré.";
      connected = false;
      hint.textContent = "Génère un nouveau code pour ouvrir ton dossard sur ton téléphone.";
      action.textContent = "Nouveau QR code";
      action.hidden = false;
    } else if (deadline) {
      const seconds = Math.ceil((deadline - performance.now()) / 1000);
      expiry.textContent = `Code valable encore ${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
    }
  }
  async function run() {
    if (busy) return;
    busy = true;
    action.hidden = true;
    const revoke = connected;
    const started = performance.now();
    status.textContent = revoke ? "Déconnexion…" : "Création du QR code…";
    try {
      const qr = revoke ? null : (await import("./qrcode.js")).default;
      const { credential, ...data } = await exchange(
        id,
        revoke ? "unpair" : "pair",
        "Bearer " + (await accountToken()),
        abort.signal,
      );
      if (abort.signal.aborted) return;
      accept(data);
      if (!revoke) {
        const code = qr(0, "M");
        code.addData(location.origin + "/#dossard/" + id + "/" + credential.token);
        code.make();
        image.src = code.createDataURL(6, 24);
        image.hidden = false;
        deadline = started + credential.until - data.now;
        hint.textContent =
          "Sur ton téléphone, ouvre Hérisson et choisis « Scanner mon dossard ».";
        status.textContent = "Ce code à usage unique permet de piloter ta course. Garde-le pour toi.";
      }
    } catch (error) {
      status.textContent = error.message;
      action.textContent = "Réessayer";
      action.hidden = false;
    } finally {
      busy = false;
      update();
    }
  }
  action.onclick = run;
  const timer = setInterval(update, 500);
  function close() {
    abort.abort();
    clearInterval(timer);
    clear();
    signal.removeEventListener("abort", close);
    dialog.remove();
  }
  signal.addEventListener("abort", close, { once: true });
  dialog.addEventListener("close", close, { once: true });
  dialog.showModal();
  update();
  if (!connected) run();
}

// A dedicated entrance with no Supabase session and no navigation to account
// screens. Only opting in to mobile alerts or installation enables cookie resume.
export async function openBib({ id, code }, competition) {
  const root = document.getElementById("home");
  const key = "aneto.phone." + id;
  history.replaceState(null, "", location.pathname + "#dossard/" + id);
  document.body.classList.add("home-mode");
  document.body.hidden = root.hidden = false;
  root.className = "hm-race an-companion";
  const abort = new AbortController();
  let dispose, credential;
  function message(text) {
    root.innerHTML = `<main class="an-pair"><div class="an-pair-kicker">COMPÉTITION</div><h1>Mon dossard</h1><p role="alert"></p><a href="#accueil">Ouvrir Hérisson</a></main>`;
    root.querySelector("p").textContent = text;
  }
  function stop(reason) {
    dispose?.();
    try {
      sessionStorage.removeItem(key);
      localStorage.removeItem("aneto.alerts.phone." + id);
      if (document.cookie.split("; ").includes("anetoLast=" + id))
        document.cookie = "anetoLast=; Max-Age=0; Secure; SameSite=Strict; Path=/";
    } catch {}
    abort.abort();
    message(reason);
  }
  window.addEventListener("hashchange", () => location.reload(), { once: true });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  root.innerHTML = '<main><div class="hm-loading" role="status">Ouverture de ton dossard…</div></main>';
  if (!globalThis.isSecureContext) return message("Ouvre ton dossard avec une connexion HTTPS.");
  try {
    if (code) {
      const result = await exchange(id, "scan", "Dossard " + code, abort.signal);
      credential = result.credential;
      try {
        sessionStorage.setItem(key, JSON.stringify(credential));
        localStorage.removeItem("aneto.alerts.phone." + id);
      } catch {}
    } else {
      try {
        credential = JSON.parse(sessionStorage.getItem(key));
      } catch {}
    }
    const { routes, grid } = await fetch(assetUrl("assets/home-routes.json")).then((res) => res.json());
    const authorization = credential?.token ? "Dossard " + credential.token : "Dossard appareil";
    root.innerHTML = '<main class="aneto"></main><div role="status"></div>';
    let toast;
    const notify = (text) => {
      const status = root.querySelector(":scope > [role=status]");
      status.textContent = text;
      clearTimeout(toast);
      toast = setTimeout(() => {
        status.textContent = "";
      }, 4000);
    };
    dispose = competition(root.querySelector("main"), {
      id,
      grid,
      routes,
      mobile: true,
      notify,
      phone: {
        authorization,
        stop,
        async exit() {
          if (!confirm(gameText("Déconnecter ce téléphone de ton dossard ?"))) return;
          try {
            await exchange(id, "unpair", authorization, abort.signal);
            stop("Téléphone déconnecté. Ta course continue.");
          } catch {
            stop("Accès fermé sur ce téléphone. Vérifie la déconnexion depuis ton ordinateur.");
          }
        },
      },
    });
  } catch (error) {
    message(error.message || "Impossible d’ouvrir le dossard. Scanne un nouveau QR code.");
  }
}

// Accept only the exact one-use URL generated by pairingDialog. Never navigate
// to scanner input or put the scanned credential in the browser history.
export function scannedBib(value, origin) {
  const prefix = origin + "/";
  if (typeof value !== "string" || !value.startsWith(prefix)) return null;
  const bib = bibRoute(value.slice(prefix.length));
  return bib?.code ? bib : null;
}

export async function scanBib() {
  const dialog = document.createElement("dialog");
  dialog.className = "app-guide bib-scanner";
  dialog.setAttribute("aria-labelledby", "scan-title");
  dialog.innerHTML = `<form method="dialog">
    <h2 id="scan-title">Scanner mon dossard</h2>
    <p>Sur ton ordinateur, ouvre la compétition et choisis « Mon dossard sur mobile ».</p>
    <video muted playsinline aria-label="Aperçu de la caméra"></video>
    <p role="status">Ouverture de la caméra…</p>
    <button>Fermer</button>
  </form>`;
  const video = dialog.querySelector("video");
  const status = dialog.querySelector("[role=status]");
  let scanner;
  function stopCamera() {
    scanner?.destroy();
    scanner = null;
    video.remove();
  }
  function close() {
    window.removeEventListener("pagehide", close);
    stopCamera();
    dialog.remove();
  }
  dialog.addEventListener("close", close, { once: true });
  window.addEventListener("pagehide", close, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  if (!navigator.mediaDevices?.getUserMedia) {
    video.remove();
    status.textContent = "Ce navigateur ne donne pas accès à la caméra. Scanne le code avec l’appareil photo du téléphone.";
    return;
  }
  try {
    const [{ default: QrScanner }, { competition }] = await Promise.all([
      import("./qr-scanner.min.js"), import("./competition.js"),
    ]);
    if (!dialog.open || !dialog.isConnected) return;
    scanner = new QrScanner(video, ({ data }) => {
      if (!scanner || !dialog.open) return;
      const bib = scannedBib(data, location.origin);
      if (!bib) {
        status.textContent = "Ce QR code ne correspond pas à un dossard Hérisson.";
        return;
      }
      dialog.close();
      openBib(bib, competition);
    }, { preferredCamera: "environment", maxScansPerSecond: 8, returnDetailedScanResult: true });
    await scanner.start();
    status.textContent = "Centre le QR code dans le cadre.";
  } catch {
    status.textContent = scanner
      ? "Caméra indisponible. Autorise l’accès à la caméra dans les réglages, puis réessaie."
      : "Impossible de charger le lecteur. Vérifie ta connexion et réessaie.";
    stopCamera();
  }
}

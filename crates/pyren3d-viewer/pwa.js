export function needsInstallation(nav, standalone) {
  return (
    !standalone &&
    !nav.standalone &&
    (/iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1))
  );
}

export function lastBib(cookies) {
  return cookies.match(/(?:^|;\s*)anetoLast=([a-f0-9]{32})(?:;|$)/)?.[1];
}

// A Home Screen launch may resume a suspended page without loading any HTML.
// Only refresh on menu screens, never while exchanging a code or editing a run.
export function watchVersion(current, win = window) {
  if (!current) return;
  const { document, location, navigator } = win;
  const key = "pyrenees3d.update";
  let checking = false, deferred = false;
  function safe() {
    return !location.search && ["", "#accueil", "#courses", "#competitions"].includes(location.hash)
      && !document.querySelector("body[data-trail-live], .is-live, dialog[open], #auth-dialog:not([hidden]), .entry-sports[hidden], [data-switch]:disabled");
  }
  async function check() {
    if (checking || document.hidden || !navigator.onLine) return;
    deferred = !safe();
    if (deferred) return;
    checking = true;
    try {
      const response = await win.fetch("/version.json", {
        cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) return;
      const { version } = await response.json();
      if (typeof version !== "string" || !/^[a-f0-9]{24}$/.test(version)) return;
      if (version === current) {
        win.sessionStorage.removeItem(key);
        return;
      }
      // The player may have started a race while the network was slow.
      deferred = !safe();
      if (deferred || document.hidden || !navigator.onLine) return;
      // A stale document during a rollout must not cause a reload loop.
      if (win.sessionStorage.getItem(key) === version) return;
      win.sessionStorage.setItem(key, version);
      location.reload();
    } catch {
      // A failed probe or unavailable storage must never block the game.
    } finally {
      checking = false;
    }
  }
  document.addEventListener("visibilitychange", check);
  win.addEventListener("online", check);
  win.addEventListener("hashchange", () => { if (deferred) return check(); });
  return check();
}

export function setupApp() {
  watchVersion(document.querySelector('meta[name="app-version"]')?.content);
  // The push worker and the public offline catalogue share the same scope.
  // Never request notification permission as part of installation.
  const worker = navigator.serviceWorker;
  worker?.register("/race-worker.js").catch(() => {});
  function connection() {
    if (navigator.onLine) worker?.controller?.postMessage("check-catalogue");
    document.documentElement.toggleAttribute("data-offline", !navigator.onLine && !!worker?.controller);
  }
  connection();
  worker?.addEventListener("controllerchange", connection);
  window.addEventListener("offline", connection);
  window.addEventListener("online", connection);
}

const share = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 15V2m-5 5 5-5 5 5M8 10H4v12h16V10h-4"/></svg>';

function installGuide() {
  const sheet = document.createElement("dialog");
  sheet.className = "app-guide";
  sheet.setAttribute("aria-labelledby", "app-heading");
  sheet.innerHTML = `<form method="dialog">
    <img width="66" height="66" src="/assets/app/icon-180.png" alt="">
    <h2 id="app-heading">Pyrénées 3D sur ton écran d’accueil</h2>
    <p>Retrouve tes courses en un geste et consulte les itinéraires même hors connexion.</p>
    <ol>
      <li>Dans Safari, touche <strong>Partager ${share}</strong>.</li>
      <li>Choisis <strong>Sur l’écran d’accueil</strong>.</li>
      <li>Active <strong>Ouvrir comme app web</strong> si l’option apparaît, puis touche <strong>Ajouter</strong>.</li>
    </ol>
    <button>Compris</button>
  </form>`;
  document.body.append(sheet);
  sheet.onclose = () => sheet.remove();
  sheet.onclick = e => { if (e.target === sheet) sheet.close(); };
  sheet.showModal();
}

// The installed app always lands on Home. Paired phones keep one-tap access
// to their bib, even when they have no game session in the installed app.
export function appAction(header) {
  if (!header) return;
  const logout = header.querySelector(".hm-logout");
  header.querySelector("img").src = "/assets/app/icon-180.png";
  const standalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  const bib = standalone && lastBib(document.cookie);
  if (bib || needsInstallation(navigator, standalone)) {
    const button = document.createElement("button");
    button.className = "app-action";
    button.type = "button";
    button.innerHTML = bib ? "Mon dossard" : share + "Installer";
    button.onclick = bib ? () => {
      history.replaceState(null, "", "/#dossard/" + bib);
      location.reload();
    } : installGuide;
    header.insertBefore(button, logout);
  }
  if (navigator.serviceWorker) {
    const link = document.createElement("a");
    link.className = "app-offline";
    link.href = "/offline.html";
    link.textContent = "Hors connexion";
    header.insertBefore(link, logout);
  }
}

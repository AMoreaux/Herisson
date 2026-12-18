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

export function setupApp() {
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

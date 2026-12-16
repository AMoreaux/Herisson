import { courseMap, distances } from "./course-map.js";
import { dailyRotation, localDay, peakOf, season, timeZone } from "./daily-route.js";
import { sportButtons } from "./sport-import.js";
import { competition, enabled as racesEnabled, raceLinks } from "./competition.js";

const tabs = [
  ["accueil", "home", "Accueil"],
  ["courses", "route", "Parcours"],
  ["competitions", "flag-3", "Compétitions"],
  ["athlete", "run", "Athlète"],
];
const icon = (name) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${name}"/></svg>`;
const distance = (m) => (m / 1000).toFixed(1).replace(".", ",") + " km";
const climb = (m) => Math.round(m).toLocaleString("fr-FR") + " m D+";
const duration = (s) => {
  const minutes = Math.round(s / 60);
  return Math.floor(minutes / 60) + " h " + String(minutes % 60).padStart(2, "0");
};
const dateLabel = (d) =>
  d.toLocaleDateString("fr-FR", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const primary = (href, label) => `<a class="hm-primary" href="#${href}">${label}${icon("arrow-right")}</a>`;
const stats = (r) =>
  `<div class="hm-stats"><span>${icon("route")}${distance(r.m)}</span><span>${icon("mountain")}${climb(r.up)}</span></div>`;
const shareButton = (label) =>
  `<button class="hm-share" data-action="share">${icon("share")}${label}</button>`;
const read = (hook) => JSON.parse(hook?.() || "{}");

export function destination(hash, mobile, search = "") {
  const [page, id] = hash.slice(1).split("/");
  if (page === "amis") return { page: "competitions", id };
  if (page === "explorer" && mobile) return { page, id };
  // Camera links, debug and sign-in callbacks belong to the original viewer.
  const legacy = page
    ? !tabs.some(([k]) => page === k) && page !== "preparer" && page !== "competition"
    : Boolean(search);
  if (mobile && page === "course") return { page: "preparer", id };
  if (!mobile && legacy) return { page: "viewer", id };
  return { page: legacy ? "accueil" : page || "accueil", id };
}

export function shareURL(location, route) {
  return location.origin + location.pathname + "#preparer/" + route.id;
}

export function navigation(page) {
  const active = { preparer: "courses", explorer: "courses", competition: "competitions" }[page] || page;
  return `<header class="hm-nav">
    <a class="hm-brand" href="#accueil"><img src="assets/favicon.svg" alt="">Pyrénées 3D</a>
    <nav aria-label="Navigation principale">${tabs
      .map(
        ([id, symbol, label]) =>
          `<a href="#${id}" ${active === id ? 'aria-current="page"' : ""}>${icon(symbol)}${label}</a>`,
      )
      .join("")}</nav>
  </header>`;
}

function outlook({ code, snow, gust, precipitation }) {
  if (code >= 95) return "Orages";
  if (snow > 0 || (code >= 71 && code <= 77) || code === 85 || code === 86) return "Neige";
  if (gust >= 60) return "Vent fort";
  if (precipitation > 0 || code >= 51) return "Précipitations";
  if (code === 45 || code === 48) return "Brume";
  return ["Ciel dégagé", "Éclaircies", "Ciel variable", "Ciel couvert"][code] ?? "Ciel variable";
}

function forecastLine(route, weather) {
  if (!weather) return '<div class="hm-forecast">Météo indisponible · Sélection de saison</div>';
  const altitude = peakOf(route)[2].toLocaleString("fr-FR");
  return `<div class="hm-forecast">
      <span>${outlook(weather)} · ${Math.round(weather.max)} °C max. à ${altitude} m</span>
      <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com (CC BY 4.0)</a>
    </div>`;
}

function hero({ route: r, day, weather }, mobile) {
  return `<main class="hm-hero">
    <div class="hm-info">
      <div class="hm-today">${dateLabel(new Date(day))}</div>
      <div class="hm-kicker">Parcours du jour · ${season(day)}</div>
      <h1>${r.name}</h1>
      <div class="hm-meta">${r.from} · Boucle</div>
      ${stats(r)}
      ${forecastLine(r, weather)}
      <div class="hm-estimate">
        <div><span>Marche estimée</span><strong>${duration(r.seconds)}</strong></div>
        <canvas aria-label="Profil altimétrique de ${r.name}" class="hm-mini"></canvas>
      </div>
      <a class="hm-share" href="#preparer/${r.id}">${icon("compass")}Voir la carte et le profil</a>
      ${mobile ? primary("courses", "Voir les parcours") : primary("course/" + r.id, "Préparer ma course")}
    </div>
    <div class="hm-foot">
      <canvas aria-label="Profil altimétrique de ${r.name}" class="hm-elevation"></canvas>
      <a href="#courses">${icon("route")}Tous les parcours</a>
    </div>
  </main>`;
}

// Horizontal distances, not the sample index: the terrain points are irregular.
function elevation(canvas, points) {
  const d = distances(points);
  const heights = points.map((p) => p[2]);
  const min = Math.min(...heights),
    max = Math.max(...heights);
  const observer = new ResizeObserver(() => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const dpi = Math.min(devicePixelRatio, 2);
    canvas.width = w * dpi;
    canvas.height = h * dpi;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpi, dpi);
    const compact = w < 260;
    const x = (i) => 4 + (d[i] / d.at(-1)) * (w - 8);
    const y = (v) => (compact ? 8 : 24) + ((max - v) / (max - min)) * (h - (compact ? 24 : 54));
    ctx.strokeStyle = "#ff905a";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    heights.forEach((v, i) => ctx.lineTo(x(i), y(v)));
    ctx.stroke();
    const bottom = compact ? h : h - 22;
    ctx.lineTo(w - 4, bottom);
    ctx.lineTo(4, bottom);
    const fade = ctx.createLinearGradient(0, 0, 0, h);
    fade.addColorStop(0, "#ff864a99");
    fade.addColorStop(1, "#ff864a08");
    ctx.fillStyle = fade;
    ctx.fill();
    if (compact) return;
    ctx.fillStyle = "#fff";
    ctx.font = "500 12px Inter, sans-serif";
    ctx.fillText("0 km", 0, h - 4);
    ctx.textAlign = "right";
    ctx.fillText(distance(d.at(-1)), w, h - 4);
    for (const i of [0, heights.indexOf(max), heights.length - 1]) {
      ctx.beginPath();
      ctx.arc(x(i), y(heights[i]), 4, 0, 2 * Math.PI);
      ctx.fill();
      ctx.textAlign = !i ? "left" : i === heights.length - 1 ? "right" : "center";
      ctx.fillText(heights[i] + " m", x(i), y(heights[i]) - 11);
    }
  });
  observer.observe(canvas);
  return () => observer.disconnect();
}

function courses(routes, mobile) {
  return `<div class="hm-kicker">Maladeta et Luchonnais</div><h1>Parcours</h1>
    <p>Quatre boucles à découvrir</p>
    <div class="hm-list">${routes
      .map(
        (r) =>
          `<a href="#preparer/${r.id}"><span><strong>${r.name}</strong><small>${distance(r.m)} · ${climb(r.up)}</small></span>
       ${icon("chevron-right")}</a>`,
      )
      .join("")}</div>
    ${mobile ? "" : primary("course", "Tous les itinéraires") + '<p>Filtre les parcours ou crée ton tracé sur mesure.</p>'}`;
}

function athlete(mobile) {
  const profile = read(window.pyren3dProfilInfo).profile;
  const last = read(window.pyren3dSortieInfo).bilan;
  return `<div class="hm-kicker">Pyrénées 3D</div><h1>Mon athlète</h1>
    ${last ? `<h2>Dernière sortie${last.interrupted ? " interrompue" : ""}</h2><p>${distance(last.distanceM)} · ${climb(last.ascentM)} · ${duration(last.totalS)}</p>${mobile ? "" : '<button class="hm-share" data-action="bilan">Consulter le bilan</button>'}` : ""}
    <h2 class="hm-sports-title">Mes activités</h2>
    <p>Relie tes sorties à ton double numérique. Tu choisis les valeurs à reprendre.</p>
    ${sportButtons()}
    <div class="hm-list">
      <button data-action="profile">${icon("run")}${profile ? "Modifier ma fiche" : "Créer ma fiche athlète"}${icon("chevron-right")}</button>
      ${mobile ? "" : `<button data-action="bag">${icon("backpack")}Mon sac et mon équipement${icon("chevron-right")}</button>`}
      <button data-action="logout">${icon("login")}Me déconnecter${icon("chevron-right")}</button>
    </div>`;
}

function competitions(r, mobile) {
  return `<div class="hm-kicker">Entre amis</div><h1>Compétitions</h1>
    ${racesEnabled() ? `<p>Boucle de l’Aneto · 2 à 10 coureurs</p>
      <p>Choisis des capacités identiques pour tous ou utilise les profils sportifs vérifiés.</p>${raceLinks()}` :
      "<p>Les compétitions privées nécessitent le serveur de course. Tu peux partager un parcours pour le préparer chacun de ton côté.</p>"}
    <h2>Sortie libre</h2>
    ${mobile ? "" : primary("joueurs", "Courir en duo")}
    <p>${r.name} · ${distance(r.m)}</p>${shareButton("Partager ce parcours")}`;
}

function preparation(r, mobile, explore) {
  return `<main class="hm-brief">
    <section>
      <a class="hm-back" href="#courses">${icon("arrow-left")}Tous les parcours</a>
      <div class="hm-kicker">${explore ? "Explorer" : "Parcours"}</div>
      <h1>${r.name}</h1><p>${r.from} · Boucle</p>${stats(r)}
      <small>Estimation sur le relief détaillé. Le dénivelé peut varier dans le simulateur.</small>
      ${
        explore
          ? primary("preparer/" + r.id, "Préparer ma course")
          : `${shareButton("Partager le parcours")}
             ${r.id === "aneto" && racesEnabled() ? raceLinks(true) : ""}
             ${mobile ? "<small>Simulation 3D disponible sur ordinateur.</small>" : primary("course/" + r.id, "Préparer ma course")}`
      }
    </section>
    <div class="hm-relief">
      <canvas class="race-map" aria-label="Carte du parcours"></canvas>
      <div class="hm-zoom">${[
        ["in", "plus", "Zoom avant"],
        ["out", "minus", "Zoom arrière"],
        ["fit", "focus-2", "Recentrer"],
      ]
        .map(([key, i, label]) => `<button data-map="${key}" aria-label="${label}">${icon(i)}</button>`)
        .join("")}</div>
      <div class="race-scale"></div>
      <canvas class="race-chart" aria-label="Altitude selon la distance"></canvas>
      <small>© IGN / CNIG · Copernicus · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a></small>
    </div>
  </main>`;
}

export async function mountHome(mobile, loadViewer) {
  const root = document.getElementById("home");
  const back = document.getElementById("home-return");
  const viewport = document.getElementById("viewport");
  const modal = "#profil-dialog:not([hidden]), #auth-dialog:not([hidden]), #sac-dialog:not([hidden])";
  document.body.classList.add("home-mode");
  const { grid, routes } = await fetch("assets/home-routes.json").then((response) => response.json());
  const daily = dailyRotation(routes, grid);
  let destroy,
    displayedDay,
    route,
    map,
    pending,
    revision = 0;
  function notify(message) {
    const status = root.querySelector('[role="status"]');
    if (!status) return;
    status.textContent = message;
    clearTimeout(pending);
    pending = setTimeout(() => {
      status.textContent = "";
    }, 4500);
  }
  async function render() {
    const current = ++revision;
    destroy?.();
    destroy = map = null;
    const { page, id } = destination(location.hash, mobile, location.search);
    const viewer = page === "viewer";
    const run = read(window.pyren3dSortieInfo);
    // Browser Back should never hide a running simulation or an end-of-run prompt.
    if (!viewer && (["en-cours", "pause"].includes(run.phase) || run.bilanOpen || run.guardOpen)) {
      location.replace("#explorer");
      return;
    }
    const featured = routes.find((r) => r.id === id);
    displayedDay = null;
    // The planner reads this on first import as well as on later hash changes.
    root.featured = location.hash.startsWith("#course/") ? featured : null;
    document.body.classList.toggle("home-mode", !viewer);
    viewport.toggleAttribute("data-home", !viewer);
    root.hidden = viewer;
    back.hidden = !viewer;
    if (viewer) {
      root.replaceChildren();
      await loadViewer();
      if (location.hash === "#joueurs" && current === revision) {
        const online = document.getElementById("mp-toggle");
        const open = () => {
          if (current !== revision || online.hidden) return;
          window.pyren3dWelcome?.(false);
          if (online.getAttribute("aria-expanded") !== "true") online.click();
          observer.disconnect();
        };
        const observer = new MutationObserver(open);
        observer.observe(online, { attributes: true, attributeFilter: ["hidden"] });
        destroy = () => observer.disconnect();
        open();
      }
      return;
    }
    if (document.pointerLockElement) document.exitPointerLock();
    if (page === "competition") {
      root.className = "hm-race";
      root.innerHTML = navigation(page) + '<main class="aneto"></main><div role="status"></div>';
      root.scrollTop = 0;
      destroy = competition(root.querySelector(".aneto"), {
        id,
        route: routes.find((r) => r.id === "aneto"),
        grid,
        mobile,
        loadViewer,
        notify,
      });
      return;
    }
    // Never delay an explicit route, competition or simulation on weather.
    const brief = page === "preparer" || page === "explorer";
    let selection;
    if (page === "accueil" || (brief && !featured)) {
      const day = localDay();
      root.className = "hm-landing";
      root.innerHTML = navigation(page) + '<main class="hm-hero"><span role="status">Sélection du parcours du jour…</span></main>';
      selection = await daily(day);
      if (current !== revision) return;
      if (day !== localDay()) return render();
      displayedDay = day;
    }
    route = selection?.route ?? featured ?? routes[0];
    root.className = brief ? "hm-plan" : page === "accueil" ? "hm-landing" : "hm-secondary";
    const contents = brief
      ? preparation(route, mobile, page === "explorer")
      : page === "accueil"
        ? hero(selection, mobile)
        : `<main class="hm-panel">${
            page === "courses"
              ? courses(routes, mobile)
              : page === "competitions"
                ? competitions(route, mobile)
                : athlete(mobile)
          }</main>`;
    root.innerHTML =
      navigation(page) +
      contents +
      '<div role="status"></div><input class="hm-copy" aria-label="Lien du parcours" hidden readonly>';
    root.scrollTop = 0;
    const heading = root.querySelector("h1");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (brief) {
      map = courseMap(root, null, { preview: true, atlas: true });
      const peak = peakOf(route);
      map.set(route.points, [{ x: peak[0], y: peak[1], name: peak[2] + " m", alt: peak[2] }], null, grid);
      destroy = () => map.destroy();
    } else if (page === "accueil") {
      const charts = [...root.querySelectorAll("canvas")].map((c) => elevation(c, route.points));
      destroy = () => charts.forEach((dispose) => dispose());
    } else if (page === "athlete") {
      // The phone companion only needs wasm when opening an editor or sign-in.
      if (!mobile) await loadViewer();
      if (current !== revision) return;
      let previous = "";
      const update = () => {
        if (document.querySelector(modal)) return;
        const panel = root.querySelector(".hm-panel");
        const html = athlete(mobile);
        if (panel && html !== previous) {
          previous = html;
          panel.innerHTML = html;
        }
      };
      update();
      const timer = setInterval(update, 800);
      destroy = () => clearInterval(timer);
    }
  }

  root.addEventListener("click", async (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.map) return map.control(button.dataset.map);
    const action = button.dataset.action;
    if (action === "bilan") {
      const result = JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "hud-report" })));
      if (result.error) return notify(result.error);
      location.hash = "explorer";
      return;
    }
    if (action === "share") {
      const url = shareURL(location, route);
      try {
        await navigator.clipboard.writeText(url);
        notify("Lien du parcours copié");
      } catch {
        const input = root.querySelector(".hm-copy");
        if (!input) return;
        input.hidden = false;
        input.value = url;
        input.select();
        notify("Copie ce lien pour partager le parcours.");
      }
      return;
    }
    const service = button.dataset.provider;
    const hook = {
      profile: "pyren3dProfilOpen",
      bag: "pyren3dSacOpen",
      logout: "pyren3dConfirmLogout",
    }[service ? "profile" : action];
    if (!hook) return;
    const current = revision;
    if (!window[hook]) {
      notify("Chargement de la fiche…");
      try {
        await loadViewer();
      } catch {
        notify("Fiche indisponible. Réessaie dans un instant.");
        return;
      }
      if (revision !== current || document.querySelector(modal)) return;
      for (let i = 0; i < 100 && !window[hook]; i++) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (revision !== current || document.querySelector(modal)) return;
      }
    }
    if (window[hook]) {
      notify("");
      if (service) {
        const { openSport } = await import("./coros.js");
        if (
          revision !== current ||
          document.querySelector(modal)
        )
          return;
        openSport(service);
      } else window[hook]();
    } else notify("Fiche indisponible. Vérifie que le simulateur peut démarrer sur cet appareil.");
  });
  window.addEventListener(
    "keydown",
    (e) => {
      if (root.hidden || document.querySelector(modal)) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape" && e.target.tagName !== "INPUT") location.hash = "accueil";
    },
    true,
  );
  function refresh() {
    render().catch((error) => {
      console.error(error);
      notify("Impossible de charger cet écran. Recharge la page pour réessayer.");
    });
  }
  function checkDay() {
    if (displayedDay && !document.hidden && displayedDay !== localDay()) refresh();
  }
  window.addEventListener("hashchange", refresh);
  document.addEventListener("visibilitychange", checkDay);
  window.addEventListener("pageshow", checkDay);
  setInterval(checkDay, 60000);
  await render();
}

import { courseMap, distances } from "./course-map.js";
import { sportButtons } from "./sport-import.js";

import { competition, enabled as racesEnabled, raceLinks } from "./competition.js";

import { accountId } from "./access.js";
const tabs = [
  ["accueil", "home", "Accueil"],
  ["courses", "flag-3", "Courses"],
  ["explorer", "compass", "Explorer"],
  ["athlete", "run", "Athlète"],
  ["amis", "users", "Amis"],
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
  // Camera links, debug and sign-in callbacks belong to the original viewer.
  const legacy = page
    ? !tabs.some(([k]) => page === k) && page !== "preparer" && page !== "competition"
    : Boolean(search);
  if (mobile && page === "course") return { page: "preparer", id };
  if (!mobile && (legacy || page === "explorer")) return { page: "viewer", id };
  return { page: legacy ? "accueil" : page || "accueil", id };
}

export function parseGoal(value, routes) {
  let raw;
  try {
    raw = JSON.parse(value);
  } catch {
    return {};
  }
  if (!routes.some((r) => r.id === raw?.id)) return {};
  const date =
    typeof raw.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(raw.date) &&
    Number.isFinite(Date.parse(raw.date)) &&
    new Date(raw.date).toISOString().startsWith(raw.date)
      ? raw.date
      : "";
  return { id: raw.id, date, bag: raw.bag === true, pace: raw.pace === true };
}

export function shareURL(location, route) {
  return location.origin + location.pathname + "#preparer/" + route.id;
}

export function countdown(date, now = new Date()) {
  if (!date) return "";
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = (Date.parse(date) - today) / 86400000;
  return days > 0 ? "J-" + days : days === 0 ? "Aujourd’hui" : "Date passée";
}

function navigation(page) {
  return `<header class="hm-nav">
    <a class="hm-brand" href="#accueil"><img src="assets/favicon.svg" alt="">Pyrénées 3D</a>
    <nav aria-label="Navigation principale">${tabs
      .map(
        ([id, symbol, label]) =>
          `<a href="#${id}" ${(["preparer", "competition"].includes(page) ? "courses" : page) === id ? 'aria-current="page"' : ""}>${icon(symbol)}${label}</a>`,
      )
      .join("")}</nav>
    <a class="hm-user" href="#athlete" aria-label="Ma fiche athlète" title="Ma fiche athlète">${icon("user")}</a>
  </header>`;
}

function hero(r, goal, mobile) {
  const date = goal.date && new Date(goal.date + "T12:00:00");
  return `<main class="hm-hero">
    <div class="hm-info">
      <div class="hm-today">${dateLabel(new Date())}</div>
      <div class="hm-kicker">${goal.id ? "Mon objectif" : "Parcours à découvrir"} ${date ? `<b>${countdown(goal.date)}</b>` : ""}</div>
      <h1>${r.name}</h1>
      <div class="hm-meta">${date ? dateLabel(date) : r.from} · Boucle</div>
      ${stats(r)}
      <div class="hm-estimate">
        <div><span>Marche estimée</span><strong>${duration(r.seconds)}</strong></div>
        <canvas aria-label="Profil altimétrique de ${r.name}" class="hm-mini"></canvas>
      </div>
      ${goal.id ? `<a class="hm-progress" href="#preparer/${r.id}">${icon("backpack")}${goal.bag ? "Sac prêt" : "Sac à préparer"} · ${goal.pace ? "Allure définie" : "Allure à définir"}</a>` : ""}
      ${r.id === "aneto" && racesEnabled() ? raceLinks(true) : shareButton("Partager avec mes amis")}
      ${primary("preparer/" + r.id, "Préparer ma course")}
    </div>
    <div class="hm-foot">
      <canvas aria-label="Profil altimétrique de ${r.name}" class="hm-elevation"></canvas>
      <a href="#explorer">${icon("compass")}${mobile ? "Explorer la carte" : "Explorer en 3D"}</a>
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

function courses(routes, goal, mobile) {
  return `<div class="hm-kicker">Maladeta et Luchonnais</div><h1>Mes courses</h1>
    ${raceLinks()}<p>Choisis une boucle pour préparer ta prochaine sortie.</p>
    <div class="hm-list">${routes
      .map(
        (r) =>
          `<a href="#preparer/${r.id}"><span><strong>${r.name}</strong><small>${distance(r.m)} · ${climb(r.up)}</small></span>
       ${r.id === goal.id ? "<em>Objectif</em>" : ""}${icon("chevron-right")}</a>`,
      )
      .join("")}</div>
    ${mobile ? "" : primary("course", "Créer une course sur mesure")}`;
}

function athlete(r, mobile, goal) {
  const profile = read(window.pyren3dProfilInfo).profile;
  const last = read(window.pyren3dSortieInfo).bilan;
  return `<div class="hm-kicker">Pyrénées 3D</div><h1>Mon athlète</h1>
    <a class="hm-objective" href="#preparer/${r.id}">${icon("flag-3")}${r.name}${icon("chevron-right")}</a>
    ${last ? `<h2>Dernière sortie${last.interrupted ? " interrompue" : ""}</h2><p>${distance(last.distanceM)} · ${climb(last.ascentM)} · ${duration(last.totalS)}</p>` : ""}
    <h2 class="hm-sports-title">Mes activités</h2>
    <p>Relie tes sorties à ton double numérique. Tu choisis les valeurs à reprendre.</p>
    ${sportButtons()}
    <div class="hm-list">
      <button data-action="profile">${icon("run")}${profile ? "Modifier ma fiche" : "Créer ma fiche athlète"}${icon("chevron-right")}</button>
      ${mobile ? "" : `<button data-action="bag">${icon("backpack")}Mon sac et mon équipement${icon("chevron-right")}</button>`}
      <button data-action="logout">${icon("login")}Me déconnecter${icon("chevron-right")}</button>
    </div>
    ${
      mobile
        ? `${stats(r)}
      ${goal.id ? `<p>${goal.bag ? "Sac prêt" : "Sac à préparer"} · ${goal.pace ? "Allure définie" : "Allure à définir"}</p>` : ""}${shareButton("Copier le lien du parcours")}`
        : ""
    }`;
}

function friends(r, mobile) {
  return `<div class="hm-kicker">Courir ensemble</div><h1>Mes amis</h1>
    ${raceLinks()}<p>Partage la boucle avec tes amis. Chacun prépare son sac et sa stratégie de son côté.</p>
    <a class="hm-objective" href="#preparer/${r.id}">${icon("route")}${r.name}${icon("chevron-right")}</a>
    ${shareButton("Copier le lien du parcours")}
    ${mobile ? "" : primary("joueurs", "Voir les joueurs en ligne")}`;
}

function preparation(r, goal, mobile, explore) {
  const selected = r.id === goal.id;
  const check = (field, symbol, name) =>
    `<label class="hm-check">${icon(symbol)}${name}<input type="checkbox" name="${field}" ${selected && goal[field] ? "checked" : ""}></label>`;
  return `<main class="hm-brief">
    <section>
      <a class="hm-back" href="#courses">${icon("arrow-left")}Toutes les courses</a>
      <div class="hm-kicker">${explore ? "Explorer" : selected ? "Mon objectif" : "Préparation"}</div>
      <h1>${r.name}</h1><p>${r.from} · Boucle</p>${stats(r)}
      <small>Estimation sur le relief détaillé. Le dénivelé peut varier dans le simulateur.</small>
      ${
        explore
          ? primary("preparer/" + r.id, "Préparer ma course")
          : `<h2>Ma préparation</h2>
      ${
        selected
          ? `<label class="hm-date">Date de départ<input name="date" aria-label="Date de départ" type="date" value="${goal.date || ""}"></label>
      ${check("bag", "backpack", "Sac prêt")}${check("pace", "gauge", "Plan d’allure défini")}
      <small>Liste personnelle enregistrée sur cet appareil.</small>
      <button class="hm-clear" data-action="clear">Retirer mon objectif</button>`
          : `<button class="hm-pick" data-action="choose">${icon("flag-3")}${goal.id ? "Remplacer mon objectif" : "Choisir comme objectif"}</button>`
      }
      ${r.id === "aneto" && racesEnabled() ? raceLinks(true) : shareButton("Partager le parcours")}
      ${mobile ? "<small>Simulation 3D disponible sur ordinateur.</small>" : primary("course/" + r.id, "Configurer la simulation")}`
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
  const key = "pyrenees3d.objectif.v1." + accountId();
  let goal = {};
  try {
    goal = parseGoal(localStorage.getItem(key), routes);
  } catch {
    /* private browsing */
  }
  let destroy,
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
  let storageAvailable = true;
  function save(next) {
    goal = next;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      storageAvailable = false;
    }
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
    route = featured || routes.find((r) => r.id === goal.id) || routes[0];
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
    const brief = page === "preparer" || page === "explorer";
    root.className = brief ? "hm-plan" : page === "accueil" ? "hm-landing" : "hm-secondary";
    const contents = brief
      ? preparation(route, goal, mobile, page === "explorer")
      : page === "accueil"
        ? hero(route, goal, mobile)
        : `<main class="hm-panel">${
            page === "courses"
              ? courses(routes, goal, mobile)
              : page === "amis"
                ? friends(route, mobile)
                : athlete(route, mobile, goal)
          }</main>`;
    root.innerHTML =
      navigation(page) +
      contents +
      '<div role="status"></div><input class="hm-copy" aria-label="Lien du parcours" hidden readonly>';
    if (!storageAvailable) notify("Stockage indisponible. Modifications conservées pour cette visite.");
    root.scrollTop = 0;
    const heading = root.querySelector("h1");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (brief) {
      map = courseMap(root, null, { preview: true, atlas: true });
      const peak = route.points.reduce((a, b) => (a[2] > b[2] ? a : b));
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
        const html = athlete(route, mobile, goal);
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

  root.addEventListener("change", (e) => {
    const { name, checked, value } = e.target;
    if (["date", "pace", "bag"].includes(name)) {
      save({ ...goal, [name]: name === "date" ? value : checked });
      if (!storageAvailable) notify("Stockage indisponible. Modifications conservées pour cette visite.");
    }
  });
  root.addEventListener("click", async (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.map) return map.control(button.dataset.map);
    const action = button.dataset.action;
    if (action === "choose" || action === "clear") {
      save(action === "choose" ? { id: route.id } : {});
      return render();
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
  window.addEventListener("hashchange", () => {
    render().catch((error) => {
      console.error(error);
      notify("Impossible de charger cet écran. Recharge la page pour réessayer.");
    });
  });
  await render();
}

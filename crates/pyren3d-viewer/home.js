import { accountId } from "./access.js";
import { currentClient } from "./auth.js";
import { refreshBib } from "./bib-account.js";
import { catalogue, showCatalogue, routeSelection, types, escape, icon, distance, climb } from "./itineraries.js";
import { courseMap, distances } from "./course-map.js";
import { dailyRotation, localDay, peakOf, season, timeZone } from "./daily-route.js";
import { mountAthlete } from "./athlete.js";

const tabs = [
  ["accueil", "home", "Accueil"],
  ["courses", "route", "Itinéraire"],
  ["competitions", "flag-3", "Compétitions"],
  ["athlete", "run", "Athlète"],
];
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

export function canonicalHash(hash) {
  if (hash === "#preparer" || hash === "#preparer/") return "#courses";
  return hash.replace(/^#preparer\//, "#course/");
}

export function destination(hash, mobile, search = "") {
  const [page, id, trace] = canonicalHash(hash).slice(1).split("/");
  if (page === "competition" && id === "nouveau") return { page, trace };
  if (page === "amis") return { page: "competitions", id };
  if (mobile && (page === "explorer" || page === "vallee")) return { page, id };
  // Camera links, debug and sign-in callbacks belong to the original viewer.
  const legacy = page
    ? !tabs.some(([k]) => page === k) && page !== "competition"
    : Boolean(search);
  if (mobile && page === "course") return { page: id ? "weather" : "courses", id };
  if (!mobile && legacy) return { page: "viewer", id };
  return { page: legacy ? "accueil" : page || "accueil", id };
}

export function shareURL(location, route, scenario) {
  return location.origin + location.pathname + "#course/" + route.id + (scenario ? "/" + scenario : "");
}

export function navigation(page) {
  const active = { weather: "courses", explorer: "courses", competition: "competitions" }[page] || page;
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

export function courseForHash(routes, hash, todayId) {
  const [page, linkId] = canonicalHash(hash).split("/");
  const id = hash === "#course" ? todayId : linkId;
  if (page !== "#course" || !id || ["custom", "from"].includes(id)) return null;
  const selection = routeSelection(id, routes);
  if (!selection) return { invalid: true };
  const loop = routes.find((r) => r.id === id);
  return loop ? { ...selection, id, name: loop.name, daily: id === todayId } : selection;
}

export function hero({ route: r, day, weather, pending }) {
  return `<main class="hm-hero">
    <div class="hm-info">
      <div class="hm-today">${dateLabel(new Date(day))}</div>
      <div class="hm-daily">
        <div class="hm-kicker">Parcours du jour · ${season(day)}${icon("chevron-right")}</div>
        <h1><a href="#course/${r.id}" aria-label="Parcours du jour · ${r.name} · Choisir la météo">${r.name}</a></h1>
        <div class="hm-meta">${r.from} · Boucle</div>
        ${stats(r)}
        ${pending ? '<div class="hm-forecast">Météo en cours de chargement…</div>' : forecastLine(r, weather)}
        <div class="hm-estimate">
          <div><span>Marche estimée</span><strong>${duration(r.seconds)}</strong></div>
          <canvas aria-label="Profil altimétrique de ${r.name}" class="hm-mini"></canvas>
        </div>
      </div>
      <div class="hm-actions">
        <a class="hm-primary" href="#vallee">${icon("compass")}Rejoindre La vallée</a>
        <a class="hm-prepare" href="#course">${icon("route")}Préparer une sortie</a>
      </div>
    </div>
    <div class="hm-foot">
      <a class="hm-profile-link" href="#course/${r.id}" tabindex="-1" aria-label="Choisir la météo de ${r.name}">
        <canvas aria-label="Profil altimétrique de ${r.name}" class="hm-elevation"></canvas>
      </a>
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
    const compact = w < 260 || canvas.classList.contains("hm-spark");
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

const dailyBadge = `<span class="hm-today-tag">${icon("flag-3")}Parcours du jour</span>`;

export function courses(routes, mobile, today, hasReport, race = false) {
  const ordered = routes.filter(r => r.id === today).concat(routes.filter(r => r.id !== today));
  return `<main class="hm-gallery">
    <div class="hm-gallery-title">${race
      ? `<h1>Choisir le tracé</h1><a href="#competitions">${icon("arrow-left")} Compétitions</a>`
      : `<h1>Mes itinéraires</h1>
      ${!mobile && hasReport ? '<button data-action="bilan">Dernier bilan</button>' : ""}
      ${mobile ? "" : `<a href="#course/custom">${icon("plus")}Créer un itinéraire</a>`}`}
    </div>
    <div class="hm-cards">${ordered.map((r) =>
      `<a href="#${race ? "competition/nouveau" : "course"}/${r.id}" class="hm-card">
        <img src="assets/route-${r.id}.webp" alt="" width="640" height="960">
        ${r.id === today ? dailyBadge : ""}
        <strong>${r.name}</strong>
        <span>${distance(r.m)} · ${climb(r.up)}</span>
        <canvas class="hm-spark" data-route="${r.id}" aria-label="Profil altimétrique de ${r.name}"></canvas>
      </a>`).join("")}</div>
    <section class="hm-catalogue" aria-label="Catalogue des itinéraires">Chargement des parcours…</section>
  </main>`;
}

// Phones can choose conditions and hand off a course without starting WebGL.
function phoneWeather(r, explore) {
  const options = [...document.querySelectorAll("#meteo-choices [data-meteo]")].map((b) =>
    `<option value="${b.dataset.meteo}">${escape(b.textContent)}</option>`).join("");
  return `<main class="hm-brief">
    <section>
      <a class="hm-back" href="#courses">${icon("arrow-left")}Tous les itinéraires</a>
      <div class="hm-kicker">${explore ? "Explorer" : "Conditions météo"}</div>
      <h1>${escape(r.name ?? r.dest)}</h1><p>${escape(r.from)} · ${types[r.kind ?? "boucle"]}</p>${stats(r)}
      ${explore ? primary("course/" + r.id, "Préparer ma course") : `
        <label>Météo au départ<select class="hm-weather">${options}</select></label>
        <small>Ouvre ce lien sur ordinateur pour continuer ta préparation et lancer la simulation 3D.</small>
        ${shareButton("Copier le lien de la course")}`}
    </section>
    ${r.points ? reliefMap() : ""}
  </main>`;
}

function reliefMap(valley = false) {
  return `<div class="hm-relief">
      <canvas class="race-map" aria-label="${valley ? "Carte de la vallée" : "Carte du parcours"}"></canvas>
      <div class="hm-zoom">${[
        ["in", "plus", "Zoom avant"],
        ["out", "minus", "Zoom arrière"],
        ["fit", "focus-2", "Recentrer"],
      ]
        .map(([key, i, label]) => `<button data-map="${key}" aria-label="${label}">${icon(i)}</button>`)
        .join("")}</div>
      <div class="race-scale"></div>
      <canvas class="race-chart" ${valley ? "hidden" : ""} aria-label="Altitude selon la distance"></canvas>
      <small>© IGN / CNIG · Copernicus · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a></small>
    </div>`;
}

export async function mountHome(mobile, loadViewer, loadProfile) {
  const root = document.getElementById("home");
  const back = document.getElementById("home-return");
  const viewport = document.getElementById("viewport");
  const modal = "#profil-dialog:not([hidden]):not([data-inline]), #auth-dialog:not([hidden]), #sac-dialog:not([hidden])";
  document.body.classList.add("home-mode");
  const { grid, routes } = await fetch("assets/home-routes.json").then((response) => response.json());
  const daily = dailyRotation(routes, grid);
  const gallery = () => ({ filters: { start: "", kind: "", query: "", page: 0 }, scroll: 0 });
  const solo = gallery(), races = gallery();
  let todayId, draft = {};
  // Resolve the link when the planner opens, independent of hashchange listener order.
  root.courseForHash = (hash) => courseForHash(routes, hash, todayId);
  let destroy,
    raceDraft,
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
    const hash = canonicalHash(location.hash);
    if (hash !== location.hash) history.replaceState(null, "", hash);
    const { page, id, trace } = destination(location.hash, mobile, location.search);
    const choosing = page === "competition" && !id && !trace;
    const browsing = choosing || page === "courses";
    const list = choosing ? races : solo;
    if (page !== "competition" || id) draft = {};
    if (page !== "athlete" && page !== "competition") raceDraft = undefined;
    const viewer = page === "viewer";
    const run = read(window.pyren3dSortieInfo);
    // Browser Back should never hide a running simulation or an end-of-run prompt.
    if (!viewer && (["en-cours", "pause"].includes(run.phase) || run.bilanOpen || run.guardOpen)) {
      location.replace("#explorer");
      return;
    }
    const featured = routes.find((r) => r.id === id);
    displayedDay = null;
    document.body.classList.toggle("home-mode", !viewer);
    viewport.toggleAttribute("data-home", !viewer);
    root.hidden = viewer;
    back.hidden = !viewer;
    if (viewer) {
      root.replaceChildren();
      if ((await loadViewer()) === false) return;
      if (hash === "#vallee" && current === revision) {
        window.pyren3dWelcome?.(false);
        // WASM starts loading the terrain asynchronously. Leave normal viewer
        // navigation (especially a race launch via #explorer) untouched.
        const join = () => {
          if (current !== revision || location.hash !== hash) return;
          const result = JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "join-valley" })));
          if (result.error) location.replace("#explorer");
        };
        if (window.pyren3dCourse) join();
        else {
          window.addEventListener("pyren3d-world-ready", join, { once: true });
          destroy = () => window.removeEventListener("pyren3d-world-ready", join);
        }
      }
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
    if (page === "vallee") {
      // The touch client has no 3D controls. Show the free atlas without a route.
      root.className = "hm-valley";
      root.innerHTML = navigation("accueil") + `<main>
        <h1>La vallée</h1><p>Explore les sentiers sur la carte. Le mode Découverte en 3D est disponible sur ordinateur.</p>
        ${reliefMap(true)}</main>`;
      root.scrollTop = 0;
      map = courseMap(root, null, { atlas: true });
      map.set([], [], null, grid);
      destroy = () => map.destroy();
      return;
    }
    if (page === "competitions") {
      root.className = "hm-collection";
      root.innerHTML = navigation(page) + '<main class="hm-gallery hm-competitions"></main>';
      root.scrollTop = 0;
      const { mountCompetitions } = await import("./competition.js");
      if (revision !== current) return;
      destroy = mountCompetitions(root.querySelector("main"), routes, elevation);
      return;
    }
    if (page === "competition" && !choosing) {
      root.className = "hm-race";
      root.innerHTML = navigation(page) + '<main class="aneto"></main><div role="status"></div>';
      root.scrollTop = 0;
      const [{ competition }] = await Promise.all([
        import("./competition.js"),
        id && refreshBib(currentClient().auth, accountId()),
      ]);
      if (revision !== current) return;
      destroy = competition(root.querySelector(".aneto"), {
        id,
        trace,
        draft,
        routes,
        grid,
        mobile,
        loadViewer,
        notify,
        raceDraft,
        saveDraft: (draft) => { raceDraft = draft; },
      });
      raceDraft = undefined;
      return;
    }
    // Never delay an explicit route, competition or simulation on weather.
    const brief = page === "weather" || page === "explorer";
    let phoneRoute;
    if (page === "weather" && !featured) {
      try {
        phoneRoute = (await catalogue()).find((r) => r.id === id);
      } catch {
        // The catalogue can be retried from the gallery even on a direct link.
      }
      if (current !== revision) return;
      if (!phoneRoute) return location.replace("#courses");
    }
    let selection;
    if (page === "accueil" || (page === "explorer" && !featured)) {
      const day = localDay();
      selection = daily.preview(day);
      if (selection.pending) {
        daily(day).then((pick) => {
          if (current !== revision || location.hash !== hash) return;
          if (day !== localDay()) return refresh();
          const line = root.querySelector(".hm-forecast");
          if (pick.route.id !== selection.route.id) {
            // Do not change the destination under a pointer or keyboard focus.
            if (!root.querySelector(".hm-hero a:is(:hover, :focus)")) return refresh();
            if (line) line.textContent = "Sélection de saison";
          } else if (line) {
            line.outerHTML = forecastLine(pick.route, pick.weather);
          }
        });
      }
      displayedDay = day;
      todayId = selection.route.id;
    }
    route = selection?.route ?? phoneRoute ?? featured ?? routes[0];
    if (page === "athlete") {
      root.className = "hm-athlete";
      root.innerHTML = navigation(page) + `
        <div role="status"></div>
        <main class="runner"><p>Chargement de la fiche…</p></main>
        <button class="runner-logout" data-action="logout">Me déconnecter</button>`;
      root.scrollTop = 0;
      // requireAccount just populated the bib from the verified user.
      // Later visits must pick up changes made on another device.
      if (current !== 1) {
        await refreshBib(currentClient().auth, accountId());
        if (revision !== current) return;
      }
      destroy = mountAthlete(root, { loadProfile, notify, raceId: raceDraft?.id });
      return;
    }
    let contents;
    if (brief) {
      root.className = "hm-plan";
      contents = phoneWeather(route, page === "explorer");
    } else if (page === "accueil") {
      root.className = "hm-landing";
      contents = hero(selection);
    } else {
      root.className = "hm-collection";
      contents = courses(routes, mobile, todayId, !!run.bilan, choosing);
    }
    root.innerHTML = navigation(page) + contents +
      '<div role="status"></div><input class="hm-copy" aria-label="Lien du parcours" hidden readonly>';
    root.scrollTop = 0;
    const heading = root.querySelector("h1");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    const conditions = root.querySelector(".hm-weather");
    const scenario = hash.split("/")[2];
    if (conditions) {
      if ([...conditions.options].some((o) => o.value === scenario)) conditions.value = scenario;
      conditions.onchange = () => history.replaceState(null, "", "#course/" + id + "/" + conditions.value);
    }
    if (brief && route.points) {
      map = courseMap(root, null, { preview: true, atlas: true });
      const peak = peakOf(route);
      map.set(route.points, [{ x: peak[0], y: peak[1], name: peak[2] + " m", alt: peak[2] }], null, grid);
      destroy = () => map.destroy();
    } else if (page === "accueil" || browsing) {
      const charts = [...root.querySelectorAll("canvas")].map((c) => {
        const loop = routes.find((r) => r.id === c.dataset.route) ?? route;
        return elevation(c, loop.points);
      });
      destroy = () => {
        if (browsing) list.scroll = root.scrollTop;
        charts.forEach((dispose) => dispose());
      };
      if (browsing) {
        const panel = root.querySelector(".hm-catalogue");
        const day = localDay();
        // Keep the catalogue interactive even if the daily forecast is slow.
        daily(day).then(({ route: today }) => {
          if (current !== revision) return;
          if (day !== localDay()) return refresh();
          displayedDay = day;
          if (todayId === today.id) return;
          todayId = today.id;
          root.querySelector(".hm-today-tag")?.remove();
          const card = root.querySelector(`[data-route="${today.id}"]`).closest("a");
          card.parentElement.prepend(card);
          card.insertAdjacentHTML("afterbegin", dailyBadge);
        });
        try {
          const entries = await catalogue();
          if (current !== revision) return;
          showCatalogue(panel, entries, list.filters, choosing ? "#competition/nouveau/" : "#course/");
          root.scrollTop = list.scroll;
        } catch (error) {
          console.error(error);
          panel.innerHTML = 'Catalogue indisponible. <button data-action="retry">Réessayer</button>';
        }
      }
    }
  }

  root.addEventListener("click", async (e) => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.map) return map.control(button.dataset.map);
    const action = button.dataset.action;
    if (action === "retry") return refresh();
    if (action === "bilan") {
      const result = JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "hud-report" })));
      if (result.error) return notify(result.error);
      location.hash = "explorer";
      return;
    }
    if (action === "share") {
      const url = shareURL(location, route, root.querySelector(".hm-weather")?.value);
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
      logout: "pyren3dConfirmLogout",
    }[service ? "profile" : action];
    if (!hook) return;
    const current = revision;
    if (!window[hook]) {
      notify("Chargement de la fiche…");
      try {
        await loadProfile();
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
      } else {
        window[hook]();
        if (action === "profile") document.getElementById("pf-tab-physio")?.click();
      }
    } else notify("Fiche indisponible. Vérifie que le simulateur peut démarrer sur cet appareil.");
  });
  window.addEventListener(
    "keydown",
    (e) => {
      if (root.hidden || document.querySelector(modal)) return;
      // The race planner handles its own keyboard controls and dialog dismissal.
      if (e.target.closest?.("[data-timeline], dialog[open]")) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape" && !e.target.matches("input,select")) location.hash = "accueil";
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

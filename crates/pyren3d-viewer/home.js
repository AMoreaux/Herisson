import { assetUrl } from "./public-assets.js";
import { parenthese, stories, storyMenu } from "./parentheses.js";
import { appAction } from "./pwa.js";
import { accountId } from "./access.js";
import { savedSolo, showSoloResume } from "./solo-recovery.js";
import { accountHasAdventure, startAdventure } from "./adventure-sync.js";
import { currentClient } from "./auth.js";
import { mountMassif } from "./massif.js";
import { refreshBib } from "./bib-account.js";
import { catalogue, showCatalogue, routeSelection, escape, icon, distance, climb } from "./itineraries.js";
import { distances } from "./course-map.js";
import { dailyRotation, localDay, peakOf, season } from "./daily-route.js";
import { mountAthlete } from "./athlete.js";

const tabs = [
  ["accueil", "home", "Accueil"],
  ["athlete", "run", "Athlète"],
];
// A practice session owns its dialog and never needs to join a saved expedition.
const sports = new Map([
  ["escalade", async () => (await import("./climbing/game.js")).mountClimb],
  ["alpinisme", async () => (await import("./sports/alpine.js")).mountAlpine],
  ["parapente", async () => (await import("./adventure-paraglider.js")).mountMassifFlight],
]);
export const loadSport = name => sports.get(name)();
const primary = (href, label) => `<a class="hm-primary" href="#${href}">${label}${icon("arrow-right")}</a>`;
const createAvatar = async (signal) => (await import("./adventure-avatar.js")).createAvatar(undefined, signal);

export function worldTitle(hash) {
  if (hash === "#vallee/recits") return "Parenthèses";
  if (hash === "#aventure") return "Aventure";
  if (hash === "#parapente") return "Parapente";
  if (hash === "#bilan") return "Bilan de la sortie";
  if (/^#course(\/|$)/.test(hash)) return "Trail";
  return stories.find(s => hash === "#vallee/" + s.id)?.title ?? "La Maladeta";
}

// A resolved WASM import is not a painted frame. The renderer signals its
// first successful presentation, then route handlers install the HUD.
function coverWorld(hash) {
  const panel = document.getElementById("world-loading");
  const fatal = document.getElementById("fatal");
  if (window.__pyren3dReady || !fatal.hidden) return;
  const phase = panel.querySelector("p");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const failed = new MutationObserver(() => { if (!fatal.hidden) close(); });
  let frame;
  function close() {
    listeners.abort();
    failed.disconnect();
    cancelAnimationFrame(frame);
    panel.close();
  }
  function back() {
    close();
    location.replace(document.body.hasAttribute("data-adventure-only") ? "/#accueil" : "#accueil");
  }
  panel.querySelector("h2").textContent = worldTitle(hash);
  phase.textContent = "Chargement du relief…";
  panel.querySelector("button").addEventListener("click", back, options);
  panel.addEventListener("cancel", back, options);

  window.addEventListener("TrunkApplicationStarted", () => {
    phase.textContent = "Préparation des sentiers…";
  }, options);
  if (hash !== "#vallee/recits") window.addEventListener("pyren3d-world-ready", () => {
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(close); });
  }, options);
  failed.observe(fatal, { attributes: true, attributeFilter: ["hidden"] });
  panel.showModal();
  return close;
}

// The offline document only resumes a previously verified account.
// Always go through a fresh, verified boot before exiting this sandbox.
export async function mountLocalAdventure(loadViewer) {
  let session;
  const valid = () => location.hash === "#aventure";
  const leave = () => {
    if (session?.close() === false) history.replaceState(null, "", "#aventure");
    else location.replace("/#accueil");
  };
  window.addEventListener("hashchange", event => {
    event.stopImmediatePropagation();
    if (!valid()) leave();
  }, true);
  document.body.hidden = false;
  document.getElementById("home-return").hidden = false;
  coverWorld(location.hash);
  await loadViewer();
  if (!window.pyren3dCourse)
    await new Promise(resolve => window.addEventListener("pyren3d-world-ready", resolve, { once: true }));
  if (!valid()) return;
  session = await startAdventure(createAvatar, valid);
  if (!session) leave();
}
const stats = (r) =>
  `<div class="hm-stats"><span>${icon("route")}${distance(r.m)}</span><span>${icon("mountain")}${climb(r.up)} estimé au catalogue</span></div>`;
const read = (hook) => JSON.parse(hook?.() || "{}");

export function canonicalHash(hash) {
  if (["#vallee/etoiles", "#vallee/aube", "#vallee/retour", "#vallee/souffle"].includes(hash)) return "#vallee/recits";
  if (hash === "#vallee/vent") return "#vallee/luciole";
  if (/^#vallee(\/|$)/.test(hash) && hash !== "#vallee/recits" &&
      !stories.some(story => hash === "#vallee/" + story.id)) return "#accueil";
  if (hash === "#aventure/") return "#aventure";
  if (hash.startsWith("#parapente/")) return "#parapente";
  if (hash === "#preparer" || hash === "#preparer/") return "#courses";
  return hash.replace(/^#preparer\//, "#course/");
}

// Shared links are valid on entry. Once a session has started, even browser
// history must go through the menu before opening another type of outing.
export function sessionTarget(previous, target, run, liveCompetition) {
  if (["en-cours", "pause"].includes(run.phase) || run.bilanOpen || run.guardOpen)
    return "#explorer";
  const world = /^#(vallee|explorer|joueurs|aventure|parapente)(\/|$)/;
  const next = canonicalHash(target);
  if (next === "#accueil") return next;
  if ((world.test(previous) || liveCompetition) && /^#(course|competition)(\/|$)/.test(next)) return "#accueil";
  const changingAdventure = (previous === "#aventure") !== (next === "#aventure");
  if (world.test(next) && (liveCompetition || (world.test(previous) && changingAdventure))) return "#accueil";
  return target;
}

export function destination(hash, mobile, search = "") {
  const [page, id, trace] = canonicalHash(hash).slice(1).split("/");
  if (page === "competition" && id === "nouveau") return { page, trace };
  if (page === "parapente") return { page: "viewer", id };
  if (sports.has(page)) return { page };
  if (page === "amis") return { page: "competitions", id };
  if (mobile && ["course", "explorer", "vallee", "aventure", "bilan"].includes(page)) return { page: "viewer", id };
  // Camera links, debug and sign-in callbacks belong to the original viewer.
  const legacy = page
    ? !tabs.some(([k]) => page === k) && !["courses", "competitions", "competition"].includes(page)
    : Boolean(search);
  if (!mobile && legacy) return { page: "viewer", id };
  return { page: legacy ? "accueil" : page || "accueil", id };
}

export function shareURL(location, route, scenario) {
  return location.origin + location.pathname + "#course/" + route.id + (scenario ? "/" + scenario : "");
}

export function navigation(page) {
  return `<header class="hm-nav">
    <a class="hm-brand" href="#accueil"><img src="/assets/app/mark.png" alt="">Hérisson</a>
    <nav aria-label="Navigation principale">${tabs
      .map(
        ([id, symbol, label]) =>
          `<a href="#${id}" ${page === id ? 'aria-current="page"' : ""}>${icon(symbol)}${label}</a>`,
      )
      .join("")}</nav>
    <button class="hm-logout" type="button" data-action="logout" aria-label="Me déconnecter" title="Me déconnecter">${icon("logout")}</button>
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

// The home screen is available before WASM. Match store::account_key and
// leave restoration and validation of the saved game to the simulation.
export function hasAdventure(account, readSave = key => localStorage.getItem(key)) {
  try {
    return Boolean(account && readSave("pyren3d.aventure.v1." + account) !== null);
  } catch {
    return false;
  }
}

// Shared with the exploration map only during the selected adventure.
export let adventureRoute;

export function hero({ route: r, day, weather, pending }, resume = false) {
  return `<main class="hm-hero">
    <section class="hm-daily">
      <div class="hm-kicker">Parcours du jour · ${season(day)}</div>
      <h1 id="hm-daily-name">${escape(r.name)}</h1>
      ${stats(r)}
      ${pending ? '<div class="hm-forecast">Météo en cours de chargement…</div>' : forecastLine(r, weather)}
      <canvas aria-label="Profil altimétrique de ${escape(r.name)} · Point haut à ${peakOf(r)[2].toLocaleString("fr-FR")} m" class="hm-elevation"></canvas>
      <div class="hm-daily-links">
        <a href="#aventure" data-daily="${r.id}" aria-describedby="hm-daily-name">Voir dans Aventure</a>
        <a href="#course/${r.id}" aria-describedby="hm-daily-name" class="hm-primary">Simuler ce parcours</a>
      </div>
    </section>
    <section class="hm-actions hm-modes" aria-labelledby="hm-modes-title">
      <header class="hm-modes-head">
        <h2 class="hm-kicker" id="hm-modes-title">Modes de jeu</h2>
        <label>Rendu
          <select aria-describedby="hm-render-info">
            <option value="auto">Auto</option>
            <option value="3d">3D</option>
            <option value="2d">2D</option>
          </select>
        </label>
        <div class="hm-render-state">
          <span id="hm-render-info" role="status"></span>
          <button type="button" hidden>Appliquer et recharger</button>
        </div>
      </header>
      <a class="hm-adventure" href="#aventure">${icon("mountain")}<span>Aventure<small>${resume ? "Reprendre" : "Commencer"}</small></span></a>
      <a class="hm-valley" href="#competitions">${icon("flag-3")}<span>Compétition<small>Voir le calendrier</small></span></a>
      <a class="hm-valley hm-story" href="#vallee/recits"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path fill="currentColor" stroke="none" d="M10 7v10l7-5z"/></svg><span>Parenthèses<small>${stories.length} récits · 3 à 10 min · 3D requise</small></span></a>
    </section>
    <section class="hm-actions" aria-labelledby="hm-disciplines-title">
      <h2 class="hm-kicker" id="hm-disciplines-title">Disciplines</h2>
      <a class="hm-prepare" href="#course">${icon("route")}<span>Trail<small>Préparer ma sortie</small></span></a>
      <a class="hm-climb" href="#escalade"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="5" r="2"/><path d="m3 20 4-6 4 2-1 6m-3-8 3-5 5 1 4-7M10 9 5 8 4 4m16 2-2 8 3 7"/></svg><span>Escalade<small>Parois LiDAR jusqu’à 868 m</small></span></a>
      <a class="hm-alpine" href="#alpinisme"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 20 9-17 5 10 2-4 5 11H2Zm5-9 3 2 2-3 3 2M11 3V1h5l-2 2 2 2h-4"/></svg><span>Alpinisme<small>En cordée</small></span></a>
      <a class="hm-wing" href="#parapente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1 11C1 0 23 0 23 11Q12 4 1 11Zm2-1 7 7M7 8l3 9m11-7-7 7m3-9-3 9m-4 0 2 4 3-2"/><circle cx="12" cy="15" r="1.3"/></svg><span>Parapente<small>Vol libre sur le massif</small></span></a>
    </section>
  </main>`;
}

function mountRenderChoice(main, graphics, signal) {
  const select = main.querySelector(".hm-modes-head select");
  const info = main.querySelector("#hm-render-info");
  const restart = main.querySelector(".hm-render-state button");
  const story = main.querySelector(".hm-story small");
  const description = story.textContent;
  let saved = true;
  function update() {
    const active = graphics.active;
    const map = graphics.value === "2d";
    const pending = graphics.canSwitch;
    select.value = graphics.value;
    story.textContent = graphics.canUse3D ? description : "3D requise · Voir les alternatives";
    restart.hidden = !saved || !pending;
    restart.textContent = map ? "Recharger en 2D" : "Réessayer la 3D";
    let message = "";
    if (pending) message = active === "3d" ? "La 3D reste active jusqu’au rechargement." : "La carte 2D est active.";
    else if (map) message = "Carte 2D pour l’Aventure et les courses.";
    else if (!graphics.canUse3D) message = "WebGPU indisponible. L’Aventure et les courses se jouent en 2D.";
    else if (graphics.value === "3d") message = "Si la 3D échoue, la carte 2D prend le relais.";
    if (!saved) message = active ? "Stockage bloqué. Le rendu actuel reste actif."
      : "Stockage bloqué. Ce choix ne sera pas mémorisé.";
    info.textContent = message;
    info.parentElement.hidden = !message;
  }
  function refresh() {
    update();
    graphics.checkAdapter().then(update);
  }
  select.onchange = () => {
    saved = graphics.choose(select.value);
    refresh();
  };
  restart.onclick = () => location.reload();
  window.addEventListener("pyren3d-render-mode", update, { signal });
  refresh();
}

// Keep labels above the whole profile, with priority to the high point near either end.
export function elevationLabels(width, peakX, peakWidth, startWidth, endWidth) {
  const left = Math.max(0, Math.min(peakX - peakWidth / 2, width - peakWidth));
  return {
    left,
    start: left >= startWidth + 8,
    end: left + peakWidth + 8 <= width - endWidth,
  };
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
    const peak = heights.indexOf(max);
    for (const i of [0, peak, heights.length - 1]) {
      ctx.beginPath();
      ctx.arc(x(i), y(heights[i]), 4, 0, 2 * Math.PI);
      ctx.fill();
    }
    const start = heights[0] + " m", summit = max + " m", end = heights.at(-1) + " m";
    const measure = label => ctx.measureText(label).width;
    const labels = elevationLabels(w, x(peak), measure(summit), measure(start), measure(end));
    if (labels.end) ctx.fillText(end, w, 13);
    ctx.textAlign = "left";
    ctx.fillText(summit, labels.left, 13);
    if (labels.start) ctx.fillText(start, 0, 13);
  });
  observer.observe(canvas);
  return () => observer.disconnect();
}

const dailyBadge = `<span class="hm-today-tag">${icon("flag-3")}Parcours du jour</span>`;

// The gallery can open before the 3D viewer has read this account's save.
export function hasSavedReport(owner, readItem = key => localStorage.getItem(key)) {
  try {
    return !!owner && !!readItem("pyren3d.sortie.bilan.v1." + owner);
  } catch {
    return false;
  }
}

export function courses(routes, mobile, today, hasReport, race = false) {
  const ordered = routes.filter(r => r.id === today).concat(routes.filter(r => r.id !== today));
  return `<main class="hm-gallery">
    <div class="hm-gallery-title">${race
      ? `<h1>Choisir le tracé</h1><a href="#competitions">${icon("arrow-left")} Compétitions</a>`
      : `<h1>Mes itinéraires</h1>
      ${hasReport ? '<button data-action="bilan">Dernier bilan</button>' : ""}
      ${mobile ? "" : `<a href="#course/custom">${icon("plus")}Créer un itinéraire</a>`}`}
    </div>
    <div class="hm-cards">${ordered.map((r) =>
      `<a href="#${race ? "competition/nouveau" : "course"}/${r.id}" class="hm-card">
        <img src="${assetUrl("assets/route-" + r.id + ".webp")}" alt="" width="640" height="960">
        ${r.id === today ? dailyBadge : ""}
        <strong>${r.name}</strong>
        <span class="hm-card-stats">${distance(r.m)}<span>${climb(r.up)} estimé</span></span>
        <canvas class="hm-spark" data-route="${r.id}" aria-label="Profil altimétrique de ${r.name}"></canvas>
      </a>`).join("")}</div>
    <section class="hm-catalogue" aria-label="Catalogue des itinéraires"><div class="hm-loading" role="status">Chargement des parcours…</div></section>
  </main>`;
}

export async function mountHome(mobile, loadViewer, loadProfile, graphics) {
  const root = document.getElementById("home");
  const back = document.getElementById("home-return");
  const alternative = document.getElementById("map-alternative");
  const unavailable = hash => graphics && !graphics.canUse3D &&
    (hash.startsWith("#vallee/") || !graphics.active && ["#explorer", "#joueurs"].includes(hash));
  const viewport = document.getElementById("viewport");
  const modal = "#profil-dialog:not([hidden]):not([data-inline]), #auth-dialog:not([hidden]), #sac-dialog:not([hidden])";
  document.body.classList.add("home-mode");
  // A reload mid-run returns to the saved outing. Preserve ordinary world links.
  if (location.hash === "#explorer" && performance.getEntriesByType("navigation")[0]?.type === "reload"
      && await savedSolo().catch(() => null) && location.hash === "#explorer")
    history.replaceState(null, "", "#accueil");
  // Direct links also wait for the home catalogue.
  let dismiss = destination(location.hash, mobile, location.search).page === "viewer" && !unavailable(canonicalHash(location.hash))
    ? coverWorld(canonicalHash(location.hash)) : undefined;
  const { grid, routes } = await fetch(assetUrl("assets/home-routes.json")).then((response) => response.json());
  const daily = dailyRotation(routes, grid);
  const gallery = () => ({ filters: { range: "", start: "", kind: "", query: "", page: 0 }, scroll: 0 });
  const solo = gallery(), races = gallery();
  let todayId, draft = {};
  // Resolve the link when the planner opens, independent of hashchange listener order.
  root.courseForHash = (hash) => courseForHash(routes, hash, todayId);
  let destroy,
    raceDraft,
    displayedDay,
    route,
    pending,
    revision = 0;
  function notify(message) {
    const status = root.querySelector(':scope > [role="status"]');
    if (!status) return;
    status.textContent = message;
    clearTimeout(pending);
    pending = setTimeout(() => {
      status.textContent = "";
    }, 4500);
  }
  async function render() {
    const current = ++revision;
    if (destroy?.() === false) {
      history.replaceState(null, "", "#aventure");
      return;
    }
    destroy = null;
    if (location.hash !== "#aventure") adventureRoute = undefined;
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
    // Back/Forward can cross the menu twice between animation frames.
    if (!viewer || hash === "#aventure" || hash === "#bilan")
      window.pyren3dCourse?.(JSON.stringify({ action: "suspend-exploration" }));
    viewport.toggleAttribute("data-home", !viewer);
    root.hidden = viewer;
    back.hidden = !viewer;
    if (!viewer || current > 1) {
      dismiss?.();
      dismiss = undefined;
    }
    if (viewer) {
      root.replaceChildren();
      if (unavailable(hash)) {
        dismiss?.();
        alternative.hidden = false;
        alternative.querySelector("h2").focus();
        destroy = () => { alternative.hidden = true; };
        return;
      }
      if (!document.getElementById("world-loading").open) dismiss = coverWorld(hash);
      const choosingStory = hash === "#vallee/recits";
      // Decode the camp alongside WASM. A slow decorative asset must never
      // block access to the list on a poor connection.
      const scenery = choosingStory && dismiss && Promise.allSettled(
        ["sky.webp", "camp.svg", "sleeper.svg"].map(file => {
          const image = new Image();
          image.src = assetUrl("/assets/parentheses/" + file);
          return image.decode();
        }),
      );
      if ((await loadViewer()) === false) return;
      const story = stories.find(s => hash === `#vallee/${s.id}`);
      const adventure = hash === "#aventure";
      const wing = hash === "#parapente";
      if ((wing || adventure || story || choosingStory || hash === "#bilan") && current === revision) {
        // WASM starts loading the terrain asynchronously. Leave normal viewer
        // navigation (especially a race launch via #explorer) untouched.
        const open = async () => {
          if (current !== revision || location.hash !== hash) return;
          if (scenery) {
            await Promise.race([scenery, new Promise(resolve => setTimeout(resolve, 1800))]);
            if (current !== revision || location.hash !== hash) return;
            dismiss?.();
          }
          if (wing) {
            const mount = await loadSport("parapente");
            if (current !== revision || location.hash !== hash) return;
            dismiss?.();
            destroy = mount(document.body, { owner: accountId(), onExit: () => { location.hash = "accueil"; } });
            return;
          }
          if (!adventure) {
            const report = hash === "#bilan";
            if (!report && document.documentElement.dataset.renderMode === "2d") return;
            const action = report ? "hud-report" : "join-valley";
            const result = JSON.parse(window.pyren3dCourse(JSON.stringify({ action })));
            if (result.error) location.replace(report ? "#courses" : "#accueil");
            else if (choosingStory) destroy = storyMenu();
            else if (story) destroy = parenthese(story);
            return;
          }
          const valid = () => current === revision && location.hash === hash;
          let message;
          try {
            const session = await startAdventure(createAvatar, valid);
            if (session) {
              destroy = session.close;
              return;
            }
          } catch (error) {
            message = error.message;
          }
          if (valid()) {
            history.replaceState(null, "", "#accueil");
            refresh();
            if (message) notify(message);
          }
        };
        if (window.pyren3dCourse && (!(scenery || wing) || window.__pyren3dReady)) open();
        else {
          window.addEventListener("pyren3d-world-ready", open, { once: true });
          destroy = () => window.removeEventListener("pyren3d-world-ready", open);
        }
      }
      if (location.hash === "#joueurs" && current === revision) {
        const online = document.getElementById("mp-toggle");
        const open = () => {
          if (current !== revision || online.hidden) return;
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
    root.removeAttribute("data-sport");
    if (sports.has(page)) {
      root.className = "hm-sport-page";
      root.innerHTML = '<main><div class="hm-loading" role="status">Préparation de l’entraînement…</div><a class="hm-back" href="#accueil">Retour à l’accueil</a></main>';
      const mount = await loadSport(page);
      if (revision !== current) return;
      root.replaceChildren();
      destroy = mount(root, { owner: accountId(), onExit: () => { location.hash = "accueil"; } });
      return;
    }
    const showCompetition = linked => {
      if (revision === current) root.toggleAttribute("data-sport", linked);
    };
    if (page === "competition" || page === "competitions") {
      root.className = "hm-collection";
      root.innerHTML = navigation(page) + '<main class="hm-gallery"><p role="status">Vérification de la connexion sportive…</p></main>';
      const controller = new AbortController();
      destroy = () => controller.abort();
      let linked;
      try {
        const { competitionAccess } = await import("./competition.js");
        linked = await competitionAccess(controller.signal);
      } catch {
        if (revision !== current) return;
      }
      if (revision !== current) return;
      if (!linked) {
        const message = linked === false
          ? "Relie Strava ou COROS pour accéder aux compétitions."
          : "Impossible de vérifier la connexion sportive. Réessaie dans un instant.";
        root.querySelector("main").innerHTML = `<div class="hm-gallery-title"><h1>Compétitions</h1>
          <a href="#athlete">Ouvrir Athlète</a></div><p role="status">${message}</p>`;
        return;
      }
      showCompetition(true);
    }
    if (page === "competitions") {
      root.className = "hm-collection";
      root.innerHTML = navigation(page) + `<main class="hm-gallery hm-competitions">
        <div class="hm-loading" role="status">Chargement des compétitions…</div></main><div role="status"></div>`;
      root.scrollTop = 0;
      const { mountCompetitions } = await import("./competition.js");
      if (revision !== current) return;
      destroy = mountCompetitions(root.querySelector("main"), routes, elevation);
      return;
    }
    if (page === "competition" && !choosing) {
      root.className = "hm-race";
      root.innerHTML = navigation(page) + `<main class="aneto">
        <div class="hm-loading" role="status">${id ? "Chargement de la course…" : "Chargement du tracé…"}</div>
      </main><div role="status"></div>`;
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
    let selection;
    if (page === "accueil") {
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
    route = selection?.route ?? featured ?? routes[0];
    if (page === "athlete") {
      root.className = "hm-athlete";
      root.innerHTML = navigation(page) + `
        <div role="status"></div>
        <main class="runner"><p class="hm-loading" role="status">Chargement de la fiche…</p></main>`;
      root.scrollTop = 0;
      // requireAccount just populated the bib from the verified user.
      // Later visits must pick up changes made on another device.
      if (current !== 1) {
        await refreshBib(currentClient().auth, accountId());
        if (revision !== current) return;
      }
      destroy = mountAthlete(root, { loadProfile, notify, showCompetition, raceId: raceDraft?.id });
      return;
    }
    let contents;
    if (page === "accueil") {
      root.className = "hm-landing";
      const resume = hasAdventure(accountId());
      contents = hero(selection, resume);
      if (!resume) accountHasAdventure(accountId()).then(exists => {
        if (exists && current === revision) root.querySelector('[href="#aventure"] small').textContent = "Reprendre";
      }).catch(() => {});
    } else {
      root.className = "hm-collection";
      contents = courses(routes, mobile, todayId, !!run.bilan || hasSavedReport(accountId()), choosing);
    }
    root.innerHTML = navigation(page) + contents +
      '<div role="status"></div><input class="hm-copy" aria-label="Lien du parcours" hidden readonly>';
    root.scrollTop = 0;
    if (mobile && page === "accueil") appAction(root.querySelector(".hm-nav"));
    if (page === "accueil") {
      const main = root.querySelector(".hm-hero");
      mountMassif(main);
    }
    const heading = root.querySelector("h1");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    if (page === "accueil" || browsing) {
      const charts = [...root.querySelectorAll("canvas")].map((c) => {
        const loop = routes.find((r) => r.id === c.dataset.route) ?? route;
        return elevation(c, loop.points);
      });
      const calendar = root.querySelector('.hm-actions [href="#competitions"] small');
      const controller = new AbortController();
      if (!choosing) showSoloResume(root, controller.signal);
      if (page === "accueil" && graphics)
        mountRenderChoice(root.querySelector(".hm-hero"), graphics, controller.signal);
      if (page === "courses") {
        import("./competition.js").then(({ competitionAccess }) => competitionAccess(controller.signal))
          .then(showCompetition).catch(() => showCompetition(false));
      }
      if (calendar && document.querySelector('meta[name="competition-server"]')) {
        import("./competition.js").then(({ upcomingCount }) => upcomingCount(controller.signal))
          .then(count => {
            if (current === revision) calendar.textContent = count + " à venir";
          }).catch(() => { /* Keep the calendar link and its default label. */ });
      }
      destroy = () => {
        controller.abort();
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
          showCatalogue(panel, entries, list.filters, choosing ? "#competition/nouveau/" : "#course/", routes);
          root.scrollTop = list.scroll;
        } catch (error) {
          console.error(error);
          panel.innerHTML = 'Catalogue indisponible. <button data-action="retry">Réessayer</button>';
        }
      }
    }
  }

  root.addEventListener("click", async (e) => {
    const dailyLink = e.target.closest("a[data-daily]");
    if (dailyLink && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey)
      adventureRoute = routes.find(r => r.id === dailyLink.dataset.daily);
    const button = e.target.closest("button");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "retry") return refresh();
    if (action === "bilan") {
      location.hash = "bilan";
      return;
    }
    const service = button.dataset.provider;
    const hook = {
      profile: "pyren3dProfilOpen",
      logout: "pyren3dConfirmLogout",
    }[service ? "profile" : action];
    if (!hook) return;
    const current = revision;
    const unavailable = action === "logout" ? "Déconnexion indisponible." : "Fiche indisponible.";
    if (!window[hook]) {
      notify(action === "logout" ? "Préparation de la déconnexion…" : "Chargement de la fiche…");
      try {
        await loadProfile();
      } catch {
        if (revision === current) notify(unavailable + " Réessaie dans un instant.");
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
    } else notify(unavailable + " Vérifie que le simulateur peut démarrer sur cet appareil.");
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
    const task = render();
    const current = revision;
    task.catch((error) => {
      console.error(error);
      if (current !== revision) return;
      dismiss?.();
      const message = "Impossible de charger cet écran. Recharge la page pour réessayer.";
      const loading = root.querySelector("main > .hm-loading");
      if (loading) {
        loading.classList.remove("hm-loading");
        loading.textContent = message;
      } else notify(message);
    });
  }
  function checkDay() {
    if (displayedDay && !document.hidden && displayedDay !== localDay()) refresh();
  }
  // Run before the planner and the competition page process the new hash.
  window.addEventListener("hashchange", (event) => {
    // The fallback offers direct alternatives. No outing is under way there.
    const previous = alternative.getClientRects().length ? "#accueil" : new URL(event.oldURL).hash;
    const target = sessionTarget(previous, location.hash,
      read(window.pyren3dSortieInfo), document.body.classList.contains("race-tv"));
    if (target !== location.hash) history.replaceState(null, "", target);
    refresh();
  }, true);
  document.addEventListener("visibilitychange", checkDay);
  window.addEventListener("pyren3d-render-mode", () => {
    if (location.hash.startsWith("#vallee/") && destroy) refresh();
  });
  window.addEventListener("pageshow", checkDay);
  setInterval(checkDay, 60000);
  await render();
}

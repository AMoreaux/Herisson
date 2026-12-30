import { gameText } from "./language.js";
import { icons, icon, esc, fmt, km, duration, fold, button, option, toggle, choice, credit, count, note } from "./course-ui.js";
import { equipment, steepMismatch, totals, packRows, applyKit, openPack } from "./course-pack.js";
export { icons, esc } from "./course-ui.js";
export { equipment, gearLabel, steepMismatch, totals, packRows, completePack, reserveControl } from "./course-pack.js";
import { mountTimeline, sectorInfo } from "./race-timeline.js";
import { circuitNote, isCircuit } from "./itineraries.js";
import { showPreview, soloPreview } from "./race-preparation.js";
import { routeWorker } from "./route-worker.js";
import { soloForm, soloSettings, setSoloShell } from "./solo-events.js";
import { finishHistory, predictFinish, setFinishHistory } from "./chrono.js";
import { courseMap, distances } from "./course-map.js";
import { shareURL } from "./home.js";
import { savedSolo, soloRecorder, saveSummary } from "./solo-recovery.js";

const steps = ["Parcours", "Mon sac", "Départ"];
const [PARCOURS, SAC, DEPART] = [0, 1, 2];

const corrections = {
  gear: "Revoir le matériel", layer: "Revoir les vêtements", food: "Revoir les vivres",
  water: "Revoir l’eau", effort: "Ajuster l’effort", weather: "Modifier la météo", route: "Modifier le tracé",
};

export function correctionFor(code, result = {}) {
  switch (code) {
    case "withdrawal":
      return { water: "water", energy: "food", gut: "food", exhaustion: "effort" }[result.withdrawal] ?? null;
    case "materiel-requis":
      return result.missing?.length ? "gear:" + result.missing[0] : "gear";
    case "sol-gele": return "gear:crampons";
    case "froid-sans-couche": return "layer";
    case "sac-vide": case "sans-plan": case "reserves-basses": return "food";
    case "flasques-vides": case "deshydratation": case "source-non-garantie": return "water";
    case "orage": return "weather";
    case "hors-mnt": return "route";
    default: return null;
  }
}

// Only terminal events explain a stop. A time limit can leave unrelated warnings.
export function forecastStop(result) {
  if (result.arrived !== false) return null;
  const event = result.events.findLast(e => e.kind === "warning" &&
    ["materiel-requis", "withdrawal", "hors-mnt"].includes(e.code));
  return {
    text: event?.text || "La simulation se termine avant l’arrivée, sans cause précisée.",
    fix: correctionFor(event?.code, result),
  };
}

const ask = (action, args = {}) =>
  JSON.parse(window.pyren3dCourse(JSON.stringify({ action, ...args })));
const weather = () => JSON.parse(window.pyren3dMeteoInfo() || "{}");
const profile = () => JSON.parse(window.pyren3dProfilInfo() || "{}");
const setWeather = (k) => window.pyren3dMeteoSet(k === "live" ? { mode: k } : { scenario: k });
const scenarios = [
  "Du jour",
  "Beau froid",
  "Chaud",
  "Vent fort",
  "Pluie",
  "Neige",
  "Averse orageuse",
  "Vent et neige",
  "Éclaircie et dégel",
  "Pluie puis regel",
];
const symbols = ["watch", "sun", "sun", "wind", "rain", "snow", "rain", "snow", "sun", "rain"];

export function weatherTitle(index, source) {
  if (index === 0 && source === "fallback") return "Beau froid · météo simulée";
  if (index === 0 && source === "cached") return "Dernières données disponibles";
  return scenarios[index];
}

export function departureWeather(estimate, max, symbol, source, applied = "") {
  const { temp, label, alt, wind, precip, top, startHour, day } = estimate;
  return `<div class="rc-meteo">${applied ? `<strong>${esc(applied)}</strong>` : ""}<div>${icon(symbol)}<b>${fmt(temp, 1)} °C</b>${esc(label)}</div>
    <p>Départ à ${esc(startHour)} · ${fmt(alt)} m · Vent ${fmt(wind, 1)} km/h · ${fmt(precip, 1)} mm/h</p>
    ${top != null ? `<p>Point haut à ${fmt(max)} m · ${fmt(top, 1)} °C à l’heure du départ</p>` : ""}
    <small>${esc(day ? "Archive du " + day : source)} · ${credit}</small></div>`;
}

function isolationNote(isolation, altitude, source = "") {
  if (!isolation?.valid) return "";
  const low = isolation.effective < isolation.minimum;
  const status = low ? "Isolation insuffisante" : "Minimum d’isolation atteint";
  return note(`${status} à ${fmt(altitude)} m en zone 2 · ${fmt(isolation.effective,2)} clo portés, minimum simulé de ${fmt(isolation.minimum,2)} clo.${source}`, low);
}

export function coldDetails(preview, isolation, altitude) {
  if (!preview?.cold) return "";
  const layers = preview.warmLayers.map(v =>
    `${v.type === "polaire" ? "Polaire" : "Doudoune"} ${v.portee_au_depart ? "portée au départ" : "dans le sac"} (${fmt(v.masse_g)} g)`);
  const result = layers.length ? `<b>Froid prévu</b><div>${layers.join(" · ")}</div>` : "";
  const hint = preview.warmLayers.some(v => !v.portee_au_depart)
    ? "<small>Seuls les vêtements portés isolent. Dans Mon sac, coche « Porté au départ » pour enfiler une couche.</small>" : "";
  return `<div>${result}${hint}${isolationNote(isolation, altitude)}</div>`;
}

export function coldWarning(preview, altitude, top) {
  if (!preview?.cold) return "";
  const where = top != null && top <= 0 ? ` à ${fmt(altitude)} m` : " en route";
  const layer = preview.warmLayers.some(v => v.portee_au_depart) ? "Couche chaude portée"
    : preview.warm ? "Couche chaude dans le sac" : "Prévois une polaire ou une doudoune";
  return `<div><b>Froid prévu${where}</b><small>${layer}</small></div>
    ${button("fix:layer:warm", corrections.layer, 'class="rc-link" aria-haspopup="dialog"')}`;
}

export function waterProjection({ water, arrived, events }) {
  const refills = events.filter(e => e.code === "refill").length;
  return `<div><span>Eau à l’${arrived ? "arrivée" : "arrêt"}</span><b>${fmt(water, 2)} L</b>${refills ? count(refills, "remplissage") : ""}</div>`;
}

export function matches(routes, type, query) {
  const needle = fold(query);
  return routes.filter(
    (r) =>
      !r.custom &&
      (!type || r.kind === type) &&
      (fold(r.name).includes(needle) || (r.catalogueName && fold(r.catalogueName).includes(needle))),
  );
}
function frame() {
  return `<header class="rc-head">
    <div class="rc-brand"><img src="/assets/app/mark.png" alt="" width="38" height="38"><div>Hérisson<small>${document.body.dataset.habillage === "cretes" ? "Atlas illustré" : "Nouvelle course"}</small></div></div>
    <nav aria-label="Étapes de préparation"></nav>
    <div class="rc-feedback-actions"><button type="button" class="rc-world" data-feedback="preparation" aria-haspopup="dialog">Avis</button>
    ${button("exit", icon("back") + "Monde ouvert", 'class="rc-world"')}</div>
  </header>
  <div class="rc-space"><aside>
    <div class="rc-form"></div>
    <div class="rc-footer"><div role="alert"></div><div class="rc-verdict" role="status"></div><div class="rc-summary"></div><div class="rc-cold" role="status"></div><div class="rc-actions"></div></div>
  </aside>
  <section class="rc-preview" aria-label="Aperçu de la course">
    <div class="rc-terrain">
      <canvas class="race-map" aria-label="Relief de la Maladeta et tracé sur les sentiers"></canvas>
      <div class="rc-location">${icon("pin")} <span></span></div>
      <div class="rc-tools">${[
        ["in", "plus", "Zoom avant"],
        ["out", "minus", "Zoom arrière"],
        ["fit", "fit", "Cadrer le tracé"],
        ["paths", "layers", "Afficher les sentiers"],
      ]
        .map(
          ([key, i, t]) =>
            `<button data-map="${key}" title="${t}" aria-label="${t}" ${key === "paths" ? 'aria-pressed="true"' : ""}>${icon(i)}</button>`,
        )
        .join("")}</div>
      <div class="race-scale"></div><div class="rc-credits">© IGN / CNIG · Copernicus · © <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a></div>
    </div>
    <section class="rc-roadbook" aria-label="Déroulé simulé" hidden></section><div class="rc-bottom"><div class="rc-stats"></div>
      <canvas class="race-chart" aria-label="Profil altimétrique de la course"></canvas>
    </div>
  </section></div><dialog class="rc-picker"></dialog>
  <dialog class="rc-refine" aria-labelledby="rc-filter-title">
    <form method="dialog" novalidate>
      <header><h2 id="rc-filter-title">Filtres et tri</h2><span role="status"></span>
        <button class="rh-quiet" aria-label="Retour aux parcours" autofocus>${icon("close")}</button>
      </header>
      <div class="rc-criteria"></div>
      <footer class="rc-actions">
        ${button("resetFilters", "Réinitialiser", 'class="rh-quiet" aria-label="Réinitialiser les filtres"')}
        <button class="rc-primary">Voir les parcours</button>
      </footer>
    </form>
  </dialog>`;
}

const adjustments = {
  climb: ["Montée", 0.2], descent: ["Descente", 0.32],
  late: ["Après 1 h", 0.1], hr: ["FC", 15],
};

export function courseAdjustments(values) {
  const valid = {};
  for (const [key, [, cap]] of Object.entries(adjustments)) {
    const n = values?.[key];
    if (Number.isFinite(n) && Math.abs(n) <= cap && Math.abs(n) >= (key === "hr" ? 0.5 : 0.005))
      valid[key] = n;
  }
  return valid;
}

const targets = { sommet: "Sommets", lac: "Lacs", col: "Cols", refuge: "Refuges" };
export function filterPanel(f) {
  const select = (field, label, options) =>
    `<label>${label}<select class="rh-compact" data-field="filter:${field}">${Object.entries(options)
      .map(([value, name]) => option(value, name, value === (f[field] || ""))).join("")}</select></label>`;
  const number = (field, label) =>
    `<label>${label}<input type="number" min="0" placeholder="Libre" data-field="filter:${field}" value="${f[field] ?? ""}"></label>`;
  return `<div class="rc-grid">
      ${number("min","Durée min. (min)")}${number("max","Durée max. (min)")}
      ${number("up","D+ max. (m)")}${number("alt","Altitude max. (m)")}
      <div class="rc-requirements">
        ${select("grade","Difficulté max.",{"":"Toutes", ...Object.fromEntries([1,2,3,4,5,6].map(n => ["T"+n,"T"+n]))})}
        ${select("gear","Matériel accepté",{"":"Tous",aucun:"Aucun",crampons:"Crampons","crampons-piolet":"Crampons et piolet"})}
      </div>
      ${Object.entries(targets).map(([key,label]) => toggle("target:"+key,label,!f.targets || f.targets.includes(key))).join("")}
    </div>
    ${toggle("filter:water", "Point d’eau ou refuge ouvert", f.water)}
    ${select("sort","Trier par",{"":"Durée",distance:"Distance",dplus:"Dénivelé",altitude:"Altitude décroissante",technicite:"Difficulté"})}`;
}

export function compareForecast(current, saved) {
  if (!saved) return "";
  const change = (a, b, unit, decimals = 0) => {
    const delta = Number((a - b).toFixed(decimals));
    return (delta > 0 ? "+" : "") + fmt(delta, decimals) + " " + unit;
  };
  return [
    change(current.seconds / 60, saved.seconds / 60, "min"),
    change(current.water, saved.water, "L", 2),
    change(current.energy, saved.energy, "pts de réserve"),
  ].join(" · ");
}

export function departureControls(result) {
  const stop = result && forecastStop(result);
  if (!stop) return {
    verdict: esc(result?.error),
    actions: button("launch", (result ? "Démarrer" : "Calcul en cours…") + icon("play"),
      `class="rc-primary" ${result ? "" : "disabled"}`),
  };
  const fix = stop.fix && button("fix:" + stop.fix, corrections[stop.fix.split(":")[0]], 'class="rc-primary"');
  return {
    verdict: `<b>Arrêt prévu à ${km(result.distance)}</b><span>${esc(stop.text)}</span>`,
    actions: (fix || "") + button("launch", "Simuler quand même", 'class="rc-anyway"'),
  };
}

// A catalogue link selects one path, independently of filter and estimate order.
export function selectedRoute(data, selection) {
  if (!selection || data.start !== selection.start) return;
  if (selection.key) return data.routes.find((r) =>
    r.key === selection.key && !!r.custom === selection.custom);
  return data.routes.find((r) => !r.custom && r.kind === selection.kind &&
    (selection.destId ? r.destId === selection.destId : r.dest === selection.dest));
}

function setPreview(root, open) {
  const toggle = root.querySelector(".rc-map-toggle");
  if (!toggle) return;
  root.toggleAttribute("data-preview", open);
  toggle.textContent = open ? "Préparation" : "Carte";
  window.dispatchEvent(new Event("resize"));
}

function planner(root, inventory, exit, featured, worker) {
  const find = (s) => root.querySelector(s);
  const fields = find(".rc-form");
  const dialog = find(".rc-picker");
  const refine = find(".rc-refine");
  let baseline;
  let observed = window.pyren3dCourseSamples?.();
  let timings = finishHistory(profile().scope);
  let intent = "auto", extendedStops = false;
  const enabled = new Set();
  const identity = (p) => JSON.stringify([p.scope, p.profile, p.form, p.downhill]);
  let filters = {}, sorted = [], kit, returnToCold = false;
  let awaitingProfile = false;
  const mobile = document.body.hasAttribute("data-mobile");
  let changingRoute = false, profilePoints = [], effortKey, effortHost;
  let view = "overview", editor;
  let efforts = [];
  const sections = () => efforts.slice(1).map(({m, pace}) => [m, pace]);
  function mountSections() {
    const target = find("[data-section-host]");
    if (!target) return;
    if (!effortHost) {
      effortHost = document.createElement("div");
      effortHost.className = "rc-sections";
      effortHost.innerHTML = '<div data-timeline></div>';
      target.append(effortHost);
      const points = profilePoints;
      const dist = distances(points);
      const peak = points.reduce((best, pt, i) => pt[2] > points[best][2] ? i : best, 0);
      const summit = Math.round(route.m * dist[peak] / dist.at(-1));
      const course = { id: route.key, points, m: route.m, summit };
      const starts = [{m:0}];
      if (summit > 100 && summit < route.m - 100) starts.push({m:summit});
      const sectors = sectorInfo(starts, course, [], [], m =>
        points[m === 0 ? 0 : m === route.m ? points.length-1 : peak][2]);
      editor = mountTimeline(effortHost, { sectors }, course, null, map, next => {
        efforts = next;
        intensity = efforts[0].pace;
        if (hasProfile) forecast();
      });
      efforts = editor.plan.efforts;
      intensity = efforts[0].pace;
    } else target.append(effortHost);
    editor.focusMap(view === "effort");
  }
  function filterData() {
    const result = ask("filter", { filters });
    sorted = result.indices?.map((i) => data.routes[i]) || [];
    if (result.error) error(result.error);
  }
  const modes = [...document.querySelectorAll("#meteo-choices [data-meteo]")].map(
    (b) => b.dataset.meteo,
  );
  const original =
    weather().scenario ||
    document.querySelector("#meteo-choices [aria-checked=true]")?.dataset.meteo ||
    "live";
  let mode = original,
    step = PARCOURS,
    tab = "",
    via = featured?.via?.slice() ?? [],
    back = featured?.back ?? true,
    custom = location.hash === "#course/custom" || !!featured?.custom,
    query = "",
    data,
    route,
    preferred = null,
    featuredLoop;
  let refills = [],
    loaded = false;
  const incidents = soloForm(true);
  const extraKg = () => (soloSettings(incidents)?.light?.grams ?? 0) / 1000;
  let estimate = {},
    speed = 10,
    intensity = 65,
    reserve,
    askStops = false,
    demo = false,
    hasProfile = !!profile().profile,
    previousWeather = "";
  const atlas = document.body.dataset.habillage === "cretes";
  const map = courseMap(root, addStop, { atlas });
  let revision = 0;
  async function refresh(start) {
    const request = ++revision;
    cancelAnimationFrame(nextFrame);
    const space = find(".rc-space");
    const nav = find("nav");
    space.inert = nav.inert = true;
    if (!data) fields.innerHTML = '<p role="status">Calcul des itinéraires…</p>';
    // Yield to input and paint without accumulating nested timer delays.
    let action = "routes";
    let times;
    const offload = hasProfile && !demo && worker.available();
    const yieldToPage = () => globalThis.scheduler?.yield?.() ??
      new Promise((resolve) => setTimeout(resolve, 0));
    while (true) {
      await yieldToPage();
      if (revision !== request) return;
      const result = ask(action, {
        start, via: custom ? via : [], back: custom && back, incremental: true,
        worker: offload && action === "routes", times,
      });
      times = undefined;
      if (result.job) {
        const reply = worker.estimate(result.job);
        // Only refuge stop times depend on the ETA. Keep preparing the
        // route geometry in short slices while the worker is busy.
        do {
          await yieldToPage();
          if (revision !== request) return;
        } while (ask("routes-geometry").waiting);
        times = await reply;
        if (revision !== request) return;
      }
      if (!result.waiting) {
        space.inert = nav.inert = false;
        applyRoutes(result, start);
        return;
      }
      action = "routes-next";
    }
  }
  function applyRoutes(result, start) {
    if (result.error) {
      error(result.error);
      return;
    }
    const opening = !data && featured;
    if (!data) changingRoute = !featured || custom;
    data = result;
    featuredLoop = featured?.name ? selectedRoute(data, featured) : undefined;
    if (featuredLoop) featuredLoop.catalogueName = featured.name;
    filterData();
    const valid = matches(sorted, tab, query);
    // Profile and weather changes update estimates. Never silently replace a chosen course.
    const retained = !custom && !start && data.routes.find((r) => !r.custom && r.key === preferred);
    if (retained && !valid.includes(retained)) {
      filters = {};
      filterData();
    }
    if (opening || (featured && !custom && !start && !preferred && !route)) {
      route = featuredLoop ?? selectedRoute(data, featured);
      if (route) {
        step = PARCOURS;
        const scenario = location.hash.split("/")[2];
        if (modes.includes(scenario) && scenario !== mode) {
          mode = scenario;
          setWeather(mode);
        }
      } else {
        error("Ce parcours n’est plus disponible. Choisis un autre tracé.");
      }
    } else {
      route = custom
        ? data.routes.find((r) => r.custom)
        : retained || valid.find((r) => r.key === preferred) ||
          valid.find((r) => r.kind === "boucle" && r.dest === "Pico de Paderna") ||
          valid.find((r) => r.kind === "boucle") ||
          valid[0];
    }
    if (!custom) preferred = route?.key;
    preview();
    render();
  }
  function preview() {
    if (baseline?.key !== route?.key) baseline = undefined;
    const line = route ? ask("line", { index: route.index, key: route.key }) : {};
    const points = line.points || [];
    profilePoints = points;
    if (effortKey !== route?.key) {
      effortKey = route?.key;
      editor = null;
      effortHost = null;
      efforts = [];
      intensity = 65;
    }
    loaded = !!data.waterLoaded;
    const dist = distances(points);
    // Label the first visit on routes that pass a refill point twice.
    refills = (line.water || [])
      .map((w) => {
        const [x, y] = w.pos;
        let best = Infinity, m;
        points.forEach(([a, b], i) => {
          const d = (a - x) ** 2 + (b - y) ** 2;
          if (d < best) { best = d; m = dist[i]; }
        });
        return { ...w, m };
      })
      .sort((a, b) => a.m - b.m);
    const origin = data.starts.find((p) => p.id === data.start);
    find(".rc-location span").textContent = origin?.name || "Maladeta et Luchonnais";
    map.set(points, data.places, custom ? via : null, data.grid, origin);
    const stat = (i, label, value) =>
      `<div><small>${icon(i)}${label}</small><strong>${value}</strong></div>`;
    find(".rc-stats").innerHTML = route
      ? `<div class="rc-route-name"><small>${esc(route.type)} · ${route.grade}</small><strong title="${esc(route.name)}">${esc(custom ? route.name : route.catalogueName ?? route.dest)}</strong></div>
     ${stat("trail", "Distance", km(route.m))}${stat("up", "Dénivelé +", fmt(route.up) + " m")}${stat("down", "Dénivelé −", fmt(route.down) + " m")}${stat("logo", "Alt. max", fmt(route.max) + " m")}${stat("watch", route.source === "profile" ? "Estim. 65 %" : "Estim. marche", duration(route.seconds))}`
      : "Sélectionnez un parcours pour afficher son profil.";
  }
  function results() {
    const routes = matches(sorted, tab, query);
    const active = Object.keys(filters).length;
    const index = routes.indexOf(route);
    if (index > 0 && !filters.sort) routes.unshift(...routes.splice(index, 1));
    return `<div class="rc-result-tools">
      ${button("filters", "Filtres et tri" + (active ? " · " + active : ""), 'class="rh-thin" aria-haspopup="dialog"')}
      <span class="rc-count">${routes.length} parcours</span>${
      hasProfile && !demo && route ? button("ghost", "Fantôme GPX", 'title="Générer le fantôme du parcours sélectionné avec le sac enregistré"') : ""
    }</div>${
      routes
        .map((r) =>
          button(
            "route:" + r.index,
            `${r === featuredLoop && featured.daily ? '<span class="rc-daily">Parcours du jour</span>' : ""}
       <span class="rc-line"><b>${esc(r.catalogueName ?? r.dest)}</b><span class="rc-grade g${r.grade}">${r.grade}</span></span>
       <small>${esc(r.type)} <i>·</i> ${km(r.m)} <i>·</i> +${fmt(r.up)} m <i>·</i> ${duration(r.seconds)}</small>`,
            `class="rc-route" aria-pressed="${r === route}"`,
          ),
        )
        .join("") || note("Aucun résultat. Changez de filtre ou de départ.")
    }`;
  }
  function trace() {
    const starts = data.starts.filter((p) => custom || p.catalogue !== false || p.id === data.start);
    const start = `<label class="rc-control">Point de départ<select data-field="start">${starts.map((p) => option(p.id, p.name, p.id === data.start)).join("")}</select></label>`;
    const tabs = `<div class="rc-tabs">${choice("preset", "Itinéraires", !custom)}${choice("custom", "Sur mesure", custom)}</div>`;
    if (!custom)
      return (
        tabs +
        start +
        `<label class="rc-search">${icon("search")}<input type="search" placeholder="Rechercher un lac, un sommet…" aria-label="Rechercher une destination" value="${esc(query)}"></label>
     <div class="rc-filters">${[
       ["", "Tous"],
       ["boucle", "Boucle"],
       ["aller-retour", "Aller-retour"],
       ["aller-simple", "Aller simple"],
     ]
       .map(([k, v]) => choice("filter:" + k, v, k === tab))
       .join("")}</div>
     <div class="rc-results">${results()}</div>`
      );
    return (
      tabs +
      start +
      `<p>Choisissez jusqu’à 8 étapes sur la carte ou dans la liste. Le tracé suit les sentiers entre chaque étape.</p>
     ${via
       .map(
         (
           id,
           i,
         ) => `<div class="rc-item"><span class="rc-index">${i + 1}</span><b>${esc(data.places[id].name)}</b>
       ${i ? button("earlier:" + i, "↑", 'aria-label="Avancer cette étape"') : ""}${button("remove:" + i, icon("close"), 'aria-label="Retirer cette étape"')}</div>`,
       )
       .join("")}
     ${
       via.length < 8
         ? `<label class="rc-control">Ajouter une étape<select data-field="stop"><option value="">Sommet, col, lac, refuge…</option>${[
             ...data.places,
           ]
             .sort((a, b) => a.name.localeCompare(b.name))
             .map((p) =>
               option(p.id, `${p.name} · ${p.kind}${p.alt == null ? "" : ` · ${fmt(p.alt)} m`}`),
             )
             .join("")}</select></label>`
         : ""
     }
     ${toggle("back", "Retour par le même chemin", back)}
     ${via.length && !route ? note("Tracé impossible. Vérifiez les étapes en double, la continuité des sentiers et la limite de 40 km.", true) : ""}`
    );
  }
  function currentWeather(w = weather()) {
    if ((w.scenario || "live") !== mode || estimate.temp == null)
      return note(
        w.offline
          ? "Météo indisponible. Choisissez un scénario enregistré."
          : "Chargement des conditions…",
      );
    if (mode === "live" && w.source === "fallback") {
      return departureWeather(estimate, route.max, "sun", "Météo du jour indisponible", weatherTitle(0, w.source));
    }
    return departureWeather(estimate, route.max, symbols[modes.indexOf(mode)], w.sourceLine);
  }
  function routeView() {
    if (changingRoute) return trace();
    const name = route.catalogueName ?? route.name;
    const w = weather();
    return `<div class="rc-selected">
      <small>${esc(data.starts.find(p => p.id === data.start)?.name)} · ${esc(route.type)}</small>
      <h1>${esc(name)}</h1>
      <div><b>${km(route.m)} · D+ ${fmt(route.up)} m · ${esc(route.grade)}</b>${button("routes", "Modifier", 'aria-label="Modifier le parcours"')}</div>
      <small>${route.gradeName ? esc(route.gradeName) + " · " : ""}D+ recalculé sur le terrain</small>
    </div>
    <label class="rc-control">Météo de la course<select data-field="weather">
      ${option("live", mode === "live" && w.source === "fallback" ? "Du jour (indisponible)" : scenarios[0], mode === "live")}
      <optgroup label="Scénarios évolutifs sur 48 h">
        ${modes.slice(1).map((k, i) => option(k, scenarios[i + 1], mode === k)).join("")}
      </optgroup>
    </select></label>
    <div class="rc-condition">${currentWeather(w)}</div>
    ${button("profile", icon("user") + (hasProfile && !demo ? "Fiche athlète" : "Créer mon profil"), 'class="rc-link"')}
    ${!hasProfile ? "<p>Ton poids, ta VO₂max et tes fréquences cardiaques servent à personnaliser les estimations. Tu peux aussi essayer sans ces mesures.</p>" : ""}
    ${!featured?.key && selectedRoute(data, featured) === route ? button("share", "Copier le lien", 'class="rc-link"') : ""}`;
  }
  function inventoryView(t) {
    const { gear } = inventory;
    const cold = estimate.isolation;
    const missing = (route.needs || []).filter(key => !gear[key]?.emporte || steepMismatch(route.needs, key, gear[key])).map(key => equipment[key]);
    const issues = [missing.length && "À vérifier · " + missing.join(", "), cold?.valid && cold.effective < cold.minimum && "Risque de froid au sommet",
      !refills.length && loaded && "Aucun point d’eau", fuelAlert()].filter(Boolean);
    return `<h1>Composer mon sac</h1>
      ${button("pick::all",`${icon("search")}Parcourir le catalogue<small>${count(inventory.catalog.length, "article")}</small>`,
        'class="rc-fill" aria-haspopup="dialog"')}
      ${packRows(inventory, t)}
      ${issues.length ? note(esc(issues.join(" · ")), true) : ""}
      <h3>Ajout rapide · facultatif</h3>
      <div class="rc-kits">${button("kit:light", "<b>Kit léger</b><small>Coupe-vent · 3 gels</small>")}${button("kit:mountain", "<b>Kit montagne</b><small>Veste de pluie · 6 gels</small>")}</div>
      <small role="status" tabindex="-1" data-kit-status>${esc(kit?.message || "Chaque kit inclut deux flasques de 500 ml. Les quantités déjà choisies sont conservées.")}</small>
      ${kit?.gaps.map(({type, target}) => button("kit:" + kit.name + ":" + type, "Compléter à " + target, 'class="rc-link"')).join(" ") ?? ""}
      ${route.refuges?.length ? note("Refuges ouverts sur le parcours · " + esc(route.refuges.join(", "))) : ""}`;
  }
  function estimatePack({bag,gear},level) {
    return ask("estimate",{ demo, reserve:level, intensity, index:route.index, key:route.key, bag, gear });
  }
  function waterInfo() {
    if (!loaded) return "Données sur les points d’eau indisponibles.";
    return `${count(refills.length, "point")} d’eau sur le tracé${route.uncertain ? `, dont ${route.uncertain} sans garantie de potabilité` : ""}.`;
  }
  function fuelAlert(data = estimate) {
    if (isCircuit(route) || !data.refuel) return "";
    return data.refuelAt
      ? `Réserves basses vers le km ${fmt(data.refuelAt / 1000, 1)} selon le modèle.`
      : "Ravitaillement nécessaire selon le modèle.";
  }
  function packHints(draft,level,t) {
    const data = estimatePack(draft,level);
    const cold = data.isolation;
    const time = data.seconds ?? route.seconds;
    const circuit = isCircuit(route) ? note(circuitNote) : "";
    return {
      layer: isolationNote(cold, route.max, "<br>" + credit),
      water: `${circuit}${note(waterInfo())}
        ${refills.map((w, i) => `<div class="rc-item"><span class="rc-index rc-water">${i + 1}</span><div><b>${esc(w.title)}</b><small>${km(w.m)} · ${w.potable ? "Eau indiquée potable" : "Potabilité non garantie"}</small></div></div>`).join("")}
        ${data.sweat ? `<p>${esc(data.sweat)} · ${credit}</p>` : ""}`,
      food: (circuit || (fuelAlert(data) ? note(fuelAlert(data),true) : "")) +
        (t.portions ? `<p>${fmt(t.carbs * 3600 / Math.max(1,time))} g/h sur ${duration(time)}, sans découpage par secteur.</p>` : ""),
    };
  }
  const road = find(".rc-roadbook");
  let nextFrame,
    projection,
    selected = 0;
  const tags = {
    water: ["Hydratation", "drop", "#76c9ff"],
    food: ["Alimentation", "bag", "#ffbe66"],
    gear: ["Équipement", "bag", "#c8b3ff"],
    weather: ["Météo", "wind", "#99dcdf"],
    warning: ["Vigilance", "flag", "#ff8c70"],
    finish: ["Arrivée", "flag", "#8bdeb2"],
  };

  function focusEvent(i, focus = false) {
    selected = i;
    const cards = road.querySelectorAll("[data-event]");
    cards.forEach((card, j) => card.setAttribute("aria-pressed", j === i));
    const card = cards[i];
    if (!card) return;
    card.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focus) card.focus({ preventScroll: true });
    road.querySelector("[data-do=earlierEvent]").disabled = i === 0;
    road.querySelector("[data-do=laterEvent]").disabled = i === cards.length - 1;
    road.querySelector(".rc-position").textContent = `${i + 1} / ${cards.length}`;
    const event = projection.events[i];
    const fix = correctionFor(event.code, projection);
    const detail = road.querySelector(".rc-warning");
    detail.hidden = event.kind !== "warning";
    detail.innerHTML = detail.hidden ? "" : esc(event.text) +
      (fix ? button("fix:" + fix, corrections[fix.split(":")[0]]) : "");
    map.events(
      projection.events.map((e) => ({ m: e.m, color: tags[e.kind][2] })),
      i,
    );
  }

  function showChrono(result) {
    const target = find(".rc-chrono");
    const rows = finishHistory(profile().scope);
    if (demo || !result?.arrived) {
      target.replaceChildren();
      return;
    }
    if (!rows) {
      target.innerHTML = button("chrono-profile", "Estimer avec mes sorties");
      return;
    }
    const race = intent === "auto" ? intensity >= 85 : intent === "race";
    const estimate = predictFinish(rows,
      { m: route.m, up: route.up, trail: !!route.grade && route.grade !== "NC", race, breaks: extendedStops },
      { moving: result.moving, elapsed: result.seconds });
    const label = race ? "Compétition" : "Entraînement";
    const time = estimate ? duration(estimate.elapsed) : "Simulation seule";
    // Round the split consistently with the displayed finish time.
    const pauseMinutes = estimate && !estimate.references && Math.round(estimate.elapsed / 60) - Math.round(estimate.moving / 60);
    const summary = estimate?.references
      ? `Repère sur ${estimate.references} compétition(s) de distance et de dénivelé proches. Temps total, arrêts compris. Confiance limitée.`
      : estimate
      ? `En mouvement ${duration(estimate.moving)} · Pauses ${duration(pauseMinutes * 60)}.
        <br>Sur trois sorties, ${estimate.similarIntent} avec le même objectif et ${estimate.similarStops} avec des pauses similaires.
        ${estimate.support < 0.5 || estimate.similarIntent < 2 ? "Peu de références proches." : ""}
        ${!estimate.similarStops && extendedStops ? "Aucune pause longue comparable, pauses habituelles conservées." : ""}
        Les arrêts simulés sont inclus.`
      : "Il faut trois sorties comparables ou une compétition très proche pour un objectif course. La durée simulée reste la référence.";
    target.innerHTML = `<h3>Chrono personnalisé</h3><b>${time} · ${label}</b>
      <label>Objectif <select id="rc-intent">
        ${option("auto", "Auto selon l’intensité", intent === "auto")}
        ${option("training", "Entraînement", intent === "training")}
        ${option("race", "Compétition", intent === "race")}</select></label>
      ${toggle("extendedStops", "Prévoir de longues pauses", extendedStops)}
      ${intent === "auto" ? "Compétition à partir de 85 % d’intensité. " : ""}${summary}
      <br>${button("chrono-clear", "Retirer les chronos")}`;
  }

  function updatePreparation() {
    const cold = find(".rc-cold");
    cold.replaceChildren();
    const node = find("[data-preparation]");
    if (!node) return;
    const preview = projection && soloPreview(projection, soloSettings(incidents),
      inventory.bag.vetements, intensity, totals(inventory).litres);
    showPreview(node, preview);
    if (preview?.cold) {
      cold.innerHTML = coldWarning(preview, route.max, estimate.top);
      node.hidden = false;
      node.insertAdjacentHTML("beforeend", coldDetails(preview, estimate.isolation, route.max));
    }
    if (returnToCold && preview) {
      returnToCold = false;
      if (document.activeElement === find('[aria-current="step"]')) find('[data-do="fix:layer:warm"]')?.focus();
    }
  }

  function showPlan(result) {
    showChrono(result);
    actions(result);
    const summary = find(".rc-projection");
    if (result.error) {
      returnToCold = false;
      road.innerHTML = note(esc(result.error), true);
      summary.textContent = "Projection indisponible";
      find(".rc-stats > div:last-child strong").textContent = "Indisponible";
      find(".rc-bounds").textContent = "";
      return;
    }
    projection = result;
    updatePreparation();
    const { events, seconds, arrived, distance, energy, mean, zone, plan } = result;
    const time = duration(seconds);
    find(".rc-stats > div:last-child").innerHTML =
      `<small>${icon("watch")}${arrived ? "Simul." : "Arrêt"} ${intensity} %</small><strong>${arrived ? time : km(distance)}</strong>`;
    summary.innerHTML = `<div><span>${arrived ? "Durée prévue" : "Avant l’arrêt"}</span><b>${time}</b></div>
      ${waterProjection(result)}<div><span>Réserves</span><b>${fmt(energy)} %</b></div>`;
    find(".rc-bounds").textContent =
      `Effort moyen ${fmt(mean * 100)} % · ${zone ? "Z" + zone : "Sous Z1"}`;
    find(".rc-plan").textContent = plan
      ? isCircuit(route) ? `Objectif du jeu · ${fmt(plan, 1)} g/h selon les portions disponibles.` : `Apports planifiés · ${fmt(plan, 1)} g/h, sur la durée de référence à 65 %.`
      : "Aucune prise alimentaire automatique prévue.";
    updateComparison();
    const warnings = events.filter((e) => e.kind === "warning").length;
    road.innerHTML = `<div class="rc-events-head"><b>Déroulé simulé</b> ${warnings ? button("warning", count(warnings, "alerte") + " " + icon("next"), 'title="Voir la prochaine alerte"') : ""}
      <small>Projection en mode automatique</small>
      <span class="rc-position"></span>${button("earlierEvent", icon("back"), 'aria-label="Événement précédent"')}${button("laterEvent", icon("next"), 'aria-label="Événement suivant"')}</div>
      <div class="rc-cards">${events
        .map((e, i) => {
          const [label, symbol, color] = tags[e.kind];
          const description = esc(e.text.replace(/ \(auto\)$/, ""));
          return button(
            "event:" + i,
            `<span>${icon(symbol)}${label}</span><b>${km(e.m)} · ${e.seconds < 3570 ? (e.seconds < 60 ? "< 1 min" : Math.round(e.seconds / 60) + " min") : duration(e.seconds)}</b><small>${description}</small>`,
            `data-event="${i}" style="--event:${color}" title="${description}"`,
          );
        })
        .join("")}</div><div class="rc-warning" aria-live="polite" hidden></div>`;
    if (events.length) focusEvent(0);
  }

  function updateComparison() {
    const target = find(".rc-compare");
    if (!target) return;
    if (!projection?.arrived) {
      target.replaceChildren();
      return;
    }
    target.innerHTML = baseline
      ? `<span>Écart avec l’essai à ${baseline.intensity} %</span>
         <strong>${compareForecast(projection, baseline)}</strong>
         ${button("clearBaseline", "Retirer la référence")}`
      : button("baseline", "Garder cette prévision pour comparer");
  }
  function forecast() {
    cancelAnimationFrame(nextFrame);
    const active = step === DEPART;
    actions();
    root.classList.toggle("rc-planning", active);
    road.hidden = !active;
    map.events([], -1);
    projection = null;
    updatePreparation();
    updateComparison();
    if (!active) {
      if (route)
        find(".rc-stats > div:last-child").innerHTML =
          `<small>${icon("watch")}${route.source === "profile" ? `Estim. ${step ? intensity : 65} %` : "Estim. marche"}</small><strong>${duration(step ? estimate.seconds ?? route.seconds : route.seconds)}</strong>`;
      return;
    }
    find(".rc-stats > div:last-child").innerHTML = `<small>${icon("watch")}Simulation</small><strong>…</strong>`;
    find(".rc-plan").textContent = "";
    find(".rc-bounds").textContent = "Simulation de l’effort…";
    showChrono(null);
    find(".rc-projection").textContent = "Calcul en cours…";
    find(".rc-target").textContent = `${efforts.length ? count(efforts.length, "secteur") + " · " : ""}Départ à ${intensity} %`;
    road.innerHTML =
      '<div class="rc-computing">Simulation du parcours en cours…</div>';
    const batch = (first) => {
      const result = first
        ? ask("forecast", {
            demo,
            index: route.index,
            key: route.key,
            bag: inventory.bag,
            gear: inventory.gear,
            incidents: soloSettings(incidents),
            personal: selectedAdjustments(),
            reserve,
            sections: sections(),
            intensity,
          })
        : ask("forecast-next");
      if (result.waiting) nextFrame = requestAnimationFrame(() => batch(false));
      else showPlan(result);
    };
    nextFrame = requestAnimationFrame(() => batch(true));
  }

  function personalOptions() {
    if (!demo && observed) return courseAdjustments(ask("calibrate", { observations: observed }));
    return {};
  }
  function selectedAdjustments() {
    if (!enabled.size || prev !== identity(profile()) ||
        observed !== window.pyren3dCourseSamples?.()) return {};
    return Object.fromEntries(Object.entries(personalOptions()).filter(([k]) => enabled.has(k)));
  }
  function personalPanel() {
    if (demo) return "";
    const values = Object.entries(personalOptions());
    if (!values.length) return observed
      ? '<p class="rc-calibration">COROS · Pas assez de tours comparables pour proposer un réglage.</p>' : "";
    const options = values.map(([key, n]) => {
      const delta = Math.round(n * (key === "hr" ? 1 : 100));
      return `<label><input type="checkbox" data-adjust="${key}" ${enabled.has(key) ? "checked" : ""}>
        ${adjustments[key][0]} <b>${delta > 0 ? "+" : ""}${delta} ${key === "hr" ? "bpm" : "%"}</b></label>`;
    }).join("");
    return `<div class="rc-personal rc-calibration"><b>Mes réglages · COROS</b>
      <div class="rc-factors">${options}</div>
      Vitesse et FC estimées. Coche les effets à tester pour cette course uniquement.</div>`;
  }
  function review(t) {
    const issues = [!t.litres && "Départ sans eau", !t.carbs && "Aucun glucide emporté"].filter(Boolean);
    return `<div class="rc-review-title">
        <h1>Stratégie de course</h1>
        <small>${esc(route.catalogueName ?? route.name)} · ${esc(weatherTitle(modes.indexOf(mode), weather().source))}</small>
      </div>
      <div class="rc-projection" aria-live="polite"></div>
      <section data-view="overview">
        <div class="rc-strategy">
          ${button("view:effort", `<span>Effort par secteur<small class="rc-target"></small></span>${icon("next")}`)}
        </div>
        <div class="rc-controls">
          <label>Décisions en course<select data-field="manage">
            ${option("auto", "Automatique", !askStops)}${option("ask", "Me demander", askStops)}
          </select></label>
          <label>Vitesse<select data-field="speed">
            ${[1, 2, 5, 10, 20, 50].map(n => option(n, "×" + n, n === speed)).join("")}
          </select></label>
        </div>
        <p class="rc-decision"></p>
        ${button("view:options", `<span>Options de simulation<small>Imprévus, éclairage et chrono</small></span>${icon("next")}`, 'class="rc-options"')}
        ${issues.length ? note(issues.join(" · "), true) : ""}
        <small class="rc-plan"></small>
        <div data-preparation aria-live="polite" hidden></div>
        <p>Le départ enregistre ton sac. ${demo ? "Pas de reprise pour un essai." : "Le jeu conserve une sauvegarde sur cet appareil pendant 7 jours."} ${estimate.extrapolated ? "Certains passages dépassent la plage de référence du modèle." : ""} Les prévisions restent indicatives.</p>
      </section>
      <section data-view="effort">
        ${button("view:overview", icon("back") + "Stratégie", 'class="rc-link"')}
        ${profilePoints.length > 1 && route.m > 0 ? '<div data-section-host></div>' : `<div class="rc-effort-title"><label for="rc-intensity">Intensité au départ</label><output for="rc-intensity">${intensity} %</output></div>
        <input id="rc-intensity" type="range" min="0" max="100" step="1" value="${intensity}">
        <div class="rc-scale"><span>Marche douce</span><span>Maximum</span></div>`}
        <small class="rc-bounds"></small>
        <div class="rc-compare" aria-live="polite"></div>
      </section>
      <section data-view="options">
        ${button("view:overview", icon("back") + "Stratégie", 'class="rc-link"')}
        <div data-incidents></div>
        ${personalPanel()}
        <div class="rc-chrono rc-calibration" aria-live="polite"></div>
      </section>`;
  }

  function showView(name, focus = false) {
    const previous = view;
    view = name;
    for (const section of fields.querySelectorAll("[data-view]")) section.hidden = section.dataset.view !== view;
    find(".rc-review-title").hidden = view !== "overview";
    editor?.focusMap(view === "effort");
    if (focus) {
      fields.parentElement.scrollTop = fields.scrollTop = 0;
      const action = view === "overview" ? previous : "overview";
      find(`[data-view="${view}"] [data-do="view:${action}"]`)?.focus({ preventScroll: true });
    }
  }

  function decisionLabel() {
    find(".rc-decision").textContent = askStops
      ? "La course se met en pause pour te laisser décider."
      : "Le coureur gère son sac et s’arrête en cas d’alerte.";
  }

  function actions(result) {
    const back = step > PARCOURS ? button("step:" + (step - 1), icon("back"), 'aria-label="Étape précédente"') : "";
    const verdict = find(".rc-verdict");
    const controls = find(".rc-actions");
    if (step === DEPART) {
      const departure = departureControls(result);
      verdict.innerHTML = departure.verdict;
      controls.innerHTML = back + departure.actions;
      return;
    }
    const choosing = step === PARCOURS && changingRoute;
    const needsProfile = step === SAC && !hasProfile;
    const action = choosing ? "routes" : "step:" + (step + 1);
    const label = choosing ? "Valider le parcours" : needsProfile ? "Compléter mon profil" : steps[step + 1];
    verdict.innerHTML = needsProfile ? button("demo", "Essayer avec un profil fictif", 'class="rc-link"')
      : !hasProfile && !choosing ? button("demo", "Essayer sans profil", 'class="rc-link" aria-describedby="rc-demo-note"') +
        '<small id="rc-demo-note">Bilan non enregistré</small>' : "";
    controls.innerHTML = back + button(action, label + icon(needsProfile ? "user" : "next"),
      `class="rc-primary" ${route ? "" : "disabled"}`);
  }

  function render(reset = false) {
    if (dialog.open) return;
    if (reset) fields.parentElement.scrollTop = 0;
    const scroll = reset ? 0 : fields.scrollTop;
    const active = fields.contains(document.activeElement) ? document.activeElement : null;
    const position = active?.type === "search" ? active.selectionStart : null;
    if (!route) {
      step = PARCOURS;
      changingRoute = true;
    }
    if (!hasProfile && step === DEPART) step = SAC;
    map.hydration(step === SAC ? refills : []);
    if (step !== DEPART) map.section(null);
    const t = totals(inventory);
    if (route) estimate = estimatePack(inventory,reserve);
    const nav = find("nav");
    nav.innerHTML = steps.map((label, i) => button("step:" + i,
      `<span>${i < step ? icon("check") : i + 1}</span>${label}`,
      `${step === i ? 'aria-current="step"' : ""} ${!route && i ? "disabled" : ""}`)).join("");
    fields.innerHTML = [routeView, inventoryView, review][step](t);
    if (demo) fields.insertAdjacentHTML("afterbegin",
      `<div class="rc-demo"><strong>Profil fictif</strong> · 70 kg · VO₂max 50 · Bilan non enregistré
        ${button("cancel-demo", "Quitter l’essai", 'class="rc-link"')}</div>`);
    if (mobile) fields.prepend(nav);
    if (step === DEPART) {
      showView(view);
      decisionLabel();
      mountSections();
      setSoloShell(incidents, inventory.bag.vetements.some(v => v.impermeable));
      find("[data-incidents]").append(incidents);
    }
    forecast();
    fields.scrollTop = scroll;
    if (active?.type === "search" && step === PARCOURS && !custom && (changingRoute || !route)) {
      const search = find('input[type="search"]');
      search.focus({ preventScroll: true });
      search.setSelectionRange(position, position);
    } else if (active?.dataset.field) {
      find(`[data-field="${active.dataset.field}"]`)?.focus({ preventScroll: true });
    }
    find(".rc-summary").innerHTML =
      `${icon("bag")} ${mobile ? "" : "Charge totale"} <b>${fmt(t.kg + extraKg(), 2)} kg</b>${icon("drop")} ${fmt(t.litres, 2)} L <i>·</i> ${fmt(t.carbs)} g glucides`;
    find(".rc-summary").hidden = step === PARCOURS;
  }
  function error(message) {
    (dialog.open ? dialog : find(".rc-footer")).querySelector("[role=alert]").textContent = message;
  }
  function addStop(id) {
    if (step !== PARCOURS || !custom || !changingRoute) return;
    if (via.length >= 8) return error("Limite de 8 étapes atteinte.");
    via.push(id);
    refresh();
  }
  async function click(action) {
    const [key, val, id] = action.split(":");
    const { bag } = inventory;
    error("");
    switch (key) {
      case "baseline":
        if (projection?.arrived) {
          const { seconds, water, energy } = projection;
          baseline = { key: route.key, intensity, seconds, water, energy };
        }
        return updateComparison();
      case "clearBaseline":
        baseline = undefined;
        return updateComparison();
      case "exit":
        return exit(false);
      case "chrono-profile":
        window.pyren3dProfilOpen();
        document.getElementById("pf-tab-skills")?.click();
        document.getElementById("ca-title")?.focus();
        return;
      case "chrono-clear":
        setFinishHistory();
        intent = "auto";
        extendedStops = false;
        timings = undefined;
        return showChrono(projection);
      case "profile":
        return window.pyren3dProfilOpen("course");
      case "demo":
      case "cancel-demo":
        demo = action === "demo" && !profile().profile;
        hasProfile = demo || !!profile().profile;
        baseline = undefined;
        awaitingProfile = false;
        if (demo) step = step === PARCOURS ? SAC : DEPART;
        else if (step === DEPART) step = SAC;
        view = "overview";
        return render(true);
      case "kit": {
        const result = applyKit(inventory, val === "mountain", id);
        if (!result) return error("Vérifie la capacité du sac et les articles disponibles.");
        kit = {...result, name:val};
        render();
        return find("[data-kit-status]")?.focus();
      }
      case "ghost": {
        const reply = ask("ghost", { index: route.index, key: route.key });
        if (reply.opened) return exit(false, "explorer");
        return error(reply.error);
      }
      case "filters":
        showFilters();
        return refine.showModal();
      case "resetFilters":
        filters = {};
        tab = query = "";
        filterData();
        showFilters();
        return find(".rc-refine [autofocus]").focus();
      case "view":
        return showView(val, true);
      case "fix":
      case "pick": {
        const fixing = key === "fix";
        setPreview(root, false);
        if (val === "weather" || val === "route") {
          step = PARCOURS;
          changingRoute = val === "route";
          render(true);
          return find(val === "weather" ? '[data-field="weather"]' : '[data-field="start"]')?.focus();
        }
        if (val === "effort") return showView(val, true);
        const needs = [...new Set([...(route.needs || []), ...(projection?.missing || [])])];
        const type = fixing && val === "gear" ? projection?.missing?.find(k =>
          !inventory.gear[k]?.emporte || steepMismatch(needs,k,inventory.gear[k])) ?? id :
          val === "layer" && id === "warm" ? "warm" : "";
        return openPack(dialog, inventory, {
          group:val, type, needs, showBag:id === "packed",
          reserve, athlete:profile().profile, extraKg:extraKg(), hints:packHints,
          done:(draft,level) => {
            if (draft) {
              inventory = draft;
              reserve = level;
              kit = null;
            }
            render();
            returnToCold = type === "warm";
            (find(`[data-do="${action}"]`) || find(`[data-do^="pick:${val}:"]`) ||
              find('[aria-current="step"]'))?.focus({preventScroll:true});
          },
        });
      }
      case "routes":
        changingRoute = !changingRoute;
        return render(true);
      case "step":
        setPreview(root, false);
        if (+val === DEPART && !hasProfile) {
          awaitingProfile = true;
          return window.pyren3dProfilOpen("course");
        }
        step = +val;
        view = "overview";
        changingRoute = false;
        return render(true);
      case "route":
        changingRoute = false;
        route = data.routes[+val];
        preferred = route.key;
        preview();
        return render(true);
      case "filter":
        tab = val;
        fields.scrollTop = 0;
        return filterRoutes();
      case "custom":
      case "preset":
        custom = key === "custom";
        return refresh();
      case "remove":
        via.splice(+val, 1);
        return refresh();
      case "earlier":
        via.splice(+val - 1, 0, ...via.splice(+val, 1));
        return refresh();
      case "share": {
        const id = featured.id || location.hash.split("/")[1];
        const link = shareURL(location, { id }, mode);
        const copy = find('[data-do="share"]');
        navigator.clipboard?.writeText(link).then(() => {
          copy.textContent = "Lien copié";
        }).catch(() => error(link));
        if (!navigator.clipboard) error(link);
        return;
      }
      case "event":
        return focusEvent(+val);
      case "warning": {
        const alerts = projection.events
          .map((e, i) => (e.kind === "warning" ? i : -1))
          .filter((i) => i >= 0);
        return focusEvent(alerts.find((i) => i > selected) ?? alerts[0]);
      }
      case "earlierEvent":
        return focusEvent(selected - 1);
      case "laterEvent":
        return focusEvent(selected + 1);
      case "reload": {
        const reply = ask("bag");
        if (reply.error) return error(reply.error);
        inventory = reply;
        kit = null;
        break;
      }
      case "launch": {
        const launch = find('[data-do="launch"]');
        launch.disabled = true;
        const previous = !demo && await savedSolo().catch(() => null);
        if (!launch.isConnected || root.hidden) return;
        launch.disabled = false;
        if (previous && !confirm(gameText("Remplacer la reprise de cette sortie par le nouveau départ ?") + "\n" + gameText(saveSummary(previous)))) return;
        if ((weather().scenario || "live") !== mode)
          return error("Attendez la mise à jour des conditions météo.");
        const reply = ask("launch", {
          demo,
          key: route.key,
          catalogueName: route.catalogueName,
          index: route.index,
          bag,
          gear: inventory.gear,
          version: inventory.version,
          speed,
          personal: selectedAdjustments(),
          reserve,
          sections: sections(),
          intensity,
          ask: askStops,
          incidents: soloSettings(incidents),
          forecastMetrics: projection?.arrived ? projection.metrics : null,
          forecastSeconds: projection?.arrived ? projection.seconds : null,
          forecastEnergy: projection?.arrived ? projection.energy : null,
        });
        if (reply.started) {
          if (!demo) soloRecorder.begin(previous);
          return exit(true);
        }
        error(reply.error || "La simulation n’a pas pu démarrer.");
        if (reply.error?.includes("Rechargez"))
          find("[role=alert]").insertAdjacentHTML(
            "beforeend",
            button("reload", "Recharger mon sac"),
          );
        return;
      }
    }
    render();
  }
  root.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.map) {
      const on = map.control(b.dataset.map);
      if (on !== undefined) b.setAttribute("aria-pressed", on);
    } else if (b.dataset.do) {
      const keyboard = e.detail === 0;
      click(b.dataset.do);
      if (keyboard && !refine.open && root.isConnected && !root.hidden && !awaitingProfile && !/^(?:profile|view:|fix:|pick:)/.test(b.dataset.do)) {
        (find(`[data-do="${b.dataset.do}"]`) || find("[aria-current]"))?.focus({
          preventScroll: true,
        });
      }
    }
  };
  function filterRoutes() {
    const choices = matches(sorted, tab, query);
    if (!choices.includes(route)) {
      route = choices.find((r) => r.key === preferred) || choices[0];
      if (route) preferred = route.key;
      preview();
    }
    render();
  }
  function filterCount() {
    find(".rc-refine [role=status]").textContent = matches(sorted, tab, query).length + " parcours";
    find("[data-do=resetFilters]").hidden = !(tab || query || Object.keys(filters).length);
  }
  function showFilters() {
    const panel = find(".rc-criteria");
    panel.innerHTML = filterPanel(filters);
    panel.scrollTop = 0;
    filterCount();
  }
  // Keep the controls in place while typing. Update the route list once on return.
  refine.oninput = ({ target: el }) => {
    const [field, key] = el.dataset.field.split(":");
    if (field === "target") {
      const selected = [...refine.querySelectorAll('[data-field^="target:"]:checked')].map(e => e.dataset.field.slice(7));
      if (selected.length === Object.keys(targets).length) delete filters.targets;
      else filters.targets = selected;
    } else {
      const value = el.type === "checkbox" ? el.checked : el.type === "number" && el.value ? Math.max(0,el.valueAsNumber) : el.value;
      if (value === "" || value === false) delete filters[key];
      else filters[key] = value;
    }
    filterData();
    filterCount();
  };
  refine.onsubmit = refine.oncancel = event => {
    event.preventDefault();
    refine.close();
    filterRoutes();
    find('[data-do="filters"]')?.focus({ preventScroll:true });
  };
  root.oninput = (e) => {
    if (e.target.id === "rc-intensity") {
      intensity = e.target.valueAsNumber;
      find(".rc-effort-title output").textContent = intensity + " %";
      if (hasProfile) forecast();
      return;
    }
    if (e.target.type === "search") {
      query = e.target.value;
      filterRoutes();
    }
  };
  root.onchange = (e) => {
    const el = e.target;
    if (incidents.contains(el)) {
      if (hasProfile) forecast();
      find(".rc-summary b").textContent = fmt(totals(inventory).kg + extraKg(), 2) + " kg";
      return;
    }
    if (el.id === "rc-intent" || el.dataset.field === "extendedStops") {
      if (el.id === "rc-intent") intent = el.value;
      else extendedStops = el.checked;
      showChrono(projection);
      find(el.id === "rc-intent" ? "#rc-intent" : '[data-field="extendedStops"]')?.focus();
      return;
    }
    if (el.dataset.adjust) {
      if (el.checked) enabled.add(el.dataset.adjust);
      else enabled.delete(el.dataset.adjust);
      return forecast();
    }
    if (!el.dataset.field) return;
    switch (el.dataset.field) {
      case "weather":
        mode = el.value;
        previousWeather = "";
        setWeather(mode);
        return render();
      case "manage":
        askStops = el.value === "ask";
        return decisionLabel();
      case "speed":
        speed = +el.value;
        return;
      case "start":
        via = [];
        preferred = null;
        return refresh(el.value);
      case "stop":
        if (el.value !== "") addStop(+el.value);
        return;
      case "back":
        back = el.checked;
        return refresh();
    }
  };
  let prev = identity(profile());
  const from = location.hash.startsWith("#course/from/") ? location.hash.slice(13) : "";
  let start;
  try { start = decodeURIComponent(from); } catch { /* malformed link */ }
  refresh(featured?.start || start || new URLSearchParams(location.search).get("depart") || "Renclusa");
  const weatherStamp = (w) => JSON.stringify([w.mode, w.scenario, w.source, w.raw?.time, w.fetchedAtMs, w.offline]);
  const initialWeather = weather();
  let sceneMinute = initialWeather.sceneMinute;
  previousWeather = weatherStamp(initialWeather);
  const poll = setInterval(() => {
    if (find(".rc-space").inert || dialog.open || refine.open) return;
    const p = profile();
    if (p.open) return;
    // Cancelling setup leaves the draft and scroll position intact.
    if (awaitingProfile && p.profile) {
      step = DEPART;
      view = "overview";
      changingRoute = false;
      fields.parentElement.scrollTop = fields.scrollTop = 0;
    }
    awaitingProfile = false;
    const signature = identity(p);
    const latest = finishHistory(p.scope);
    const samples = window.pyren3dCourseSamples?.();
    const w = weather();
    const weatherKey = weatherStamp(w);
    const timeChanged = sceneMinute !== w.sceneMinute;
    sceneMinute = w.sceneMinute;
    if (
      latest !== timings || signature !== prev || samples !== observed ||
      weatherKey !== previousWeather ||
      (!loaded &&
        window.pyren3dWaterInfo &&
        JSON.parse(window.pyren3dWaterInfo() || "{}").loaded)
    ) {
      if (prev !== signature) {
        baseline = undefined;
        reserve = undefined;
      }
      if (prev !== signature || samples !== observed) enabled.clear();
      timings = latest;
      observed = samples;
      prev = signature;
      previousWeather = weatherKey;
      if (p.profile) demo = false;
      hasProfile = !!p.profile || demo;
      refresh();
    } else if (timeChanged) {
      // Only update the departure card. Keep the selector and any separate
      // strategy projection intact when the scene clock advances.
      const card = find(".rc-condition");
      if (card) {
        estimate = estimatePack(inventory, reserve);
        card.innerHTML = currentWeather();
      }
    }
  }, 400);
  return (launched) => {
    revision++;
    cancelAnimationFrame(nextFrame);
    clearInterval(poll);
    map.destroy(launched);
    if (!launched) {
      if (mode !== original) setWeather(original);
      ask("close");
    }
    root.onclick = root.onchange = root.oninput = null;
  };
}

function wire() {
  const root = document.getElementById("course");
  const dialog = document.getElementById("profil-dialog");
  let stop, timer, opened, featured, activeHash, terrainDeadline, worker, retry;
  // Keep the precise leg sequence in memory only. A shared link to the start
  // must never claim to reproduce a custom itinerary.
  root.prepareAgain = (route) => {
    retry = route;
    location.replace("#course/from/" + encodeURIComponent(route.start));
  };
  function exit(launched, target) {
    cancelAnimationFrame(timer);
    worker?.cancel();
    worker = undefined;
    if (stop) stop(launched);
    else if (window.pyren3dCourse && activeHash !== "#course/reprise") ask("close");
    stop = null;
    root.replaceChildren();
    root.hidden = true;
    document.body.classList.remove("course-mode");
    if (location.hash === activeHash) {
      const back = activeHash === "#course/reprise" ? "accueil" : "courses";
      location.replace("#" + (target || (launched ? "explorer" : back)));
    }
    featured = null;
    activeHash = null;
  }
  function backLabel() {
    if (activeHash === "#course/reprise") return "Retour à l’accueil";
    return "Itinéraires";
  }
  async function resume() {
    const status = root.querySelector("p");
    status.textContent = "Restauration de la sortie…";
    try {
      const previous = await savedSolo();
      if (!status.isConnected || location.hash !== "#course/reprise") return;
      if (!previous) {
        status.textContent = "Aucune sortie à reprendre sur cet appareil.";
        return;
      }
      const reply = ask("solo-resume", { checkpoint: previous.checkpoint });
      if (reply.started) {
        soloRecorder.begin(previous, reply.runId);
        return exit(true);
      }
      status.textContent = reply.error || "Cette sortie ne peut plus être reprise.";
    } catch {
      status.textContent = "Impossible de lire la sauvegarde. Réessaie depuis l’accueil.";
    }
  }
  function init() {
    if (root.hidden) return;
    if (activeHash === "#course/reprise") {
      if (!document.getElementById("fatal").hidden) return;
      // The first account sync changes the profile version. Restoring before
      // it completes would make the next frame end the newly resumed run.
      if (window.pyren3dCourse) {
        const info = window.pyren3dProfilInfo && profile();
        if (info?.version && (info.role === "visitor" || !["loading", "unknown"].includes(info.server_state)))
          return resume();
        terrainDeadline ??= performance.now() + 45000;
        if (performance.now() > terrainDeadline) {
          root.querySelector("p").textContent = "Le profil tarde à charger. Ta sauvegarde reste disponible sur l’accueil.";
          return;
        }
        root.querySelector("p").textContent = "Chargement du profil…";
      }
      timer = requestAnimationFrame(init);
      return;
    }
    // Let the first fine tiles settle before sampling the graph. Keep the
    // base terrain fallback when a detail request is slow or stalled.
    if (window.pyren3dCourse && terrainDeadline == null) {
      // Starting the renderer can be slow, especially just before a
      // fallback. Only time the trail network once the engine can read it.
      opened = performance.now();
      terrainDeadline = opened + 250;
    }
    // Fetch and compile the worker during the existing terrain wait.
    if (!worker && window.pyren3dProfilInfo && profile().profile) {
      worker = routeWorker();
      worker.available();
    }
    const inv = window.pyren3dCourse && ask("open", { waitForTerrain: performance.now() < terrainDeadline });
    if (!inv || inv.waiting) {
      // The recovery screen retries the current URL, including its route and weather.
      if (!document.getElementById("fatal").hidden) return;
      if (terrainDeadline != null && performance.now() - opened > 45000) {
        root.querySelector("p").textContent =
          "Le réseau de sentiers est indisponible. Rechargez la page pour réessayer.";
        return;
      }
      // The viewer consumes the trail and place extracts on animation frames.
      timer = requestAnimationFrame(init);
      return;
    }
    if (inv.error) {
      root.querySelector("p").textContent = inv.error;
      return;
    }
    root.innerHTML = frame();
    if (document.body.hasAttribute("data-mobile")) {
      const preview = document.createElement("button");
      preview.className = "rc-map-toggle";
      preview.onclick = () => setPreview(root, !root.hasAttribute("data-preview"));
      root.querySelector(".rc-head").append(preview);
      setPreview(root, false);
    }
    root.querySelector('[data-do="exit"]').innerHTML = icon("back") + backLabel();
    worker ??= routeWorker();
    stop = planner(root, inv, exit, featured, worker);
  }
  function sync() {
    if (location.hash !== "#course" && !location.hash.startsWith("#course/")) {
      if (!root.hidden) exit(false);
      return;
    }
    if (location.hash === activeHash) return;
    if (!root.hidden) exit(false);
    activeHash = location.hash;
    featured = retry ?? document.getElementById("home")?.courseForHash?.(activeHash);
    retry = null;
    document.body.classList.add("course-mode");
    terrainDeadline = undefined;
    root.hidden = false;
    root.innerHTML = `<div class="rc-loading"><h2>Trail</h2><p role="status">Chargement du relief et des sentiers…</p><button>Monde ouvert</button></div>`;
    root.querySelector("button").textContent = backLabel();
    root.querySelector("button").onclick = () => exit(false);
    init();
  }
  window.addEventListener(
    "keydown",
    (e) => {
      if (root.hidden || !dialog.hidden || e.target.closest?.("#feedback")) return;
      if (e.key !== "Escape" && e.target.closest?.("[data-timeline]")) return;
      e.stopImmediatePropagation();
      if (e.key !== "Escape" || root.querySelector("dialog[open]")) return;
      if (root.hasAttribute("data-preview")) return setPreview(root, false);
      if (["INPUT", "SELECT"].includes(e.target.tagName)) return;
      const back = root.querySelector('[data-view]:not([hidden]) [data-do="view:overview"]');
      if (back) back.click();
      else exit(false);
    },
    true,
  );
  window.addEventListener("hashchange", sync);
  sync();
}
if (typeof document !== "undefined") wire();

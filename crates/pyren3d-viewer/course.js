import { inventoryRows, inventoryGroups, foodArt } from "./race-pack.js";
import { mountTimeline, sectorInfo } from "./race-timeline.js";
import { circuitNote, isCircuit } from "./itineraries.js";
import { showPreview, soloPreview } from "./race-preparation.js";
import { routeWorker } from "./route-worker.js";
import { soloForm, soloSettings, setSoloShell } from "./solo-events.js";
import { finishHistory, predictFinish, setFinishHistory } from "./chrono.js";
import { courseMap, distances } from "./course-map.js";
import { shareURL } from "./home.js";

const steps = ["Tracé", "Météo", "Équipement", "Hydratation", "Alimentation", "Départ"];
const titles = [
  "Choisir le tracé",
  "Conditions météo",
  "S’équiper",
  "Prévoir l’eau",
  "Prévoir les vivres",
  "Stratégie de course",
];
export const equipment = { chaussures: "Chaussures", sac: "Sac de trail", batons: "Bâtons", crampons: "Crampons", piolet: "Piolet" };
// A route requiring a piolet also checks the crampons for steep terrain.
// Legacy and manually entered items have no usage restrictions.
export function steepMismatch(needs, key, item) {
  return (
    !!needs?.includes("piolet") &&
    (key === "crampons" || key === "piolet") &&
    !!item?.emporte &&
    item.usages?.pente_raide === false
  );
}

export function gearLabel(item, name) {
  return [item.nom || name, fmt(item.masse_kg * 1000) + " g", item.usages?.pente_raide && "pente raide"]
    .filter(Boolean)
    .join(" · ");
}

export const icons = {
  logo: "M1 20 9 5l4 7 3-5 7 13h-6l-4-8-5 8z",
  trail:
    "M8 5h8a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h8 M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  back: "M20 12H4m7-7-7 7 7 7",
  next: "M4 12h16m-7-7 7 7-7 7",
  check: "m4 12 5 5L20 6",
  fit: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6 M10 12h4m-2-2v4",
  layers: "m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
  bag: "M5 10a7 7 0 0 1 14 0v9q0 2-2 2H7q-2 0-2-2zM9 4V2h6v2M8 21v-8h8v8m-8-5h8",
  play: "M6 4v16l14-8z",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  rain: "M5 14a4 4 0 0 1 0-8A6 6 0 0 1 16 7a4 4 0 1 1 2 7H5M7 17l-1 3m6-3-1 3m6-3-1 3",
  snow: "M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M4 11l3-2-1-4m14 8-3 2 1 4M6 19l1-4-3-2M18 5l-1 4 3 2",
  wind: "M3 8h10a3 3 0 1 0-3-3M1 12h18a3 3 0 1 0-3-3M4 16h10a3 3 0 1 1-3 3",
  drop: "M12 2Q5 11 5 15a7 7 0 0 0 14 0q0-4-7-13Z",
  flag: "M5 22V3q4-2 8 0t7 0v10q-3 2-7 0t-8 0",
  watch: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  up: "m3 17 6-7 4 4 8-9m-6 0h6v6",
  down: "m3 7 6 7 4-4 8 9m-6 0h6v-6",
  close: "M6 6l12 12M18 6 6 18",
  pin: "M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
};
const icon = (k) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[k]}"/></svg>`;
export const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const fmt = (n, d = 0) =>
  n == null ? "?" : n.toLocaleString("fr-FR", { maximumFractionDigits: d });
const km = (m) => fmt(m / 1000, 1) + " km";
const duration = (s) =>
  `${Math.floor(Math.round(s / 60) / 60)} h ${String(Math.round(s / 60) % 60).padStart(2, "0")}`;
const button = (action, body, attrs = "") =>
  `<button type="button" data-do="${action}" ${attrs}>${body}</button>`;
const option = (id, label, picked) =>
  `<option value="${esc(id)}" ${picked ? "selected" : ""}>${esc(label)}</option>`;
const toggle = (field, label, value) =>
  `<label class="rc-check"><input type="checkbox" data-field="${field}" ${value ? "checked" : ""}>${label}</label>`;
const choice = (action, label, on) => button(action, label, `aria-pressed="${on}"`);
const credit =
  '<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com (CC BY 4.0)</a>';
const count = (n, label) => fmt(n) + " " + label + (n > 1 ? "s" : "");
const note = (s, warn = false) => `<p class="rc-note ${warn ? "warn" : ""}">${s}</p>`;
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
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

export function departureWeather(estimate, max, symbol, source) {
  const { temp, label, alt, wind, precip, top, startHour, day } = estimate;
  return `<div class="rc-meteo"><div>${icon(symbol)}<b>${fmt(temp, 1)} °C</b>${esc(label)}</div>
    <p>Départ à ${esc(startHour)} · ${fmt(alt)} m · Vent ${fmt(wind, 1)} km/h · ${fmt(precip, 1)} mm/h</p>
    ${top != null ? `<p>Point haut à ${fmt(max)} m · ${fmt(top, 1)} °C à l’heure du départ</p>` : ""}
    <small>${esc(day ? "Archive du " + day : source)} · ${credit}</small></div>`;
}

export function totals({ bag, gear }) {
  let g = 0,
    litres = 0,
    capacity = 0,
    carbs = 0,
    portions = 0;
  for (const item of Object.values(gear)) if (item.emporte) g += item.masse_kg * 1000;
  for (const layer of bag.vetements) g += layer.masse_g;
  for (const w of bag.contenants) {
    const l = w.contenance_l * w.quantite;
    g += (w.masse_vide_g || 0) * w.quantite;
    capacity += l;
    if (w.plein_au_depart) litres += l;
  }
  for (const f of bag.articles) {
    g += f.quantite * f.masse_g_par_portion;
    carbs += f.quantite * f.glucides_g_par_portion;
    portions += f.quantite;
  }
  return { kg: g / 1000 + litres, litres, capacity, carbs, portions };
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
    <div class="rc-footer"><div role="alert"></div><div class="rc-summary"></div><div class="rc-actions"></div></div>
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
  </section></div>`;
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

// Presets only add absent items to the draft. Never replace custom gear or portions.
export function completePack(inventory, mountain) {
  const { bag, catalog } = inventory;
  const items = [
    ["contenants", "water", "salomon-soft-flask-500-42", { quantite: 2, plein_au_depart: true }, 10],
    ["articles", "food", "maurten-gel-100", { quantite: mountain ? 6 : 3 }, 30],
    ["vetements", "layer", mountain ? "arcteryx-beta-sl-jacket-homme" : "patagonia-houdini-homme", { portee_au_depart: false }, 12],
  ];
  const additions = [];
  for (const [field, type, id, settings, limit] of items) {
    if (bag[field].some((item) => item.reference?.id === id)) continue;
    const product = catalog.find((e) => e.id === id)?.[type];
    if (!product || bag[field].length >= limit) return null;
    additions.push([field, { ...product, ...settings }]);
  }
  for (const [field, item] of additions) bag[field].push(item);
  return additions.map(([, item]) => item.nom);
}

const targets = { sommet: "Sommets", lac: "Lacs", col: "Cols", refuge: "Refuges" };
export function filterPanel(f, open) {
  const select = (field, label, options) =>
    `<label>${label}<select data-field="filter:${field}">${Object.entries(options)
      .map(([value, name]) => option(value, name, value === (f[field] || ""))).join("")}</select></label>`;
  const number = (field, label) =>
    `<label>${label}<input type="number" min="0" placeholder="Libre" data-field="filter:${field}" value="${f[field] ?? ""}"></label>`;
  const active = Object.keys(f).length;
  return `<details class="rc-refine" ${open ? "open" : ""}>
    <summary>Filtres et tri${active ? " · " + active : ""}</summary>
    <div class="rc-grid">
      ${number("min","Durée min. (min)")}${number("max","Durée max. (min)")}
      ${number("up","D+ max. (m)")}${number("alt","Altitude max. (m)")}
      ${select("grade","Difficulté max.",{"":"Toutes", ...Object.fromEntries([1,2,3,4,5,6].map(n => ["T"+n,"T"+n]))})}
      ${select("gear","Matériel accepté",{"":"Tous",aucun:"Aucun",crampons:"Crampons","crampons-piolet":"Crampons et piolet"})}
      ${Object.entries(targets).map(([key,label]) => toggle("target:"+key,label,!f.targets || f.targets.includes(key))).join("")}
    </div>
    ${toggle("filter:water", "Point d’eau ou refuge ouvert", f.water)}
    ${select("sort","Trier par",{"":"Durée",distance:"Distance",dplus:"Dénivelé",altitude:"Altitude décroissante",technicite:"Difficulté"})}
    ${button("resetFilters", "Réinitialiser les filtres")}
  </details>`;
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

export function reserveControl(athlete, reserve, compact = false) {
  if (!athlete) return "";
  const choices = [["low", "Faible"], ["normal", "Normale"], ["high", "Élevée"]];
  if (athlete.carb_stock_g != null) choices.push(["", fmt(athlete.carb_stock_g) + " g"]);
  const selected = reserve ?? (athlete.carb_stock_g != null ? "" : athlete.carbs ?? "normal");
  return `<h3>Réserve de glucides au départ</h3>
    <div class="rc-tabs" role="group" aria-label="Réserve de glucides au départ">${choices.map(([key, label]) => choice("reserve:" + key, label, selected === key)).join("")}</div>
    ${compact ? "" : `<p>Cette réserve détermine quand tu devras te ravitailler. Ton choix vaut pour cette course uniquement.</p>
    <h3>Vivres dans le sac</h3>`}`;
}

// A catalogue link selects one path, independently of filter and estimate order.
export function selectedRoute(data, selection) {
  if (!selection || data.start !== selection.start) return;
  return data.routes.find((r) => !r.custom && r.kind === selection.kind &&
    (selection.destId ? r.destId === selection.destId : r.dest === selection.dest));
}

function planner(root, inventory, exit, featured, worker) {
  const find = (s) => root.querySelector(s);
  const fields = find(".rc-form");
  let baseline;
  let observed = window.pyren3dCourseSamples?.();
  let timings = finishHistory(profile().scope);
  let intent = "auto", extendedStops = false;
  const enabled = new Set();
  const identity = (p) => JSON.stringify([p.scope, p.profile, p.form, p.downhill]);
  let decathlonOnly = false, filters = {}, refined = false, sorted = [], packMessage = "";
  const fullCatalog = new Set();
  const mobile = document.body.hasAttribute("data-mobile");
  let picker = "", changingRoute = false, profilePoints = [], effortKey, effortHost;
  let focusItem = "";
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
      const editor = mountTimeline(effortHost, { sectors }, course, null, map, next => {
        efforts = next;
        intensity = efforts[0].pace;
        if (hasProfile) forecast();
      });
      efforts = editor.plan.efforts;
      intensity = efforts[0].pace;
    } else target.append(effortHost);
  }
  function filterData() {
    const result = ask("filter", { filters });
    sorted = result.indices?.map((i) => data.routes[i]) || [];
    if (result.error) error(result.error);
  }
  const visibleProduct = (entry) => !decathlonOnly || entry.decathlon;
  const modes = [...document.querySelectorAll("#meteo-choices [data-meteo]")].map(
    (b) => b.dataset.meteo,
  );
  const original =
    weather().scenario ||
    document.querySelector("#meteo-choices [aria-checked=true]")?.dataset.meteo ||
    "live";
  let mode = original,
    step = 0,
    tab = "",
    via = [],
    back = true,
    custom = location.hash === "#course/custom",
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
    hasProfile = !!profile().profile,
    previousWeather = "";
  const atlas = document.body.dataset.habillage === "cretes";
  const map = courseMap(root, addStop, { atlas });
  let revision = 0;
  async function refresh(start) {
    const request = ++revision;
    cancelAnimationFrame(nextFrame);
    const space = find(".rc-space");
    const nav = find(".rc-head nav");
    space.inert = nav.inert = true;
    if (!data) fields.innerHTML = '<p role="status">Calcul des itinéraires…</p>';
    // Yield to input and paint without accumulating nested timer delays.
    let action = "routes";
    let times;
    const offload = hasProfile && worker.available();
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
        // The home planner opens on Tracé. Explicit routes go straight to weather.
        step = mobile || location.hash === "#course" ? 0 : 1;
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
    const index = routes.indexOf(route);
    if (index > 0 && !filters.sort) routes.unshift(...routes.splice(index, 1));
    return `<div class="rc-count">${routes.length} parcours${
      hasProfile && route ? button("ghost", "Fantôme GPX", 'title="Générer le fantôme du parcours sélectionné avec le sac enregistré"') : ""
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
     ${filterPanel(filters, refined)}<div class="rc-results">${results()}</div>`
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
  function currentWeather() {
    const w = weather();
    if ((w.scenario || "live") !== mode || estimate.temp == null)
      return note(
        w.offline
          ? "Météo indisponible. Choisissez un scénario enregistré."
          : "Chargement des conditions…",
      );
    return departureWeather(estimate, route.max, symbols[modes.indexOf(mode)], w.sourceLine);
  }
  function mobileRoute() {
    if (!route || changingRoute) return (route ? button("routes", "Garder ce parcours") : "") + trace();
    return `<div class="rc-selected"><h1>${esc(route.catalogueName ?? route.name)}</h1>
      <b>${km(route.m)} · D+ ${fmt(route.up)} m</b>${button("routes", "Modifier")}</div>
      ${meteo()}${button("profile", icon("user") + (hasProfile ? "Fiche athlète" : "Créer mon profil"))}`;
  }
  function inventoryView(t) {
    const {gear, bag} = inventory;

    const tile = (key, art, label, n, index) => button("pick:" + key + ":" + index,
      `<svg aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#${art}"/></svg><span>${esc(label)}</span>${n > 1 ? `<b>×${n}</b>` : ""}`);
    const contents = picker && ({
      gear: gearPanel,
      layer: () => items("vetements", "layer"),
      water: () => items("contenants", "water"),
      food: () => items("articles", "food"),
    })[picker]();
    const cold = estimate.isolation;
    const missing = (route.needs || []).filter(key => !gear[key]?.emporte).map(key => equipment[key]);
    const issues = [missing.length && "À vérifier · " + missing.join(", "), cold?.valid && cold.effective < cold.minimum && "Risque de froid au sommet",
      !refills.length && loaded && "Aucun point d’eau", fuelAlert()].filter(Boolean);
    return `<div class="rc-kits">${button("kit:light", "Kit léger")}${button("kit:mountain", "Kit montagne")}</div>
      <small role="status">${esc(packMessage)}</small>
      ${inventoryRows({
        gear: Object.keys(equipment).filter(k => gear[k]?.emporte).map(k => tile("gear", k, equipment[k], 1, k)),
        layer: bag.vetements.map((v, i) => tile("layer", "jacket", v.portee_au_depart ? "Porté" : "Au sac", 1, i)),
        water: bag.contenants.map((v, i) => tile("water", "flask", v.plein_au_depart ? fmt(v.contenance_l * 1000) + " ml" : "Vide", v.quantite, i)),
        food: bag.articles.map((v, i) => tile("food", foodArt(v.reference?.id), fmt(v.glucides_g_par_portion) + " g", v.quantite, i)),
      }, (key, title) => button("pick:" + key + ":all", icon("plus") + "Ajouter", `aria-label="Ajouter · ${title}"`))}
      ${issues.length ? note(esc(issues.join(" · ")), true) : ""}
      <p>${fmt(t.carbs * 3600 / Math.max(1, estimate.seconds ?? route.seconds))} g/h · ${count(t.portions, "portion")}</p>
      ${toggle("remind", "Rappels de ravitaillement", bag.rappel_actif)}
      ${reserveControl(profile().profile, reserve, true)}
      ${picker ? `<dialog class="rc-picker" aria-label="${inventoryGroups[picker]}"><header><b>${inventoryGroups[picker]}</b>${button("done", "Terminé")}</header>
      ${contents}${picker === "water" ? note(waterInfo()) + refills.map(w => `<p>${km(w.m)} · ${esc(w.title)} · ${w.potable ? "Eau indiquée potable" : "Potabilité non garantie"}</p>`).join("") : ""}</dialog>` : ""}`;
  }
  function meteo() {
    const share = mobile && selectedRoute(data, featured) === route
      ? button("share", "Copier le lien") : "";
    const choices = modes.map((k, i) => choice("weather:" + k, icon(symbols[i]) + scenarios[i], mode === k));
    return `<div class="rc-condition">${currentWeather()}</div>
      <h3>Météo du jour ou scénario évolutif sur 48 h</h3>
      <div class="rc-choices">${choices.join("")}</div>${share}`;
  }
  function gearPanel() {
    const { gear } = inventory;
    const b = estimate.isolation;
    const message = b?.valid
      ? note(
          `Isolation à ${fmt(route.max)} m en Z2 · ${fmt(b.effective, 2)} clo portés, minimum simulé de ${fmt(b.minimum, 2)} clo.<br>${credit}`,
          b.effective < b.minimum,
        )
      : "";
    const controls = `<div class="rc-kits">
      <h3>Compléter mon sac</h3>
      <p>Chaque kit inclut deux flasques de 500 ml.</p>
      ${button("kit:light", "Coupe-vent et 3 gels")}${button("kit:mountain", "Veste de pluie et 6 gels")}
      <p role="status">${esc(packMessage || "Les articles déjà présents restent inchangés. Vérifie les besoins du parcours.")}</p>
    </div>${message}<h3>Matériel technique</h3>`;
    return (mobile ? "" : controls) + `${gear.batons?.emporte ? `<label class="rc-control">Taille du coureur (cm) · facultatif<input type="number" min="100" max="230" data-field="stature" value="${Number(gear.batons.taille_cm) || ""}"></label>` : ""}${Object.entries(equipment)
      .map(([k, name]) => {
        const g = gear[k] ?? {},
          required = route?.needs?.includes(k);
        const opts = inventory.catalog.filter((e) => e.gear?.[0] === k && (!fullCatalog.has("layer") || visibleProduct(e)));
        return `<label class="rc-control">${name} ${required ? "<em>Signalé sur ce tracé</em>" : ""}<select data-field="gear:${k}">
       ${option("", "Ne pas emporter", !g.emporte)}
       ${g.emporte && !opts.some((e) => e.id === g.reference?.id) ? option("original", gearLabel(g, name), true) : ""}
       ${opts.map((e) => option(e.id, gearLabel(e.gear[1], name), g.emporte && e.id === g.reference?.id)).join("")}
      </select></label>${steepMismatch(route?.needs, k, g) ? note(`${name} · Choisis un modèle marqué « pente raide » pour ce tracé.`, true) : ""}`;
      })
      .join("")}` + (mobile ? "" : `<h3>Vêtements</h3><p>Les couches portées agissent dès le départ. Celles du sac restent disponibles en course.</p>${items("vetements", "layer")}`);
  }
  function items(field, key) {
    const list = inventory.bag[field];

    // Keep each product in place as quantities change.
    const all = fullCatalog.has(key) ? inventory.catalog.filter((e) => e[key] && visibleProduct(e)) : [];

    const rows = [
      ...list.filter((v) => !all.some((e) => v.reference?.id === e.id)),
      ...all.map((e) => list.find((v) => v.reference?.id === e.id) || e[key]),
    ];
    const browse = button("browse:" + key, mobile ? (fullCatalog.has(key) ? "Mon sac" : "+ Ajouter") : fullCatalog.has(key) ? "Voir uniquement mon sac" : "Personnaliser dans le catalogue", 'class="rc-browse" aria-expanded="' + fullCatalog.has(key) + '"');
    return browse + rows
      .map((v) => {
        const i = list.indexOf(v),
          added = i !== -1;
        const label =
          key === "layer"
            ? [
                v.masse_g + " g",
                v.impermeable ? "Imperméable" : v.coupe_vent ? "Coupe-vent" : v.type,
              ].join(" · ")
            : key === "water"
              ? `${fmt(v.contenance_l, 2)} L · ${fmt(v.masse_vide_g ?? 0)} g à vide${v.filtre ? " · Filtre" : ""}`
              : `${fmt(v.glucides_g_par_portion, 1)} g glucides · ${fmt(v.masse_g_par_portion, 1)} g`;
        const ref = field + ":" + i;
        return `<div class="rc-item ${added ? "packed" : ""}"><div><b>${esc(v.nom)}</b><small>${esc(label)}</small>
        ${added && key === "layer" ? toggle("wear:" + i, "Porté au départ", v.portee_au_depart) : ""}
        ${added && key === "water" ? toggle("fill:" + i, "Plein au départ", v.plein_au_depart) : ""}</div>
        ${
          !added
            ? button(
                `add:${field}:${v.reference.id}`,
                icon("plus"),
                `aria-label="Ajouter ${esc(v.nom)}"`,
              )
            : button(
                "less:" + ref,
                icon(key === "layer" ? "close" : "minus"),
                `aria-label="Retirer ${esc(v.nom)}"`,
              ) +
              (key !== "layer"
                ? `<strong>${v.quantite}</strong>` +
                  button(
                    "more:" + ref,
                    icon("plus"),
                    `aria-label="Ajouter ${esc(v.nom)}" ${v.quantite >= (key === "water" ? 9 : 99) ? "disabled" : ""}`,
                  )
                : "")
        }
       </div>`;
      })
      .join("");
  }
  function waterInfo() {
    if (!loaded) return "Données sur les points d’eau indisponibles.";
    return `${count(refills.length, "point")} d’eau sur le tracé${route.uncertain ? `, dont ${route.uncertain} sans garantie de potabilité` : ""}.`;
  }
  function waterPanel(t) {
    return `<div class="rc-total"><b>${fmt(t.litres, 2)} L</b> au départ · ${fmt(t.capacity, 2)} L de capacité</div>
     ${isCircuit(route) ? note(circuitNote) : ""}
     ${note(waterInfo())}
     ${refills.map((w, i) => `<div class="rc-item"><span class="rc-index rc-water">${i + 1}</span><div><b>${esc(w.title)}</b><small>${km(w.m)} · ${w.potable ? "Eau indiquée potable" : "Potabilité non garantie"}</small></div></div>`).join("")}
     ${estimate.sweat ? `<p>${esc(estimate.sweat)} · ${credit}</p>` : ""}<h3>Flasques et réservoirs</h3>${items("contenants", "water")}`;
  }
  function fuelAlert() {
    if (isCircuit(route) || !estimate.refuel) return "";
    return estimate.refuelAt
      ? `Réserves basses vers le km ${fmt(estimate.refuelAt / 1000, 1)} selon le modèle.`
      : "Ravitaillement nécessaire selon le modèle.";
  }
  function foodPanel(t) {
    return `${reserveControl(profile().profile, reserve)}
      <div class="rc-total"><b>${fmt(t.carbs)} g</b> de glucides · ${count(t.portions, "portion")}</div>${isCircuit(route) ? note(circuitNote) : fuelAlert() ? note(fuelAlert(), true) : ""}
      <p>${fmt((t.carbs * 3600) / Math.max(1, estimate.seconds ?? route.seconds))} g/h en répartissant les vivres sur la durée estimée de ${duration(estimate.seconds ?? route.seconds)}.</p>
      ${toggle("remind", "Activer les rappels de ravitaillement", inventory.bag.rappel_actif)}
      <h3>Gels, barres et boissons</h3>${items("articles", "food")}`;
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
    const fix = {
      "sac-vide": 4,
      "sans-plan": 4,
      "reserves-basses": 4,
      "flasques-vides": 3,
      deshydratation: 3,
      "source-non-garantie": 3,
      "froid-sans-couche": 2,
      "materiel-requis": 2,
      "sol-gele": 2,
      orage: 1,
    }[event.code];
    const detail = road.querySelector(".rc-warning");
    detail.hidden = event.kind !== "warning";
    detail.innerHTML = detail.hidden
      ? ""
      : esc(event.text) +
        (fix
          ? button(
              "step:" + fix,
              [
                "",
                "Modifier la météo",
                "Revoir l’équipement",
                "Revoir l’hydratation",
                "Revoir l’alimentation",
              ][fix],
            )
          : "");
    map.events(
      projection.events.map((e) => ({ m: e.m, color: tags[e.kind][2] })),
      i,
    );
  }

  function showChrono(result) {
    const target = find(".rc-chrono");
    const rows = finishHistory(profile().scope);
    if (!result?.arrived) {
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
    const details = target.querySelector("details")?.open;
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
    target.innerHTML = `<details${details ? " open" : ""}><summary>Chrono personnalisé · ${time} · ${label}</summary>
      <label>Objectif <select id="rc-intent">
        ${option("auto", "Auto selon l’intensité", intent === "auto")}
        ${option("training", "Entraînement", intent === "training")}
        ${option("race", "Compétition", intent === "race")}</select></label>
      ${toggle("extendedStops", "Prévoir de longues pauses", extendedStops)}
      ${intent === "auto" ? "Compétition à partir de 85 % d’intensité. " : ""}${summary}
      <br>${button("chrono-clear", "Retirer les chronos")}</details>`;
  }

  function updatePreparation() {
    const node = find("[data-preparation]");
    if (!node) return;
    showPreview(node, projection && soloPreview(projection, soloSettings(incidents),
      inventory.bag.vetements, intensity, totals(inventory).litres));
  }

  function showPlan(result) {
    showChrono(result);
    const summary = find(".rc-projection");
    if (result.error) {
      road.innerHTML = note(esc(result.error), true);
      summary.textContent = "Projection indisponible";
      find(".rc-stats > div:last-child strong").textContent = "Indisponible";
      find(".rc-bounds").textContent = "";
      return;
    }
    projection = result;
    updatePreparation();
    const { events, seconds, arrived, distance, energy, water, mean, zone, plan } = result;
    const time = arrived ? duration(seconds) : "Incomplet";
    find(".rc-stats > div:last-child").innerHTML =
      `<small>${icon("watch")}${arrived ? "Simul." : "Arrêt"} ${intensity} %</small><strong>${arrived ? time : km(distance)}</strong>`;
    summary.innerHTML = `<div><span>${arrived ? "Durée prévue" : "Arrêt prévu"}</span><b>${arrived ? time : km(distance)}</b></div>
      <div><span>Eau restante</span><b>${fmt(water, 2)} L</b></div><div><span>Réserves</span><b>${fmt(energy)} %</b></div>`;
    find(".rc-bounds").textContent =
      `Effort moyen ${fmt(mean * 100)} % · ${zone ? "Z" + zone : "Sous Z1"}`;
    find(".rc-meter").value = mean * 100;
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
    const active = step === 5 && hasProfile;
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
    find(".rc-meter").value = 0;
    road.innerHTML =
      '<div class="rc-computing">Simulation du parcours avec ton profil et ton sac…</div>';
    const batch = (first) => {
      const result = first
        ? ask("forecast", {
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
    if (observed) return courseAdjustments(ask("calibrate", { observations: observed }));
    return {};
  }
  function selectedAdjustments() {
    if (!enabled.size || prev !== identity(profile()) ||
        observed !== window.pyren3dCourseSamples?.()) return {};
    return Object.fromEntries(Object.entries(personalOptions()).filter(([k]) => enabled.has(k)));
  }
  function personalPanel() {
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
    const { gear, bag } = inventory;
    const missing = (route.needs || []).filter((k) => !gear[k]?.emporte).map((k) => equipment[k]);
    const issues = [
      missing.length ? "Matériel à vérifier · " + missing.join(", ") : "",
      ...Object.keys(equipment)
        .filter((k) => steepMismatch(route.needs, k, gear[k]))
        .map((k) => equipment[k] + " · usage « pente raide » manquant"),
      !t.litres ? "Départ sans eau" : "",
      !t.carbs ? "Aucun glucide emporté" : "",
    ].filter(Boolean);
    const item = (i, value) =>
      button(
        "step:" + i,
        `<span>${steps[i]}</span><b>${esc(value)}</b>${icon("next")}`,
        'class="rc-review"',
      );
    const modeCard = (ask, title, copy) =>
      choice(
        "manage:" + (ask ? "ask" : "auto"),
        `<b>${title}</b><span>${copy}</span>`,
        ask === askStops,
      );
    return `${!hasProfile ? button("profile", icon("user") + "Créer mon profil pour simuler", 'class="rc-profile"') : ""}
      ${profilePoints.length > 1 && route.m > 0 ? '<div data-section-host></div>' : `<div class="rc-effort-title"><label for="rc-intensity">Intensité au départ</label><output for="rc-intensity">${intensity} %</output></div>
      <input id="rc-intensity" type="range" min="0" max="100" step="1" value="${intensity}">
      <div class="rc-scale"><span>Marche douce</span><span>Maximum</span></div>`}
      ${hasProfile ? '<span class="rc-bounds">Simulation de l’effort…</span><progress class="rc-meter" aria-label="Effort moyen simulé" max="100" value="0"></progress>' : ""}
      ${hasProfile ? '<div class="rc-projection" aria-live="polite">Calcul en cours…</div><div class="rc-chrono rc-calibration" aria-live="polite"></div><small class="rc-plan"></small><div class="rc-compare" aria-live="polite"></div>' : ""}
      ${hasProfile ? personalPanel() : ""}
      <h3>Décisions en course</h3>
      <div class="rc-modes">${modeCard(false, "Automatique", "Le coureur gère son sac. Pause en cas d’alerte.")}${modeCard(true, "Me demander", "Tu valides chaque action et ajustes l’effort en pause.")}</div>
      <div data-incidents></div>
      <div data-preparation aria-live="polite" hidden></div>
      <h3>Vitesse de simulation</h3>
      <div class="rc-tabs">${[1, 2, 5, 10, 20, 50].map((n) => choice("speed:" + n, "×" + n, n === speed)).join("")}</div>
      ${issues.length ? note(issues.join(" · "), true) : ""}
      <details class="rc-review-pack"><summary>Vérifier la préparation · ${esc(scenarios[modes.indexOf(mode)])}</summary>
       ${item(0, data.starts.find((p) => p.id === data.start)?.name + " · " + km(route.m))}
       ${item(1, scenarios[modes.indexOf(mode)])}
       ${item(2, `${count(Object.values(gear).filter((g) => g.emporte).length, "outil")} · ${count(bag.vetements.length, "couche")}`)}
       ${item(3, fmt(t.litres, 2) + " L au départ")}${item(4, fmt(t.carbs) + " g de glucides")}
       ${route.refuges?.length ? note("Refuges ouverts sur le parcours · " + esc(route.refuges.join(", "))) : ""}
      </details>
      <p>Le lancement enregistre le sac. ${estimate.extrapolated ? "Certains passages dépassent la plage de référence du modèle." : ""} Les prévisions restent indicatives.</p>`;
  }
  function render(reset = false) {
    const scroll = reset ? 0 : fields.scrollTop;
    const active = fields.contains(document.activeElement) ? document.activeElement : null;
    const position = active?.type === "search" ? active.selectionStart : null;
    map.hydration(step === 3 || (mobile && step === 2) ? refills : []);
    if (step !== 5) map.section(null);
    const t = totals(inventory);
    if ((step || mobile) && route)
      estimate = ask("estimate", {
        reserve,
        intensity,
        index: route.index,
        key: route.key,
        bag: inventory.bag,
        gear: inventory.gear,
      });
    if (!route) step = 0;
    find("nav").innerHTML = mobile ? "" : steps
      .map((label, i) =>
        button(
          "step:" + i,
          `<span>${i < step ? icon("check") : i + 1}</span>${label}`,
          `${step === i ? 'aria-current="step"' : ""} ${!route && i ? "disabled" : ""}`,
        ),
      )
      .join("");
    const stages = [0, 2, 5];
    const page = stages.indexOf(step);
    const labels = ["Parcours", "Mon sac", "Stratégie"];
    const progress = mobile
      ? `<div class="rc-steps">${labels.map((label, i) => button("step:" + stages[i], (i + 1) + " · " + label, i === page ? 'aria-current="step"' : !route && i ? 'disabled' : '')).join("")}</div>`
      : `<small>Étape 0${step + 1} / 06</small>`;
    const dialogScroll = find(".rc-picker")?.scrollTop || 0;
    fields.innerHTML = mobile ? progress + (step === 0 ? mobileRoute() : step === 2 ? inventoryView(t) : review(t)) :
      `<div class="rc-heading">${progress}${button("profile", icon("user") + (hasProfile ? "Fiche athlète" : "Créer mon profil"))}</div><h1>${titles[step]}</h1>` +
      (fullCatalog.has([null, null, "layer", "water", "food"][step])
        ? `<div class="rc-tabs" role="group" aria-label="Filtrer le catalogue">${choice("catalog:all", "Toutes les marques", !decathlonOnly)}${choice("catalog:decathlon", "Decathlon", decathlonOnly)}</div>`
        : "") +
      [trace, meteo, gearPanel, waterPanel, foodPanel, review][step](t);
    const dialog = find(".rc-picker");
    if (dialog) {
      dialog.oncancel = event => { event.preventDefault(); click("done"); };
      dialog.showModal();
      dialog.scrollTop = dialogScroll;
      if (focusItem) {
        const target = picker === "gear"
          ? dialog.querySelector(`[data-field="gear:${focusItem}"]`)
          : dialog.querySelectorAll(".rc-item.packed")[Number(focusItem)];
        target?.scrollIntoView({ block: "center" });
        focusItem = "";
      }
    }
    if (step === 5) {
      mountSections();
      setSoloShell(incidents, inventory.bag.vetements.some(v => v.impermeable));
      find("[data-incidents]").append(incidents);
    }
    forecast();
    fields.scrollTop = scroll;
    if (active?.type === "search" && step === 0 && !custom && (!mobile || changingRoute || !route)) {
      const search = find('input[type="search"]');
      search.focus({ preventScroll: true });
      search.setSelectionRange(position, position);
    } else if (active?.dataset.field) {
      find(`[data-field="${active.dataset.field}"]`)?.focus({ preventScroll: true });
    }
    find(".rc-summary").innerHTML =
      `${icon("bag")} ${mobile ? "" : "Charge totale"} <b>${fmt(t.kg + extraKg(), 2)} kg</b>${icon("drop")} ${fmt(t.litres, 2)} L <i>·</i> ${fmt(t.carbs)} g glucides`;
    const last = step === 5;
    const next = mobile ? stages[page + 1] : step + 1;
    const previous = mobile ? stages[page - 1] : step - 1;
    find(".rc-actions").innerHTML =
      (step ? button("step:" + previous, icon("back"), 'aria-label="Étape précédente"') : "") +
      button(
        last ? (hasProfile ? "launch" : "profile") : "step:" + next,
        mobile && !last
          ? labels[page + 1] + icon("next")
          : last
          ? hasProfile
            ? (mobile ? "Démarrer " : "Lancer la simulation ") + icon("play")
            : "Compléter mon profil " + icon("user")
          : "Continuer vers " +
              ["", "la météo", "l’équipement", "l’hydratation", "l’alimentation", "le départ"][
                step + 1
              ] +
              icon("next"),
        `class="rc-primary" ${route ? "" : "disabled"}`,
      );
  }
  function error(message) {
    find("[role=alert]").textContent = message;
  }
  function addStop(id) {
    if (step !== 0 || !custom) return;
    if (via.length >= 8) return error("Limite de 8 étapes atteinte.");
    via.push(id);
    refresh();
  }
  function click(action) {
    const [key, val, id] = action.split(":");
    const { bag, catalog } = inventory;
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
        document.querySelector("#pf-calibration details")?.setAttribute("open", "");
        return;
      case "chrono-clear":
        setFinishHistory();
        intent = "auto";
        extendedStops = false;
        timings = undefined;
        return showChrono(projection);
      case "profile":
        return window.pyren3dProfilOpen();
      case "reserve":
        reserve = val || undefined;
        render();
        return find('[data-do="reserve:' + val + '"]')?.focus({ preventScroll: true });
      case "kit": {
        const added = completePack(inventory, val === "mountain");
        if (!added) return error("Vérifie la capacité du sac et les articles disponibles.");
        packMessage = mobile ? (added.length ? "Sac complété" : "Déjà dans le sac") : added.length ? "Ajout au brouillon · " + added.join(", ") : "Ces articles figurent déjà dans ton sac.";
        return render();
      }
      case "browse":
        if (fullCatalog.has(val)) fullCatalog.delete(val);
        else fullCatalog.add(val);
        render();
        return find(`[data-do="browse:${val}"]`).focus({preventScroll:true});
      case "ghost": {
        const reply = ask("ghost", { index: route.index, key: route.key });
        if (reply.opened) return exit(false, "explorer");
        return error(reply.error);
      }
      case "resetFilters":
        filters = {};
        tab = query = "";
        filterData();
        return filterRoutes();
      case "catalog":
        decathlonOnly = val === "decathlon";
        render(true);
        return find(`[data-do="${action}"]`).focus({ preventScroll: true });
      case "pick":
        picker = val;
        focusItem = id === "all" ? "" : id;
        if (id === "all") fullCatalog.add(val);
        return render();
      case "done": {
        const previous = picker;
        picker = "";
        fullCatalog.clear();
        render();
        return find(`[data-do^="pick:${previous}"]`)?.focus({ preventScroll: true });
      }
      case "routes":
        changingRoute = !changingRoute;
        return render(true);
      case "step":
        step = mobile ? (+val < 2 ? 0 : +val < 5 ? 2 : 5) : +val;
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
      case "weather":
        mode = val;
        previousWeather = "";
        setWeather(mode);
        break;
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
      case "manage":
        askStops = val === "ask";
        break;
      case "speed":
        speed = +val;
        break;
      case "add": {
        const type = { vetements: "layer", contenants: "water", articles: "food" }[val];
        if (bag[val].length >= { vetements: 12, contenants: 10, articles: 30 }[val])
          return error("Limite atteinte pour cette catégorie.");
        bag[val].push({ ...catalog.find((e) => e.id === id)[type] });
        break;
      }
      case "less":
        if (bag[val][id].quantite > 1) bag[val][id].quantite--;
        else bag[val].splice(+id, 1);
        break;
      case "more":
        bag[val][id].quantite++;
        break;
      case "reload":
        inventory = ask("bag");
        break;
      case "launch": {
        if ((weather().scenario || "live") !== mode)
          return error("Attendez la mise à jour des conditions météo.");
        const reply = ask("launch", {
          key: route.key,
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
        if (reply.started) return exit(true);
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
      if (keyboard && root.isConnected && !root.hidden && b.dataset.do !== "profile") {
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
  fields.addEventListener("toggle", (event) => {
    if (event.target.matches(".rc-refine") && fields.contains(event.target)) refined = event.target.open;
  }, true);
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
    const [field, i] = el.dataset.field.split(":");
    const { bag, gear, catalog } = inventory;
    switch (field) {
      case "target":
      case "filter":
        if (field === "target") {
          const selected = [...fields.querySelectorAll('[data-field^="target:"]:checked')].map((e) => e.dataset.field.slice(7));
          if (selected.length === Object.keys(targets).length) delete filters.targets;
          else filters.targets = selected;
        } else {
          const value = el.type === "checkbox" ? el.checked : el.type === "number" && el.value ? Math.max(0,el.valueAsNumber) : el.value;
          if (value === "" || value === false) delete filters[i];
          else filters[i] = value;
        }
        refined = true;
        filterData();
        return filterRoutes();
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
      case "stature":
        if (gear.batons) gear.batons.taille_cm = el.validity.valid && el.value ? +el.value : null;
        break;
      case "gear":
        gear[i] = el.value
          ? { ...catalog.find((r) => r.id === el.value).gear[1] }
          : { ...gear[i], emporte: false };
        break;
      case "wear":
        bag.vetements[i].portee_au_depart = el.checked;
        break;
      case "fill":
        bag.contenants[i].plein_au_depart = el.checked;
        break;
      case "remind":
        bag.rappel_actif = el.checked;
        break;
      case "ask":
        askStops = el.checked;
        break;
    }
    render();
  };
  let prev = identity(profile());
  const from = location.hash.startsWith("#course/from/") ? location.hash.slice(13) : "";
  let start;
  try { start = decodeURIComponent(from); } catch { /* malformed link */ }
  refresh(featured?.start || start || new URLSearchParams(location.search).get("depart") || "Renclusa");
  const weatherStamp = (w) => JSON.stringify([w.mode, w.scenario, w.raw?.time, w.fetchedAtMs, w.offline]);
  const initialWeather = weather();
  let sceneMinute = initialWeather.sceneMinute;
  previousWeather = weatherStamp(initialWeather);
  const poll = setInterval(() => {
    if (find(".rc-space").inert) return;
    const p = profile();
    if (p.open) return;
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
      hasProfile = !!p.profile;
      refresh();
    } else if (timeChanged && find(".rc-condition")) {
      // Keep the departure hour current without rebuilding the route list
      // or interrupting a separate strategy projection every minute.
      render();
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
  let stop, timer, opened, featured, activeHash, terrainDeadline, worker;
  function exit(launched, target) {
    cancelAnimationFrame(timer);
    worker?.cancel();
    worker = undefined;
    if (stop) stop(launched);
    else if (window.pyren3dCourse) ask("close");
    stop = null;
    root.replaceChildren();
    root.hidden = true;
    document.body.classList.remove("course-mode");
    if (location.hash === activeHash) {
      location.replace("#" + (target || (launched ? "explorer" : "courses")));
    }
    featured = null;
    activeHash = null;
  }
  function backLabel() {
    return "Itinéraires";
  }
  function init() {
    if (root.hidden) return;
    // Let the first fine tiles settle before sampling the graph. Keep the
    // base terrain fallback when a detail request is slow or stalled.
    if (window.pyren3dCourse) terrainDeadline ??= performance.now() + 250;
    // Fetch and compile the worker during the existing terrain wait.
    if (!worker && window.pyren3dProfilInfo && profile().profile) {
      worker = routeWorker();
      worker.available();
    }
    const inv = window.pyren3dCourse && ask("open", { waitForTerrain: performance.now() < terrainDeadline });
    if (!inv || inv.waiting) {
      if (performance.now() - opened > 45000) {
        root.querySelector("p").textContent =
          "Le réseau de sentiers est indisponible. Rechargez la page pour réessayer.";
        return;
      }
      if (!document.getElementById("fatal").hidden) return exit(false);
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
      preview.textContent = "Carte";
      preview.setAttribute("aria-expanded", "false");
      preview.onclick = () => {
        const open = root.toggleAttribute("data-preview");
        preview.textContent = open ? "Préparation" : "Carte";
        preview.setAttribute("aria-expanded", String(open));
        window.dispatchEvent(new Event("resize"));
      };
      root.removeAttribute("data-preview");
      root.querySelector(".rc-head").append(preview);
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
    featured = document.getElementById("home")?.courseForHash?.(activeHash);
    document.body.classList.add("course-mode");
    opened = performance.now();
    terrainDeadline = undefined;
    root.hidden = false;
    root.innerHTML = `<div class="rc-loading"><img src="/assets/app/mark.png" alt="" width="54" height="54"><p>Chargement du relief et des sentiers…</p><button>Monde ouvert</button></div>`;
    root.querySelector("button").textContent = backLabel();
    root.querySelector("button").onclick = () => exit(false);
    init();
  }
  window.addEventListener(
    "keydown",
    (e) => {
      if (root.hidden || !dialog.hidden || e.target.closest?.("#feedback")) return;
      e.stopImmediatePropagation();
      if (e.key === "Escape" && !["INPUT", "SELECT"].includes(e.target.tagName)) exit(false);
    },
    true,
  );
  window.addEventListener("hashchange", sync);
  sync();
}
if (typeof document !== "undefined") wire();

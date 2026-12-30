import { competitionFetch } from "./competition-api.js";
import { assetUrl } from "./public-assets.js";
import { packMarkup, mountPack } from "./race-pack.js";
import { forecastQueue, racePreview, advice } from "./race-preparation.js";
import { mountTimeline } from "./race-timeline.js";
import {
  conditions,
  raceSeconds,
  timeScales,
  courseStats,
  raceLimitHours,
  equipment,
  genericFoods,
  massLabel,
  suppliesOf,
  kitFields,
  product,
  kitIssue,
  raceNameIssue,
} from "./race-catalog.js";
import { pairingDialog, phoneButton } from "./race-phone.js";
import { currentClient } from "./auth.js";
import { raceStream, newer, refreshDelay } from "./race-stream.js";
import { updateDeadline } from "./race-decisions.js";
import { createLive } from "./race-live.js";
import { broadcast } from "./broadcast.js";
import { raceShot } from "./race-shot.js";
import { alertsMarkup, wireAlerts } from "./race-alerts.js";
import { accountId, accountToken } from "./access.js";
import { raceBib } from "./bib-account.js";
import { avatarIcon } from "./race-avatar.js";
import { confirmRealEntry } from "./sport-import.js";
import { courseMap, distances } from "./course-map.js";
import { loadRaceRoute } from "./race-routes.js";
import { circuitNote, distance, climb, isCircuit, types } from "./itineraries.js";

const timelines = new WeakMap();
const modes = { strategie: "Stratégie", realiste: "Réaliste" };
const initial = {
  flasks: 2,
  gels: 6,
  bars: 0,
  purees: 0,
  fleece: false,
  lamp: false,
  gloves: false,
  cup: false,
  rest: false,
  banana: false,
  poles: false,
  jacket: true,
  refill: false,
  finish: 0,
  climb: 62,
  descent: 68,
};
const fmt = new Intl.DateTimeFormat("fr-FR", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const idOK = (s) => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const pad = (n) => String(n).padStart(2, "0");
export const timer = (sec) =>
  [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map(pad).join(":");
const km = (m) => (m < 1000 ? m + " m" : (m / 1000).toFixed(2).replace(".", ",") + " km");
const mass = (p) => massLabel(suppliesOf(p).grams);
const icon = (name) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${name}"/></svg>`;
const enabled = () => !!document.querySelector('meta[name="competition-server"]');

async function raceRequest(payload, signal, authorization) {
  const response = await competitionFetch({
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authorization ?? "Bearer " + (await accountToken()),
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    body: JSON.stringify(payload),
  });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Serveur de compétition indisponible sur cette adresse.");
  const data = await response.json();
  if (!signal.aborted && data.sportRequired && /^#competitions?(\/|$)/.test(location.hash))
    location.replace("#athlete");
  return { response, data };
}

export function phaseCount(races, phase) {
  return phase === "all" ? races.length : races.filter(r => r.phase === phase).length;
}

export async function competitionAccess(signal) {
  if (!enabled()) return false;
  const { response, data } = await raceRequest({ op: "sport-access" }, signal);
  if (!response.ok) throw new Error("Vérification indisponible");
  return data.linked === true;
}

export async function upcomingCount(signal) {
  const { response, data } = await raceRequest({ op: "list" }, signal);
  if (!response.ok || !Array.isArray(data.races)) throw new Error("Calendrier indisponible");
  return phaseCount(data.races, "waiting");
}

const phases = {
  live: "En direct",
  waiting: "À venir",
  finished: "Terminées",
  cancelled: "Annulées",
};

function cardAction(r) {
  switch (r.phase) {
    case "waiting": return r.registered ? "Mon dossard" : r.entrants < 10 ? "Rejoindre" : "Complète";
    case "live": return r.canResume ? "Reprendre ma course" : "Suivre en direct";
    case "finished": return r.replay ? "Bilan et replay" : "Voir le bilan";
    case "cancelled": return "Annulée";
  }
}

export function competitionCards(races, routes, canDelete = false) {
  return Object.keys(phases).flatMap((phase) =>
    races.filter((r) => r.phase === phase && idOK(r.id) && Object.hasOwn(modes, r.mode))
      .sort((a, b) => {
        if (phase === "live" && !!a.canResume !== !!b.canResume) return a.canResume ? -1 : 1;
        return phase === "waiting" ? a.start - b.start : b.start - a.start;
      })
      .map((r) => {
        const route = routes.get(r.route);
        const image = !route || route.id.includes("--") ? "cretes-panorama" : "route-" + route.id;
        const count = phase === "waiting"
          ? `${r.entrants} / 10`
          : `${r.entrants} dossard${r.entrants > 1 ? "s" : ""}`;
        const link = `<a class="hm-card" href="#competition/${r.id}" data-mode="${r.mode}" data-phase="${phase}">
    <img loading="lazy" src="${escape(assetUrl("assets/" + image + ".webp"))}" alt="" width="640" height="960">
    <time datetime="${new Date(r.start).toISOString()}">${icon("calendar-event")}${fmt.format(r.start)}</time>
    <span class="an-route-name"><strong>${escape(route?.name ?? "Tracé indisponible")}</strong>
      ${route?.kind ? `<small>${types[route.kind]} · ${escape(route.from)}</small>` : ""}</span>
    ${route ? `<span class="an-stats">${icon("route")}${distance(route.m)} ${icon("mountain")}${climb(route.up)}</span>
    <canvas class="hm-spark" data-route="${escape(r.route)}" aria-label="Profil altimétrique de ${escape(route.name)}"></canvas>` : ""}
    <span class="an-registration">${modes[r.mode]} · ×${r.timeScale ?? 1} ${icon("users")}${count}</span>
    <span class="an-card-action">${cardAction(r)} ${icon("arrow-right")}</span>
  </a>`;
        if (!canDelete) return link;
        const label = escape(route?.name ?? "Compétition") + " · " + fmt.format(r.start);
        return `<div class="an-manage-card" data-phase="${phase}">${link}
          <button type="button" class="an-delete" data-delete="${r.id}" title="Supprimer la compétition"
            aria-label="Supprimer ${label}">${icon("trash")}</button></div>`;
      }),
  ).join("");
}

// The list is lazy-loaded. A tab opened before a deployment may still use
// the previous home stylesheet, so ship the overlay with its markup.
const manageStyles = `<style>
.an-manage-card:not([hidden]) { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; }
#home .an-manage-card .an-delete {
  position: absolute;
  top: 10px;
  left: 8px;
  width: 44px;
  height: 44px;
  justify-content: center;
  border-radius: 12px;
  background: #061529e6;
  color: white;
  font-size: 19px;
}
#home .an-delete:is(:hover, :focus-visible),
#home .an-confirm-delete [data-confirm] { color: white; background: #a42e1e; }
#home .an-confirm-delete footer { display: flex; gap: 8px; margin-top: 20px; }
#home .an-confirm-delete button {
  flex: 1;
  justify-content: center;
  min-height: 44px;
  border-radius: 12px;
  background: #e5ecf0;
  color: #102337;
}
#home .an-confirm-delete [role="alert"] { color: #a42e1e; }
</style>`;

export function mountCompetitions(root, routes, elevation) {
  const available = enabled();
  const create = icon("plus") + "Créer<span> une compétition</span>";
  root.innerHTML = `${manageStyles}<div class="hm-gallery-title">
    <h1 tabindex="-1">Compétitions</h1>
    ${available ? `<a href="#competition" aria-label="Créer une compétition">${create}</a>` : `<button disabled>${create}</button>`}
  </div>
  <div class="an-filters" role="group" aria-label="Filtrer les compétitions" hidden>
    ${Object.entries({all: "Toutes", ...phases}).map(([key, label]) =>
      `<button data-filter="${key}" aria-pressed="${key === "all"}">${label} <span></span></button>`).join("")}
  </div>
  <div role="status" class="an-list-status"></div>
  <div class="hm-cards"></div>`;
  root.querySelector("h1").focus({ preventScroll: true });
  const cards = root.querySelector(".hm-cards");
  const filters = root.querySelector(".an-filters");
  const status = root.querySelector(".an-list-status");
  if (!available) {
    status.textContent = "Serveur de compétition indisponible.";
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  const atlas = new Map(routes.map((route) => [route.id, route]));
  const buttons = filters.querySelectorAll("button");
  // Only keep profiles for visible cards, even when the archive spans many screens.
  const charts = new Map();
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && cards.contains(target) && !charts.has(target)) {
        charts.set(target, elevation(target, atlas.get(target.dataset.route).points));
      } else if (!isIntersecting) {
        charts.get(target)?.();
        charts.delete(target);
      }
    }
  }, { rootMargin: "200px" });
  function clearCharts() {
    observer.disconnect();
    charts.forEach((stop) => stop());
    charts.clear();
  }

  let previous, timer, pending, dialog;
  cards.addEventListener("click", (event) => {
    const button = event.target.closest("[data-delete]");
    if (!button || dialog) return;
    const card = button.closest(".an-manage-card");
    const id = button.dataset.delete;
    dialog = document.createElement("dialog");
    dialog.className = "an-pair an-confirm-delete";
    dialog.setAttribute("aria-labelledby", "an-delete-title");
    dialog.innerHTML = `<h2 id="an-delete-title">Supprimer la compétition ?</h2>
      <strong></strong>
      <p>La course, les dossards et le replay seront définitivement supprimés pour tout le monde.</p>
      <div role="alert"></div>
      <footer><button autofocus>Annuler</button><button data-confirm>Supprimer</button></footer>`;
    dialog.querySelector("strong").textContent =
      card.querySelector("strong").textContent + " · " + card.querySelector("time").textContent;
    const confirm = dialog.querySelector("[data-confirm]");
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.oncancel = (e) => { if (confirm.disabled) e.preventDefault(); };
    dialog.onclose = () => {
      dialog.remove();
      dialog = null;
      refresh();
    };
    confirm.onclick = async () => {
      for (const action of dialog.querySelectorAll("button")) action.disabled = true;
      confirm.textContent = "Suppression…";
      try {
        const { response, data } = await raceRequest({ op: "delete", id }, signal);
        if (!response.ok && !data.gone) throw new Error(data.error);
        dialog.close();
      } catch {
        if (signal.aborted) return;
        dialog.querySelector("[role=alert]").textContent = "Suppression impossible. Réessaie dans un instant.";
        for (const action of dialog.querySelectorAll("button")) action.disabled = false;
        confirm.textContent = "Supprimer";
      }
    };
    root.append(dialog);
    dialog.showModal();
    // Discard any list started before confirmation, even if it arrives after deletion.
    pending?.abort();
    pending = null;
  }, { signal });
  function filter(phase) {
    for (const button of buttons)
      button.setAttribute("aria-pressed", String(button.dataset.filter === phase));
    for (const card of cards.children)
      if (card.dataset.phase) card.hidden = phase !== "all" && phase !== card.dataset.phase;
  }
  for (const button of buttons)
    button.addEventListener("click", () => filter(button.dataset.filter), { signal });

  async function refresh() {
    clearTimeout(timer);
    if (pending || dialog || document.hidden || signal.aborted) return;
    const request = new AbortController();
    pending = request;
    let delay = 60000;
    try {
      const { response, data } = await raceRequest({ op: "list" }, AbortSignal.any([signal, request.signal]));
      if (request.signal.aborted) return;
      if (!response.ok || !Array.isArray(data.races)) throw new Error();
      const { races, now } = data;
      for (const race of races)
        if (race.start > now) delay = Math.min(delay, race.start - now);
      const canDelete = data.canDelete === true;
      const key = JSON.stringify([canDelete, races]);
      if (key === previous) {
        status.textContent = "";
        return;
      }
      const ids = new Set(races.map((r) => r.route).filter((id) => !atlas.has(id)));
      await Promise.all([...ids].map(async (id) => {
        const route = await loadRaceRoute(id, routes, { existing: true }).catch(() => null);
        if (route) atlas.set(id, route);
      }));
      if (signal.aborted || request.signal.aborted) return;
      status.classList.remove("hm-loading");
      status.textContent = "";
      const selected = filters.querySelector('[aria-pressed="true"]').dataset.filter;
      for (const button of buttons) {
        const phase = button.dataset.filter;
        const count = phaseCount(races, phase);
        button.querySelector("span").textContent = count;
        button.hidden = !count;
      }
      filters.hidden = !races.length;
      const focused = document.activeElement?.getAttribute("href");
      clearCharts();
      cards.innerHTML = competitionCards(races, atlas, canDelete) || `<p>${icon("flag-3")}Aucune compétition pour le moment.</p>`;
      filter(races.some((r) => r.phase === selected) ? selected : "all");
      for (const canvas of cards.querySelectorAll("canvas")) observer.observe(canvas);
      if (focused) Array.from(cards.querySelectorAll("a")).find((card) =>
        card.getAttribute("href") === focused)?.focus({ preventScroll: true });
      if ([...ids].every((id) => atlas.has(id))) previous = key;
    } catch {
      if (!signal.aborted && !request.signal.aborted) {
        status.classList.remove("hm-loading");
        status.innerHTML = 'Impossible d’actualiser les compétitions. <button>Réessayer</button>';
        status.querySelector("button").onclick = refresh;
      }
    } finally {
      if (pending === request) {
        pending = null;
        if (!signal.aborted && !document.hidden) timer = setTimeout(refresh, delay);
      }
    }
  }
  status.classList.add("hm-loading");
  status.textContent = "Chargement des compétitions…";
  document.addEventListener("visibilitychange", refresh, { signal });
  refresh();
  return () => {
    controller.abort();
    clearTimeout(timer);
    clearCharts();
  };
}

export function buildPlan(data) {
  const p = { manualDecisions: true };
  for (const [k, v] of Object.entries(initial))
    p[k] = typeof v === "boolean" ? data.has(k) : Number(data.get(k) ?? 0);
  if (data.get("heightCm")) p.heightCm = Number(data.get("heightCm"));
  if (data.has("kit")) Object.assign(p, kitFields(JSON.parse(data.get("kit"))));
  return p;
}
function number(key, label, n, min, max) {
  return `<label>${label}<input type="number" inputmode="numeric" name="${key}" value="${n}" min="${min}" max="${max}" required></label>`;
}
function checkbox(key, label, on) {
  return `<label class="an-check"><input name="${key}" type="checkbox" ${on ? "checked" : ""}>${label}</label>`;
}
const incidentHints = {
  off: "Pas de chutes, d’ampoules ni de crampes.",
  realiste: "Le risque varie selon le terrain et l’effort.",
  aventure: "Chutes, ampoules et crampes plus fréquentes.",
};

export function raceDeparture(weather, route) {
  const altitude = Math.round(route.points[0][2]).toLocaleString("fr-FR");
  return `Départ à ${altitude} m · ${departureConditions(weather, route)}. ${conditions[weather].detail}`;
}

function departureConditions(weather, route) {
  const sky = conditions[weather];
  const altitude = route.points[0][2];
  const delta = 6.5 * (altitude - sky.elevation) / 1000;
  const range = (values) => values.map(n => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 })).join(" à ");
  return `${range(sky.temp.map(t => t - delta))} °C · Vent ${range(sky.wind)} km/h`;
}

function raceSky(race, route) {
  const key = race.weather ?? (race.evolving ? "storm" : "cold");
  return [conditions[key].name + " · " + departureConditions(key, route), conditions[key].detail];
}

function choices(name, selected, items) {
  return `<div class="an-choices">${items.map(([value, label]) =>
    `<label>
      <input type="radio" name="${name}" value="${value}" ${selected === value ? "checked" : ""}>
      <svg viewBox="0 0 160 76" aria-hidden="true"><use href="assets/race-choices.svg#${value}"/></svg>
      ${label}
    </label>`
  ).join("")}</div>`;
}

export function raceConditions({ eventMode = "off", weather = "storm" }) {
  const variable = weather === "variable";
  return `<fieldset class="an-conditions" aria-describedby="incident-hint">
    <legend>Imprévus</legend>
    <small class="an-hint" id="incident-hint" aria-live="polite"></small>
    ${choices("eventMode", eventMode, [
      ["off", "Aucun"], ["realiste", "Réaliste"], ["aventure", "Imprévus renforcés"],
    ])}
  </fieldset>
  <fieldset class="an-conditions" aria-describedby="weather-hint">
    <legend>Météo</legend>
    <small class="an-hint" id="weather-hint" aria-live="polite"></small>
    ${choices("weather", variable ? "storm" : weather, [
      ["cold", "Froid"], ["storm", "Orage"], ["heat", "Chaleur"],
    ])}
    <label class="an-check" hidden><input type="checkbox" name="variableStorm" ${variable ? "checked" : ""}>Averse à heure variable</label>
  </fieldset>`;
}

function weatherSelection({ eventMode, weather, variableStorm }) {
  const available = eventMode.value !== "off" && weather.value === "storm";
  variableStorm.closest("label").hidden = !available;
  if (!available) variableStorm.checked = false;
  return variableStorm.checked ? "variable" : weather.value;
}

function steps(label, pages) {
  return `<div class="an-steps" role="tablist" aria-label="${label}">${pages.map(([id, title], i) =>
    `<button type="button" role="tab" id="${id}-tab" aria-controls="${id}" aria-selected="${!i}" tabindex="${i ? -1 : 0}">${title}</button>`
  ).join("")}</div>`;
}

function advance(target, title) {
  return `<button type="button" class="hm-primary" data-advance="${target}">${title} ${icon("arrow-right")}</button>`;
}

function organize(options) {
  const scale = Number(options.timeScale ?? 1);
  return `<form data-op="create">
 <h2>Créer une compétition</h2>
 ${steps("Créer une compétition", [["an-start", "Départ"], ["an-rules", "Conditions"]])}
 <div id="an-start" role="tabpanel" aria-labelledby="an-start-tab">
 <fieldset class="an-start" aria-describedby="start-hint">
 <legend>Date et heure <span>Heure locale</span></legend>
 <small class="an-hint" id="start-hint" aria-live="polite"></small>
 <div class="an-when">
   <label>${icon("calendar-event")}<span data-day></span>${icon("chevron-right")}
     <input type="date" name="startDay" aria-label="Date de départ" aria-describedby="start-error" required>
   </label>
   <label>${icon("clock")}<span data-hour></span>${icon("chevron-right")}
     <input type="time" name="startTime" aria-label="Heure de départ" aria-describedby="start-error" required>
   </label>
 </div>
 <div class="an-delays">${[5, 15, 30].map(n =>
   `<button type="button" data-delay="${n}">Dans ${n} min</button>`).join("")}</div>
 <span id="start-error" role="alert"></span>
 </fieldset>
 <fieldset class="an-speed" aria-describedby="speed-hint">
 <legend>Vitesse de course <span id="speed-info" aria-live="polite"></span></legend>
 <small class="an-hint" id="speed-hint" aria-live="polite"></small>
 <div class="an-modes">${timeScales.map((n) =>
    `<label><input type="radio" name="timeScale" value="${n}" ${n === scale ? "checked" : ""}>×${n}</label>`
  ).join("")}</div>
 </fieldset>
 <fieldset class="an-game" aria-describedby="mode-hint">
 <legend>Mode de jeu</legend>
 <small class="an-hint" id="mode-hint" aria-live="polite"></small>
 <div class="an-modes">
 <label><input type="radio" name="mode" value="strategie" ${options.mode !== "realiste" ? "checked" : ""}><b>Stratégie</b></label>
 <label><input type="radio" name="mode" value="realiste" ${options.mode === "realiste" ? "checked" : ""}><b>Réaliste</b></label></div>
 </fieldset>
 ${advance("an-rules", "Choisir les conditions")}
 </div>
 <div id="an-rules" role="tabpanel" aria-labelledby="an-rules-tab" hidden>
 <strong data-recap></strong>
 ${raceConditions(options)}
 <p>Course ouverte à tous les membres. Inscris-toi après la création pour courir.</p>
 <button class="hm-primary">Créer la compétition ${icon("arrow-right")}</button></div></form>`;
}

export function planSummary(race, route, plan, result) {
  switch (result.status) {
    case "pending": return ["Simulation du plan…"];
    case "blocked": return ["Passage bloqué", "Vérifie ton matériel technique."];
    case "withdrawn": return ["Abandon simulé", result.withdrawal];
    case "limit": return [`Arrivée non atteinte en ${raceLimitHours(route)} h`];
    case "finished": {
      const preview = racePreview(race, route, plan, plan.timeline, result);
      const minutes = Math.ceil(result.seconds / 60);
      const duration = minutes < 60 ? minutes + " min" : Math.floor(minutes / 60) + " h " + pad(minutes % 60);
      const profile = !preview.individual ? "" : result.personal ? " · Profil vérifié" : " · Profil de référence";
      const night = !result.night ? "" : result.night === result.seconds
        ? " · De nuit" : " · " + Math.ceil(result.night / 60) + " min de nuit";
      return ["Temps simulé " + duration + profile + night, advice(preview)[0]];
    }
    default: return ["Prévision indisponible"];
  }
}

function planOf(form) {
  return { ...buildPlan(new FormData(form)), timeline: timelines.get(form).plan };
}

function preparation(r, course, rematch) {
  const edit = !!r.me;
  const p = { ...initial };
  const saved = r.me?.plan ?? rematch?.plan;
  const useCatalogue = !saved || saved.kit !== undefined;
  for (const [k, value] of Object.entries(initial)) {
    if (typeof saved?.[k] === typeof value && (typeof value === "boolean" || Number.isInteger(saved[k])))
      p[k] = saved[k];
  }
  if (useCatalogue && saved?.heightCm) p.heightCm = saved.heightCm;
  if (useCatalogue) {
    const kit = kitIssue(saved?.kit) ? [] : saved.kit;
    Object.assign(p, kitFields(r.lighting ? kit : kit.filter(({ id }) => product(id).categorie !== "eclairage")));
  }
  return `<form data-op="${edit ? "prepare" : "join"}" class="an-prep" hidden>
 <div class="an-prep-head">
   <button type="button" class="an-link" data-lobby>${icon("arrow-left")} Course</button>
   <span>Départ dans <strong data-countdown></strong></span>
 </div>
 ${steps("Préparation de la course", [["an-bag", "Mon sac"], ["an-strategy", "Stratégie"], ["an-bib", "Dossard"]])}
 <div data-bag id="an-bag" role="tabpanel" aria-labelledby="an-bag-tab">
 ${
   useCatalogue
     ? packMarkup(p, course, r.lighting)
     : `<div data-legacy><h3>Équipement</h3>
 <div class="an-grid an-kit">${Object.entries(equipment)
   .filter(([, g]) => g.g)
   .map(([k, g]) => checkbox(k, g.label + " · " + g.g + " g", p[k]))
   .join("")}</div>
 <p>Sur les parcours enneigés, l’ancien sac inclut le poids des crampons et du piolet standard.</p>
 <p>De 20 h à 7 h, heure des Pyrénées, ton coureur marche si sa frontale est éteinte ou absente.</p>
 <h3>Eau et alimentation</h3>
 <div class="an-grid">${number("flasks", "Flasques de 500 ml", p.flasks, 0, 4)}${Object.values(genericFoods)
   .map((f) => number(f.key, f.label + " · " + f.g + " g", p[f.key], 0, 14))
   .join("")}</div>
 <button type="button" class="an-link" data-upgrade>Recomposer mon sac avec le catalogue</button>
 <p>Tu repars d’un sac vide. Tes consignes restent à vérifier avant d’enregistrer.</p></div>`
 }
 ${advance("an-strategy", "Régler ma stratégie")}
 </div>
 <div data-strategy id="an-strategy" role="tabpanel" aria-labelledby="an-strategy-tab" hidden>
 <div data-timeline></div>
 <fieldset data-station hidden><legend>Au ravito</legend>
 ${checkbox("refill", "Plein · 20 s par contenant à compléter", p.refill)}
 ${checkbox("cup", "Boire sur place · 200 ml · 10 s", p.cup)}
 ${course.banana ? checkbox("banana", "Manger une banane · 20 g de glucides · 30 s", p.banana) : ""}
 ${checkbox("rest", "Faire une pause · 2 min", p.rest)}
 </fieldset>
 ${advance("an-bib", "Vérifier mon plan")}
 </div>
 <div id="an-bib" role="tabpanel" aria-labelledby="an-bib-tab" hidden>
 ${edit ? `<h2>Dossard n° ${r.rows.find(row => row.me).bib}</h2>` : ""}
 ${edit ? "" : `<p data-name-issue hidden><span></span> <a class="an-link" href="#athlete">Modifier mon pseudo dans Athlète</a></p>
 <p class="an-identity"><span data-bib-avatar></span> <b data-bib-name translate="no"></b> <a class="an-link" href="#athlete">Modifier dans Athlète</a></p>`}
 <p data-load></p>
 <div data-forecast role="status"><strong></strong><p></p><button class="an-link" type="button" hidden>Relancer la simulation</button></div>
 <div class="tl-sheet">
   <h3>Feuille de route</h3>
   <ol class="tl-log" aria-label="Feuille de route"></ol>
   <p data-omitted role="status" hidden></p>
 </div>
 ${edit ? "" : "<p>Ton pseudo, ton avatar, tes temps et le replay sont visibles par les membres pendant 30 jours après le départ.</p>"}
 <div class="tl-confirm"><button class="hm-primary">${edit ? "Sauvegarder mon plan" : "Rejoindre la course"} ${icon("arrow-right")}</button></div>
 </div></form>`;
}

function mountSteps(form) {
  const tabs = [...form.querySelectorAll(".an-steps button")];
  tabs.forEach((tab, i) => {
    tab.onclick = () => stage(form, tab.getAttribute("aria-controls"));
    tab.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1
        : (i + (event.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length;
      tabs[next].click();
    };
  });
  form.querySelectorAll("[data-advance]").forEach((button) => {
    button.onclick = () => stage(form, button.dataset.advance);
  });
}

function stage(form, id) {
  const strategy = id === "an-strategy";
  const invalid = form.querySelector("#an-bag input:invalid");
  if (id !== "an-bag" && invalid) {
    stage(form, "an-bag");
    invalid.reportValidity();
    return;
  }
  if (id === "an-rules") {
    const { startDay, startTime } = form.elements;
    if (!startDay.validity.valid || !startTime.validity.valid) {
      stage(form, "an-start");
      form.reportValidity();
      return;
    }
  }
  if (id === "an-bib") {
    const kit = form.querySelector("[data-kit-summary]");
    form.querySelector("[data-load]").textContent = "Sac · " + (kit?.textContent ?? mass(buildPlan(new FormData(form))));
  }
  for (const tab of form.querySelectorAll(".an-steps button")) {
    const target = tab.getAttribute("aria-controls");
    const active = target === id;
    form.querySelector("#" + target).hidden = !active;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active) tab.focus({ preventScroll: true });
  }
  timelines.get(form)?.refresh(strategy);
  if (id === "an-bib") form.dispatchEvent(new Event("review-plan"));
  form.closest("#home").scrollTop = 0;
}
export function validStart(start, now = Date.now()) {
  return Number.isSafeInteger(start) && start >= now + 15000 && start <= now + 30 * 86400000;
}

function startError(form, text = "") {
  const input = form.elements.startTime;
  form.querySelector("#start-error").textContent = text;
  if (text) {
    stage(form, "an-start");
    input.setAttribute("aria-invalid", "true");
    input.focus();
    input.scrollIntoView({ block: "center" });
  } else input.removeAttribute("aria-invalid");
}

const dayFormat = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const localDay = d => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join("-");
const localTime = d => pad(d.getHours()) + ":" + pad(d.getMinutes());

export function departureTime({ delay, startDay, startTime }, now = Date.now()) {
  if (delay) return now + delay * 60000;
  const d = new Date(startDay + "T" + startTime);
  // A local time skipped by the spring clock change must not silently roll forward.
  return localDay(d) === startDay && localTime(d) === startTime ? d.getTime() : NaN;
}

function setHint(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function renderDeparture(form, delay, now = Date.now()) {
  const { startDay, startTime } = form.elements;
  setHint(form.querySelector("#start-hint"), delay
    ? "Le décompte commence à la création."
    : "Les inscriptions ferment à l’heure choisie.");
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(today.getDate() + 1);
  startDay.min = localDay(today);
  startDay.max = localDay(new Date(now + 30 * 86400000));
  if (delay) {
    const d = new Date(departureTime({ delay }, now));
    startDay.value = localDay(d);
    startTime.value = localTime(d);
  }
  const day = startDay.value;
  form.querySelector("[data-day]").textContent = !day ? "Date" :
    day === startDay.min ? "Aujourd’hui" : day === localDay(tomorrow) ? "Demain" :
    dayFormat.format(new Date(day + "T12:00"));
  form.querySelector("[data-hour]").textContent = startTime.value || "Heure";
  setHint(form.querySelector("[data-recap]"), [
    delay ? "Dans " + delay + " min" : form.querySelector("[data-day]").textContent + " à " + startTime.value,
    modes[form.elements.mode.value], "×" + form.elements.timeScale.value,
  ].join(" · "));
  for (const button of form.querySelectorAll("[data-delay]"))
    button.setAttribute("aria-pressed", Number(button.dataset.delay) === delay);
}
const ordinal = (n) => n + (n === 1 ? "<sup>er</sup>" : "<sup>e</sup>");
export function gap(row, leader) {
  if (row.status === "finished" && leader.status === "finished") {
    const diff = row.time - leader.time;
    return diff ? "+" + timer(diff) : "";
  }
  if (row.status === "running" && leader.m > row.m) return "à " + km(leader.m - row.m);
  return "";
}
function leaders(r) {
  const waiting = r.phase === "waiting" || r.phase === "cancelled";
  return `<h3>${waiting ? "Dossards" : r.phase === "live" ? "Classement en direct" : "Classement final"} <output>${r.rows.length} / 10</output></h3>
 ${r.rows
   .map(
     (p) => `<div class="an-row ${p.me ? "an-self" : ""}">
 <b>${p.rank ? ordinal(p.rank) : "#" + p.bib}</b>${avatarIcon(p.badge)}<span><bdi translate="no">${escape(p.name)}</bdi>${p.me ? " · toi" : ""}
 ${waiting ? "" : `<small>Dossard ${p.bib} · ${p.aid ? "Ravito " + timer(p.aid) : "En course"}${p.summit ? " · Point haut " + timer(p.summit) : ""}</small>`}</span>
 <strong>${waiting ? "" : p.status === "out" ? (p.withdrawn ? "Abandon" : p.blocked ? "Passage bloqué" : "Hors délai") : p.status === "finished" ? timer(p.time) : km(p.m)}<small>${gap(p, r.rows[0])}</small></strong></div>`,
   )
   .join("")}`;
}
function content(r, phone, route, rematch) {
  if (r.phase === "cancelled")
    return '<h2>Départ annulé</h2><p>Il fallait au moins deux inscrits au départ.</p><div data-leaders></div>';
  const full = !r.me && r.rows.length >= 10;
  return `<div data-lounge>
    <h2>${r.me ? "Dossard n° " + r.rows.find(row => row.me).bib : full ? "Course complète" : "Inscriptions ouvertes"}</h2>
    <div class="an-count">Départ dans <strong data-timer></strong></div>
    <p data-ready></p>
    ${full ? "" : `<button type="button" class="hm-primary" data-edit-plan>${r.me ? "Modifier ma préparation" : "Préparer mon dossard"} ${icon("arrow-right")}</button>`}
    ${phone ? "<p>Tu pilotes uniquement ton dossard sur cette course.</p>" :
      `<button class="an-link" data-share>${icon("share")} Copier le lien d’invitation</button><input data-url readonly hidden aria-label="Lien d’invitation">`}
    <div data-leaders></div>
    ${r.me && !phone ? phoneButton() : ""}
    ${r.me ? alertsMarkup() : ""}
  </div>
  ${full ? "" : preparation(r, route, rematch)}`;
}

function takeRematch(id) {
  try {
    const key = "aneto.rematch." + accountId();
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved && saved.id === id) {
      sessionStorage.removeItem(key);
      return saved;
    }
  } catch {}
}

export function competition(root, { id, trace, draft = {}, raceDraft, saveDraft, routes, grid, mobile, loadViewer, notify, phone }) {
  root.innerHTML = `<div class="hm-loading" role="status">${id ? "Chargement de la course…" : "Chargement du tracé…"}</div>
 <section class="an-course" hidden>
 ${phone ? '<button class="an-back" data-phone-exit>Déconnecter ce téléphone</button>' : `<a href="#competitions" class="an-back">${icon("arrow-left")} Compétitions</a>`}
 <h1></h1>
 <div class="an-meta" data-stats></div>
 <div class="an-meta" data-departure></div>
 <div class="an-meta" data-start></div>
 <div class="an-meta" data-mode></div>
 ${!id ? `<a class="an-back" href="#competition">${icon("route")} Changer de tracé</a>` : ""}
 <button type="button" class="an-map-link" data-review>${icon("map")} Voir le tracé</button>
 <button type="button" class="an-review" data-resume hidden>${icon("arrow-left")} Retour</button>
 <div class="hm-relief">
 <canvas class="race-map" aria-label="Parcours et dossards"></canvas>
 <div class="hm-loading" role="status">Chargement du relief…</div>
 <div class="race-scale"></div><canvas class="race-chart" aria-label="Profil de la course"></canvas>
 <small>© IGN / CNIG · Copernicus · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></small>
 </div>
 <ol class="an-points" data-points aria-label="Points de passage"></ol>
 <p data-sky hidden><span></span><span></span></p>
 </section>
 <section class="an-panel" hidden><p data-network role="alert" hidden></p><div data-body></div></section>`;
  const q = (selector) => root.querySelector(selector);
  const body = q("[data-body]");
  root.classList.add("an-before");
  const loading = q(":scope > .hm-loading");
  const panel = q(".an-panel");
  function showPanel() {
    loading.remove();
    panel.hidden = false;
  }
  const board = courseMap(root, null, { preview: true, atlas: true });
  let route, d;
  function showSettings(elements) {
    const weather = weatherSelection(elements);
    renderDeparture(elements.startDay.form, draft.delay);
    setHint(q("#incident-hint"), incidentHints[elements.eventMode.value]);
    setHint(q("#weather-hint"), raceDeparture(weather, route));
    setHint(q("#mode-hint"), elements.mode.value === "realiste"
      ? "Tes sorties vérifiées fixent tes aptitudes."
      : "Mêmes aptitudes pour tous.");
    const scale = Number(elements.timeScale.value);
    q("[data-start]").textContent = "2 à 10 joueurs";
    setHint(q("#speed-info"), scale === 1 ? "Temps réel" : "1 h de course en " + (60 / scale) + " min");
    setHint(q("#speed-hint"), scale === 1
      ? "La course continue même hors ligne."
      : `Tu as ${scale} fois moins de temps pour réagir.`);
    return weather;
  }
  function showCourse(c) {
    route = c;
    q(".an-course h1").textContent = c.name;
    q("[data-stats]").textContent = courseStats(c) + ` · Limite de ${raceLimitHours(c)} h`;
    if (isCircuit(c)) q("[data-stats]").textContent += " · " + circuitNote + " Ton athlète boit et mange automatiquement en complément de tes consignes.";
    q("[data-departure]").textContent = (types[c.kind] ?? "Boucle") + " · Depuis " + c.from;
    q(".race-chart").setAttribute("aria-label", "Profil · " + c.name);
    d = distances(route.points);
    const at = (m) => route.points[d.findIndex((x) => x >= (m / c.m) * d.at(-1))];
    const peak = route.points.reduce((a, b) => a[2] >= b[2] ? a : b);
    // Give the canvases their final dimensions before fitting the route.
    showPanel();
    q(".an-course").hidden = false;
    board.set(
      route.points,
      [{ x: peak[0], y: peak[1], alt: peak[2], kind: "sommet", name: "Point haut" }],
      null,
      grid,
    );
    board.hydration([{ label: "R", pos: at(c.aid) }]);
    const checkpoints = [
      [0, "Départ", route.points[0][2]],
      [c.aid, c.banana ? "R · Eau et fruit" : "R · Eau", c.aidAlt],
      [c.summit, "Point haut", c.peakAlt],
      [c.m, "Arrivée", route.points.at(-1)[2]],
    ];
    q("[data-points]").innerHTML = checkpoints
      .sort(([a], [b]) => a - b)
      .map(
        ([m, label, alt]) =>
          `<li><b>${label}</b>${km(m)}<small>${Math.round(alt).toLocaleString("fr-FR")} m</small></li>`,
      )
      .join("");
  }
  const uid = accountId();
  const resume = raceDraft?.id === id && raceDraft?.uid === uid && !phone ? raceDraft : null;
  const rematch = resume ?? takeRematch(id || undefined);
  let r,
    timerHandle,
    lastSync = 0,
    stopped = false,
    view = "",
    pending,
    refreshPending = false;
  const abort = new AbortController();
  const network = q("[data-network]");
  const url = () => location.origin + location.pathname + "#competition/" + id;
  function updateIdentity() {
    const form = q("form[data-op=join]");
    if (!form) return;
    const identity = raceBib(uid) ?? { name: "", badge: "sommet" };
    const { name, badge } = identity;
    const issue = raceNameIssue(name, r.rows);
    const note = form.querySelector("[data-name-issue]");
    note.hidden = !issue;
    note.querySelector("span").textContent = issue;
    form.querySelector(".tl-confirm button").hidden = !!issue;
    const label = form.querySelector("[data-bib-name]");
    const icon = form.querySelector("[data-bib-avatar]");
    if (icon.dataset.bibAvatar !== badge) {
      icon.dataset.bibAvatar = badge;
      icon.innerHTML = avatarIcon(badge);
    }
    label.textContent = name;
    label.parentElement.hidden = !!issue;
    return issue ? null : identity;
  }

  // One camera from the start pen through the results. Replacing the live
  // controls must not lose the bib or cut off the last runner's arrival.
  let scene, live, liveSignal, startMinute;
  const forecast = forecastQueue(async (plan, signal) => {
    const { response, data } = await raceRequest({ op: "forecast", id, plan }, signal, phone?.authorization);
    return response.ok ? data : { status: "error" };
  }, (plan, result) => {
    const panel = q("[data-forecast]");
    const [title, tip] = planSummary(r, route, plan, result);
    panel.querySelector("strong").textContent = title;
    panel.querySelector("p").textContent = tip ?? "";
    panel.querySelector("button").hidden = result.status !== "error";
  });
  abort.signal.addEventListener("abort", forecast.cancel);
  function camera() {
    return scene ??= broadcast({ root, route, d, board, mobile, loadViewer, notify, clock: timer, shot: raceShot() });
  }
  function updateTime() {
    if (!r && startMinute !== Math.floor(Date.now() / 60000)) {
      const form = q("form[data-op=create]");
      if (form && !form.inert) {
        startMinute = Math.floor(Date.now() / 60000);
        renderDeparture(form, draft.delay);
      }
    }
    if (r?.phase === "live" && (!r.me || r.me.state?.status === "running")) {
      const elapsed = q("[data-elapsed]");
      const age = performance.now() - lastSync;
      updateDeadline(root, raceSeconds(r, r.now + age), r.timeScale);
      if (elapsed) elapsed.textContent = timer(raceSeconds(r, r.now + Math.min(10000, age)));
    }
    const label = q("[data-timer]");
    if (label && r) {
      const left = r.start - r.now - performance.now() + lastSync;
      label.textContent = timer(Math.max(0, Math.ceil(left / 1000)));
      const countdown = q("[data-countdown]");
      if (countdown) countdown.textContent = label.textContent;
      // Prepare behind the lobby first. The overlay waits until five
      // seconds remain and at least two people have registered.
      if (r.phase === "waiting" && r.me && loadViewer && left <= 15000 && left > 0)
        camera().update(r, lastSync);
    }
  }
  function paint(force = false) {
    // Switching out of the athlete-only Wasm session reloads this URL.
    // Do it before opening the plan editor, never during the countdown.
    if (r?.phase === "waiting" && r.me && loadViewer && document.body.hasAttribute("data-athlete-only")) {
      void loadViewer();
      return;
    }
    if (r && ["live", "finished"].includes(r.phase)) {
      const liveKey = r.phase + "/" + !!r.me;
      if (view !== liveKey) {
        forecast.cancel();
        root.classList.remove("an-before", "an-map-open");
        liveSignal?.abort();
        liveSignal = new AbortController();
        board.section(null);
        live = createLive(
          {
            root,
            clock: timer,
            request,
            notify,
            mobile,
            phone,
            loadViewer,
            route,
            scene: camera(),
            signal: liveSignal.signal,
          },
          r,
        );
        view = liveKey;
      }
      live.update(r);
      scene.update(r, lastSync);
      updateTime();
      return;
    }
    if (scene && r?.phase === "cancelled") {
      scene.destroy();
      scene = undefined;
    }
    const key = r ? [r.phase, !!r.me, !r.me && r.rows.length === 10].join("/") : "create";
    if (force || view !== key) {
      view = key;
      board.section(null);
      forecast.cancel();
      body.innerHTML = r ? content(r, phone, route, rematch) : organize({ ...rematch, ...draft });
      root.classList.remove("an-map-open");
      q("[data-resume]").hidden = true;
      if (!r) {
        const form = body.querySelector("form");
        const { elements } = form;
        draft.delay ??= 15;
        if (!draft.delay) {
          elements.startDay.value = draft.startDay;
          elements.startTime.value = draft.startTime;
        }
        mountSteps(form);
        showSettings(elements);
        return;
      }
      const prep = body.querySelector(".an-prep");
      if (prep?.elements.kit) mountPack(prep);
      const upgrade = prep?.querySelector("[data-upgrade]");
      if (upgrade)
        upgrade.onclick = () => {
          const { lamp, gloves } = buildPlan(new FormData(prep));
          upgrade.closest("[data-legacy]").outerHTML = packMarkup({ kit: [], lamp, gloves }, route, r.lighting);
          mountPack(prep);
          prep.elements.kit.dispatchEvent(new Event("input", { bubbles: true }));
          prep.querySelector("[data-open-pack]").click();
        };
      if (prep) {
        mountSteps(prep);
        const simulate = () => forecast.update(planOf(prep));
        prep.addEventListener("review-plan", simulate);
        q("[data-forecast] button").onclick = simulate;
        if (r.me) prep.dataset.revision = r.me.revision;
        const lobby = q("[data-lounge]");
        const edit = q("[data-edit-plan]");
        edit.onclick = () => {
          lobby.hidden = true;
          prep.hidden = false;
          stage(prep, "an-bag");
        };
        q("[data-lobby]").onclick = () => {
          prep.hidden = true;
          lobby.hidden = false;
          timelines.get(prep).focusMap(false);
          root.parentElement.scrollTop = 0;
          edit.focus({ preventScroll: true });
          if (r.me && Number(prep.dataset.revision) !== r.me.revision) paint(true);
        };
        timelines.set(prep, mountTimeline(prep, r, route, r.me?.plan ?? rematch?.plan, board));
      }
      if (prep?.dataset.op === "join" && resume) {
        q("[data-edit-plan]").click();
        if (resume.strategy) stage(prep, "an-bib");
      }
      wireAlerts(root, r, abort.signal, phone);
      q("[data-mode]").textContent = modes[r.mode] +
        (r.digestDecisions ? " · " + (r.eventMode === "aventure" ? "Imprévus renforcés" : "Imprévus réalistes") : "");
      q("[data-start]").textContent = "Départ · " + fmt.format(r.start) + " · ×" + (r.timeScale ?? 1);
    }
    if (!r) return;
    const edit = q("form[data-op=prepare]");
    if (edit && Number(edit.dataset.revision) !== r.me.revision) {
      if (edit.hidden) return paint(true);
      edit.querySelector(".tl-confirm").innerHTML = '<p role="alert">Plan modifié ailleurs. Reviens à la course pour le recharger.</p>';
    }
    updateTime();
    if (q("[data-ready]"))
      q("[data-ready]").textContent = r.rows.length < 2
        ? r.rows.length ? "Il manque un deuxième coureur pour partir." : "Deux inscrits minimum pour partir."
        : r.me ? "Sac de " + mass(r.me.plan) + " · Départ automatique" : "";
    updateIdentity();
    const ranking = q("[data-leaders]");
    if (ranking) ranking.innerHTML = leaders(r);
  }
  function schedule() {
    clearTimeout(timerHandle);
    if (stopped || !id || pending || document.hidden || ["cancelled", "finished"].includes(r?.phase)) return;
    const delay = refreshDelay(r, stream.connected(), !network.hidden, performance.now() - lastSync);
    timerHandle = setTimeout(() => request("read"), delay);
  }
  function refresh() {
    if (pending) refreshPending = true;
    else request("read");
  }
  function accept(data, force = false) {
    if (stopped) return;
    if (!newer(r, data)) {
      if (force) paint(true);
      return;
    }
    const joinedElsewhere = r && !r.me && !data.me && r.rows.length < data.rows.length;
    network.hidden = true;
    lastSync = performance.now() - Math.max(0, (data.serverNow ?? data.now) - data.now);
    r = data;
    paint(force);
    stream.follow(r);
    schedule();
    if (joinedElsewhere) refresh();
  }
  const stream = raceStream(currentClient(), accept, refresh, schedule);
  async function request(op, fields = {}) {
    if (stopped) return;
    if (pending) {
      if (op === "read") return;
      if (pending.writing) return notify("Une consigne est déjà en cours.");
      pending.controller.abort();
    }
    clearTimeout(timerHandle);
    const task = { writing: op !== "read", controller: new AbortController() };
    pending = task;
    let retry = true;
    const writing = op !== "read";
    const entry = ["create", "join", "prepare"].includes(op) && body.querySelector("form");
    if (entry) entry.inert = true;
    if (writing) body.setAttribute("aria-busy", "true");
    try {
      const { response, data } = await raceRequest(
        { id, op, ...fields },
        AbortSignal.any([abort.signal, task.controller.signal]),
        phone?.authorization,
      );
      if (stopped || pending !== task) return;
      if (!response.ok) {
        if (data.gone) {
          retry = false;
          stream.close();
          if (phone) return phone.stop(data.error);
          notify(data.error);
          location.hash = "competitions";
          return;
        }
        if (entry && op === "create" && data.field === "start") {
          entry.inert = false;
          startError(entry, data.error);
          return;
        }
        if (response.status === 401) {
          if (phone) return phone.stop(data.error);
          stream.close();
          retry = false;
          throw new Error("Session refusée. Recharge la page pour te reconnecter.");
        }
        if (!writing && response.status === 400) retry = false;
        throw new Error(data.error);
      }
      network.hidden = true;

      if (op === "create") {
        if (rematch) {
          try {
            sessionStorage.setItem(
              "aneto.rematch." + accountId(),
              JSON.stringify({ ...rematch, id: data.id }),
            );
          } catch {}
        }
        location.hash = "competition/" + data.id;
        return;
      }
      if (!route) {
        const selected = await loadRaceRoute(data.route ?? "aneto", routes, { existing: true });
        if (stopped || pending !== task) return;
        showCourse(selected);
        q("[data-sky]").hidden = false;
        const [sky, detail] = raceSky(data, selected);
        q("[data-sky]").firstElementChild.textContent = sky;
        q("[data-sky]").lastElementChild.textContent = ". " + detail;
      }
      accept(data, op === "prepare");
      if (["join", "prepare"].includes(op)) root.parentElement.scrollTop = 0;
      if (op === "cheer") notify("Encouragement envoyé");
      if (op === "prepare") notify("Plan sauvegardé");
      if (op === "act" && fields.action === "pace") {
        notify("Effort confirmé · " + fields.value + " %");
        return data;
      }
      if (op === "act") notify("Consigne appliquée");
    } catch (error) {
      if (stopped || pending !== task) return;
      const message =
        error instanceof TypeError || error.name === "TimeoutError"
          ? "Connexion interrompue."
          : error.message;
      if (writing) {
        if (["digestion", "weather", "injury", "cramp", "pace"].includes(fields.action)) refreshPending = true;
        notify(fields.action === "pace" ? "Effort non confirmé. " + message : message);
        return false;
      } else {
        network.textContent = message + (retry ? " Nouvelle tentative automatique." : "");
        network.hidden = false;
        if (!r) {
          showPanel();
          body.innerHTML = phone
            ? '<button class="an-link" data-phone-exit>Déconnecter ce téléphone</button>'
            : '<a class="an-link" href="#competitions">Retour aux compétitions</a>';
        }
      }
    } finally {
      if (entry) entry.inert = false;
      if (pending === task) {
        pending = undefined;
        body.removeAttribute("aria-busy");
        const again = refreshPending;
        refreshPending = false;
        if (retry && again) request("read");
        else if (retry) schedule();
      }
    }
  }
  root.addEventListener("input", (e) => {
    const form = e.target.form;
    if (!form) return;
    if (form.dataset.op === "create") {
      if (e.target.name === "startDay" || e.target.name === "startTime") {
        draft.delay = 0;
        startError(form);
      }
      const weather = showSettings(form.elements);
      Object.assign(draft, Object.fromEntries(new FormData(form)), { weather });
    }
  });
  root.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target;
    const op = form.dataset.op;
    if (form.querySelector("#an-bib[hidden], #an-rules[hidden]")) return;
    if (op === "prepare" && Number(form.dataset.revision) !== r.me.revision) return;
    const timeline = timelines.get(form);
    if (timeline && !timeline.validate()) return;
    if (op === "prepare")
      return request(op, {
        revision: Number(form.dataset.revision),
        plan: planOf(form),
      });
    if (op === "create") {
      const start = departureTime({
        delay: draft.delay,
        startDay: form.elements.startDay.value,
        startTime: form.elements.startTime.value,
      });
      if (!validStart(start))
        return startError(form, "Choisis un départ entre 15 secondes et 30 jours à partir de maintenant.");
      return request(op, {
        start,
        mode: form.elements.mode.value,
        timeScale: Number(form.elements.timeScale.value),
        route: route.id,
        weather: weatherSelection(form.elements),
        eventMode: form.elements.eventMode.value,
      });
    }
    if (!updateIdentity()) return;
    const join = (ticket) => {
      const identity = updateIdentity();
      if (!identity || accountId() !== uid) return;
      return request("join", {
        plan: planOf(form),
        ...identity,
        ticket,
        consent: !!ticket,
      });
    };
    if (r.mode === "realiste") return confirmRealEntry(form, abort.signal, join);
    return join();
  });
  root.addEventListener("click", async (e) => {
    const picker = e.target.closest(".an-when input");
    if (picker && e.detail && picker.showPicker) {
      try { picker.showPicker(); } catch { /* The native field remains editable. */ }
      return;
    }
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.delay) {
      draft.delay = Number(b.dataset.delay);
      startError(b.form);
      return renderDeparture(b.form, draft.delay);
    }
    if (b.hasAttribute("data-review") || b.hasAttribute("data-resume")) {
      const open = b.hasAttribute("data-review");
      root.classList.toggle("an-map-open", open);
      q("[data-resume]").hidden = !open;
      q(open ? "[data-resume]" : "[data-review]").focus({ preventScroll: true });
      root.parentElement.scrollTop = 0;
      return;
    }
    if (phone && b.hasAttribute("data-phone-exit")) return phone.exit();
    if (!phone && b.hasAttribute("data-phone")) return pairingDialog(id, () => r, accept, abort.signal);
    if (!phone && b.hasAttribute("data-share")) {
      try {
        await navigator.clipboard.writeText(url());
        notify("Lien d’invitation copié");
      } catch {
        const input = q("[data-url]");
        if (input) {
          input.hidden = false;
          input.value = url();
          input.select();
        }
      }
    }
    if (b.dataset.raceAct)
      request("act", {
        action: b.dataset.raceAct,
        ...(b.dataset.choice && { episode: Number(b.dataset.episode), choice: b.dataset.choice }),
        value: Number(b.dataset.value || 0),
        revision: r.me.revision,
      });
  });
  if (!enabled()) {
    showPanel();
    body.innerHTML =
      '<h2>Compétitions</h2><p>Cette adresse propose le simulateur solo. Pour courir entre amis, ouvre le lien fourni par le serveur de compétition.</p><a class="an-link" href="#courses">Préparer une sortie en solo</a>';
  } else if (!id) {
    loadRaceRoute(trace, routes).then((selected) => {
      if (stopped) return;
      showCourse(selected);
      paint();
    }, () => {
      if (stopped) return;
      showPanel();
      body.innerHTML = '<p>Impossible de charger ce tracé.</p><a class="an-link" href="#competition">Choisir un tracé</a>';
    });
  } else if (!idOK(id)) {
    showPanel();
    body.innerHTML = '<h2>Lien de course invalide</h2><a href="#competition">Créer une compétition</a>';
  } else {
    request("read");
  }
  const clock = setInterval(updateTime, 200);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (enabled() && !document.hidden && idOK(id)) request("read");
    },
    { signal: abort.signal },
  );
  return () => {
    const entry = q("form[data-op=join]");
    if (entry && !entry.hidden && saveDraft && location.hash === "#athlete") {
      saveDraft({
        id,
        uid,
        strategy: !entry.querySelector("#an-bib").hidden,
        plan: planOf(entry),
      });
    }
    stopped = true;
    stream.close();
    liveSignal?.abort();
    scene?.destroy();
    clearTimeout(timerHandle);
    clearInterval(clock);
    abort.abort();
    board.destroy();
  };
}

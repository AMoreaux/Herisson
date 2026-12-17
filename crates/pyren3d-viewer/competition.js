import { forecastQueue, incidentHelp, racePreview, showPreview } from "./race-preparation.js";
import { packMarkup, mountPack } from "./race-pack.js";
import { mountTimeline } from "./race-timeline.js";
import {
  conditions,
  courseStats,
  equipment,
  genericFoods,
  massLabel,
  suppliesOf,
  kitFields,
  rainShell,
  product,
  kitIssue,
  waterCapacity,
  raceNameIssue,
} from "./race-catalog.js";
import { pairingDialog, phoneButton } from "./race-phone.js";
import { currentClient } from "./auth.js";
import { raceStream, newer, refreshDelay } from "./race-stream.js";
import { weatherPolicyMarkup } from "./race-weather.js";
import { injuryPolicyMarkup, policyMarkup, updateDeadline } from "./race-decisions.js";
import { createLive } from "./race-live.js";
import { alertsMarkup, wireAlerts } from "./race-alerts.js";
import { accountId, accountToken } from "./access.js";
import { raceBib } from "./bib-account.js";
import { avatarIcon } from "./race-avatar.js";
import { confirmRealEntry } from "./sport-import.js";
import { courseMap, distances } from "./course-map.js";
import { loadRaceRoute } from "./race-routes.js";
import { distance, climb, types } from "./itineraries.js";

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
const recordsKey = () => "aneto.races.v1." + accountId();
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
function historyList() {
  try {
    return JSON.parse(localStorage.getItem(recordsKey()) || "[]").filter(
      (x) =>
        idOK(x?.id) &&
        Object.hasOwn(modes, x.mode) &&
        Number.isSafeInteger(x.start) &&
        x.start > Date.now() - 30 * 86400000 &&
        Number.isFinite(new Date(x.start).getTime()),
    );
  } catch {
    return [];
  }
}
function remember(r) {
  const row = { route: r.route, id: r.id, start: r.start, mode: r.mode };
  localStorage.setItem(
    recordsKey(),
    JSON.stringify([row, ...historyList().filter((x) => x.id !== r.id)].slice(0, 20)),
  );
}
const enabled = () => !!document.querySelector('meta[name="aneto-server"]');

async function raceRequest(payload, signal, authorization) {
  const response = await fetch("/api/aneto", {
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
  return { response, data: await response.json() };
}

export function upcomingCards(races, now, routes) {
  const upcoming = races.filter((r) => r.start > now).sort((a, b) => a.start - b.start);
  const html = upcoming
    .map((r) => {
      const route = routes.find((row) => row.id === (r.route ?? "aneto"));
      if (!route) return `<a class="hm-card" href="#competition/${r.id}">${fmt.format(r.start)} · Tracé indisponible</a>`;
      const image = route.id.includes("--") ? "cretes-panorama" : "route-" + route.id;
      return `<a class="hm-card" href="#competition/${r.id}" data-mode="${r.mode}">
    <img src="assets/${escape(image)}.webp" alt="" width="640" height="960">
    <time datetime="${new Date(r.start).toISOString()}">${icon("calendar-event")}${fmt.format(r.start)}</time>
    <strong>${escape(route.name)} ${icon("arrow-right")}</strong>
    ${route.kind ? `<small>${types[route.kind]} · ${escape(route.from)}</small>` : ""}
    <span class="an-stats">${icon("route")}${distance(route.m)} ${icon("mountain")}${climb(route.up)}</span>
    <canvas class="hm-spark" data-route="${escape(route.id)}" aria-label="Profil altimétrique de ${escape(route.name)}"></canvas>
    <span class="an-registration">${modes[r.mode]} ${icon("users")}<span data-entrants="${r.id}">Inscrits…</span></span>
  </a>`;
    })
    .join("");
  return { html: html || `<p>${icon("flag-3")}Aucune compétition à venir.</p>`, next: upcoming[0]?.start };
}

export async function updateEntrants(label, signal, request = raceRequest) {
  const id = label.dataset.entrants;
  let text = "Inscrits indisponibles";
  try {
    const { response, data } = await request({ op: "read", id }, signal);
    if (response.ok && data.id === id && Array.isArray(data.rows)) {
      const n = data.rows.length;
      text = `${n} inscrit${n > 1 ? "s" : ""} sur 10`;
    }
  } catch {
    // A missing count must not hide the race or suggest that nobody signed up.
  }
  if (!signal.aborted) label.textContent = text;
}

function watchEntrants(cards) {
  const visible = new Set();
  const pending = new Set();
  const controller = new AbortController();
  const { signal } = controller;
  async function update(label) {
    if (document.hidden || pending.has(label)) return;
    pending.add(label);
    await updateEntrants(label, signal);
    pending.delete(label);
  }
  const observer = new IntersectionObserver((entries) => {
    if (signal.aborted) return;
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        visible.add(target);
        update(target);
      } else visible.delete(target);
    }
  });
  for (const label of cards.querySelectorAll("[data-entrants]")) observer.observe(label);
  function refresh() {
    visible.forEach(update);
  }
  const timer = setInterval(refresh, 30000);
  document.addEventListener("visibilitychange", refresh, { signal });
  return () => {
    controller.abort();
    observer.disconnect();
    clearInterval(timer);
  };
}

export function mountCompetitions(root, routes, elevation) {
  const available = enabled();
  const create = icon("plus") + "Créer une compétition";
  root.innerHTML = `<div class="hm-gallery-title">
    <h1 tabindex="-1">Compétitions</h1>
    ${available ? `<a href="#competition">${create}</a>` : `<button disabled>${create}</button>`}
  </div><div class="hm-cards"></div>`;
  root.querySelector("h1").focus({ preventScroll: true });
  const cards = root.querySelector(".hm-cards");
  if (!available) {
    cards.innerHTML = "<p>Serveur de compétition indisponible.</p>";
    return;
  }
  let dispose, revision = 0;
  async function refresh() {
    const current = ++revision;
    dispose?.();
    dispose = undefined;
    const history = historyList();
    const ids = new Set(
      history.filter((r) => r.start > Date.now() && typeof r.route === "string" && r.route.includes("--"))
        .map((r) => r.route),
    );
    const extra = await Promise.all([...ids].map((id) => loadRaceRoute(id, routes).catch(() => null)));
    if (current !== revision) return;
    const availableRoutes = routes.concat(extra.filter(Boolean));
    const { html, next } = upcomingCards(history, Date.now(), availableRoutes);
    cards.innerHTML = html;
    if (!next) return;
    const charts = Array.from(cards.querySelectorAll("canvas"), (canvas) =>
      elevation(canvas, availableRoutes.find((r) => r.id === canvas.dataset.route).points),
    );
    const stopCounts = watchEntrants(cards);
    // The 30-day registration window exceeds the browser's maximum timeout.
    const timer = setTimeout(refresh, Math.min(next - Date.now(), 2147483647));
    dispose = () => {
      clearTimeout(timer);
      stopCounts();
      charts.forEach((stop) => stop());
    };
  }
  function onStorage(event) {
    if (event.key === recordsKey() || event.key === null) refresh();
  }
  refresh();
  window.addEventListener("storage", onStorage);
  return () => {
    revision++;
    dispose?.();
    window.removeEventListener("storage", onStorage);
  };
}

export function buildPlan(data) {
  const p = {};
  for (const [k, v] of Object.entries(initial))
    p[k] = typeof v === "boolean" ? data.has(k) : Number(data.get(k) ?? 0);
  if (data.has("lampMode")) {
    p.lampMode = Number(data.get("lampMode"));
    p.autoSwap = data.has("autoSwap");
  }
  if (data.has("rainPolicy"))
    p.weatherPolicy = { rain: data.get("rainPolicy"), gust: data.get("gustPolicy") };
  if (p.weatherPolicy && data.has("clearingPolicy")) p.weatherPolicy.clearing = data.get("clearingPolicy");
  if (data.has("blisterPolicy")) p.blisterPolicy = data.get("blisterPolicy");
  if (data.has("injuryPolicy")) p.injuryPolicy = data.get("injuryPolicy");
  if (data.has("digestPolicy")) p.digestPolicy = data.get("digestPolicy");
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
function organize(route, options) {
  const weather = Object.entries(conditions)
    .map(([id, c]) => `<option value="${id}" ${options.weather === id ? "selected" : ""}>${c.name}</option>`)
    .join("");
  return `<form data-op="create">
 <h2>Créer une compétition</h2>
 <div class="an-selected"><strong>${escape(route.name)}</strong>
 <a class="an-link" href="#competition">${icon("route")} Changer de tracé</a></div>
 <label>Départ · heure locale<input type="datetime-local" name="start" value="${options.start ?? dateInput()}" aria-describedby="start-error" required><span data-start-error id="start-error" role="alert"></span></label>
 <label>Imprévus de course<select name="eventMode">
 <option value="off">Désactivés</option>
 <option value="realiste" ${options.eventMode === "realiste" ? "selected" : ""}>Réaliste</option>
 <option value="aventure" ${options.eventMode === "aventure" ? "selected" : ""}>Aventure</option></select></label>
 <p>Les deux niveaux d’imprévus sont indépendants du profil sportif. ${incidentHelp}</p>
 <label>Météo simulée<select name="weather">${weather}</select></label>
 <p data-forecast aria-live="polite"></p>
 <h3>Mode de jeu</h3>
 <div class="an-modes">
 <label><input type="radio" name="mode" value="strategie" ${options.mode !== "realiste" ? "checked" : ""}><b>Stratégie</b><span>Même potentiel pour tous</span></label>
 <label><input type="radio" name="mode" value="realiste" ${options.mode === "realiste" ? "checked" : ""}><b>Réaliste</b><span>Profil sportif vérifié à l’inscription</span></label></div>
 <p>Tu obtiendras un lien privé. Chacun prépare son sac et sa stratégie avant de prendre un dossard, toi aussi.</p>
 <button class="hm-primary">Créer la compétition ${icon("arrow-right")}</button></form>`;
}

function supplies(p) {
  return `${mass(p)} · ${waterCapacity(p)} ml d’eau · ${suppliesOf(p).carbs} g de glucides`;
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
    p.lampMode = saved?.light?.mode ?? saved?.lampMode;
    p.autoSwap = saved?.light?.auto ?? saved?.autoSwap;
  }
  return `<form data-op="${edit ? "prepare" : "join"}" class="an-prep">
 <div class="an-steps" role="tablist" aria-label="Préparation de la course">
   <button type="button" role="tab" id="an-bag-tab" aria-controls="an-bag" aria-selected="true">1 · Mon sac</button>
   <button type="button" role="tab" id="an-strategy-tab" aria-controls="an-strategy" aria-selected="false" tabindex="-1">2 · Ma stratégie</button>
 </div>
 <button type="button" class="an-review" data-review>${icon("map")} Revoir le tracé et la météo</button>
 <div data-bag id="an-bag" role="tabpanel" aria-labelledby="an-bag-tab">
 ${
   useCatalogue
     ? packMarkup(p, course, r.requirements, r.lighting)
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
 <p data-supplies aria-live="polite">${supplies(p)}</p>
 <div data-preparation aria-live="polite"></div>
 <p>Le ravito au km ${(course.aid / 1000).toLocaleString("fr-FR")} propose de l’eau${course.banana ? " et une banane" : ""}. Tu peux aussi t’y arrêter deux minutes.</p>
 </div>
 <div data-strategy id="an-strategy" role="tabpanel" aria-labelledby="an-strategy-tab" hidden>
 <p data-supplies>${supplies(p)}</p>
 <div data-timeline></div>
 <fieldset data-station hidden><legend>Au ravito</legend>
 ${checkbox("refill", "Plein · 20 s par contenant à compléter", p.refill)}
 ${checkbox("cup", "Boire sur place · 200 ml · 10 s", p.cup)}
 ${course.banana ? checkbox("banana", "Manger une banane · 20 g de glucides · 30 s", p.banana) : ""}
 ${checkbox("rest", "Faire une pause · 2 min", p.rest)}
 </fieldset>
 ${r.digestDecisions ? policyMarkup(saved?.digestPolicy) : ""}
 ${r.injuryDecisions ? injuryPolicyMarkup(saved?.injuryPolicy, r.injuryRules, saved?.blisterPolicy) : ""}
 ${r.weatherDecisions ? weatherPolicyMarkup(saved?.weatherPolicy, rainShell(p, r.shellDecisions), r.shellDecisions) : ""}
 <div data-preparation aria-live="polite"></div>
 <div class="tl-confirm">
 ${edit ? "" : `<p data-name-issue hidden><span></span> <a class="an-link" href="#athlete">Modifier mon pseudo dans Athlète</a></p>`}
 <button class="hm-primary">${edit ? "Sauvegarder mon plan" : "Rejoindre la course"} ${icon("arrow-right")}</button></div>
 ${edit ? "" : '<p><span data-bib-avatar></span> <b data-bib-name></b> · <a class="an-link" href="#athlete">Modifier dans Athlète</a><br>Ton pseudo, ton avatar et tes temps sont visibles par les personnes qui ont le lien. Résultats disponibles 30 jours.</p>'}
 </div></form>`;
}

function mountSteps(form) {
  const tabs = form.querySelectorAll(".an-steps button");
  tabs.forEach((tab, i) => {
    tab.onclick = () => {
      if (tab.getAttribute("aria-selected") !== "true") stage(form, i === 1);
    };
    tab.onkeydown = (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - i;
      tabs[next].click();
    };
  });
}

function stage(form, strategy) {
  if (strategy && form.elements.heightCm && !form.elements.heightCm.reportValidity()) return;
  form.querySelector("[data-bag]").hidden = strategy;
  form.querySelector("[data-strategy]").hidden = !strategy;
  const tabs = form.querySelectorAll(".an-steps button");
  tabs.forEach((tab, i) => {
    const active = i === Number(strategy);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  timelines.get(form)?.refresh(strategy);
  tabs[Number(strategy)].focus({ preventScroll: true });
  form.scrollIntoView({ block: "start" });
}
export function validStart(start, now = Date.now()) {
  return Number.isSafeInteger(start) && start >= now + 15000 && start <= now + 30 * 86400000;
}

function startError(form, text = "") {
  const input = form.elements.start;
  form.querySelector("[data-start-error]").textContent = text;
  if (text) {
    input.setAttribute("aria-invalid", "true");
    input.focus();
    input.scrollIntoView({ block: "center" });
  } else input.removeAttribute("aria-invalid");
}

function dateInput() {
  const d = new Date(Date.now() + 11 * 60000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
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
 <b>${p.rank ? ordinal(p.rank) : "#" + p.bib}</b>${avatarIcon(p.badge)}<span>${escape(p.name)}${p.me ? " · toi" : ""}
 ${waiting ? "" : `<small>Dossard ${p.bib} · ${p.aid ? "Ravito " + timer(p.aid) : "En course"}${p.summit ? " · Point haut " + timer(p.summit) : ""}</small>`}</span>
 <strong>${waiting ? "Inscrit" : p.status === "out" ? (p.blocked ? "Passage bloqué" : "Hors délai") : p.status === "finished" ? timer(p.time) : km(p.m)}<small>${gap(p, r.rows[0])}</small></strong></div>`,
   )
   .join("")}`;
}
function content(r, phone, route, rematch) {
  const waiting = r.phase === "waiting";
  return `${r.phase === "cancelled" ? "<h2>Départ annulé</h2><p>Il fallait au moins deux inscrits au départ.</p>" : ""}
 ${waiting ? `<h2>${r.me ? "Avant le départ" : r.rows.length < 10 ? "Rejoindre la compétition" : "Course complète"}</h2><div class="an-count">Départ dans <strong data-timer></strong></div><p data-ready></p>` : ""}
 ${waiting && !phone ? '<button class="an-link" data-share>' + icon("share") + ' Copier le lien d’invitation</button><input data-url readonly hidden aria-label="Lien d’invitation">' : ""}
 ${phone ? "<p>Tu pilotes uniquement ton dossard sur cette course.</p>" : r.me && waiting ? phoneButton() : ""}
 ${waiting && r.me ? `<details class="an-edit"><summary>Modifier ma préparation · ${mass(r.me.plan)}</summary>${preparation(r, route)}</details>` : ""}
 ${r.me && waiting ? alertsMarkup() : ""}
 ${waiting && !r.me && r.rows.length < 10 ? preparation(r, route, rematch) : ""}
 <div data-leaders></div>`;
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
  root.innerHTML = `<section class="an-course">
 ${phone ? '<button class="an-back" data-phone-exit>Déconnecter ce téléphone</button>' : `<a href="#competitions" class="an-back">${icon("arrow-left")} Compétitions</a>`}
 <div class="an-kicker">Compétition privée <span data-mode></span></div>
 <h1></h1>
 <div class="an-meta" data-stats></div>
 <div class="an-meta" data-departure></div>
 <div class="an-meta" data-start>2 à 10 joueurs · Temps réel</div>
 <div class="hm-relief">
 <canvas class="race-map" aria-label="Parcours et dossards"></canvas>
 <div class="race-scale"></div><canvas class="race-chart" aria-label="Profil de la course"></canvas>
 <small>© IGN / CNIG · Copernicus · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></small>
 </div>
 <ol class="an-points" data-points aria-label="Points de passage"></ol>
 <p data-sky></p>
 <button type="button" class="an-review" data-resume hidden>Reprendre ma préparation ${icon("arrow-right")}</button>
 </section>
 <section class="an-panel"><p data-network role="alert" hidden></p><div data-body>Connexion à la course…</div></section>`;
  const q = (selector) => root.querySelector(selector);
  const body = q("[data-body]");
  const board = courseMap(root, null, { preview: true, atlas: true });
  let route, d;
  function weatherSelection(elements) {
    const disabled = elements.eventMode.value === "off";
    elements.weather.querySelector('[value="variable"]').disabled = disabled;
    if (disabled && elements.weather.value === "variable") elements.weather.value = "storm";
    return elements.weather.value;
  }
  function showWeather(weather) {
    const sky = conditions[weather];
    if (q("[data-forecast]")) q("[data-forecast]").textContent = sky.detail;
    q("[data-sky]").hidden = !id;
    q("[data-sky]").textContent = sky.name + " · " + sky.detail;
  }
  function showCourse(c) {
    route = c;
    q(".an-course h1").textContent = c.name;
    q("[data-stats]").textContent = courseStats(c) + " · Limite de 12 h";
    q("[data-departure]").textContent = (types[c.kind] ?? "Boucle") + " · Depuis " + c.from;
    q(".race-chart").setAttribute("aria-label", "Profil · " + c.name);
    d = distances(route.points);
    const at = (m) => route.points[d.findIndex((x) => x >= (m / c.m) * d.at(-1))];
    const peak = route.points.reduce((a, b) => a[2] >= b[2] ? a : b);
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
    const identity = raceBib(uid, r.rows) ?? { name: "", badge: "sommet" };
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

  function updateTime() {
    if (r?.phase === "live" && (!r.me || r.me.state?.status === "running")) {
      const elapsed = q("[data-elapsed]");
      updateDeadline(root, Math.floor((r.now - r.start + performance.now() - lastSync) / 1000));
      if (elapsed)
        elapsed.textContent = timer(
          Math.floor((r.now - r.start + Math.min(10000, performance.now() - lastSync)) / 1000),
        );
    }
    const label = q("[data-timer]");
    if (label && r)
      label.textContent = timer(
        Math.max(0, Math.ceil((r.start - r.now - performance.now() + lastSync) / 1000)),
      );
  }
  let live, liveSignal, forecast;
  function paint(force = false) {
    if (r && ["live", "finished"].includes(r.phase)) {
      forecast?.cancel();
      const liveKey = r.phase + "/" + !!r.me;
      if (view !== liveKey) {
        liveSignal?.abort();
        live?.destroy();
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
            d,
            board,
            signal: liveSignal.signal,
          },
          r,
        );
        view = liveKey;
      }
      live.update(r);
      updateTime();
      return;
    }
    const key = r ? [r.phase, !!r.me, !r.me && r.rows.length === 10].join("/") : "create";
    if (force || view !== key) {
      forecast?.cancel();
      view = key;
      board.section(null);
      body.innerHTML = r ? content(r, phone, route, rematch) : organize(route, { ...rematch, ...draft });
      q("[data-resume]").hidden = true;
      if (!r) {
        const { elements } = body.querySelector("form");
        return showWeather(weatherSelection(elements));
      }
      const prep = body.querySelector(".an-prep");
      if (prep?.elements.kit) mountPack(prep);
      const upgrade = prep?.querySelector("[data-upgrade]");
      if (upgrade)
        upgrade.onclick = () => {
          const { lamp, gloves } = buildPlan(new FormData(prep));
          upgrade.closest("[data-legacy]").outerHTML = packMarkup({ kit: [], lamp, gloves }, route, r.requirements, r.lighting);
          mountPack(prep);
          prep.elements.kit.dispatchEvent(new Event("input", { bubbles: true }));
          prep.querySelector("[data-open-pack]").click();
        };
      if (prep) {
        mountSteps(prep);
        forecast = forecastQueue(async (plan, signal) => {
          const { response, data } = await raceRequest({ id, op: "forecast", plan }, signal, phone?.authorization);
          if (!response.ok) return { status: "error", error: response.status === 400 ? data.error : undefined };
          return data;
        }, (plan, result) => {
          const preview = racePreview(r, route, plan, plan.timeline, result);
          for (const node of prep.querySelectorAll("[data-preparation]")) showPreview(node, preview);
        });
        const update = timeline => forecast.update({ ...buildPlan(new FormData(prep)), timeline });
        timelines.set(prep, mountTimeline(prep, r, route, r.me?.plan ?? rematch?.plan, board, update));
      }
      if (prep?.dataset.op === "join" && resume?.strategy) stage(prep, true);
      wireAlerts(root, r, notify, abort.signal, phone);
      if (q(".an-edit")) {
        const edit = q(".an-edit");
        edit.dataset.revision = r.me.revision;
        edit.ontoggle = () =>
          timelines.get(prep)?.focusMap(edit.open && !prep.querySelector("[data-strategy]").hidden);
      }
      q("[data-mode]").textContent = "· " + modes[r.mode] +
        (r.digestDecisions ? " · Imprévus " + (r.eventMode === "aventure" ? "aventure" : "réalistes") : "");
      q("[data-start]").textContent = "Départ · " + fmt.format(r.start);
    }
    if (!r) return;
    const edit = q(".an-edit");
    if (edit && Number(edit.dataset.revision) !== r.me.revision) {
      if (!edit.open) return paint(true);
      edit.querySelector("summary").textContent = "Plan modifié ailleurs · ferme puis rouvre pour actualiser";
    }
    updateTime();
    if (q("[data-ready]"))
      q("[data-ready]").textContent =
        r.rows.length < 2
          ? (r.rows.length ? "Un dossard pris" : "Inscriptions ouvertes") +
            " · Deux dossards minimum pour le départ."
          : r.rows.length + " inscrits · Le départ sera donné automatiquement.";
    updateIdentity();
    q("[data-leaders]").innerHTML = leaders(r);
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
    const entry = ["create", "join"].includes(op) && body.querySelector("form");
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

      if (!phone && (op === "create" || (data.me && !r?.me))) {
        try {
          remember(data);
        } catch {
          /* The account still owns the bib. */
        }
      }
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
        const selected = await loadRaceRoute(data.route ?? "aneto", routes);
        if (stopped || pending !== task) return;
        showCourse(selected);
        showWeather(data.weather ?? (data.evolving ? "storm" : "cold"));
      }
      accept(data, op === "prepare");
      if (["join", "prepare"].includes(op)) root.parentElement.scrollTop = 0;
      if (op === "cheer") notify("Encouragement envoyé");
      if (op === "prepare") notify("Plan sauvegardé");
      if (op === "act") notify("Consigne appliquée");
    } catch (error) {
      if (stopped || pending !== task) return;
      const message =
        error instanceof TypeError || error.name === "TimeoutError"
          ? "Connexion interrompue."
          : error.message;
      if (writing) {
        if (op === "join") stage(entry, false);
        if (["digestion", "weather", "injury"].includes(fields.action)) refreshPending = true;
        notify(message);
      } else {
        network.textContent = message + (retry ? " Nouvelle tentative automatique." : "");
        network.hidden = false;
        if (!r) body.innerHTML = '<a class="an-link" href="#competitions">Retour aux compétitions</a>';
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
    if (e.target.name === "start") startError(form);
    if (form.dataset.op === "create") {
      weatherSelection(form.elements);
      Object.assign(draft, Object.fromEntries(new FormData(form)));
      return showWeather(form.elements.weather.value);
    }
    if (form.classList.contains("an-prep") && e.target.closest("[data-bag]")) {
      const p = buildPlan(new FormData(form));
      const rain = form.elements.rainPolicy;
      if (rain) {
        const clearing = form.elements.clearingPolicy;
        const shell = rainShell(p, !!clearing);
        if (clearing) clearing.disabled = !shell;
        rain.querySelector('[value="jacket"]').disabled = !shell;
        if (!shell && rain.value === "jacket") rain.value = "continue";
      }
      for (const el of form.querySelectorAll("[data-supplies]")) el.textContent = supplies(p);
    }
    if (e.target.name) timelines.get(form)?.updatePreview();
  });
  root.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target;
    const op = form.dataset.op;
    if (form.querySelector("[data-strategy][hidden]")) return;
    const timeline = timelines.get(form);
    if (timeline && !timeline.validate()) return;
    if (op === "prepare")
      return request(op, {
        revision: Number(form.closest("details").dataset.revision),
        plan: { ...buildPlan(new FormData(form)), timeline: timeline.plan },
      });
    if (op === "create") {
      const start = new Date(form.elements.start.value).getTime();
      if (!validStart(start))
        return startError(form, "Choisis un départ entre 15 secondes et 30 jours à partir de maintenant.");
      return request(op, {
        start,
        mode: form.elements.mode.value,
        route: route.id,
        weather: form.elements.weather.value,
        eventMode: form.elements.eventMode.value,
      });
    }
    if (!updateIdentity()) return;
    const join = (ticket) => {
      const identity = updateIdentity();
      if (!identity || accountId() !== uid) return;
      const data = new FormData(form);
      return request("join", {
        plan: { ...buildPlan(data), timeline: timeline.plan },
        ...identity,
        ticket,
        consent: !!ticket,
      });
    };
    if (r.mode === "realiste") return confirmRealEntry(form, abort.signal, join);
    return join();
  });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-retry-forecast")) return timelines.get(b.form)?.updatePreview();
    if (b.hasAttribute("data-review")) {
      q("[data-resume]").hidden = false;
      q("[data-resume]").focus({ preventScroll: true });
      return q(".hm-relief").scrollIntoView({ block: "start" });
    }
    if (b.hasAttribute("data-resume")) {
      b.hidden = true;
      if (q(".an-edit")) q(".an-edit").open = true;
      const back = [...root.querySelectorAll("[data-map-review],[data-course-overview],[data-review]")].find(
        (button) => button.getClientRects().length,
      );
      back?.focus({ preventScroll: true });
      return q(".an-prep").scrollIntoView({ block: "start" });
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
    body.innerHTML =
      '<h2>Compétitions privées</h2><p>Cette adresse propose le simulateur solo. Pour courir entre amis, ouvre le lien fourni par le serveur de compétition.</p><a class="an-link" href="#courses">Préparer une sortie en solo</a>';
  } else if (!id) {
    body.textContent = "Chargement du tracé…";
    loadRaceRoute(trace, routes).then((selected) => {
      if (stopped) return;
      showCourse(selected);
      paint();
    }, () => {
      if (!stopped) body.innerHTML = '<p>Impossible de charger ce tracé.</p><a class="an-link" href="#competition">Choisir un tracé</a>';
    });
  } else if (!idOK(id))
    body.innerHTML = '<h2>Lien de course invalide</h2><a href="#competition">Créer une compétition</a>';
  else {
    request("read");
  }
  const clock = setInterval(updateTime, 500);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (enabled() && !document.hidden && idOK(id)) request("read");
    },
    { signal: abort.signal },
  );
  return () => {
    const entry = q("form[data-op=join]");
    if (entry && saveDraft && location.hash === "#athlete") {
      saveDraft({
        id,
        uid,
        strategy: !entry.querySelector("[data-strategy]").hidden,
        plan: { ...buildPlan(new FormData(entry)), timeline: timelines.get(entry).plan },
      });
    }
    stopped = true;
    forecast?.cancel();
    stream.close();
    liveSignal?.abort();
    live?.destroy();
    clearTimeout(timerHandle);
    clearInterval(clock);
    abort.abort();
    board.destroy();
  };
}

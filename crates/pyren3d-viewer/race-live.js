import { refreshPanel } from "./live-panel.js";
import { mountAnalysis } from "./run-analysis.js";
import { mountReadings } from "./race-vitals.js";
import { isCircuit } from "./itineraries.js";
import { drinkStock, installRaceMap, raceConditions, mountRaceControls, stationTiles } from "./mobile.js";
import { planComparison, planDelta } from "./race-comparison.js";
import {
  actions,
  rainShell,
  courseStats,
  stopLabels,
  raceSeconds,
  equipment,
  foods,
  inventory,
  lampModes,
  waterCapacity,
  legacySips,
  portionIds,
  product,
  quantity,
} from "./race-catalog.js";
import { avatarIcon } from "./race-avatar.js";
import { liveWeather } from "./race-weather.js";
import { decisionMarkup, jumpToIncident } from "./race-decisions.js";
import { competitionJournal, mountJournal, mountSectorJournals } from "./race-journal.js";
import { phoneButton } from "./race-phone.js";
import { lampControls, updateLamp } from "./race-light.js";
import { stageControls, personalRecord, personalImpact } from "./race-results.js";
import { alertsMarkup, decisionTarget, wireAlerts } from "./race-alerts.js";
import { accountId } from "./access.js";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const fmt = (m) => (m >= 1000 ? (m / 1000).toFixed(2).replace(".", ",") + " km" : Math.round(m) + " m");
const icon = (id) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${id}"/></svg>`;
const tag = (n) => (n === 1 ? "1er" : n ? n + "e" : "HT");
function standings(rows, clock, done) {
  return rows
    .map(
      (p) => `<div class="tv-row ${p.me ? "my-row" : ""}" data-row-key="${p.bib}">
  <b>${tag(p.rank)}</b><button data-follow="${p.bib}" title="Suivre ce dossard">${avatarIcon(p.badge)}<strong><bdi translate="no">${esc(p.name)}</bdi>${p.me ? " · toi" : ""}</strong>
  <small>№ ${p.bib} · ${p.status === "finished" ? "Arrivée" : p.status === "out" ? (p.withdrawn ? "Abandon" : p.blocked ? "Passage bloqué" : "Hors délai") : p.aid ? "Après le ravito" : "En course"}${p.cheers ? " · ♥ " + p.cheers : ""}</small></button>
  <span>${p.status === "finished" ? clock(p.time) : fmt(p.m)}<small>${p.rank === 1 ? "En tête" : p.status === "finished" ? "+" + clock(p.time - rows[0].time) : "−" + fmt(rows[0].m - p.m)}</small></span>
  ${!done && !p.me && p.status === "running" ? `<button data-cheer="${p.bib}" aria-label="Encourager ${esc(p.name)}">♡</button>` : ""}</div>`,
    )
    .join("");
}
function duel(r, bib, clock) {
  const a = r.rows.find((x) => x.me) || r.rows[0],
    b = r.rows.find((x) => x.bib === bib && x !== a) || r.rows.find((x) => x !== a);
  const text = (x, y) =>
    x == null || y == null
      ? "En attente"
      : x === y
        ? "À égalité"
        : clock(Math.abs(x - y)) + (x < y ? " devant" : " derrière");
  return `<strong>${esc(a.name)} face à ${esc(b.name)}</strong>
 <p>${a.m === b.m ? "Même distance" : fmt(Math.abs(a.m - b.m)) + (a.m > b.m ? " devant" : " derrière")}</p>
 <p>Ravito · ${text(a.aid, b.aid)}<br>Point haut · ${text(a.summit, b.summit)}<br>Arrivée · ${text(a.status === "finished" ? a.time : null, b.status === "finished" ? b.time : null)}</p>`;
}
const gearArt = { insulated: "jacket", poles: "batons", fleece: "jacket" };
const foodArt = { eat: "gel", bar: "barre", puree: "puree" };

function actionTile(key, art, label, title = label) {
  return `<button data-race-act="${key}" title="${esc(title)}"${stopLabels[key] ? ' aria-pressed="false"' : " hidden"}>
    <svg aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#${art}"/></svg>
    <span>${esc(label)}</span></button>`;
}

function gearTile(key, settings = false) {
  const control = settings ? 'data-light aria-controls="tv-lamp" aria-haspopup="dialog"' : `data-race-act="${key}"`;
  return `<button type="button" data-gear="${key}" ${control} hidden>
    <svg aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#${gearArt[key] ?? key}"/></svg>
    <b>${equipment[key].label}</b><small></small></button>`;
}

export function gearState(key, state, windbreaker = false) {
  const gear = equipment[key];
  const on = key === "jacket" ? state.wearing : state[key];
  const name = windbreaker ? "Coupe-vent" : gear.label;
  let action = on ? gear.off : gear.on;
  let status = "Dans le sac";
  if (on) status = key === "gloves" ? "Portés" : "Portée";
  if (windbreaker) {
    if (on) status = "Porté";
    action = on ? "Retirer le coupe-vent" : "Enfiler le coupe-vent";
  }
  if (key === "poles") {
    if (state.plannedPoles != null && state.plannedPoles !== on) {
      status = on ? "Rangement prévu" : "Sortie prévue";
      action = on ? "Annuler le rangement des bâtons" : "Annuler la sortie des bâtons";
    } else if (on) status = "En main";
  }
  if (key === "lamp") {
    const light = state.headlamp;
    status = on ? "Allumée" : "Éteinte";
    if (light) {
      action = "Régler la frontale";
      if (light.swappingS) status = light.swappingS + " s";
      else if (!light.percent) status = "Déchargée";
      else {
        if (on) status = lampModes[light.mode];
        if (light.percent <= 20) status += " · " + light.percent + " %";
      }
    }
  }
  return { name, on, status, action };
}

export function bagActions(lighting) {
  const portions = Object.entries(foods).map(([key, food]) => {
    const item = food.id && product(food.id);
    const art = item ? item.alimentation.forme : foodArt[key];
    const label = item ? (item.alimentation.dilution_ml ? "Diluer " : "") + item.produit : food.title;
    return actionTile(key, art, label, food.title);
  });
  const gear = Object.keys(equipment).filter((key) => key !== "lamp");
  return `<div class="tv-actions" role="group" aria-label="Actions du sac">
    ${actionTile("drink", "flask", "Boire une gorgée")}
    ${gearTile("lamp", lighting)}
    ${portions.join("")}
    ${gear.map((key) => gearTile(key)).join("")}</div>`;
}

function controls(lighting) {
  return `<div data-incident aria-live="polite"></div>
 <section class="tv-stats" data-vitals>
 <div data-progress></div>
 <div class="tv-readings"></div>
 <div data-conditions></div>
 </section>
 <div data-drive>
 <div class="tv-effort">
 <div><label for="tv-pace">Effort cible</label><small data-pace-cap></small><output for="tv-pace" data-pace></output></div>
 <div class="tv-slider"><span>30 %</span>
 <input id="tv-pace" data-pace-slider type="range" min="30" max="95" step="1">
 <span>95 %</span></div></div>
 <div class="tv-bag"><b>${icon("backpack")} Mon sac</b><span data-stock></span></div>
 ${bagActions(lighting)}
 ${lighting ? lampControls({ dialog: true }) : ""}
 <p data-shortage aria-live="polite" hidden></p>
 <section data-live-station aria-label="Ravitaillement">
 <div class="tv-bag"><b>${icon("flag-3")} Ravito</b><span data-station-distance></span></div>
 <div class="tv-actions">
 ${Object.entries(stopLabels).map(([key, label]) => actionTile(key, key === "refill" ? "flask" : key, label)).join("")}</div></section>
 <p data-plan></p></div>`;
}
function stationChoice(state) {
  return (
    Object.keys(stopLabels)
      .filter((key) => state[key])
      .map((key) => stopLabels[key])
      .join(" + ") || "Ravito sans arrêt"
  );
}
export function nextInstruction(plan, s, course) {
  const { efforts, events } = plan.timeline;
  const index = efforts.findLastIndex((e) => e.m <= s.m);
  const items = [{ m: course.m, text: "Arrivée" }];
  if (!s.aid) items.push({ m: course.aid, text: stationChoice(s) });
  const next = efforts[index + 1];
  if (next) items.push({ m: next.m, text: "Intensité " + next.pace + " %" });
  const scheduled = events[s.nextEvent];
  if (scheduled) {
    for (let i = s.nextEvent; events[i]?.m === scheduled.m; i++)
      items.push({ m: scheduled.m, text: actions[events[i].kind] });
  }
  items.sort((a, b) => a.m - b.m);
  const first = items[0];
  const text = items
    .filter((e) => e.m === first.m)
    .map((e) => e.text)
    .join(" + ");
  return (
    "Secteur " +
    (index + 1) +
    "/" +
    efforts.length +
    " · " +
    text +
    " dans " +
    fmt(Math.max(0, first.m - s.m)) +
    (s.missed ? " · " + s.missed + (s.missed === 1 ? " action manquée" : " actions manquées") : "")
  );
}
// The thumb previews the current gesture. Only the last released value waits
// for a free write slot, even when live frames arrive during the request.
export function bindPace(q, current, request, signal) {
  const slider = q("[data-pace-slider]");
  if (!slider) return;
  const output = q("[data-pace]");
  let editing = false, keyboard = false, target, nextSend = 0;
  function paint() {
    const label = slider.value + " %";
    output.textContent = label;
    slider.setAttribute("aria-valuetext", target == null ? label : label + " en attente");
    slider.style.setProperty("--fill", 100 * (slider.valueAsNumber - slider.min) / (slider.max - slider.min) + "%");
  }
  function sync() {
    if (editing || signal.aborted) return;
    slider.value = target ?? current().state.pace;
    paint();
  }
  function cancel() {
    keyboard = editing = false;
    sync();
  }
  async function commit() {
    keyboard = editing = false;
    const pending = target != null;
    target = slider.valueAsNumber;
    if (pending) return;
    slider.setAttribute("aria-busy", "true");
    paint();
    try {
      while (target !== current().state.pace && current().state.status === "running") {
        const delay = Math.ceil(nextSend - performance.now());
        if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
        if (signal.aborted) break;
        const { state, revision } = current();
        const value = target;
        if (state.status !== "running" || value === state.pace) break;
        const frame = await request("act", { action: "pace", revision, value });
        if (signal.aborted || frame === false || current().revision <= revision) break;
        // The server accepts one command per bib per real second since the start,
        // even at ×60. Only the server's acknowledgement sets the next boundary.
        if (frame) nextSend = performance.now() + 1000 - (frame.now - frame.start) % 1000;
        if (target === value) break;
      }
    } finally {
      target = undefined;
      slider.removeAttribute("aria-busy");
      sync();
    }
  }
  slider.addEventListener("input", () => {
    editing = slider.valueAsNumber !== (target ?? current().state.pace);
    paint();
  }, { signal });
  slider.addEventListener("keydown", (e) => {
    if (/^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/.test(e.key)) keyboard = true;
  }, { signal });
  slider.addEventListener("change", () => {
    if (!keyboard) commit();
  }, { signal });
  function finishKey() {
    if (keyboard && editing) commit();
    else keyboard = false;
  }
  slider.addEventListener("keyup", finishKey, { signal });
  slider.addEventListener("blur", finishKey, { signal });
  // WebKit can cancel the pointer when the native range takes over a touch.
  slider.addEventListener("pointercancel", (e) => {
    if (e.pointerType !== "touch") cancel();
  }, { signal });
  // A tap on the track can end without a native change event on iOS.
  slider.addEventListener("touchend", () => {
    if (editing) commit();
  }, { signal });
  slider.addEventListener("touchcancel", cancel, { signal });
  return sync;
}

export function raceSignals(s, jacket) {
  if (s.status !== "running") return [];
  const movement = s.recoveryS ? "Récupération · " + s.recoveryS + " s"
    : s.standing ? "À l’arrêt" : s.forcedWalk ? "Marche imposée" : "";
  return [
    movement,
    s.dark && !s.lamp && "Nuit · Marche sans éclairage",
    jacket && "Pluie · Veste dans le sac",
  ].filter(Boolean);
}

function vitals(q, r, clock, course) {
  const mine = r.rows.find((x) => x.me),
    s = r.me?.state;
  if (!s) return;
  const active = s.status === "running";
  const capacity = waterCapacity(r.me.plan);
  q("[data-drive]").hidden = !active;
  const diff = r.rows[0].m - s.m;
  q("[data-progress]").innerHTML =
    `<div class="tv-rank"><strong>${tag(mine.rank)} <em>/ ${r.rows.length}</em></strong><span>${active ? (diff ? fmt(diff) + " du leader" : "En tête") : s.status === "finished" ? "Arrivée · " + clock(s.time) : s.withdrawal ? "Abandon · " + esc(s.withdrawal) : s.blocked ? esc(s.blocked) : "Hors délai"}</span></div>
 <div class="tv-distance"><b>${fmt(s.m)}</b> · ${s.alt} m · ${s.speed.toLocaleString("fr-FR")} km/h</div>`;
  const mobile = !!q(".race-metrics");

  const rain = s.weather?.rain;
  const jacket = rain && !s.wearing && rainShell(r.me.plan, r.shellDecisions);
  const [condition, ...otherSignals] = raceSignals(s, jacket);
  if (condition) {
    const status = document.createElement("div");
    status.className = "tv-conditions";
    status.textContent = condition;
    q("[data-progress]").append(status);
  }
  const summary = mobile ? raceConditions(s.weather, s.dark, s.lamp) : "";
  const readings = !mobile && s.weather ? `${s.weather.temp} °C · Vent ${s.weather.wind} km/h` : "";
  const details = [...otherSignals, rain && !jacket && "Pluie", readings].filter(Boolean).join(" · ");
  q("[data-conditions]").innerHTML = `${summary}
 ${!mobile && s.dark && s.lamp ? '<div class="tv-conditions">Nuit · Frontale allumée</div>' : ""}
 ${liveWeather(s.raceEvents, s.time)}
 ${details ? `<div class="tv-conditions">${details}</div>` : ""}`;
  if (!active) {
    q("#tv-lamp[open]")?.close();
    return;
  }
  const p = r.me.plan;
  q("[data-stock]").textContent = [
    s.water + " ml",
    s.mixedMl ? s.mixedMl + " ml préparés" : "",
    s.food + (s.food > 1 ? " portions" : " portion"),
  ].filter(Boolean).join(" · ");
  q("[data-pace-cap]").textContent = s.paceCap === 20 ? "Marche uniquement" : s.paceCap ? "Limité à " + s.paceCap + " %" : "";
  q("[data-race-act=drink]").hidden = !capacity;
  const drink = q("[data-race-act=drink]");
  drink.disabled = s.water <= 0;
  if (drink.dataset.short) drinkStock(drink, s.water, s.sips ?? legacySips(p, s.water));
  const nextSupply = isCircuit(course) ? (Math.floor(s.m / 5000) + 1) * 5000 : Infinity;
  const pending = p.timeline?.events.slice(s.nextEvent).filter(e => e.m < nextSupply) ?? [];
  const short = [];
  const drinks = pending.filter((e) => e.kind === "drink");
  if (inventory(drinks, { ...p, refill: s.refill && !s.aid }, course, s.water).issue) short.push("eau");
  const ids = portionIds(p.kit ?? []);
  for (const [kind, food] of Object.entries(foods)) {
    const b = q("[data-race-act=" + kind + "]");
    const count = food.id
      ? (s.portions?.[ids.indexOf(food.id)] ?? 0)
      : (s[food.key] ?? (kind === "eat" ? s.food : 0));
    b.hidden = !quantity(p, food);
    b.disabled = !count;
    if (!b.hidden) {
      b.dataset.count = count;
      b.setAttribute("aria-label", food.title + " (" + count + ")");
    }
    if (pending.filter((e) => e.kind === kind).length > count) short.push(food.label.toLowerCase());
  }
  const warning = q("[data-shortage]");
  warning.hidden = !short.length;
  warning.textContent = short.length
    ? "Stock insuffisant pour les prises restantes (" + short.join(", ") + ")."
    : "";
  for (const key of Object.keys(equipment)) {
    const b = q("[data-gear=" + key + "]");
    b.hidden = !p[key];
    if (b.hidden) continue;
    const { name, on, status, action } = gearState(key, s, key === "jacket" && !rainShell(p, r.shellDecisions));
    b.disabled = s.standing && key !== "lamp";
    b.classList.toggle("is-equipped", !!on);
    if (!b.hasAttribute("data-light")) b.setAttribute("aria-pressed", String(!!on));
    if (b.title !== action || b.querySelector("small").textContent !== status) {
      b.title = action;
      b.setAttribute("aria-label", name + ", " + status + ". " + action);
      b.querySelector("b").textContent = name;
      b.querySelector("small").textContent = status;
    }
  }
  if (s.headlamp) updateLamp(q, s);
  q("[data-live-station]").hidden = !!s.aid;
  q("[data-station-distance]").textContent = "Dans " + fmt(Math.max(0, course.aid - s.m));
  for (const key of Object.keys(stopLabels)) {
    const b = q("[data-race-act=" + key + "]");
    b.hidden = (key === "banana" && !course.banana) || (key === "refill" && !capacity);
    b.disabled = !!s.aid;
    b.setAttribute("aria-pressed", String(!!s[key]));
    b.dataset.value = Number(!s[key]);
  }
  if (p.timeline) {
    q("[data-plan]").textContent = nextInstruction(p, s, course);
    return;
  }
  if (!s.aid && (s.summit || course.aid < course.summit)) {
    q("[data-plan]").textContent = Object.keys(stopLabels).some((key) => s[key]) ? "" : "Ravito sans arrêt";
    return;
  }
  q("[data-plan]").textContent = !s.summit
    ? "Au point haut, effort à " + p.descent + " %."
    : p.finish && s.m < course.m - 1000
      ? "Dernier kilomètre à " + p.finish + " %."
      : "Arrivée dans " + fmt(course.m - s.m) + ".";
}
export function sectorLeaders(rows) {
  return [
    ["Ravito", (p) => p.aid],
    ["Jusqu’au point haut", (p) => p.summit],
    ["Après le point haut", (p) => (p.status === "finished" && p.summit ? p.time - p.summit : null)],
  ].map(([label, time]) => {
    const valid = rows.filter((p) => time(p) != null);
    const best = Math.min(...valid.map(time));
    return { label, best, names: valid.filter((p) => time(p) === best).map((p) => p.name) };
  });
}
export function comparison(rows) {
  const mine = rows.find((p) => p.me);
  if (mine?.status !== "finished" || !mine.summit) return;
  const closest = rows
    .filter((p) => !p.me && p.status === "finished" && p.summit)
    .sort((a, b) => Math.abs(a.time - mine.time) - Math.abs(b.time - mine.time))[0];
  if (!closest) return;
  const climb = mine.summit - closest.summit;
  return { name: closest.name, climb, descent: mine.time - closest.time - climb };
}
function strategyLabel(tactics) {
  if (tactics.efforts)
    return tactics.efforts
      .map(
        (pace, i) =>
          (tactics.starts ? (tactics.starts[i] / 1000).toLocaleString("fr-FR") + " km" : "S" + (i + 1)) +
          " · " +
          pace +
          " %",
      )
      .join("  /  ");
  return `${tactics.climb} % ↗ ${tactics.descent} % ↘${tactics.finish ? " · final " + tactics.finish + " %" : ""}`;
}
function rankedSectors(rows, course) {
  const split = course.summit > 0 && course.summit < course.m;
  return sectorLeaders(rows).filter((x, i) => x.names.length && (!i || split));
}

function strategies(rows, leaders, clock) {
  return `${leaders.length ? "<h3>Meilleurs secteurs</h3>" : ""}
 ${leaders.map(x => `<p>${x.label} · ${x.names.map(name => '<bdi translate="no">' + esc(name) + '</bdi>').join(" et ")} · ${clock(x.best)}</p>`).join("")}
 <h3>Stratégies</h3>
 ${rows.map((p) => `<p><b translate="no">${esc(p.name)}</b> · ${strategyLabel(p.tactics)} · Ravito ${p.tactics.stop ? "avec arrêt " + p.tactics.stop + " s" : "sans arrêt"}<br>${p.tactics.drunk} ml bus · ${p.tactics.eaten} g de glucides</p>`).join("")}`;
}

export function finish(r, clock, phone, course, sectors = rankedSectors(r.rows, course)) {
  const mine = r.rows.find((x) => x.me),
    winners = r.rows.filter((p) => p.status === "finished" && p.rank <= 3);
  const split = course.summit > 0 && course.summit < course.m;
  const rival = split && comparison(r.rows);
  const delta = (s) => (s === 0 ? "à égalité" : (s < 0 ? "gain de " : "perte de ") + clock(Math.abs(s)));
  const awards = mine
    ? sectors.filter(x => x.names.includes(mine.name)).map((x) => x.label.toLowerCase())
    : [];
  const record = mine?.status === "finished" && !phone
    ? personalRecord((r.route ?? "aneto") + ".pb." + accountId() + "." + r.mode, mine.time, clock, true)
    : "";
  const state = r.me?.state;
  const deltaPlan = mine?.status === "finished" ? planDelta(state?.comparison) : "";
  const detailed = !!state?.measurements?.length;
  const personal = mine && state ? `<section class="run-finish">
    <h2>${mine.status === "finished" ? "Arrivée" : mine.withdrawn ? "Abandon" : mine.blocked ? "Passage bloqué" : "Course écourtée"}</h2>
    <div><strong>${clock(mine.time)}</strong>${fmt(mine.m)}${mine.rank ? ` · ${tag(mine.rank)} / ${r.rows.length}` : ""}</div>
    ${detailed && deltaPlan ? `<p>${deltaPlan}</p>` : ""}
    ${detailed ? '<button type="button" data-analysis>Analyse détaillée</button>' : ""}
    </section>` : "";
  return `${personal}<h2>${winners.length ? "Podium" : "Aucune arrivée"}</h2><div class="tv-podium">${winners.map((p) => `<div class="place-${p.rank}"><b>${tag(p.rank)}</b>${avatarIcon(p.badge)}<bdi translate="no">${esc(p.name)}</bdi><small>${clock(p.time)}</small></div>`).join("")}</div>${record}
 ${awards.length ? `<p>★ ${awards.length === 1 ? "Meilleur temps · " + awards[0] : "Meilleur temps sur " + awards.length + " secteurs"}</p>` : ""}
 ${!detailed && deltaPlan ? planComparison(state.comparison) : ""}
 ${rival ? `<h3>Ton duel avec ${esc(rival.name)}</h3><p>Jusqu’au point haut · ${delta(rival.climb)}<br>Après le point haut · ${delta(rival.descent)}</p>` : ""}
 ${detailed ? "" : personalImpact(state)}
 ${phone || course.retired ? "" : `<a class="rematch" href="#competition/nouveau/${esc(r.route ?? "aneto")}" data-rematch>Proposer une revanche ${icon("arrow-right")}</a>`}`;
}

export function createLive(opts, r) {
  const { root, clock, request, signal, mobile, phone, scene } = opts;
  const done = r.phase === "finished",
    q = (s) => root.querySelector(s);
  const map = q(".hm-relief");
  const network = q("[data-network]");
  root.classList.add("is-live");
  root.removeAttribute("data-pending-decision");
  root.parentElement.scrollTop = 0;
  root.dataset.screen = "run";
  const replay = done && r.rows.every((p) => p.trace?.length);
  const tabs = [
    ["run", "gauge", done ? "Bilan" : "Course"],
    ["map", "map", replay ? "Replay" : "Carte"],
    ["rank", "users", "Classement"],
    ["journal", "clock", "Journal"],
  ];
  const duration = Math.max(...r.rows.map((p) => p.time));
  const leaders = done ? rankedSectors(r.rows, opts.route) : [];
  root.innerHTML = `<header class="tv-title${done ? " tv-finished" : ""}">${phone ? `<button data-phone-exit aria-label="Déconnecter ce téléphone">${icon("arrow-left")}</button>` : `<a href="#competitions" aria-label="Compétitions">${icon("arrow-left")}</a>`}
 <div><h1>${esc(opts.route.name)}</h1><small>${r.mode === "realiste" ? "Réaliste" : "Stratégie"} · ×${r.timeScale ?? 1} · ${r.me ? "Dossard " + r.rows.find((p) => p.me).bib : "Spectateur"}</small></div>
 <b>${done ? "Résultats" : "● Direct"}</b>${done ? "" : '<time data-elapsed></time>'}${!phone && r.me && !done ? phoneButton() : ""}${phone ? "" : `<button data-share aria-label="Copier le lien d’invitation" title="Copier le lien d’invitation">${icon("share")}</button><input data-url hidden readonly>`}</header>
 <section class="tv-stage">
 <div aria-hidden="true" id="aneto-labels" translate="no">${r.rows.map((p) => `<span class="${p.me ? "my-bib" : ""}" style="transform:var(--bib-${p.bib},translate(-500px,-500px)) translate(-50%,-100%)">${esc(p.name)}</span>`).join("")}</div>
 ${stageControls(mobile, replay ? duration : 0)}
 </section>
 <aside class="tv-rail">
 ${mobile && !done && r.me ? '<div class="race-metrics"></div>' : ""}
 <div class="tv-tabs"><button data-pane="run" aria-pressed="true">${done ? "Bilan" : r.me ? "Mon coureur" : "Le direct"}</button><button data-pane="rank" aria-pressed="false">Classement</button></div>
 <div class="tv-run">${done ? finish(r, clock, phone, opts.route, leaders) : r.me ? controls(!!r.me.state?.headlamp) : "<h2>Suivre la course</h2><p>Choisis un dossard dans le classement pour suivre son parcours.</p>"}</div>
 <div class="tv-board"><h3>Classement</h3><div data-standings></div><div class="tv-duel"></div>${done ? strategies(r.rows, leaders, clock) : ""}</div>
 ${r.me && !done ? alertsMarkup() : ""}

 </aside><nav class="tv-mobile">${tabs.map(([key, id, label]) => `<button data-pane="${key}">${icon(id)}${label}</button>`).join("")}</nav>`;
  if (done && q("[data-analysis]")) {
    const state = r.me.state;
    const analysis = document.createElement("dialog");
    analysis.className = "competition-analysis";
    analysis.setAttribute("aria-label", "Analyse détaillée de ma course");
    analysis.innerHTML = `<header><button type="button" data-summary>Retour au bilan</button>
      <b>${esc(opts.route.name)}</b></header>
      <section data-graph></section>
      <div class="run-totals">${[
        ["Temps",clock(state.time)],["Distance",fmt(state.m)],
        ["Énergie finale",state.energy + " %"],["Eau bue",Math.round(state.drunk) + " ml"],
        ["Glucides",Math.round(state.eaten) + " g"],["Arrêt au ravito",clock(state.stop)]
      ].map(([label,value]) => `<div>${label}<strong>${value}</strong></div>`).join("")}</div>
      ${r.rows.some(p => p.me && p.status === "finished") ? planComparison(state.comparison) : ""}${personalImpact(state)}`;
    root.append(analysis);
    const entries = competitionJournal(r);
    mountAnalysis(analysis.querySelector("[data-graph]"), state.measurements, entries);
    q("[data-analysis]").onclick = () => analysis.showModal();
    analysis.querySelector("[data-summary]").onclick = () => analysis.close();
    for (const key of ["keydown","keyup","click","input"])
      analysis.addEventListener(key, e => e.stopPropagation());
    signal.addEventListener("abort", () => analysis.remove(), {once:true});
  }
  let lastStandings;
  const refreshControls = mobile && !done && r.me ? mountRaceControls(root, signal) : null;
  if (refreshControls) {
    stationTiles(root);
    for (const b of root.querySelectorAll(".race-kit [data-race-act]")) {
      const key = b.dataset.raceAct;
      const name = key === "drink" ? "Boire" : foods[key]?.label;
      if (name) {
        b.dataset.short = name;
        b.setAttribute("aria-label", b.title);
      }
    }
  }
  q(".tv-stage").prepend(map);
  root.append(network);
  let other, previousIncident;
  const pane = (key) => {
    if (key !== "run") q("#tv-lamp[open]")?.close();
    root.dataset.screen = key;
    if (mobile && !phone && opts.loadViewer) {
      document.getElementById("viewport").toggleAttribute("data-sheet", key !== "map" && window.innerWidth <= 970);
    }
    root
      .querySelectorAll("[data-pane]")
      .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.pane === key)));
    q(".tv-rail").scrollTop = 0;
  };
  const log = document.createElement("section");
  log.className = "tv-journal";
  const narrow = matchMedia("(max-width:970px)");
  const journal = mountJournal(log, {
    categories: r.me ? ["me", "decisions", "actions", "race", "rivals", "weather"] : ["race"],
    actionFor(e, full) {
      if (e.pending && q(decisionTarget("decision" + e.episode))) return { label: "Prendre une décision", decision: true };
      if (e.lamp && q("[data-light]")) return { label: "Gérer la frontale", lamp: true };
      if (full && replay) return { label: "Revoir ce moment", replay: true };
      if (full && e.follow && r.rows.some(p => p.bib === e.follow && !p.me)) return { label: "Suivre ce dossard" };
    },
    activate(e, action) {
      if (action.decision || action.lamp) {
        pane("run");
        if (refreshControls) root.dispatchEvent(new Event("show-race-controls"));
        const target = q(action.lamp ? "[data-light]" : decisionTarget("decision" + e.episode));
        if (action.lamp && refreshControls) target?.click();
        else target?.focus();
        return;
      }
      if (action.replay) scene.seek(e.at);
      if (narrow.matches) pane("map");
      else journal.resize("compact");
      if (e.follow) q('[data-follow="' + Number(e.follow) + '"]')?.click();
    },
  });
  let showSectorJournal = done && !!r.me?.state?.comparison;
  const readings = q(".tv-readings");
  const updateGauges = readings && mountReadings(readings, !!refreshControls);
  function placePanels() {
    (narrow.matches ? q(".tv-rail") : q(".tv-stage")).append(log);
    if (readings) {
      if (narrow.matches) q("[data-conditions]").before(readings);
      else q(".tv-stage").append(readings);
    }
    journal.resize(narrow.matches ? "full" : done ? "mini" : "compact");
    if (!narrow.matches && root.dataset.screen === "journal") pane("run");
  }
  narrow.addEventListener("change", placePanels, { signal });
  placePanels();
  if (mobile && !phone && opts.loadViewer) {
    installRaceMap(q(".tv-stage"), signal, scene.setMobileCamera);
  }
  pane(mobile && !phone && !done && !r.me ? "map" : "run");
  // Keep the 3D viewer's window shortcuts from consuming native dialog keys.
  const lampDialog = q("#tv-lamp");
  for (const key of ["keydown", "keyup"])
    lampDialog?.addEventListener(key, (event) => event.stopPropagation(), { signal });
  const syncPace = bindPace(q, () => r.me, request, signal);
  wireAlerts(root, r, signal, phone);
  root.addEventListener(
    "input",
    (e) => {
      if (e.target.hasAttribute("data-scrub")) scene.seek(+e.target.value);
    },
    { signal },
  );
  root.addEventListener(
    "click",
    (e) => {
      const b = e.target.closest("button,a");
      if (!b) return;
      if (b.hasAttribute("data-light")) return q("#tv-lamp").showModal();
      if (b.hasAttribute("data-close-light") || ["lamp", "swapBattery"].includes(b.dataset.raceAct))
        q("#tv-lamp[open]")?.close();
      if (b.dataset.jumpIncident) return jumpToIncident(root, b.dataset.jumpIncident);
      if (b.dataset.pane) pane(b.dataset.pane);
      if (b.dataset.follow) {
        other = +b.dataset.follow;
        q(".tv-duel").innerHTML = duel(r, other, clock);
        if (mobile || matchMedia("(max-width:970px)").matches) pane("map");
      }
      if (b.dataset.cheer) request("cheer", { bib: +b.dataset.cheer });
      if (b.hasAttribute("data-rematch")) {
        try {
          sessionStorage.setItem(
            "aneto.rematch." + accountId(),
            JSON.stringify({
              mode: r.mode,
              timeScale: r.timeScale,
              route: r.route,
              weather: r.weather,
              eventMode: r.eventMode,
              plan: r.me?.plan,
            }),
          );
        } catch {}
      }
      scene.action(b);
    },
    { signal },
  );
  return {
    update(next) {
      r = next;
      const s = r.me?.state;
      if (!done) q("[data-elapsed]").textContent = clock(s?.time ?? raceSeconds(r));
      const w = s?.weather;
      q("[data-weather]").textContent = w
        ? (w.rain ? "Pluie · " : "") + w.temp + " °C · " + w.wind + " km/h de vent"
        : courseStats(opts.route);
      if (!done && s) {
        const markup = decisionMarkup(s.raceEvents, { ...s, jacket: rainShell(r.me.plan, r.shellDecisions) });
        if (previousIncident !== markup) {
          previousIncident = markup;
          const panel = q("[data-incident]");
          const focused = panel.contains(document.activeElement) && document.activeElement;
          panel.innerHTML = markup;
          if (focused) {
            const { episode, choice, jumpIncident } = focused.dataset;
            const same = [...panel.querySelectorAll("button")].find(b => jumpIncident
              ? b.dataset.jumpIncident === jumpIncident
              : episode && b.dataset.episode === episode && b.dataset.choice === choice);
            if (same) same.focus({ preventScroll: true });
            else panel.querySelector("[data-decision]")?.focus();
          }
          const pending = !!q("[data-decision]");
          if (pending && !root.hasAttribute("data-pending-decision")) q(".gauge-detail[open]")?.close();
          root.toggleAttribute("data-pending-decision", pending);
        }
        syncPace?.();
        updateGauges?.(s);
        vitals(q, r, clock, opts.route);
        refreshControls?.();
      }
      const board = q("[data-standings]");
      const html = standings(r.rows, clock, done);
      if (lastStandings !== html) {
        const focused = document.activeElement;
        const cheer = board.contains(focused) && focused.dataset.cheer;
        refreshPanel(board, html);
        lastStandings = html;
        // A runner who finishes or withdraws loses the cheer button but keeps the bib.
        if (cheer && !focused.isConnected)
          board.querySelector('[data-follow="' + Number(cheer) + '"]')?.focus({ preventScroll: true });
      }
      q(".tv-duel").innerHTML = duel(r, other, clock);
      const entries = competitionJournal(r);
      journal.update(entries);
      if (showSectorJournal) {
        showSectorJournal = false;
        const detail = q(".competition-analysis");
        mountSectorJournals(detail || q(".tv-run"), entries, replay ? {
          label: "Revoir ce moment",
          activate(e) {
            detail?.close();
            scene.seek(e.at);
            if (narrow.matches) pane("map");
          },
        } : null);
      }
    },
  };
}

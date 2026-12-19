import { liveCameras } from "./broadcast.js";
import { decisionReport } from "./race-journal.js";
import { digestiveRecap, injuryRecap } from "./race-decisions.js";
import { weatherRecap } from "./race-weather.js";
import { lampRecap } from "./race-light.js";
import { thermalRows } from "./race-vitals.js";

export function stageControls(mobile, duration) {
  return ` <div class="tv-cameras" ${mobile ? "hidden" : ""}>${liveCameras.map(([key, label]) => `<button data-camera="${key}">${label}</button>`).join("")}<button data-sound aria-pressed="false">Son</button></div>
 <div class="tv-float"><strong data-following></strong><span data-weather></span></div>
 ${duration ? `<div class="tv-replay"><button data-replay>Rejouer</button><input type="range" min="0" max="${duration}" value="0" data-scrub aria-label="Rejeu de la course"><time data-replay-time>00:00:00</time><select aria-label="Vitesse de rejeu" data-multiplier><option value="10">×10</option><option value="60" selected>×60</option><option value="180">×180</option></select></div>` : ""}`;
}

function thermalRecap(history, sectors) {
  const rows = thermalRows(history);
  if (!rows.length) return "";
  const percent = n => (n / 10).toLocaleString("fr-FR") + " %";
  const valid = n => Number.isInteger(n) && n >= 0 && n <= 1000;
  const peaks = Array.isArray(sectors) ? sectors.filter(s =>
    Number.isInteger(s?.m) && s.m > 0 && valid(s.cold) && valid(s.heat)) : [];
  const detail = peaks.length ? `<details class="plan-sectors"><summary>Pics par secteur</summary>
    <table aria-label="Pics de fatigue thermique"><thead><tr><th>Fin du secteur</th><th>Froid</th><th>Chaleur</th></tr></thead>
    <tbody>${peaks.map(s => `<tr><th scope="row">${(s.m / 1000).toLocaleString("fr-FR")} km</th>
      <td>${percent(s.cold)}</td><td>${percent(s.heat)}</td></tr>`).join("")}</tbody></table></details>` : "";
  return `<section class="tv-impact" aria-label="Bilan thermique">
    <h3>Thermique</h3>
    <dl>${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>
    <small>Durée d’exposition et pic de fatigue pour chaque source.</small>${detail}
  </section>`;
}

export function personalImpact(state) {
  return thermalRecap(state?.vitals?.thermalHistory, state?.vitals?.thermalSectors) + (
    decisionReport(state) ||
    [injuryRecap, digestiveRecap, lampRecap, weatherRecap].map((recap) => recap(state?.raceEvents)).join("")
  );
}

export function personalRecord(key, seconds, clock) {
  if (!key || !Number.isFinite(seconds) || seconds <= 0) return "";
  try {
    const saved = Number(localStorage.getItem(key));
    const best = saved > 0 && Number.isFinite(saved) ? saved : Infinity;
    if (seconds < best) localStorage.setItem(key, seconds);
    const title = seconds <= best ? "★ Record personnel sur cet appareil" : "Record sur cet appareil";
    return `<p class="tv-record">${title} · ${clock(Math.min(seconds, best))}</p>`;
  } catch {
    return "";
  }
}

// Keep local times separate from all multiplayer records. The ordered
// geometry distinguishes loops with the same name or endpoints.
export function soloRecordKey(report, user) {
  if (!report.completed || !report.replay || !user) return null;
  let hash = 2166136261;
  for (const [x, y] of report.replay.points) {
    hash = Math.imul(hash ^ Math.round(x), 16777619);
    hash = Math.imul(hash ^ Math.round(y), 16777619);
  }
  return "solo.pb." + user + "." + Math.round(report.replay.m) + "." + (hash >>> 0);
}

export function soloSummary(report, clock) {
  const num = (n) => Math.round(n).toLocaleString("fr-FR");
  const distance =
    report.distance < 1000
      ? num(report.distance) + " m"
      : (report.distance / 1000).toFixed(2).replace(".", ",") + " km";
  const actual = report.actual ?? report.comparison?.actual;
  const values = [
    ["Distance", distance],
    ["Dénivelé positif", "+" + num(report.ascent) + " m"],
    ["En mouvement", clock(report.moving)],
    ["À l’arrêt", actual?.stoppedS != null ? clock(actual.stoppedS) : null],
    ["Énergie finale", actual?.energyPct != null ? num(actual.energyPct) + " %" : null],
    ["FC moyenne", report.averageHr != null ? num(report.averageHr) + " bpm" : null],
  ];
  const stats = values
    .filter(([, v]) => v)
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
    .join("");
  const effort = report.mean
    ? num(report.mean[0]) + " % demandés · " + num(report.mean[1]) + " % d’effort"
    : "";
  const fuel = [report.drunk != null && num(report.drunk) + " ml bus", num(report.eaten) + " g de glucides"];
  return `<dl class="result-stats">${stats}</dl><h3>Ta stratégie</h3>
    <p>${report.initial == null ? "" : "Départ à " + num(report.initial) + " %<br>"}${effort}</p>
    <p>${fuel.filter(Boolean).join(" · ")}</p>${thermalRecap(report.thermalHistory, report.thermalSectors)}`;
}

// A run can start before the forecast returns. Keep measured splits and
// their journal links without inventing target times or differences.
export function measuredSectors(report, clock) {
  const splits = report.actual?.splits;
  if (!report.completed || report.comparison?.planned?.splits?.length > 1 || !splits?.length) return "";
  const km = (m) => (m / 1000).toLocaleString("fr-FR");
  let start = 0,
    previous = 0;
  const rows = splits.map(({ m, at }) => {
    const row = `<tr data-passage-s="${at}"><th scope="row">${km(start)} à ${km(m)} km</th>
      <td>${clock(at - previous)}</td><td>${clock(at)}</td></tr>`;
    start = m;
    previous = at;
    return row;
  });
  return `<section class="plan-comparison"><details class="plan-sectors" ${rows.length <= 6 ? "open" : ""}>
    <summary>Temps par secteur (${rows.length})</summary>
    <table aria-label="Temps par secteur"><thead><tr><th>Secteur</th><th>Temps</th><th>Cumul</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table></details></section>`;
}

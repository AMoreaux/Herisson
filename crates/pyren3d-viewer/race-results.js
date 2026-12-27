import { planDelta } from "./race-comparison.js";
import { cameraControls } from "./broadcast.js";
import { decisionReport } from "./race-journal.js";
import { digestiveRecap, injuryRecap } from "./race-decisions.js";
import { weatherRecap } from "./race-weather.js";
import { lampRecap } from "./race-light.js";
import { thermalRows } from "./race-vitals.js";

// Only advise on a recorded withdrawal or gear block, never on a low gauge
// at the end of a voluntary stop.
export function soloRetryAdvice({ completed, reason }) {
  if (completed || !reason) return "";
  switch (reason) {
    case "déficit hydrique persistant":
      return "Repère les points d’eau et prévois de quoi boire jusqu’au premier remplissage.";
    case "réserves et apports insuffisants":
      return "Prévois de quoi manger entre les ravitaillements dès le départ.";
    case "troubles digestifs persistants":
      return "Fractionne les prises de nourriture et ralentis si la digestion devient difficile.";
    case "épuisement prolongé":
      return "Réduis l’effort dès la première montée pour garder des réserves.";
    case "hypothermie sévère":
      return "Vérifie la météo en altitude et prévois une couche chaude dans Mon sac.";
    default:
      return /\b(crampons|piolet)\b/i.test(reason)
        ? "Dans Mon sac, vérifie que le matériel requis est adapté à ce passage, puis équipe-le avant la pente."
        : "";
  }
}

export function stageControls(mobile, duration) {
  return ` ${cameraControls(mobile)}
 <div class="tv-float"><strong data-following></strong><span data-weather></span></div>
 ${duration ? `<div class="tv-replay"><button data-replay>Rejouer</button><input type="range" min="0" max="${duration}" value="0" data-scrub aria-label="Rejeu de la course"><time data-replay-time>00:00:00</time><select aria-label="Vitesse de rejeu" data-multiplier><option value="10">×10</option><option value="60" selected>×60</option><option value="180">×180</option></select></div>` : ""}`;
}

export function thermalPeaks(sectors) {
  const percent = n => (n / 10).toLocaleString("fr-FR") + " %";
  const valid = n => Number.isInteger(n) && n >= 0 && n <= 1000;
  const peaks = Array.isArray(sectors) ? sectors.filter(s =>
    Number.isInteger(s?.m) && s.m > 0 && valid(s.cold) && valid(s.heat)) : [];
  return peaks.length ? `<table aria-label="Pics de fatigue thermique"><thead><tr><th>Fin du secteur</th><th>Froid</th><th>Chaleur</th></tr></thead>
    <tbody>${peaks.map(s => `<tr><th scope="row">${(s.m / 1000).toLocaleString("fr-FR")} km</th>
      <td>${percent(s.cold)}</td><td>${percent(s.heat)}</td></tr>`).join("")}</tbody></table>` : "";
}

export function thermalRecap(history, sectors) {
  const rows = thermalRows(history);
  if (!rows.length) return "";
  const peaks = thermalPeaks(sectors);
  const detail = peaks ? `<details class="plan-sectors"><summary>Pics par secteur</summary>${peaks}</details>` : "";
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

export function personalRecord(key, seconds, clock, compact = false) {
  if (!key || !Number.isFinite(seconds) || seconds <= 0) return "";
  try {
    const saved = Number(localStorage.getItem(key));
    const best = saved > 0 && Number.isFinite(saved) ? saved : Infinity;
    if (seconds < best) localStorage.setItem(key, seconds);
    if (compact && seconds <= best) return '<p class="tv-record">★ Record personnel sur cet appareil</p>';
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

// This is the recorded path, including a partial outing. No extrapolation to the finish.
export function soloProfile(series) {
  const length = series.at(-1)?.[0];
  if (!length || series.length < 2) return "";
  const heights = series.map(p => p[2]);
  const low = Math.min(...heights), high = Math.max(...heights);
  const points = series.map(([d,,h]) => {
    const y = low === high ? 45 : 80 - 72 * (h - low) / (high - low);
    return (400 * d / length).toFixed(1) + "," + y.toFixed(1);
  }).join(" ");
  return `<svg class="result-profile" viewBox="0 0 400 94" preserveAspectRatio="none" role="img"
    aria-label="Profil altimétrique de la sortie, de ${Math.round(low)} à ${Math.round(high)} m">
    <defs><linearGradient id="result-fill" x2="0" y2="1">
      <stop stop-color="#ff9957" stop-opacity=".46"/><stop offset="1" stop-color="#ff9957" stop-opacity=".04"/>
    </linearGradient></defs>
    <polygon points="0,94 ${points} 400,94" fill="url(#result-fill)"/>
    <polyline points="${points}" fill="none" stroke="#ffa064" stroke-width="2" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

export function soloSummary(report, clock) {
  const num = n => Math.round(n).toLocaleString("fr-FR");
  const distance = report.distance < 1000 ? num(report.distance) + " m"
    : (report.distance / 1000).toFixed(2).replace(".", ",") + " km";
  const delta = report.completed && planDelta(report.comparison);
  const actual = report.actual ?? report.comparison?.actual;
  const pace = Math.round(report.pace);
  const stats = rows => rows.filter(([,v]) => v).map(([k,v]) =>
    `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
  return `<time class="result-clock">${clock(report.seconds)}</time>
    ${delta ? `<p class="result-gap">${delta}</p>` : ""}
    <dl class="result-stats">${stats([
      ["Distance", distance], ["D+", num(report.ascent) + " m"],
      ["D−", report.descent != null && num(report.descent) + " m"],
    ])}</dl>
    <dl class="result-splits">${stats([
      ["En mouvement", report.moving !== report.seconds && clock(report.moving)],
      ["À l’arrêt", actual?.stoppedS > 0 && clock(actual.stoppedS)],
      ["Allure en mouvement", pace > 0 && Math.floor(pace / 60) + ":" + String(pace % 60).padStart(2, "0") + " /km"],
      ["FC moyenne", report.averageHr != null && num(report.averageHr) + " bpm"],
      ["Glycogène restant", actual?.energyPct != null && num(actual.energyPct) + " %"],
    ])}</dl>`;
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

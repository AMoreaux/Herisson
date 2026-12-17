import { crampRules } from "./race-catalog.js";
import { weatherChoices, weatherTitle } from "./race-weather.js";

// Only the owner's bib has these episodes. Labels come from the client, never
// from arbitrary text in a notification or a strategy saved in local storage.
const choices = {
  slow: ["Limiter l’effort à 55 %", "La cible prévue reprend après récupération."],
  hold: ["Suspendre les prises prévues", "Les boissons restent prévues. Les aliments et poudres sautés ne seront pas rattrapés."],
  rest: ["Faire une pause de 5 min", "Le chrono et la digestion continuent."],
  continue: ["Garder le plan", "Effort et ravitaillement inchangés."],
};

const duration = seconds => seconds % 60 ? remaining(seconds, 0) : seconds / 60 + " min";
const legacyCramp = { pendingCap: 55, slowSeconds: 240, restSeconds: 60, continueSeconds: 360, continueCap: 65 };

function crampChoices({ rules = legacyCramp, relapse }) {
  return {
    slow: [`Ralentir pendant ${duration(rules.slowSeconds)}`, "Effort limité à 45 %."],
    walk: ["Marcher pendant 1 min 30 s", "Marche uniquement." + (relapse ? "" : " Le risque de récidive diminue.")],
    rest: [`S’arrêter ${duration(rules.restSeconds)}`, "Le chrono continue." + (relapse ? "" : " Le risque de récidive est le plus faible.")],
    continue: [`Continuer pendant ${duration(rules.continueSeconds)}`, `Effort limité à ${Number(rules.continueCap)} %.` +
      (relapse ? "" : " Le risque de récidive est le plus élevé.")],
  };
}

export function crampPolicyMarkup() {
  return `<label>Crampe musculaire<select name="cramp">${Object.entries(crampChoices({rules: crampRules}))
    .map(([key, [label]]) => `<option value="${key}">${label}</option>`).join("")}</select></label>
    <p>Après une crampe, continuer augmente le risque de récidive. Marcher ou s’arrêter le réduit.</p>`;
}

export const crampTitle = detail => detail.relapse ? "Récidive de crampe" : "Crampe musculaire";
export const crampSummary = detail => decisionSummary(detail, crampChoices(detail));

const legacyInjury = {
  slow: { cap: 45, seconds: 480 },
  steady: { cap: 60, seconds: 1500 },
  restSeconds: 120,
};

// Live prompts, the private journal and the recap use the same snapshot.
function injuryChoices(options = legacyInjury, kind) {
  const label = limit => `Limiter l’effort à ${Number(limit.cap)} % pendant ${duration(limit.seconds)}`;
  const stop = kind === "blister" ? "Tu ajustes ta chaussure." : "Tu prends le temps de récupérer.";
  return {
    slow: [label(options.slow), "Tu ralentis davantage pour retrouver ta cible plus tôt."],
    steady: [label(options.steady), "Tu gardes plus de rythme avec une limite plus longue."],
    rest: [`S’arrêter ${duration(options.restSeconds)}`, stop + " Le chrono continue pendant l’arrêt."],
  };
}

export const injuryTitle = (event) => event.kind === "fall" ? "Chute légère" : "Ampoule au pied";
export const injurySummary = (detail) => decisionSummary(detail, injuryChoices(detail.options));

export function injuryRecap(events = []) {
  const event = events.find(e => e.injury);
  if (!event) return "";
  return `<h3>Ta blessure en course</h3><p><b>${distance(event.start.m)} · ${injuryTitle(event)}</b><br>${injurySummary(event.injury)}</p>`;
}

const distance = (m) => (m / 1000).toFixed(2).replace(".", ",") + " km";
export function decisionSummary({ decision, skipped }, list = choices) {
  if (!decision) return "Aucune intervention";
  const origin = decision.automatic ? "Consigne automatique" : "Ton choix";
  const missed = skipped ? ` · ${skipped} ${skipped === 1 ? "prise ignorée" : "prises ignorées"}` : "";
  return `${origin} · ${list[decision.choice]?.[0] ?? "Décision enregistrée"}${missed}`;
}

export function digestiveRecap(events = []) {
  const rows = events.filter((e) => e.digestion);
  if (!rows.length) return "";
  return `<h3>Tes incidents digestifs</h3>${rows.map(({ start, digestion }) =>
    `<p><b>${distance(start.m)} · ${digestion.vomited ? "Vomissement" : "Nausées"}</b><br>${decisionSummary(digestion)}</p>`,
  ).join("")}`;
}

function prompt(event, action, header, list, jacket = false) {
  const detail = event[action];
  return `<section class="tv-incident" data-decision="${event.id}" tabindex="-1" aria-label="Décision de course">
    <div>${header}</div>
    ${detail.deadline == null ? "" : `<p>Choix automatique dans <b data-deadline="${detail.deadline}" role="timer" aria-live="off"></b><br>${list[detail.fallback][0]}</p>`}
    <div class="tv-responses">${Object.entries(list)
      .filter(([key]) => key !== "jacket" || jacket)
      .map(([key, [label, info]]) =>
        `<button data-race-act="${action}" data-episode="${event.id}" data-choice="${key}">${label}<small>${info}</small></button>`).join("")}</div></section>`;
}

function digestiveMarkup(events) {
  const event = events.find((e) => e.digestion && !e.end);
  if (!event) return "";
  const d = event.digestion;
  const title = d.vomited ? "Après un vomissement" : "Nausées";
  const header = `<strong>${title}</strong> · depuis ${distance(event.start.m)}`;
  if (d.decision) return `<div class="tv-incident">${header}<p>${decisionSummary(d)}</p></div>`;

  return prompt(event, "digestion", header, choices);
}

function injuryMarkup(events, paceCap = 60) {
  const event = events.find(e => e.injury && !e.end);
  if (!event) return "";
  const header = `<strong>${injuryTitle(event)}</strong> · depuis ${distance(event.start.m)}`;
  const decision = event.injury.decision;
  if (decision) return `<div class="tv-incident">${header}<p>${injurySummary(event.injury)}<br>
    Temps restant · <b data-recovery="${decision.until}" role="timer" aria-live="off"></b></p></div>`;
  return prompt(event, "injury", header + `<br>Effort limité à ${Number(paceCap)} % en attendant ton choix.`, injuryChoices(event.injury.options, event.kind));
}

function crampMarkup(events, paceCap) {
  const event = events.find(e => e.cramp && !e.end);
  if (!event) return "";
  const { cramp } = event;
  const header = `<strong>${crampTitle(cramp)}</strong> · depuis ${distance(event.start.m)}`;
  if (cramp.decision) return `<div class="tv-incident">${header}<p>${crampSummary(cramp)}<br>
    Temps restant · <b data-recovery="${cramp.decision.until}" role="timer" aria-live="off"></b></p></div>`;
  const cap = paceCap ?? cramp.rules?.pendingCap ?? legacyCramp.pendingCap;
  const recovery = cramp.rules && cramp.deadline == null
    ? `<br>Sans réponse, fin de la gêne dans <b data-recovery="${event.start.at + cramp.rules.recoverySeconds}" role="timer" aria-live="off"></b>.`
    : "";
  return prompt(event, "cramp", header + `<br>Effort limité à ${Number(cap)} % en attendant ton choix.` + recovery, crampChoices(cramp));
}

export function decisionMarkup(events = [], { jacket, wearing, paceCap } = {}) {
  const weather = events.filter((e) => e.weather && !e.weather.decision && !e.end).map((e) => {
    const header = `<strong>${weatherTitle(e)}</strong> · depuis ${distance(e.start.m)}`;
    return prompt(e, "weather", header, weatherChoices(e), jacket && !wearing);
  }).join("");
  return crampMarkup(events, paceCap) + injuryMarkup(events, paceCap) + weather + digestiveMarkup(events);
}

export function remaining(deadline, elapsed) {
  const seconds = Math.max(0, deadline - elapsed);
  return seconds < 60 ? seconds + " s" : Math.floor(seconds / 60) + " min " + String(seconds % 60).padStart(2, "0") + " s";
}

// Keep the buttons (and keyboard focus) across live updates. The server alone
// resolves timeouts. Never send a choice from this countdown.
export function updateDeadline(root, elapsed) {
  for (const timer of root.querySelectorAll("[data-recovery]"))
    timer.textContent = remaining(Number(timer.dataset.recovery), elapsed);
  for (const timer of root.querySelectorAll("[data-deadline]")) {
    const deadline = Number(timer.dataset.deadline);
    const text = remaining(deadline, elapsed);
    if (timer.textContent === text) continue;
    timer.textContent = text;
    for (const button of timer.closest("[data-decision]").querySelectorAll("[data-choice]"))
      button.disabled = elapsed >= deadline;
  }
}

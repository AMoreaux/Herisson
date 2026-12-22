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

const detail = e => e.cramp ?? e.injury ?? e.weather ?? e.digestion;
const deadline = e => detail(e).deadline ?? Infinity;

export function incidentTitle(e) {
  if (e.headlamp) return e.headlamp.emptyAt != null ? "Frontale déchargée" : "Charge faible";
  if (e.cramp) return crampTitle(e.cramp);
  if (e.injury) return injuryTitle(e);
  if (e.weather) return weatherTitle(e);
  return e.digestion?.vomited ? "Après un vomissement" : "Nausées";
}

// Keep the chronological journal intact. Timed decisions come first and
// manual prompts stay in arrival order. Lamp controls are always separate.
export function pendingIncidents(events = []) {
  return events.filter(e => !e.end && detail(e) && !detail(e).decision)
    .sort((a, b) => deadline(a) - deadline(b) || a.id - b.id);
}

export const pendingLamp = events => events.find(e => !e.end && e.headlamp && e.headlamp.swapAt == null);

function incidentCard(event, state, showLimit) {
  const { cramp, injury, weather, digestion } = event;
  const header = `<strong>${incidentTitle(event)}</strong> · depuis ${distance(event.start.m)}`;
  const { decision } = detail(event);
  if (decision) {
    if (weather) return "";
    const summary = cramp ? crampSummary(cramp) : injury ? injurySummary(injury) : decisionSummary(digestion);
    const timer = decision.until == null ? "" :
      `<br>Temps restant · <b data-recovery="${decision.until}" role="timer" aria-live="off"></b>`;
    return `<div class="tv-incident">${header}<p>${summary}${timer}</p></div>`;
  }
  if (weather) return prompt(event, "weather", header, weatherChoices(event), state.jacket && !state.wearing);
  if (digestion) return prompt(event, "digestion", header, choices);
  const cap = state.paceCap ?? (injury ? 60 : cramp.rules?.pendingCap ?? legacyCramp.pendingCap);
  const limit = showLimit ? `<br>Effort limité à ${Number(cap)} % en attendant ton choix.` : "";
  if (injury) return prompt(event, "injury", header + limit, injuryChoices(injury.options, event.kind));
  const recovery = cramp.rules && cramp.deadline == null
    ? `<br>Sans réponse, fin de la gêne dans <b data-recovery="${event.start.at + cramp.rules.recoverySeconds}" role="timer" aria-live="off"></b>.`
    : "";
  return prompt(event, "cramp", header + limit + recovery, crampChoices(cramp));
}

export function decisionMarkup(events = [], state = {}) {
  const pending = pendingIncidents(events);
  const lamp = pendingLamp(events);
  const answered = events.filter(e => !e.end && detail(e)?.decision);
  const active = [...pending, ...answered];
  const stop = events.find(e => e.id === state.stopEpisode);
  const source = stop ?? active.find(e => e.id === state.paceCapEpisode);
  const multiple = active.length > 1 || (active.length === 1 && (lamp || (stop && !active.includes(stop))));
  let overview = "";
  if (multiple) {
    const effect = stop ? "arrêt en cours" : state.paceCap === 20 ? "marche uniquement" :
      state.paceCap ? "effort limité à " + Number(state.paceCap) + " %" : "";
    const constraint = source && effect ? `<strong>${incidentTitle(source)} · ${effect}</strong>` : "";
    const count = pending.length;
    const links = lamp ? [...pending, lamp] : count > 1 ? pending : [];
    const jumps = links.map(e =>
      `<button type="button" data-jump-incident="${e.headlamp ? "light" : Number(e.id)}">${incidentTitle(e)}</button>`).join("");
    const label = count > 1 ? `${count} décisions en attente` : count ? "1 décision en attente" : "";
    if (constraint || jumps) overview = `<div class="tv-overview">${constraint}${label ? `<span>${label}</span>` : ""}${jumps}</div>`;
  }
  return overview + active.map(e => incidentCard(e, state, !overview || !source)).join("");
}

export function jumpToIncident(root, id) {
  const target = root.querySelector(id === "light" ? "[data-light]" : `[data-decision="${Number(id)}"]`);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "nearest" });
}

export function remaining(deadline, elapsed) {
  const seconds = Math.max(0, deadline - elapsed);
  return seconds < 60 ? seconds + " s" : Math.floor(seconds / 60) + " min " + String(seconds % 60).padStart(2, "0") + " s";
}

// Keep the buttons (and keyboard focus) across live updates. The server alone
// resolves timeouts. Never send a choice from this countdown.
export function updateDeadline(root, elapsed, scale = 1) {
  const countdown = (end) => remaining(Math.ceil((end - elapsed) / scale), 0) + (scale > 1 ? " (réel)" : "");
  for (const timer of root.querySelectorAll("[data-recovery]"))
    timer.textContent = countdown(Number(timer.dataset.recovery));
  for (const timer of root.querySelectorAll("[data-deadline]")) {
    const deadline = Number(timer.dataset.deadline);
    const text = countdown(deadline);
    if (timer.textContent === text) continue;
    timer.textContent = text;
    for (const button of timer.closest("[data-decision]").querySelectorAll("[data-choice]"))
      button.disabled = elapsed >= deadline;
  }
}

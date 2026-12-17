import { weatherChoices, weatherTitle } from "./race-weather.js";

// Only the owner's bib has these episodes. Labels come from the client, never
// from arbitrary text in a notification or a strategy saved in local storage.
const choices = {
  slow: ["Limiter l’effort à 55 %", "La cible prévue reprend après récupération."],
  hold: ["Suspendre les prises prévues", "Les boissons restent prévues. Les aliments et poudres sautés ne seront pas rattrapés."],
  rest: ["Faire une pause de 5 min", "Le chrono et la digestion continuent."],
  continue: ["Garder le plan", "Effort et ravitaillement inchangés."],
};

const legacyInjury = {
  slow: { cap: 45, seconds: 480 },
  steady: { cap: 60, seconds: 1500 },
  restSeconds: 120,
};

// Live prompts, the private journal and the recap use the same snapshot.
function injuryChoices(options = legacyInjury, kind) {
  const duration = seconds => seconds % 60 ? remaining(seconds, 0) : seconds / 60 + " min";
  const label = limit => `Limiter l’effort à ${Number(limit.cap)} % pendant ${duration(limit.seconds)}`;
  const stop = kind === "blister" ? "Tu ajustes ta chaussure." : "Tu prends le temps de récupérer.";
  return {
    slow: [label(options.slow), "Tu ralentis davantage pour retrouver ta cible plus tôt."],
    steady: [label(options.steady), "Tu gardes plus de rythme avec une limite plus longue."],
    rest: [`S’arrêter ${duration(options.restSeconds)}`, stop + " Le chrono continue pendant l’arrêt."],
  };
}

export function injuryPolicyMarkup(policy = "slow", rules, blisterPolicy = policy) {
  function select(title, name, selected, options) {
    return `<label>${title}<select name="${name}">${Object.entries(injuryChoices(options))
      .map(([key, [label]]) => `<option value="${key}" ${key === selected ? "selected" : ""}>${label}</option>`)
      .join("")}</select></label>`;
  }
  const fields = rules
    ? select("En cas de chute légère", "injuryPolicy", policy, rules.fall)
      + select("En cas d’ampoule", "blisterPolicy", blisterPolicy, rules.blister)
    : select("En cas de blessure légère", "injuryPolicy", policy);
  return `<fieldset><legend>Blessures</legend>${fields}
    <p>Ton effort reste plafonné à 60 % en attendant ta réponse. Sans réponse sous 2 min, la consigne s’applique même hors connexion.</p>
    ${rules ? "<p>En descente raide, réduire ton effort diminue le risque de chute.</p>" : ""}</fieldset>`;
}

export const injuryTitle = (event) => event.kind === "fall" ? "Chute légère" : "Ampoule au pied";
export const injurySummary = (detail) => decisionSummary(detail, injuryChoices(detail.options));

export function injuryRecap(events = []) {
  const event = events.find(e => e.injury);
  if (!event) return "";
  return `<h3>Ta blessure en course</h3><p><b>${distance(event.start.m)} · ${injuryTitle(event)}</b><br>${injurySummary(event.injury)}</p>`;
}

export function policyMarkup(policy = "slow") {
  return `<label>En cas de nausées<select name="digestPolicy">${Object.entries(choices)
    .map(([key, [title]]) => `<option value="${key}" ${key === policy ? "selected" : ""}>${title}</option>`)
    .join("")}</select></label>
    <p>Tu auras 2 min pour réagir. Sans réponse, ton coureur suivra cette consigne, même hors connexion.</p>`;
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
    <p>Choix automatique dans <b data-deadline="${detail.deadline}" role="timer" aria-live="off"></b><br>${list[detail.fallback][0]}</p>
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

export function decisionMarkup(events = [], { jacket, wearing, paceCap } = {}) {
  const weather = events.filter((e) => e.weather && !e.weather.decision && !e.end).map((e) => {
    const header = `<strong>${weatherTitle(e)}</strong> · depuis ${distance(e.start.m)}`;
    return prompt(e, "weather", header, weatherChoices(e), jacket && !wearing);
  }).join("");
  return injuryMarkup(events, paceCap) + weather + digestiveMarkup(events);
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

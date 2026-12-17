import { weatherChoices, weatherTitle } from "./race-weather.js";

// Only the owner's bib has these episodes. Labels come from the client, never
// from arbitrary text in a notification or a strategy saved in local storage.
const choices = {
  slow: ["Limiter l’effort à 55 %", "La cible prévue reprend après récupération."],
  hold: ["Suspendre les prises prévues", "Les boissons restent prévues. Les aliments et poudres sautés ne seront pas rattrapés."],
  rest: ["Faire une pause de 5 min", "Le chrono et la digestion continuent."],
  continue: ["Garder le plan", "Effort et ravitaillement inchangés."],
};

export function policyMarkup(policy = "slow") {
  return `<label>En cas de nausées<select name="digestPolicy">${Object.entries(choices)
    .map(([key, [title]]) => `<option value="${key}" ${key === policy ? "selected" : ""}>${title}</option>`)
    .join("")}</select></label>
    <p>Tu auras 2 min pour réagir. Sans réponse, ton coureur suivra cette consigne, même hors connexion.</p>`;
}

const distance = (m) => (m / 1000).toFixed(2).replace(".", ",") + " km";
export function decisionSummary({ decision, skipped }) {
  if (!decision) return "Aucune intervention";
  const origin = decision.automatic ? "Consigne automatique" : "Ton choix";
  const missed = skipped ? ` · ${skipped} ${skipped === 1 ? "prise ignorée" : "prises ignorées"}` : "";
  return `${origin} · ${choices[decision.choice]?.[0] ?? "Décision enregistrée"}${missed}`;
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

export function decisionMarkup(events = [], { jacket, wearing } = {}) {
  const weather = events.filter((e) => e.weather && !e.weather.decision && !e.end).map((e) => {
    const header = `<strong>${weatherTitle(e)}</strong> · depuis ${distance(e.start.m)}`;
    return prompt(e, "weather", header, weatherChoices(e), jacket && !wearing);
  }).join("");
  return weather + digestiveMarkup(events);
}

export function remaining(deadline, elapsed) {
  const seconds = Math.max(0, deadline - elapsed);
  return seconds < 60 ? seconds + " s" : Math.floor(seconds / 60) + " min " + String(seconds % 60).padStart(2, "0") + " s";
}

// Keep the buttons (and keyboard focus) across live updates. The server alone
// resolves timeouts. Never send a choice from this countdown.
export function updateDeadline(root, elapsed) {
  for (const timer of root.querySelectorAll("[data-deadline]")) {
    const deadline = Number(timer.dataset.deadline);
    const text = remaining(deadline, elapsed);
    if (timer.textContent === text) continue;
    timer.textContent = text;
    for (const button of timer.closest("[data-decision]").querySelectorAll("[data-choice]"))
      button.disabled = elapsed >= deadline;
  }
}

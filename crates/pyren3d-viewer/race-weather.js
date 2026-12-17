const rainChoices = {
  continue: ["Garder le plan", "Aucun changement d’effort ou de tenue."],
  jacket: ["Enfiler la veste", "30 s d’arrêt. La veste protège de la pluie mais peut tenir trop chaud."],
  slow: ["Limiter l’effort à 60 %", "La cible prévue reprend à l’éclaircie."],
};
const clearingChoices = {
  continue: ["Garder la veste", "Tu restes protégé du vent et du froid."],
  remove: ["Retirer la veste", "30 s d’arrêt pour la ranger et mieux évacuer la chaleur."],
};
const gustChoices = {
  continue: ["Garder le plan", "Le vent reste pris en compte dans l’effort."],
  slow: ["Limiter l’effort à 50 %", "La limite disparaît quand les rafales faiblissent."],
  rest: ["S’arrêter 2 min", "Le chrono et la météo continuent. Le vent peut persister."],
};

export function weatherPolicyMarkup(policy = {}, jacket, shellDecisions = false) {
  function options(list, selected) {
    return Object.entries(list).map(([key, [title]]) =>
      `<option value="${key}" ${key === selected ? "selected" : ""} ${key === "jacket" && !jacket ? "disabled" : ""}>${title}</option>`).join("");
  }
  return `<fieldset><legend>Imprévus météo</legend>
    <label>En cas de pluie<select name="rainPolicy">${options(rainChoices, policy.rain)}</select></label>
    <label>En cas de fortes rafales<select name="gustPolicy">${options(gustChoices, policy.gust)}</select></label>
    ${shellDecisions ? `<label>À l’éclaircie<select name="clearingPolicy"${jacket ? "" : " disabled"}>${options(clearingChoices, policy.clearing)}</select></label>
    <p>Pour enfiler une veste à l’arrivée de la pluie, prévois un imperméable. Le coupe-vent reste disponible en commande manuelle.</p>` : ""}
    <p>Sans réponse sous 2 min, ces consignes s’appliquent même hors connexion.</p>
  </fieldset>`;
}

export const weatherTitle = (e) => e.kind === "clearing" ? "Éclaircie" : e.kind === "storm" ? "Rafales de vent" : "Averse";
export const weatherChoices = (e) => e.kind === "clearing" ? clearingChoices : e.kind === "storm" ? gustChoices : rainChoices;

export function weatherSummary(e) {
  const d = e.weather.decision;
  if (!d) return "Aucune intervention";
  return (d.automatic ? "Consigne automatique" : "Ton choix") + " · " + weatherChoices(e)[d.choice][0];
}

export function weatherRecap(events = []) {
  const rows = events.filter((e) => e.weather);
  if (!rows.length) return "";
  return `<h3>Tes décisions météo</h3>${rows.map((e) => {
    const peak = e.weather.peakGustKmh;
    return `<p><b>${(e.start.m / 1000).toFixed(2).replace(".", ",") + " km"} · ${weatherTitle(e)}${peak ? " jusqu’à " + peak + " km/h" : ""}</b><br>${weatherSummary(e)}</p>`;
  }).join("")}`;
}

export function liveWeather(events = [], time) {
  return events.filter((e) => e.weather && !e.end).map((e) => {
    const { peakGustKmh, decision } = e.weather;
    const label = peakGustKmh ? "Rafales jusqu’à " + peakGustKmh + " km/h" : weatherTitle(e);
    const recent = decision && time - decision.at < 15;
    const response = decision && (decision.choice === "slow" || (recent && decision.choice !== "continue"))
      ? weatherSummary(e) : "";
    if (!peakGustKmh && !response) return "";
    return `<div class="tv-conditions">${label}${response ? " · " + response : ""}</div>`;
  }).join("");
}

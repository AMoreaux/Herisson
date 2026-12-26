import { raceLimitHours, defaultLamp, lampIn, lampModes, maxSpares, product, rainShell } from "./race-catalog.js";

export const incidentHelp = "Réaliste utilise la fréquence de base des incidents. Le réglage « Imprévus renforcés » augmente le risque de chute, d’ampoule et de crampe. La météo, la digestion et la frontale suivent les mêmes règles.";

const duration = seconds => {
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + " h" + (minutes % 60 ? " " + String(minutes % 60).padStart(2, "0") : "");
};

// Match the solo finish clock. Battery shortages still round up for packing.
const elapsed = seconds => seconds < 60 ? "moins de 1 min" : duration(Math.round(seconds / 60) * 60);

const overlap = (a, b, start, end) => Math.max(0, Math.min(b, end) - Math.max(a, start));

// Keep draft requests separate from registration, live updates and their retry loop.
export function forecastQueue(request, render, delay = 450) {
  let key, timer, controller;
  function cancel() {
    clearTimeout(timer);
    controller?.abort();
    key = undefined;
  }
  function update(plan) {
    const next = JSON.stringify(plan);
    if (next === key) return;
    cancel();
    key = next;
    // The timeline editor mutates its arrays in place.
    const snapshot = JSON.parse(next);
    controller = new AbortController();
    const { signal } = controller;
    render(snapshot, { status: "pending" });
    timer = setTimeout(async () => {
      let result;
      try {
        result = await request(snapshot, signal);
      } catch {
        result = { status: "error" };
      }
      if (signal.aborted) return;
      if (result.status === "error") key = undefined;
      render(snapshot, result);
    }, delay);
  }
  return { update, cancel };
}

export function racePreview(race, course, bag, { efforts }, forecast) {
  const { status, personal } = forecast;
  const { seconds, night, unplanned, dayLit } = status === "finished" ? forecast : {};
  const kit = bag.kit ?? [];
  const lamp = lampIn(kit) ?? product(defaultLamp);
  const light = race.lighting && bag.lamp ? {
    hours: lamp.hours, mode: bag.lampMode ?? 1, auto: bag.autoSwap,
    spares: kit.find(item => item.id === lamp.spare)?.qty ?? 0,
  } : null;
  const descents = race.sectors.filter(s => s.grade <= -8);
  const pace = Math.max(0, ...efforts.filter((e, i) =>
    descents.some(s => overlap(e.m, efforts[i + 1]?.m ?? course.m, s.start, s.end) > 0)
  ).map(e => e.pace));
  return {
    limitHours: raceLimitHours(course), status, personal, error: forecast.error, variable: race.weather === "variable",
    individual: race.mode === "realiste",
    seconds, night, unplanned, dayLit, light, lamp: bag.lamp, lighting: true,
    // Only the public forecast window is known before departure.
    wet: (seconds == null || seconds >= 17 * 60) && ["variable", "storm"].includes(race.weather),
    possible: seconds == null || (race.weather === "variable" && seconds < 47 * 60),
    cold: race.weather === "cold", heat: race.weather === "heat",
    // Check actual waterproofing even when the race has no automatic rain decision.
    shell: rainShell(bag, true), warm: bag.fleece || bag.insulated,
    water: bag.flasks, steep: race.injuryDecisions && pace > 0, pace,
  };
}

export function soloPreview(projection, settings, layers, pace, water) {
  const p = projection?.preparation;
  const warmLayers = layers.filter(v => ["polaire", "veste_isolante"].includes(v.type));
  return {
    ...p, night: projection?.arrived ? p?.night : null, pace, water,
    solo: !!settings, unlitS: projection?.arrived ? p?.unlitS : null,
    lighting: !!settings, lamp: !!settings?.light, light: settings?.light,
    steep: settings && p?.steep, shell: layers.some(v => v.impermeable),
    windproof: layers.some(v => v.coupe_vent),
    warm: warmLayers.length > 0, warmLayers,
  };
}

// Compare the full stock with the whole night, including missing on markers.
const lightDemand = ({ night, dayLit = 0, swapNightS = 0 }) => night + dayLit - swapNightS;

export function lightMargin(preview) {
  const { light, night } = preview;
  if (!light || night == null) return null;
  return light.hours[light.mode] * 3600 * (1 + light.spares) - lightDemand(preview);
}

export function advice(p) {
  const tips = [];
  if (p.lighting && p.night > 0 && !p.lamp)
    tips.push("Sans frontale, tu marcheras de nuit. Ajoute une frontale au sac.");
  else if (p.unlitS > 0 && !p.unplanned)
    tips.push("Repère les passages de nuit, tu devras marcher sans éclairage sur une partie du trajet.");
  if (p.lamp && p.unplanned > 0)
    tips.push(p.unplanned === p.night
      ? "Programme l’allumage dans « Stratégie » pour éclairer le trajet de nuit."
      : "Ajuste l’allumage dans « Stratégie » pour couvrir le reste de la nuit.");
  if (p.light && p.night != null) {
    const { hours, mode, spares, auto } = p.light;
    const perSet = hours[mode] * 3600;
    const need = lightDemand(p);
    const missing = -lightMargin(p);
    if (p.dayLit) tips.push("Évite l’allumage de jour pour préserver ta batterie.");
    if (missing > 0) {
      const count = Math.ceil(missing / perSet);
      const add = "Ajoute des piles de rechange.";
      const fallback = mode > 0 ? "Réduis la puissance." : "Prévois de marcher une partie de la nuit.";
      const fix = count + spares <= maxSpares ? add : fallback;
      tips.push("Il manque de l’autonomie pour couvrir la nuit. " + fix);
    }
    if (spares && !auto && need > perSet)
      tips.push("Prévois un changement manuel ou active le remplacement automatique pour éviter une coupure.");
  }
  if (p.wet && !p.shell) {
    const forecast = p.possible ? "Averse possible." : "Précipitations prévues.";
    tips.push(forecast + " Ajoute une veste imperméable. Un coupe-vent seul ne suffit pas.");
  } else if (p.wind && !p.shell && !p.windproof) tips.push("Vent fort prévu. Pense à un coupe-vent.");
  if (p.cold && !p.warm) tips.push("Froid prévu. Pense à une polaire ou une doudoune.");
  if (p.heat) tips.push(p.water ? "Chaleur prévue. Vérifie tes points d’eau." : "Chaleur prévue. Emporte de l’eau.");
  if (p.steep) tips.push("Descente raide. " + (p.pace > 65
    ? "Réduis l’intensité pour limiter le risque de chute."
    : "Garde cette allure prudente pour limiter le risque de chute."));
  return tips;
}

// Text nodes keep the preview separate from the form and its validation.
export function showPreview(node, preview) {
  node.replaceChildren();
  node.hidden = !preview;
  if (!preview) return;
  const { seconds, night, light, lighting } = preview;
  const lines = advice(preview);
  const title = document.createElement("strong");
  const parts = [];
  if (seconds) parts.push("Durée simulée " + duration(seconds));
  if (preview.status === "pending") parts.push("Simulation du plan en cours…");
  if (preview.status === "blocked") parts.push("Passage bloqué. Vérifie le matériel technique.");
  if (preview.status === "withdrawn") parts.push("Abandon simulé · " + preview.withdrawal);
  if (preview.status === "limit") parts.push(`Arrivée non atteinte en ${preview.limitHours ?? 12} h.`);
  if (preview.status === "incomplete") parts.push("Simulation interrompue avant l’arrivée.");
  if (preview.status === "error") parts.push(preview.error || "Prévision indisponible.");
  if (night == null && lighting && !preview.status) parts.push("Durée de nuit inconnue");
  if (night > 0) parts.push("Nuit estimée à " + (seconds ? duration(night) : elapsed(night)));
  if (preview.unlitS > 0) parts.push(elapsed(preview.unlitS) + " de marche sans éclairage");
  if (night === 0) parts.push("Trajet de jour estimé");
  if (light && (night || preview.dayLit)) {
    const hours = light.hours[light.mode] * (1 + light.spares);
    parts.push(hours + " h d’autonomie en mode " + lampModes[light.mode]);
    if (seconds || (preview.solo && night != null && !preview.unlitS)) {
      const margin = lightMargin(preview);
      if (margin >= 0) parts.push(margin < 60 ? "Moins de 1 min de marge" :
        duration(Math.floor(margin / 60) * 60) + " de marge");
    }
  }
  title.textContent = parts.join(" · ") || "À vérifier avant le départ";
  node.append(title);
  if (lines.length) {
    const list = document.createElement("ul");
    for (const text of lines) {
      const row = document.createElement("li");
      row.textContent = text;
      list.append(row);
    }
    node.append(list);
  }
  if (preview.solo) {
    const note = document.createElement("small");
    note.textContent = "La simulation applique tes consignes automatiques, sans blessure, crampe ou intervention manuelle."
      + (light?.spares && !light.auto ? " Le chrono suppose que tu ne changes pas les piles." : "");
    node.append(note);
  }
  if (seconds) {
    const note = document.createElement("small");
    const profile = preview.personal ? "Ton profil vérifié" :
      preview.individual ? "Profil de référence avant inscription, puis ton profil vérifié" : "Profil commun";
    note.textContent = profile + " · Simulation sans blessure, crampe ou intervention manuelle."
      + (preview.variable ? " Averse simulée dès la 17e minute environ, horaire réel variable." : "")
      + " Nuit de 20 h à 7 h, heure de Paris.";
    node.append(note);
  }
  if (preview.status === "error" && !preview.error) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "an-link";
    button.dataset.retryForecast = "";
    button.textContent = "Réessayer la simulation";
    node.append(button);
  }
  node.hidden = !parts.length && !lines.length;
}

import { darkHours, defaultLamp, lampIn, lampModes, maxSpares, product, rainShell } from "./race-catalog.js";

export const incidentHelp = "Réaliste utilise la fréquence de base des blessures. Aventure augmente uniquement le risque de chute et d’ampoule. La météo, la digestion et la frontale suivent les mêmes règles.";

const duration = seconds => {
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + " h" + (minutes % 60 ? " " + String(minutes % 60).padStart(2, "0") : "");
};

const overlap = (a, b, start, end) => Math.max(0, Math.min(b, end) - Math.max(a, start));

// A planning reference, independent of the private athlete profile. Distribute
// the official ascent over the original climbs, even after custom effort cuts.
function raceClock(course, sectors, efforts) {
  const gain = sectors.reduce((total, s) => total + Math.max(0, s.gain), 0);
  const climbs = sectors.filter(s => s.gain > 0);
  return m => Math.min(43200, Math.round(efforts.reduce((total, e, i) => {
    const end = Math.min(m, efforts[i + 1]?.m ?? course.m);
    if (end <= e.m) return total;
    const share = gain ? climbs.reduce((sum, s) =>
      sum + s.gain * overlap(e.m, end, s.start, s.end) / (s.end - s.start), 0) / gain
      : (end - e.m) / course.m;
    return total + (end - e.m + 10 * course.up * share) * (3600 / 6000) * (65 / e.pace);
  }, 0)));
}

// Compare the scheduled on/off intervals with the server's dark intervals.
// A minute spent lit during daylight also consumes a minute of battery.
export function racePreview(race, course, bag, { efforts, events }) {
  const at = raceClock(course, race.sectors, efforts);
  const seconds = at(course.m);
  const dark = darkHours(race.start);
  const nightIn = (start, end) => dark.reduce((sum, [a, b]) => sum + overlap(a, b, start, end), 0);
  const night = nightIn(0, seconds);
  let on = null, unplanned = night, dayLit = 0;
  for (const e of [...events, { kind: "lampOff", m: course.m }]) {
    if (e.kind === "lampOn" && on == null) on = at(e.m);
    if (e.kind === "lampOff" && on != null) {
      const end = at(e.m);
      const covered = nightIn(on, end);
      unplanned -= covered;
      dayLit += end - on - covered;
      on = null;
    }
  }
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
    seconds, night, unplanned, dayLit, light, lamp: bag.lamp, lighting: true,
    // Only the public forecast window is known before departure.
    wet: seconds >= 17 * 60 && ["variable", "storm"].includes(race.weather),
    possible: race.weather === "variable" && seconds < 47 * 60,
    cold: race.weather === "cold", heat: race.weather === "heat",
    // Check actual waterproofing even when the race has no automatic rain decision.
    shell: rainShell(bag, true), warm: bag.fleece || bag.insulated,
    water: bag.flasks, steep: race.injuryDecisions && pace > 0, pace,
  };
}

export function soloPreview(projection, settings, layers, pace, water) {
  const p = projection?.preparation;
  return {
    ...p, night: projection?.arrived ? p?.night : null, pace, water,
    lighting: !!settings, lamp: !!settings?.light, light: settings?.light,
    steep: settings && p?.steep, shell: layers.some(v => v.impermeable),
    windproof: layers.some(v => v.coupe_vent),
    warm: layers.some(v => ["polaire", "veste_isolante"].includes(v.type)),
  };
}

export function advice(p) {
  const tips = [];
  if (p.lighting && p.night > 0 && !p.lamp)
    tips.push("Sans frontale, tu marcheras de nuit. Ajoute une frontale au sac.");
  if (p.lamp && p.unplanned > 0)
    tips.push("Programme l’allumage dans « Ma stratégie ». Il reste " + duration(p.unplanned) + " de nuit sans éclairage prévu.");
  if (p.light && p.night != null) {
    const { hours, mode, spares, auto } = p.light;
    const perSet = hours[mode] * 3600;
    const need = p.night + (p.dayLit ?? 0);
    const missing = need - perSet * (1 + spares);
    if (p.dayLit) tips.push("L’allumage de jour consomme " + duration(p.dayLit) + " d’autonomie.");
    if (missing > 0) {
      const count = Math.ceil(missing / perSet);
      const add = count === 1 ? "Ajoute un jeu de rechange." : "Ajoute " + count + " jeux de rechange.";
      const fallback = mode > 0 ? "Réduis la puissance." : "Prévois de marcher une partie de la nuit.";
      const fix = count + spares <= maxSpares ? add : fallback;
      tips.push("Il manque " + duration(missing) + " d’autonomie. " + fix);
    }
    if (spares && !auto && need > perSet)
      tips.push("Prévois un changement manuel ou active le remplacement à la panne.");
  }
  if (p.wet && !p.shell) {
    const forecast = p.possible ? "Averse possible." : "Précipitations prévues.";
    tips.push(forecast + " Ajoute une veste imperméable. Un coupe-vent seul ne suffit pas.");
  } else if (p.wind && !p.shell && !p.windproof) tips.push("Vent fort prévu. Pense à un coupe-vent.");
  if (p.cold && !p.warm) tips.push("Froid prévu. Pense à une polaire ou une doudoune.");
  if (p.heat) tips.push(p.water ? "Chaleur prévue. Vérifie tes points d’eau." : "Chaleur prévue. Emporte de l’eau.");
  if (p.steep) tips.push("Descente à 8 % ou plus. " + (p.pace > 65
    ? "Effort prévu à " + p.pace + " %. Réduis l’intensité pour limiter le risque de chute."
    : "La fatigue, la pluie et le manque de lumière augmentent le risque de chute."));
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
  if (seconds) parts.push("Repère " + duration(seconds));
  if (night == null && lighting) parts.push("Durée de nuit inconnue");
  if (night > 0) parts.push("Nuit estimée à " + duration(night));
  if (night === 0) parts.push("Trajet de jour estimé");
  if (light && (night || preview.dayLit)) {
    const hours = light.hours[light.mode] * (1 + light.spares);
    parts.push(hours + " h d’autonomie en mode " + lampModes[light.mode]);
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
  if (seconds) {
    const note = document.createElement("small");
    note.textContent = "Base de 6 km-effort/h à 65 %, ajustée par secteur, hors pauses et profil individuel. Nuit de 20 h à 7 h, heure de Paris."
      + (seconds === 43200 ? " Estimation limitée à 12 h." : "");
    node.append(note);
  }
  node.hidden = !parts.length && !lines.length;
}

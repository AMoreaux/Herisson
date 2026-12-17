import { lampModes } from "./race-catalog.js";
import { weatherSummary, weatherTitle } from "./race-weather.js";
import { crampSummary, crampTitle, decisionSummary, injurySummary, injuryTitle } from "./race-decisions.js";

// The race snapshot (including after a reconnect) is authoritative.
// Never reconstruct passes or private actions by comparing two polls.
const filters = { all: "Tous", me: "Moi", race: "Course", rivals: "Rivaux", weather: "Météo", actions: "Actions", decisions: "Décisions" };
const place = (n) => (n === 1 ? "1er" : n + "e");
const stamp = (t) =>
  [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map((v, i) => String(v).padStart(i ? 2 : 1, "0"))
    .join(":");
const distance = (m) =>
  m >= 1000 ? (m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " km" : Math.round(m) + " m";
const gap = (t) => (t < 60 ? t + " s" : stamp(t));
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

function publicMoment(e, name, mine) {
  const who = name(e.bib);
  const own = mine != null && mine === e.bib;
  const involved = own || (mine != null && mine === e.other && e.kind === "pass");
  const tags = ["race"];
  if (involved) tags.push("me");
  if (e.kind === "pass" && involved) tags.push("rivals");
  const title = {
    start: "Départ de la course",
    leader: own ? "Tu prends la tête" : who + " prend la tête",
    pass: own
      ? "Tu dépasses " + name(e.other)
      : who + (involved ? " te dépasse" : " dépasse " + name(e.other)),
    refill: own ? "Tu fais le plein au ravito" : who + " fait le plein au ravito",
    stop: own ? "Tu t’arrêtes au ravito" : who + " s’arrête au ravito",
    skip: own ? "Tu passes le ravito sans arrêt" : who + " passe le ravito sans arrêt",
    summit: own ? "Tu atteins le point haut" : who + " atteint le point haut",
    finished: own ? "Tu franchis la ligne" : who + " franchit la ligne",
    out: own ? "Ta course est terminée hors classement" : who + " termine hors classement",
    cheer: e.from + (own ? " t’encourage" : " encourage " + who),
  };
  if (!Object.hasOwn(title, e.kind)) return;
  return {
    tags,
    text: title[e.kind],
    publicOnly: !involved,
    checkpoint: e.kind === "summit",
    follow: involved && own && e.kind === "pass" ? e.other : e.bib,
    tone: involved && e.kind === "out" ? "critical" : involved ? "personal" : "race",
  };
}

const aid = { refill: "Plein d’eau", cup: "Gobelet", rest: "Pause", banana: "Banane" };
const missed = { drink: "Boisson", eat: "Prise alimentaire", layer: "Changement de tenue" };
const alerts = {
  cold: "Coup de froid", reserves: "Réserves basses", dehydrated: "Déshydratation",
  breath: "Souffle épuisé", freeze: "Sol gelé", gut: "Digestion chargée",
};

function privateMoment(e, name) {
  if (Object.hasOwn(alerts, e.kind)) {
    return { tags: ["me"], tone: "warning", text: alerts[e.kind],
      detail: e.kind === "gut" ? e.grams + " g en digestion" : undefined };
  }
  const action = {
    enabled: ["Imprévus activés · " + (e.adventure ? "Aventure" : "Réaliste")],
    drink: ["Tu as bu " + e.ml + " ml", "L’eau est absorbée progressivement."],
    eat: [e.name, e.carbsG + " g de glucides"],
    mix: ["Préparation · " + e.name, e.ml + " ml"],
    pace: ["Effort demandé · " + e.value + " %", e.planned ? "Selon le plan" : "Réglage manuel"],
    lampMode: ["Frontale · " + (lampModes[e.value] ?? "Changement de mode")],
    aidPlan: [(e.on ? "Ajout au ravito · " : "Retrait au ravito · ") + aid[e.action]],
    halt: ["Arrêt · " + duration(e.seconds)],
    skipped: [e.name ? e.name + " non consommée" : "Prise suspendue", e.carbsG ? e.carbsG + " g de glucides · consigne digestive" : "Consigne digestive"],
    missed: [missed[e.action] + " · action prévue impossible"],
    equipment: [(e.on ? "Équipé · " : "Au sac · ") + e.name],
  };
  if (Object.hasOwn(action, e.kind)) {
    const [text, detail] = action[e.kind];
    return { tags: ["me", "actions"], tone: e.kind === "missed" ? "warning" : "personal", text, detail };
  }
  const tags = ["me", "rivals"];
  if (e.kind === "rank") {
    const change = e.previousRank - e.rank;
    return {
      tags,
      text: change
        ? "Tu " +
          (change > 0 ? "gagnes " : "perds ") +
          Math.abs(change) +
          (Math.abs(change) === 1 ? " place" : " places")
        : "Tu es " + place(e.rank),
      detail: (e.previousRank ? place(e.previousRank) + " → " : "") + place(e.rank),
      tone: change < 0 ? "warning" : "personal",
    };
  }
  if (e.kind === "gap" && Number.isFinite(e.gapS)) {
    const where = { aid: "Au ravito", summit: "Au point haut", finish: "À l’arrivée" }[e.checkpoint];
    const delta =
      e.gapS === 0 ? "À égalité avec " : gap(Math.abs(e.gapS)) + (e.gapS > 0 ? " derrière " : " devant ");
    // When ahead, the journal only learns the gap once the rival arrives.
    return { tags, text: delta + name(e.other), detail: where, follow: e.other, tone: "rivals",
      checkpoint: e.gapS >= 0 };
  }
}

function swapComplete(event) {
  return event.headlamp.swapAt != null && !event.truncated && event.end?.at >= event.headlamp.swapAt + 30;
}

function episodes(event, active) {
  const id = "episode-" + event.id;
  const out = [];
  const add = (point, suffix, text, props) => {
    if (!point) return;
    const entry = { id: id + suffix, at: point.at, m: point.m, tags: ["me"], text, ...props };
    if (suffix === "-start" && event.end?.at > point.at) {
      entry.until = event.end.at;
      entry.episodeLabel = event.headlamp ? "Alerte frontale" : event.digestion ? "Trouble digestif" :
        event.cramp ? crampTitle(event.cramp) : event.injury ? injuryTitle(event) : weatherTitle(event);
    }
    out.push(entry);
  };
  if (event.headlamp) {
    const h = event.headlamp;
    const lamp = active && !event.end && h.swapAt == null;
    add(event.start, "-start", "Frontale · charge faible", { tone: "warning", lamp: lamp && h.emptyAt == null });
    // With automatic replacement the outage and swap have the same timestamp.
    if (h.swapAt != null) add({ at: h.swapAt, m: h.swapM }, "-swap",
      h.automatic ? "Remplacement automatique" : "Remplacement manuel", { tone: "personal" });
    if (h.emptyAt != null) add({ at: h.emptyAt, m: h.emptyM }, "-flat", "Frontale déchargée",
      { tone: lamp ? "critical" : "warning", lamp });
    if (swapComplete(event)) add(event.end, "-end", "Remplacement terminé", { tone: "personal" });
  }
  if (event.kind === "precipitation" || event.kind === "storm" || event.kind === "clearing") {
    const clearing = event.kind === "clearing";
    const gust = event.kind === "storm";
    const props = { tone: "weather", tags: ["me", "weather"] };
    const pending = active && !event.end && event.weather && !event.weather.decision;
    add(event.start, "-start", clearing ? "Éclaircie" : gust ? "Fortes rafales" : "Début des précipitations",
      pending ? { ...props, tone: "decision", pending, episode: event.id } : props);
    if (event.weather?.decision) add(event.weather.decision, "-choice", weatherSummary(event), props);
    if (!clearing) add(event.end, "-end", event.truncated ? "Exposition jusqu’à la fin de course" : gust ? "Fin des fortes rafales" : "Fin de l’exposition aux précipitations", props);
  }
  const d = event.cramp ?? event.digestion ?? event.injury;
  if (d) {
    const pending = active && !event.end && !d.decision;
    const later = d.vomit?.at > event.start.at;
    const title = event.cramp ? crampTitle(d) : event.injury ? injuryTitle(event) : d.vomited && !later ? "Vomissement" : "Nausées";
    if (later) add(d.vomit, "-vomit", "Vomissement", { tone: "warning" });
    add(event.start, "-start", title, {
      tone: pending ? "decision" : "warning",
      pending,
      episode: event.id,
    });
    if (d.decision) {
      add(d.decision, "-choice", event.cramp ? crampSummary(d) : event.injury ? injurySummary(d) : decisionSummary(d), { tone: "personal" });
    }
    const end = event.cramp ? "Fin de la crampe" : event.injury ? "Fin de l’épisode de blessure" : "Fin de l’épisode digestif";
    add(event.end, "-end", event.truncated ? title + " · épisode en cours à l’arrivée ou à l’arrêt" : end, { tone: "personal" });
  }
  return out.map(e => ({ ...e, tags: [...e.tags, "decisions"] }));
}

// The route already contains the weather itself. Pin each fallback where it
// actually took effect, which may be two minutes after the first warning.
export function forecastRoadbook(route, incidents) {
  if (!incidents?.length) return route;
  const entries = [];
  for (const event of incidents) {
    if (event.headlamp) {
      // The journal lists simultaneous events newest first.
      for (const e of episodes(event, false).reverse()) {
        entries.push({ seconds: e.at, m: e.m, text: e.text, kind: e.tone === "warning" ? "warning" : "gear" });
      }
      continue;
    }
    if (event.digestion) {
      entries.push({ seconds: event.start.at, m: event.start.m, kind: "warning",
        text: event.digestion.vomited ? "Vomissement" : "Nausées" });
    }
    const decision = (event.weather ?? event.digestion)?.decision;
    if (!decision) continue;
    const text = event.weather ? weatherTitle(event) + " · " + weatherSummary(event) : decisionSummary(event.digestion);
    entries.push({ seconds: decision.at, m: decision.m, text, kind: event.weather ? "weather" : "food" });
  }
  return entries.concat(route).sort((a, b) => a.seconds - b.seconds);
}

function duration(seconds) {
  if (seconds < 60) return seconds + " s";
  if (seconds >= 3600) return stamp(seconds);
  return Math.floor(seconds / 60) + " min" + (seconds % 60 ? " " + seconds % 60 + " s" : "");
}

function reportRow(event, effect) {
  const { cramp, injury, digestion, weather, headlamp, start } = event;
  const decision = (cramp ?? injury ?? digestion ?? weather)?.decision;
  const facts = [];
  let title, summary;
  if (headlamp) {
    title = "Frontale · charge faible";
    summary = headlamp.emptyAt != null ? "Panne à " + stamp(headlamp.emptyAt) : "Charge restante ≤ 20 %";
    if (headlamp.swapAt != null) {
      const swap = headlamp.automatic ? "Remplacement automatique" : "Remplacement manuel";
      summary = headlamp.emptyAt != null ? summary + " · " + swap : swap + " avant la panne";
      facts.push(swapComplete(event) ? "Rechange installé" : "Remplacement interrompu");
    }
  } else if (cramp) {
    title = crampTitle(cramp);
    summary = crampSummary(cramp);
  } else if (injury) {
    title = injuryTitle(event);
    summary = injurySummary(injury);
  } else if (digestion) {
    title = digestion.vomited ? "Vomissement" : "Nausées";
    summary = decisionSummary(digestion);
  } else {
    title = weatherTitle(event);
    summary = weatherSummary(event);
    if (weather.peakGustKmh) title += " · " + weather.peakGustKmh + " km/h";
  }
  if (effect?.unlitS) facts.push(duration(effect.unlitS) + " de nuit sans éclairage");
  if (effect?.pendingS) {
    const wait = decision && !decision.automatic ? " avant ta réponse" : " en attente de réponse";
    facts.push("Effort limité " + duration(effect.pendingS) + wait);
  }
  if (effect?.stoppedS) facts.push(duration(effect.stoppedS) + " d’arrêt");
  else if (decision?.choice === "jacket" || decision?.choice === "remove") facts.push("Aucun arrêt supplémentaire");
  if (effect?.cappedS) facts.push(duration(effect.cappedS) + " d’effort limité");
  else if (["slow", "steady", "walk"].includes(decision?.choice) || (cramp && decision?.choice === "continue")) facts.push("Aucune réduction supplémentaire");
  if (event.truncated && !headlamp) facts.push("Épisode actif en fin de course");
  return `<li><small>${stamp(start.at)} · ${distance(start.m)}</small>
    <b>${escape(title)}</b>${escape(summary)}
    ${facts.length ? `<strong>${escape(facts.join(" · "))}</strong>` : ""}</li>`;
}

// Old final snapshots have summaries but no measured durations.
export function decisionReport(state) {
  if (!state?.impact) return "";
  const { stoppedS, cappedS, unlitS, episodes } = state.impact;
  const events = (state.raceEvents ?? []).filter(e => e.cramp || e.injury || e.weather || e.digestion || e.headlamp);
  const responses = events.map(e => e.headlamp?.swapAt != null ? e.headlamp :
    (e.cramp ?? e.injury ?? e.weather ?? e.digestion)?.decision).filter(Boolean);
  const automatic = responses.filter(d => d.automatic).length;
  const manual = responses.length - automatic;
  const stops = Object.values(episodes).reduce((sum, e) => sum + e.stoppedS, 0);
  const choices = [
    manual && manual + (manual === 1 ? " choix manuel" : " choix manuels"),
    automatic && automatic + (manual ? "" : " choix") + (automatic === 1 ? " automatique" : " automatiques"),
  ].filter(Boolean);
  const activation = state.feed?.find(e => e.kind === "enabled");
  const totals = [
    ["À l’arrêt", stoppedS],
    ["Effort limité", cappedS],
    ["De nuit sans éclairage", unlitS],
  ];
  return `<section class="tv-impact" aria-label="Bilan personnel">
    <h3>Ta course en chiffres</h3>
    ${activation?.at ? `<small>Mesures depuis l’activation à ${stamp(activation.at)}</small>` : ""}
    <dl>${totals.map(([label, seconds]) => `<div><dt>${label}</dt><dd>${duration(seconds)}</dd></div>`).join("")}</dl>
    <small>Les arrêts incluent le ravito${stops ? " et " + duration(stops) + " pour tes décisions" : ""}.
    ${cappedS ? "L’effort limité compte le temps en mouvement où un imprévu a réduit ta cible." : ""}</small>
    ${events.length ? `<h3>Tes décisions</h3>
      <p>${choices.join(" · ") || "Aucune intervention"}</p>
      <ol>${events.map(e => reportRow(e, episodes[e.id])).join("")}</ol>` : ""}
  </section>`;
}

export function competitionJournal(r) {
  const mine = r.me && r.rows.find((row) => row.me)?.bib;
  const names = new Map(r.rows.map((row) => [row.bib, row.name]));
  const name = (bib) => names.get(bib) ?? "Dossard " + bib;
  const events = new Map();
  function add(list, prefix, describe) {
    for (const e of list ?? []) {
      const entry = describe(e);
      if (!entry || !Number.isFinite(e.at)) continue;
      const id = prefix + (e.id ?? [e.kind, e.at, e.bib, e.other, e.from].join("/"));
      events.set(id, { id, at: e.at, m: e.m, ...entry });
    }
  }
  add(r.feed, "race-", (e) => publicMoment(e, name, mine));
  if (!r.feed?.some((e) => e.kind === "start"))
    add([{ kind: "start", at: 0, bib: 0 }], "race-", (e) => publicMoment(e, name, mine));
  if (mine != null) {
    const s = r.me.state;
    add(s?.feed, "private-", (e) => e.bib === mine && privateMoment(e, name));
    for (const ep of s?.raceEvents ?? []) {
      for (const entry of episodes(ep, r.phase === "live" && s.status === "running"))
        events.set(entry.id, entry);
    }
  }
  return [...events.values()].sort((a, b) => b.at - a.at);
}

const weather = new Set([
  "debut-pluie",
  "debut-neige",
  "fin-precipitations",
  "gel-meteo",
  "au-dela-prevision",
  "gel",
  "sol-gele",
  "orage",
  "coucher",
]);
const warning = new Set([
  "deshydratation",
  "reserves-basses",
  "froid",
  "digestion",
  "flasques-vides",
  "souffle-vide",
  "sans-plan",
  "sac-vide",
]);
const critical = new Set([
  "blocage",
  "materiel-requis",
  "hors-mnt",
  "orage",
  "froid-sans-couche",
  "sol-gele",
]);
const milestones = new Set([
  "arrivee",
  "depart",
  "pause",
  "reprise",
  "reprise-main",
  "autoplay",
  "multiplicateur",
  "repli",
]);

const impacts = {
  boire: "L’eau est absorbée progressivement.",
  manger: "Les glucides seront disponibles après digestion.",
  "froid-sans-couche": "Ton souffle récupère plus lentement.",
  froid: "Ton souffle récupère plus lentement.",
  deshydratation: "Ton intensité maximale diminue.",
  "reserves-basses": "Les efforts intenses deviennent plus difficiles.",
  "souffle-vide": "Réduis l’intensité pour récupérer.",
  "flasques-vides": "Plus d’eau disponible avant le prochain remplissage.",
};

// Stored destination reports append a second "manuel" marker for the
// same action. Pair them one-to-one, preserving two sips in the same second.
export function reportEvents(events) {
  const merged = [];
  for (const e of events) {
    if (e.key === "manuel") {
      const match = merged.findLast((item) => item.t_s === e.t_s && item.label + " (manuel)" === e.label);
      if (match) {
        match.label = e.label;
        continue;
      }
    }
    merged.push({ ...e });
  }
  return merged;
}

const soloActions = new Set(["boire", "manger", "remplir", "couche", "geste", "decision",
  "refuge-eau", "refuge-ravitaillement", "manuel"]);

export function soloJournal(events, incidents, active = false) {
  const local = events
    .map(({ t_s: at, m, key, label, detail }, index) => {
      const category = weather.has(key) ? "weather" : milestones.has(key) ? "race" : "me";
      const tone = critical.has(key)
        ? "critical"
        : warning.has(key)
          ? "warning"
          : category === "me"
            ? "personal"
            : category;
      return {
        id: "solo-" + index,
        index,
        at,
        m,
        key,
        tags: soloActions.has(key) ? [category, "actions"] : [category],
        tone,
        text: label,
        detail: detail ?? (!label.includes("?") ? impacts[key] : undefined),
      };
    })
    .reverse();
  if (!incidents) return local;
  const moments = (incidents.raceEvents ?? []).flatMap(event => episodes(event, active));
  const rain = new Set(moments.filter(e => e.tags.includes("weather")).map(e => e.at));
  for (const e of incidents.feed ?? []) {
    const entry = privateMoment(e);
    if (entry) moments.push({ id: "action-" + e.id, at: e.at, m: e.m, ...entry });
  }
  // The simulator also records the start and end of precipitation.
  const native = local.filter(e => !rain.has(e.at) || !["debut-pluie", "debut-neige", "fin-precipitations"].includes(e.key));
  return [...moments, ...native].sort((a,b) => b.at - a.at);
}

const isAlert = e => e.tone === "critical" || e.tone === "warning";

// Only personal moments belong in a runner's comparison. Journal clocks
// include stops and still work when a stored event has no distance.
export function sectorJournals(ends, entries) {
  const personal = entries
    .filter(e => !e.publicOnly && Number.isSafeInteger(e.at) && e.at >= 0 && e.at <= ends.at(-1))
    // Display warnings before automatic responses in the same simulated second.
    .sort((a, b) => a.at - b.at || Number(isAlert(b)) - Number(isAlert(a)));
  const logs = ends.map(() => ({ events: [], ongoing: [] }));
  for (const e of personal) {
    // At a split, the summit closes the climb. Commands take effect on
    // the next leg. The finish includes events recorded on the line.
    const index = ends.findIndex((end, i) => e.at < end ||
      (e.at === end && (e.checkpoint || i === ends.length - 1)));
    logs[index].events.push(e);
    for (let i = index + 1; i < ends.length && ends[i - 1] < e.until; i++) {
      if (ends[i] > ends[i - 1]) logs[i].ongoing.push(e);
    }
  }
  return logs;
}

// Events arrive newest first. Suppress an earlier suggestion once the
// runner has acted, including while a drink is still being absorbed.
export function recentAlerts(entries) {
  const resolved = new Set();
  const alerts = [];
  for (const item of entries) {
    const key = {
      boire: "water",
      deshydratation: "water",
      manger: "food",
      "reserves-basses": "food",
      "sans-plan": "food",
      geste: "gear",
      gel: "gear",
      "sol-gele": "gear",
      froid: "layer",
      couche: "layer",
    }[item.key];
    if (!key || resolved.has(key)) continue;
    resolved.add(key);
    if (!["boire", "manger", "geste", "couche"].includes(item.key)) alerts.push(item);
  }
  return alerts;
}

// Only offer an inventory shortcut while the condition still applies.
export function soloShortcut(item, state, slots) {
  if (!state?.free || state.paused || state.finished || state.time - item.at > 120) return;
  let key;
  if (item.key === "deshydratation" && state.deficit >= state.hydrationLimit) key = "water";
  if (["reserves-basses", "sans-plan"].includes(item.key) && state.digesting === 0) key = "food";
  if (["gel", "sol-gele"].includes(item.key) && !slots.crampons?.worn) key = "crampons";
  if (item.key === "froid" && state.comfort === "froid") {
    const layer = state.quick?.layers?.find((l) => !l.worn);
    if (layer) key = "layer-" + layer.index;
  }
  if (key && slots[key]?.enabled) return { key, label: slots[key].label };
}

const symbols = {
  log: "M5 3h14v18H5z M3 7h4 M3 12h4 M3 17h4 M10 8h5 M10 12h5 M10 16h3",
  race: "M5 21V4q4-3 8 0t7 0v10q-3 3-7 0t-8 0",
  rivals: "M3 8h17l-4-4 M21 16H4l4 4",
  personal: "M2 12h5l3-9 4 18 3-9h5",
  weather: "M6 15a5 5 0 0 1 0-10 7 7 0 0 1 13 3 4 4 0 0 1 0 7H6 M8 18l-1 3 M13 18l-1 3 M18 18l-1 3",
  warning: "M12 3 1 21h22z M12 9v5 M12 17v.5",
  decision: "M9 5a4 4 0 1 1 6 5q-3 1-3 5 M12 19v1",
  expand: "M4 10V4h6 M14 4h6v6 M4 14v6h6 M14 20h6v-6",
  collapse: "M10 4v6H4 M14 4v6h6 M4 14h6v6 M20 14h-6v6",
  minimize: "M5 12h14",
  plus: "M5 12h14 M12 5v14",
};
function icon(key) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[key] ?? symbols.warning}"/></svg>`;
}

export function shownEntries(entries, mode, filter) {
  if (mode === "full") return filter === "all" ? entries : entries.filter((e) => e.tags.includes(filter));
  const pinned = entries.find((e) => e.pending) ?? entries.find((e) => e.tone === "critical" && !e.read);
  if (mode === "mini") {
    const last = pinned ?? entries[0];
    return last ? [last] : [];
  }
  return pinned ? [pinned, ...entries.filter((e) => e !== pinned).slice(0, 3)] : entries.slice(0, 4);
}

export function entryMarkup(entry, action, full) {
  const { at, m, text, tone, detail } = entry;
  const symbol = tone === "personal" && entry.tags.includes("rivals") ? "rivals" : tone;
  const type = { warning: "Attention", critical: "Alerte", decision: "Décision" }[tone];
  const info = [full && Number.isFinite(m) && distance(m), detail].filter(Boolean).join(" · ");
  return `<li data-tone="${tone}">
    <span class="jr-symbol">${icon(symbol)}</span>
    <div><time>${stamp(at)}</time>${type ? `<strong>${type}</strong>` : ""}
    <span class="jr-text">${escape(text)}</span>
    ${info ? `<span class="jr-detail">${escape(info)}</span>` : ""}
    ${action ? `<button type="button" class="jr-action" data-entry="${escape(entry.id)}">${escape(action.label)}</button>` : ""}</div></li>`;
}

// The comparison table exists only for complete, matching sector lists.
// Render the full journal entries lazily, as a long run can contain hundreds.
export function mountSectorJournals(root, entries, action) {
  const rows = [...root.querySelectorAll(".plan-sectors tr[data-passage-s]")];
  if (!rows.length) return;
  const logs = sectorJournals(rows.map(row => Number(row.dataset.passageS)), entries);
  if (!logs.some(log => log.events.length)) return;

  rows.forEach((row, i) => {
    const { events, ongoing } = logs[i];
    const line = document.createElement("tr");
    line.className = "sector-log";
    const cell = line.insertCell();
    cell.colSpan = 4;
    row.after(line);
    if (ongoing.length) {
      const note = document.createElement("small");
      note.textContent = ongoing.map(e => e.episodeLabel + " depuis " + stamp(e.at)).join(" · ");
      cell.append(note);
    }
    if (!events.length) {
      if (!ongoing.length) cell.textContent = "Aucun événement enregistré";
      return;
    }
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const count = events.length + (events.length === 1 ? " événement" : " événements");
    summary.textContent = "Journal · " + count;
    const highlight = events.find(e => e.episodeLabel) ?? events.find(isAlert) ??
      events.find(e => e.tags.includes("decisions"));
    if (highlight) summary.textContent += " · " + highlight.text;
    summary.setAttribute("aria-label", row.cells[0].textContent + " · " + summary.textContent);
    details.append(summary);
    cell.append(details);
    details.addEventListener("toggle", () => {
      if (!details.open || details.querySelector(".jr")) return;
      const log = document.createElement("div");
      log.className = "jr";
      log.dataset.size = "full";
      log.innerHTML = `<ol tabindex="0" aria-label="Journal du secteur ${i + 1}">${events
        .map(e => entryMarkup(e, action, true)).join("")}</ol>`;
      if (action) log.addEventListener("click", event => {
        const button = event.target.closest("button[data-entry]");
        if (!button) return;
        const entry = events.find(e => e.id === button.dataset.entry);
        if (entry) action.activate(entry);
      });
      details.append(log);
    });
  });
  const note = document.createElement("small");
  note.textContent = "Les événements du secteur ne suffisent pas à expliquer l’écart de temps.";
  rows[0].closest(".plan-sectors").append(note);
}

// One instance per race, rebuilt from the authoritative history. No timers,
// saved private data or duplicate notifications on reconnect.
export function mountJournal(host, { categories, actionFor, activate, initial = "compact" }) {
  let mode = initial,
    category = "all",
    entries = [],
    lastHTML;
  const read = new Set();
  host.classList.add("jr");
  host.setAttribute("aria-label", "Journal de course");
  host.innerHTML = `<div class="jr-head">
    <button type="button" class="jr-title">${icon("log")}Journal <span class="jr-count"></span></button>
    <button type="button" data-size="mini"></button><button type="button" data-size="full"></button>
    </div>
    <div class="jr-tabs" role="group" aria-label="Filtrer le journal">
      ${["all", ...categories].map((k) => `<button type="button" data-category="${k}">${filters[k]}</button>`).join("")}
    </div>
    <ol aria-label="Événements récents" tabindex="0"></ol>
    <span class="jr-announce" role="status"></span>`;
  const q = (s) => host.querySelector(s);
  const list = q("ol");
  function resize(next) {
    mode = next;
    host.dataset.size = mode;
    const full = mode === "full",
      mini = mode === "mini";
    q(".jr-tabs").hidden = !full;
    q(".jr-title").setAttribute("aria-expanded", String(full));
    for (const [k, glyph, hint] of [
      ["mini", mini ? "plus" : "minimize", mini ? "Afficher les derniers événements" : "Réduire le journal"],
      [
        "full",
        full ? "collapse" : "expand",
        full ? "Revenir aux derniers événements" : "Ouvrir tout le journal",
      ],
    ]) {
      const button = q("[data-size=" + k + "]");
      button.innerHTML = icon(glyph);
      button.title = hint;
      button.setAttribute("aria-label", hint);
    }
    draw(true);
  }
  function draw(reset = false) {
    const full = mode === "full";
    const visible = shownEntries(entries, mode, category);
    for (const b of q(".jr-tabs").children)
      if (b.ariaPressed !== String(b.dataset.category === category))
        b.ariaPressed = String(b.dataset.category === category);
    const total = full && category !== "all" ? visible.length + "/" + entries.length : String(entries.length);
    if (q(".jr-count").textContent !== total) q(".jr-count").textContent = total;
    const html =
      visible
        .map((e) => entryMarkup(e, mode === "mini" && !e.pending ? null : actionFor?.(e, full), full))
        .join("") || '<li class="jr-empty">Aucun événement pour le moment.</li>';
    if (html !== lastHTML) {
      const focused = list.contains(document.activeElement) && document.activeElement.dataset.entry;
      const offset = list.scrollTop,
        before = list.scrollHeight;
      list.innerHTML = html;
      lastHTML = html;
      if (focused)
        (Array.from(list.querySelectorAll("button")).find((b) => b.dataset.entry === focused) || list).focus({
          preventScroll: true,
        });
      if (offset > 0 && full) list.scrollTop = offset + list.scrollHeight - before;
    }
    if (reset) list.scrollTop = 0;
  }
  host.addEventListener("click", (event) => {
    const b = event.target.closest("button");
    if (!b) return;
    if (b.dataset.entry) {
      const e = entries.find((item) => item.id === b.dataset.entry);
      const action = e && actionFor?.(e, mode === "full");
      if (action) activate(e, action);
    } else if (b.dataset.category) {
      category = b.dataset.category;
      draw(true);
    } else {
      const next = b.dataset.size || "full";
      if (mode === "full")
        for (const e of shownEntries(entries, mode, category)) {
          if (e.tone === "critical") {
            read.add(e.id);
            e.read = true;
          }
        }
      resize(mode === next ? "compact" : next);
    }
  });
  host.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && mode === "full") {
      event.preventDefault();
      event.stopPropagation();
      resize("compact");
      q(".jr-title").focus();
    }
  });
  resize(initial);
  return {
    update(next) {
      const previous = entries[0];
      entries = next.map((e) => (read.has(e.id) ? { ...e, read: true } : e));
      if (previous && entries[0] && previous.id !== entries[0].id)
        q(".jr-announce").textContent = entries[0].text;
      draw();
    },
    refresh: draw,
    reset() {
      entries = [];
      category = "all";
      read.clear();
      q(".jr-announce").textContent = "";
      resize(initial);
    },
    resize,
  };
}

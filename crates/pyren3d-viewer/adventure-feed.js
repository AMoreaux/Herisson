import { tipText, zoneImpact } from "./adventure-guide.js";
import { drop, drops, num, questArt } from "./adventure-ui.js";

const kinds = {
  milestone: ["Palier", "M5 22V3h14l-3 5 3 5H5"],
  context: ["Sur le parcours", "M12 3 2 21h20ZM12 10v4m0 3v1"],
  weather: ["Météo", "M6 16a4 4 0 0 1 0-8 6 6 0 0 1 12 1 3.5 3.5 0 1 1 0 7ZM8 19l-1 3m6-3-1 3m6-3-1 3"],
  meeting: ["Rencontre", "M2 20v-1a6 6 0 0 1 12 0v1M8 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM16 4a3 3 0 0 1 0 6m1 3q5 1 5 7"],
  place: ["Lieu découvert", "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"],
  visit: ["Étape", "M5 22V3h14l-3 5 3 5H5"],
  animal: ["Faune", "M4 17q8-14 16 0c2 8-5 3-8 3s-10 5-8-3ZM4 8v2M9 4v2M15 4v2M20 8v2"],
  unlock: ["Débloqué", "M6 10V7a6 6 0 0 1 12 0M4 10h16v11H4zM12 14v3"],
  rank: ["Rang acquis", "M3 19 10 5l4 8 2-4 5 10H3Z"],
  skill: ["Rang actif", "M4 17l8-8 8 8M4 10l8-8 8 8"],
  descent: ["Sommet atteint", "M2 19 9 6l4 7 3-5 6 11ZM5 13h8"],
  homecoming: ["Retour autonome", "M2 11 12 3l10 8M5 9v12h14V9M10 21v-7h4v7"],
  badge: ["Succès", "M6 3h12v5a6 6 0 0 1-12 0ZM6 5H2q0 7 6 7m10-7h4q0 7-6 7M12 14v6m-4 1h8"],
  party: ["Cordée", "M2 19 9 6l4 7 3-5 6 11ZM5 13h8"],
  goal: ["Défi", "M5 22V3h14l-3 5 3 5H5"],
  view: ["Panorama", "M2 19 9 6l4 7 3-5 6 11Z"],
  effort: ["Effort", "M2 12h5l4-9 3 18 3-9h5"],
};

// These intermediate markers are derived from lifetime totals. Only the
// engine's permanent badges count toward titles and unlock equipment.
const markers = [[15000, 20000, 25000, 30000, 42195, 75000], [1500, 2000, 2500, 3000, 4000, 7500]];
function markerLabel(value, axis) {
  return axis ? num(value) + " m D+" : value === 42195 ? "Marathon · 42,195 km" : num(value / 1000) + " km";
}

export function nextGoals(j) {
  return [j?.distanceM, j?.ascentM].flatMap((value, axis) => {
    const badge = j?.nextBadges?.[axis ? "ascent" : "distance"];
    if (!badge || !Number.isFinite(value)) return [];
    const marker = markers[axis].find(m => m > value && m < badge.limit);
    const limit = marker ?? badge.limit;
    return [{ axis, value, limit, title: marker ? markerLabel(marker, axis) : badge.title,
      badge: marker ? badge.title : null, remaining: Math.max(0, Math.ceil(limit - value)) }];
  });
}

function weatherShift(before, weather) {
  if (!before?.label || !weather?.label) return null;
  if (before.precipMmH > 0 && weather.precipMmH > 0 && before.snowing !== weather.snowing)
    return weather.snowing ? "La pluie se change en neige · Vérifie ton adhérence."
      : "La neige fait place à la pluie · Vérifie ton imperméable.";
  if (before.precipMmH > 0 && weather.precipMmH === 0)
    return "Les précipitations cessent · Vérifie si tes vêtements sont encore mouillés.";
  if (before.label !== weather.label)
    return before.label + " → " + weather.label + " · Adapte tes couches à la température.";
  return null;
}

export function trailEvents(announce, progress, context = () => ({})) {
  let previous, start, elapsed = 0, lastCue = -Infinity, met = false;
  const reset = totals => {
    start = totals;
    elapsed = 0;
    lastCue = -Infinity;
  };
  const seen = new Set();
  return (s, now = performance.now()) => {
    const j = s?.journal;
    const totals = j?.lifetime;
    if (!totals || !s.adventure) {
      previous = null;
      seen.clear();
      reset(null);
      return;
    }
    const before = previous;
    previous = { totals, now, trip: s.walkName, outing: j.trip, weather: s.weather,
      z2S: j.z2S, z2TargetS: j.z2TargetS, z2DistanceM: j.z2DistanceM };
    if (!before || j.trip !== before.outing || totals[0] < before.totals[0]) met = false;
    if (!before || totals[0] < before.totals[0]) {
      seen.clear();
      reset(totals);
      return;
    }
    // Count whole simulated metres as the counters cross them. Rounding
    // individual steps loses slow climbs. A restored save is only a baseline.
    if (progress && j.trip && j.trip === before.outing && totals[1] >= before.totals[1]) {
      const distance_m = Math.floor(totals[0]) - Math.floor(before.totals[0]);
      const ascent_m = Math.floor(totals[1]) - Math.floor(before.totals[1]);
      if (distance_m || ascent_m) progress({ distance_m, ascent_m });
    }
    for (const [axis, steps] of markers.entries()) {
      for (const m of steps) {
        if (before.totals[axis] < m && totals[axis] >= m)
          announce({ kind: "milestone", name: markerLabel(m, axis) });
      }
    }
    if (j.z2S < before.z2S || j.z2TargetS !== before.z2TargetS) seen.delete("streak");
    if (j.z2DistanceM !== before.z2DistanceM) seen.delete("distance");
    if (s.paused || s.idlePaused) return;
    if (j.room || j.rest || j.camp || j.distress || j.incident) {
      reset(totals);
      seen.clear();
      return;
    }
    if (s.walkName !== before.trip) seen.delete("dark");
    // Lifetime counters update at committed simulation ticks, not every HUD frame.
    if (totals[0] === before.totals[0]) {
      previous.now = before.now;
      previous.weather = before.weather;
      return;
    }
    elapsed += Math.min(2000, Math.max(0, now - before.now));
    // A warning delayed by the general cooldown could arrive after the loss.
    const risk = zoneImpact(s, seen);
    if (risk) {
      if (risk.distance) seen.add("distance");
      if (risk.streak) seen.add("streak");
      lastCue = elapsed;
      announce({ kind: "context", name: risk.name });
    }
    const eta = s.adventureEtaS, day = s.daylightS;
    const late = !s.walkPaused && s.walkRemaining > 0 && Number.isFinite(eta) &&
      Number.isFinite(day) && day > 0 && eta > day;
    const cues = [
      ["dark", late, () => "Arrivée après le coucher du soleil · " + tipText("night", s)],
      ["spring", s.quick?.fill?.allowed && !j.guarded, () => "Point d’eau · " + tipText("spring", s)],
      ["wind", s.weather?.wind >= 50, () => "Vent fort · Cherche un passage abrité pour garder ton équilibre."],
      ["light", day > 0 && day <= 300 && !late, () => "Le jour baisse · " + tipText("night", s)],
    ];
    for (const [key, active, label] of cues) {
      if (!active) seen.delete(key);
      else if (!seen.has(key) && elapsed - lastCue >= 90000) {
        seen.add(key);
        lastCue = elapsed;
        announce({ kind: "context", name: label() });
      }
    }
    if (elapsed - lastCue >= 90000 && !j.rock && !j.sacs?.active && !j.sight && !j.busy && !j.waiting) {
      const trail = context();
      const shift = weatherShift(before.weather, s.weather);
      if (trail && shift) {
        lastCue = elapsed;
        announce({ kind: "weather", name: shift });
      } else if (!met && (j.size ?? 1) === 1 && trail?.nearby) {
        met = true;
        lastCue = elapsed;
        announce({ kind: "meeting", name: "Un autre joueur est proche · Ouvre Rencontres pour le saluer." });
      }
    }
    if (elapsed - Math.max(0, lastCue) >= 240000) {
      lastCue = elapsed;
      const walked = num(totals[0] - start[0]) + " m · D+ " + num(totals[1] - start[1]) + " m";
      const ahead = s.walkRemaining > 0 && !s.walkPaused ? " · encore " + num(s.walkRemaining) + " m" : "";
      announce({ kind: "context", name: "Depuis la dernière étape · " + walked + ahead });
    }
  };
}

const visible = 3;
const lifetime = 5500;

// Each visible entry gets its own reading time, even on a group arrival.
export function advanceFeed(rows, now, event) {
  for (let i = rows.length - 1; i >= 0; i--)
    if (rows[i].until <= now) rows.splice(i, 1);
  if (event) {
    const active = event.kind === "effort" && rows.find(row => row.kind === "effort");
    if (active) {
      active.amount += event.amount;
      if (active.until !== Infinity) active.until = now + lifetime;
    } else {
      if (rows.length === 9) rows.splice(visible, 1);
      rows.push({ ...event, until: Infinity });
    }
  }
  for (const row of rows.slice(0, visible))
    if (row.until === Infinity) row.until = now + lifetime;
}

export function feedLabel({ name, amount, kind }) {
  const title = kinds[kind][0];
  return (name === title ? title : title + " · " + name) + (amount ? " · +" + drops(amount) : "");
}

function line(row) {
  const el = document.createElement("div");
  const [title, path] = kinds[row.kind];
  el.dataset.kind = row.kind;
  el.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + path +
    '"/></svg><span></span><strong>' + drop + '<span></span></strong>';
  el.querySelector("span").textContent = ["unlock", "badge", "party", "place", "skill"].includes(row.kind) ? title + " · " + row.name : row.name;
  el.querySelector("strong").hidden = !row.amount;
  return el;
}

const discoveries = { sommet: "Première ascension", lac: "Lac découvert", refuge: "Premier passage au refuge", col: "Col franchi" };
const altitudeLabel = (alt, estimated) => (estimated ? "≈ " : "") + num(alt) + " m";

export function journalMoment(event, at) {
  const { kind, family, alt, estimated } = event;
  let title = kinds[kind][0];
  let name = event.name.replace(/^Défi · /, "");
  if (kind === "place") {
    if (!family) title = "Étape";
    else if (Object.hasOwn(discoveries, family)) title = discoveries[family];
    if (alt > 0) name += " · " + altitudeLabel(alt, estimated);
  }
  if (kind === "meeting") name = "Un autre joueur croisé sur le chemin";
  if (kind === "weather") name = name.split(" · ")[0];
  return { ...event, at, title, name };
}

const firstKm = (kind, name) => kind === "badge" && name === "1 km";

export function highlight({ kind, name, count, target, promotion, amount, family, alt, estimated, returnBonus }) {
  if (kind === "place" && Object.hasOwn(discoveries, family)) {
    const altitude = alt > 0 ? altitudeLabel(alt, estimated) + " · " : "";
    const bonus = returnBonus ? " · +" + drops(returnBonus) + " si retour sans secours" : "";
    return [discoveries[family], name, altitude + "+" + drops(amount) + bonus];
  }
  if (kind === "descent") return ["Sommet atteint", name, "+" + drops(amount) + " en rentrant au refuge sans secours"];
  if (kind === "homecoming") return ["Expédition accomplie", name, "+" + drops(amount) + " de prime de retour"];
  if (kind === "milestone") return ["Palier franchi", name, "Total cumulé · Voir les prochains exploits dans le carnet"];
  if (kind === "rank") return ["Rang acquis", name, "Actif après un sommeil complet"];
  if (kind === "skill") return ["Nouveau rang actif", name, "Tes aptitudes ont progressé"];
  if (kind !== "badge") return null;
  if (target && count === target)
    return ["Niveau Légende atteint · " + name, "Sponsorisé par le Hérisson", "∞ Gouttes illimitées"];
  if (firstKm(kind, name)) return [promotion ? "Nouveau statut · " + promotion : "Succès débloqué", "1 km cumulé", "Voir le sac de 5 L ›"];
  if (name === "Premier sommet") return [promotion ? "Nouveau statut · " + promotion : "Succès débloqué", name, "Sac de 20 L et voile disponibles au coffre"];
  if (promotion) return ["Nouveau statut · " + count + " succès", promotion, name];
  const progress = count < target ? count + " / " + target + " succès vers le niveau Légende" : "";
  return ["Succès débloqué", name, progress];
}

function celebrations(controls) {
  const box = document.createElement("div");
  box.id = "av-celebration";
  box.setAttribute("role", "status");
  box.setAttribute("aria-atomic", "true");
  controls.append(box);
  const queue = [];
  let timer;
  function next() {
    timer = null;
    box.replaceChildren();
    if (!queue.length) return;
    const { kind, labels, family, badge } = queue.shift();
    const card = document.createElement("div");
    const icon = badge ? '<svg aria-hidden="true" viewBox="0 0 160 148"><use href="assets/refuge-quests.svg#laureate"/></svg>'
      : family ? questArt(family) : `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${kinds[kind][1]}"/></svg>`;
    card.innerHTML = icon + "<small></small><strong></strong>" + (badge
      ? '<button type="button" data-av="feats"></button>'
      : "<span></span>");
    if (badge) {
      card.className = "av-award";
      const link = card.querySelector("button");
      link.dataset.feat = badge;
      link.setAttribute("aria-label", badge === "1 km" ? "1 km cumulé · Voir le sac de 5 L" : "Voir la médaille · " + badge);
    }
    if (family) {
      card.className = "av-stamp";
      window.dispatchEvent(new Event("adventure-stamp"));
    }
    if (kind === "visit") card.className = "av-welcome";
    labels.forEach((text, index) => card.children[index + 1].textContent = text);
    if (badge && badge !== "1 km") card.lastElementChild.textContent = (labels[2] || "Voir la médaille") + " ›";
    box.append(card);
    timer = setTimeout(next, 4200);
  }
  return {
    box,
    push(kind, labels, family, badge) {
      queue.push({ kind, labels, family, badge });
      if (!timer) next();
    },
    dismissReward() {
      if (!box.querySelector("button")) return;
      clearTimeout(timer);
      next();
    },
    clear() {
      clearTimeout(timer);
      timer = null;
      queue.length = 0;
      box.replaceChildren();
    },
  };
}

export function feedProgress({ kind, id }) {
  if (kind === "badge") return { achievement: true };
  if (kind === "summit") {
    const summit = Number(/^sommet:node\/(\d+)$/.exec(id)?.[1]);
    if (Number.isSafeInteger(summit) && summit > 0) return { summit };
  }
}

export function expeditionSummary({ category, reward, premium = 0, party = 0, pending = 0 }) {
  const title = category === "animal" ? "Observation" : category === "ascent" ? "Défi de dénivelé" : "Lieu atteint";
  const rows = [[title, reward]];
  if (category === "site") rows.push(["Prime d’expédition", premium]);
  if (party) rows.push(["Prime de cordée", party]);
  const note = pending ? "Encore " + drops(pending) + " à gagner en rejoignant un refuge sans secours."
    : category === "site" && !reward && !premium ? "Tu as déjà reçu la récompense de ce lieu aujourd’hui. Ton objectif est validé." : "";
  return { rows, total: reward + premium + party, note };
}

function expeditionDialog() {
  const dialog = document.createElement("dialog");
  dialog.id = "av-expedition-result";
  dialog.setAttribute("aria-labelledby", "av-result-title av-result-name");
  dialog.innerHTML = `
    <svg aria-hidden="true" viewBox="0 0 96 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round">
      <path d="M3 44 26 19l10 11M22 44l29-32 28 32M68 31l9-10 16 23M41 23l8 3 6-5 7 4M51 13V2h17l-5 4 5 4H51"/>
    </svg>
    <h2 id="av-result-title">Expédition réussie</h2>
    <h3 id="av-result-name"></h3>
    <dl></dl>
    <p></p>
    <form method="dialog"><button autofocus>Continuer l’aventure</button></form>`;
  document.body.append(dialog);
  const queue = [];
  function showNext() {
    if (dialog.open || !queue.length) return;
    const event = queue.shift();
    const { rows, total, note } = expeditionSummary(event);
    dialog.querySelector("h3").textContent = event.name;
    const list = dialog.querySelector("dl");
    list.replaceChildren();
    for (const [label, value] of [...rows, ["Total reçu", total]]) {
      const term = document.createElement("dt");
      const amount = document.createElement("dd");
      term.textContent = label;
      amount.textContent = (value ? "+" : "") + drops(value);
      list.append(term, amount);
    }
    const explanation = dialog.querySelector("p");
    explanation.hidden = !note;
    explanation.textContent = note;
    dialog.showModal();
  }
  dialog.addEventListener("close", showNext);
  dialog.addEventListener("keydown", event => {
    if (!dialog.open) return;
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      dialog.close();
    }
  });
  return {
    push(event) {
      queue.push(event);
      showNext();
    },
    clear() {
      queue.length = 0;
      dialog.close();
    },
  };
}

export function mountFeed(controls, progress) {
  const box = document.createElement("div");
  box.id = "av-feed";
  box.setAttribute("role", "log");
  box.setAttribute("aria-label", "Événements de l’aventure");
  controls.append(box);
  const awards = celebrations(controls);
  const results = expeditionDialog();
  const rows = [];
  let timer;
  const moments = [];
  let trip, scene;
  function paint(event) {
    if (event && ["unlock", "badge", "goal", "rank", "skill", "homecoming", "party", "milestone", "animal", "place", "visit", "weather", "meeting"].includes(event.kind)) {
      moments.unshift(journalMoment(event, scene));
      if (moments.length > 12) moments.pop();
    }
    const labels = event && highlight(event);
    if (labels) return awards.push(event.kind, labels, event.family, event.kind === "badge" && event.name);
    clearTimeout(timer);
    const now = performance.now();
    advanceFeed(rows, now, event);
    for (const el of [...box.children])
      if (!rows.some(row => row.el === el)) el.remove();
    for (const row of rows.slice(0, visible)) {
      const el = (row.el ??= line(row));
      const label = feedLabel(row);
      if (el.getAttribute("aria-label") !== label) {
        el.setAttribute("aria-label", label);
        if (row.amount) el.querySelector("strong span").textContent = "+" + num(row.amount);
      }
      if (!el.parentNode) box.append(el);
    }
    if (rows.length) timer = setTimeout(paint, Math.min(...rows.map(r => r.until)) - now + 1);
  }
  window.addEventListener("adventure-feed", e => {
    const data = JSON.parse(e.detail);
    if (data.kind === "expedition") return results.push(data);
    const milestone = progress && feedProgress(data);
    if (milestone) progress(milestone);
    if (Object.hasOwn(kinds, data.kind)) paint(data);
  });
  return {
    announce: paint,
    dismissReward: awards.dismissReward,
    welcome: labels => awards.push("visit", labels),
    moments,
    update(s) {
      if (s.journal.trip !== trip) moments.length = 0;
      trip = s.journal.trip;
      scene = s.scene;
    },
    move(host, overlay) {
      const front = overlay || host || controls;
      if (awards.box.parentNode !== front) front.append(awards.box);
      if (awards.box.firstChild) {
        const guide = document.getElementById("av-tutorial");
        const top = guide ? guide.getBoundingClientRect().bottom + 14 + "px" : "";
        if (awards.box.style.top !== top) awards.box.style.top = top;
      }
      const parent = host || controls;
      if (box.parentNode !== parent) parent.append(box);
    },
    clear() {
      clearTimeout(timer);
      results.clear();
      awards.clear();
      moments.length = 0;
      rows.length = 0;
      box.replaceChildren();
    },
  };
}

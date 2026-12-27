import { esc, icon } from "./course-ui.js";
import { num } from "./adventure-ui.js";
import { disciplineIcon } from "./adventure-icons.js";

// A bookmark in this browser. Never touch the expedition, XP or verified replay.
const sessionPins = new Map();
const keyFor = id => "pyrenees3d.aventure.technique." + id;

function savePin(id, pin) {
  try {
    if (pin) localStorage.setItem(keyFor(id), JSON.stringify(pin));
    else localStorage.removeItem(keyFor(id));
    sessionPins.delete(id);
  } catch {
    sessionPins.set(id, pin);
  }
}

export function trackedSkill(s) {
  const id = s.avatar?.id;
  if (!id) return null;
  let pin = sessionPins.get(id);
  if (pin === undefined) {
    try { pin = JSON.parse(localStorage.getItem(keyFor(id))); }
    catch { return null; }
  }
  if (!pin) return null;
  const d = s.journey.disciplines?.find(d => d.name === pin.discipline);
  const t = d?.techniques?.find(t => t.level === pin.level);
  if (!t) return null;
  return { discipline: d.name, level: t.level, name: t.name,
    remaining: Math.max(0, t.xp - d.xp), achieved: d.level >= t.level };
}

function selection(s, gear, pin) {
  const rows = s.journey.disciplines;
  const d = rows.find(row => row.name === (gear.discipline || pin?.discipline)) ||
    rows.find(row => row.name === "Trek") || rows[0];
  const level = gear.skillLevel ?? (pin?.discipline === d.name ? pin.level : null);
  const techniques = d.techniques || [];
  const t = techniques.find(t => t.level === level) ||
    techniques.find(t => t.level > d.level) || techniques.at(-1);
  return { d, t };
}

export function skillAction(el, s, gear) {
  const { av, id } = el.dataset;
  if (av === "skill-discipline") {
    if (!s.journey.disciplines.some(d => d.name === id)) return false;
    gear.discipline = id;
    delete gear.skillLevel;
    return true;
  }
  if (av !== "skill-node" && av !== "skill-pin") return false;
  const pin = trackedSkill(s);
  const { d, t } = selection(s, gear, pin);
  const level = Number(id);
  if (!d.techniques?.some(node => node.level === level)) return false;
  if (av === "skill-pin") {
    const pinned = pin?.discipline === d.name && pin.level === level;
    if (!s.avatar?.id || t.level !== level || (!pinned && level <= d.level)) return false;
    savePin(s.avatar.id, pinned ? null : { discipline: d.name, level });
  }
  gear.discipline = d.name;
  gear.skillLevel = level;
  return true;
}

const training = {
  Trek: "Marche sur les sentiers. Le dénivelé augmente tes gains.",
  Trail: "Cours sur les sentiers. La pente et le terrain technique augmentent tes gains.",
  Escalade: "Grimpe sur le rocher, emprunte une via ferrata ou descends en rappel.",
  Alpinisme: "Progresse sur la neige en haute montagne, sur glacier ou en glace raide.",
};

const practice = {
  climb: "Dénivelé positif",
  descent: "Dénivelé négatif",
  technique: "Distance en terrain technique",
  poles: "Distance avec les bâtons en action",
  digestion: "Glucides assimilés en mouvement",
  heat: "Temps en mouvement avec la jauge sur Chaud",
  altitude: "Temps en mouvement au-dessus de 2 000 m",
  endurance: "Temps actif au-delà des 15 premières minutes de chaque étape",
  recovery: "Souffle sous 50 % puis au-dessus de 90 %",
  rock: "Distance en voie équipée ou via ferrata",
  rope: "Distance en voie équipée ou en rappel",
  exposure: "Distance en paroi",
  ice: "Distance en glace raide ou sur glacier, pondérée selon le matériel requis",
};

function xpBar(d) {
  const capped = d.next == null;
  const max = capped ? 1 : d.next - d.start;
  const value = capped ? 1 : d.xp - d.start;
  const hint = capped ? "Niveau maximum" : "Encore " + num(d.next - d.xp) + " XP";
  return `<progress aria-label="${esc(d.name)} · ${hint}" max="${max}" value="${value}"></progress>
    <span>${capped ? hint : num(value) + " / " + num(max) + " XP"}</span>`;
}

function disciplines(s, selected, pin) {
  return `<nav class="atlas-disciplines" aria-label="Disciplines">
    <div class="atlas-identity"><b>${esc(s.avatar?.name)}</b><span>${esc(s.journey.level?.title)}</span></div>
    ${s.journey.disciplines.map(d => `<button type="button" data-av="skill-discipline" data-id="${esc(d.name)}"
      aria-pressed="${d === selected}" title="${esc(d.name)} · ${esc(d.grade)} · Niv. ${d.level}"
      aria-label="${esc(d.name)} · Niveau ${d.level} · ${d.next == null ? "Niveau maximum" : "Encore " + num(d.next - d.xp) + " XP"}">
      ${disciplineIcon(d.name)}
      <span><b>${esc(d.name)}</b><span>Niv. ${d.level}${pin?.discipline === d.name ? icon("pin") : ""}</span>
      ${xpBar(d)}</span>
    </button>`).join("")}</nav>`;
}

// Small medal glyph and row-major cell in the four-column illustrated sheet.
const emblems = {
  Trail: { 2: ["run", 0], 5: ["barre", 1] },
  Trek: { 2: ["chaussures", 2], 5: ["compass", 3] },
  Escalade: { 2: ["gloves", 4], 5: ["mountain", 5], 10: ["route", 6], 20: ["focus-2", 7] },
  Alpinisme: { 2: ["crampons", 8], 5: ["mountain", 9], 10: ["piolet", 10], 20: ["map", 11] },
};

function emblem(d, t, illustrated = false) {
  const [id, cell] = emblems[d.name]?.[t.level] || ["mountain"];
  const item = ["barre", "chaussures", "gloves", "crampons", "piolet"].includes(id);
  const src = item ? "race-pack" : "navigation";
  const svg = `<svg aria-hidden="true" class="atlas-emblem ${item ? "atlas-item" : "atlas-sign"}">
    <use href="assets/${src}.svg#${id}"/></svg>`;
  if (!illustrated || cell == null) return svg;
  const position = (cell % 4) * 100 / 3 + "% " + Math.floor(cell / 4) * 50 + "%";
  return svg + `<span aria-hidden="true" style="background-position:${position}"></span>`;
}

const lock = '<svg aria-hidden="true" class="atlas-lock" viewBox="0 0 24 24"><path d="M6 10V7a6 6 0 0 1 12 0v3M4 10h16v11H4zM12 14v3"/></svg>';

// Positions and curves use the same normalized map coordinates at every size.
const shortRoute = [
  [41, 52, "M14 88 C34 81 18 71 30 68 S41 63 41 52"],
  [64, 25, "M41 52 C72 46 42 36 58 34 Q66 33 64 25"],
];
const longRoute = [
  [27, 74, "M14 88 Q10 83 21 81 T27 74"],
  [56, 58, "M27 74 C22 60 59 72 56 58"],
  [27, 42, "M56 58 C54 47 28 57 27 42"],
  [64, 26, "M27 42 C31 31 63 43 64 26"],
];

function skillPath(d, selected, pin) {
  const nodes = d.techniques || [];
  const route = nodes.length > 2 ? longRoute : shortRoute;
  const count = nodes.filter(t => t.level <= d.level).length;
  return `<section class="atlas-map" aria-label="Techniques · ${count} / ${nodes.length}">
    <div class="atlas-level"><h3>${esc(d.name)}</h3><span>${esc(d.grade)} · Niveau ${d.level}</span>
      <div>${xpBar(d)}</div></div>
    <svg class="atlas-trail" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
      ${nodes.map((_, i) => `<path class="${i <= count ? "atlas-lit" : "atlas-dots"}" d="${route[i][2]}"/>`).join("")}
    </svg>
    <span class="atlas-medal atlas-start" aria-hidden="true">${disciplineIcon(d.name)}</span>
    ${nodes.map((t, i) => {
      const [x, y] = route[i];
      const known = t.level <= d.level;
      const pinned = pin?.discipline === d.name && t.level === pin.level;
      return `<button type="button" class="atlas-node" data-av="skill-node" data-id="${t.level}"
        style="--node-x:${x}%;--node-y:${y}%" aria-pressed="${t === selected}" data-known="${known}">
        <span class="atlas-medal">${emblem(d, t)}</span>
        <span class="atlas-label"><b>${esc(t.name)}</b>
          <span>${known ? icon("check") + "Acquise" : lock + "Niv. " + t.level}
            ${pinned ? icon("pin") : ""}</span>
          <span class="atlas-sr">${esc(t.incident)} · arrêt de ${num(t.stop)} s${pinned ? " · Objectif suivi" : ""}</span>
        </span></button>`;
    }).join("")}
  </section>`;
}

function technique(s, d, t, pin) {
  if (!t) return "";
  const known = d.level >= t.level;
  const pinned = pin?.discipline === d.name && pin.level === t.level;
  const label = pinned ? "Arrêter le suivi" : pin ? "Changer d’objectif suivi" : "Suivre cet objectif";
  const left = num(t.xp - d.xp);
  return `<section class="atlas-detail" aria-live="polite" aria-atomic="true">
    <div class="atlas-art">${emblem(d, t, true)}</div>
    <div class="atlas-description">
      <span class="atlas-status">${known ? icon("check") + "Acquise" : lock + "Niveau " + t.level}</span>
      <h3>${esc(t.name)}</h3>
    </div>
    <div class="atlas-effect">
      <b>${esc(t.incident)} · Arrêt</b>
      <div>${t.rest ? num(t.rest) + " s → " : ""}<strong>${num(t.stop)} s</strong></div>
    </div>
    <div class="atlas-goal">
      ${known ? "Disponible lors de cet incident" : `Encore <b>${left} XP</b> en ${esc(d.name)}`}
      ${s.avatar?.id && (!known || pinned) ?
        `<button type="button" data-av="skill-pin" data-id="${t.level}" aria-pressed="${pinned}">${icon("pin")}${label}</button>` : ""}
      ${pinned && sessionPins.has(s.avatar.id) ? "<small>Suivi pour cette session uniquement.</small>" : ""}
    </div>
  </section>`;
}

function specializations(j, d) {
  const mountain = j.mountainSkills || [];
  const skills = [...(j.skills || []), ...mountain].filter(a => d.specialties?.includes(a.key));
  const pending = skills.filter(a => a.rank > a.active);
  return `<details class="atlas-skills">
    <summary>Spécialisations · ${skills.length}${pending.length ? " · " + pending.length + " au réveil" : ""}</summary>
    <div>
      <b>${esc(d.name)} · ${num(d.xp)} XP${d.historical ? " · dont " + num(d.historical) + " XP estimés sur tes anciennes sorties" : ""}</b>
      <p>${esc(training[d.name])}</p>
      ${skills.map(a => {
        const activation = mountain.includes(a) ? "Activation immédiate" : "Activation après une nuit complète";
        const status = a.active < a.rank ? "Rang " + a.active + " actif · Rang " + a.rank + " au réveil" : "Rang " + a.rank + " / 5";
        const next = a.next ? num(Math.floor(a.value * 10) / 10, 1) + " / " + num(a.next) + " " + esc(a.unit) : "Rang maximum";
        return `<section><b id="atlas-${esc(a.key)}">${esc(a.name)}</b><strong>${status}</strong>
          <p>${esc(a.detail)}</p>
          ${a.next ? `<small>${esc(practice[a.key])}</small>
            <progress aria-labelledby="atlas-${esc(a.key)}" aria-valuetext="${next}" max="${a.next}" value="${a.value}"></progress>` : ""}
          <small>${next}${a.next || a.active < a.rank ? " · " + activation : ""}</small></section>`;
      }).join("")}
    </div>
  </details>`;
}

export function skillAtlas(s, gear = {}, statsHtml = "") {
  if (!s.journey.disciplines?.length) return statsHtml;
  const pin = trackedSkill(s);
  const { d, t } = selection(s, gear, pin);
  return `<div class="av-atlas">
    <div class="atlas-layout">${disciplines(s, d, pin)}${skillPath(d, t, pin)}${technique(s, d, t, pin)}</div>
    <div class="atlas-more">${specializations(s.journey, d)}
      ${statsHtml ? `<details class="atlas-stats"><summary>Statistiques et condition physique</summary><div>${statsHtml}</div></details>` : ""}
    </div></div>`;
}

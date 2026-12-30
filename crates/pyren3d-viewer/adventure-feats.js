import { esc } from "./course-ui.js";
import { adventureIcon as icon } from "./adventure-icons.js";
import { art } from "./adventure-inventory.js";
import { button, date, metres, num, setText } from "./adventure-ui.js";

// A display preference per character. It never grants a badge or changes a save.
const favorites = new Map();
const keyFor = id => "pyrenees3d.aventure.medaille." + id;

export function favoriteFeat({ avatar, journey }) {
  if (!avatar?.id) return;
  let title = favorites.get(avatar.id);
  if (title === undefined) {
    try { title = localStorage.getItem(keyFor(avatar.id)); } catch { return; }
  }
  if (journey.achievements?.includes(title)) return title;
}

export function toggleFavorite(state, title) {
  const id = state.avatar?.id;
  if (!id || !state.journey.achievements?.includes(title)) return;
  const value = favoriteFeat(state) === title ? "" : title;
  try {
    if (value) localStorage.setItem(keyFor(id), value);
    else localStorage.removeItem(keyFor(id));
    favorites.delete(id);
  } catch {
    favorites.set(id, value);
  }
}

const emblem = (name, box) =>
  `<svg aria-hidden="true" viewBox="${box}"><use href="assets/refuge-quests.svg#${name}"/></svg>`;
const star = `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 2 3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5 1.2-7-5-5 7-1Z"/></svg>`;

// Ribbon and artwork in catalogue order. Names refer to the passport sprite,
// numbers to zero-based cells in the 4 x 3 technique atlas.
const artwork = new Map([
  ["Distance cumulée", ["trail", [0, "col", 2, 3, "trail", 0, 2, 3]]],
  ["Dénivelé cumulé", ["water", [8, "sommet", "icefall", 9, "dplus1500"]]],
  ["Effort en une sortie", ["effort", ["pulse", 4, 1, 0, 8]]],
  ["Aptitudes", ["rope", [9, 0]]],
  ["Sommets", ["summit", ["dplus1500", "icefall", 0, 9, "sommet", "ridge"]]],
  ["Découvertes", ["wild", ["refuge", "renclusa", "lac", "col", "isard", "marmotte", "gypaete"]]],
  ["Cordées", ["rope", ["ridge", 6, "dplus1500"]]],
  ["Exploration", ["water", ["lac", "mirrors", "col", "cairn", 2, "trail", "trio", "crown"]]],
  ["Retours au refuge", ["wild", ["hospice", "venasque"]]],
  ["Défis difficiles", ["summit", ["pulse", 9, "ridge", "dplus1500", "trail", "icefall"]]],
]);

function medal({ group, index }) {
  const [tone, pictures] = artwork.get(group) || ["trail", []];
  const picture = pictures[index] ?? "sommet";
  const scene = typeof picture === "number"
    ? `<span class="av-pin-art" style="background-position:${picture % 4 * 100 / 3}% ${Math.floor(picture / 4) * 50}%"></span>`
    : emblem(picture, "0 0 80 68");
  return `<span class="av-medal" data-tone="${tone}" aria-hidden="true">
    <span>${scene}</span>${emblem("medal", "0 0 100 104")}
  </span>`;
}

function status(j, count, total) {
  const next = j.level?.next;
  const left = next && next[0] - j.guideCount;
  const message = total && count === total ? "Tous les exploits sont accomplis !"
    : left > 0 ? `Encore ${left} exploit${left > 1 ? "s" : ""} pour devenir <strong>${esc(next[1])}</strong>`
    : j.guide ? "Sponsorisé par le Hérisson · Gouttes illimitées" : "";
  return `<div class="av-honours" data-level="${num(j.level?.number)}">
    ${emblem("laureate", "0 0 160 148")}
    <div><h3>${esc(j.level?.title || "Mon palmarès")}${j.level ? `<small>Niveau ${num(j.level.number)}</small>` : ""}</h3>
      <b>${count} / ${total} exploits</b>
      <progress aria-label="Exploits accomplis" max="${total || 1}" value="${count}"></progress>
      ${message ? `<div>${message}</div>` : ""}
    </div>
  </div>`;
}

function remainingLabel(axis, limit, value) {
  const left = Math.ceil(limit - value);
  return "Encore " + (axis === "distance" ? metres(left) : num(left) + " m D+");
}

// The engine supplies the goal and its credited progress, including the cap per kind on a tour.
const units = { lac: "lacs", col: "cols", tour: "tampons", legendary: "sommets légendaires", return: "retours" };

function progress(j, title) {
  const goal = j.passportGoals?.[title];
  if (goal) {
    const [kind, value, target] = goal;
    const unit = target === 1 ? "retour" : units[kind];
    return `<small>${num(value)} / ${num(target)} ${esc(unit)}</small>
      <progress aria-label="${esc(title)}" max="${target}" value="${value}"></progress>`;
  }
  for (const [axis, value] of [["distance", j.distanceM], ["ascent", j.ascentM]]) {
    const goal = j.nextBadges?.[axis];
    if (goal?.title !== title || !Number.isFinite(value) || !(goal.limit > value)) continue;
    return `<small>${remainingLabel(axis, goal.limit, value)}</small>
      <progress data-feat-axis="${axis}" aria-label="${esc(title)}" max="${goal.limit}" value="${value}"></progress>`;
  }
  return "";
}

// Keep focus and the selected piece of equipment while walking.
export function refreshFeats(content, journey) {
  for (const bar of content.querySelectorAll("[data-feat-axis]")) {
    const axis = bar.dataset.featAxis;
    const value = axis === "distance" ? journey.distanceM : journey.ascentM;
    if (value === bar.value || !Number.isFinite(value)) continue;
    bar.value = value;
    setText(bar.previousElementSibling, remainingLabel(axis, bar.max, value));
  }
  const total = content.querySelector("[data-feat-total]");
  if (total) setText(total, cumulative(journey, total.dataset.featTotal));
}

const firstVisits = new Map([
  ["Premier sommet", "sommet"], ["Premier col", "col"], ["Premier lac", "lac"],
  ["Premier refuge", "refuge"], ["Première espèce", "faune"],
]);

function cumulative(j, group) {
  if (group === "Distance cumulée" && j.distanceM) return `Tu as parcouru ${metres(j.distanceM)} depuis ton départ.`;
  if (group === "Dénivelé cumulé" && j.ascentM) return `Tu as gravi ${num(j.ascentM)} m au fil de tes sorties.`;
  return "";
}

function totalDistance(j, group) {
  const text = cumulative(j, group);
  return text && `<span data-feat-total="${esc(group)}">${text}</span>`;
}

function passportProof(j, title, done) {
  const [kind, , target] = j.passportGoals[title];
  const stamps = j.stamps || [];
  if (kind === "tour") {
    const perKind = target / 4;
    const goals = ["lac", "col", "sommet", "refuge"].map(type => {
      const count = stamps.filter(s => s.kind === type).length;
      return `<span>${count >= perKind ? "✓ " : ""}${type}${perKind > 1 ? "s" : ""} ${Math.min(count, perKind)}/${perKind}</span>`;
    });
    return `<div class="av-tour">${goals.join("")}</div>`;
  }
  if (kind === "return") {
    if (!done) return "Après un sommet, entre au refuge sans secours pour encaisser ta prime de retour.";
    return target === 1 ? "Tu as rapporté ta première prime de sommet au refuge."
      : `Tu as encaissé ${target} primes de retour au refuge.`;
  }
  const legendary = kind === "legendary";
  if (!done) {
    if (legendary && target === 15) return "Atteins les 15 sommets emblématiques du massif. Certains exigent une cordée.";
    return legendary ? "Atteins des sommets légendaires différents." : "Chaque lieu compte une fois, même sur plusieurs sorties.";
  }
  const milestone = stamps.filter(s => legendary ? s.kind === "sommet" && s.rarity === "Légendaire" : s.kind === kind)
    .sort((a, b) => a.at - b.at)[target - 1];
  const label = `${target} ${units[kind]} distincts`;
  return Number.isFinite(milestone?.at) ? `${label}<br>${esc(milestone.name)} · ${date(milestone.at)}` : label;
}

function memory(j, { title, group }) {
  const kind = firstVisits.get(title);
  if (kind) {
    const visits = kind === "faune" ? j.animals : j.stamps?.filter(s => s.kind === kind);
    const first = visits?.filter(s => Number.isFinite(s.at)).sort((a, b) => a.at - b.at)[0];
    if (first) return `${esc(first.name)} · ${date(first.at)}`;
  }
  if (group === "Sommets") {
    const peaks = j.stamps?.filter(s => s.kind === "sommet").length;
    if (peaks > 1) return `${peaks} sommets différents dans ton passeport.`;
  }
  return totalDistance(j, group);
}

function challenge(j, { title, group }) {
  const bar = progress(j, title);
  if (bar) return bar;
  if (title.endsWith("sans dépasser Z2")) return "Reste en Z1 ou Z2 dès le départ de la sortie.";
  if (title.includes("en Z2")) return "Reste en Z2 sans interruption pendant la même sortie.";
  if (title.endsWith("sommets") || title === "3 refuges") {
    const peaks = title.endsWith("sommets");
    const count = j.stamps?.filter(s => s.kind === (peaks ? "sommet" : "refuge")).length;
    return peaks ? `Sommets distincts visités · ${num(count)}` : `Refuges distincts visités · ${num(count)}`;
  }
  if (title.endsWith("espèces")) return `Espèces déjà observées · ${num(j.animals?.length)}`;
  if (title === "Premier 3 000") return "Atteins un sommet à 3 000 m d’altitude ou plus.";
  if (group === "Aptitudes") {
    const key = title === "Rang 5 en montée" ? "climb" : "endurance";
    const skill = j.skills?.find(s => s.key === key);
    if (skill) return `Rang acquis · ${num(skill.rank)} / 5`;
  }
  return totalDistance(j, group);
}

function rewardsByTitle(pack) {
  const rewards = new Map();
  for (const item of pack?.shop || []) {
    if (!item.requirement || item.consumable) continue;
    for (const title of item.requirement.split(" ou ")) {
      if (!rewards.has(title)) rewards.set(title, []);
      rewards.get(title).push(item);
    }
  }
  return rewards;
}

function equipment(items, bag, done, here) {
  if (!items.length) return "";
  const withdraw = bag && done && here?.guarded && bag.available && bag.unlocked && !bag.owned && !bag.seller && !bag.price && !bag.sponsored;
  const loot = (bag ? [bag, ...items.filter(item => item !== bag)] : items).map(item => {
    const status = item.owned ? "Obtenu" : item.unlocked ? item.seller || "À retirer au refuge"
      : item.verified && done ? "À valider en suivi vérifié" : "Verrouillé";
    return { item, label: esc((item === bag ? "Sac de 5 L · " : "") + item.name + " · " + status) };
  });
  const arrow = (direction, label) => items.length > 4 ? `<button data-av="loot-step" data-id="${direction}"
    aria-label="${label}">${icon("chevron-" + direction)}</button>` : "";
  return `<div class="av-loot">
    ${arrow("left", "Objet précédent")}
    <div class="av-prizes">${loot.map(({ item, label }, index) => `<button data-av="loot" aria-label="${label}" title="${label}"
      aria-pressed="${index === 0}" data-locked="${!item.unlocked && !item.owned}">${art(item)}</button>`).join("")}
    </div>
    ${arrow("right", "Objet suivant")}
    <small aria-live="polite">${loot[0].label}</small>
    ${withdraw ? button("manage", "Retirer au coffre", bag.id, 'data-stock="reserve"') : ""}
  </div>`;
}

function showcase({ journey, avatar, here }, feat, items, done, favorite) {
  const { title, group, recent } = feat;
  const bag = title === "1 km" && items.find(item => item.id === "salomon-adv-skin-5");
  const extra = journey.passportGoals?.[title]
    ? (done ? "" : progress(journey, title)) + `<div class="av-criteria">${passportProof(journey, title, done)}</div>`
    : done ? memory(journey, feat) : challenge(journey, feat);
  const pinned = title === favorite;
  return `<article class="av-showcase" data-row-key="${esc(title)}" id="av-showcase"${bag ? " data-first-km" : ""} tabindex="-1">
    ${medal(feat)}
    <div class="av-proof" aria-live="polite">
      <h3>${esc(title)}${bag ? " cumulé" : ""}</h3>
      <span>${done ? `<strong>✓ ${recent ? "Cette sortie" : "Accompli"}</strong>` : "À accomplir"}${group ? " · " + esc(group) : ""}</span>
      ${extra ? `<div>${extra}</div>` : ""}
    </div>
    ${done && avatar?.id ? `<button type="button" class="av-favorite" data-av="feat-favorite" data-id="${esc(title)}"
      aria-pressed="${pinned}">${star}${pinned ? "À l’honneur" : "Mettre à l’honneur"}</button>` : ""}
    ${equipment(items, bag, done, here)}
  </article>`;
}

export function exploits(state, gear) {
  const { journey: j, moments } = state;
  const earned = new Set(j.achievements);
  const recent = new Set(moments?.filter(m => m.kind === "badge" && earned.has(m.name)).map(m => m.name));
  const groups = [...(j.badgeGroups || [])].sort(([a], [b]) => Number(a === "Défis difficiles") - Number(b === "Défis difficiles"));
  const catalog = new Map();
  for (const [group, titles] of groups)
    titles.forEach((title, index) => catalog.set(title, { title, group, index, recent: recent.has(title) }));
  // Keep old awards visible even when the current catalogue no longer lists them.
  for (const title of earned)
    if (!catalog.has(title)) catalog.set(title, { title, index: 0 });
  const remaining = catalog.size - earned.size;
  const done = earned.size > 0 && (!remaining || gear.completed !== false);
  const favorite = favoriteFeat(state);
  const rewards = rewardsByTitle(state.pack);
  // Start with a personal highlight, then interleave the families, highest milestones first.
  const families = groups.map(([, list]) => list.filter(t => earned.has(t)).reverse());
  const highlights = [gear.section === "first-km" && "1 km", favorite, ...recent, "Premier sommet"];
  const won = new Set(highlights.filter(t => earned.has(t)));
  const depth = Math.max(0, ...families.map(list => list.length));
  for (let i = 0; i < depth; i++)
    for (const list of families) if (list[i]) won.add(list[i]);
  for (const title of earned) won.add(title);
  const titles = done ? [...won]
    : [...catalog.keys()].filter(title => !earned.has(title));
  const selected = titles.includes(gear.feat) ? gear.feat : titles[0];
  const entry = title => {
    const feat = catalog.get(title);
    const label = favorite === title ? star : feat.recent ? "<small>Cette sortie</small>" : "";
    return `<button type="button" class="av-feat" data-av="feat" data-id="${esc(title)}"
      data-row-key="${esc(title)}" aria-pressed="${title === selected}" aria-controls="av-showcase">
      ${medal(feat)}<b>${esc(title)}</b>
      ${rewards.has(title) ? `<span class="av-prize-mark" role="img" aria-label="Matériel associé">${icon("backpack")}</span>` : ""}
      ${done ? label : progress(j, title)}
    </button>`;
  };
  return `<section class="av-achievements">
    ${status(j, earned.size, catalog.size)}
    <nav class="av-tabs av-feat-switch" aria-label="Exploits">
      ${button("feat-list", "Accomplis · " + earned.size, "done", 'aria-pressed="' + done + '"' + (!earned.size ? " disabled" : ""))}
      ${button("feat-list", "À accomplir · " + remaining, "todo", 'aria-pressed="' + !done + '"' + (!remaining ? " disabled" : ""))}
      <button type="button" data-av="rewards" aria-label="Historique des gains">${icon("clock")}<span>Historique des gains</span></button>
    </nav>
    ${selected ? `<div class="av-trophies" data-earned="${done}">
      ${showcase(state, catalog.get(selected), rewards.get(selected) || [], done, favorite)}
      <div class="av-medals">${done ? titles.map(entry).join("") : groups.map(([group, list]) => {
        const pending = list.filter(title => !earned.has(title));
        return pending.length ? `<h3>${esc(group)} <small>${list.length - pending.length} / ${list.length}</small></h3>${pending.map(entry).join("")}` : "";
      }).join("")}</div>
    </div>` : ""}
  </section>`;
}

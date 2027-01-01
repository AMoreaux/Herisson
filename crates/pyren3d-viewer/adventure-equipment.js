import { esc } from "./course.js";
import { litres, num, unavailable } from "./adventure-ui.js";
import { adventureIcon as icon } from "./adventure-icons.js";
import { bagLabel, zoneLabel } from "./adventure-storage.js";
import { syncOutfit } from "./adventure-outfit.js";
import { bothHands, dropChoices, storageItems } from "./adventure-drag.js";
import { powderImpact } from "./adventure-sequence.js";
import { impactNote } from "./adventure-alerts.js";

const ports = ["pocket", "flaskright", "hose"];
const handLabels = { left: "Main gauche", right: "Main droite" };
const location = (pack, item) => item.slot === "hand" ? handLabels[item.side] || "En main"
  : zoneLabel(pack, item.slot) || (item.slot === "worn" ? "Sur moi" : "Sac");
// Only describe conflicts the two equipment profiles make explicit. The
// simulator remains authoritative for all limits and the atomic replacement.
export function replacementIssues(pack, next) {
  if (next.kind !== "bag" || !next.zones?.length) return [];
  const worn = pack.items.find(i => i.kind === "bag" && i.slot === "worn" && i.qty);
  if (!worn || worn.id === next.id) return [];
  const current = worn.zones || pack.storage?.find(model => model.id === worn.id)?.zones || [];
  const issues = [];
  if (next.capacityMl && next.capacityMl < pack.usedMl)
    issues.push("Libère " + litres(pack.usedMl - next.capacityMl) + " dans le sac.");
  for (const item of cargo(pack)) {
    const old = current.find(z => z.slot === item.slot);
    if (!old || old.slot === "bag") continue;
    const zone = next.zones.find(z => z.slot === old.slot);
    const reason = !zone ? "emplacement absent"
      : old.slot === "strap" && next.straps && !next.straps.includes(item.kind) ? "fixation incompatible"
      : zone.ml && item.volumeMl * item.qty > zone.ml ? "poche trop petite" : "";
    if (reason) issues.push(old.label + " · " + item.name + " · " + reason);
  }
  return issues;
}

const cargo = pack => storageItems(pack).filter(i => i.qty && i.slot !== "worn");
const serving = item => item?.slot === "hand" && bothHands(item) && item.fromSlot;
const same = (i, ref) => !!ref && i.id === ref.id && i.fromSlot === ref.fromSlot && (!ref.side || ref.side === i.side);

export function selectedCargo(pack, stow) {
  if (!stow) return;
  for (const i of cargo(pack)) {
    const item = serving(i) ? { ...i, side: stow.side || i.side, qty: 1 } : i;
    if (same(item, stow)) return item;
  }
}

function glyph(path) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
}
const chest = glyph("M3 11V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v4M3 11h18v9H3zM10 10v4h4v-4M7 4v7m10-7v7");
const store = glyph("M4 10v10h16V10M2 8l2-5h16l2 5a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0M9 20v-6h6v6");
const layers = glyph("M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5");
const scale = glyph("M9 7a3 3 0 1 1 6 0M5 7h14l3 14H2z");
const cube = glyph("M2 7l10-5 10 5v10l-10 5-10-5zM2 7l10 5 10-5m-10 5v10");
const hand = glyph("M6 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v6-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v7q0 7-6 7H9l-7-8q0-3 3-1l1 1");

function heading(s) {
  const { pack } = s, hut = s.here?.guarded;
  const capacity = pack.capacityMl, used = pack.usedMl || 0;
  return `<div class="av-equip-head">
    <h3>Sur moi</h3>
    ${hut ? `<button data-av="kits">${layers}Mes kits</button>
      <button data-av="section" data-id="reserve">${chest}Coffre</button>
      <button data-av="section" data-id="shop">${store}Boutique</button>` : ""}
  </div>
  <div class="av-equip-stats">
    <strong aria-label="Charge portée">${scale}${num(pack.massG)} g</strong>
    ${capacity ? `<strong>${cube}${num(used / 1000, 2)} / ${litres(capacity)}</strong>
      <progress aria-label="Volume utilisé" value="${used}" max="${capacity}"></progress>
      <span>${litres(Math.max(0, capacity - used))} libres</span>` : "<span>Aucun sac porté</span>"}
  </div>`;
}

export function contentsLabel(i) {
  const volume = i.waterMl ? num(i.waterMl) + " ml" : "Vide";
  const label = i.drinkName ? i.drinkName + " · " + (i.waterMl ? volume : "À remplir") + " · " + num(i.drinkCarbsG, 1) + " g de glucides" : volume;
  return label + (i.pendingTablet ? " · Pastille en attente" : "");
}

export function lampReading(mode, charge) {
  const label = ["Éteinte", "Éco", "Standard", "Puissant"][mode] || "Éteinte";
  return charge == null ? label : label + " · " + num(charge) + " %";
}

function pocket(zone, item, art, ui) {
  const { slot, label } = zone;
  const { stow, destination } = ui;
  const target = destination === slot || (destination === "hand" && handLabels[slot]) ||
    (item && (destination === "mix:" + item.id || destination === "powder:" + item.id));
  const attrs = `data-zone="${esc(slot)}"${target ? " data-targeted" : ""}`;
  if (!item) {
    const space = zone.ml ? " · " + litres(zone.ml) : "";
    return `<button class="av-pocket" data-av="destination" ${attrs} title="${esc(label + space)}">
      ${handLabels[slot] ? hand : icon("plus")}<span>${esc(label)}${handLabels[slot] ? "<small>Libre</small>" : ""}</span></button>`;
  }
  const water = item.kind === "bottle";
  const detail = water ? [!item.drinkName && item.waterMl && "Eau", contentsLabel(item),
    item.untreated && "Eau non traitée"].filter(Boolean).join(" · ") : item.name;
  const count = item.qty > 1 ? " ×" + num(item.qty) : "";
  const hint = [label, item.name + count, water && detail].filter(Boolean).join(" · ");
  const side = item.slot === "hand" && item.side;
  return `<button class="av-pocket" data-av="stow" data-id="${esc(item.id)}" data-kind="${esc(item.kind)}"
    ${attrs} ${water ? "data-tutorial-bottle" : ""} ${item.drinkName ? "data-mixed" : ""} ${item.fromSlot ? `data-from="${esc(item.fromSlot)}"` : ""}
    ${side ? `data-side="${side}"` : ""} title="${esc(hint)}" aria-label="${esc(hint)}" aria-pressed="${same(item, stow)}">
    ${art(item)}<span>${esc(label)}<small>${esc(detail)}</small></span>${count ? `<b>${count}</b>` : ""}</button>`;
}

// Do not infer pockets from the pack volume. Two carriers can have different
// straps, access times and flask holders even with the same free space.
function pockets(s, items, ui, art) {
  const { pack } = s;
  const storage = pack.storage || [];
  const zones = storage.flatMap(m => m.zones);
  const filtered = ui.query || ui.category;
  const group = (title, body, type, model) => {
    if (!body) return "";
    const label = model ? `<button data-av="focus-gear" data-id="${esc(model.id)}" title="Voir les rangements">${title}${icon("chevron-right")}</button>` : title;
    return `<section class="av-pocket-group ${type}"><h4>${label}</h4><div class="av-pockets${type === "av-on-hands" ? " av-hands" : ""}">${body}</div></section>`;
  };
  const render = z => {
    const contents = items.filter(i => i.slot === z.slot);
    if (!contents.length) return filtered ? "" : pocket(z, null, art, ui);
    return contents.map(i => pocket(z, i, art, ui)).join("");
  };
  const section = (kind, title) => {
    const model = storage.find(m => m.kind === kind);
    if (!model) return "";
    const slots = model.zones.filter(z => !ports.includes(z.slot));
    return group(title, slots.map(render).join(""), "av-on-" + kind, model);
  };
  const hands = Object.entries(handLabels).map(([side,label]) => {
    const item = items.find(i => i.slot === "hand" && (bothHands(i) || (i.side || "left") === side));
    if (!item && filtered) return "";
    return pocket({slot:side,label}, serving(item) ? {...item, side, qty:1} : item, art, ui);
  }).join("");
  const capacity = s.autonomy?.capacityMl || items.filter(i => i.kind === "bottle").reduce((n,i) => n + (i.capacityMl || 0), 0);
  const volume = capacity && !filtered ? `<small>${litres(pack.waterMl || 0)} / ${litres(capacity)}</small>` : "";
  const lamp = items.find(i => i.kind === "lamp" && i.slot === "worn");
  const lighting = lamp && `<button class="av-pocket" data-av="pick" data-id="${esc(lamp.id)}" data-kind="lamp">
    ${art(lamp)}<span>${esc(lamp.name)}<small data-lamp-reading>${lampReading(pack.light, lamp.chargePct)}</small></span></button>`;
  const gear = items.filter(i => i.slot === "worn" ? filtered && i !== lamp
    : i.slot !== "hand" && !zones.some(z => z.slot === i.slot));
  return `<div class="av-pocket-layout">
    ${section("jacket", "Veste")}${section("shorts", "Short")}
    ${group("Éclairage", lighting, "av-on-light")}
    ${group("Mains", hands, "av-on-hands")}
    ${section("bag", bagLabel(pack, "Sac à dos"))}
    ${group("Hydratation" + volume, zones.filter(z => ports.includes(z.slot)).map(render).join("") ||
      (volume ? "<small>Contenants rangés dans ta tenue ou en main</small>" : ""), "av-on-water")}
    ${group("Autres objets", gear.map(i => i.slot === "worn"
      ? `<button class="av-pocket" data-av="pick" data-id="${esc(i.id)}">${art(i)}<span>${esc(i.name)}</span></button>`
      : pocket({slot:i.slot, label:location(pack,i)}, i, art, ui)).join(""), "av-on-other")}
  </div>`;
}

function choicesFor(pack, item, hut) {
  const choices = dropChoices(item, pack, false);
  if (!hut) choices.delete("reserve");
  // A dose always targets a container ID, even when two flasks look alike.
  for (const [key, choice] of choices) {
    if (!key.startsWith("mix:")) continue;
    const bottle = pack.items.find(i => i.id === key.slice(4));
    choice.label = location(pack, bottle) + " · " + bottle.name;
  }
  return choices;
}

function arrangement(pack, ui, hut) {
  const item = selectedCargo(pack, ui.stow);
  if (!item && !ui.destination) return "";
  const close = '<button data-av="cancel-stow" aria-label="Annuler le rangement">×</button>';
  const dest = ui.destination;
  if (!item) {
    const label = handLabels[dest] || zoneLabel(pack, dest) || "Destination";
    return `<div class="av-arrange"><div>${close}<strong>${esc(label)}</strong>Choisis un objet à ranger</div></div>`;
  }
  const choices = choicesFor(pack, item, hut);
  const active = choices.get(dest);
  // Keep compatible mixtures and hand destinations visible while hands are busy.
  const canHold = item.moves?.some(m => m.slot === "hand");
  const rows = [...choices.values()].filter(c => c.op || (canHold && (c.key === "hand" || handLabels[c.key])));
  rows.sort((a,b) => Number(b.op === "eat") - Number(a.op === "eat"));
  const buttons = rows.map(c => {
    const label = c.key.startsWith("mix:") ? "Ajouter à " + c.label
      : c.key.startsWith("powder:") ? "Ajouter " + c.label : c.label;
    const control = `<button data-av="destination" data-zone="${esc(c.key)}" aria-pressed="${c.key === dest}"
      ${c.error ? "disabled" : `title="${esc(c.message)}"`}>${esc(label)}${c.seconds ? " · " + c.seconds + " s" : ""}</button>`;
    return unavailable(control, c.error, label);
  }).join("");
  const blocked = [...choices.values()].find(c => c.error)?.error;
  const valid = active?.op && !active.error && !pack.busyS;
  const verb = active?.op === "eat" ? "Ajouter" : item.fromSlot ? "Déplacer 1 portion" : "Déplacer";
  const origin = location(pack, item);
  const summary = !valid ? origin + " · " + item.name
    : dest.startsWith("mix:") ? item.name + " → " + active.label
    : dest.startsWith("powder:") ? active.label + " → " + origin + " · " + item.name
    : origin + " → " + active.label;
  return `<div class="av-arrange">
    ${valid && active.op === "eat" && active.data.id !== "pastille-eau" ? impactNote(powderImpact) : ""}
    <div>${close}<strong aria-live="polite">${esc(summary)}</strong>
      <button data-av="pick" data-id="${esc(item.id)}" ${item.fromSlot ? `data-from="${esc(item.fromSlot)}"` : ""}
        ${item.side ? `data-side="${esc(item.side)}"` : ""} ${item.kind === "bottle" ? "data-tutorial-bottle" : ""}>Fiche</button>
      ${valid ? `<button class="av-primary" data-av="transfer" data-transfer>${verb}${active.seconds ? " · " + active.seconds + " s" : ""}</button>` : ""}
    </div>
    <div class="av-destinations" role="group" aria-label="Destination">${buttons || esc(blocked || "Aucun déplacement possible")}</div>
  </div>`;
}

export function equipment(s, ui, art, {avatar, panel, stock, tools, filters, empty}) {
  const hut = !!s.here?.guarded;
  const items = storageItems({items:stock}).filter(i => i.qty);
  const list = !stock.length ? empty : pockets(s, items, ui, art);
  return `<div class="av-equipment" data-inventory ${panel ? "data-selected" : ""}>
    ${avatar}
    ${panel || `<div class="av-browse">
      ${heading(s)}${filters}
      <div class="av-list" tabindex="0" aria-label="Rangement">
        ${list}${tools}
      </div>
      ${arrangement(s.pack, ui, hut)}
    </div>`}
  </div>`;
}

// Keep the avatar, scroll position and rendered thumbnails while the
// player selects a destination. Filtering preserves the same search input.
export function updateEquipment(current, next, change) {
  current.toggleAttribute("data-selected", next.hasAttribute("data-selected"));
  syncOutfit(current, next);
  if (change === "selection") {
    current.lastElementChild.replaceWith(next.lastElementChild);
    return;
  }
  current.querySelector(".av-arrange")?.remove();
  if (change === "filter") {
    current.querySelector(".av-list").replaceWith(next.querySelector(".av-list"));
    return;
  }
  const panel = next.querySelector(".av-arrange");
  if (panel) current.querySelector(".av-browse").append(panel);
  const tiles = current.querySelectorAll(".av-pocket");
  next.querySelectorAll(".av-pocket").forEach((tile, index) => {
    const old = tiles[index];
    if (tile.hasAttribute("aria-pressed")) old.setAttribute("aria-pressed", tile.getAttribute("aria-pressed"));
    old.toggleAttribute("data-targeted", tile.hasAttribute("data-targeted"));
  });
}

// Click and drag resolve to the same motor commands. Never reuse a previous
// preview after a change of garment, a timed action or the last serving.
export function arrange(action, el, s, ui, paint, commit, notice) {
  const pack = s.pack;
  const hut = !!s.here?.guarded;
  const item = selectedCargo(pack, ui.stow);
  const choices = item && choicesFor(pack, item, hut);
  const { id, from, side, zone } = el.dataset;
  if (action === "transfer") {
    const choice = choices?.get(ui.destination);
    if (choice?.op && !choice.error && !pack.busyS) commit(choice.op, choice.data, choice.message);
    return;
  }
  if (action === "cancel-stow") {
    const focus = item ? `[data-av=stow][data-id="${CSS.escape(item.id)}"][data-zone="${item.side || item.slot}"]` : ".av-list";
    ui.stow = ui.destination = null;
    return paint(true, focus, "arrange");
  }
  if (action === "stow") {
    const ref = {id, fromSlot:from, side};
    if (item && same(item, ref)) return arrange("cancel-stow", el, s, ui, paint, commit, notice);
    const mix = choices?.get("mix:" + id) || choices?.get("powder:" + id);
    if (mix) return choose(mix);
    const next = selectedCargo(pack, ref);
    if (!next) return;
    const pending = !item && ui.destination;
    ui.stow = ref;
    ui.destination = null;
    if (pending) {
      const targets = choicesFor(pack, next, hut);
      const choice = targets.get(pending) || (handLabels[pending] && targets.get("hand"));
      if (choice?.op && !choice.error) return choose(choice);
      paint(true, ".av-arrange [data-av=pick]", "arrange");
      return notice(choice?.error || "Cet objet ne peut pas être rangé ici.");
    }
    return paint(true, ".av-arrange [data-av=pick]", "arrange");
  }
  if (!item) {
    ui.destination = zone;
    return paint(true, ".av-arrange [data-av=cancel-stow]", "arrange");
  }
  const choice = choices.get(zone) || (handLabels[zone] && choices.get("hand"));
  return choose(choice);
  function choose(choice) {
    if (!choice?.op || choice.error) {
      ui.destination = null;
      paint(true, ".av-arrange [data-av=pick]", "arrange");
      return notice(choice?.error || "Cet objet ne peut pas être rangé ici.");
    }
    ui.destination = choice.key;
    paint(true, ".av-arrange [data-transfer]", "arrange");
  }
}

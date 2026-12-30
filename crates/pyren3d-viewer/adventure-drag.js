import { dilution } from "./adventure-sequence.js";
import { adventureIcon } from "./adventure-icons.js";

const tablet = "pastille-eau";
export const storageLabels = {
  hose:"Tuyau", flaskright:"Bretelle droite", waist:"Ceinture avant", rear:"Poche arrière",
  sideleft:"Côté gauche", sideright:"Côté droit", jacket:"Poitrine",
  coatleft:"Veste gauche", coatright:"Veste droite", shortleft:"Short gauche",
  shortright:"Short droit", shortback:"Dos du short",
};
const labels = { ...storageLabels, worn: "Sur moi", left: "Main gauche", right: "Main droite", pocket: "Porte-flasque", strap: "Fixation", bag: "Sac", reserve: "Coffre" };

// Both the visible character and the temporary targets use the same commands
// as the detail panel. Only the simulator changes the inventory.
export function storageItems(pack) {
  return pack.items.flatMap(item => item.portions?.map(part => ({
    ...item, ...part, fromSlot: part.slot, side: part.slot === "hand" ? item.side : undefined,
  })) ?? [item]);
}

// Drag and explicit selection describe the same destination, including when
// the current carrier is the starter belt rather than a backpack.
export function zoneAction(item, zone) {
  const action = dropAction(item, zone.slot, null, zone.label);
  if (action) return action;
  const flask = item.kind === "bottle" && item.capacityMl <= 500;
  return { error: flask && /^(short|coat|jacket|waist|rear|side)/.test(zone.slot)
    ? "La flasque ne rentre pas dans cette poche." : "Cet objet ne peut pas être rangé ici." };
}

export function dropAction(item, target, bottle, label = labels[target]) {
  const id = item.id;
  const ml = dilution(item);
  if (bottle) {
    if (bottle.kind !== "bottle" || !bottle.qty || (!ml && id !== tablet)) return;
    if (id === tablet && bottle.pendingTablet) return { error: "Une pastille est déjà en attente." };
    if (id === tablet && bottle.waterMl && !bottle.untreated) return { error: "Cette eau est déjà traitée." };
    if (ml && bottle.drinkName) return { error: "Ce contenant contient déjà une boisson." };
    if (ml && bottle.capacityMl < ml) return { error: "Il faut " + ml + " ml dans ce contenant." };
    return { op: "eat", data: { id, bottle: bottle.id },
      message: bottle.name + " · " + (ml ? item.name : "Pastille") + (!bottle.waterMl ? " · À remplir" : "") };
  }
  if (id === tablet) return;
  const side = target === "left" || target === "right" ? target : undefined;
  const slot = side ? "hand" : target;
  if (!Object.hasOwn(labels, target) || (slot === item.slot && (!side || item.side === side))) return;
  const move = item.moves?.find(m => m.slot === slot);
  if (item.moveError) return { error: item.moveError };
  if (!move && ["pocket", "flaskright"].includes(slot) && !item.slots?.includes(slot))
    return { error: "Réservé aux flasques de 500 ml maximum." };
  const swap = side && item.slot === "hand";
  if (!move && (!item.slots?.includes(slot) || (item.moves && !swap))) return;
  if (move?.error && (!side || item.slot !== "hand")) return { error: move.error };
  const data = { id, slot };
  if (side) data.side = side;
  // Two identical servings share the same inventory row. Only the source
  // hand tells the simulator which one to leave free after stowing.
  else if (item.fromSlot === "hand" && item.side && handQuantity(item) === 2) data.side = item.side;
  if (item.fromSlot && !swap) data.fromSlot = item.fromSlot;
  const name = item.name + (item.fromSlot || target === "reserve" || (item.portions && side) ? " ×1" : "");
  return { op: "move", data, seconds: move?.seconds || 0,
    message: name + " · " + label + (move?.seconds ? " · " + move.seconds + " s" : "") };
}

// Use the projected pins so the drop area follows rotation and resizing.
// Include incompatible pockets to avoid snapping past one into a neighbour.
export function nearbyPocket(view, x, y) {
  let nearest;
  let distance = Math.max(26, Math.min(view.clientWidth, view.clientHeight) * .12);
  const bounds = view.getBoundingClientRect?.();
  for (const pin of view.querySelectorAll("[data-zone]:not([hidden])")) {
    const projected = bounds && pin.dataset.x != null;
    const rect = projected ? bounds : pin.getBoundingClientRect();
    const dx = projected ? Number(pin.dataset.x) : .5;
    const dy = projected ? Number(pin.dataset.y) : .5;
    const d = Math.hypot(x - rect.left - rect.width * dx, y - rect.top - rect.height * dy);
    if (d < distance) {
      nearest = pin;
      distance = d;
    }
  }
  return nearest;
}

// A food stack can span a hand and several pockets. Only the portion
// being picked up (or already held) contributes to hand occupancy.
export function handQuantity(item) {
  if (item.slot === "hand") return item.portions?.[0]?.qty ?? item.qty;
  return item.kind === "food" && !dilution(item) ? 1 : item.qty;
}

export const bothHands = item => ["poles", "rope"].includes(item.kind) || handQuantity(item) === 2;

// Keep the simulation's preview, cost and command together. A pocket label,
// its projected point and a shortcut can all represent the same destination.
export function dropChoices(item, pack, chest = false) {
  const choices = new Map();
  const zones = pack.storage?.flatMap(model => model.zones) || [];
  const stocked = pack.items.filter(i => i.qty);
  const hands = stocked.filter(i => i.slot === "hand");
  function add(key, label, action) {
    if (action) choices.set(key, { ...action, key, label });
  }

  // The actual command always uses the ingredient as the source, including
  // when the player drags a flask over a powder stored in a compartment.
  function mix(ingredient, bottle, target) {
    const action = dropAction(ingredient, null, bottle);
    action.error ||= pack.handErrors?.fill;
    action.seconds = Math.max(bottle.retrieveS || 0, ingredient.retrieveS || 0);
    const key = target === bottle ? "mix:" : "powder:";
    add(key + target.id, target.name, action);
  }
  if (!chest && (item.id === tablet || dilution(item))) {
    for (const bottle of stocked.filter(i => i.kind === "bottle")) mix(item, bottle, bottle);
    if (item.id === tablet) return choices;
  } else if (!chest && item.kind === "bottle") {
    for (const powder of stocked.filter(i => dilution(i))) mix(powder, item, powder);
  }
  if (chest) {
    // When some units are already carried, only taking one more into the
    // existing stack is legal. A side-specific move would rearrange the hands.
    for (const move of item.moves || []) {
      if (move.slot === "reserve" || (item.qty && move.slot !== item.slot)) continue;
      const label = zones.find(z => z.slot === move.slot)?.label || labels[move.slot] || "En main";
      add(move.slot, label, {
        op: "move", data: { id: item.id, slot: move.slot }, error: item.moveError || move.error,
        message: item.name + " ×1 · " + label,
      });
    }
    return choices;
  }

  add("worn", "Équiper", dropAction(item, "worn"));
  for (const side of ["left", "right"]) {
    const action = dropAction(item, side);
    if (!action) continue;
    if (item.slot === "hand" && bothHands(item) && hands.length === 1) continue;
    if (item.slot !== "hand" && bothHands(item)) {
      if (hands.length) action.error ||= "Libère tes deux mains.";
      add("hand", "Deux mains", action);
      break;
    }
    const occupied = hands.some(i => i.side === side || (hands.length === 1 && bothHands(i)));
    if (item.slot !== "hand" && occupied)
      action.error ||= "Main occupée. Range d’abord le matériel.";
    const label = item.slot === "hand" && occupied ? "Échanger les mains" : labels[side];
    add(side, label, action);
  }
  for (const zone of zones) {
    if (zone.slot === item.slot) continue;
    add(zone.slot, zone.label, zoneAction(item, zone));
  }
  for (const key of ["bag", "strap", "pocket", "reserve"]) {
    if (choices.has(key) || (key === "reserve" && (item.fromSlot || !item.moves?.some(m => m.slot === key)))) continue;
    add(key, labels[key], dropAction(item, key));
  }
  return choices;
}

function showChoice(el, action, hovered) {
  el.dataset.drop = action.error ? (hovered ? "denied" : "blocked") : (hovered ? "over" : "ready");
}

// During a drag the selected tile may be a different item. Temporarily replace
// the pins' click instructions, including the native tooltip and AT state.
function previewPins(root, map) {
  const saved = new Map();
  for (const pin of root.querySelectorAll(".av-storage-turn button[data-zone]")) {
    const attributes = ["aria-label", "aria-disabled", "aria-pressed", "title"];
    saved.set(pin, attributes.map(key => [key, pin.getAttribute(key)]));
    const action = map.get(pin);
    const label = action?.error || (action ? "Déplacer ici" + (action.seconds ? " · " + action.seconds + " s" : "") : "Emplacement actuel");
    pin.setAttribute("aria-label", pin.title + " · " + label);
    pin.setAttribute("aria-disabled", String(!action || !!action.error));
    pin.removeAttribute("aria-pressed");
    pin.removeAttribute("title");
  }
  return () => {
    for (const [pin, attrs] of saved)
      for (const [key, value] of attrs) if (value !== null) pin.setAttribute(key, value);
  };
}

function linkTargets(dialog, root, item, choices, pack) {
  const map = new Map();
  const area = root.closest(".av-equipment") || root;
  const bind = (el, key) => {
    if ((key === "left" || key === "right") && choices.has("hand")) key = "hand";
    const action = choices.get(key);
    if (!el || !action) return;
    map.set(el, action);
    showChoice(el, action, false);
  };
  for (const el of area.querySelectorAll("[data-zone], [data-pin]")) {
    const zone = el.dataset.zone || el.dataset.pin;
    bind(el, zone === "hand" && el.dataset.side ? el.dataset.side : zone);
  }
  const body = choices.has("worn") ? "worn" : ["hand", "left", "right"].find(side => choices.get(side)?.op && !choices.get(side).error);
  bind(area.querySelector(".av-portrait:not([data-outfit]) [data-painted], .av-wear > canvas:not([hidden])"), body);
  bind(area.querySelector(".av-doll > canvas:not([hidden])"), "worn");
  for (const el of area.querySelectorAll(".av-wear button, .av-doll .av-anchor")) {
    if (el.dataset.zone) continue;
    if (el.dataset.kind === "bag" && item.kind !== "bag") bind(el, "bag");
    else if (el.dataset.kind === item.kind) bind(el, "worn");
    else {
      // Avoid picking one side of a garment on the player's behalf.
      const carrier = pack.storage?.find(model => model.id === (el.dataset.equipped || el.dataset.id));
      const pockets = carrier?.zones.filter(z => choices.get(z.slot)?.op && !choices.get(z.slot).error);
      if (pockets?.length === 1) bind(el, pockets[0].slot);
    }
  }
  area.querySelectorAll(".av-hands > *").forEach((el, i) => {
    if (!el.dataset.zone) bind(el, el.dataset.side || (i ? "right" : "left"));
  });
  for (const el of area.querySelectorAll("[data-av=pick], [data-av=stow], [data-equipped]")) {
    const key = (item.kind === "bottle" ? "powder:" : "mix:") + (el.dataset.equipped || el.dataset.id);
    bind(el, key);
    if (el.dataset.zone) bind(area.querySelector(`[data-pin="${el.dataset.zone}"]`), key);
  }
  bind(dialog.querySelector('[data-av=section][data-id=reserve]'), "reserve");
  return map;
}

function targetIcon(key) {
  let path;
  if (["left", "right", "hand"].includes(key))
    path = "M6 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v7l2-2a1.5 1.5 0 0 1 2 2l-5 7H9l-3-5z";
  else if (key.startsWith("short")) path = "M5 4h14l2 15-7 1-2-7-2 7-7-1zM5 7h14M5 12l4-3m10 3-4-3";
  else if (["jacket", "coatleft", "coatright"].includes(key))
    path = "M8 3l-5 4-2 10 4 1 2-6v9h10v-9l2 6 4-1-2-10-5-4-4 3zM12 6v15M8 3h8";
  else if (key.startsWith("mix:") || key.startsWith("powder:")) path = "M9 3h6v4l3 4v9H6v-9l3-4zm0 4h6M6 13h12";
  else if (key === "reserve") path = "M3 9V6l3-2h12l3 2v3M3 10h18v10H3zM10 10v4h4v-4";
  else return adventureIcon(key === "worn" ? "user" : "backpack");
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7"><path d="${path}"/></svg>`;
}

function makeTray(drag, dialog) {
  const { root, choices, map, item } = drag;
  const entries = [...choices.values()].filter(c => !c.error);
  const details = root.querySelector(".av-store-detail");
  if (!entries.length && !details) return;
  const sameCost = entries[0]?.seconds && entries.every(c => c.seconds === entries[0].seconds);
  const tray = document.createElement("div");
  tray.className = "av-drop-tray";
  tray.setAttribute("aria-hidden", "true");
  const heading = document.createElement("strong");
  heading.textContent = item.name + (item.fromSlot || drag.chest ? " ×1" : item.qty > 1 ? " ×" + item.qty : "");
  const sub = document.createElement("span");
  sub.textContent = entries.length ? entries.length + (entries.length > 1 ? " destinations" : " destination") : "Aucune destination";
  if (sameCost) sub.textContent += " · " + entries[0].seconds + " s";
  heading.append(sub);
  tray.append(heading);
  const grid = document.createElement("div");
  grid.className = "av-drop-grid";
  for (const action of entries) {
    const el = document.createElement("span");
    el.dataset.target = action.key;
    el.innerHTML = targetIcon(action.key);
    el.append(action.label);
    if (action.seconds && !sameCost) {
      const cost = document.createElement("b");
      cost.textContent = action.seconds + " s";
      el.append(cost);
    }
    grid.append(el);
    map.set(el, action);
    showChoice(el, action, false);
  }
  tray.append(grid);
  const rect = details?.getBoundingClientRect();
  // Reuse the details panel without moving the inventory or the 3D anchors.
  // On short screens dock on the side opposite the initial contact.
  if (rect && rect.top >= 0 && rect.bottom <= innerHeight + 1) details.append(tray);
  else {
    tray.classList.add("av-floating-tray");
    if (rect) {
      // On very small phones the detail panel extends below the screen.
      // Leave the 3D model, the flip control and the pickup point accessible.
      const room = Math.max(100, innerHeight - rect.top - 10);
      tray.style.maxHeight = Math.min(room, innerHeight * .44) + "px";
      if (room < 160) tray.classList.add("av-tray-compact");
    } else if (drag.y > innerHeight / 2) tray.classList.add("av-tray-top");
    dialog.append(tray);
  }
  return tray;
}

function makeTag({ source, item, choices }, dialog) {
  const tag = document.createElement("div");
  tag.className = "av-drag-tag";
  tag.setAttribute("aria-hidden", "true");
  const art = source.querySelector(".av-art, canvas[data-tool]");
  if (art) {
    const copy = art.cloneNode(true);
    copy.classList.add("av-art");
    copy.removeAttribute("data-tool");
    copy.removeAttribute("data-product");
    if (art.matches("canvas")) copy.getContext("2d").drawImage(art, 0, 0);
    tag.append(copy);
  }
  const caption = document.createElement("span");
  const options = [...choices.values()];
  caption.textContent = options.some(c => !c.error) ? item.name :
    item.moveError || options.find(c => c.error)?.error || "Aucune destination disponible";
  tag.append(caption);
  dialog.append(tag);
  return { tag, caption, initial: caption.textContent };
}

function updateHover(drag, action) {
  if (action === drag.over) return;
  for (const [el, choice] of drag.map) {
    if (choice === drag.over || choice === action) showChoice(el, choice, choice === action);
  }
  drag.over = action;
  drag.tag.dataset.state = !action ? "" : action.error ? "denied" : "over";
  drag.caption.textContent = !action ? drag.initial : action.error ||
    action.label + (action.seconds ? " · " + action.seconds + " s" : "") +
    (action.op === "eat" ? " · Mélanger" : "");
}

function positionTag({ tag, clientX, clientY }) {
  const x = Math.max(5, Math.min(clientX - tag.offsetWidth/2, innerWidth - tag.offsetWidth - 5));
  const top = clientY - tag.offsetHeight - 18;
  tag.style.transform = "translate3d(" + x + "px," + (top < 5 ? clientY + 24 : top) + "px,0)";
}

// Dropping anywhere on the bar means "keep within reach". Only consider
// compartments the carrier exposes in the bar, even at a shelter.
export function stowChoice(item, pack, side, origin, choices = dropChoices(item, pack)) {
  const quick = new Set(pack.storage?.flatMap(model => model.zones.filter(z => z.quick).map(z => z.slot)));
  const shared = item.portions?.map(p => p.slot) ?? [];
  for (const slot of [origin, ...shared, "pocket", "flaskright", "strap", ...quick]) {
    if (!quick.has(slot)) continue;
    const action = choices.get(slot);
    if (action?.op !== "move" || action.error) continue;
    const data = action.data.fromSlot === "hand" ? { ...action.data, side } : action.data;
    return { ...action, data, label: "Ranger · " + action.label };
  }
  return { error: item.moveError || "Aucun rangement accessible disponible. Ouvre le sac." };
}

// Use the same move previews and feedback in both directions as in the pack.
export function handDropPreview(source, item, pack, cells, strip, origin) {
  const choices = dropChoices(item, pack);
  const map = new Map();
  const side = source.dataset.cell;
  if (side) map.set(strip, stowChoice(item, pack, side, origin, choices));
  for (const button of cells.querySelectorAll('[data-cell="left"], [data-cell="right"]')) {
    if (button === source) continue;
    const action = choices.get("hand") || choices.get(button.dataset.cell);
    if (action) map.set(button, action);
  }
  for (const [el, action] of map) showChoice(el, action, false);
  source.dataset.lifted = "";
  const drag = { map, ...makeTag({ source, item, choices: map }, document.body) };
  return {
    move({ clientX, clientY }) {
      const target = document.elementFromPoint(clientX, clientY)?.closest("[data-cell], #rh-slots");
      updateHover(drag, map.get(target));
      positionTag({ tag: drag.tag, clientX, clientY });
      return drag.over;
    },
    remove() {
      drag.tag.remove();
      source.removeAttribute("data-lifted");
      for (const button of map.keys()) button.removeAttribute("data-drop");
    },
  };
}

// Only scroll a list under the pointer. The two edge bands must never overlap
// on a one-row phone grid, even when the finger is outside the viewport.
function autoScroll(el, y) {
  let panel = el?.closest(".av-drop-grid, .av-list, .av-store, .av-storage-content");
  if (panel && panel.scrollHeight <= panel.clientHeight)
    panel = panel.closest(".av-storage-content");
  if (!panel || panel.scrollHeight <= panel.clientHeight) return false;
  const rect = panel.getBoundingClientRect();
  const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
  const band = Math.min(42, (bottom - top) / 4);
  const before = panel.scrollTop;
  if (y < top + band) panel.scrollTop -= 7;
  else if (y > bottom - band) panel.scrollTop += 7;
  return panel.scrollTop !== before;
}

export function inventoryDrag(dialog, getPack, commit, notice) {
  let drag, skipClick = false, choosingTablet = false;
  function reset() {
    if (drag) {
      cancelAnimationFrame(drag.scroll);
      clearTimeout(drag.flip);
      drag.face?.removeAttribute("data-turning");
      drag.tag?.remove();
      drag.tray?.remove();
      drag.restorePins?.();
      drag.root.removeAttribute("data-dragging");
      drag.source.removeAttribute("data-lifted");
      if (drag.source.hasPointerCapture?.(drag.pointer)) drag.source.releasePointerCapture(drag.pointer);
      drag = null;
    }
    for (const el of dialog.querySelectorAll("[data-drop]")) el.removeAttribute("data-drop");
    choosingTablet = false;
    dialog.querySelector("[data-av=tablet-pick]")?.removeAttribute("aria-pressed");
  }
  function finish(result) {
    reset();
    if (result?.error) notice(result.error);
    else if (result) commit(result.op, result.data, result.message);
  }

  dialog.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0 || drag) return;
    skipClick = false;
    const source = e.target.closest("[data-av=pick], [data-av=tablet-pick], [data-av=stow], [data-equipped]");
    const root = source?.closest("[data-inventory], [data-chest]");
    if (!root || source.disabled || choosingTablet || source.closest(".av-store-item")) return;
    const chest = root.hasAttribute("data-chest");
    if (chest && !source.hasAttribute("data-stored")) return;
    // The text and edges of a tile retain native vertical scrolling.
    if (e.pointerType === "touch" && !e.target.closest(".av-art, [data-zone][data-equipped]")) return;
    drag = { source, root, chest, pointer: e.pointerId, x: e.clientX, y: e.clientY };
    source.setPointerCapture(e.pointerId);
  });

  function begin() {
    const { source, root, chest } = drag;
    const pack = getPack();
    if (!pack || pack.busyS) return false;
    const { equipped, id: tileId, from, side } = source.dataset;
    const id = equipped || tileId;
    const items = from ? storageItems(pack) : pack.items;
    const item = id === tablet && pack.tablets ? { id, name: "Pastille" } :
      items.find(i => i.id === id && (chest ? i.reserve : i.qty) && (!from || i.slot === from));
    if (!item) return false;
    drag.item = from === "hand" && side ? { ...item, side } : item;
    drag.choices = dropChoices(drag.item, pack, chest);
    drag.map = linkTargets(dialog, root, drag.item, drag.choices, pack);
    drag.restorePins = previewPins(root, drag.map);
    drag.startBox = source.getBoundingClientRect();
    source.dataset.lifted = "";
    root.dataset.dragging = "";
    drag.tray = makeTray(drag, dialog);
    Object.assign(drag, makeTag(drag, dialog));
    return true;
  }

  // Rotating the model is only a preview. It never submits a move.
  function turnOnHover(el) {
    const face = el?.closest(".av-face [data-angle][aria-pressed=false]");
    if (face === drag.face) return;
    clearTimeout(drag.flip);
    drag.face?.removeAttribute("data-turning");
    drag.face = face;
    if (!face) return;
    face.dataset.turning = "";
    drag.flip = setTimeout(() => {
      face.click();
      face.removeAttribute("data-turning");
      if (drag?.tag) preview();
    }, 460);
  }
  function target(el) {
    // A compact tray can overlap the edge of the original tile. Returning
    // there should cancel, even if a new destination is now under the finger.
    if (el?.closest(".av-floating-tray")) {
      const {clientX, clientY, startBox: b} = drag;
      if (clientX >= b.left && clientX <= b.right && clientY >= b.top && clientY <= b.bottom) return;
    }
    if (el?.matches(".av-storage-turn > canvas") && drag.root.contains(el))
      el = nearbyPocket(el.parentElement, drag.clientX, drag.clientY);
    while (el && !drag.map.has(el)) el = el.parentElement;
    return drag.map.get(el);
  }
  function preview() {
    const el = document.elementFromPoint(drag.clientX, drag.clientY);
    turnOnHover(el);
    updateHover(drag, target(el));
    positionTag(drag);
    cancelAnimationFrame(drag.scroll);
    if (autoScroll(el, drag.clientY)) drag.scroll = requestAnimationFrame(preview);
  }
  dialog.addEventListener("pointermove", e => {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (!drag.tag) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      if (!begin()) return reset();
    }
    drag.clientX = e.clientX;
    drag.clientY = e.clientY;
    preview();
  });
  dialog.addEventListener("pointerup", e => {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (!drag.tag) return reset();
    skipClick = true;
    drag.clientX = e.clientX;
    drag.clientY = e.clientY;
    const result = target(document.elementFromPoint(e.clientX, e.clientY));
    // A scroll or a late 3D load may have moved a different pocket under us.
    finish(result === drag.over ? result : null);
  });
  dialog.addEventListener("click", e => {
    if (skipClick && e.detail) {
      skipClick = false;
      e.stopImmediatePropagation();
      return;
    }
    const chip = e.target.closest("[data-av=tablet-pick]");
    if (chip) {
      e.stopImmediatePropagation();
      if (choosingTablet) return reset();
      const pack = getPack();
      if (pack.busyS) return;
      if (pack.handErrors?.fill) return notice(pack.handErrors.fill);
      // The list alongside a saved kit is clickable, but isn't a drag surface.
      const root = chip.closest("[data-inventory], .av-workbench");
      if (!root) return;
      const item = { id: tablet };
      choosingTablet = true;
      chip.setAttribute("aria-pressed", "true");
      linkTargets(dialog, root, item, dropChoices(item, pack), pack);
      notice("Choisis un contenant vide ou de l’eau non traitée.");
    } else if (choosingTablet) {
      const el = e.target.closest("[data-av=pick], [data-av=stow], [data-equipped]");
      const choice = dropChoices({ id: tablet }, getPack()).get("mix:" + (el?.dataset.equipped || el?.dataset.id));
      if (!choice) return reset();
      e.stopImmediatePropagation();
      finish(choice);
    }
  }, true);
  function cancel(e) {
    if (!drag && !choosingTablet) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    skipClick = !!drag;
    reset();
    notice("");
  }
  dialog.addEventListener("keydown", e => { if (e.key === "Escape") cancel(e); }, true);
  dialog.addEventListener("cancel", cancel, true);
  for (const event of ["pointercancel", "lostpointercapture", "close"])
    dialog.addEventListener(event, e => { if (event === "close" || drag?.pointer === e.pointerId) reset(); });
  return reset;
}

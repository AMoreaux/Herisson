import { product } from "./race-catalog.js";

const tablet = "pastille-eau";
const dilution = item => product(item.id)?.alimentation?.dilution_ml;
export const storageLabels = {
  hose:"Tuyau", flaskright:"Bretelle droite", waist:"Ceinture avant", rear:"Poche arrière",
  sideleft:"Côté gauche", sideright:"Côté droit", jacket:"Poitrine",
  coatleft:"Veste gauche", coatright:"Veste droite", shortleft:"Short gauche",
  shortright:"Short droit", shortback:"Dos du short",
};
const labels = { ...storageLabels, worn: "Sur moi", left: "Main gauche", right: "Main droite", pocket: "Porte-flasque", strap: "Fixation", bag: "Sac" };

// Both the visible character and the temporary targets use the same commands
// as the detail panel. Only the simulator changes the inventory.
export function storageItems(pack) {
  return pack.items.flatMap(item => item.portions?.map(part => ({
    ...item, ...part, fromSlot: part.slot,
  })) ?? [item]);
}

export function dropAction(item, target, bottle) {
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
  if (!move && ["pocket", "flaskright"].includes(slot) && !item.slots?.includes(slot))
    return { error: "Réservé aux flasques de 500 ml maximum." };
  if (!move && (!item.slots?.includes(slot) || (item.moves && !side))) return;
  if (move?.error && (!side || item.slot !== "hand")) return { error: move.error };
  const data = { id, slot };
  if (side) data.side = side;
  if (item.fromSlot) data.fromSlot = item.fromSlot;
  const name = item.name + (item.fromSlot ? " ×1" : "");
  return { op: "move", data,
    message: name + " · " + labels[target] + (move?.seconds ? " · " + move.seconds + " s" : "") };
}

// Use the projected pins so the drop area follows rotation and resizing.
// Include incompatible pockets to avoid snapping past one into a neighbour.
export function nearbyPocket(view, x, y) {
  let nearest;
  let distance = Math.max(26, Math.min(view.clientWidth, view.clientHeight) * .12);
  for (const pin of view.querySelectorAll("[data-zone]:not([hidden])")) {
    const rect = pin.getBoundingClientRect();
    const d = Math.hypot(x - rect.left - rect.width / 2, y - rect.top - rect.height / 2);
    if (d < distance) {
      nearest = pin;
      distance = d;
    }
  }
  return nearest;
}

export function inventoryDrag(dialog, getPack, commit, notice) {
  let drag, skipClick = false, choosingTablet = false;
  function reset() {
    cancelAnimationFrame(drag?.scroll);
    drag?.tag?.remove();
    drag?.tray?.remove();
    for (const el of dialog.querySelectorAll("[data-drop]")) el.removeAttribute("data-drop");
    drag = null;
    choosingTablet = false;
    dialog.querySelector("[data-av=tablet-pick]")?.removeAttribute("aria-pressed");
  }
  function finish(result) {
    reset();
    if (result?.error) notice(result.error);
    else if (result) commit(result.op, result.data, result.message);
  }
  function targets(root, item, pack) {
    const map = new Map();
    const add = (el, result) => {
      if (!el || !result) return;
      map.set(el, result);
      el.dataset.drop = result.error ? "blocked" : "ready";
    };
    if (root.matches(".av-storage")) {
      for (const el of root.querySelectorAll("[data-zone]")) add(el, dropAction(item, el.dataset.zone));
      return map;
    }
    const to = key => {
      if ((key === "left" || key === "right") && item.slot !== "hand" &&
          pack.items.some(i=>i.slot === "hand" && (i.side===key || ["poles","rope"].includes(i.kind) || i.qty===2)))
        return {error:"Main occupée. Range d’abord le matériel."};
      return dropAction(item,key);
    };
    if (item.id === tablet || dilution(item)) {
      for (const b of pack.items.filter(b => b.qty && b.kind === "bottle")) {
        const result = dropAction(item, null, b);
        for (const el of root.querySelectorAll(`[data-av=pick][data-id="${CSS.escape(b.id)}"]`))
          add(el, result);
      }
    } else {
      const body = item.slots?.includes("worn") ? "worn" : item.side === "left" ? "right" : "left";
      for (const el of root.querySelectorAll(".av-wear, .av-doll")) add(el, to(body));
      const bag = pack.items.find(i => i.kind === "bag" && i.slot === "worn" && i.qty);
      if (bag && item.slot !== "bag") {
        add(root.querySelector(`.av-wear [data-id="${CSS.escape(bag.id)}"]`), dropAction(item, "bag"));
      }
      root.querySelectorAll(".av-hands > *").forEach((el, i) => add(el, to(i ? "right" : "left")));
      const tray = document.createElement("div");
      tray.className = "av-drop-tray";
      for (const [key, label] of Object.entries(labels)) {
        if (key in storageLabels || (key === "pocket" && !item.slots?.includes(key))) continue;
        const result = to(key);
        if (!result) continue;
        const el = document.createElement("span");
        el.textContent = label;
        tray.append(el);
        add(el, result);
      }
      if (tray.childElementCount) dialog.append(tray);
      if (drag) drag.tray = tray;
    }
    return map;
  }

  dialog.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0) return;
    skipClick = false;
    const source = e.target.closest("[data-av=pick], [data-av=tablet-pick], [data-av=stow]");
    const root = source?.closest("[data-inventory]");
    if (!root || source.disabled || choosingTablet) return;
    const pack = getPack();
    if (!pack || pack.busyS) return;
    const id = source.dataset.id;
    const items = source.dataset.from ? storageItems(pack) : pack.items;
    const item = id === tablet ? { id, name: "Pastille" } : items.find(i => i.id === id && i.qty && i.fromSlot === source.dataset.from);
    if (!item) return;
    drag = { source, root, item, pack, pointer: e.pointerId, x: e.clientX, y: e.clientY };
    source.setPointerCapture(e.pointerId);
  });
  function scrollDuringDrag() {
    const list = drag?.source.closest(".av-list");
    if (!list || !drag.tag) return;
    const rect = list.getBoundingClientRect();
    const y = drag.clientY;
    if (y < rect.top + 42) list.scrollTop -= 9;
    else if (y > rect.bottom - 42) list.scrollTop += 9;
    drag.scroll = requestAnimationFrame(scrollDuringDrag);
  }
  function under(e) {
    let el = document.elementFromPoint(e.clientX, e.clientY);
    if (el?.matches(".av-turn canvas") && drag.root.contains(el))
      return nearbyPocket(el.parentElement, e.clientX, e.clientY);
    while (el && !drag.map.has(el)) el = el.parentElement;
    return el;
  }
  dialog.addEventListener("pointermove", e => {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (!drag.tag) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 7) return;
      drag.map = targets(drag.root, drag.item, drag.pack);
      drag.tag = document.createElement("div");
      drag.tag.className = "av-drag-tag";
      dialog.append(drag.tag);
      drag.scroll = requestAnimationFrame(scrollDuringDrag);
    }
    drag.clientY = e.clientY;
    const hit = under(e);
    const result = drag.map.get(hit);
    if (drag.hit && drag.hit !== hit) drag.hit.dataset.drop = drag.map.get(drag.hit).error ? "blocked" : "ready";
    drag.hit = hit;
    if (hit && !result.error) hit.dataset.drop = "over";
    const tag = drag.tag;
    tag.textContent = result?.error || result?.message || (drag.map.size ? drag.item.name : "Aucune destination disponible");
    tag.style.left = Math.max(4, Math.min(e.clientX - tag.offsetWidth / 2, innerWidth - tag.offsetWidth - 4)) + "px";
    tag.style.top = Math.max(4, e.clientY - tag.offsetHeight - 16) + "px";
  });
  dialog.addEventListener("pointerup", e => {
    if (!drag || drag.pointer !== e.pointerId) return;
    if (!drag.tag) return reset();
    skipClick = true;
    finish(drag.map.get(under(e)));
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
      if (getPack().busyS) return;
      choosingTablet = true;
      chip.setAttribute("aria-pressed", "true");
      targets(chip.closest("[data-inventory]"), { id: tablet }, getPack());
      notice("Choisis un contenant vide ou de l’eau non traitée.");
    } else if (choosingTablet) {
      const el = e.target.closest("[data-av=pick]");
      const b = getPack().items.find(i => i.id === el?.dataset.id);
      if (b?.kind !== "bottle") return reset();
      e.stopImmediatePropagation();
      finish(dropAction({ id: tablet }, null, b));
    }
  }, true);
  dialog.addEventListener("keydown", e => {
    if (e.key === "Escape" && (drag || choosingTablet)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      skipClick = !!drag;
      reset();
      notice("");
    }
  }, true);
  for (const event of ["pointercancel", "lostpointercapture", "close"])
    dialog.addEventListener(event, e => { if (event === "close" || drag?.pointer === e.pointerId) reset(); });
  return reset;
}

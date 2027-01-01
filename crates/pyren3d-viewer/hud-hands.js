import { esc } from "./course.js";
import { bothHands, handDropPreview, handQuantity, storageItems, storageLabels } from "./adventure-drag.js";
import { trackPanelDrag } from "./hud-layout.js";
import { refillPlan } from "./adventure-inventory.js";
import { installActionHints, lampError, unavailable } from "./adventure-ui.js";

const sides = ["left", "right"];
const keys = [...sides, "lamp", "crampons"];
const labels = { left: "Gauche", right: "Droite", lamp: "Frontale", crampons: "Crampons" };
const modes = ["Éteinte", "Éco", "Standard", "Puissant"];
const names = { axe: "Piolet", poles: "Bâtons", bottle: "Gourde", rope: "Corde", food: "Ration", care: "Soin", battery: "Pile" };
const empty = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M7 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-13 4l-4-7q1-3 5 1Z"/></svg>';

function dedicatedTool(items, kind) {
  return items.find(i => i.kind === kind && i.slot === "worn") || items.find(i => i.kind === kind);
}

// Keep one shortcut per product. The carrier determines which pockets are
// reachable, including the main compartment of a belt and some tool straps.
const pocketOrder = ["jacket", "hose", "pocket", "flaskright", "waist", "coatleft", "coatright",
  "shortleft", "shortright", "shortback", "sideleft", "sideright", "bag", "strap"];
export function pocketItems(items) {
  const pockets = [];
  for (const item of items) {
    if (item.qty === 0) continue;
    if (["lamp", "crampons"].includes(item.kind) && dedicatedTool(items, item.kind) === item) continue;
    if (item.kind === "poles" && (item.quick || item.slot === "hand")) {
      // Keep the pair beside the other straps when it moves into both hands.
      pockets.push({ item, slot: "strap", qty: item.qty });
    } else if (item.portions) {
      const parts = item.portions.filter(p => p.quick && p.qty);
      if (parts.length) pockets.push({ item, slot: parts[0].slot, qty: parts.reduce((n, p) => n + p.qty, 0) });
    } else if (item.quick ?? (item.hose || ["jacket", "pocket", "flaskright"].includes(item.slot))) {
      pockets.push({ item, slot: item.hose ? "hose" : item.slot, qty: item.qty });
    }
  }
  return pockets.sort((a, b) => pocketOrder.indexOf(a.slot) - pocketOrder.indexOf(b.slot));
}

// A shortcut may represent several pockets, even with one portion already
// in hand. Take the first reachable portion shown in the quick bar.
function pocketStock(pack, item) {
  const source = item.portions?.find(p => p.quick && p.qty)?.slot ?? item.slot;
  return storageItems(pack).find(i => i.id === item.id && i.slot === source && i.qty);
}

// Picking up a battery needs one hand even though using it needs two.
// An item already held may swap hands with the one on the opposite side.
export function handDestinationError(gear, item, side) {
  if (item.moveError) return item.moveError;
  if (gear.handActivity) return "Attends la fin du passage.";
  if (item.slot === "hand") return "";
  if (handQuantity(item) > 2) return "Tu peux tenir deux objets au maximum.";
  if (bothHands(item)) return gear.hands.some(Boolean) ? "Libère tes deux mains." : "";
  return gear.hands[sides.indexOf(side)] ? "Main occupée. Range d’abord le matériel." : "";
}

export function equipmentSlots(gear, portions = []) {
  const slots = sides.map((key, index) => {
    if (gear.handActivity) {
      const tool = gear.handTool && gear.items.find(i => i.id === gear.handTool);
      const item = tool?.kind === "axe" ? gear.items.find(i => i.id === gear.hands[index]) : tool;
      return { key, item, active: true, text: gear.handActivity, fixed: true };
    }
    const item = gear.items.find(i => i.id === gear.hands[index]);
    const slot = { key, item, active: !!item };
    if (!item) return { ...slot, op: "pack", text: "Équiper" };
    if (item.kind === "bottle") {
      if (!item.waterMl) return { ...slot, op: "pack", text: "Vide" };
      return { ...slot, op: "drink", text: "Boire " + item.waterMl + " ml",
        warning: item.untreated ? "Risque de nausée" : "" };
    }
    if (item.kind === "food") {
      const portion = portions.find(p => p.id === item.id);
      const count = gear.hands[0] === gear.hands[1] ? 1 : item.portions?.[0]?.qty ?? portion?.count;
      return portion ? { ...slot, op: "eat", text: "Manger ×" + count }
        : { ...slot, op: "pack", text: "Préparer" };
    }
    return { ...slot, text: names[item.kind] || item.name };
  });
  for (const key of ["lamp", "crampons"]) {
    const item = dedicatedTool(gear.items, key);
    if (!item) continue;
    const worn = item.slot === "worn";
    const lamp = key === "lamp";
    const text = lamp ? (worn ? modes[gear.light] : "Allumer") : worn ? "Chaussés" : "Rangés";
    const blocked = lamp && !gear.light && item.chargePct === 0 ? lampError(gear, item, 2) : item.handError;
    slots.push({ key, item, active: lamp ? !!gear.light : worn, text, blocked });
  }
  return slots;
}

function art(item) {
  return item ? `<canvas width="96" height="96" data-tool="${esc(item.id)}" aria-hidden="true"></canvas>` : empty;
}

async function draw(node, gear) {
  if (!node.querySelector("canvas")) return;
  const { thumbnail } = await import("./adventure-avatar.js");
  for (const canvas of node.querySelectorAll("canvas")) {
    const item = gear.items.find(i => i.id === canvas.dataset.tool);
    if (item) thumbnail(canvas, item);
  }
}

export { art as pocketArt, draw as drawPocketItems };

// Only offer moves already validated by the inventory. No automatic swaps.
export function storageOptions(stock, item) {
  const labels = { strap: "Fixation", pocket: "Porte-flasque", ...storageLabels, worn: "Équiper", reserve: "Coffre" };
  const options = [];
  for (const tool of stock) {
    if (!tool.qty || (tool.id !== item.id && !["bag", "strap"].includes(tool.slot))) continue;
    const dest = Object.keys(labels).find(slot =>
      !["rear", "sideleft", "sideright", "waist", "hose", tool.slot].includes(slot)
      && tool.moves?.some(m => m.slot === slot && !m.error));
    if (dest) options.push({ tool, dest, label: labels[dest] });
  }
  return options.sort((a,b) => Number(b.tool.id === item.id) - Number(a.tool.id === item.id)).slice(0, 3);
}

// Only recycle a digit when its previous item has left the quick bar.
export function pocketKeys(actions, bindings) {
  const pockets = Object.values(actions).filter(a => a.itemId);
  const present = new Set(pockets.map(a => a.itemId));
  for (const id of bindings.keys()) if (!present.has(id)) bindings.delete(id);
  const used = new Set(bindings.values());
  const free = [..."34567890"].filter(key => !used.has(key));
  for (const action of pockets) {
    if (!bindings.has(action.itemId) && free.length) bindings.set(action.itemId, free.shift());
    action.key = bindings.get(action.itemId);
  }
}

export function actionEffect(quick, op, id, slot) {
  const item = quick?.equipment?.items.find(i => i.id === id);
  if (op === "drink") {
    const ml = Math.min(quick?.sipMl, item?.waterMl);
    return ml > 0 ? `${Math.round(ml)} ml bus` : "Gorgée prise";
  }
  if (op === "eat") {
    const g = quick?.portions?.find(p => p.id === id)?.g;
    return g ? `${g} g de glucides · Digestion` : "Portion consommée";
  }
  if (op === "move" && item?.kind === "poles")
    return slot === "hand" ? "Tu sors tes bâtons." : "Tu ranges tes bâtons.";
  if (op === "move" && item?.kind === "crampons")
    return slot === "worn" ? "Crampons chaussés" : "Crampons retirés";
}

// A stowed portion can join an existing stack while another stays in hand.
export function storedQuantity(gear, { id, slot }) {
  const item = gear.items.find(i => i.id === id);
  if (item?.portions) return item.portions.find(p => p.slot === slot)?.qty ?? 0;
  return item?.slot === slot ? item.qty : 0;
}

export function mountHands(row, command, refresh, openPack) {
  const cells = row.querySelector(".rh-cells");
  const menu = document.createElement("dialog");
  menu.id = "rh-tools-choice";
  menu.setAttribute("aria-labelledby", "rh-choice-title");
  document.body.append(menu);
  installActionHints(menu);
  let quick, gear, slots, signature, locked, timer, ignoreClick;
  let pending, last, press, strip;
  let origins = {};
  function remember(id) {
    const item = gear.items.find(i => i.id === id);
    if (!["poles", "axe", "rope"].includes(item?.kind)) return;
    last = { id, index: gear.hands.indexOf(id), both: gear.hands.every(h => h === id) };
  }

  // The HUD receives busy from game time. Never use a wall clock timer to
  // consume an item, and never retry a rejected command.
  function advance() {
    const { moves, gesture } = pending;
    const step = moves.shift();
    try {
      pending.refill?.verify();
      if (step) {
        if (!gear.hands.includes(step.id)) throw new Error("Équipement modifié.");
        const before = storedQuantity(gear, step);
        command("move", { id: step.id, slot: step.slot });
        remember(step.id);
        pending.previous = { ...step, before };
      } else {
        pending = null;
        command(gesture.op, gesture);
      }
    } catch (error) {
      pending = null;
      return refresh(error.message);
    }
    refresh(step ? "Rangement en cours" : actionEffect(quick, gesture.op, gesture.id, gesture.slot));
  }

  function offer(anchor, gesture, title, verb, reason, onConfirm) {
    if (!gear || locked || pending || menu.open || gear.handActivity) return false;
    let moves, refill;
    try {
      moves = command("hand-plan", { gesture }).moves;
      if (gesture.op === "fill") refill = refillPlan(command);
    } catch { return false; }
    if (!moves?.length) {
      const tool = slots.find(s => sides.includes(s.key) && s.item && !s.fixed)?.item;
      if (!tool || onConfirm) return false;
      store(tool, true);
      return true;
    }
    const tools = moves.map(m => gear.items.find(i => i.id === m.id));
    if (tools.some(i => !i)) return false;
    const seconds = moves.reduce((n, m) => n + m.seconds, 0);
    const single = tools.length === 1 && tools[0];
    const what = single && ({ poles: "les bâtons", rope: "la corde", axe: "le piolet" })[single.kind];
    const label = "Ranger " + (what || (single ? "l’objet" : "les deux objets")) + " et " + verb;
    const signature = gear.hands.join("|");
    if (gesture.op === "drink" && gear.items.find(i => i.id === gesture.id)?.untreated)
      title += " · Risque de nausée";
    if (refill?.impact) reason += " " + refill.impact.lines.join(" ");
    menu.innerHTML = '<header><strong id="rh-choice-title">' + esc(title) + '</strong></header>' +
      '<p>' + esc(reason + (seconds ? " Rangement · " + seconds + " s" : "")) + '</p>' +
      '<button class="rh-confirm">' + tools.map(art).join("") + esc(label) + '</button><button>Annuler</button>';
    if (!what) menu.querySelector("p").textContent += " · " + tools.map(i => i.name).join(" + ");
    if (refill?.impact) menu.lastElementChild.autofocus = true;
    menu.lastElementChild.onclick = () => menu.close();
    menu.querySelector(".rh-confirm").onclick = () => {
      menu.close();
      if (!gear || locked || gear.handActivity || gear.hands.join("|") !== signature) return refresh("Action indisponible.");
      onConfirm?.();
      pending = { moves, gesture, refill };
      advance();
    };
    present(anchor);
    return true;
  }

  function run(op, data) {
    if (locked) return;
    try {
      command(op, data);
      if (op === "move" && data.slot === "hand" && data.side) {
        if (!data.fromSlot && gear.hands.includes(data.id)) {
          [origins.left, origins.right] = [origins.right, origins.left];
        } else {
          const slot = data.fromSlot || gear.items.find(i => i.id === data.id)?.slot;
          origins[data.side] = { id: data.id, slot };
        }
      }
      if (op === "move" && data.slot !== "hand" && gear.hands.includes(data.id)) remember(data.id);
      menu.close();
      refresh(actionEffect(quick, op, data?.id, data?.slot));
    } catch (error) {
      menu.close();
      refresh(error.message);
    }
  }

  function store(item, adviceOnly = false) {
    let stock, moves;
    try {
      stock = command("info", { view: "pack" }).pack.items;
      moves = stock.find(i => i.id === item.id)?.moves || [];
    } catch (error) {
      menu.close();
      return refresh(error.message);
    }
    const storage = ["strap", "pocket", "bag"].map(slot => moves.find(m => m.slot === slot)).filter(Boolean);
    const dest = storage.find(m => !m.error);
    if (!dest) {
      menu.close();
      const anchor = cells.querySelector('[data-cell="' + slots.find(s => s.item?.id === item.id)?.key + '"]');
      if (!anchor) return openPack(item.id);
      return choose(anchor, anchor.dataset.cell, null, { stock, moves });
    }
    if (adviceOnly) return refresh("Rangement indisponible.");
    run("move", { id: item.id, slot: dest.slot });
  }

  function toolTitle(key, item) {
    if (key !== "lamp") return labels[key];
    const mode = gear.light ? " · " + modes[gear.light] : "";
    return labels[key] + mode + " · " + item.chargePct + " % · " + Math.ceil(item.remainingS / 60) + " min" + (gear.light ? "" : " en éco");
  }

  function choose(anchor, key, pocket, full) {
    clearTimeout(timer);
    if (locked || menu.open) return;
    renderChoices(anchor, key, pocket, full);
  }

  function renderChoices(anchor, key, pocket, full) {
    const hand = sides.includes(key);
    const item = pocket || slots.find(slot => slot.key === key)?.item;
    const title = full ? "Ranger · " + esc(item.name) : pocket ? esc(item.name) :
      hand ? "Main " + labels[key].toLowerCase() : toolTitle(key, item);
    menu.innerHTML = `<header><strong id="rh-choice-title">${title}</strong><button aria-label="Fermer">×</button></header>`;
    if (!hand && !full && !pocket) menu.querySelector("header").dataset.equipment = key;
    menu.querySelector("button").onclick = () => menu.close();
    function option(label, tool, action, reason) {
      const button = document.createElement("button");
      button.innerHTML = (tool ? art(tool) : "") + esc(label);
      if (reason) {
        button.disabled = true;
        menu.insertAdjacentHTML("beforeend", unavailable(button.outerHTML, reason, label));
        return;
      }
      button.onclick = action;
      menu.append(button);
    }
    if (full) {
      const bag = full.moves.find(m => m.slot === "bag");
      const info = document.createElement("p");
      info.textContent = bag?.excessMl ? "À libérer · " + bag.excessMl + " ml" : bag?.error || "Aucun rangement disponible.";
      menu.append(info);
      for (const { tool, dest, label } of storageOptions(full.stock, item)) {
        option(tool.name + " → " + label, tool, () => run("move", { id: tool.id, slot: dest }));
      }
      option("Gérer le sac", null, () => { menu.close(); openPack(item.id); });
    } else if (pocket) {
      let stock;
      try {
        stock = pocketStock(command("info", { view: "pack" }).pack, item);
      } catch (error) { return refresh(error.message); }
      if (!stock) return;
      const info = document.createElement("p");
      info.textContent = [stock.drinkName, stock.waterMl ? stock.waterMl + " ml" : "",
        stock.untreated ? "Risque de nausée" : "", stock.massG ? stock.massG + " g" : ""].filter(Boolean).join(" · ");
      if (info.textContent) menu.append(info);
      const canMove = slot => stock.moves.some(m => m.slot === slot && !m.error);
      const handMove = stock.moves.find(m => m.slot === "hand");
      const data = stock.fromSlot ? { id: item.id, fromSlot: stock.fromSlot } : { id: item.id };
      if (item.kind === "poles") {
        if (handMove) option("Sortir les bâtons", item, () => run("move", { ...data, slot: "hand" }),
          handDestinationError(gear, stock) || handMove.error);
        if (canMove("strap")) option("Ranger sur la fixation", item, () => run("move", { ...data, slot: "strap" }), stock.moveError);
      } else if (handMove) {
        for (const side of sides) option("Main " + labels[side].toLowerCase(), item,
          () => run("move", { ...data, slot: "hand", side }), handDestinationError(gear, stock, side) || handMove.error);
      }
      if (canMove("bag"))
        option("Ranger dans le sac", item, () => run("move", { ...data, slot: "bag" }), stock.moveError);
      option("Fiche de l’objet", null, () => { menu.close(); openPack(item.id); });
    } else if (hand) {
      for (const tool of gear.items) {
        if (!tool.slots.includes("hand") || tool.id === item?.id) continue;
        if (tool.slot !== "hand" && item) continue;
        const suffix = tool.slot === "hand" ? " · Changer de main" :
          bothHands(tool) ? " · 2 mains" : "";
        option(tool.name + suffix, tool, () => run("move", { id: tool.id, slot: "hand", side: key }),
          handDestinationError(gear, tool, key));
      }
      if (item) option("Ranger · " + item.name, item, () => store(item));
      if (menu.children.length === 1) menu.insertAdjacentHTML("beforeend", "<p>Aucun objet à prendre en main.</p>");
    } else if (key === "lamp" && item.slot === "worn") {
      modes.forEach((name, mode) => option(mode ? name : "Éteindre", null,
        () => run("light", { mode }), lampError(gear, item, mode) || (gear.light === mode && "Mode déjà sélectionné.")));
      option("Ranger", item, () => store(item), lampError(gear, item, 0));
    } else {
      if (key === "crampons") menu.insertAdjacentHTML("beforeend", `<p>${esc(item.name)}</p>`);
      option(item.slot === "worn" ? "Retirer" : key === "lamp" ? "Allumer" : "Chausser", item, () => activate(key),
        key === "lamp" ? lampError(gear, item, 2) : item.moveError || item.handError);
    }
    present(anchor);
  }

  function present(anchor) {
    draw(menu, gear);
    if (!menu.open) menu.showModal();
    else menu.querySelector("button").focus();
    const box = anchor.getBoundingClientRect();
    const x = box.left + (box.width - menu.offsetWidth) / 2;
    menu.style.left = Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, x)) + "px";
    menu.style.top = Math.max(8, box.top - menu.offsetHeight - 8) + "px";
  }
  menu.onpointerdown = e => { if (e.target === menu) menu.close(); };

  function activate(key) {
    const item = slots.find(slot => slot.key === key)?.item;
    if (!item) return;
    if (item.slot !== "worn") run("move", { id: item.id, slot: "worn", switchOn: key === "lamp" });
    else if (key === "lamp") run("light", { mode: gear.light ? 0 : 2 });
    else store(item);
  }

  cells.onclick = e => {
    const button = e.target.closest("[data-cell]");
    if (!button || locked || (ignoreClick && e.detail)) return;
    const key = button.dataset.cell;
    const slot = slots.find(s => s.key === key);
    if (key === "lamp" && !gear.light && slot.item.chargePct === 0)
      return refresh(slot.blocked);
    if (slot.blocked) {
      const worn = slot.item.slot === "worn";
      const lamp = key === "lamp";
      const gesture = lamp && worn ? { op: "light", mode: gear.light ? 0 : 2 }
        : { op: "move", id: slot.item.id, slot: worn ? "bag" : "worn", switchOn: lamp };
      const verb = lamp ? gear.light ? "éteindre" : "allumer" : worn ? "retirer les crampons" : "chausser les crampons";
      if (!offer(button, gesture, slot.item.name, verb, slot.blocked)) refresh(slot.blocked);
      return;
    }
    if (slot.retake) return run("move", { id: slot.retake.id, slot: "hand", side: key });
    if (!sides.includes(key)) return activate(key);
    const { op, item } = slots.find(slot => slot.key === key);
    if (["poles", "axe", "rope"].includes(item?.kind)) return store(item);
    if (op === "pack") return openPack();
    if (op) return run(op, { id: item.id });
    choose(button, key);
  };
  cells.oncontextmenu = e => {
    const button = e.target.closest("[data-cell]");
    if (!button || button.disabled) return;
    e.preventDefault();
    if (press?.preview) return;
    choose(button, button.dataset.cell);
  };
  cells.onpointerdown = e => {
    ignoreClick = false;
    const button = e.target.closest("[data-cell]");
    if (!button || button.disabled || locked || !e.isPrimary || e.button !== 0) return;
    const key = button.dataset.cell;
    if (!sides.includes(key)) {
      timer = setTimeout(() => { ignoreClick = true; choose(button, key); }, 500);
      return;
    }
    const id = gear.hands[sides.indexOf(key)];
    if (!id && button.hasAttribute("data-retake")) {
      timer = setTimeout(() => { ignoreClick = true; choose(button, key); }, 500);
      return;
    }
    if (id && !pending) startPress(e, button, id, key);
  };
  function startPress(e, button, id, side) {
    e.stopPropagation();
    button.setPointerCapture(e.pointerId);
    press = { button, id, side, pointer: e.pointerId, x: e.clientX, y: e.clientY };
  }
  function cancel() {
    clearTimeout(timer);
    // Pointer capture can still send a click to the source after a scroll,
    // Escape or focus loss, even before the drag crossed its threshold.
    if (press) ignoreClick = true;
    press?.preview?.remove();
    press = null;
  }
  for (const type of ["pointerup", "pointercancel", "pointerleave"])
    cells.addEventListener(type, () => clearTimeout(timer));
  return {
    menu, cancel, offer,
    togglePoles(item) {
      if (locked || pending || gear.handActivity) return;
      if (item.slot === "hand") return store(item);
      run("move", { id: item.id, slot: "hand" });
    },
    reset() { cancel(); pending = last = null; origins = {}; menu.close(); },
    inspect(anchor, id) {
      const item = gear?.items.find(i => i.id === id);
      if (item) choose(anchor, "pocket", item);
    },
    bindPockets(pockets) {
      strip = pockets;
      strip.addEventListener("wheel", e => {
        if (press && !press.preview) cancel();
        if (e.ctrlKey || e.shiftKey || e.deltaX || strip.scrollWidth <= strip.clientWidth) return;
        e.preventDefault();
        e.stopPropagation();
        strip.scrollLeft += e.deltaY * (e.deltaMode ? 48 : 1);
      }, { passive: false });
      const show = button => {
        if (button.isConnected) this.inspect(button, button.querySelector("canvas").dataset.tool);
      };
      strip.addEventListener("pointerdown", e => {
        const button = e.target.closest("button");
        if (!e.isPrimary || e.button !== 0) return;
        ignoreClick = false;
        const id = button?.querySelector("canvas")?.dataset.tool;
        if (!id || button.disabled || locked || pending) return;
        startPress(e, button, id);
        timer = setTimeout(() => { cancel(); show(button); }, 500);
      });
      function move(e) {
        if (e.pointerId !== press?.pointer) return;
        if (!press.preview) {
          const dx = e.clientX - press.x, dy = e.clientY - press.y;
          if (Math.hypot(dx, dy) < 7) return;
          clearTimeout(timer);
          ignoreClick = true;
          // On wide screens a straight line to the far hand can be almost
          // horizontal. Allow a rise of half a button across the whole strip.
          if (!press.side && e.pointerType === "touch" && strip.scrollWidth > strip.clientWidth) {
            const slope = Math.min(.22, press.button.clientHeight / (2 * strip.clientWidth));
            if (-dy < Math.abs(dx) * slope) return cancel();
          }
          const item = gear.items.find(i => i.id === press.id);
          if (!item || (!press.side && !press.button.hasAttribute("data-portable")) || menu.open) return cancel();
          try {
            const pack = command("info", { view: "pack" }).pack;
            const stock = press.side
              ? storageItems(pack).find(i => i.id === item.id && i.slot === "hand" && i.qty)
              : pocketStock(pack, item);
            if (!stock || pack.busyS) return cancel();
            const origin = origins[press.side];
            press.preview = handDropPreview(press.button, stock, pack, cells, strip,
              origin?.id === item.id ? origin.slot : undefined);
          } catch (error) {
            cancel();
            return refresh(error.message);
          }
        }
        press.preview.move(e);
      }
      function release(e) {
        if (e.pointerId !== press?.pointer) return;
        if (!press.preview) {
          clearTimeout(timer);
          press = null;
          return;
        }
        const action = press.preview.move(e);
        cancel();
        if (!action || locked || pending || gear.handActivity || menu.open) return;
        if (action.error) return refresh(action.error);
        run(action.op, action.data);
      }
      for (const area of [cells, strip]) {
        area.addEventListener("pointermove", move);
        area.addEventListener("pointerup", release);
        area.addEventListener("touchmove", e => {
          if (press?.preview && e.cancelable) e.preventDefault();
        }, { passive: false });
        for (const type of ["pointercancel", "lostpointercapture"])
          area.addEventListener(type, e => { if (e.pointerId === press?.pointer) cancel(); });
      }
      strip.addEventListener("scroll", () => { if (press && !press.side && !press.preview) cancel(); });
      window.addEventListener("blur", cancel);
      window.addEventListener("keydown", e => {
        if (!press || e.key !== "Escape") return;
        e.preventDefault();
        e.stopImmediatePropagation();
        cancel();
      }, true);
      strip.addEventListener("contextmenu", e => {
        const button = e.target.closest("button");
        if (!button?.querySelector("canvas")) return;
        e.preventDefault();
        if (!press?.preview) { cancel(); show(button); }
      });
      strip.addEventListener("click", e => {
        if (ignoreClick && e.detail) { e.preventDefault(); e.stopPropagation(); }
      }, true);
    },
    shortcut(index, repeat) {
      const button = cells.querySelector('[data-cell="' + keys[index] + '"]');
      if (!button?.getClientRects().length) return false;
      if (!repeat) button.click();
      return true;
    },
    paint(state) {
      quick = state.quick;
      gear = state.adventure && quick?.equipment;
      row.hidden = !gear;
      locked = !gear || state.quick.busy || state.paused;
      strip.toggleAttribute("data-stow", !!gear && !gear.handActivity && gear.hands.some(Boolean));
      if (press && (locked || pending || state.finished || state.journal?.incident ||
          !press.button.isConnected || (press.preview && gear.handActivity))) cancel();
      if (!gear || state.journal?.distress) { pending = null; if (menu.open) menu.close(); return; }
      if (!locked) sides.forEach((side, i) => {
        if (origins[side]?.id !== gear.hands[i]) delete origins[side];
      });
      if (pending) {
        if (state.paused || gear.handActivity || state.finished || state.journal?.incident) pending = null;
        else if (!locked) {
          const prev = pending.previous;
          if (prev && storedQuantity(gear, prev) > prev.before) {
            const sequence = pending;
            queueMicrotask(() => {
              if (sequence === pending && pending.previous === prev && !locked) advance();
            });
          } else pending = null;
        }
      }
      const previous = slots;
      slots = equipmentSlots(gear, state.quick.portions);
      if (last && !gear.handActivity && !gear.hands[last.index] && (!last.both || !gear.hands.some(Boolean))) {
        const tool = gear.items.find(i => i.id === last.id && i.slot !== "hand");
        if (tool) Object.assign(slots[last.index], { retake: tool, text: "Reprendre" });
      }
      const next = JSON.stringify(slots.map(s => [s.key, s.fixed, s.retake?.id, s.blocked, s.item?.id, s.text, s.warning, s.item?.chargePct]));
      if (signature !== next) {
        if (press?.preview) cancel();
        signature = next;
        cells.innerHTML = slots.map(({ key, item, active, text, warning, blocked, fixed, retake }) => {
          const stow = !gear.handActivity && ["poles", "axe", "rope"].includes(item?.kind);
          const label = [...new Set([labels[key], (item || retake)?.name, text, warning, blocked, stow && "Ranger"].filter(Boolean))].join(" · ");
          const index = keys.indexOf(key) + 1;
          const detail = key === "lamp" ? " " + item.chargePct + "%" : "";
          const shortcut = index <= 2 ? String(index) : "Shift+" + index;
          const hint = index <= 2 ? index : "Maj + " + index;
          return `<button data-cell="${key}" ${fixed ? "data-terrain" : retake ? "data-retake" : ""} ${blocked ? 'data-hand-lock' : ""} aria-label="${esc(label + detail)}" aria-keyshortcuts="${shortcut}" title="${esc(label)} · ${hint}" ${active ? "data-active" : ""}>
            ${art(item || retake)}<span>${index <= 2 ? index + " · " : ""}${labels[key]}</span>${warning ? `<strong>${warning}</strong>` : ""}<b>${esc(text)}<small>${detail}</small></b></button>`;
        }).join("");
        draw(cells, gear);
        // Refresh an open tool menu without replacing a stowing confirmation.
        const key = menu.open && menu.querySelector("header")?.dataset.equipment;
        if (key) {
          const before = previous.find(s => s.key === key);
          const current = slots.find(s => s.key === key);
          if (locked || !current || current.item.id !== before?.item.id) menu.close();
          else if (current.blocked !== before.blocked || current.text !== before.text)
            renderChoices(cells.querySelector(`[data-cell="${key}"]`), key);
          else if (key === "lamp") menu.querySelector("strong").textContent = toolTitle(key, current.item);
        }
      }
      for (const button of cells.children) {
        const key = button.dataset.cell;
        const disabled = locked || (gear.handActivity && sides.includes(key));
        if (button.disabled !== !!disabled) button.disabled = !!disabled;
        const needed = key === "lamp" ? state.daylightS === 0 : key === "crampons" && state.quick.glacier;
        button.toggleAttribute("data-need", !!needed && !button.hasAttribute("data-active"));
      }
    },
  };
}

// The first page sits at the right edge. Pull right to reveal the next one.
export function pageAfterSwipe(index, dx, dy = 0) {
  if (Math.abs(dx) <= Math.abs(dy)) return index;
  return Math.max(0, Math.min(3, index + (Math.abs(dx) >= 32 ? Math.sign(dx) : 0)));
}

export function mobileActions(root, cancelHold) {
  const find = selector => root.querySelector(selector);
  const strip = find("#rh-sheet-body");
  const stats = find(".rh-stats"), controls = find(".rh-controls"), trip = find("#rh-field");
  const effort = find(".rh-effort"), details = find("#rh-stats-info");
  const pages = [stats, controls, trip, find("#rh-outlook")];
  const dots = document.createElement("div");
  dots.id = "rh-dots";
  dots.setAttribute("role", "group");
  dots.setAttribute("aria-label", "Vues de marche");
  let current;
  const views = [
    ["state", "État", "État et effort", "M2 12h5l3-8 4 16 3-8h5"],
    ["gear", "Actions", "Actions et équipement", "M4 8h16v13H4z M8 8V4h8v4 M8 14h8"],
    ["activity", "Activité", "Activité et guidage", "M5 22V3l14 4-14 5"],
    ["terrain", "Terrain", "Vue terrain", "M2 20 9 5l4 8 3-5 6 12z"],
  ];
  views.forEach(([key, title, label, path], index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.dataset.page = key;
    button.title = label;
    button.innerHTML = `<svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="${path}"/></svg>${title}`;
    button.onclick = () => show(index);
    dots.append(button);
  });
  // Keep the next swipe over the sheet even when the hands need less space.
  let settle;
  function show(index, swipe = false) {
    if (index === current) return;
    document.getElementById("viewport").toggleAttribute("data-sheet", index !== 3);
    const height = swipe ? strip.clientHeight : 0;
    settle?.cancel();
    current = index;
    pages.forEach((page, i) => {
      page.toggleAttribute("data-inactive", i !== index);
      page.inert = i !== index;
      dots.children[i].setAttribute("aria-current", String(i === index));
    });
    strip.scrollTop = 0;
    if (height > strip.clientHeight) {
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      settle = strip.animate([{ minHeight: height + "px" }, { minHeight: strip.clientHeight + "px" }], {
        fill: "backwards", easing: "ease-in-out", duration: reduce ? 0 : 240,
        delay: index === 1 ? 650 : 0,
      });
    }
  }
  function drag(e) {
    if (!e.isPrimary || e.button !== 0 || e.target.closest("input,select")) return;
    const pockets = e.target.closest("#rh-slots");
    if (pockets && pockets.scrollWidth > pockets.clientWidth) return;
    const start = pages[current];
    trackPanelDrag(e, () => {
      cancelHold();
      if (settle?.playState === "running") settle.pause();
      strip.setPointerCapture(e.pointerId);
    }, (dx, dy) => {
      // A fingertip can drift vertically in the first few pixels.
      start.style.translate = Math.abs(dx) > Math.abs(dy) ? dx * .45 + "px" : "";
    }, end => {
      start.style.translate = "";
      if (settle?.playState === "paused") settle.play();
      if (end.type !== "pointerup") return;
      const dx = end.clientX - e.clientX, dy = end.clientY - e.clientY;
      const next = pageAfterSwipe(current, dx, dy);
      if (next === current) return;
      show(next, true);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        pages[next].animate([{ translate: -Math.sign(dx) * 55 + "px 0" }, { translate: "none" }], { duration: 160, easing: "ease-out" });
    });
  }
  return {
    show,
    get current() { return current; },
    mount() {
      stats.append(effort);
      trip.append(details);
      strip.append(trip);
      strip.before(dots);
      strip.addEventListener("pointerdown", drag);
      show(0);
    },
    unmount() {
      settle?.cancel();
      strip.removeEventListener("pointerdown", drag);
      current = undefined;
      dots.remove();
      for (const page of pages) {
        page.removeAttribute("data-inactive");
        page.inert = false;
      }
      controls.prepend(effort);
      root.append(details, trip);
    },
  };
}

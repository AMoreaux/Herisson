import { esc } from "./course.js";
import { storageLabels } from "./adventure-drag.js";
import { trackPanelDrag } from "./hud-layout.js";

const sides = ["left", "right"];
const keys = [...sides, "lamp", "crampons"];
const labels = { left: "Gauche", right: "Droite", lamp: "Frontale", crampons: "Crampons" };
const modes = ["Éteinte", "Éco", "Standard", "Puissant"];
const names = { axe: "Piolet", poles: "Bâtons", bottle: "Gourde", rope: "Corde", food: "Ration", care: "Soin", battery: "Pile" };
const empty = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M7 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-13 4l-4-7q1-3 5 1Z"/></svg>';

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
      return portion ? { ...slot, op: "eat", text: "Manger ×" + portion.count }
        : { ...slot, op: "pack", text: "Préparer" };
    }
    return { ...slot, text: names[item.kind] || item.name };
  });
  for (const key of ["lamp", "crampons"]) {
    const item = gear.items.find(i => i.kind === key && i.slot === "worn") || gear.items.find(i => i.kind === key);
    if (!item) continue;
    const worn = item.slot === "worn";
    const lamp = key === "lamp";
    const text = lamp ? (worn ? modes[gear.light] : "Allumer") : worn ? "Chaussés" : "Rangés";
    const blocked = item.handError;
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

export function mountHands(row, command, refresh, openPack) {
  const cells = row.querySelector(".rh-cells");
  const menu = document.createElement("dialog");
  menu.id = "rh-tools-choice";
  menu.setAttribute("aria-labelledby", "rh-choice-title");
  document.body.append(menu);
  let gear, slots, signature, locked, timer, ignoreClick;
  function run(op, data) {
    if (locked) return;
    try {
      command(op, data);
      menu.close();
      const feedback = { drink: "Gorgée prise · absorption en cours", eat: "Portion consommée · digestion en cours" };
      refresh(feedback[op]);
    } catch (error) {
      menu.close();
      refresh(error.message);
    }
  }

  function store(item) {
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
    run("move", { id: item.id, slot: dest.slot });
  }

  function choose(anchor, key, pocket, full) {
    clearTimeout(timer);
    if (locked || menu.open) return;
    const hand = sides.includes(key);
    const item = pocket || slots.find(slot => slot.key === key)?.item;
    let title = full ? "Ranger · " + esc(item.name) : pocket ? esc(item.name) : hand ? "Main " + labels[key].toLowerCase() : labels[key];
    if (key === "lamp") title += " · " + item.chargePct + " % · " + Math.ceil(item.remainingS / 60) + " min" + (gear.light ? "" : " en éco");
    menu.innerHTML = `<header><strong id="rh-choice-title">${title}</strong><button aria-label="Fermer">×</button></header>`;
    menu.querySelector("button").onclick = () => menu.close();
    function option(label, tool, action, disabled = false) {
      const button = document.createElement("button");
      button.innerHTML = (tool ? art(tool) : "") + esc(label);
      button.disabled = disabled;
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
        stock = command("info", { view: "pack" }).pack.items.find(i => i.id === item.id && i.qty);
      } catch (error) { return refresh(error.message); }
      if (!stock) return;
      const info = document.createElement("p");
      info.textContent = [stock.drinkName, stock.waterMl ? stock.waterMl + " ml" : "",
        stock.untreated ? "Risque de nausée" : "", stock.massG ? stock.massG + " g" : ""].filter(Boolean).join(" · ");
      if (info.textContent) menu.append(info);
      if (stock.moves.some(m => m.slot === "hand" && !m.error)) {
        sides.forEach((side, i) => {
          if (!gear.handActivity && !gear.hands[i] && (stock.qty === 1 || (stock.qty === 2 && !gear.hands.some(Boolean)))) option("Main " + labels[side].toLowerCase(), item,
            () => run("move", { id: item.id, slot: "hand", side }));
        });
      }
      if (!gear.handActivity && stock.moves.some(m => m.slot === "bag" && !m.error))
        option("Ranger dans le sac", item, () => run("move", { id: item.id, slot: "bag" }));
      option("Fiche de l’objet", null, () => { menu.close(); openPack(item.id); });
    } else if (hand) {
      for (const tool of gear.items) {
        if (!tool.slots.includes("hand") || tool.id === item?.id) continue;
        const both = ["poles", "rope"].includes(tool.kind) || tool.qty === 2;
        if (tool.slot !== "hand" && (item || (both && gear.hands.some(Boolean)))) continue;
        const suffix = tool.slot === "hand" ? " · Changer de main" :
          both ? " · 2 mains" : "";
        option(tool.name + suffix, tool, () => run("move", { id: tool.id, slot: "hand", side: key }), tool.qty > 2);
      }
      if (item) option("Ranger · " + item.name, item, () => store(item));
      if (menu.children.length === 1) menu.insertAdjacentHTML("beforeend", "<p>Aucun objet à prendre en main.</p>");
    } else if (key === "lamp" && item.slot === "worn") {
      modes.forEach((name, mode) => option(mode ? name : "Éteindre", null,
        () => run("light", { mode }), gear.light === mode || !!mode && !item.chargePct));
      option("Ranger", item, () => store(item));
    } else {
      if (key === "crampons") menu.insertAdjacentHTML("beforeend", `<p>${esc(item.name)}</p>`);
      option(item.slot === "worn" ? "Retirer" : key === "lamp" ? "Allumer" : "Chausser", item, () => activate(key));
    }
    draw(menu, gear);
    menu.showModal();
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
    if (button.ariaDisabled === "true") return refresh(slots.find(slot => slot.key === key).blocked);
    if (!sides.includes(key)) return activate(key);
    const { op, item } = slots.find(slot => slot.key === key);
    if (["poles", "axe", "rope"].includes(item?.kind)) return store(item);
    if (op === "pack") return openPack();
    if (op) return run(op, { id: item.id });
    choose(button, key);
  };
  cells.oncontextmenu = e => {
    const button = e.target.closest("[data-cell]");
    if (!button || button.disabled || button.ariaDisabled === "true") return;
    e.preventDefault();
    choose(button, button.dataset.cell);
  };
  cells.onpointerdown = e => {
    ignoreClick = false;
    const button = e.target.closest("[data-cell]");
    if (!button || button.disabled || button.ariaDisabled === "true" || locked || !e.isPrimary || e.button !== 0) return;
    const key = button.dataset.cell;
    if (!sides.includes(key)) {
      timer = setTimeout(() => { ignoreClick = true; choose(button, key); }, 500);
      return;
    }
    const id = gear.hands[sides.indexOf(key)];
    if (!id || gear.hands[0] === gear.hands[1]) return;
    e.stopPropagation();
    const other = cells.querySelector('[data-cell="' + sides[1 - sides.indexOf(key)] + '"]');
    trackPanelDrag(e, () => {
      button.setPointerCapture(e.pointerId);
      ignoreClick = true;
    }, (dx, dy) => {
      const target = document.elementFromPoint(e.clientX + dx, e.clientY + dy);
      other.toggleAttribute("data-drop", other.contains(target));
      button.querySelector("canvas").style.translate = dx + "px " + dy + "px";
    }, event => {
      button.querySelector("canvas").style.translate = "";
      const drop = other.hasAttribute("data-drop");
      other.removeAttribute("data-drop");
      if (drop && event.type === "pointerup") run("move", { id, slot: "hand", side: other.dataset.cell });
    });
  };
  const cancel = () => clearTimeout(timer);
  for (const type of ["pointerup", "pointercancel", "pointerleave"]) cells.addEventListener(type, cancel);
  return {
    menu, cancel,
    inspect(anchor, id) {
      const item = gear?.items.find(i => i.id === id);
      if (item) choose(anchor, "pocket", item);
    },
    bindPockets(strip) {
      strip.addEventListener("wheel", e => {
        if (e.ctrlKey || e.shiftKey || e.deltaX || strip.scrollWidth <= strip.clientWidth) return;
        e.preventDefault();
        e.stopPropagation();
        strip.scrollLeft += e.deltaY * (e.deltaMode ? 48 : 1);
      }, { passive: false });
      const show = button => {
        if (button.isConnected) this.inspect(button, button.querySelector("canvas").dataset.tool);
      };
      let suppress = false;
      strip.addEventListener("pointerdown", e => {
        suppress = false;
        const button = e.target.closest("button");
        if (!button?.querySelector("canvas") || !e.isPrimary || e.button !== 0) return;
        timer = setTimeout(() => { suppress = true; show(button); }, 500);
      });
      for (const type of ["pointerup", "pointercancel", "pointerleave", "scroll"]) strip.addEventListener(type, cancel);
      strip.addEventListener("contextmenu", e => {
        const button = e.target.closest("button");
        if (!button?.querySelector("canvas")) return;
        e.preventDefault();
        show(button);
      });
      strip.addEventListener("click", e => {
        if (suppress && e.detail) { e.preventDefault(); e.stopPropagation(); }
      }, true);
    },
    shortcut(index, repeat) {
      const button = cells.querySelector('[data-cell="' + keys[index] + '"]');
      if (!button?.getClientRects().length) return false;
      if (!repeat) button.click();
      return true;
    },
    paint(state) {
      gear = state.adventure && state.quick?.equipment;
      row.hidden = !gear;
      locked = !gear || state.quick.busy || state.paused;
      if (!gear) { if (menu.open) menu.close(); return; }
      slots = equipmentSlots(gear, state.quick.portions);
      const next = JSON.stringify(slots.map(s => [s.key, s.fixed, s.blocked, s.item?.id, s.text, s.warning, s.item?.chargePct]));
      if (signature !== next) {
        signature = next;
        cells.innerHTML = slots.map(({ key, item, active, text, warning, blocked }) => {
          const stow = !gear.handActivity && ["poles", "axe", "rope"].includes(item?.kind);
          const label = [...new Set([labels[key], item?.name, text, warning, blocked, stow && "Ranger"].filter(Boolean))].join(" · ");
          const index = keys.indexOf(key) + 1;
          const detail = key === "lamp" ? " " + item.chargePct + "%" : "";
          const shortcut = index <= 2 ? String(index) : "Shift+" + index;
          const hint = index <= 2 ? index : "Maj + " + index;
          return `<button data-cell="${key}" ${blocked ? 'aria-disabled="true"' : ""} aria-label="${esc(label + detail)}" aria-keyshortcuts="${shortcut}" title="${esc(label)} · ${hint}" ${active ? "data-active" : ""}>
            ${art(item)}<span>${index <= 2 ? index + " · " : ""}${labels[key]}</span>${warning ? `<strong>${warning}</strong>` : ""}<b>${esc(text)}<small>${detail}</small></b></button>`;
        }).join("");
        draw(cells, gear);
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
  return Math.max(0, Math.min(2, index + (Math.abs(dx) >= 32 ? Math.sign(dx) : 0)));
}

export function mobileActions(root, cancelHold) {
  const find = selector => root.querySelector(selector);
  const strip = find("#rh-sheet-body");
  const stats = find(".rh-stats"), controls = find(".rh-controls"), trip = find("#rh-field");
  const effort = find(".rh-effort"), details = find("#rh-stats-info");
  const pages = [stats, controls, trip];
  const dots = document.createElement("div");
  dots.id = "rh-dots";
  let current = 0;
  ["État et effort", "Actions et équipement", "Activité et guidage"].forEach((label, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.onclick = () => show(index);
    dots.append(button);
  });
  // Keep the next swipe over the sheet even when the hands need less space.
  let settle;
  function show(index, swipe = false) {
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
      if (!current && Math.abs(dy) > 32 && Math.abs(dy) > Math.abs(dx))
        strip.toggleAttribute("data-compact", dy > 0);
      const next = pageAfterSwipe(current, dx, dy);
      if (next === current) return;
      show(next, true);
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        pages[next].animate([{ translate: -Math.sign(dx) * 55 + "px 0" }, { translate: "none" }], { duration: 160, easing: "ease-out" });
    });
  }
  return {
    show,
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
      strip.removeAttribute("data-compact");
      dots.remove();
      for (const page of pages) {
        page.removeAttribute("data-inactive");
        page.inert = false;
      }
      controls.prepend(effort);
      find("#rh-stats").after(details);
      root.append(trip);
    },
  };
}

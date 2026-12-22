import { esc } from "./course.js";
import { trackPanelDrag } from "./hud-layout.js";

const sides = ["left", "right"];
const keys = [...sides, "lamp", "crampons"];
const labels = { left: "Gauche", right: "Droite", lamp: "Frontale", crampons: "Crampons" };
const modes = ["Éteinte", "Éco", "Standard", "Puissant"];
const names = { axe: "Piolet", poles: "Bâtons", bottle: "Gourde", rope: "Corde", food: "Ration", care: "Soin", battery: "Pile" };
const empty = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M7 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-13 4l-4-7q1-3 5 1Z"/></svg>';

export function equipmentSlots(gear) {
  const slots = sides.map((key, index) => {
    const item = gear.items.find(i => i.id === gear.hands[index]);
    return { key, item, active: !!item, text: item ? names[item.kind] || item.name : "Libre" };
  });
  for (const key of ["lamp", "crampons"]) {
    const item = gear.items.find(i => i.kind === key && i.slot === "worn") || gear.items.find(i => i.kind === key);
    if (!item) continue;
    const worn = item.slot === "worn";
    const lamp = key === "lamp";
    const text = lamp ? (worn ? modes[gear.light] : "Allumer") : worn ? "Chaussés" : "Rangés";
    slots.push({ key, item, active: lamp ? !!gear.light : worn, text });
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

export function mountHands(row, command, refresh) {
  const cells = row.querySelector(".rh-cells");
  const menu = document.createElement("dialog");
  menu.id = "rh-tools-choice";
  menu.setAttribute("aria-labelledby", "rh-choice-title");
  document.body.append(menu);
  let gear, signature, locked, timer, ignoreClick;
  function run(op, data) {
    if (locked) return;
    try {
      command(op, data);
      menu.close();
      refresh();
    } catch (error) {
      menu.close();
      refresh(error.message);
    }
  }

  function store(item) {
    let moves;
    try {
      moves = command("info", { view: "pack" }).pack.items.find(i => i.id === item.id)?.moves || [];
    } catch (error) {
      menu.close();
      return refresh(error.message);
    }
    const storage = ["strap", "pocket", "bag"].map(slot => moves.find(m => m.slot === slot)).filter(Boolean);
    const dest = storage.find(m => !m.error);
    if (!dest) {
      menu.close();
      return refresh(storage[0]?.error || "Pas de place dans le sac.");
    }
    run("move", { id: item.id, slot: dest.slot });
  }

  function choose(anchor, key) {
    clearTimeout(timer);
    if (locked || menu.open) return;
    const hand = sides.includes(key);
    const item = equipmentSlots(gear).find(slot => slot.key === key)?.item;
    let title = hand ? "Main " + labels[key].toLowerCase() : labels[key] || "Boire";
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
    if (hand) {
      for (const tool of gear.items) {
        if (!tool.slots.includes("hand") || tool.id === item?.id) continue;
        const suffix = tool.slot === "hand" ? " · Changer de main" :
          tool.kind === "poles" || tool.qty === 2 ? " · 2 mains" : "";
        option(tool.name + suffix, tool, () => run("move", { id: tool.id, slot: "hand", side: key }), tool.qty > 2);
      }
      if (item) option("Ranger · " + item.name, item, () => store(item));
      if (menu.children.length === 1) menu.insertAdjacentHTML("beforeend", "<p>Aucun objet à prendre en main.</p>");
    } else if (key === "water") {
      // Read the individual flasks only when opening the picker. The next
      // automatic sip may be from a different flask than the selected one.
      let items;
      try {
        items = command("info", { view: "pack" }).pack.items;
      } catch (error) {
        return refresh(error.message);
      }
      for (const bottle of items.filter(i => i.kind === "bottle" && i.qty)) {
        const warning = bottle.untreated ? " · Risque de nausée" : "";
        option(bottle.name + " · " + bottle.waterMl + " ml" + warning, bottle,
          () => run("drink", { id: bottle.id }), !bottle.waterMl);
      }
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
    const item = equipmentSlots(gear).find(slot => slot.key === key)?.item;
    if (!item) return;
    if (item.slot !== "worn") run("move", { id: item.id, slot: "worn", switchOn: key === "lamp" });
    else if (key === "lamp") run("light", { mode: gear.light ? 0 : 2 });
    else store(item);
  }

  cells.onclick = e => {
    const button = e.target.closest("[data-cell]");
    if (!button || locked || (ignoreClick && e.detail)) return;
    const key = button.dataset.cell;
    if (sides.includes(key)) choose(button, key);
    else activate(key);
  };
  cells.oncontextmenu = e => {
    const button = e.target.closest("[data-cell]");
    if (!button) return;
    e.preventDefault();
    choose(button, button.dataset.cell);
  };
  cells.onpointerdown = e => {
    ignoreClick = false;
    const button = e.target.closest("[data-cell]");
    if (!button || locked || !e.isPrimary || e.button !== 0) return;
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
    menu, cancel, choose,
    shortcut(index) {
      const button = cells.querySelector('[data-cell="' + keys[index] + '"]');
      if (!button?.getClientRects().length) return false;
      button.click();
      return true;
    },
    paint(state) {
      gear = state.adventure && state.quick?.equipment;
      row.hidden = !gear;
      locked = !gear || state.quick.busy || state.paused;
      if (!gear) { if (menu.open) menu.close(); return; }
      const slots = equipmentSlots(gear);
      const next = JSON.stringify(slots.map(s => [s.key, s.item?.id, s.text, s.item?.chargePct]));
      if (signature !== next) {
        signature = next;
        cells.innerHTML = slots.map(({ key, item, active, text }) => {
          const label = [...new Set([labels[key], item?.name, text].filter(Boolean))].join(" · ");
          const index = keys.indexOf(key) + 1;
          const detail = key === "lamp" ? " " + item.chargePct + "%" : "";
          return `<button data-cell="${key}" aria-label="${esc(label + detail)}" aria-keyshortcuts="Shift+${index}" title="${esc(label)} · Maj + ${index}" ${active ? "data-active" : ""}>
            ${art(item)}<span>${labels[key]}</span><b>${esc(text)}<small>${detail}</small></b></button>`;
        }).join("");
        draw(cells, gear);
      }
      for (const button of cells.children) {
        if (button.disabled !== locked) button.disabled = locked;
        const key = button.dataset.cell;
        const needed = key === "lamp" ? state.daylightS === 0 : key === "crampons" && state.quick.glacier;
        button.toggleAttribute("data-need", !!needed && !button.hasAttribute("data-active"));
      }
    },
  };
}

// A horizontal gesture changes the active mobile panel. The range and held
// objects retain their own gestures. Vertical drags still move a panel.
export function pageAfterSwipe(index, dx) {
  return Math.max(0, Math.min(2, index + (Math.abs(dx) >= 32 ? -Math.sign(dx) : 0)));
}

export function mobileActions(controls) {
  const tabs = document.createElement("div");
  tabs.id = "rh-pages";
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Commandes");
  const pages = [controls.querySelector("#rh-quick"), controls.querySelector("#rh-hands"), controls.querySelector(".rh-effort")];
  const titles = ["Actions", "Équipement", "Effort"];
  let current = 0, swiped = false;
  function show(index) {
    const delta = index - current;
    current = index;
    tabs.style.setProperty("--page", index);
    pages.forEach((page, i) => {
      page.toggleAttribute("data-inactive", i !== index);
      tabs.children[i].setAttribute("aria-selected", i === index);
      tabs.children[i].tabIndex = i === index ? 0 : -1;
    });
    if (delta && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      pages[index].animate([{ transform: "translateX(" + Math.sign(delta) * 18 + "px)", opacity: .6 }, { transform: "none", opacity: 1 }], { duration: 150 });
  }
  pages.forEach((page, i) => {
    page.id ||= "rh-intensity-page";
    page.dataset.page = i;
    const button = document.createElement("button");
    button.textContent = titles[i];
    button.setAttribute("role", "tab");
    button.id = "rh-tab-" + i;
    button.setAttribute("aria-controls", page.id);
    button.onclick = e => { if (!swiped || !e.detail) show(i); };
    tabs.append(button);
  });
  tabs.onkeydown = e => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    show(e.key === "Home" ? 0 : e.key === "End" ? 2 : (current + (e.key === "ArrowLeft" ? 2 : 1)) % 3);
    tabs.children[current].focus();
  };
  tabs.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    swiped = false;
    trackPanelDrag(e, () => { swiped = true; tabs.setPointerCapture(e.pointerId); }, () => {}, end => {
      if (end.type === "pointerup") show(pageAfterSwipe(current, end.clientX - e.clientX));
    });
  };
  show(0);
  return {
    mount() {
      controls.prepend(tabs);
      pages.forEach((page, i) => {
        page.setAttribute("role", "tabpanel");
        page.setAttribute("aria-labelledby", tabs.children[i].id);
      });
    },
    unmount() {
      tabs.remove();
      for (const page of pages) {
        page.removeAttribute("aria-labelledby");
        if (page.matches(".rh-effort")) page.removeAttribute("role");
        else page.setAttribute("role", "group");
      }
    },
    swipe(dx) { show(pageAfterSwipe(current, dx)); },
  };
}

import {
  products,
  lightingProducts,
  lampModes,
  lampIn,
  defaultLamp,
  maxSpares,
  product,
  productName,
  kitFields,
  kitIssue,
  slot,
  suppliesOf,
  waterCapacity,
  equipment,
  courseStats,
  massLabel,
} from "./race-catalog.js";

const categories = {
  all: "Tout",
  hydratation: "Eau",
  alimentation: "Nutrition",
  vetement: "Vêtements",
  alpinisme: "Matériel",
};
const kinds = {
  base: "Première couche",
  externe: "Veste",
  intermediaire: "Polaire",
  isolante: "Doudoune",
  crampons: "Crampons",
  piolet: "Piolet",
  batons: "Bâtons",
  chaussures: "Chaussures",
  sac: "Sac de trail",
};
// These two generic items are stored as flags in saved plans and by the simulation.
const accessories = [
  { id: "gloves", categorie: "vetement", variante: "Paire de gants de trail" },
  {
    id: "lamp",
    categorie: "alpinisme",
    variante: "Lampe de nuit · Sans éclairage, marche de 20 h à 7 h",
    alias: ["éclairage", "nuit"],
  },
].map((a) => ({ ...a, accessory: true, produit: equipment[a.id].label, masse_g: equipment[a.id].g }));
function catalogue(lighting) {
  return lighting
    ? [...accessories.filter((a) => a.id !== "lamp"), ...lightingProducts, ...products]
    : [...accessories, ...products];
}
const isSpare = (a) => a.categorie === "eclairage" && !a.hours;
const itemName = (a) => (a.accessory ? a.produit : productName(a));
const itemType = (a) => (a.accessory ? a.id : isSpare(a) ? "battery" : (slot(a) ?? a.alimentation?.forme ?? "flask"));
function itemArt(a) {
  const type = itemType(a);
  const icon = ["intermediaire", "isolante", "externe"].includes(type) ? "jacket" : type;
  return `<svg aria-hidden="true" class="rp-art" data-type="${type}" viewBox="0 0 64 64"><use href="assets/race-pack.svg#${icon}"/></svg>`;
}
const emptyPack = `<svg class="rp-empty-pack" role="img" aria-label="Sac de trail vide" viewBox="0 0 300 136"><use href="assets/race-pack.svg#empty"/></svg>`;
const clean = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
const details = (a) =>
  [
    kinds[slot(a)],
    a.hours?.map((h, i) => lampModes[i] + " " + h + " h").join(" · "),
    a.alimentation?.dilution_ml && a.alimentation.dilution_ml + " ml d’eau nécessaires",
    a.alimentation?.cafeine_mg > 0 && a.alimentation.cafeine_mg + " mg de caféine",
    a.alpinisme?.usages.includes("pente_raide") && "Pente raide",
    a.variante,
    a.vetement?.impermeable ? "Imperméable" : a.vetement?.coupe_vent ? "Coupe-vent" : "",
    a.alimentation && a.alimentation.glucides_g + " g de glucides",
  ]
    .filter(Boolean)
    .join(" · ");
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

export const inventoryGroups = { gear: "Matériel", layer: "Vêtements", water: "Hydratation", food: "Alimentation" };

export function inventoryRows(rows, add) {
  return Object.entries(inventoryGroups).map(([key, title]) =>
    `<section class="pack-group"><h3>${title}</h3><div class="rc-slots">${rows[key].join("")}${add(key, title)}</div></section>`
  ).join("");
}

export function foodArt(id) {
  return product(id)?.alimentation?.forme ?? "gel";
}

export function packInventory(bag, activeId, grouped = false) {
  const lamp = lampIn(bag.kit);
  const items = [
    ...bag.kit.map(({ id, qty }) => ({ item: product(id), qty })),
    ...accessories.filter(({ id }) => bag[id] && !(id === "lamp" && lamp)).map((item) => ({ item, qty: 1 })),
  ];
  if (!items.length && !grouped) return { count: 0, html: emptyPack };
  const count = items.reduce((sum, r) => sum + r.qty, 0);
  const selected = (items.find(({ item }) => item.id === activeId) ?? items[0])?.item;
  const tiles = items.map(({ item, qty }) => {
    const label = esc([itemName(item), item.variante, qty + " × " + item.masse_g + " g"].join(" · "));
    const similar = items.some(({ item: other }) => item !== other && itemType(item) === itemType(other));
    const caption = item.hydratation ? item.hydratation.volume_ml + " ml" : item.produit;
    return `<button type="button" class="rp-tile" data-item="${item.id}" aria-pressed="${item === selected}" aria-label="${label}" title="${label}">
        ${itemArt(item)}${qty > 1 ? `<b>×${qty}</b>` : ""}
        ${similar ? `<small>${esc(caption)}</small>` : ""}
      </button>`;
  });
  if (grouped) {
    const rows = { gear: [], layer: [], water: [], food: [] };
    const types = { hydratation: "water", alimentation: "food", vetement: "layer" };
    items.forEach(({item}, i) => rows[types[item.categorie] || "gear"].push(tiles[i]));
    const filters = { gear: "alpinisme", layer: "vetement", water: "hydratation", food: "alimentation" };
    const html = inventoryRows(rows, (key, title) =>
      `<button type="button" data-open-pack="${filters[key]}" aria-label="Ajouter · ${title}"><span>+</span>Ajouter</button>`);
    return { count, html, selected };
  }
  return { count, html: `<div class="rp-slots">${tiles.join("")}</div>`, selected };
}

export function quickKit(kit, mountain) {
  const additions = [
    { id: "salomon-soft-flask-500-42", qty: 2 },
    { id: "maurten-gel-100", qty: mountain ? 6 : 3 },
    { id: mountain ? "arcteryx-beta-sl-jacket-homme" : "patagonia-houdini-homme", qty: 1 },
  ];
  return [...kit, ...additions.filter(a => !kit.some(b => a.id === b.id ||
    (slot(product(a.id)) && slot(product(a.id)) === slot(product(b.id)))))];
}

export function packMarkup(p, course, lighting = false) {
  const packProducts = catalogue(lighting);
  const filters = lighting ? { ...categories, eclairage: "Éclairage" } : categories;
  // Convert the former generic flag when reusing a strategy across rule sets.
  const kit = [...p.kit];
  if (lighting && p.lamp && !lampIn(kit))
    kit.push({ id: defaultLamp, qty: 1 });
  return `<input type="hidden" name="kit" value="${esc(JSON.stringify(kit))}">
 ${accessories.map(({ id }) => `<input type="checkbox" hidden name="${id}" ${p[id] ? "checked" : ""}>`).join("")}
 <button type="button" data-open-pack>Ouvrir le catalogue</button>
 <div class="rp-presets"><button type="button" data-kit="light">Kit léger</button><button type="button" data-kit="mountain">Kit montagne</button></div>
 <small data-kit-status role="status"></small>
 <h3>Mon sac <span data-pack-count></span></h3>
 <div data-kit-summary></div>
 <div data-packed></div>
 <label data-stature hidden>Taille du coureur pour les bâtons (cm, facultatif)
 <input type="number" name="heightCm" min="100" max="230" value="${Number(p.heightCm) || ""}"></label>
 <dialog class="rp" aria-labelledby="rp-title">
   <div class="rp-frame">
    <div class="rp-head"><div><small>${esc(course.name)} · ${courseStats(course)}</small><h2 id="rp-title">Composer mon sac</h2></div>
    <button type="button" data-close-pack aria-label="Fermer">×</button></div>
    <div class="rp-switch"><button type="button" data-pane="catalogue" aria-pressed="true">Catalogue</button><button type="button" data-pane="bag" aria-pressed="false">Mon sac <span data-pack-count></span></button></div>
    <div class="rp-body">
     <div class="rp-left">
      <input type="search" data-search aria-label="Rechercher dans le catalogue" placeholder="Rechercher une marque, un article…">
      <div class="rp-filters">${Object.entries(filters)
        .map(
          ([k, label]) =>
            `<button type="button" data-category="${k}" aria-pressed="${k === "all"}">${label} <small>${packProducts.filter((a) => k === "all" || a.categorie === k).length}</small></button>`,
        )
        .join("")}</div>
      <div data-results></div>
     </div>
     <div class="rp-right">
      <h3>Mon sac <span data-pack-count></span></h3>
      <div data-packed></div>
      <p>Jusqu’à 4 contenants pleins et 14 portions par référence. Première couche portée au départ.</p>
     </div>
    </div>
    <div class="rp-bottom">
     <div data-pack-stats aria-live="polite"></div>
     <button type="button" data-close-pack>Terminer</button>
    </div>
   </div>
 </dialog>`;
}

export function mountPack(form) {
  const q = (s) => form.querySelector(s),
    dialog = q(".rp"),
    search = q("[data-search]"),
    results = q("[data-results]"),
    input = form.elements.kit;
  const mobile = document.body.hasAttribute("data-mobile");
  const lighting = !!q('[data-category="eclairage"]');
  const packProducts = catalogue(lighting);
  let kit = JSON.parse(input.value),
    category = "all";
  let bottles, activeId;
  function row(a, selected) {
    const qty = a.accessory
      ? Number(form.elements[a.id].checked)
      : (kit.find((r) => r.id === a.id)?.qty ?? 0);
    const name = esc(itemName(a));
    const fixed = slot(a);
    const other = fixed && kit.find((r) => slot(product(r.id)) === fixed);
    const compatible = !isSpare(a) || kit.some(({ id }) => product(id).spare === a.id);
    const full = a.hydratation ? bottles >= 4 : isSpare(a) ? !compatible || qty >= maxSpares : qty >= 14;
    const button = (change, label, title, disabled = false) =>
      `<button type="button" data-pick="${a.id}" data-change="${change}" aria-label="${esc(title)} · ${name} · ${esc(a.variante)}" ${disabled ? "disabled" : ""}>${label}</button>`;
    const add = !compatible ? "Incompatible" : other ? "Remplacer" : "Ajouter";
    const removesSpare = a.hours && kit.some(({ id }) => isSpare(product(id)) && id !== a.spare);
    const control =
      qty === 0
        ? button(1, add, add, full)
        : fixed || a.accessory
          ? button(-1, "Retirer", "Retirer")
          : button(-1, "−", qty === 1 ? "Retirer" : "Enlever une unité") +
            `<b>${qty}</b>` +
            button(1, "+", "Ajouter une unité", full);
    return `<div class="rp-row" data-family="${a.categorie}">
    <div class="rp-info">${selected ? "" : itemArt(a)}<div><strong>${name}</strong><small>${esc(details(a))}${removesSpare ? " · Retire aussi les rechanges incompatibles" : ""}${!selected && other && !qty ? " · Remplace " + esc(productName(product(other.id))) : ""}</small></div></div>
    <span>${a.masse_g * (selected ? qty : 1)} g</span>
    <div class="rp-edit">${control}</div>
   </div>`;
  }
  function list() {
    const words = clean(search.value).split(/\s+/);
    const hits = packProducts.filter((a) => {
      if (category !== "all" && category !== a.categorie) return false;
      const text = clean([itemName(a), details(a), a.id, a.categorie, ...(a.alias ?? [])].join(" "));
      return words.every((w) => text.includes(w));
    });
    results.innerHTML =
      hits.map((a) => row(a, false)).join("") ||
      "<p>Aucun résultat. Essaie une autre recherche ou affiche toutes les catégories.</p>";
  }
  function refresh() {
    if (lighting) form.elements.lamp.checked = !!lampIn(kit);
    const bag = { ...kitFields(kit), gloves: form.elements.gloves.checked, lamp: form.elements.lamp.checked };
    bottles = bag.flasks;
    const stature = q("[data-stature]");
    if (stature) {
      stature.hidden = !bag.poles;
      form.elements.heightCm.disabled = !bag.poles;
    }
    const { grams, carbs } = suppliesOf(bag);
    const { count: n, html, selected } = packInventory(bag, activeId);
    for (const el of form.querySelectorAll("[data-pack-count]"))
      el.textContent = n + " article" + (n === 1 ? "" : "s");
    q("[data-pack-stats]").innerHTML =
      `<div><small>Charge</small>${massLabel(grams)}</div><div><small>Eau</small>${waterCapacity(bag)} ml</div><div><small>Glucides</small>${carbs} g</div>`;
    q("[data-kit-summary]").textContent = `${massLabel(grams)} · ${waterCapacity(bag)} ml · ${carbs} g de glucides`;
    const markup = html + (selected ? row(selected, true) : "");
    for (const el of form.querySelectorAll("[data-packed]")) {
      if (mobile && !dialog.contains(el)) {
        el.innerHTML = packInventory(bag, activeId, true).html;
        continue;
      }
      el.innerHTML = markup;
      revealActive(el);
    }
    list();
  }
  function revealActive(el) {
    const tile = el.querySelector('[data-item][aria-pressed="true"]');
    if (!tile) return;
    const slots = tile.parentElement;
    if (tile.offsetTop + tile.offsetHeight > slots.clientHeight)
      slots.scrollTop = tile.offsetTop + tile.offsetHeight - slots.clientHeight + 4;
  }
  function pane(key) {
    dialog.classList.toggle("rp-bag", key === "bag");
    if (key === "bag") revealActive(dialog);
    for (const b of dialog.querySelectorAll("[data-pane]"))
      b.setAttribute("aria-pressed", String(key === b.dataset.pane));
  }
  form.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.kit) {
      const next = quickKit(kit, b.dataset.kit === "mountain");
      const issue = kitIssue(next);
      q("[data-kit-status]").textContent = issue || (next.length === kit.length ? "Déjà équipé" : "Sac complété");
      if (issue) return;
      kit = next;
      input.value = JSON.stringify(kit);
      refresh();
      input.dispatchEvent(new Event("input", { bubbles:true }));
      return;
    }
    if (b.hasAttribute("data-open-pack")) {
      pane("catalogue");
      if (mobile) {
        search.value = "";
        dialog.querySelector(`[data-category="${b.dataset.openPack || "all"}"]`).click();
      }
      dialog.showModal();
      revealActive(dialog);
      return;
    }
    if (b.hasAttribute("data-close-pack")) return dialog.close();
    if (b.dataset.pane) return pane(b.dataset.pane);
    if (b.dataset.category) {
      category = b.dataset.category;
      for (const tab of dialog.querySelectorAll("[data-category]"))
        tab.setAttribute("aria-pressed", String(b === tab));
      list();
      results.scrollTop = 0;
      return;
    }
    if (b.dataset.item) {
      activeId = b.dataset.item;
      const inspect = !dialog.open && document.body.hasAttribute("data-mobile");
      const selected = packProducts.find((item) => item.id === activeId);
      for (const el of form.querySelectorAll("[data-packed]")) {
        const details = el.querySelector(".rp-row");
        if (details) details.outerHTML = row(selected, true);
        for (const tile of el.querySelectorAll("[data-item]"))
          tile.setAttribute("aria-pressed", String(tile.dataset.item === activeId));
      }
      if (inspect) {
        dialog.showModal();
        pane("bag");
      }
      return;
    }
    const id = b.dataset.pick;
    if (!id) return;
    const container = b.closest("[data-results],[data-packed]");
    const a = product(id);
    if (!a) {
      if (!accessories.some((item) => item.id === id)) return;
      form.elements[id].checked = b.dataset.change === "1";
    } else {
      const existing = kit.find((r) => r.id === id);
      const qty = (existing?.qty ?? 0) + Number(b.dataset.change);
      const next = kit.slice();
      if (existing) {
        if (qty) next[kit.indexOf(existing)] = { id, qty };
        else next.splice(kit.indexOf(existing), 1);
      } else {
        const index = slot(a) ? kit.findIndex((r) => slot(product(r.id)) === slot(a)) : -1;
        next[index < 0 ? next.length : index] = { id, qty };
      }
      if (a.hours) {
        const spare = next.findIndex(({ id }) => isSpare(product(id)));
        if (spare >= 0 && (!qty || next[spare].id !== a.spare)) next.splice(spare, 1);
      }
      if (kitIssue(next)) return;
      kit = next;
      input.value = JSON.stringify(kit);
    }
    activeId = id;
    refresh();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    const selector = '[data-pick="' + id + '"]';
    const focus =
      container.querySelector(selector + '[data-change="' + b.dataset.change + '"]:enabled') ??
      container.querySelector(selector + ":enabled") ??
      container.querySelector('[data-item][aria-pressed="true"]') ??
      (dialog.classList.contains("rp-bag") && dialog.open
        ? q("[data-pane=catalogue]")
        : dialog.open
          ? search
          : q("[data-bag] > [data-open-pack]"));
    focus.focus({ preventScroll: true });
  });
  search.addEventListener("input", (event) => {
    event.stopPropagation();
    list();
    results.scrollTop = 0;
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") e.preventDefault();
  });
  refresh();
}

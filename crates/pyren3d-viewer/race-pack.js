import {
  products,
  lightingProducts,
  lampModes,
  lampIn,
  lampLimits,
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

export function packInventory(bag, activeId) {
  const lamp = lampIn(bag.kit);
  const items = [
    ...bag.kit.map(({ id, qty }) => ({ item: product(id), qty })),
    ...accessories.filter(({ id }) => bag[id] && !(id === "lamp" && lamp)).map((item) => ({ item, qty: 1 })),
  ];
  if (!items.length) return { count: 0, html: emptyPack };
  const count = items.reduce((sum, r) => sum + r.qty, 0);
  const selected = (items.find(({ item }) => item.id === activeId) ?? items[0]).item;
  const tiles = items.map(({ item, qty }) => {
    const label = esc([itemName(item), item.variante, qty + " × " + item.masse_g + " g"].join(" · "));
    const similar = items.some(({ item: other }) => item !== other && itemType(item) === itemType(other));
    const caption = item.hydratation ? item.hydratation.volume_ml + " ml" : item.produit;
    return `<button type="button" class="rp-tile" data-item="${item.id}" aria-pressed="${item === selected}" aria-label="${label}" title="${label}">
        ${itemArt(item)}${qty > 1 ? `<b>×${qty}</b>` : ""}
        ${similar ? `<small>${esc(caption)}</small>` : ""}
      </button>`;
  });
  return { count, html: `<div class="rp-slots">${tiles.join("")}</div>`, selected };
}

export function packMarkup(p, course, requirements, lighting = false) {
  const packProducts = catalogue(lighting);
  const filters = lighting ? { ...categories, eclairage: "Éclairage" } : categories;
  // Convert the former generic flag when reusing a strategy across rule sets.
  const kit = [...p.kit];
  if (lighting && p.lamp && !lampIn(kit))
    kit.push({ id: defaultLamp, qty: 1 });
  return `<input type="hidden" name="kit" value="${esc(JSON.stringify(kit))}">
 ${accessories.map(({ id }) => `<input type="checkbox" hidden name="${id}" ${p[id] ? "checked" : ""}>`).join("")}
 <h3>Mon sac <span data-pack-count></span></h3>
 <div data-packed></div>
 <button type="button" data-open-pack>+ Choisir dans le catalogue · ${packProducts.length} réf.</button>
 <label data-stature hidden>Taille du coureur pour les bâtons (cm, facultatif)
 <input type="number" name="heightCm" min="100" max="230" value="${Number(p.heightCm) || ""}"></label>
 <p data-terrain="${requirements?.piolet ? "steep" : requirements?.crampons ? "ice" : ""}" role="status"></p>
 ${lighting ? `<fieldset data-light-plan hidden><legend>Éclairage</legend>
   <label>Mode à l’allumage<select name="lampMode">${lampModes.map((label, i) =>
     `<option value="${i}" ${i === (p.lampMode ?? 1) ? "selected" : ""}>${label}</option>`).join("")}</select></label>
   <p data-runtime></p>
   <label class="an-check"><input name="autoSwap" type="checkbox" ${p.autoSwap ? "checked" : ""}>Remplacer à la panne · arrêt de 30 s</label>
   <p>Programme l’allumage dans Ma stratégie. De 20 h à 7 h, sans éclairage, ton coureur marche.</p>
 </fieldset>` : ""}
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
  const lightPlan = q("[data-light-plan]");
  const packProducts = catalogue(!!lightPlan);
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
    if (lightPlan) {
      const lamp = lampIn(kit);
      form.elements.lamp.checked = !!lamp;
      lightPlan.hidden = !lamp;
      lightPlan.disabled = !lamp;
      if (lamp) {
        const sets = kit.find(({ id }) => id === lamp.spare)?.qty ?? 0;
        const mode = Number(form.elements.lampMode.value);
        form.elements.autoSwap.disabled = !sets;
        q("[data-runtime]").textContent = lamp.hours[mode] + " h par charge · " +
          lampLimits[mode] +
          (sets ? " · " + sets + " rechange" + (sets > 1 ? "s" : "") : " · Aucun rechange");
      }
    }
    const bag = { ...kitFields(kit), gloves: form.elements.gloves.checked, lamp: form.elements.lamp.checked };
    bottles = bag.flasks;
    const stature = q("[data-stature]");
    if (stature) {
      stature.hidden = !bag.poles;
      form.elements.heightCm.disabled = !bag.poles;
    }
    const hint = q("[data-terrain]");
    if (hint) {
      const steep = hint.dataset.terrain === "steep";
      const required = steep ? ["crampons", "piolet"] : hint.dataset.terrain ? ["crampons"] : [];
      const missing = required.filter((k) => !kit.some(({ id }) =>
        slot(product(id)) === k && (!steep || product(id).alpinisme.usages.includes("pente_raide"))));
      hint.textContent = missing.length ? "Risque de blocage. Ajoute " + missing.map((k) => k === "piolet" ? "un piolet" : "des crampons").join(" et ") +
          (steep ? " avec l’usage « pente raide »." : ".")
        : required.length ? "Matériel adapté aux conditions de départ. La météo peut évoluer." : "";
    }
    const { grams, carbs } = suppliesOf(bag);
    const { count: n, html, selected } = packInventory(bag, activeId);
    for (const el of form.querySelectorAll("[data-pack-count]"))
      el.textContent = n + " article" + (n === 1 ? "" : "s");
    q("[data-pack-stats]").innerHTML =
      `<div><small>Charge</small>${massLabel(grams)}</div><div><small>Eau</small>${waterCapacity(bag)} ml</div><div><small>Glucides</small>${carbs} g</div>`;
    const markup = html + (selected ? row(selected, true) : "");
    for (const el of form.querySelectorAll("[data-packed]")) {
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
    if (b.hasAttribute("data-open-pack")) {
      pane("catalogue");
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
      const selected = packProducts.find((item) => item.id === activeId);
      for (const el of form.querySelectorAll("[data-packed]")) {
        el.querySelector(".rp-row").outerHTML = row(selected, true);
        for (const tile of el.querySelectorAll("[data-item]"))
          tile.setAttribute("aria-pressed", String(tile.dataset.item === activeId));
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
          : q("[data-open-pack]"));
    focus.focus({ preventScroll: true });
  });
  form.elements.lampMode?.addEventListener("input", refresh);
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

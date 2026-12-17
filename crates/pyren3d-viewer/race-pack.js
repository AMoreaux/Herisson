import {
  products,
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
const clean = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
const details = (a) =>
  [
    kinds[slot(a)],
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

export function packMarkup(p, course, requirements) {
  return `<input type="hidden" name="kit" value="${esc(JSON.stringify(p.kit))}">
 <h3>Mon sac <span data-pack-count></span></h3>
 <div data-packed></div>
 <button type="button" data-open-pack>+ Choisir dans le catalogue · ${products.length} réf.</button>
 <label data-stature hidden>Taille du coureur pour les bâtons (cm, facultatif)
 <input type="number" name="heightCm" min="100" max="230" value="${Number(p.heightCm) || ""}"></label>
 <p data-terrain="${requirements?.piolet ? "steep" : requirements?.crampons ? "ice" : ""}" role="status"></p>
 <p data-kit-error role="alert"></p>
 <div class="an-grid an-kit">${["gloves", "lamp"].map((k) => `<label class="an-check"><input type="checkbox" name="${k}" ${p[k] ? "checked" : ""}>${equipment[k].label} · ${equipment[k].g} g</label>`).join("")}</div>
 <p>De 20 h à 7 h, ton coureur marche si sa frontale est éteinte ou absente.</p>
 <dialog class="rp" aria-labelledby="rp-title">
   <div class="rp-frame">
    <div class="rp-head"><div><small>${esc(course.name)} · ${courseStats(course)}</small><h2 id="rp-title">Composer mon sac</h2></div>
    <button type="button" data-close-pack aria-label="Fermer">×</button></div>
    <div class="rp-switch"><button type="button" data-pane="catalogue" aria-pressed="true">Catalogue</button><button type="button" data-pane="bag" aria-pressed="false">Mon sac <span data-pack-count></span></button></div>
    <div class="rp-body">
     <div class="rp-left">
      <input type="search" data-search aria-label="Rechercher dans le catalogue" placeholder="Rechercher une marque, un article…">
      <div class="rp-filters">${Object.entries(categories)
        .map(
          ([k, label]) =>
            `<button type="button" data-category="${k}" aria-pressed="${k === "all"}">${label} <small>${products.filter((a) => k === "all" || a.categorie === k).length}</small></button>`,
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
  let kit = JSON.parse(input.value),
    category = "all";
  let bottles;
  function row(a, selected) {
    const qty = kit.find((r) => r.id === a.id)?.qty ?? 0;
    const name = esc(productName(a));
    const fixed = slot(a);
    const other = fixed && kit.find((r) => slot(product(r.id)) === fixed);
    const full = a.hydratation ? bottles >= 4 : qty >= 14;
    const button = (change, label, title, disabled = false) =>
      `<button type="button" data-pick="${a.id}" data-change="${change}" aria-label="${esc(title)} · ${name} · ${esc(a.variante)}" ${disabled ? "disabled" : ""}>${label}</button>`;
    const add = other ? "Remplacer" : "Ajouter";
    const control =
      qty === 0
        ? button(1, add, add, full)
        : fixed
          ? button(-1, "Retirer", "Retirer")
          : button(-1, "−", qty === 1 ? "Retirer" : "Enlever une unité") +
            `<b>${qty}</b>` +
            button(1, "+", "Ajouter une unité", full);
    return `<div class="rp-row" data-family="${a.categorie}">
    <div><strong>${name}</strong><small>${esc(details(a))}${!selected && other && !qty ? " · Remplace " + esc(productName(product(other.id))) : ""}</small></div>
    <span>${a.masse_g * (selected ? qty : 1)} g</span>
    <div class="rp-edit">${control}</div>
   </div>`;
  }
  function list() {
    const words = clean(search.value).split(/\s+/);
    const hits = products.filter((a) => {
      if (category !== "all" && category !== a.categorie) return false;
      const text = clean([productName(a), details(a), a.id, a.categorie, ...(a.alias ?? [])].join(" "));
      return words.every((w) => text.includes(w));
    });
    results.innerHTML =
      hits.map((a) => row(a, false)).join("") ||
      "<p>Aucun résultat. Essaie une autre recherche ou affiche toutes les catégories.</p>";
  }
  function refresh() {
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
    const n = kit.reduce((sum, r) => sum + r.qty, 0) + Number(bag.gloves) + Number(bag.lamp);
    for (const el of form.querySelectorAll("[data-pack-count]"))
      el.textContent = n + " article" + (n === 1 ? "" : "s");
    q("[data-pack-stats]").innerHTML =
      `<div><small>Charge</small>${massLabel(grams)}</div><div><small>Eau</small>${waterCapacity(bag)} ml</div><div><small>Glucides</small>${carbs} g</div>`;
    for (const el of form.querySelectorAll("[data-packed]")) {
      el.innerHTML =
        kit.map(({ id }) => row(product(id), true)).join("") ||
        '<p class="rp-empty">Commence par une flasque ou une poche à eau. Tu peux emporter jusqu’à quatre contenants.</p>';
      if (dialog.contains(el))
        for (const k of ["gloves", "lamp"])
          if (bag[k])
            el.insertAdjacentHTML(
              "beforeend",
              `<p>${equipment[k].label} · ${equipment[k].g} g · en complément</p>`,
            );
    }
    list();
  }
  function pane(key) {
    dialog.classList.toggle("rp-bag", key === "bag");
    for (const b of dialog.querySelectorAll("[data-pane]"))
      b.setAttribute("aria-pressed", String(key === b.dataset.pane));
  }
  form.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-open-pack")) {
      pane("catalogue");
      dialog.showModal();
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
    const id = b.dataset.pick;
    if (!id) return;
    const container = b.closest("[data-results],[data-packed]");
    const a = product(id),
      existing = kit.find((r) => r.id === id);
    const qty = (existing?.qty ?? 0) + Number(b.dataset.change);
    const next = kit.slice();
    if (existing) {
      if (qty) next[kit.indexOf(existing)] = { id, qty };
      else next.splice(kit.indexOf(existing), 1);
    } else {
      const index = slot(a) ? kit.findIndex((r) => slot(product(r.id)) === slot(a)) : -1;
      next[index < 0 ? next.length : index] = { id, qty };
    }
    if (kitIssue(next, false)) return;
    kit = next;
    input.value = JSON.stringify(kit);
    q("[data-kit-error]").textContent = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    refresh();
    const selector = '[data-pick="' + id + '"]';
    const focus =
      container.querySelector(selector + '[data-change="' + b.dataset.change + '"]:enabled') ??
      container.querySelector(selector + ":enabled") ??
      (dialog.open ? search : q("[data-open-pack]"));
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
  for (const k of ["gloves", "lamp"]) form.elements[k].addEventListener("input", refresh);
  refresh();
}

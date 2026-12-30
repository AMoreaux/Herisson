import { icon, esc, fmt, fold, count, button, option, choice, toggle } from "./course-ui.js";
import { product, productDetails, currentProduct, kitPreset } from "./race-catalog.js";
import { inventoryGroups, foodArt } from "./race-pack.js";

export const equipment = { chaussures: "Chaussures", sac: "Sac de trail", batons: "Bâtons", crampons: "Crampons", piolet: "Piolet" };
// A route requiring a piolet also checks the crampons for steep terrain.
// A legacy item without explicit usages remains unrestricted.
export function steepMismatch(needs, key, item) {
  return (
    !!needs?.includes("piolet") &&
    (key === "crampons" || key === "piolet") &&
    !!item?.emporte &&
    item.usages?.pente_raide === false
  );
}

export function gearLabel(item, name) {
  return [item.nom || name, fmt(item.masse_kg * 1000) + "\u00a0g", item.usages?.pente_raide && "pente raide"]
    .filter(Boolean)
    .join(" · ");
}

export function totals({ bag, gear }) {
  let g = 0,
    litres = 0,
    capacity = 0,
    carbs = 0,
    portions = 0;
  for (const item of Object.values(gear)) if (item.emporte) g += Math.round(item.masse_kg * 1000);
  for (const layer of bag.vetements) g += layer.masse_g;
  for (const w of bag.contenants) {
    const l = w.contenance_l * w.quantite;
    g += (w.masse_vide_g || 0) * w.quantite;
    capacity += l;
    if (w.plein_au_depart) litres += l;
  }
  for (const f of bag.articles) {
    g += f.quantite * f.masse_g_par_portion;
    carbs += f.quantite * f.glucides_g_par_portion;
    portions += f.quantite;
  }
  return { kg: g / 1000 + litres, litres, capacity, carbs, portions };
}

export function packRows({ bag, gear }, t) {
  const packed = Object.keys(equipment).filter(k => gear[k]?.emporte);
  const worn = bag.vetements.filter(v => v.portee_au_depart).length;
  const row = (key, art, summary, placeholder) => button(
    `pick:${key}:${summary ? "packed" : "all"}`,
    `<svg aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#${art}"/></svg>
     <span><b>${inventoryGroups[key]}</b><small>${esc(summary || placeholder)}</small></span>
     ${icon(summary ? "next" : "plus")}`, 'class="rc-pack-row" aria-haspopup="dialog"',
  );
  return [
    row("gear", packed[0] ?? "sac", packed.map(k => equipment[k]).join(", "), "Choisir mon équipement"),
    row("layer", "jacket", bag.vetements.length && `${worn} au départ · ${bag.vetements.length - worn} dans le sac`, "Ajouter une couche"),
    row("water", "flask", bag.contenants.length && `${fmt(t.litres, 2)} L sur ${fmt(t.capacity, 2)} L`, "Ajouter une flasque"),
    row("food", foodArt(bag.articles[0]?.reference?.id), t.portions && `${count(t.portions, "portion")} · ${fmt(t.carbs)} g de glucides`, "Prévoir le ravitaillement"),
  ].join("");
}

// Presets only add absent items to the draft. Never replace custom gear or portions.
export function completePack(inventory, mountain) {
  return applyKit(inventory, mountain)?.added ?? null;
}

export function applyKit({bag, catalog}, mountain, fill) {
  const additions = [], gaps = [], details = [];
  let increase;
  for (const {id, qty} of kitPreset(mountain)) {
    const entry = catalog.find(e => e.id === id);
    const type = ["water", "food", "layer"].find(k => entry?.[k]);
    if (!type) return null;
    const {field, limit} = groups[type];
    const matches = bag[field].filter(item => item.reference?.id === id);
    const previous = matches.reduce((n, item) => n + (item.quantite ?? 1), 0);
    const missing = Math.max(0, qty - previous);
    const extra = !previous || fill === type ? missing : 0;
    if (!previous) {
      if (bag[field].length >= limit) return null;
      const settings = type === "water" ? {quantite:qty, plein_au_depart:true}
        : type === "food" ? {quantite:qty} : {portee_au_depart:false};
      additions.push([field, { ...entry[type], ...settings }]);
    } else if (extra) {
      increase = {item:matches[0], extra};
    }
    if (type === "layer") {
      const label = mountain ? "Veste de pluie" : "Coupe-vent";
      details.unshift(label + (extra ? " ajouté" : " conservé") + (mountain ? "e" : ""));
      continue;
    }
    const label = type === "water" ? "flasque" : "gel";
    const n = extra || previous;
    const suffix = (type === "water" ? "e" : "") + (n > 1 ? "s" : "");
    let detail = count(n, label) + (extra ? " ajouté" : " conservé") + suffix;
    if (extra && previous) detail += " (" + (previous + extra) + " au total)";
    if (type === "water" && matches.some(w => !w.plein_au_depart))
      detail += " · vérifie le remplissage dans Eau";
    details.push(detail);
    if (missing > extra) gaps.push({type, target:count(qty, label)});
  }
  // Validate all products and slots before modifying the player's bag.
  for (const [field, item] of additions) bag[field].push(item);
  if (increase) increase.item.quantite += increase.extra;
  return {added:additions.map(([, item]) => item.nom), message:details.join(" · "), gaps};
}

export function reserveControl(athlete, reserve) {
  if (!athlete) return "";
  const choices = [["low", "Faible"], ["normal", "Normale"], ["high", "Élevée"]];
  if (athlete.carb_stock_g != null) choices.push(["", fmt(athlete.carb_stock_g) + " g"]);
  const selected = reserve ?? (athlete.carb_stock_g != null ? "" : athlete.carbs ?? "normal");
  return `<h3>Réserve de glucides au départ</h3>
    <div class="rc-tabs" role="group" aria-label="Réserve de glucides au départ">${choices.map(([key, label]) => choice("reserve:" + key, label, selected === key)).join("")}</div>
    <small>Ce choix vaut pour cette course uniquement.</small>`;
}

const groups = {
  gear: { label:"Matériel", types:equipment },
  layer: { label:"Tenue", field:"vetements", limit:12,
    types:{base:"Première couche", warm:"Polaires et doudounes", intermediaire:"Polaire", isolante:"Doudoune", externe:"Veste"} },
  water: { label:"Eau", field:"contenants", limit:10, max:9,
    types:{flasque:"Flasque", flasque_filtrante:"Flasque filtrante", poche:"Poche à eau", bouteille:"Bouteille"} },
  food: { label:"Vivres", field:"articles", limit:30, max:99,
    types:{gel:"Gel", barre:"Barre", boisson:"Boisson", puree:"Purée"} },
};
const usages = { neve:"Névé", glacier:"Glacier", pente_raide:"Pente raide" };
const layers = {
  maillot_court:"Maillot court", maillot_long:"Maillot long", short:"Short", collant:"Collant",
  pantalon:"Pantalon", polaire:"Polaire", veste:"Veste", veste_isolante:"Veste isolante", autre:"Autre",
};
const groupKeys = Object.keys(groups);
const mass = v => v.masse_g ?? v.masse_vide_g ?? v.masse_g_par_portion ?? (v.masse_kg || 0) * 1000;
const productType = (entry, meta) => entry.gear?.[0] ?? meta?.vetement?.couche ??
  meta?.hydratation?.type ?? meta?.alimentation?.forme;
const art = (group, slot, item) => {
  const key = group === "gear" ? slot : group === "water" ? "flask" :
    group === "food" ? foodArt(item.reference?.id) : item.type?.startsWith("maillot") ? "base" : "jacket";
  return `<svg class="rc-art" aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#${key}"/></svg>`;
};

// Only the bridge decides which articles are available. The static data adds
// search terms and variant information, never the values copied to the bag.
export function catalogue(catalog, {group, type, brand, query = "", sort} = {}) {
  const tokens = value => fold(value).split(/[^a-z0-9]+/).filter(Boolean);
  const words = tokens(query);
  const items = [];
  for (const entry of catalog) {
    const key = groupKeys.find(k => entry[k]);
    if (!key || (group && group !== key)) continue;
    const meta = product(entry.id);
    const kind = productType(entry, meta);
    if (type === "warm" ? !["intermediaire", "isolante"].includes(kind) : type && type !== kind) continue;
    if (brand && !(brand === "decathlon" ? entry.decathlon : meta?.marque === brand)) continue;
    const item = entry.gear?.[1] ?? entry[key];
    const terms = tokens([item.nom, inventoryGroups[key], groups[key].types[kind],
      meta?.marque, meta?.produit, meta?.variante, ...(meta?.alias || []),
      meta?.alpinisme?.materiau, meta?.alpinisme?.fixation, meta?.vetement?.textile, item.kind,
      item.coupe_vent && "coupe-vent", item.impermeable && "imperméable",
      entry.decathlon && "Decathlon", describe(key, item, kind, meta)].filter(Boolean).join(" "));
    if (words.every(word => terms.some(term => term.startsWith(word)))) items.push({id:entry.id,group:key,type:kind,item,meta});
  }
  if (sort === "light" || sort === "heavy") {
    items.sort((a,b) => (mass(a.item) - mass(b.item)) * (sort === "light" ? 1 : -1));
  } else {
    // Surface the trail equipment first even when nutrition comes first in the source.
    const slots = Object.keys(equipment);
    const rank = v => v.group === "gear" ? slots.indexOf(v.type) : slots.length + groupKeys.indexOf(v.group);
    items.sort((a,b) => rank(a) - rank(b));
  }
  return items;
}

export function packDraft({bag, gear, catalog, version}) {
  return { ...structuredClone({bag, gear}), catalog, version };
}

export function addItem(draft, group, item, type) {
  if (group === "gear") {
    if (!Object.hasOwn(equipment, type)) return false;
    const height = draft.gear[type]?.taille_cm;
    draft.gear[type] = { ...item, emporte:true };
    if (type === "batons" && height) draft.gear[type].taille_cm = height;
    return true;
  }
  const { field, limit } = groups[group];
  if (draft.bag[field].length >= limit) return false;
  draft.bag[field].push({...item});
  return true;
}

export function changeQuantity(draft, group, index, value) {
  const {field, max} = groups[group];
  const list = draft.bag[field];
  if (!list?.[index] || !Number.isInteger(value) || value < 0 || value > (max ?? 0)) return false;
  if (value === 0) list.splice(index, 1);
  else list[index].quantite = value;
  return true;
}

function describe(group, v, type, meta = currentProduct(v)) {
  const grams = fmt(mass(v), 1) + " g";
  if (meta && !v.modifie && (!v.reference?.revision || currentProduct(v) === meta)) {
    const unit = group === "water" ? " à vide" : group === "food" ? " par portion" : "";
    return [equipment[type], grams + unit, productDetails(meta),
      v.clo != null && fmt(v.clo, 2) + " clo"].filter(Boolean).join(" · ");
  }
  if (group === "water") return [fmt(v.contenance_l * 1000) + " ml",
    v.masse_vide_g != null && grams + " à vide", v.filtre && "Filtrante"].filter(Boolean).join(" · ");
  if (group === "food") return fmt(v.glucides_g_par_portion, 1) + " g de glucides · " + grams + " par portion";
  if (group === "layer") return [grams, v.impermeable ? "Imperméable" : v.coupe_vent ? "Coupe-vent" : layers[v.type],
    v.clo != null && fmt(v.clo, 2) + " clo"].filter(Boolean).join(" · ");
  return [equipment[type], grams,
    ["crampons","piolet"].includes(type) && v.usages && !Object.values(v.usages).some(Boolean) && "Aucun usage déclaré",
    ...Object.keys(usages).filter(k => v.usages?.[k]).map(k => usages[k])].filter(Boolean).join(" · ");
}

function quantity(group, index, v) {
  const attrs = label => `aria-label="${label} ${esc(v.nom)}"`;
  const max = groups[group].max;
  const ref = group + ":" + index;
  if (!max) return button("remove:" + ref, icon("close"), attrs("Retirer"));
  return `<div class="rc-quantity">
    ${button("less:" + ref, icon("minus"), attrs("Retirer"))}
    <input type="number" data-quantity="${ref}" aria-label="Quantité de ${esc(v.nom)}" inputmode="numeric" min="1" max="${max}" value="${v.quantite}">
    ${button("more:" + ref, icon("plus"), attrs("Ajouter") + (v.quantite >= max ? " disabled" : ""))}
  </div>`;
}

function contentsRow(group, item, index, needs) {
  const name = item.nom || equipment[index];
  const flag = group === "layer" ? toggle("wear:" + index, "Porté au départ", item.portee_au_depart) :
    group === "water" ? toggle("fill:" + index, "Plein au départ", item.plein_au_depart) : "";
  const problem = group === "gear" && steepMismatch(needs, index, item);
  return `<div class="rc-picked" data-packed="${group}:${index}">
    <div><b>${esc(name)}</b>${item.modifie ? " <em>Modifié</em>" : ""}
      <small>${esc(describe(group, item, index))}</small>${problem ? "<em>Usage pente raide manquant</em>" : ""}</div>
    ${quantity(group, index, {...item, nom:name})}${flag}
  </div>`;
}

export function packContents(draft, group, needs = []) {
  const { gear, bag } = draft;
  if (group === "gear") {
    return Object.keys(equipment).filter(k => gear[k]?.emporte)
      .map(k => contentsRow(group, gear[k], k, needs)).join("") +
      (gear.batons?.emporte ? `<label class="rc-control">Taille du coureur (cm, facultatif)
        <input type="number" min="100" max="230" inputmode="numeric" data-field="stature" value="${Number(gear.batons.taille_cm) || ""}"></label>` : "");
  }
  return bag[groups[group].field].map((item, i) => contentsRow(group, item, i, needs)).join("");
}

const opts = (labels, current) => Object.entries(labels).map(([k, label]) => option(k, label, k === current)).join("");
const groupNames = Object.fromEntries(groupKeys.map(k => [k, groups[k].label]));

function resultRow(draft, {id,group,type,item,meta}, needs) {
  const gear = group === "gear";
  const list = gear ? [] : draft.bag[groups[group].field];
  const index = list.findIndex(v => v.reference?.id === id && !v.modifie);
  const slot = gear && draft.gear[type]?.emporte && draft.gear[type];
  const current = gear ? (slot?.reference?.id === id && !slot.modifie && slot) : list[index];
  const mismatch = gear && steepMismatch(needs, type, item);
  const name = esc(item.nom || equipment[type]);
  const details = describe(group, item, type, meta);
  const detail = meta?.alpinisme?.fixation;
  const operation = current ? "Retirer" : slot ? "Remplacer" : "Ajouter";
  const label = slot && !current ? `Remplacer ${slot.nom || equipment[type]} par ${item.nom}` : operation + " " + item.nom;
  const control = current && groups[group].max ? quantity(group, index, current)
    : button(current ? `remove:${group}:${gear ? type : index}` : "add:"+id,
      current ? icon("check")+"Retirer" : operation, `aria-label="${esc(label)}"`);
  return `<div class="rc-product${current ? " is-packed" : ""}" data-product="${id}">
    ${art(group,type,item)}
    <div><b>${name}</b><small>${esc(details)}</small>
      ${detail && !fold(item.nom).includes(fold(detail)) ? `<small>Fixation · ${esc(detail)}</small>` : ""}
      ${mismatch ? "<em>Sans usage pente raide</em>" : ""}</div>${control}</div>`;
}

function filters(catalog, state) {
  const available = catalog.filter(e => !state.group || e[state.group]);
  const brands = [...new Set(available.map(e => product(e.id)?.marque)
    .filter(b => b && fold(b) !== "decathlon"))].sort();
  const types = state.group && groups[state.group].types;
  return `<div class="rc-families" role="group" aria-label="Famille d’articles">
    ${Object.entries({"":"Tout", ...groupNames}).map(([k,label]) => choice("family:"+k,label,state.group === k)).join("")}
    </div>
    <label class="rc-search">${icon("search")}<input type="search" aria-label="Rechercher un article" placeholder="Nom, marque, usage…" value="${esc(state.query)}"></label>
    <div class="rc-sorts">
      ${types ? `<select class="rh-compact" data-filter="type" aria-label="Type d’article">${opts({"":"Type",...types},state.type)}</select>` : ""}
      <select class="rh-compact" data-filter="brand" aria-label="Marque ou groupe">${option("","Marque", !state.brand)}${option("decathlon","Decathlon",state.brand === "decathlon")}
        ${brands.map(b => option(b,b,state.brand === b)).join("")}</select>
      <select class="rh-compact" data-filter="sort" aria-label="Trier par poids">${opts({"":"Poids",light:"Plus léger",heavy:"Plus lourd"},state.sort)}</select>
    </div>`;
}

// Catalog and cart share a single draft. Only the planner can commit it at launch.
export function openPack(dialog, inventory, options) {
  const draft = packDraft(inventory);
  const { catalog, bag, gear } = draft;
  const { needs, extraKg, athlete, hints, done } = options;
  const state = { group:options.group, type:options.type || "", query:"", brand:"", sort:"" };
  let level = options.reserve;
  let results;
  const get = selector => dialog.querySelector(selector);
  dialog.setAttribute("aria-label", "Composer mon sac");
  dialog.innerHTML = `
    <header>
      <strong>Composer mon sac</strong>
      <div class="rc-pane-nav" role="group" aria-label="Vue du sac">
        ${button("pane:catalog","Catalogue")}${button("pane:bag","Mon sac <span data-size></span>")}
      </div>
      ${button("cancel","Annuler")}
    </header>
    <div class="rc-workbench">
      <section class="rc-catalog" aria-label="Catalogue">
        <div data-filters></div>
        <div class="rc-list-head"><span role="status"></span>${button("clear","Réinitialiser",'class="rh-quiet"')}</div>
        <div class="rc-products"></div>
      </section>
      <section class="rc-cart" aria-label="Contenu du sac">
        <strong>Dans mon sac (<span data-count></span>)</strong>
        <p data-empty>Ajoute des articles depuis le catalogue.</p>
        <div data-contents></div>
      </section>
    </div>
    <div role="alert"></div>
    <footer><output aria-label="Totaux du sac"></output>${button("done","Terminé",'class="rc-primary"')}</footer>`;
  const list = get(".rc-products");
  const cart = get(".rc-cart");
  const error = message => { get("[role=alert]").textContent = message; };
  function pane(name) {
    dialog.dataset.pane = name;
    for (const b of dialog.querySelectorAll(".rc-pane-nav button"))
      b.setAttribute("aria-pressed", b.dataset.do === "pane:"+name);
  }
  function showProducts(reset) {
    const top = reset ? 0 : list.scrollTop;
    get('[data-do="clear"]').hidden = !(state.type || state.brand || state.query || state.sort);
    results = catalogue(catalog,state);
    get("[role=status]").textContent = count(results.length, "article");
    list.innerHTML = results.length ? results.map(v => resultRow(draft,v,needs)).join("")
      : `<p>Aucun article ne correspond à ta recherche.</p>`;
    list.scrollTop = top;
  }
  function showFilters() {
    get("[data-filters]").innerHTML = filters(catalog,state);
    showProducts(true);
  }
  function updateTotals() {
    const t = totals(draft);
    const size = Object.values(gear).filter(g => g?.emporte).length + bag.vetements.length +
      bag.contenants.reduce((n,w) => n + w.quantite, 0) + t.portions;
    get("[data-size]").textContent = "(" + size + ")";
    get("[data-count]").textContent = size;
    get("[data-empty]").hidden = !!size;
    get("output").innerHTML = `<span>${icon("bag")}<b>${fmt(t.kg+extraKg,2)} kg</b></span>
      <span>${icon("drop")}${fmt(t.litres,2)} / ${fmt(t.capacity,2)} L</span>
      <span>${fmt(t.carbs)} g de glucides</span>`;
    const details = get("[data-hints]");
    if (details) details.innerHTML = hints(draft,level,t)[state.group] || "";
  }
  function showBag() {
    const top = cart.scrollTop;
    const sections = groupKeys.map(k => {
      const rows = packContents(draft,k,needs);
      const controls = k === "food" ? reserveControl(athlete,level) +
        toggle("remind","Rappels de ravitaillement",bag.rappel_actif) : "";
      return `<section data-group="${k}">
        ${button("browse:"+k, inventoryGroups[k]+icon("plus"),'aria-label="Ajouter · '+inventoryGroups[k]+'"')}
        ${rows}${controls}${k === state.group && k !== "gear" ? '<div data-hints></div>' : ""}
      </section>`;
    });
    get("[data-contents]").innerHTML = sections.join("");
    updateTotals();
    cart.scrollTop = top;
  }
  function scrollGroup(key) {
    if (key && key !== "gear") cart.querySelector(`[data-group="${key}"]`)?.scrollIntoView({block:"start"});
    else cart.scrollTop = 0;
  }
  function family(key) {
    Object.assign(state,{group:key,type:"",query:"",brand:""});
    pane("catalog");
    showFilters();
    showBag();
    scrollGroup(key);
    get(`[data-do="family:${key}"]`).focus({preventScroll:true});
  }
  function close(save) {
    dialog.close();
    dialog.replaceChildren();
    dialog.oninput = dialog.onchange = dialog.onclick = dialog.oncancel = null;
    done(save ? draft : null, level);
  }
  dialog.oncancel = e => { e.preventDefault(); close(false); };
  dialog.oninput = e => {
    e.stopPropagation();
    error("");
    if (e.target.type === "search") {
      state.query = e.target.value;
      showProducts(true);
    }
  };
  dialog.onchange = e => {
    e.stopPropagation();
    const el = e.target;
    if (el.dataset.filter) {
      state[el.dataset.filter] = el.value;
      return showProducts(true);
    }
    if (el.dataset.quantity) {
      const [group,index] = el.dataset.quantity.split(":");
      if (!el.validity.valid || !changeQuantity(draft,group,+index,el.valueAsNumber)) {
        el.value = bag[groups[group].field][index].quantite;
        return error("Choisis une quantité entre 1 et " + groups[group].max + ".");
      }
      // A click on a neighbouring action must survive the input losing focus.
      const copy = dialog.querySelectorAll(`[data-quantity="${el.dataset.quantity}"]`);
      for (const input of copy) {
        input.value = el.value;
        input.nextElementSibling.disabled = el.valueAsNumber >= groups[group].max;
      }
      return updateTotals();
    }
    if (!el.dataset.field) return;
    const [key,index] = el.dataset.field.split(":");
    if (key === "stature") {
      if (!el.validity.valid) {
        el.value = gear.batons.taille_cm || "";
        return error("Indique une taille entre 100 et 230 cm.");
      }
      gear.batons.taille_cm = el.value ? +el.value : null;
      return;
    }
    if (key === "wear") bag.vetements[index].portee_au_depart = el.checked;
    if (key === "fill") bag.contenants[index].plein_au_depart = el.checked;
    if (key === "remind") bag.rappel_actif = el.checked;
    showBag();
    get(`[data-field="${el.dataset.field}"]`)?.focus({preventScroll:true});
  };
  dialog.onclick = e => {
    e.stopPropagation();
    const b = e.target.closest("button[data-do]");
    if (!b || b.disabled) return;
    const [action,value,index] = b.dataset.do.split(":");
    error("");
    switch (action) {
      case "cancel": return close(false);
      case "done": return close(true);
      case "pane":
        pane(value);
        if (value === "bag") scrollGroup(state.group);
        return;
      case "clear":
        state.sort = "";
        return family(state.group);
      case "family":
      case "browse":
        return family(value);
      case "reserve":
        level = value || undefined;
        break;
      case "add": {
        const {group,item,type} = results.find(r => r.id === value);
        if (!addItem(draft,group,item,type))
          return error("Limite atteinte dans cette catégorie. Retire un article pour en ajouter un autre.");
        break;
      }
      case "remove":
        if (value === "gear") gear[index].emporte = false;
        else changeQuantity(draft,value,+index,0);
        break;
      case "less":
      case "more":
        changeQuantity(draft,value,+index,bag[groups[value].field][index].quantite + (action === "more" ? 1 : -1));
        break;
      default: return;
    }
    const row = b.closest("[data-product]")?.dataset.product;
    if (action !== "reserve") showProducts(false);
    showBag();
    const target = row ? get(`[data-product="${row}"]`) : cart;
    const focus = target.querySelector(`[data-do="${b.dataset.do}"]:enabled`) ||
      (row ? target.querySelector("button:enabled") : get(`[data-do="browse:${value}"]`));
    focus?.focus({preventScroll:true});
  };
  pane(options.showBag ? "bag" : "catalog");
  showFilters();
  showBag();
  dialog.showModal();
  scrollGroup(state.group);
}

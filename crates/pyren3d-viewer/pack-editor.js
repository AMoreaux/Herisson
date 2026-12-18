import { completePack, equipment, esc, gearLabel, icons, totals } from "./course.js";

const fmt = n => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[key]}"/></svg>`;
const groups = {
  water: { label: "Eau", field: "contenants", limit: 10, max: 9, add: "un contenant" },
  food: { label: "Nutrition", field: "articles", limit: 30, max: 99, add: "un aliment" },
  layer: { label: "Vêtements", field: "vetements", limit: 12, add: "une couche" },
};
const option = (key, name, selected) =>
  `<option value="${esc(key)}" ${selected ? "selected" : ""}>${esc(name)}</option>`;

// Only edit the snapshot returned by the viewer. The engine validates and
// commits it with the original version when the user explicitly saves.
export function changePack(draft, key, action, index) {
  const { field, limit, max } = groups[key];
  const list = draft.bag[field];
  if (action === "add") {
    const product = draft.catalog.find(p => p.id === index)?.[key];
    if (!product || list.length >= limit) return false;
    list.push({ ...product });
  } else if (action === "less") {
    if (list[index].quantite > 1) list[index].quantite--;
    else list.splice(index, 1);
  } else if (action === "more" && list[index].quantite < max) {
    list[index].quantite++;
  } else return false;
  return true;
}

function contents(draft, key) {
  const { field, max, add, limit } = groups[key];
  const list = draft.bag[field];
  const rows = list.map((item, i) => {
    const name = esc(item.nom);
    const check = (prop, label) => `<label><input type="checkbox" data-flag="${prop}" data-i="${i}" ${item[prop] ? "checked" : ""}>${label}</label>`;
    const detail = key === "food" ? `${fmt(item.glucides_g_par_portion)} g de glucides par portion`
      : key === "water" ? `${fmt(item.contenance_l)} L${check("plein_au_depart","Plein au départ")}`
      : check("portee_au_depart", "Porté au départ");
    return `<div class="kit-item"><div><b>${name}</b><small>${detail}</small></div>
      <div class="kit-quantity">
        <button data-change="less" data-i="${i}" aria-label="Retirer ${name}">${max ? "−" : "×"}</button>
        ${max ? `<b>${item.quantite}</b><button data-change="more" data-i="${i}" aria-label="Ajouter ${name}" ${item.quantite >= max ? "disabled" : ""}>+</button>` : ""}
      </div></div>`;
  }).join("");
  const products = draft.catalog.filter(p => p[key] && !list.some(v => v.reference?.id === p.id));
  const options = products.map(p => option(p.id, p[key].nom)).join("");
  return rows + (options && list.length < limit ? `<select data-add aria-label="Ajouter ${add}"><option value="">+ Ajouter ${add}</option>${options}</select>` : "");
}

function gearFields({ gear, catalog }) {
  return Object.entries(equipment).map(([key, name]) => {
    const item = gear[key];
    const products = catalog.filter(p => p.gear?.[0] === key);
    const id = item?.reference?.id;
    const custom = item?.emporte && !products.some(p => p.id === id);
    return `<label class="kit-gear">${name}<select data-gear="${key}">
      ${option("", "Ne pas emporter", !item?.emporte)}
      ${custom ? option("original", gearLabel(item, name), true) : ""}
      ${products.map(p => option(p.id, gearLabel(p.gear[1], name), item?.emporte && id === p.id)).join("")}
    </select></label>`;
  }).join("");
}

export function packEditor() {
  const dialog = document.createElement("dialog");
  dialog.id = "rh-kit";
  dialog.setAttribute("aria-labelledby", "kit-title");
  dialog.innerHTML = `<header>${icon("bag")}<h2 id="kit-title">Mon sac</h2>
    <button data-close aria-label="Fermer sans enregistrer">${icon("close")}</button></header>
    <div class="kit-summary"></div>
    <div class="kit-scroll">
      <details data-group="kits"><summary>Ajout rapide</summary>
        <div class="kit-presets">
          <button data-kit="light"><b>Sortie courte</b><small>Coupe-vent · 3 gels</small></button>
          <button data-kit="mountain"><b>Montagne</b><small>Veste de pluie · 6 gels</small></button>
        </div><small>Chaque kit ajoute aussi deux flasques de 500 ml si elles manquent.</small>
      </details>
      ${Object.entries({...groups, gear:{label:"Matériel"}}).map(([key, g]) =>
        `<details data-group="${key}"><summary>${g.label}<span></span></summary><section></section></details>`).join("")}
    </div>
    <p role="status"></p><footer><button data-close>Annuler</button><button data-save>Enregistrer</button></footer>`;
  document.body.append(dialog);
  const find = sel => dialog.querySelector(sel);
  const message = text => { find("[role=status]").textContent = text; };
  const ask = (action, data) => JSON.parse(window.pyren3dCourse(JSON.stringify({ action, ...data })));
  let draft;
  function paint(key) {
    const { litres, kg, portions } = totals(draft);
    find(".kit-summary").innerHTML = [[fmt(kg) + " kg","Poids total"], [fmt(litres) + " L","Eau"], [portions,"Portions"]]
      .map(([n,label]) => `<div><b>${n}</b><small>${label}</small></div>`).join("");
    for (const group of dialog.querySelectorAll("details:not([data-group=kits])")) {
      const k = group.dataset.group;
      if (key && key !== k) continue;
      const n = k === "gear" ? Object.values(draft.gear).filter(g => g.emporte).length :
        draft.bag[groups[k].field].reduce((sum, item) => sum + (item.quantite ?? 1), 0);
      group.querySelector("span").textContent = n || "Ajouter";
      group.querySelector("section").innerHTML = k === "gear" ? gearFields(draft) : contents(draft, k);
    }
  }
  dialog.edit = () => {
    draft = ask("bag");
    message(draft.error || "");
    find("[data-save]").disabled = !!draft.error;
    find(".kit-scroll").hidden = find(".kit-summary").hidden = !!draft.error;
    if (!draft.error) {
      const empty = Object.values(groups).every(g => !draft.bag[g.field].length);
      for (const el of dialog.querySelectorAll("details")) el.open = empty && el.dataset.group === "kits";
      paint();
    }
    dialog.showModal();
    find(".kit-scroll").scrollTop = 0;
  };
  dialog.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-close")) return dialog.close();
    if (b.hasAttribute("data-save")) {
      const { bag, gear, version } = draft;
      const result = ask("save-bag", { bag, gear, version });
      if (result.saved) return dialog.close();
      return message(result.error || "Enregistrement impossible.");
    }
    if (b.dataset.kit) {
      const added = completePack(draft, b.dataset.kit === "mountain");
      if (!added) return message("Il manque de la place ou un article du kit.");
      paint();
      return message(added.length ? "Sac complété. Tes articles sont conservés." : "Ce kit est déjà dans ton sac.");
    }
    const group = b.closest("details"), key = group.dataset.group;
    if (changePack(draft, key, b.dataset.change, +b.dataset.i)) {
      message("");
      paint(key);
      group.querySelector(`[data-change="${b.dataset.change}"][data-i="${b.dataset.i}"]`)?.focus({preventScroll:true});
    }
  });
  dialog.addEventListener("change", ({target: el}) => {
    const key = el.closest("details").dataset.group;
    const { gear, flag, i } = el.dataset;
    if (gear) {
      if (el.value === "original") return;
      draft.gear[gear] = el.value ? { ...draft.catalog.find(p => p.id === el.value).gear[1] }
        : { ...draft.gear[gear], emporte:false };
    } else if (flag) {
      draft.bag[groups[key].field][i][flag] = el.checked;
    } else if (!el.value || !changePack(draft, key, "add", el.value)) return;
    message("");
    paint(key);
  });
  return dialog;
}

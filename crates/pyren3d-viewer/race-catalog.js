import { assetUrl } from "./public-assets.js";
import { isCircuit } from "./itineraries.js";

// Safari 17.0 cannot parse static JSON import attributes. The same URL is
// part of the offline cache in the viewer and a local file on the server.
const catalogUrl = new URL(assetUrl("donnees/catalogue-equipements.v1.json"), import.meta.url);
const catalogue = catalogUrl.protocol === "file:"
  ? (await import(catalogUrl.href, { with: { type: "json" } })).default
  : await fetch(catalogUrl).then((response) => {
      if (!response.ok) throw new Error("Catalogue d’équipement indisponible.");
      return response.json();
    });

// Only simulation time is accelerated. Start dates, leases and credentials use wall time.
export const timeScales = [1, 3, 6, 12, 60];
export function raceSeconds(race, now = race.now) {
  return Math.max(0, Math.floor(((now - race.start) * (race.timeScale ?? 1)) / 1000));
}

export const products = catalogue.articles;
// Mirrored by CrampRules::SOLO. Competition rooms save these at creation.
export const crampRules = {
  pendingCap: 40, recoverySeconds: 300, slowSeconds: 150, restSeconds: 45, continueCap: 50, continueSeconds: 300,
};

// Only lights enter the race contract. Preserve field order and omit storage
// metadata to keep the catalogue fingerprint of existing race rooms.
export const lampModes = ["Éco", "Standard", "Puissant"];
export const lightingProducts = catalogue.x_jeu
  .filter(a => !a.aventure && (a.kind === "lamp" || a.kind === "battery"))
  .map(({id, produit, masse_g, hours, spare, variante}) => ({
    id, produit, masse_g, ...(hours ? {hours, spare} : {}), variante,
    marque: "Crêtes", categorie: "eclairage", alias: ["éclairage", "nuit"],
  }));
export const defaultLamp = "frontale-compacte";
export const maxSpares = 3;
export const lampLimits = ["6,5 km/h max. la nuit", "10,8 km/h max. la nuit", "Allure normale la nuit"];
export const lampIn = (kit) => kit.map(({ id }) => product(id)).find((a) => a.hours);
const byId = new Map([...products, ...lightingProducts].map((a) => [a.id, a]));
export const product = (id) => byId.get(id);

// Only the mode decides which settings the player can change.
export function lightPlan(lamp, spares, mode, auto) {
  const grams = lamp.masse_g + spares * product(lamp.spare).masse_g;
  return { hours: lamp.hours, grams, spares, mode, auto };
}

export function kitPreset(mountain) {
  return [
    { id: "salomon-soft-flask-500-42", qty: 2 },
    { id: "maurten-gel-100", qty: mountain ? 6 : 3 },
    { id: mountain ? "arcteryx-beta-sl-jacket-homme" : "patagonia-houdini-homme", qty: 1 },
  ];
}

// A saved custom or out-of-date copy keeps its own values.
export const currentProduct = item =>
  !item.modifie && item.reference?.revision === catalogue.revision ? product(item.reference.id) : undefined;

const usageNames = { neve: "Névé", glacier: "Glacier", pente_raide: "Pente raide" };
const layers = { base: "Première couche", externe: "Veste", intermediaire: "Intermédiaire", isolante: "Isolante" };
const decimal = n => String(n).replace(".", ",");

// Mass, quantity, ownership and placement are supplied by each mode.
export function productDetails(a) {
  if (!a) return "";
  const { alpinisme:g, alimentation:f, vetement:v, hydratation:w } = a;
  return [
    g?.volume_l && decimal(g.volume_l) + " L",
    g?.longueur_cm && g.longueur_cm + " cm",
    g?.relief_mm && "Relief " + decimal(g.relief_mm) + " mm",
    g?.avant_pied_mm && "Avant-pied " + decimal(g.avant_pied_mm) + " mm",
    g?.protection && "Protection " + ({elevee:"élevée", legere:"légère"}[g.protection] ?? g.protection),
    g?.materiau,
    ...((g?.usages ?? []).map(key => usageNames[key])),
    v && layers[v.couche],
    v?.impermeable && "Imperméable",
    v?.coupe_vent && "Coupe-vent",
    w && w.volume_ml + " ml",
    w?.type === "poche" && "Poche à eau",
    ["filtre","flasque_filtrante"].includes(w?.type) && "Filtre",
    f && decimal(f.glucides_g) + " g de glucides",
    f?.type_glucides === "glucose_fructose" && "Glucose + fructose",
    f?.type_glucides === "glucose_seul" && "Glucose seul",
    f?.dilution_ml && f.dilution_ml + " ml d’eau nécessaires",
    f?.cafeine_mg > 0 && f.cafeine_mg + " mg de caféine",
    f?.sodium_mg > 0 && f.sodium_mg + " mg de sodium",
    a.hours?.map((h,i) => lampModes[i] + " " + h + " h").join(" · "),
    a.categorie === "eclairage" && a.variante,
  ].filter(Boolean).join(" · ");
}
export const slot = (a) => a.vetement?.couche ?? a.alpinisme?.type ?? (a.hours ? "lamp" : undefined);
export const massLabel = (grams) =>
  (grams / 1000).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 3 }) + " kg";
export const productName = (a) =>
  a.produit.startsWith(a.marque + " ") ? a.produit : a.marque + " " + a.produit;
export const portionIds = (kit) => kit.filter(({ id }) => product(id).alimentation).map(({ id }) => id);
export function kitIssue(kit) {
  if (!Array.isArray(kit) || kit.length > byId.size) return "Sac invalide.";
  let bottles = 0, lamp, spare;
  const ids = new Set(),
    slots = new Set();
  for (const row of kit) {
    const a = product(row?.id);
    if (!a || ids.has(a.id)) return "Référence inconnue ou en double.";
    ids.add(a.id);
    if (!Number.isInteger(row.qty) || row.qty < 1 || row.qty > (slot(a) ? 1 : 14))
      return "Quantité invalide.";
    if (slot(a)) {
      if (slots.has(slot(a))) return "Choisis une seule référence par couche ou type de matériel.";
      slots.add(slot(a));
    }
    if (a.hours) lamp = a;
    else if (a.categorie === "eclairage") {
      if (row.qty > maxSpares || spare) return "Trois jeux de rechange du même type au maximum.";
      spare = a;
    }
    if (a.hydratation) bottles += row.qty;
  }
  if (spare && lamp?.spare !== spare.id) return "Choisis une frontale compatible avec ce rechange.";
  return bottles > 4 ? "Quatre contenants au maximum." : "";
}
// The manual layer action still accepts a windbreaker. Older races and
// generic packs predate the distinction between shell and windbreaker.
export function rainShell(plan, shellDecisions) {
  if (!shellDecisions || !plan.kit) return !!plan.jacket;
  return plan.kit.some(({ id }) => {
    const layer = product(id)?.vetement;
    return layer?.couche === "externe" && layer.impermeable;
  });
}
export function kitFields(kit) {
  const slots = new Set(kit.map(({ id }) => slot(product(id))));
  return {
    kit,
    flasks: volumes({ kit }).length,
    gels: 0,
    bars: 0,
    purees: 0,
    jacket: slots.has("externe"),
    fleece: slots.has("intermediaire"),
    insulated: slots.has("isolante"),
    poles: slots.has("batons"),
    ...(slots.has("lamp") ? { lamp: true } : {}),
  };
}
function volumes(bag) {
  if (!bag.kit) return Array.from({ length: Math.min(4, bag.flasks) }, () => 500);
  return bag.kit.flatMap(({ id, qty }) => {
    const water = product(id).hydratation;
    return water ? Array(qty).fill(water.volume_ml) : [];
  });
}
// Older competition frames expose only total ml. The first packed flask empties first.
export function legacySips(bag, ml) {
  let count = 0;
  for (const capacity of volumes(bag).reverse()) {
    if (ml <= 0) break;
    count += Math.ceil(Math.min(ml, capacity) / 150);
    ml -= capacity;
  }
  return count;
}

export const waterCapacity = (bag) => volumes(bag).reduce((a, b) => a + b, 0);
export const quantity = (bag, food) =>
  food.id ? (bag.kit?.find((row) => row.id === food.id)?.qty ?? 0) : (bag[food.key] ?? 0);

function bibKey(name) {
  return name.trim().normalize("NFC").replace(/ +/g, " ").toLowerCase();
}

export function raceNameIssue(name, runners = []) {
  if (!name) return "Choisis un pseudo pour participer.";
  if (!/^[\p{L}\p{M}\p{N} ._’-]{1,24}$/u.test(name))
    return "Choisis un pseudo de 1 à 24 lettres ou chiffres.";
  const key = bibKey(name);
  if (runners.some((r) => bibKey(r.name) === key)) return "Ce pseudo est déjà pris.";
  return "";
}

// Official distances in metres on the frozen terrain profiles. The server
// selects the course and checkpoints, never the individual runner.
export const stopLabels = { refill: "Plein d’eau", cup: "Boire sur place", banana: "Banane", rest: "Pause 2 min" };
export const courses = {
  aneto: {
    name: "Boucle de l’Aneto",
    m: 10702,
    up: 1424,
    aid: 3500,
    banana: true,
    summit: 5078,
    aidAlt: 2999,
    peakAlt: 3403,
  },
  paderna: {
    name: "Pico de Paderna",
    m: 11611,
    up: 997,
    aid: 6500,
    summit: 3559,
    aidAlt: 2001,
    peakAlt: 2627,
  },
};
// Each effort starts a contiguous sector. The finish is implicit.
export const MAX_SECTORS = 30;
export const MAX_ACTIONS = 64;
export function validEfforts(efforts, course) {
  return (
    Array.isArray(efforts) &&
    efforts.length > 0 &&
    efforts.length <= MAX_SECTORS &&
    efforts.every(
      (e, i) =>
        Number.isInteger(e?.m) &&
        (i === 0 ? e.m === 0 : e.m > efforts[i - 1].m) &&
        e.m < course.m &&
        Number.isInteger(e.pace) &&
        e.pace >= 30 &&
        e.pace <= 95,
    )
  );
}
// Only the new circuits exceed 40 km. Keep the deadline of existing races.
export function raceLimitHours(course) {
  return course.m > 40000 ? Math.min(150, 12 * Math.ceil(course.m / 24000)) : 12;
}

// All entrants share the same simulated darkness, including across clock changes.
export function darkHours(start, hours = 12) {
  const hour = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    hourCycle: "h23",
    hour: "2-digit",
  });
  const next = 3600 - (Math.floor(start / 1000) % 3600);
  const dark = [];
  for (let t = 0; t < hours * 3600; t = t ? t + 3600 : next) {
    const h = Number(hour.formatToParts(start + t * 1000).find((part) => part.type === "hour").value);
    if (h < 7 || h >= 20) dark.push([t, t ? t + 3600 : next]);
  }
  return dark;
}
// Same archive rows as aneto::race_weather. The storm starts at 11:15,
// or between 10:45 and 11:15 without revealing the race's private draw.
const dry = "Météo fixe à toute heure. Seule l’altitude fait varier la température.";
export const conditions = {
  storm: {
    name: "Averse orageuse",
    elevation: 2342, temp: [18.4], wind: [2.325],
    detail: "Pluie après environ 17 min, rafales jusqu’à 32 km/h. Éclaircies vers 3 h 15 de course.",
  },
  variable: {
    name: "Averse à horaire variable",
    elevation: 2342, temp: [18.025, 18.4], wind: [2.325, 3.2],
    detail: "Pluie entre 17 et 47 min après le départ, puis rafales jusqu’à 32 km/h. L’horaire est commun à toute la course.",
  },
  cold: {
    name: "Beau et froid",
    elevation: 2810, temp: [-5.9], wind: [8],
    detail: dry + " Prévois une couche chaude.",
  },
  heat: {
    name: "Chaud et sec",
    elevation: 2810, temp: [20.5], wind: [4.5],
    detail: dry + " Prévois de l’eau entre les ravitos.",
  },
};
export const courseStats = (c) =>
  (c.m / 1000).toFixed(1).replace(".", ",") + " km · " + c.up.toLocaleString("fr-FR") + " m D+";

export const genericFoods = {
  eat: { key: "gels", label: "Gels", g: 32, carbs: 25, title: "Prendre un gel" },
  bar: { key: "bars", label: "Barres", g: 45, carbs: 30, title: "Manger une barre" },
  puree: { key: "purees", label: "Compotes", g: 90, carbs: 15, title: "Prendre une compote" },
};
export const foods = { ...genericFoods };
for (const a of products) {
  if (!a.alimentation) continue;
  const icon = { gel: "eat", puree: "puree", barre: "bar", boisson: "drink" }[a.alimentation.forme];
  const label = productName(a);
  foods["food-" + a.id] = { id: a.id, label, title: (a.alimentation.dilution_ml ? "Diluer " : "Prendre ") + label, icon };
}
export const equipment = {
  insulated: { label: "Doudoune", on: "Enfiler la doudoune", off: "Retirer la doudoune" },
  poles: { label: "Bâtons", g: 400, on: "Sortir les bâtons", off: "Ranger les bâtons" },
  jacket: { label: "Veste", g: 200, on: "Enfiler la veste", off: "Retirer la veste" },
  fleece: { label: "Polaire", g: 250, on: "Enfiler la polaire", off: "Retirer la polaire" },
  gloves: { label: "Gants", g: 50, on: "Mettre les gants", off: "Retirer les gants" },
  lamp: { label: "Frontale", g: 90, on: "Allumer la frontale", off: "Éteindre la frontale" },
};
// An explicit beam marker also switches on the lamp. The old lampOn
// marker still means "use the current mode" for existing race replays.
export const beamActions = ["lampEcoOn", "lampStandardOn", "lampPowerOn"];
export const actions = {
  ...Object.fromEntries(beamActions.map((kind, i) => [kind, "Frontale · " + lampModes[i]])),
  drink: "Boire une gorgée",
  ...Object.fromEntries(Object.entries(foods).map(([k, f]) => [k, f.title])),
  ...Object.fromEntries(
    Object.entries(equipment).flatMap(([k, g]) => [
      [k + "On", g.on],
      [k + "Off", g.off],
    ]),
  ),
};
export const gearKey = (kind) => beamActions.includes(kind) ? "lamp" : kind.replace(/(On|Off)$/, "");
export const packed = (bag, kind) =>
  foods[kind] ? quantity(bag, foods[kind]) > 0 : !!bag[kind === "drink" ? "flasks" : gearKey(kind)];
export function suppliesOf(bag) {
  if (bag.kit) {
    let grams =
        waterCapacity(bag) + (bag.gloves ? equipment.gloves.g : 0) + (bag.lamp && !lampIn(bag.kit) ? equipment.lamp.g : 0),
      carbs = 0;
    for (const { id, qty } of bag.kit) {
      const a = product(id);
      grams += qty * a.masse_g;
      carbs += qty * (a.alimentation?.glucides_g ?? 0);
    }
    return { grams, carbs };
  }
  let grams = bag.flasks * 530,
    carbs = 0;
  for (const { key, g, carbs: c } of Object.values(genericFoods)) {
    grams += (bag[key] ?? 0) * g;
    carbs += (bag[key] ?? 0) * c;
  }
  for (const [key, gear] of Object.entries(equipment)) if (bag[key] && gear.g) grams += gear.g;
  return { grams, carbs };
}

// Only explicit instructions are budgeted. No prediction of elapsed time or sweat loss.
export function inventory(events, bag, course, initialWater) {
  const capacity = waterCapacity(bag),
    bottles = volumes(bag).reverse();
  const counts = { eat: 0, bar: 0, puree: 0 };
  const water = [0, 0];
  const segment = {};
  let mix = 0, left = initialWater ?? capacity,
    last = -1;
  const seen = new Set();
  function check() {
    if (!Array.isArray(events) || events.length > MAX_ACTIONS) return `Prévois au maximum ${MAX_ACTIONS} actions.`;
    for (const event of events) {
      const { m, kind } = event ?? {};
      if (
        !Number.isInteger(m) ||
        m < last ||
        m < 0 ||
        m >= course.m ||
        typeof kind !== "string" ||
        !Object.hasOwn(actions, kind)
      )
        return "Action ou distance invalide.";
      if (isCircuit(course) && Math.floor(Math.max(last, 0) / 5000) < Math.floor(m / 5000)) {
        left = capacity;
        for (const key of Object.keys(segment)) segment[key] = 0;
      }
      if (bag.refill && last < course.aid && m >= course.aid) left = capacity;
      if (m !== last) seen.clear();
      const item = gearKey(kind);
      if (seen.has(item)) return "Une seule consigne par équipement ou aliment au même endroit.";
      seen.add(item);
      last = m;
      if (beamActions.includes(kind) && !lampIn(bag.kit ?? []))
        return "Mode indisponible avec cette frontale.";
      if (equipment[item] && !bag[item])
        return "Ajoute l’article au sac ou retire la consigne « " + actions[kind] + " ».";
      if (foods[kind]) {
        counts[kind] = (counts[kind] ?? 0) + 1;
        segment[kind] = (segment[kind] ?? 0) + 1;
      }
      if (foods[kind] && segment[kind] > quantity(bag, foods[kind]))
        return "Pas assez de " + foods[kind].label.toLowerCase() + ". Modifie le sac ou retire une prise.";
      const dose = product(foods[kind]?.id)?.alimentation?.dilution_ml;
      if (dose) {
        if (mix) return "Termine la boisson précédente avant de préparer une nouvelle dose.";
        if (left < dose) return "Prévois " + dose + " ml pour diluer cette dose.";
        mix = dose;
      }
      if (kind === "drink") {
        if (left <= 0) return "Eau insuffisante. Vérifie le sac et l’arrêt au ravito.";
        // The worker empties containers in the order they were packed.
        let current = left;
        for (const volume of bottles) {
          if (current <= volume) break;
          current -= volume;
        }
        const ml = Math.min(150, current);
        water[Number(m >= course.aid)] += ml;
        mix = Math.max(0, mix - ml);
        left -= ml;
      }
    }
    return "";
  }
  const issue = check();
  return { issue, counts, water, capacity };
}
export const scheduleIssue = (events, bag, course) => inventory(events, bag, course).issue;

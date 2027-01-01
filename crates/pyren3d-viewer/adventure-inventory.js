import { equipment, contentsLabel, replacementIssues, selectedCargo } from "./adventure-equipment.js";
import { illustratedRunner, outfit } from "./adventure-outfit.js";
import { bagLabel, storagePanel, zoneLabel } from "./adventure-storage.js";
import { acceptsDose, acceptsTablet, batteryImpact, batteryLamp, dilution, fullyCharged, powderImpact, sequenceEditor, useError } from "./adventure-sequence.js";
import { impactNote, napImpact } from "./adventure-alerts.js";
import { bothHands, dropChoices, storageLabels } from "./adventure-drag.js";
import { esc } from "./course.js";
import { product, productDetails, productName } from "./race-catalog.js";
import { ADVENTURE_SPEED, actionButton, actions, button, canWake, restHint, restTime, gearTime, clock, drop, drops, head, lampError, lanternTime, litres, main, metres, note, num, row } from "./adventure-ui.js";

export const slotNames = {
  ...storageLabels,
  worn: "Sur moi",
  hand: "En main",
  bag: "Dans le sac",
  strap: "Fixation",
  reserve: "Coffre",
  pocket: "Porte-flasque",
  jacket: "Poche de veste",
};
function portionLocations(item, pack) {
  const location = slot => zoneLabel(pack, slot) || slotNames[slot];
  return !item.fromSlot && item.portions?.length > 1
    ? item.portions.map(part => part.qty + " × " + location(part.slot)).join(" · ")
    : location(item.slot);
}

const departments = {
  water: ["bottle", "tablet"],
  food: ["food", "meal"],
  bags: ["bag"],
  layers: ["top"],
  insulation: ["middle"],
  shorts: ["shorts"],
  jackets: ["jacket"],
  shoes: ["shoes"],
  gear: ["poles", "axe", "crampons", "harness", "rope", "helmet", "lanyard", "carabiners", "quickdraws", "alpine", "descender", "climbingShoes", "climbingRope"],
  light: ["lamp", "battery"],
  tools: ["care"],
  navigation: ["chart", "watch", "gps", "binoculars"],
  camp: ["camp"],
};
const captions = {
  water: "Hydratation", food: "Alimentation", bags: "Sacs", layers: "Hauts", insulation: "Isolation",
  jackets: "Vestes", shorts: "Shorts",
  shoes: "Chaussures", gear: "Technique", light: "Éclairage", tools: "Accessoires", navigation: "Orientation", camp: "Bivouac",
};
const strapLabels = { poles: "bâtons", axe: "piolet", crampons: "crampons" };
export function fact(item) {
  const article = product(item.id);
  const carrier = item.kind === "bag";
  const water = article?.hydratation;
  return [
    num(item.massG) + (water ? " g à vide" : " g"),
    article ? productDetails(article) : item.effect,
    item.lanternS && "Recharge gratuite en refuge gardé",
    item.kind === "camp" && !item.setupS && !item.lanternS && (item.bedding ? "Couchage en bivouac" : item.cooking ? "Cuisine au bivouac" : "Transport uniquement"),
    item.volumeMl ? litres(item.volumeMl) + " rangé" : "",
    carrier && !article?.alpinisme?.volume_l && item.capacityMl && litres(item.capacityMl) + " utiles",
    item.pockets && num(item.pockets) + (item.pockets > 1 ? " porte-flasques de 500 ml" : " porte-flasque de 500 ml"),
    carrier && (item.reservoir ? "1 poche à eau avec tuyau" : "Sans logement pour poche à eau"),
    item.accessS && "Retirer et remettre le sac · " + item.accessS + " s avec manipulation",
    item.zones?.filter(z => !["strap","bag","jacket","pocket","flaskright","hose"].includes(z.slot)).map(z => z.label + " " + litres(z.ml) + (z.quick ? " en marche" : " à l’arrêt")).join(", "),
    item.snackCapacity && "Poche de veste · " + item.snackCapacity + (item.snackCapacity > 1 ? " portions identiques" : " portion"),
    carrier && item.straps?.length === 0 && "Sans fixation pour outils",
    item.straps?.length && "Attaches pour " + item.straps.map(s => strapLabels[s]).join(", "),
    item.swayPct && "Ballottement ×" + String(item.swayPct / 100).replace(".", ","),
    (item.hose || water?.type === "poche") && "Accès direct au tuyau dans un sac compatible",
    water?.type === "flasque_filtrante" && "Permet de filtrer les sources non balisées dans le jeu",
    ["poles", "rope"].includes(item.kind) && "Deux mains",
    item.kind !== "meal" && item.defaultSlot && slotNames[item.defaultSlot],
  ].filter(Boolean).join(" · ");
}
// Group only interchangeable portions. Each flavour retains its stock and purchase ID.
function variants(list) {
  const groups = new Map();
  for (const i of list) {
    const food = i.kind === "food" && product(i.id)?.alimentation;
    const key = food
      ? JSON.stringify([food, i.massG, i.volumeMl, i.price, i.defaultSlot, i.exclusive, i.available])
      : i.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  return [...groups.values()];
}

const routeGear = { crampons: "Crampons", axe: "Piolets", lamp: "Frontales", harness: "Baudriers", rope: "Cordes communes" };

export function optionalCrampons(gear) {
  return "Crampons facultatifs sur ce trajet · " + gear.surface + ".";
}

// The guardian, GPS and purchase preview share one reading of the loadout.
// Only the local inventory is known. A teammate can carry the common rope.
export function routeKit(gate, seconds, daylightS, fallback, title = "Matériel conseillé", checks, atHut = false) {
  if (!gate) return "";
  const gear = gate.gear;
  const pack = gear || fallback;
  if (!pack) return "";
  const night = Number.isFinite(daylightS) && seconds > daylightS;
  const rows = [];
  function item(kind, label, slot, equip, ready) {
    const owned = pack.items.filter(i => i.kind === kind);
    const usable = owned.filter(i => i.compatible !== false);
    const active = usable.find(i => i.qty && (!slot || i.slot === slot));
    let status = ready;
    if (active && kind === "lamp") {
      if (active.chargePct === 0 || active.remainingRealS === 0) status = "Batterie à changer";
      else if (pack.light < (gate.light || 1)) status = "Puissance à régler";
      else if (active.remainingRealS < seconds) status = "Autonomie insuffisante";
    } else if (!active) {
      if (kind === "rope") status = "À vérifier avec la cordée";
      else if (usable.some(i => i.qty)) status = equip;
      else if (usable.some(i => i.reserve)) status = "À reprendre dans le coffre";
      else status = owned.length ? "Modèle incompatible" : "À chercher dans le coffre";
    }
    if (status !== ready && !(kind === "crampons" && gear?.optional)) checks?.push(label);
    rows.push(row(label, status, status === ready ? "av-enough" : "av-short"));
    if (atHut && !usable.some(i => i.qty))
      rows.push(button("route-gear", "Coffre · " + routeGear[kind], kind));
  }
  if (gate.crampons || gear?.crampons) item("crampons", "Crampons", "worn", "À chausser", "Chaussés");
  if (gate.axe || gear?.axe) item("axe", "Piolet", "hand", "À prendre en main", "En main");
  if (gate.light || night) {
    const mode = gate.light === 2 ? " standard" : gate.light ? " éco" : "";
    item("lamp", "Frontale" + mode, "worn", "À mettre sur la tête", "Allumée");
  }
  if (gate.minimum > 1) {
    item("harness", "Baudrier", "worn", "À enfiler", "Enfilé");
    item("rope", "Corde commune", null, null, "Emportée");
  }
  if (!rows.length) return "";
  const context = [];
  if (gate.partyIce) context.push("Pour valider ce passage glaciaire en cordée, chacun doit chausser ses crampons, prendre son piolet en main et synchroniser son sac. Choisis des modèles pour glacier et pente raide.");
  else if (gear?.optional) context.push(optionalCrampons(gear));
  else if (gate.crampons || gear?.crampons) {
    const surface = gear?.surface || gear?.risk?.surface || (gear?.glacier ? "glacier" : "pente enneigée");
    const axe = gate.axe || gear?.axe;
    const terrain = [gear?.glacier && "au glacier", axe && "aux pentes raides"].filter(Boolean).join(" et ");
    const tools = axe ? "Crampons et piolet" : "Crampons";
    context.push(tools + " conseillés sur " + surface + (terrain ? " · modèles adaptés " + terrain : "") + ".");
  }
  if (gear?.risk && (!gate.firstBlock || gear.risk.atM < gate.firstBlock.atM))
    context.push("Risque de glissade vers " + metres(gear.risk.atM) + " sur " + gear.risk.surface + ".");
  if (gate.partyLight) context.push("À cette heure, chaque membre doit avoir une frontale allumée pour valider le passage.");
  if (night && !gate.light) context.push("Trajet prévu en partie de nuit.");
  if ((gate.partyIce || gate.partyLight) && title === "Matériel conseillé") title = "Matériel du passage";
  return "<h4>" + esc(title) + "</h4>" + (context.length ? note(context.join(" ")) : "") + rows.join("");
}

export function returnBudget(plan) {
  if (!plan?.outbound) return "";
  const leg = (name, stock, out, total, unit) => {
    const left = Math.max(0, stock - out);
    const back = Math.max(0, total - out);
    const balance = stock - total;
    const status = balance < 0 ? "Manque " + num(-balance) : "Reste " + num(balance);
    return row(name + " · " + num(left) + unit + " au demi-tour · " + num(back) + unit + " pour rentrer",
      status + unit, balance < 0 ? "av-short" : "av-enough");
  };
  return "<h4>Réserves au retour</h4>" +
    leg("Eau", plan.waterMl, plan.outbound.needMl, plan.needMl, " ml") +
    leg("Glucides", plan.carbsG, plan.outbound.needG, plan.needG, " g") +
    note("Estimation sans ravitaillement. Le manque inclut tout déficit sur l’aller.");
}

export function supplies(plan, title = "Provisions pour l’aller", controls = {}) {
  if (!plan) return "";
  const { waterMl, needMl, carbsG, needG, deficitMl, mixMl } = plan;
  const line = (name, have, need, unit, conditional = false) => {
    if (!need) return row(name + " · " + num(have) + unit + " emportés", "Besoin déjà couvert");
    const missing = Math.max(0, need - have);
    const status = missing ? "Manque " + num(missing) + unit : conditional ? "Vérifie la dilution" : "Suffisant";
    return row(name + " · " + num(have) + " / " + num(need) + unit, status, missing || conditional ? "av-short" : "av-enough");
  };
  return "<h4>" + title + "</h4>" + note("Emporté / besoin estimé sans ravitaillement.") +
    line("Eau", waterMl, needMl, " ml") + (controls.water || "") +
    line("Glucides", carbsG, needG, " g", mixMl > waterMl && needG > 0) + (controls.food || "") +
    returnBudget(plan) +
    (deficitMl ? note("Déficit au départ, hors trajet · " + num(deficitMl) + " ml") : "") + (controls.drink || "") +
    (mixMl > waterMl ? note("Prévoir " + num(mixMl) + " ml d’eau au total pour utiliser toutes les poudres.") : "");
}

// Both durations come from the simulation, in real seconds. At night the
// sunset clock is zero and tells us nothing about the time until sunrise.
export function daylightMargin(seconds, daylightS) {
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(daylightS) || daylightS <= 0) return "";
  const delta = Math.round(daylightS - seconds);
  if (!delta) return note("Arrivée prévue à la tombée de la nuit, hors pauses.");
  const amount = Math.abs(delta);
  const time = amount < 60 ? amount + " s" : Math.round(amount / 60) + " min";
  return note("≈ " + time + (delta < 0 ? " de marche après la tombée de la nuit" : " de marge avant la nuit") + ", hors pauses.");
}

function gearImpact(before, after, route) {
  const block = gate => gate.firstBlock?.reason || gate.reason;
  if (route && block(route.planned) && !block(route.current))
    return note("Trajet bloqué avec cet équipement · " + block(route.planned));
  if (Number.isFinite(route?.daylightS) && route.before > 0 && route.before <= route.daylightS && route.after > route.daylightS)
    return note("Avec cet équipement, la nuit devrait tomber en chemin. Vérifie ta frontale.");
  if (before.rain && after.rain === false) return note("Tu perds ta protection imperméable contre la pluie.");
  if (before.wind && after.wind === false) return note("Tu ne portes plus de coupe-vent.");
  if (before.hands > 0 && after.hands === 0) return note("Tes deux mains seront occupées. En chemin, libère une main pour sortir un encas.");
  if (before.filter && after.filter === false) return note("Sans filtre, prévois de l’eau potable ou des pastilles de purification.");
  return "";
}

export function comparison({ before, after, wait, route }, balance) {
  const yes = (b) => b ? "Oui" : "Non";
  const values = [
    ["Charge", "g", n => num(n) + " g"],
    ["Volume libre", "room", litres],
    ["Mains libres", "hands", num],
    ["Capacité en eau", "water", litres],
    ["Filtration", "filter", yes],
    ["Baudrier porté", "harness", yes],
    ["Corde emportée", "rope", yes],
    ["Isolation à sec", "clo", n => num(n, 2) + " clo"],
    ["Imperméable", "rain", yes],
    ["Coupe-vent", "wind", yes],
    ["Bâtons en main", "poles", yes],
    ["Piolet en main", "axe", yes],
    ["Crampons portés", "crampons", yes],
    ["Jumelles", "zoom", n => n ? "×" + n : "Aucune"],
    ["Glucides en portions", "food", n => num(n, 1) + " g"],
    ["Glucides à digérer", "carbs", n => num(n, 1) + " g"],
    ["Frontale en mode standard", "lamp", n => n == null ? "Aucune" : clock(n)],
  ];
  const rows = values.filter(([, k]) => before[k] !== after[k])
    .map(([label, k, fmt]) => row(label, fmt(before[k]) + " → " + fmt(after[k])));
  if (balance != null) rows.push(row("Solde après achat", balance < 0 ? "Il manque " + drops(-balance) : drops(balance)));
  if (wait) rows.push(row("Manipulation", num(wait) + " s de jeu"));
  if (route) {
    const status = (gate) => gate.firstBlock?.reason || gate.reason || gate.partyAdvice || gate.advice ||
      (gate.gear?.risk ? "Risque de glissade sur " + gate.gear.risk.surface : "Aucun blocage détecté");
    const old = status(route.current), next = status(route.planned);
    rows.push(
      "<h4>" + metres(route.metres) + " · D+ " + metres(route.up) + "</h4>",
      row("En mouvement", clock(Math.round(route.before)) + " → " + clock(Math.round(route.after))),
      row("Accès", old === next ? next : old + " → " + next),
      note("Estimation à effort constant, hors pauses. Le jeu vérifie chaque passage sur place."),
      route.metres > 0 ? routeKit(route.planned, route.after, route.daylightS, null, "Matériel prévu") : "",
      supplies(route.supplies, "Provisions prévues"),
    );
  }
  return gearImpact(before, after, route) + rows.join("");
}

function sleepSite(site) {
  if (!site) return "";
  const points = site.deltaPoints;
  const delta = (points > 0 ? "+" : "") + points + (Math.abs(points) === 1 ? " point" : " points");
  return note([site.direction, site.ground, "Pente " + num(site.slope) + " %", site.wind].filter(Boolean).join(" · ")) +
    row("Effet du site", delta) +
    note("Écart de récupération par rapport à un sol plat et dégagé, par vent de côté.");
}

export function sleepDetails(night, preview) {
  const conditions = night.minTempC == null ? "" : [
    (preview ? "" : "Mini ") + num(night.minTempC) + " °C",
    "Vent " + num(night.peakWindKmh) + " km/h",
    "Précipitations " + num(night.peakRainMmH) + " mm/h",
  ].join(" · ");
  return row(preview ? "Récupération estimée" : "Récupération du sommeil", num(night.qualityPct) + " %") +
    note([night.shelter, night.duvet || "Sans duvet", night.pad || "Sans matelas"].join(" · ")) +
    sleepSite(night.site) +
    (conditions ? note(conditions) : "") +
    (night.weatherMissing ? note(conditions ? "Météo partiellement disponible." : "Météo indisponible · Estimation prudente.") : "") +
    note("Réduction de la fatigue restante des jambes, des bras, du cœur et du mental.");
}

function campWarning(camp) {
  switch (camp?.status) {
    case "noShelter": return "Abri absent";
    case "unknown": return "Terrain indisponible · Recalcule après le chargement";
    case "blocked": return "Change d’étape ou de couchage, aucun emplacement testé ne convient";
    default: return "";
  }
}

export function nearbyPitch(camp) {
  if (camp?.status === "blocked") return "Aucun emplacement accessible trouvé dans les 72 mètres testés.";
  if (!camp || camp.status !== "site") return campWarning(camp || {}) || "Terrain indisponible.";
  const where = camp.offset ? "Avance de " + num(camp.offset) + " m · Cap " + camp.bearing +
    " puis actualise les emplacements." : "Tu peux rester ici.";
  return where + " " + camp.shelter + " · Orientation " + camp.direction + " · Pente " + num(camp.slope) + " %";
}

function campAdvice(camp) {
  if (!camp) return "";
  const warning = campWarning(camp);
  if (warning) return '<p class="av-warning">' + esc(warning) + ". Suite calculée sans repas au camp ni sommeil.</p>";
  const location = camp.offset ? "Depuis le repère · " + num(camp.offset) + " m · Cap " + camp.bearing : "Au repère d’arrivée";
  return note(location + ". " + camp.shelter + " · Orientation " + camp.direction + " · Pente " + num(camp.slope) + " %") +
    (camp.offset ? note("Aller-retour de " + num(2 * camp.offset) + " m inclus dans la marche de l’étape suivante.") : "");
}

const hutServices = { sleep: "Dortoir", "half-board": "Demi-pension" };

function stayDetails(stay) {
  if (!stay) return "";
  const { night, cost, remaining, closed, missing } = stay;
  const service = hutServices[night.service];
  return row(service + " · " + night.hours + " h", drops(cost)) +
    row("Solde estimé", drops(remaining)) +
    (closed ? note("Service chaud fermé à l’arrivée estimée. Choisis le dortoir ou change ton étape.") : "") +
    (missing ? row("Il manque", drops(missing), "av-short") : "") +
    (closed || missing ? '<p class="av-warning">Suite calculée sans cette nuit ni ses repas.</p>' : "");
}

function hutBudget(cost, balance) {
  if (!cost) return "";
  return '<div class="av-night-budget">' + row("Nuits en refuge", drops(cost)) +
    row("Solde actuel", drops(balance)) + '</div>' +
    (cost > balance ? row("Il manque au total", drops(cost - balance), "av-short") : "") +
    note("Budget indicatif, sans réservation ni paiement automatique.");
}

const campMeals = { dinner: "Dîner", both: "Dîner et petit-déjeuner", breakfast: "Petit-déjeuner", none: "Sans cuisson" };
const campLight = { off: "Éteinte", halfHour: "30 min", hour: "1 h", twoHours: "2 h", overnight: "Jusqu’au réveil" };

function campShortage(usage) {
  const lamp = usage?.lantern;
  return usage?.dinner?.missing || usage?.breakfast?.missing || (lamp && lamp.usedS < lamp.needS);
}

// A simmer plus sleep can leave a fraction of a minute. Keep it visible
// when the player is budgeting the last charge.
function campLightTime(seconds) {
  if (seconds < 60 || seconds % 60 === 0) return lanternTime(seconds);
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + " h " : "") + Math.floor(seconds / 60) % 60 + " min " + seconds % 60 + " s de jeu";
}

function campDetails(budget) {
  if (!budget) return "";
  const { options, usage } = budget;
  const choices = note(campMeals[options.meals] + " · Lanterne · " + campLight[options.light]);
  if (!usage) return choices;
  const { dinner, breakfast, lantern } = usage;
  const meal = (title, result) => result?.served ? row(title, result.served) :
    result?.missing ? row(title, "Repas chaud manquant", "av-short") + note(result.missing) : "";
  return choices + meal("Dîner", dinner) + meal("Petit-déjeuner", breakfast) +
    (!breakfast && ["both", "breakfast"].includes(options.meals) ? note("Pas de petit-déjeuner prévu sans sommeil.") : "") +
    (dinner || breakfast ? row("Gaz utilisé", num(usage.gasUsedG) + " g") +
      note("Reste après le bivouac · " + num(usage.gasLeftG) + " g de gaz · Allumages " + num(usage.ignitionsLeft) +
        " · Dîners " + num(usage.dinnersLeft) + " · Petits-déjeuners " + num(usage.breakfastsLeft)) : "") +
    (lantern ? (lantern.name ? row(lantern.name, lantern.leftS ? "Reste " + campLightTime(lantern.leftS) : "Déchargée") :
      row("Lanterne", "Absente du sac", "av-short")) +
      (lantern.usedS < lantern.needS ? row("Éclairage manquant", campLightTime(lantern.needS - lantern.usedS), "av-short") : "") : "");
}

function campTotals(camps, cooking) {
  const uses = camps.map(leg => leg.supplies.campBudget?.usage).filter(Boolean);
  const meals = uses.flatMap(u => [u.dinner, u.breakfast]).filter(Boolean);
  const served = meals.filter(m => m.served).length;
  const required = meals.length;
  const gasGap = required * cooking.costG - cooking.gasG;
  const sparkGap = required - cooking.ignitions;
  const lamps = uses.map(u => u.lantern).filter(Boolean);
  const light = lamps.reduce((s, l) => s + l.needS, 0);
  const missing = lamps.reduce((s, l) => s + l.needS - l.usedS, 0);
  return (required ? row("Repas chauds au bivouac", served + " / " + required, served < required ? "av-short" : "") +
    row("Allumages nécessaires", num(required)) +
    (cooking.costG ? row("Gaz nécessaire", num(required * cooking.costG) + " g") : "") +
    (gasGap > 0 ? row("Gaz à ajouter", num(gasGap) + " g", "av-short") : "") +
    (sparkGap > 0 ? row("Allumages à ajouter", num(sparkGap), "av-short") : "") : "") +
    (light ? row("Éclairage prévu", campLightTime(light)) +
      (missing ? row("Éclairage manquant", campLightTime(missing), "av-short") : "") +
      note("Le calcul utilise la lanterne la plus chargée du sac, sans recharge ni changement pendant la nuit. Les durées fixes indiquent une consommation de batterie sans ajouter de pause.") : "");
}

function stagePhysiology(f) {
  if (!f.arrival) return "";
  const reading = (label, state) => {
    const balance = (state.balanceMl > 0 ? "+" : "") + num(state.balanceMl) + "\u00a0ml";
    return note(label + " · Glycogène " + num(state.glycogenG) + "\u00a0g · Bilan hydrique " + balance +
      " · Fatigue des jambes " + num(state.legsPct) + "\u00a0%");
  };
  return row("Charge au départ", num(f.startMassG / 1000, 3) + " kg") +
    reading("À l’arrivée", f.arrival) +
    campAdvice(f.camp) +
    (f.approach ? note("Jusqu’au camp · " + num(f.approach.needMl) + " ml d’eau · " + num(f.approach.needG) + " g de glucides") +
      (f.approach.fills.length ? note("Plein vers le camp · " + f.approach.fills.join(", ")) : "") +
      (f.approach.skipped.length ? note("Sans filtre, arrêt écarté · " + f.approach.skipped.join(", ")) : "") : "") +
    (f.campBudget ? campDetails(f.campBudget) : f.meal ? row("Repas prévu", f.meal) : "") +
    stayDetails(f.stay) +
    (f.morning ? (f.refuge ? "" :
      row(f.shelter, "Récupération " + num(f.recoveryPct) + " %")) + reading(f.campBudget?.usage?.breakfast?.served ? "Après le petit-déjeuner" : "Au réveil", f.morning) : "");
}

function stageReport(s, legs) {
  const { cooking, shelters, duvet, pad, comfortC, supplies: stock } = s.autonomy;
  const offset = s.stages.saved?.plan.completed ?? 0;
  const nights = legs.length - 1;
  const camps = legs.slice(0, -1).filter(leg => !leg.supplies.refuge);
  const shortage = legs.findIndex(leg =>
    leg.supplies.stay?.missing || leg.supplies.missingMl || leg.supplies.missingG ||
    leg.supplies.approach?.missingMl || leg.supplies.approach?.missingG || campShortage(leg.supplies.campBudget?.usage));
  let first = -1;
  let total = 0, climb = 0;
  const rows = legs.map(({ name, metres: length, up, seconds, supplies: f, temperature, direct, access }, i) => {
    total += length;
    climb += up;
    const camp = i < nights && !f.refuge;
    const warnings = [];
    if (access.firstBlock || access.reason) warnings.push(access.firstBlock?.reason || access.reason);
    else if (access.closed || access.minimum > s.status.size || access.unresolvedM)
      warnings.push("Accès à vérifier avant le départ");
    if (direct) warnings.push("Liaison directe hors réseau");
    if (f.approach?.missingMl) warnings.push("Vers le camp · Manque " + num(f.approach.missingMl) + " ml d’eau");
    if (f.approach?.missingG) warnings.push("Vers le camp · Manque " + num(f.approach.missingG) + " g de glucides");
    if (camp && !f.camp && !shelters.length) warnings.push("Abri absent · Aucune récupération nocturne prévue");
    if (f.sleepWalkS) warnings.push("Nuit impossible · Il manque " + num(Math.ceil(f.sleepWalkS / 60)) + " min de marche. La suite est calculée sans sommeil.");
    const issue = campWarning(f.camp);
    const pitch = camp && !issue;
    if (pitch && (!duvet || !pad)) warnings.push("Couchage incomplet");
    if (pitch && temperature != null && comfortC != null && temperature < comfortC)
      warnings.push("À l’arrivée, " + num(temperature, 1) + " °C actuellement. Confort du duvet à partir de " + num(comfortC) + " °C.");
    const gap = Math.max(f.capacityGapMl || 0, f.approach?.capacityGapMl || 0);
    if (gap) warnings.push("Capacité à ajouter entre deux pleins · " + num(gap) + " ml");
    const alert = issue || campShortage(f.campBudget?.usage) || f.stay?.closed || f.stay?.missing || warnings.length || f.missingMl || f.missingG;
    if (alert && first < 0) first = i;
    const line = (label, need, left, missing, unit) => row(label + " · " + num(need) + unit,
      missing ? "Manque " + num(missing) + unit : "Reste " + num(left) + unit, missing ? "av-short" : "");
    return '<section class="av-stage-report" data-leg="' + i + '" tabindex="-1"><h3>' +
      esc((offset + i + 1) + ". " + name) +
      (pitch ? " · Bivouac" : f.refuge ? " · Nuit en refuge" : "") +
      (alert ? " <span>" + (issue ? "Bivouac à revoir" : "À vérifier") + "</span>" : "") + "</h3>" +
      note(metres(length) + " · D+ " + num(up) + " m · " + clock(Math.ceil(seconds)) + " en marche") +
      line("Eau", f.needMl, f.leftMl, f.missingMl, " ml") +
      line("Glucides", f.needG, f.leftG, f.missingG, " g") +
      (f.fills.length ? note("Faire le plein · " + f.fills.join(", ")) : note("Aucun plein prévu.")) +
      (f.skipped.length ? note("Sans filtre, arrêt écarté · " + f.skipped.join(", ")) : "") +
      stagePhysiology(f) +
      warnings.map(w => '<p class="av-warning">' + esc(w) + "</p>").join("") + "</section>";
  });
  const target = shortage >= 0 ? shortage : first;
  const message = (shortage >= 0 ? "Manque dès l’étape " : "Vérifier l’étape ") + (offset + target + 1);
  const distance = metres(total) + " · D+ " + num(climb) + " m";
  return '<div class="av-stages-result" tabindex="-1" role="region" aria-label="Bilan de l’itinéraire">' +
    (target < 0 ? row(distance, "Provisions suffisantes", "av-enough") :
      '<div class="av-line">' + distance + button("stage-alert", message, String(target), 'class="rh-thin"') + '</div>') +
    hutBudget(legs.reduce((sum, leg) => sum + (leg.supplies.stay?.cost ?? 0), 0), s.status.drops) +
    campTotals(camps, cooking) +
    (stock.deficitMl ? note("Déficit initial de " + num(stock.deficitMl) + " ml ajouté aux besoins de marche.") : "") +
    rows.join("") +
    (stock.mixMl ? note("Pour utiliser toutes tes poudres, vérifie que tu peux préparer " + num(stock.mixMl) + " ml de boisson.") : "") +
    note("Effort et météo du moment. Le calcul suit le sac et la fatigue, avec des prises régulières. Aucun achat de provisions prévu." +
      (camps.length ? " Les emplacements sont indicatifs. Vérifie le terrain et l’orientation sur place avant de monter ton abri." : "")) +
    "</div>";
}

// Comparisons use the saved reference. A fresh estimate is displayed separately.
function comparisonTable(title, planned, actual) {
  function metric(label, target, measured, format = num, suffix = "") {
    const delta = measured - target;
    const sign = delta < 0 ? "−" : delta > 0 ? "+" : "";
    return '<tr><th scope="row">' + label + "</th><td>" + format(target) + "</td>" +
      (actual ? "<td>" + format(measured) + "</td><td>" + sign + format(Math.abs(delta)) + suffix + "</td>" : "") + "</tr>";
  }
  const p = planned.form;
  const a = actual?.form;
  return '<table class="av-plan-table" aria-label="' + esc(title) + '"><thead><tr>' +
    '<th scope="col">Marche</th><th scope="col">Prévu</th>' +
    (actual ? '<th scope="col">Réel</th><th scope="col">Écart</th>' : "") + "</tr></thead><tbody>" +
    metric("Distance (m)", planned.metres, actual?.metres) +
    metric("D+ (m)", planned.up, actual?.up) +
    metric("Durée", planned.seconds, actual?.seconds, clock) +
    (p ? '<tr><th colspan="' + (actual ? 4 : 2) + '">À l’arrivée</th></tr>' +
      metric("Glycogène (g)", p.glycogenG, a?.glycogenG) +
      metric("Bilan hydrique (ml)", p.balanceMl, a?.balanceMl) +
      metric("Fatigue des jambes (%)", p.legsPct, a?.legsPct, num, " pt") : "") +
    "</tbody></table>";
}

function planProgress({ plan, names }) {
  const { completed, comparisons = [] } = plan;
  const list = names.map((name, i) => {
    const title = (i + 1) + ". " + (name || "Lieu indisponible");
    const status = i < completed ? "Validée" : i === completed ? "Prochaine" : "À venir";
    const leg = comparisons[i];
    if (!leg) return row(title, status, i < completed ? "av-enough" : "");
    const { planned, actual, direct, interrupted } = leg;
    let lodging = "";
    if (i + 1 < names.length) {
      if (leg.refuge) lodging = leg.stay?.closed || leg.stay?.missing ? " · Nuit en refuge à revoir" : " · Nuit prévue en refuge";
      else lodging = campWarning(leg.camp) || campShortage(leg.campBudget?.usage) ? " · Bivouac à revoir" : " · Bivouac prévu";
    }
    return '<section class="av-stage-report"><h3>' + esc(title) + "</h3><small>" + status +
      (actual ? " · " + metres(actual.metres) + " · " + clock(actual.seconds) : " · Prévision enregistrée") +
      lodging +
      "</small>" + stayDetails(leg.stay) + campAdvice(leg.camp) + campDetails(leg.campBudget) + comparisonTable(title, planned, actual) +
      (actual ? note("Le GPS prévoit le trajet jusqu’au repère. La mesure s’arrête dès que le passeport valide l’arrivée dans son périmètre.") : "") +
      (direct ? note("Prévision en liaison directe hors réseau.") : "") +
      (interrupted ? note("Retour par les secours pendant cette étape. Seule la marche est comptée.") : "") + "</section>";
  }).join("");
  const done = comparisons.slice(0, completed).filter(c => c?.actual);
  const sum = key => done.reduce((total, c) => ({
    metres: total.metres + c[key].metres, up: total.up + c[key].up, seconds: total.seconds + c[key].seconds,
  }), { metres: 0, up: 0, seconds: 0 });
  const title = "Cumul des " + done.length + " étapes comparées";
  return list + (done.length > 1 ? '<section class="av-stage-report"><h3>' + title + "</h3>" +
      comparisonTable(title, sum("planned"), sum("actual")) + "</section>" : "") +
    (done.length ? note("Un écart positif indique une valeur supérieure à la prévision. Durées hors pauses et nuits. Écart de fatigue en points de pourcentage.") : "") +
    (comparisons.filter(Boolean).length < names.length ? note("Les étapes enregistrées sans prévision restent sans comparaison.") : "");
}

function traverseProgress(saved) {
  const { completed, comparisons } = saved.plan;
  return saved.names.map((name, i) => {
    const leg = comparisons[i];
    const measure = leg.actual || leg.planned;
    const label = i < completed ? "Validée" : i === completed ? "Prochaine" : "Prévue";
    return row((i + 1) + ". " + name, label + " · " + num(measure.metres / 1000, 1) + " km",
      i === completed ? "av-enough" : "") +
      (leg.direct && !leg.actual ? note("Liaison hors réseau") : "");
  }).join("");
}

function savedItinerary(s) {
  const { saved, places, result, confirm } = s.stages;
  const { ids, completed } = saved.plan;
  if (confirm && saved.plan.traverse && completed < ids.length)
    return "<h3>Abandonner la traversée ?</h3>" +
      row("Étapes validées", completed + " / " + ids.length) +
      row("Marche en jeu", saved.elapsed == null ? "Hors classement · Secours" : clock(saved.elapsed)) +
      impactNote("Tu devras repartir de la première étape." + (saved.elapsed == null ? "" : " Ce chrono ne sera pas classé.")) +
      note("Tes visites, tes records et ta sortie restent enregistrés.") +
      actions(button("plan-cancel", "Annuler"), button("plan-clear", "Abandonner"));
  if (confirm) return note("Effacer ce plan, ses prévisions et ses bilans ? Tes visites et ton guidage restent inchangés.") +
    actions(button("plan-cancel", "Annuler"), button("plan-clear", "Effacer le plan"));
  const done = completed === ids.length;
  const next = ids[completed];
  const canEstimate = !done && ids.slice(completed).every((id, i) => places.some(p => p.id === id && (i || !p.here)));
  const guide = !done && saved.names[completed] && !s.status.camp;
  const remaining = saved.plan.comparisons?.slice(completed) ?? [];
  const cost = remaining.reduce((sum, leg) => sum + (leg?.stay?.cost ?? 0), 0);
  const trek = saved.plan.traverse;
  return (trek ? "<h3>" + (done ? "Traversée terminée" : "Traversée · " + ids.length + " jours") + "</h3>" : "") +
    (trek ? row("Marche en jeu", saved.elapsed == null ? "Hors classement · Secours" : clock(saved.elapsed)) : "") +
    (trek && !done && saved.elapsed == null ? note("Le secours a annulé le classement. Tu peux reprendre à l’étape " + (completed + 1) + " sans chrono.") : "") +
    (saved.best ? row("Record personnel", clock(saved.best.seconds)) : "") +
    row(done ? "Plan terminé" : "Étapes validées", completed + " / " + ids.length) +
    (cost && !result ? row("Nuits à venir · Plan enregistré", drops(cost)) : "") +
    (trek ? traverseProgress(saved) : "") +
    (done ? "" : note("Rejoins chaque arrivée dans l’ordre, à pied ou avec le guidage. Le carnet valide le passage sur place.")) +
    (!done && s.status.camp ? note("Replie ton abri pour lancer le guidage.") : "") +
    (!done && !canEstimate ? note("Pour recalculer la suite, porte un GPS ou consulte le gardien. Vérifie que le prochain lieu est disponible et que tu as quitté son périmètre.") : "") +
    (guide || canEstimate ? actions(guide ? main("plan-guide", "Guider vers l’étape " + (completed + 1), next) : "",
      canEstimate ? button("stage-estimate", "Recalculer la suite") : "") : "") +
    actions(!trek && !done && places.length ? button("plan-edit", "Modifier la suite") : "", button("plan-forget", trek && !done ? "Abandonner la traversée" : "Effacer le plan")) +
    (trek ? "" : planProgress(saved)) +
    (result ? note("Nouvelle estimation depuis ta position. Les prévisions enregistrées restent inchangées.") + stageReport(s, result) : "");
}

function overnight(plan, i, number, guarded) {
  const stay = guarded && plan.stays?.[i];
  const camp = plan.camps?.[i];
  function field(key, label, values, current) {
    const options = Object.entries(values).map(([id, value]) =>
      '<option value="' + id + '"' + (id === current ? " selected" : "") + '>' + esc(value) + '</option>');
    return '<label>' + label + '<select class="rh-compact" data-' + key + '="' + i +
      '" aria-label="' + label + ' après l’étape ' + number + '">' + options.join("") +
      '</select><span class="rh-choice-value" aria-hidden="true">' + esc(values[current]) + '</span></label>';
  }
  const lodging = guarded ? field("night", "Nuit", {
    camp: "Bivouac",
    sleep: hutServices.sleep + " · " + drops(plan.rates.sleep),
    "half-board": hutServices["half-board"] + " · " + drops(plan.rates["half-board"]),
  }, stay?.service ?? "camp") : '<strong>Bivouac</strong>';
  const settings = stay
    ? field("hours", "Sommeil", { 4: "4 h", 5: "5 h", 6: "6 h", 7: "7 h", 8: "8 h" }, String(stay.hours)) +
      (stay.service === "half-board" ? '<small>Dîner et petit-déjeuner inclus si le service chaud est ouvert à l’arrivée.</small>' : "")
    : field("meals", "Repas", campMeals, camp?.meals ?? "dinner") +
      field("light", "Lanterne", campLight, camp?.light ?? "off");
  return '<div class="av-overnight" data-overnight="' + i + '" role="group" aria-label="Nuit après l’étape ' +
    number + '">' + lodging + settings + '</div>';
}

export function itinerary(s) {
  const plan = s.stages;
  if (!plan) return "";
  const saved = plan.saved?.plan;
  const offset = saved?.completed ?? 0;
  if (saved?.ids.length && !plan.editing) return savedItinerary(s);
  if (!plan.places.some(p => !p.here && p.id !== saved?.ids[offset - 1]))
    return note("Porte un GPS et découvre des lieux ou consulte le gardien d’un refuge pour préparer un itinéraire.") +
      (saved?.ids.length ? actions(button("plan-cancel", "Annuler")) : "");
  const ids = plan.ids || [""];
  const fields = ids.map((id, i) => {
    const places = plan.places.filter(p => i ? p.id !== ids[i - 1] : !p.here && p.id !== saved?.ids[offset - 1]);
    const number = offset + i + 1;
    const destination = places.find(p => p.id === id);
    const ambiguous = destination && places.some(p => p.id !== id && p.name === destination.name);
    const label = destination && (ambiguous ? destination.name + " · " + destination.kind : destination.name);
    const night = destination && i + 1 < ids.length ? overnight(plan, i, number, destination.guarded) : "";
    return '<div class="av-leg-picker"><label><span>' + number + '</span><select data-stage="' + i +
      '" class="rh-compact" aria-label="Arrivée de l’étape ' + number + '"><option value="">Choisir une arrivée</option>' +
      places.map(p => '<option value="' + esc(p.id) + '"' + (id === p.id ? " selected" : "") + '>' +
        esc(p.name + " · " + p.kind) + "</option>").join("") + "</select>" +
      (label ? `<span class="rh-choice-value" aria-hidden="true">${esc(label)}</span>` : "") + "</label>" +
      (ids.length > 1 ? button("stage-remove", "×", String(i), 'class="rh-quiet" aria-label="Retirer l’étape ' + number + '"') : "") + night + "</div>";
  });
  const ready = ids.every(Boolean);
  const cost = plan.stays?.reduce((sum, stay) => sum + (stay ? plan.rates[stay.service] : 0), 0);
  return (saved?.ids.length ? '<div class="av-edit-plan">' +
    note("Enregistrer la suite remplace ses prévisions et redémarre la mesure ici. Les étapes validées et leurs bilans sont conservés.") +
    button("plan-cancel", "Annuler", "", 'class="rh-quiet"') + '</div>' : "") +
    note("Départ ici · " + plan.limit + " étapes maximum. Pleins aux sources accessibles et aux refuges gardés intermédiaires.") +
    '<div class="av-stages">' + fields.join("") +
    (plan.result ? stageReport(s, plan.result) : hutBudget(cost, s.status.drops)) +
    (ready ? "" : note("Choisis une arrivée pour chaque étape avant de poursuivre.")) + actions(
      ids.length + offset < plan.limit ? button("stage-add", "+ Étape", "", 'class="rh-thin"' + (ready ? "" : " disabled")) : "",
      button("plan-save", "Enregistrer", "", 'class="' + (plan.result ? "av-primary" : "rh-quiet") + '" aria-label="' +
        (saved?.ids.length ? "Enregistrer la suite" : "Enregistrer le plan") + '"' + (ready ? "" : " disabled")),
      button("stage-estimate", "Estimer", "", 'class="' + (plan.result ? "rh-quiet" : "av-primary") + '"' +
        (ready ? "" : " disabled"))) + "</div>";
}

function provisions(s) {
  if (!s.autonomy) return "";
  const { cooking: k, shelters, duvet, pad, capacityMl, supplies: food } = s.autonomy;
  const alerts = [];
  if (!capacityMl) alerts.push("Aucun contenant pour l’eau");
  else if (!food.waterMl) alerts.push("Réserve d’eau vide");
  else if (food.mixMl > food.waterMl) alerts.push("Il manque " + num(food.mixMl - food.waterMl) + " ml pour les poudres");
  const cooking = k.portions || k.stove || k.gasG || k.ignitions;
  if (cooking) {
    const missing = [];
    if (!shelters.length) missing.push("un abri");
    if (!k.stove) missing.push("un réchaud");
    if (!k.portions) missing.push("une ration");
    const gas = k.costG * k.portions - k.gasG;
    if (gas > 0) missing.push(num(gas) + " g de gaz");
    else if (!k.gasG) missing.push("du gaz");
    const lights = k.portions - k.ignitions;
    if (lights > 0) missing.push(num(lights) + (lights > 1 ? " allumages" : " allumage"));
    else if (!k.ignitions) missing.push("un briquet");
    if (missing.length) alerts.push("Pour cuisiner, il manque " + new Intl.ListFormat("fr").format(missing));
  }
  if (!shelters.length && !cooking && (duvet || pad)) alerts.push("Bivouac · abri manquant");
  if (shelters.length && (!duvet || !pad))
    alerts.push("Couchage · " + (!duvet && !pad ? "sans duvet ni matelas" : !duvet ? "sans duvet" : "sans matelas"));
  if (s.pack.items.some(i => i.qty && i.lanternS && !i.remainingS)) alerts.push("Lanterne à recharger");
  const value = (label, text) => `<span>${label} <b>${text}</b></span>`;
  return `<div class="av-provisions" aria-label="Provisions emportées">
    ${value("Glucides", num(food.carbsG || 0) + " g")}
    ${s.hasFilter ? "<span>Filtration disponible</span>" : ""}
    ${cooking ? value("Repas chauds", num(k.meals) + " / " + num(k.portions)) : ""}
    ${k.stove ? value("Gaz", num(k.gasG) + " g") + value("Allumages", num(k.ignitions)) : ""}
    ${alerts.map(text => `<small>${esc(text)}</small>`).join("")}
  </div>`;
}

function lanternRow(label, item, active) {
  return row(label, lanternTime(active?.remaining ?? item.remainingS), active ? "av-lantern-time" : "");
}

function campLighting(s) {
  const lamps = s.pack.items.filter(i => i.lanternS && i.qty && i.slot === "bag");
  if (!lamps.length) return "";
  const { camp, rest } = s.status;
  const rows = lamps.map(i => {
    const active = camp.lantern?.id === i.id ? camp.lantern : null;
    const runtime = lanternRow(i.name + (active ? " · Allumée" : ""), i, active);
    if (!i.remainingS || camp.cooking || rest) return runtime;
    return runtime + actions(active ? button("lantern-off", "Éteindre", i.id) :
      button("lantern-on", camp.lantern ? "Changer de lanterne" : "Allumer", i.id));
  });
  return "<h3>Éclairage</h3>" + rows.join("") +
    (camp.lantern ? note("La lanterne reste allumée pendant le sommeil.") : "") +
    (lamps.some(i => !i.remainingS) ? note("Recharge gratuite en refuge gardé.") : "");
}

function kitchen(k) {
  if (!k) return "";
  const ingredients = row("Gaz disponible", num(k.gasG) + " g") +
    row("Allumages disponibles", num(k.ignitions));
  const cost = k.stove ? row(k.stove, num(k.costG) + " g de gaz par repas") : "";
  return "<h3>Cuisine</h3>" + cost + ingredients + (k.error ? note(k.error) :
    note(k.igniter + " · Un allumage par repas. Tu manges dès la fin de la cuisson.") +
    actions(...k.meals.map(m => button("cook", "Cuisiner · " + m.name + " (" + m.qty + ") · " +
      num(m.carbsG) + " g de glucides · " + clock(Math.ceil(m.seconds / ADVENTURE_SPEED)), m.id))));
}

function siteEstimate(site) {
  const recovery = site.qualityPct == null ? "" : "Récupération estimée · " + num(site.qualityPct) + " %";
  return [site.wind, recovery, site.weatherMissing ? "Météo indisponible" : ""].filter(Boolean).join(" · ");
}

function pitchChoices(item, sites) {
  const name = esc(item.name);
  if (!sites?.length) return note("Terrain indisponible. Actualise les emplacements.");
  const valid = sites.filter(site => !site.error);
  if (!valid.length) {
    const reasons = [...new Set(sites.map(site => site.error))];
    return "<h4>" + name + "</h4>" + note("Aucun emplacement disponible. " + reasons.join(" ")) +
      note("Après un déplacement ou le chargement du terrain, actualise la liste.") +
      button("camp-preview", "Examiner en 3D", item.id);
  }
  const options = sites.map(site => {
    const description = site.error || [num(site.slope) + " %", site.ground].join(" · ");
    return '<option value="' + site.site + '" data-estimate="' + esc(siteEstimate(site)) + '"' +
      (site.error ? " disabled" : "") + ">" + esc(site.direction + " · " + description) + "</option>";
  });
  return '<div class="av-camp-sites"><label>' + name +
    '<select data-camp-site aria-label="Emplacement pour ' + name + '">' + options.join("") + '</select></label>' +
    '<span data-site-estimate aria-live="polite">' + esc(siteEstimate(valid[0])) + '</span>' +
    actions(button("camp-preview", "Aperçu 3D", item.id),
      main("pitch", "Monter · " + item.setupS / 60 + " min de jeu", item.id)) + "</div>";
}

function campFire({ camp, campFire, rest }) {
  if (!camp || camp.remaining || rest || !campFire) return "";
  if (campFire === "weather") return note("Feu éteint à cause du vent, de la pluie ou de la neige.");
  if (campFire === "ground") return note("Pas assez de terrain plat pour le feu.");
  if (campFire === "building") return "";
  return actions(button("camp-fire", campFire === "lit" ? "Éteindre le feu" : "Allumer le feu")) +
    note("Le feu éclaire le camp sans te réchauffer. Il s’éteint quand tu t’endors.");
}

function campRest(s, camp) {
  const { stage, sleepWalkS, napWalkS } = s.campRest || {};
  const wait = (seconds, goal) => note("Encore " + Math.ceil(seconds / 60) + " min de marche avant " + goal + ".");
  const night = sleepWalkS > 0
    ? wait(sleepWalkS, "la prochaine nuit")
    : (s.night ? sleepDetails(s.night, true) : "") +
      note("Une nuit complète termine l’étape et remet ses défis à zéro. Le froid peut persister au réveil.") +
      note("Pour le petit déjeuner au réveil, prévois une ration Café et tartines, un réchaud, du gaz et un allumage.");
  const nap = napWalkS === null ? note("Sieste déjà prise pendant cette étape.")
    : napWalkS > 0 ? wait(napWalkS, "la sieste")
    : napWalkS === 0 ? note("La sieste repose le mental selon le confort du bivouac, sans terminer l’étape.") : "";
  return row(camp.name, stage ? "Étape " + stage : "Abri installé") + night + nap +
    (napWalkS === 0 ? impactNote(napImpact(s.status)) : "") +
    (sleepWalkS > 0 && napWalkS !== 0 ? "" : note(restHint)) +
    actions(sleepWalkS > 0 ? "" : main("camp-sleep", "Dormir " + restTime(8 * 60), camp.id),
      napWalkS === 0 ? button("camp-nap", "Sieste de " + restTime(20), camp.id) : "",
      button("fold", "Replier l’abri", camp.id));
}

function bivouac(s) {
  const camp = s.status?.camp;
  const title = '<h3 class="av-camp-heading" tabindex="-1">Bivouac</h3>' + (camp?.direction && !s.night?.site ? row("Emplacement", camp.direction) : "") + (camp ? actions(button("camp-view", "Voir le bivouac en 3D")) : "");
  if (camp) {
    const lighting = camp.remaining ? "" : campLighting(s);
    const hearth = campFire(s.status);
    if (camp.cooking)
      return title + hearth + row("Cuisson en cours", camp.cooking.name) +
        '<p>Repas dans <b data-cook-time>' + clock(Math.ceil(camp.cooking.remaining / ADVENTURE_SPEED)) + "</b></p>" +
        note("Tu mangeras automatiquement à la fin de la cuisson.") + lighting;
    if (s.status.rest)
      return title + row(s.status.rest.kind === "nap" ? "Sieste en cours" : "Sommeil en cours", camp.name) +
        '<p>Réveil dans <b class="av-remain">' + clock(Math.ceil(s.status.rest.remaining)) + "</b></p>" +
        (canWake(s.status.rest) ? actions(main("wake", "Se réveiller"),
          s.status.rest.kind === "sleep" ? button("camp-dream", "Rêver") + button("camp-inside", "Sous la toile") : "") : "") + lighting;
    if (camp.remaining > 0)
      return title + row(camp.name, "Montage en cours") +
        '<p>Temps restant · <b data-camp-time>' + clock(Math.ceil(camp.remaining / ADVENTURE_SPEED)) + "</b></p>" +
        actions(main("fold", "Annuler le montage", camp.id));
    return title + hearth + campRest(s, camp) + lighting + kitchen(s.pack.kitchen);
  }
  const shelters = s.pack.items.filter(i => i.setupS && i.qty);
  if (!shelters.length)
    return s.pack.items.some(i => i.qty && i.kind === "camp") ? title + note("Emporte une tente ou un tarp pour installer ton bivouac.") : "";
  const packed = shelters.filter(i => i.qty && i.slot === "bag");
  if (!packed.length) return "";
  if (s.here || s.atHut) return title + note("Éloigne-toi du refuge pour installer ton bivouac.");
  if (s.waterOrGlacier) return title + note("Rejoins la terre ferme, hors glacier, pour installer ton bivouac.");
  return title +
    note("Arrête-toi et choisis le côté où monter ton abri, à 3,6 m de toi. L’entrée te fera face. Les pentes estimées sont classées de la plus faible à la plus forte.") +
    packed.map(i => pitchChoices(i, s.campSites?.[i.id])).join("") +
    actions(button("camp-survey", "Chercher un terrain plat"), button("camp-refresh", "Actualiser les emplacements")) +
    '<p role="status" data-camp-survey hidden></p>';
}

const emptySlots = { shorts: "shorts", bottle: "flask", jacket: "jacket", middle: "insulation", top: "base", bag: "sac", shoes: "chaussures", lamp: "lamp" };
export function art(i, size = 160) {
  if (!i.id) return `<svg class="av-art" viewBox="0 0 64 64" aria-hidden="true"><use href="assets/race-pack.svg#${emptySlots[i.kind]}"/></svg>`;
  return `<canvas class="av-art" width="${size}" height="${size}" data-product="${esc(i.id)}" aria-hidden="true"></canvas>`;
}

const fold = (text = "") => text.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "");
function fullName(i) {
  const article = i.name?.endsWith("…") && product(i.id);
  return article ? [productName(article), article.variante].filter(Boolean).join(" · ") : i.name;
}
const matches = (i, key) => !key || departments[key]?.includes(i.kind) || (Object.hasOwn(routeGear, key) && i.kind === key);
function matchesSearch(i, words) {
  const article = product(i.id);
  const label = routeGear[i.kind] || climbingLabels[i.kind] || wornLabels[i.kind] || strapLabels[i.kind];
  const text = fold([fullName(i), label, ...(article?.alias || [])].join(" "));
  return words.every(word => text.includes(word));
}
const soldInShop = i => i.price > 0 || i.sponsored;
function inventoryRows(s, section) {
  const { items = [], shop = [] } = s.pack;
  if (section === "pack") {
    const carried = items.filter(i => i.qty);
    if (s.pack.tablets) carried.push({ id: "pastille-eau", kind: "tablet", name: "Pastille de purification", slot: "bag", qty: s.pack.tablets });
    return carried;
  }
  if (section === "shop")
    return shop.filter(i => soldInShop(i) && i.available && !i.owned && !i.seller && i.unlocked !== false);

  const stored = items.filter(i => i.reserve);
  const ids = new Set(stored.map(i => i.id));
  const offers = shop.filter(i => !i.owned && !ids.has(i.id) && !soldInShop(i)).map(i => {
    const reason = i.unlocked === false ? i.requirement || "Succès requis" : i.seller ||
      (!i.available ? "Hors service" : "");
    return { ...i, offer: true, reason };
  });
  return [...stored, ...offers.sort((a, b) => Number(!!a.reason) - Number(!!b.reason))];
}

function groups(ui, stock) {
  const query = fold(ui.query || "").trim();
  const words = query.split(/\s+/);
  const shopping = ui.section === "shop";
  const compatible = (ui.category === "axe" || ui.category === "crampons") && ui.compatibleTools;
  const list = stock.filter(i =>
    matches(i, ui.category) && (!compatible || compatible.includes(i.id)) && (!query || matchesSearch(i, words)));
  if (!shopping) return list.map(i => [i]);
  list.sort((a, b) => {
    if (ui.sort === "mass") return a.massG - b.massG;
    return a.price - b.price;
  });
  if (!ui.sort && !ui.category && !query) {
    // Surface one entry per family before the rest of the price-sorted catalogue.
    const kinds = ["bottle", "food", "care", "battery", "camp", "meal"];
    const first = kinds.map(kind => list.find(i => i.kind === kind)).filter(Boolean);
    return variants([...first, ...list.filter(i => !first.includes(i))]);
  }
  return variants(list);
}

function tile(group, selected, section, { pack, journey }, sort) {
  const i = group.find(x => x.id === selected) || group[0];
  if (i.kind === "tablet") return `<button class="av-item" data-av="tablet-pick" data-id="pastille-eau">
    <svg class="av-art" viewBox="0 0 64 64" aria-hidden="true">
      <ellipse cx="32" cy="38" rx="23" ry="17" fill="#709fb7"/>
      <ellipse cx="32" cy="32" rx="23" ry="17" fill="#e1f4fc"/>
      <path d="M17 44L47 20" stroke="#90bace" stroke-width="3"/>
    </svg><strong>${i.name}</strong><span class="av-meta">Glisser sur un contenant</span><b>×${num(i.qty)}</b>
  </button>`;
  const shop = section === "shop" || i.offer;
  const qty = section === "reserve" ? i.reserve : i.qty;
  const carbs = i.kind === "food" && (i.carbsG ?? product(i.id)?.alimentation?.glucides_g);
  const unit = shop && sort === "mass" ? num(i.massG) + " g"
    : shop && i.kind === "bag" ? litres(i.capacityMl)
    : shop && i.kind === "bottle" ? num(i.capacityMl) + " ml"
    : carbs ? num(carbs, 1) + " g de glucides"
    : i.kind === "meal" ? "Sur place"
    : i.kind === "bottle" && !shop ? esc(contentsLabel(i)) + (i.untreated ? " · non traitée" : "")
    : i.kind === "lamp" && !shop ? num(i.chargePct) + " %" : num(i.massG) + " g";
  const locked = i.reason;
  const slot = section === "reserve" ? "reserve" : i.slot;
  const location = slot === "reserve" ? slotNames.reserve : portionLocations(i, pack);
  const short = i.price > journey?.drops;
  const price = locked ? (i.unlocked === false ? "Verrouillé" : "Indisponible") : i.offer ? "À retirer" : i.sponsored ? "Offert"
    : `<span class="av-price" ${short ? "data-short" : ""} aria-label="${drops(i.price)}${short ? ", solde insuffisant" : ""}">${drop}${num(i.price)}</span>`;
  return `<button class="av-item" ${i.kind === "bottle" ? "data-tutorial-bottle" : ""} ${i.drinkName ? "data-mixed" : ""} ${locked ? 'data-locked="true"' : ""} ${section === "reserve" && i.reserve ? "data-stored" : ""} ${i.fromSlot ? `data-from="${esc(i.fromSlot)}"` : ""} data-av="pick" data-id="${esc(i.id)}" aria-pressed="${selected === i.id}">
    ${art(i)}<strong>${esc(i.name)}</strong>
    <span class="av-meta">${shop ? price : `<span data-slot="${esc(slot)}">${esc(location)}</span>`}
      <span>${unit}</span></span>
    ${locked ? `<small>${esc(locked)}</small>` : ""}
    ${group.length > 1 ? `<b>${group.length} goûts</b>` : qty > 1 ? `<b>×${qty}</b>` : ""}
    ${i.exclusive ? "<em>Exclusif</em>" : ""}
  </button>`;
}

const verbs = {
  ...storageLabels,
  hose: "Brancher le tuyau", worn: "Équiper", hand: "Prendre en main", bag: "Ranger dans le sac",
  strap: "Fixer au sac", pocket: "Fixer au porte-flasque", jacket: "Mettre dans la poche de veste", reserve: "Déposer dans le coffre",
};

function additions(item, pack) {
  // A held flask or connected hose still allows drinking while mixing is blocked.
  const reason = pack.handErrors?.fill || useError(item);
  const addToWater = (id, bottle, label) =>
    actionButton("eat", label, id, `data-bottle="${esc(bottle.id)}"`, reason);
  const carried = pack.items.filter(i => i.qty);
  const ops = [];
  const mixes = [];
  if (item.kind === "food") {
    const ml = dilution(item);
    for (const b of carried.filter(b => acceptsDose(b, ml)))
      mixes.push(addToWater(item.id, b, "Ajouter à " + b.name + " · " + (b.waterMl ? num(b.waterMl) + " ml" : "vide")));
    if (!mixes.length) ops.push(note("Il faut un contenant de " + num(ml) + " ml minimum sans boisson préparée."));
  }
  if (item.kind === "bottle") {
    if (acceptsTablet(item, pack))
      ops.push(addToWater("pastille-eau", item, "Ajouter une pastille de purification"));
    for (const powder of carried.filter(i => i.kind === "food" && dilution(i) > 0 && acceptsDose(item, dilution(i))))
      mixes.push(addToWater(powder.id, item, "Ajouter " + powder.name));
  }
  if (mixes.length && !reason) ops.push(impactNote(powderImpact));
  ops.push(...mixes);
  return ops;
}

const canRefill = i => i.kind === "bottle" && i.qty && (i.waterMl || 0) < i.capacityMl;

// Pack::fill_at_source changes the water quality of each topped-up container.
// Full bottles and ones with a tablet waiting for water keep their protection.
export function refillImpact(s) {
  if (s.here?.guarded || !s.filteredSource || s.hasFilter || s.pack.tablets) return;
  const clean = s.pack.items.filter(i => canRefill(i) && i.waterMl && !i.untreated && !i.pendingTablet);
  if (!clean.length) return;
  const ml = clean.reduce((sum, i) => sum + i.waterMl, 0);
  return {
    key: JSON.stringify([s.trip, s.water, clean.map(i => [i.id, i.waterMl])]),
    title: "Remplir sans traiter ?",
    lines: [
      "Tu mélangeras " + num(ml) + " ml d’eau potable à de l’eau non traitée.",
      "Tout le mélange sera non traité. Tu risques des nausées en le buvant.",
    ],
    confirm: "Remplir quand même",
  };
}

// Walking and freeing a hand can both outlast the initial inventory snapshot.
export function refillPlan(command) {
  const read = () => refillImpact(command("info", { view: "pack" }));
  const impact = read();
  return {
    impact,
    verify() {
      if (read()?.key !== impact?.key)
        throw Error("Le point d’eau ou le contenu du sac a changé. Vérifie le remplissage.");
    },
  };
}

// An item can span several pockets. Only the portion previews know which
// hand to free and how long retrieving the selected portion takes.
function portionMoves(source, pack) {
  const buttons = [];
  for (const {op, data, error, label, seconds} of dropChoices(source, pack).values()) {
    if (op !== "move" || (error && data.slot !== "hand")) continue;
    const attrs = [`data-slot="${esc(data.slot)}"`];
    if (data.fromSlot) attrs.push(`data-from="${esc(data.fromSlot)}"`);
    if (data.side) attrs.push(`data-side="${esc(data.side)}"`);
    buttons.push(actionButton("move", label + (seconds ? " · " + seconds + " s" : ""), source.id, attrs.join(" "), error));
  }
  const origin = source.side === "left" ? "Main gauche" : source.side === "right" ? "Main droite"
    : portionLocations(source, pack);
  return row("Déplacer 1 portion", origin) +
    (buttons.length ? actions(...buttons) : note(source.moveError || "Aucun déplacement possible."));
}

function useItem(i, s, reserve, stow) {
  if (reserve && !s.here?.guarded) return "";
  const wornLamp = !reserve && i.kind === "lamp" && i.slot === "worn";
  const moveError = wornLamp ? lampError(s.pack, i, 0) : i.moveError;
  const source = !reserve && i.portions && stow?.id === i.id && stow.fromSlot && selectedCargo(s.pack, stow);
  // Eating and depositing still use the simulator's first available portion.
  const origin = source && i.slot !== source.slot ? " · " + (zoneLabel(s.pack, i.slot) || slotNames[i.slot]) : "";
  const ops = [];
  if (!reserve) {
    const risk = i.untreated ? " · risque de nausée" : "";
    function use(op, label) {
      ops.push(main(op, label, i.id, useError(i)));
      if (i.handError && !s.pack.handActivity)
        ops.push(main("free-hands", "Libérer les mains" + risk, i.id));
    }
    if (i.id === "couverture" && !s.status?.cold?.blanket)
      use("blanket", "Déplier la couverture · 15 min de jeu");
    if (i.retrieveS) ops.push(note("Retirer et remettre le sac · " + i.retrieveS + " s de jeu"));
    if (i.kind === "food" && !dilution(i))
      use("eat", (i.slot === "bag" ? "Sortir et manger" : "Manger") + origin);
    else if (i.kind === "food" || i.kind === "bottle") ops.push(...additions(i, s.pack));
    if (i.kind === "bottle" && i.waterMl) {
      const action = i.slot === "bag" && !i.hose ? "Sortir et boire" : "Boire une gorgée";
      use("drink", action + risk);
    }
    if (s.here?.guarded && canRefill(i)) ops.push(button("fill", "Remplir gratuitement tous les contenants"));
    if (i.lanternS && i.remainingS < i.lanternS && s.here?.guarded)
      ops.push(main("lantern-charge", "Recharger gratuitement", i.id));
    if (i.kind === "battery") {
      const lamp = batteryLamp(i, s.pack.items);
      if (lamp) {
        if (fullyCharged(lamp))
          ops.push(main("battery", "Changer la batterie", i.id, "La frontale est déjà chargée."));
        else {
          ops.push(impactNote(batteryImpact(i, s.pack.items)?.text));
          use("battery", "Changer la batterie");
        }
      }
    }
    if (wornLamp) {
      ops.push(...["Éteindre", "Éco", "Standard", "Puissant"].map((label, mode) =>
        actionButton("light", label, i.id, `data-mode="${mode}" aria-pressed="${s.pack.light === mode}"`, lampError(s.pack, i, mode))));
    }
  }
  if (!reserve && i.portions && !source) {
    ops.push(note(i.slot === "hand" ? "Tu ranges une portion à la fois." :
      "Pour déplacer une seule portion, sélectionne-la dans son rangement."));
  }
  const blocked = new Set();
  let impact = "";
  for (const move of i.moves || []) {
    const take = move.slot === i.slot || !i.qty;
    if (take !== reserve || (!s.here?.guarded && move.slot === "reserve")) continue;
    // The aggregate move to or from a hand always uses the primary slot.
    if (source && move.slot !== "reserve" && (i.slot === "hand" || move.slot === "hand")) continue;
    if (move.error && !s.pack.capacityMl && ["pocket", "strap", "bag"].includes(move.slot)) {
      blocked.add("Sac compatible requis pour le rangement.");
      continue;
    }
    if (move.error && (reserve || move.slot !== "hand")) {
      blocked.add(move.error + (move.excessMl ? " · " + litres(move.excessMl) + " de trop" : ""));
      continue;
    }
    if (wornLamp && s.pack.light)
      impact = "Ranger la frontale l’éteindra.";
    if (move.slot === "hand" && !move.error && ["poles", "rope"].includes(i.kind))
      impact = "En main, cet équipement occupe tes deux mains. Range-le pour sortir un encas en chemin.";
    if (!reserve && i.kind === "crampons" && i.slot === "worn")
      impact = "Certains passages exigent les crampons aux pieds. Vérifie la voie avant de les ranger.";
    if (!reserve && i.kind === "axe" && i.slot === "hand")
      impact = "Le piolet doit rester en main sur les passages qui l’exigent.";
    if (!reserve && move.slot === "hand" && (i.qty === 1 || i.portions) && !bothHands(i)) {
      const choices = dropChoices(i, s.pack);
      for (const [side, label] of [["left", "Main gauche"], ["right", "Main droite"]]) {
        const choice = choices.get(side);
        if (choice) ops.push(actionButton("move", label, i.id, `data-slot="hand" data-side="${side}"`, choice.error));
      }
      continue;
    }
    const verb = move.slot === "bag" && s.pack.capacityMl === 2000 ? "Ranger dans la ceinture" : verbs[move.slot];
    const whole = !reserve && i.portions && i.slot !== "hand" && move.slot !== "reserve";
    const label = (whole ? "Toute la pile (×" + i.qty + ") · " : "") +
      (take && i.qty ? "Reprendre une unité" : verb) + (move.slot === "reserve" ? origin : "") +
      (move.seconds ? " · " + move.seconds + " s" : "");
    const reason = moveError || (move.slot === "hand" && bothHands(i) && s.pack.handsFree < 2
      ? "Libère tes deux mains." : move.error);
    ops.push(actionButton("move", label, i.id, `data-slot="${esc(move.slot)}"${reserve && !ops.length ? ' class="av-primary"' : ""}`, reason));
  }
  return (source ? portionMoves(source, s.pack) : "") + (impact ? note(impact) : "") + (ops.length ? actions(...ops) : "") + [...blocked].map(note).join("");
}

function replacement(item) {
  const worn = item.replace;
  const delta = item.massG - worn.massG;
  const diff = delta === 0 ? "Même poids" : (delta > 0 ? "+" : "−") + num(Math.abs(delta)) + " g";
  return `<div class="av-duel">
    <div><small>Équipé</small><b>${esc(worn.name)}</b>${num(worn.massG)} g</div>
    <div><small>À l’essai · ${diff}</small><b>${esc(fullName(item))}</b>${num(item.massG)} g</div>
  </div>`;
}

const techniques = { equippedRock: "Voie équipée", rappel: "Rappel", viaFerrata: "Via ferrata", steepIce: "Glace raide" };
const climbingLabels = {
  helmet: "casque", harness: "baudrier", climbingRope: "corde d’escalade", lanyard: "longe",
  quickdraws: "dégaines", carabiners: "mousquetons", descender: "assureur-descendeur",
  alpine: "matériel alpin", climbingShoes: "chaussons", axe: "piolet", crampons: "crampons",
};

function climbingDetails(kind, checks = []) {
  const relevant = checks.filter(check => check.requires.includes(kind));
  if (!relevant.length) return "";
  const names = kinds => kinds.map(k => climbingLabels[k]).join(", ");
  const options = relevant.filter(c => c.ready && c.technique !== "rappel");
  const trial = options.length ? `<div data-trial>
    <div data-trial-start>${note("Essai sur 12 m avec une copie de ton sac et de tes jauges. Ta sortie reste inchangée.")}
      ${actions(...options.map(c => button("climb-trial", "Essayer · " + techniques[c.technique], c.technique)))}
    </div>
    <div data-trial-result tabindex="-1" aria-live="polite" hidden></div>
  </div>` : "";
  return `<section><h3>Matériel emporté pour l’escalade</h3>${relevant.map(check =>
    row(techniques[check.technique], check.ready ? "Kit de base complet" : "Incomplet") +
    (check.missing.length ? note("À emporter · " + names(check.missing)) : "") +
    (check.equip.length ? note("À équiper · " + names(check.equip)) : "") +
    (check.incompatible.length ? note("Modèle incompatible · " + names(check.incompatible)) : "")
  ).join("")}${note("Simulation uniquement. La carte indique la via ferrata de Sacs, des voies rocheuses fictives avec rappel et des cascades de glace fictives accessibles en hiver.")}${trial}</section>`;
}

export function climbingTrial({ technique, seconds, arms, legs, decision, ended }) {
  const { aboveLowerM, toUpperM, choices } = decision;
  if (ended) return note("Essai terminé après 30 minutes simulées.") + actions(button("climb-trial", "Fermer l’essai", "close"));
  const position = !aboveLowerM ? "Pied de voie" : !toUpperM ? "Relais atteint" : "En paroi";
  const labels = { climb: aboveLowerM ? "Continuer à monter" : "Grimper", downclimb: "Désescalader",
    rest: "Récupérer 1 min", leave: "Quitter la voie" };
  return row("Essai · " + techniques[technique], clock(seconds)) +
    row(position, num(aboveLowerM, 1) + " m sur " + num(aboveLowerM + toUpperM, 1) + " m") +
    row("Forme des bras", num(arms * 100) + " %") + row("Forme des jambes", num(legs * 100) + " %") +
    note("Chaque mouvement simule une minute au maximum et s’arrête au relais ou au pied de la voie.") +
    actions(...choices.map(choice => button("climb-choose", labels[choice], choice, `data-clock="${Number(decision.clock)}"`)),
      ...(choices.includes("leave") ? [] : [button("climb-trial", "Fermer l’essai", "close")]));
}

function describe(i, s, ui, group) {
  const shop = ui.section === "shop" || i.offer;
  const reserve = ui.section === "reserve";
  const stock = s.pack.items?.find(a => a.id === i.id);
  const owned = [stock?.qty && (stock.qty > 1 && !(stock.portions?.length > 1) ? stock.qty + " · " : "") + portionLocations(stock, s.pack),
    s.here?.guarded && stock?.reserve && stock.reserve + " dans le coffre"].filter(Boolean).join(" / ");
  const manage = shop && stock && !s.store && !s.pack.busyS
    ? button("manage", stock.qty ? "Voir dans l’équipement" : "Voir dans le coffre", i.id,
      'data-stock="' + (stock.qty ? "pack" : "reserve") + '"') : "";
  const canTry = i.slots?.some(slot => ["worn", "hand", "strap", "pocket", "flaskright", "hose"].includes(slot));
  const canAttach = i.slots?.includes("strap") && s.pack.items?.some(row =>
    row.qty && row.slot === "worn" && row.kind === "bag" && row.straps?.includes(i.kind));
  const worn = !shop && !reserve && i.qty && i.slot === "worn";
  const shortcut = worn && s.pack.storage?.some(model => model.id === i.id)
    ? button("storage", "Voir les compartiments", i.id)
    : worn && s.here?.guarded && i.kind === "shoes" ? button("browse", "Chaussures du coffre", "shoes") : "";
  const visual =
    `<canvas width="720" height="720" role="img" aria-label="${esc(fullName(i))}"></canvas>
     <button type="button" class="av-zoom-item" data-av="zoom-item" aria-label="Agrandir l’image" aria-expanded="false">
       <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
         <path d="M14 4h6v6M20 4l-6 6M10 20H4v-6m0 6 6-6"/>
         <path d="M20 10h-6V4m0 6 6-6M4 14h6v6m0-6-6 6"/>
       </svg>
     </button>
     ${canAttach ? button("try-slot", "Au sac", i.id) : ""}
     ${canTry ? button("try", "Essayer", i.id) : ""}`;
  const choices = group.length < 2 ? "" :
    `<select data-variant class="rh-compact" aria-label="Choisir le goût">${group.map(a =>
      `<option value="${esc(a.id)}" ${a.id === i.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select>`;
  const lamp = !shop && i.kind === "lamp"
    ? row(i.low ? "Batterie faible" : "Charge", num(i.chargePct) + " %" +
      (i.remainingRealS ? " · " + clock(i.remainingRealS) + " réelles" : "")) : "";
  const conflicts = (reserve || shop) && i.kind === "bag" ? replacementIssues(s.pack, i) : [];
  const pay = shop && !s.store && s.here?.guarded && !i.owned && !i.reason;
  return `<section class="av-detail" ${shop ? "data-offer" : ""} data-item="${esc(i.id)}" aria-label="Fiche objet">
    <button class="av-sheet-close" data-av="item-close" aria-label="Retour à la liste">⌄</button>
    <div class="av-info" tabindex="-1" aria-label="${esc(fullName(i))}">
      <div class="av-stage">${visual}</div>
      <h3>${esc(fullName(i))}</h3>${choices}
      ${shop && i.replace ? replacement(i) : ""}
      ${conflicts.length ? `<div class="av-pack-issues"><strong>Avant d’équiper ce sac</strong>
        ${conflicts.map(note).join("")}${button("section", "Réorganiser mes affaires", "pack")}</div>` : ""}
      ${shop && i.requirement && !i.owned ? `<p class="av-unlock">${i.verified ? (i.unlocked ? "Succès vérifié" : "À valider en suivi vérifié") : (i.unlocked ? "Succès obtenu" : "Succès à obtenir")} · <strong>${esc(i.requirement)}</strong></p>` : ""}
      ${shop && i.seller ? note("Exclusivité · " + i.seller) : ""}
      ${i.reason && !i.seller && (!i.requirement || i.unlocked) ? note(i.reason) : ""}
      ${owned && !(pay && i.consumable && !i.sponsored && i.price && i.kind !== "meal") ? `<strong class="av-stock">${esc(owned)}</strong>` : ""}
      ${!shop && i.kind === "bottle" ? row("Contenu", contentsLabel(i)) : ""}${lamp}
      ${shortcut}
      ${!shop && i.lanternS ? lanternRow("Autonomie", i, s.status?.camp?.lantern?.id === i.id ? s.status.camp.lantern : null) : ""}
      ${!shop && i.unit ? row(reserve ? "Restant dans le coffre" : "Restant dans le sac",
        num(reserve ? i.unitsReserve : i.unitsLeft) + " " + i.unit) : ""}
      ${!shop ? useItem(i, s, reserve, ui.stow) : ""}
      ${note(fact({ ...i, defaultSlot: null }))}
      ${climbingDetails(i.kind, s.pack.climbing)}
      ${manage}
      ${pay ? quantityPicker(s, i) : ""}
      ${shop && !i.owned && !i.seller && (s.store || s.here?.guarded) ? '<div class="av-compare"></div>' : ""}
    </div>
    ${pay ? `<div class="av-checkout"><span data-destination></span>
      <button class="av-primary" data-av="pay" data-id="${esc(i.id)}" disabled>${i.offer ? "Retirer gratuitement" : i.sponsored ? "Prendre gratuitement" : "Acheter · " + drops(i.price)}</button></div>` : ""}
  </section>`;
}

// A layer worn on its own still covers the torso. A garment stowed in a
// pocket does not. Prefer clothes already carried over a trip to the chest.
export function departureOutfit(items) {
  const worn = new Set(items.filter(i => i.qty && i.slot === "worn").map(i => i.kind));
  const missing = [], add = [];
  for (const [label, kinds] of [
    ["chaussures", ["shoes"]], ["haut", ["top", "middle", "jacket"]], ["short", ["shorts"]],
  ]) {
    if (kinds.some(kind => worn.has(kind))) continue;
    missing.push(label);
    const choices = items.filter(i => kinds.includes(i.kind) && (i.qty || i.reserve));
    const choice = choices.find(i => i.qty) || choices.find(i => i.kind === kinds[0]) || choices[0];
    if (choice) add.push(choice);
  }
  const ready = ["shoes", "shorts", "top", "jacket", "lamp", "bag"].every(kind => worn.has(kind)) &&
    ["bottle", "food"].every(kind => items.some(i => i.kind === kind && i.qty));
  return { missing, add, ready };
}

export function currentLayout(items) {
  return Object.fromEntries(items.filter(i => i.qty).map(i => {
    const placement = [i.slot, i.qty];
    if (i.portions?.length > 1) placement.push(i.portions.slice(1).map(p => [p.slot, p.qty]));
    return [i.id, placement];
  }));
}

// A kit stores the total and the secondary locations. Preserve the portions
// at hand when resizing a split stack, adjusting the main compartment first.
export function kitPlacement(slot, qty, split) {
  if (!split || split[0] !== slot || !Number.isInteger(qty) || qty < 1) return [slot, qty];
  if (qty === split[1]) return split;
  const parts = [];
  let rest = qty;
  for (const part of kitPortions(split)) {
    if (part.slot === "bag") continue;
    const keep = Math.min(part.qty, rest);
    parts.push([part.slot, keep]);
    rest -= keep;
    if (!rest) break;
  }
  if (rest) {
    if (slot === "bag") parts.unshift(["bag", rest]);
    else parts.push(["bag", rest]);
  }
  const [[primary], ...extra] = parts;
  return extra.length ? [primary, qty, extra] : [primary, qty];
}

function kitEditor(items, kit, plan) {
  const layout = kit.layout ?? plan?.items ?? currentLayout(items);
  const rows = items.map(i => {
    const chosen = layout[i.id];
    const total = (i.qty || 0) + (i.reserve || 0);
    const slots = [...new Set(i.slots || [chosen?.[0], i.slot])].filter(slot => slot && slot !== "reserve");
    const preferred = slots[0] === "pocket" && slots.includes("hand") ? "hand" : slots[0];
    const slot = chosen?.[0] || (i.qty ? i.slot : preferred);
    const split = chosen?.[2] ?? (i.portions?.length > 1 && !chosen ? i.portions.slice(1).map(p => [p.slot,p.qty]) : null);
    const name = esc(fullName(i));
    const location = [i.qty && portionLocations(i), i.reserve && "Coffre"].filter(Boolean).join(" · ");
    // A single destination can replace the origin, but never a split stack.
    const current = i.qty && !i.reserve && !(i.portions?.length > 1) ? i.slot : "";
    return `<div class="av-kit-choice" data-kit-id="${esc(i.id)}" ${split ? `data-split="${esc(JSON.stringify([slot, chosen?.[1] ?? i.qty, split]))}"` : ""}>
      <label><input type="checkbox" ${chosen ? "checked" : ""}>${art(i)}
        <span>${name}<small data-current="${esc(current)}" ${chosen && current === slot ? "hidden" : ""}>${esc(location)}</small></span></label>
      <div class="av-kit-placement" ${chosen ? "" : "hidden"}>
        <select class="rh-compact" aria-label="Emplacement de ${name}" ${slots.length === 1 ? "disabled" : ""}>
          ${slots.map(s => `<option value="${s}" ${slot === s ? "selected" : ""}>${slotNames[s]}</option>`).join("")}
        </select>
        ${total > 1 ? `<span><input type="number" required aria-label="Quantité de ${name}" min="1" max="${total}" value="${chosen?.[1] ?? (split ? i.qty : 1)}" inputmode="numeric"> / ${total}</span>` : ""}
      </div>
    </div>`;
  }).join("");
  const count = items.filter(i => layout[i.id]).length;
  const absent = plan?.missing?.filter(m => !items.some(i => i.id === m.id)) || [];
  return `<section class="av-workbench av-kit-editor av-kits" data-selected aria-label="${plan ? "Modifier le kit" : "Nouveau kit"}">
    <div class="av-kit-title">
      ${plan ? `<h3>Modifier « ${esc(plan.name)} »</h3>` :
        `<div class="av-kit-name"><label for="av-config">Nom du kit</label>
          <input id="av-config" maxlength="40" required placeholder="Ex. Sortie à la journée" autocomplete="off"></div>`}
      <div class="av-kit-base">
        <span>Objets du kit <output aria-label="Objets sélectionnés">${count} / ${items.length}</output></span>
        ${!plan && items.some(i => i.qty) ? button("kit-base", kit.empty ? "Reprendre ma tenue" : "Tout décocher", "", 'class="rh-quiet"') : ""}
      </div>
    </div>
    <div class="av-info" tabindex="-1">
      ${absent.length ? note("Retirés du kit à l’enregistrement faute de stock · " + absent.map(i => i.name).join(", ")) : ""}
      ${rows || note("Aucun objet disponible.")}</div>
    <div class="av-kit-actions">
      ${note("Enregistrer le kit ne change pas ton équipement.")}
      ${button("kit-cancel", "Annuler")}
      ${main("save", plan ? "Enregistrer" : "Créer le kit")}</div>
  </section>`;
}

// A kit replaces the complete layout. Repacking the same quantity in
// another pocket is not a transfer to the chest.
function kitTransfers(items, plan) {
  const deposits = [], withdrawals = [];
  for (const i of items) {
    const delta = (i.qty || 0) - (plan.items[i.id]?.[1] || 0);
    if (!delta) continue;
    (delta > 0 ? deposits : withdrawals).push(num(Math.abs(delta)) + " × " + fullName(i));
  }
  const list = (title, names) => names.length ? `<div class="av-kit-transfer"><b>${title}</b>
    <ul>${names.map(name => `<li>${esc(name)}</li>`).join("")}</ul></div>` : "";
  return {
    removes: deposits.length > 0,
    html: list("Au coffre", deposits) + list("Depuis le coffre", withdrawals),
  };
}

const kitLoad = (plan, label = "Charge prévue") =>
  row(label, num(plan.massG) + " g · " + litres(plan.usedMl) + " / " + litres(plan.capacityMl));

export function kitConfirmation(items, plan) {
  const transfers = kitTransfers(items, plan);
  if (!transfers.removes) return "";
  return `<div class="av-scroll" tabindex="0">
    <h3 id="av-kit-question">Équiper « ${esc(plan.name)} » ?</h3>
    ${kitLoad(plan)}${transfers.html}
    ${note("Les objets déposés restent disponibles au coffre.")}
  </div>
  <form method="dialog" class="av-kit-actions">
    <button value="cancel" autofocus>Annuler</button>
    <button value="apply" class="av-primary">Confirmer le kit</button>
  </form>`;
}

function kitPortions([slot, qty, extra = []]) {
  const primary = qty - extra.reduce((sum, [,n]) => sum + n, 0);
  return [[slot, primary], ...extra].map(([slot, qty]) => ({ slot, qty }));
}

// Changing bags can reorder the most accessible portions without moving them.
function matchesPlacement(item, placement) {
  if (!placement || item.qty !== placement[1]) return false;
  const planned = kitPortions(placement);
  const current = item.portions?.length ? item.portions : [item];
  return planned.length === current.length && planned.every(({ slot, qty }) =>
    current.some(p => p.slot === slot && p.qty === qty));
}

function kitPanel(s, plan) {
  const { items, plans = [] } = s.pack;
  const guarded = s.here?.guarded;
  const current = items.filter(i => i.qty);
  const layout = Object.entries(plan.items);
  const same = layout.length === current.length && current.every(i => matchesPlacement(i, plan.items[i.id]));
  const rows = layout.map(([id, placement]) => {
    const item = items.find(i => i.id === id);
    if (!item) return "";
    const [slot, qty] = placement;
    const location = portionLocations({slot, portions: kitPortions(placement)});
    return `<div>${art(item)}<span>${qty > 1 ? qty + " × " : ""}${esc(item.name)}</span><small>${location}</small></div>`;
  }).join("");
  const picker = plans.length ? `<div class="av-kit-picker">
    <select aria-label="Kit" data-kit-picker class="rh-compact">
      ${plans.map(p => `<option ${plan === p ? "selected" : ""} value="${esc(p.name)}">${esc(p.name)}</option>`).join("")}
    </select>
    ${guarded && plan ? button("kit-new", "Nouveau", "", 'class="rh-thin"') : ""}</div>` : "";

  let heading = "", buttons = "";
  if (!guarded) {
    heading = note("Rejoins un refuge gardé pour modifier ou équiper tes kits.");
  } else {
    buttons = button("kit-update", "Modifier") +
      (same || plan.error ? "" : button("load", "Équiper", "", `class="av-primary" data-name="${esc(plan.name)}"`));
  }
  const missing = plan.missing.map(i => note("Il manque " + i.qty + " × " + i.name)).join("");
  const summary = missing || (plan.error ? note(plan.error)
    : kitLoad(plan, same ? "Équipé" : "Charge prévue") + kitTransfers(items, plan).html);
  return `<section class="av-detail av-kits" aria-label="Mes kits">
    <div class="av-info" tabindex="-1">
      <div class="av-kit-heading"><h3>Mes kits</h3>${button("kit-close", "Retour", "", 'class="rh-quiet"')}</div>
      ${picker}${heading}${summary}
      <div class="av-kit">${rows || (!missing ? note("Aucun objet emporté.") : "")}</div>
    </div>
    ${buttons ? `<div class="av-kit-actions">${buttons}</div>` : ""}
  </section>`;
}

function fieldTools(s, kitsOpen) {
  const cold = s.status?.cold;
  const tools = [];
  if (s.here?.guarded && kitsOpen) {
    tools.push(`<button data-av="kits" aria-pressed="${kitsOpen}">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
        <path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>
      </svg>Mes kits</button>`);
  }
  if (s.here?.guarded) tools.push(button("wardrobe", "Vestiaire"));
  const tablets = s.pack.tablets || 0;
  let warning = "";
  if (s.here?.guarded && s.pack.items.some(canRefill)) tools.push(button("fill", "Remplir d’eau tous les contenants"));
  else if (!s.here?.guarded && s.water) {
    const treat = s.filteredSource && !s.hasFilter;
    if (treat && !tablets) warning += note("Eau non traitée · risque de nausée uniquement si tu la bois.");
    const label = !s.filteredSource ? "Remplir" : s.hasFilter ? "Filtrer et remplir"
      : tablets ? "Remplir avec une pastille" : "Remplir sans traiter";
    tools.push(button("fill", label + " · " + s.water));
  }
  if (s.pack.zoom) tools.push(button("sight", "Jumelles ×" + s.pack.zoom));
  return (cold?.alert || cold?.blanket ? row("Thermique", cold.label) + note(cold.advice) : "")
    + warning + (tools.length ? actions(...tools) : "") + bivouac(s);
}

function quantityPicker(s, item) {
  if (!item.consumable || item.sponsored || !item.price || item.kind === "meal") return "";
  const owned = s.pack.items?.find(i => i.id === item.id);
  const max = Math.min(9, Math.floor((s.journey?.drops ?? 0) / item.price));
  const stock = `Sac ${owned?.qty || 0} · Coffre ${owned?.reserve || 0}`;
  return `<div class="av-quantity">${stock}${max > 1 ? `<label>Quantité <select data-quantity class="rh-compact">
    ${Array.from({ length: max }, (_, i) => `<option>${i + 1}</option>`).join("")}</select></label>` : ""}</div>`;
}

function departmentsBar(ui, stock) {
  const links = Object.entries(captions).map(([id, name]) => {
    const item = stock.find(i => matches(i, id));
    return item ? `<button type="button" data-av="department" data-id="${id}" aria-pressed="${ui.category === id}">${art(item)}${name}</button>` : "";
  });
  return `<div class="av-departments" role="group" aria-label="Rayons">${links.join("")}</div>`;
}

function filters(ui, stock, sellsTablets) {
  const shop = ui.section === "shop";
  const categories = { "": "Tout", ...captions };
  if (Object.hasOwn(routeGear, ui.category))
    categories[ui.category] = routeGear[ui.category] + (ui.compatibleTools ? " adaptés au trajet" : "");
  return `<div class="av-filters"${ui.compatibleTools && Object.hasOwn(routeGear, ui.category) ? " data-route" : ""}>
    <input type="search" data-field="query" aria-label="Rechercher un objet" placeholder="Rechercher…" value="${esc(ui.query || "")}">
    <select aria-label="Catégorie" data-field="category" class="rh-compact">${Object.entries(categories).filter(([key]) => !key || key === ui.category || (key === "water" && sellsTablets) || stock.some(i => matches(i, key))).map(
      ([key, label]) => `<option value="${key}" ${key === ui.category ? "selected" : ""}>${label}</option>`).join("")}</select>
    ${shop ? `<select data-field="sort" class="rh-compact" aria-label="Trier les articles">
      <option value="">Suggestions</option><option value="price" ${ui.sort === "price" ? "selected" : ""}>Prix croissant</option>
      <option value="mass" ${ui.sort === "mass" ? "selected" : ""}>Poids croissant</option></select>` : ""}
    </div>`;
}

function loadout(pack, capacity) {
  return `<div class="av-load">
    <span>Charge <b>${num(pack.massG)} g</b></span>
    <span>${bagLabel(pack)} <b>${pack.capacityMl ? litres(pack.usedMl) + " / " + litres(pack.capacityMl) : "Aucun"}</b>
      ${pack.capacityMl ? `<progress aria-label="Volume utilisé" value="${pack.usedMl}" max="${pack.capacityMl}"></progress>` : ""}</span>
    <span>Eau <b>${capacity ? litres(pack.waterMl) + " / " + litres(capacity) : num(pack.waterMl) + " ml"}</b></span>
  </div>`;
}

function empty(s, ui) {
  if (ui.query || ui.category)
    return `<div class="av-empty"><h3>Aucun résultat</h3>${button("clear", "Effacer les filtres")}</div>`;
  if (ui.section === "shop") return '<div class="av-empty"><h3>Aucun article disponible</h3></div>';
  const reserve = ui.section === "reserve";
  return `<div class="av-empty"><svg viewBox="0 0 300 136" aria-hidden="true"><use href="assets/race-pack.svg#empty"/></svg>
    <h3>${reserve ? "Coffre vide" : "Aucun objet emporté"}</h3>
    ${reserve ? note("Dépose ici des objets depuis ton équipement.") : s.here?.guarded
      ? main("shop", "Ouvrir la boutique") : note("Rejoins un refuge gardé pour t’équiper.")}</div>`;
}

const wornLabels = {
  lamp: "Frontale", top: "Haut", middle: "Isolation", jacket: "Veste", bag: "Sac",
  shorts: "Bas", shoes: "Pieds", crampons: "Crampons", harness: "Baudrier", helmet: "Casque",
  watch: "Montre", gps: "GPS", binoculars: "Jumelles", chart: "Carte",
};

export function fieldCharacter(stock, handsFree, portrait = false) {
  const order = Object.keys(wornLabels);
  const worn = stock.filter(i => i.slot === "worn").sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  const hands = stock.filter(i => i.slot === "hand");
  const slot = (i, label) => {
    const details = label.includes(fullName(i)) ? [label] : [label, fullName(i)];
    if (i.kind === "bottle") details.push(contentsLabel(i), i.untreated ? "Eau non traitée" : "");
    const hint = esc(details.filter(Boolean).join(" · "));
    return `<button data-kind="${esc(i.kind)}" ${i.kind === "bottle" ? "data-tutorial-bottle" : ""} ${i.drinkName ? "data-mixed" : ""} ${i.portions ? 'data-from="hand"' : ""} data-av="pick" data-id="${esc(i.id)}" title="${hint}" aria-label="${hint}">${art(i)}<span>${esc(label)}</span></button>`;
  };
  const free = label => `<span>${label}</span>`;
  const clothes = worn.map(i => slot(i, i.kind === "bag" ? bagLabel(i) : wornLabels[i.kind] || i.name));
  if (portrait) {
    for (const i of hands) {
      const side = i.side === "left" ? "Gauche" : i.side === "right" ? "Droite" : "En main";
      clothes.push(slot(i, side + " · " + fullName(i)));
    }
  }
  const split = Math.ceil(clothes.length / 2);
  const held = hands.some(i => i.side) ? ["left", "right"].map(side => {
    const item = hands.find(i => i.side === side || bothHands(i));
    const label = side === "left" ? "Gauche" : "Droite";
    return item ? slot(item, label + " · " + fullName(item)) : free(label + " · Libre");
  }).join("") : free("Main libre").repeat(handsFree) + hands.map(i => slot(i, i.kind === "poles" ? "Bâtons · 2 mains" : fullName(i))).join("");

  return `<section class="av-walker" aria-label="Personnage équipé">
    ${portrait ? "" : "<h3>Sur moi</h3>"}
    <div class="av-wear">
      <div>${clothes.slice(0, split).join("")}</div>
      ${portrait ? "" : illustratedRunner("Ma tenue actuelle")}
      <div>${clothes.slice(split).join("")}</div>
    </div>
    ${portrait ? "" : `<h3>En main</h3><div class="av-hands">${held}</div>`}
  </section>`;
}

export function inventory(s, view, ui = {}) {
  const shop = view === "shop";
  const hut = s.store || s.here;
  const outside = !hut?.guarded;
  const wait = s.pack.busyS && !s.status?.camp?.cooking ? `<span data-gear-time>${esc(gearTime(s.pack.busyLabel, s.pack.busyS))}</span>` : "";
  const storage = !shop && ui.section !== "reserve" && !ui.kit && !ui.selected;
  const model = storage && s.pack.storage?.find(m => m.id === ui.storage);
  const section = shop ? "shop" : ui.section === "reserve" && s.here?.guarded ? "reserve" : "pack";
  if (model) {
    const back = button("back", "‹ Sur moi");
    const info = button("pick", "Fiche de la pièce", model.id);
    return `<div class="av-equip-return">${back}${info}</div>` +
      storagePanel(s.pack, model, art, s.avatar?.name, ui, wait);
  }
  if (section === "pack" && (!ui.kit || !s.here?.guarded)) {
    const stock = inventoryRows(s, "pack");
    const item = stock.find(i => i.id === ui.selected);
    const options = { ...ui, section };
    const filtered = ui.query || ui.category;
    const visible = groups(options, stock).flat();
    const tablet = visible.find(i => i.kind === "tablet");
    const tools = fieldTools(s, false);
    return wait + equipment(s, ui, art, {
      avatar: outfit(s, ui, art),
      panel: item && describe(item, s, options, [item]),
      stock: visible.filter(i => i.kind !== "tablet"),
      filters: stock.length > 6 || filtered ? filters(options, stock) : "",
      empty: tablet ? "" : empty(s, options),
      tools: (tablet ? tile([tablet], null, section, s) : "") +
        (outside && (!filtered || ui.steps?.length) ? sequenceEditor(s, ui.steps) : "") +
        (filtered ? "" : provisions(s) + (tools ? `<div class="av-field-tools">${tools}</div>` : "")),
    });
  }
  // In the single-column shop the first item is not visible until selected.
  const compact = shop && ui.compact;
  const stock = inventoryRows(s, section);
  const list = groups({ ...ui, section }, stock);
  if (shop && ui.category === "food" && !ui.sort && !ui.query)
    list.sort(([a], [b]) => Number(a.kind === "meal") - Number(b.kind === "meal"));
  const selected = ui.selected && list.find(group => group.some(i => i.id === ui.selected));
  const group = selected || (shop && !compact && !ui.selected ? list[0] : null);
  const item = group && (group.find(i => i.id === ui.selected) || group[0]);
  const kitsOpen = section === "pack" && !!ui.kit && !!(s.here?.guarded || s.pack.plans?.length);


  const tabs = { pack: "Équipement", reserve: "Coffre", shop: "Boutique" };
  const nav = s.store || kitsOpen ? "" : `<div class="av-equip-return">
    ${button("section", "‹ Sur moi", "pack")}<strong>${shop && outside ? "Catalogue" : tabs[section]}</strong>
    ${s.here?.guarded ? button("section", shop ? "Coffre" : "Boutique", shop ? "reserve" : "shop") : ""}</div>`;
  const plan = kitsOpen && s.pack.plans?.find(p => p.name === ui.kit.name);
  if (kitsOpen && s.here?.guarded && (ui.kit.updating || !plan))
    return nav + wait + kitEditor(s.pack.items, ui.kit, plan);
  const panel = plan ? kitPanel(s, plan) : item ? describe(item, s, { ...ui, section }, group)
    : shop ? "<div hidden></div>" : outfit(s, ui, art);
  if (compact && ui.panelOnly) return panel;
  const top = nav + wait + loadout(s.pack, s.autonomy?.capacityMl);
  const tiles = list.map(g => tile(g, compact ? null : item?.id, section, s, ui.sort)).join("");
  const tabletName = "Pastille de purification";
  const sellsTablets = shop && !s.store && s.here?.guarded;
  const tablet = sellsTablets && (!ui.category || ui.category === "water") &&
    fold(tabletName).includes(fold(ui.query).trim());
  const heading = shop ? `<div class="av-shop-name">${outside ? "Achat en refuge uniquement." : esc(hut.name) + (s.store ? " · Achat sur place uniquement" : "")}</div>` : "";
  const showFilters = ui.query || ui.category || (shop ? list.length > 0 || sellsTablets : list.length > 6);
  const doll = section === "pack" && !item && !kitsOpen;
  return top + `<div class="av-workbench" ${section === "pack" && !kitsOpen ? "data-inventory" : ""} ${section === "reserve" && s.here?.guarded ? "data-chest" : ""} ${shop ? "data-shop" : ""} ${doll ? "data-outfit" : ""} ${selected || kitsOpen ? "data-selected" : ""}>
    <div class="av-browse">${heading}${showFilters ? filters({ ...ui, section }, stock, sellsTablets) : ""}
      <div class="av-list" tabindex="0" aria-label="${tabs[section]}">
      ${shop && !ui.query && !ui.category && !ui.sort ? departmentsBar(ui, stock) : ""}
      ${tablet ? button("tablet", tabletName + " · 1 goutte", "", s.journey?.drops >= 1 ? "" : "disabled") +
        (s.journey?.drops >= 1 ? "" : note("Il te manque 1 goutte pour acheter une pastille.")) : ""}
      ${section === "pack" ? (kitsOpen || ui.query || ui.category ? "" : provisions(s)) + fieldTools(s, kitsOpen) : ""}
      ${tiles ? `<div class="av-grid">${tiles}</div>` : tablet ? "" : empty(s, { ...ui, section })}
      </div>
    </div>
    ${panel}
    </div>`;
}

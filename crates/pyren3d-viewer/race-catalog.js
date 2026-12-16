// Official distances in metres on the frozen terrain profiles. The server
// selects the course and checkpoints, never the individual runner.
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
export const conditions = {
  storm: {
    name: "Averse orageuse",
    detail:
      "20 °C au départ. Pluie après environ 17 min, rafales jusqu’à 32 km/h. Éclaircies vers 3 h 15 de course.",
  },
  cold: {
    name: "Beau et froid",
    detail: "−2 °C au départ. Ciel dégagé, −6 °C et vent de 8 km/h à 2 810 m.",
  },
  heat: {
    name: "Chaud et sec",
    detail: "25 °C au départ. Soleil, air sec et vent faible. Le ravito est le seul point d’eau.",
  },
};
export const courseStats = (c) =>
  (c.m / 1000).toFixed(1).replace(".", ",") + " km · " + c.up.toLocaleString("fr-FR") + " m D+";

export const foods = {
  eat: { key: "gels", label: "Gels", g: 32, carbs: 25, title: "Prendre un gel" },
  bar: { key: "bars", label: "Barres", g: 45, carbs: 30, title: "Manger une barre" },
  puree: { key: "purees", label: "Compotes", g: 90, carbs: 15, title: "Prendre une compote" },
};
export const equipment = {
  poles: { label: "Bâtons", g: 400, on: "Sortir les bâtons", off: "Ranger les bâtons" },
  jacket: { label: "Veste", g: 200, on: "Enfiler la veste", off: "Retirer la veste" },
  fleece: { label: "Polaire", g: 250, on: "Enfiler la polaire", off: "Retirer la polaire" },
  gloves: { label: "Gants", g: 50, on: "Mettre les gants", off: "Retirer les gants" },
  lamp: { label: "Frontale", g: 90, on: "Allumer la frontale", off: "Éteindre la frontale" },
};
export const actions = {
  drink: "Boire une gorgée",
  ...Object.fromEntries(Object.entries(foods).map(([k, f]) => [k, f.title])),
  ...Object.fromEntries(
    Object.entries(equipment).flatMap(([k, g]) => [
      [k + "On", g.on],
      [k + "Off", g.off],
    ]),
  ),
};
export const gearKey = (kind) => kind.replace(/(On|Off)$/, "");
export const packed = (bag, kind) => !!bag[kind === "drink" ? "flasks" : (foods[kind]?.key ?? gearKey(kind))];
export function suppliesOf(bag) {
  let grams = bag.flasks * 530,
    carbs = 0;
  for (const { key, g, carbs: c } of Object.values(foods)) {
    grams += (bag[key] ?? 0) * g;
    carbs += (bag[key] ?? 0) * c;
  }
  for (const [key, gear] of Object.entries(equipment)) if (bag[key]) grams += gear.g;
  return { grams, carbs };
}

// Only explicit instructions are budgeted. No prediction of elapsed time or sweat loss.
export function inventory(events, bag, course, initialWater) {
  const capacity = bag.flasks * 500;
  const counts = { eat: 0, bar: 0, puree: 0 };
  const water = [0, 0];
  let left = initialWater ?? capacity,
    last = -1;
  const seen = new Set();
  function check() {
    if (!Array.isArray(events) || events.length > 64) return "Prévois au maximum 64 actions.";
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
      if (bag.refill && last < course.aid && m >= course.aid) left = capacity;
      if (m !== last) seen.clear();
      const item = gearKey(kind);
      if (seen.has(item)) return "Une seule consigne par équipement ou aliment au même endroit.";
      seen.add(item);
      last = m;
      if (equipment[item] && !bag[item])
        return "Ajoute l’article au sac ou retire la consigne « " + actions[kind] + " ».";
      if (foods[kind] && ++counts[kind] > (bag[foods[kind].key] ?? 0))
        return "Pas assez de " + foods[kind].label.toLowerCase() + ". Modifie le sac ou retire une prise.";
      if (kind === "drink") {
        if (left <= 0) return "Eau insuffisante. Vérifie le sac et l’arrêt au ravito.";
        const ml = Math.min(150, left % 500 || 500);
        water[Number(m >= course.aid)] += ml;
        left -= ml;
      }
    }
    return "";
  }
  const issue = check();
  return { issue, counts, water, capacity };
}
export const scheduleIssue = (events, bag, course) => inventory(events, bag, course).issue;

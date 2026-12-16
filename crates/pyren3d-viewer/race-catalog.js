// Official distances in metres on the frozen terrain profiles. The server
// selects the course and checkpoints, never the individual runner.
export const courses = {
  aneto: {
    name: "Boucle de l’Aneto",
    m: 10702,
    up: 1424,
    aid: 3500,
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

export const actions = {
  drink: "Boire une gorgée",
  eat: "Prendre un gel",
  polesOn: "Sortir les bâtons",
  polesOff: "Ranger les bâtons",
  jacketOn: "Enfiler la veste",
  jacketOff: "Retirer la veste",
};

export function scheduleIssue(events, bag, course) {
  if (!Array.isArray(events) || events.length > 64) return "Prévois au maximum 64 actions.";
  let last = -1,
    gels = bag.gels,
    water = bag.flasks * 500;
  const seen = new Set();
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
    if (bag.refill && last < course.aid && m >= course.aid) water = bag.flasks * 500;
    if (m !== last) seen.clear();
    const item = kind.replace(/(On|Off)$/, "");
    if (seen.has(item)) return "Une seule consigne par équipement ou aliment au même endroit.";
    seen.add(item);
    last = m;
    if (item === "poles" && !bag.poles) return "Ajoute les bâtons au sac ou retire les consignes associées.";
    if (item === "jacket" && !bag.jacket) return "Ajoute la veste au sac ou retire les consignes associées.";
    if (kind === "eat" && --gels < 0) return "Pas assez de gels. Modifie le sac ou retire une prise.";
    if (kind === "drink") {
      if (water <= 0) return "Eau insuffisante. Vérifie le sac et l’arrêt au ravito.";
      // A sip empties at most one flask, including its last partial sip.
      water -= Math.min(150, water % 500 || 500);
    }
  }
  return "";
}

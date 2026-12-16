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

// A turn is one section between two stations. Times and reserves are game
// parameters for a party of three. No access to a clock, inventory or save.
export const courses = [
  { name: "Pic des Aiguilles", level: "Initiation", summit: 3065, window: 265,
    weather: [[0, "clear"], [70, "wind"], [115, "clear"], [200, "snow"]] },
  { name: "Crête du Levant", level: "Sportif", summit: 3210, window: 236,
    weather: [[0, "snow"], [55, "clear"], [100, "wind"], [175, "clear"]] },
  { name: "Pointe des Nuages", level: "Expert", summit: 3360, window: 214,
    weather: [[0, "wind"], [65, "snow"], [125, "clear"], [175, "wind"]] },
];

const stations = ["Refuge", "Lac suspendu", "Moraine", "Col du vent", "Épaule", "Sommet"];
const vertical = [0, 110, 233, 352, 494, 605];
const gear = { trail: "Marche", ridge: "Corde", snow: "Crampons · piolet", ice: "Crampons · piolet · corde" };

// Route name, terrain, minutes, energy points. The fast passage alternates
// sides so a previously chosen line will not always be the cheapest.
const sections = [
  [["Sentier en lacets", "trail", 29, 8], ["Éperon rocheux", "ridge", 18, 14]],
  [["Névé direct", "snow", 17, 15], ["Balcon de granit", "trail", 28, 9]],
  [["Glacier", "ice", 28, 11], ["Arête du col", "ridge", 18, 17]],
  [["Couloir raide", "snow", 19, 17], ["Vire abritée", "ridge", 29, 10, true]],
  [["Dôme de neige", "snow", 25, 12], ["Arête sommitale", "ridge", 16, 16]],
];

export function start(course = courses[0]) {
  return { course, station: 0, down: false, elapsed: 0, reserve: 100, gear: "trail",
    breaks: 2, ascent: [], descent: [], status: "playing" };
}

export const altitude = (s, station = s.station) => s.course.summit - vertical.at(-1) + vertical[station];
export const destination = s => s.station + (s.down ? -1 : 1);
export const place = s => stations[destination(s)];

export function forecast(s) {
  const { weather } = s.course;
  const [from, sky] = weather.findLast(([at]) => s.elapsed >= at);
  const next = weather.find(([at]) => at > from);
  return { sky, next };
}

export function preview(s, side, fast = false) {
  if (s.status !== "playing" || (side !== 0 && side !== 1)) return null;
  const i = s.station - Number(s.down);
  const [name, terrain, minutes, effort, sheltered] = sections[i][side];
  const { sky } = forecast(s);
  // Sample weather on departure. Later changes apply at the next station.
  const wind = sky === "wind" && terrain === "ridge" && !sheltered;
  const snow = sky === "snow" && ["snow", "ice"].includes(terrain);
  const change = terrain !== s.gear ? 3 : 0;
  const known = s.down && s.ascent[i] === side;
  const time = Math.round(minutes * (s.down ? 0.76 : 1) * (fast ? 0.75 : 1))
    + change + (wind ? 7 : snow ? 4 : 0) - (known ? 2 : 0);
  const cost = Math.round(effort * (s.down ? 0.68 : 1)) + (fast ? 4 : 0) + (wind ? 4 : snow ? 2 : 0);
  const effect = wind ? "Rafales +7 min et −4 %" : snow ? "Neige +4 min et −2 %" : "";
  return { name, terrain, gear: gear[terrain], time, cost, change, known, effect };
}

function check(s) {
  if (s.elapsed > s.course.window) s.status = "late";
  else if (s.reserve < 0 || (!s.reserve && s.station)) s.status = "spent";
  else if (s.down && !s.station) s.status = s.ascent.length === sections.length ? "won" : "retreated";
  s.reserve = Math.max(0, s.reserve);
  return s;
}

export function advance(s, side, fast = false) {
  const passage = preview(s, side, fast);
  if (!passage) return s;
  const station = destination(s);
  const leg = s.down ? "descent" : "ascent";
  return check({ ...s, station, [leg]: [...s[leg], side], gear: passage.terrain,
    down: s.down || station === sections.length, elapsed: s.elapsed + passage.time,
    reserve: s.reserve - passage.cost });
}

export function rest(s) {
  if (s.status !== "playing" || s.reserve === 100 || !s.breaks) return s;
  return check({ ...s, breaks: s.breaks - 1, reserve: Math.min(100, s.reserve + 22), elapsed: s.elapsed + 15 });
}

export function retreat(s) {
  return s.status === "playing" && !s.down && s.station ? { ...s, down: true } : s;
}

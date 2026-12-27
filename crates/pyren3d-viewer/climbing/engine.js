import { gripLoss, wallSurface } from "./grip.js";
import { equilibrium } from "./balance.js";
export { rockDepth, overhang } from "./balance.js";

// One local frame per line. Metres, facing the wall: +x right, +y into rock, +z up.
// Both the renderer and the simulation use these same contacts, including depth.
const limbs = ["lh", "rh", "lf", "rf"];
const arms = ["lh", "rh"];
const grip = { bac: 1, pince: 1.25, plat: 1.4, reglette: 1.65 };
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// A centreline in centimetres, sampled every second hold. Alternating hand
// and foot placements are suggestions only. All holds accept all four limbs.
function line(id, name, grade, difficulty, centres, pattern, traverses = []) {
  const holds = [];
  function add(x, z, kind) {
    const n = holds.length;
    const seed = (Math.imul(5234 + 149 * n, 1664525) + 1013904223) >>> 0;
    const slope = (seed / 4294967296 - .5) * .58;
    holds.push({ id: "p" + n, x: x / 100, y: -(2 + (n * 7) % 4) / 100, z: z / 100, kind, slope });
  }
  for (let i = 0; i <= 32; i++) {
    const left = i % 2 === 0;
    const c = centres[Math.floor(i / 2)];
    const centre = left ? c : (c + centres[Math.ceil(i / 2)]) / 2;
    const width = 25 + Math.round((3 + difficulty * 8) * Math.sin(i * 2.4));
    const height = [10, 30, 58, 95, 130, 155][i]
      ?? Math.round(155 + 33.5 * (i - 5) + 7 * difficulty * Math.sin(i * 1.7));
    const side = left !== traverses.includes(i) ? -1 : 1;
    add(centre + side * width, height, i < 6 ? "bac" : pattern[i % pattern.length]);
  }
  add(25, 1100, "bac");
  add(-25, 1100, "bac");
  // Alternative holds around the main line for traverses, rests and high steps.
  for (const i of [7, 12, 17, 22, 27]) {
    const side = i % 2 === 0 ? 1 : -1;
    add(centres[Math.floor(i / 2)] + side * 56, Math.round(holds[i].z * 100) - 5, "bac");
  }
  return {
    id, name, grade, difficulty, holds, top: 11,
    initial: { lh: "p4", rh: "p5", lf: "p0", rf: "p1" },
  };
}

export const routes = [
  line("prairie", "Premiers pas", "3", 0,
    [0, 0, 0, 0, 4, 8, 10, 6, 0, -6, -8, -8, -2, 4, 6, 4, 0],
    ["bac", "bac", "pince", "bac", "bac"]),
  line("lezard", "Le Lézard", "4", 0.25,
    [0, 0, 0, 10, 18, 19, 8, -7, -16, -24, -16, -2, 7, 17, 19, 10, 0],
    ["pince", "bac", "bac", "plat", "bac"], [16]),
  line("isard", "Le Pas de l’isard", "5a", 0.5,
    [0, 0, 0, -13, -25, -28, -12, 1, 21, 33, 22, 9, -11, -25, -19, -11, 0],
    ["bac", "plat", "bac", "reglette", "pince"], [10, 21]),
  line("fil", "Le Fil du vent", "6a", 0.75,
    [0, 0, 0, 18, 38, 29, 10, -8, -29, -37, -16, -27, -10, 15, 36, 20, 0],
    ["plat", "reglette", "pince", "bac", "reglette", "plat"], [9, 15, 25]),
  line("dent", "La Dent du roc", "6b", 1,
    [0, 0, 0, -23, -38, -13, 14, 33, 7, 20, 38, 15, -12, -38, -16, 11, 0],
    ["reglette", "pince", "reglette", "plat", "reglette", "bac", "pince"], [8, 14, 20, 29]),
];

// Intersect the vertical reach intervals of the four limbs at the requested
// lateral position. Reduce the transfer if it would unseat a hand or foot.
function pose(contacts, shift, extension = 0) {
  const { lh, rh, lf, rf } = contacts;
  const hands = (lh.z + rh.z) / 2, feet = (lf.z + rf.z) / 2;
  if (hands - feet < 0.92) return null;
  const centre = (lh.x + rh.x + lf.x + rf.x) / 4;
  // Standing up brings the belt towards the wall. A crouch moves it out.
  const y = -0.26 + 0.065 * extension;
  for (let i = shift ? 6 : 0; i >= 0; i--) {
    const x = centre + shift * 0.03 * i;
    let low = Math.max(lf.z, rf.z) + 0.08;
    let high = Math.min(lh.z, rh.z) - 0.10;
    for (const limb of limbs) {
      const p = contacts[limb], hand = limb[1] === "h";
      const dx = x + (limb[0] === "l" ? -1 : 1) * (hand ? 0.2 : 0.12) - p.x;
      const dz = Math.sqrt((hand ? 0.84 : 0.99) ** 2 - dx ** 2 - (p.y - y) ** 2);
      const centreZ = p.z - (hand ? 0.5 : 0);
      low = Math.max(low, centreZ - dz);
      high = Math.min(high, centreZ + dz);
    }
    if (low <= high) return { x, y, z: clamp((feet + hands) / 2 + extension * .16, low, high) };
  }
  // A crouch can otherwise unseat a contact at full span.
  if (extension) return pose(contacts, shift);
  return null;
}

export function start(route, expeditionFatigue = 0, weather) {
  const contacts = {};
  for (const limb of limbs) contacts[limb] = route.holds.find(p => p.id === route.initial[limb]);
  const state = {
    route, contacts, hip: pose(contacts, 0), shift: 0, extension: 0, fatigue: { lh: 0, rh: 0 },
    bearings: {}, precise: 0,
    expeditionFatigue: 0, surface: wallSurface(weather),
    height: Math.max(contacts.lh.z, contacts.rh.z), seconds: 0, moves: 0, status: "playing",
  };
  syncArmFatigue(state, expeditionFatigue);
  return state;
}

// Both simulations observe the same ascent. The expedition supplies an
// absolute lower bound, while each grip can tire one forearm more than that.
export function syncArmFatigue(state, value) {
  if (state.status !== "playing" || !Number.isFinite(value) || value < 0 || value > 1 ||
      value === state.expeditionFatigue) return;
  const recovery = Math.max(0, state.expeditionFatigue - value);
  state.expeditionFatigue = value;
  for (const arm of arms) state.fatigue[arm] = Math.max(value, state.fatigue[arm] - recovery);
  if (state.moves && value === 1) state.status = "fell";
}

// Big-wall contacts are sorted by altitude. Keep dragging local even when
// the wall has thousands of holds. School routes have unordered alternatives.
export function nearHolds(route, z, radius) {
  const { holds } = route;
  if (!route.big) return holds;
  let low = 0, high = holds.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (holds[mid].z < z - radius) low = mid + 1;
    else high = mid;
  }
  high = low;
  while (high < holds.length && holds[high].z <= z + radius) high++;
  return holds.slice(low, high);
}

export function options(state, limb) {
  if (state.status !== "playing" || !limbs.includes(limb)) return [];
  const { contacts, route } = state;
  const occupied = Object.values(contacts);
  return nearHolds(route, contacts[limb].z, 1.26).filter(p => !occupied.some(other => p.id === other.id)
    && distance(contacts[limb], p) <= (limb[1] === "h" ? 1.25 : 1.05)
    && pose({ ...contacts, [limb]: p }, 0));
}

export function shift(state, amount, extension = state.extension) {
  if (state.status !== "playing" || !Number.isFinite(amount) || !Number.isFinite(extension)) return;
  state.shift = clamp(amount, -1, 1);
  state.extension = clamp(extension, -1, 1);
  state.hip = pose(state.contacts, state.shift, state.extension);
}

// Angles on the wall, measured from vertical down, positive to the right.
// Fingers pull towards the shoulder, a shoe pushes away from the pelvis.
// Pinches allow a stronger lateral pull than a sloping hold.
const cone = { bac: 1.17, pince: .91, plat: .64, reglette: .75 };
export const pressure = { rest: .28, low: .62, high: 1.38, limit: 1.85 };
function bearing(limb, p, hip) {
  const side = limb[0] === "l" ? -1 : 1;
  const normal = Math.atan(p.slope);
  if (limb[1] === "f") return .7 * Math.atan2(p.x - hip.x - side * .10, Math.max(.32, hip.z - p.z)) + .3 * normal;
  const angle = Math.atan2(hip.x + side * .18 - p.x, Math.max(.32, p.z - hip.z - .43));
  const alignment = p.kind === "pince" ? 1 : p.kind === "bac" ? .75 : .48;
  return angle * alignment + normal * (1 - alignment);
}

function tolerance(surface, p) {
  return cone[p.kind] * (1 - gripLoss(surface, p) * .75);
}

// Keep the initial direction of a deliberate placement. As the climber shifts,
// a well seated contact can turn into a source of strain and vice versa.
function friction(state, limb) {
  const angle = state.bearings[limb];
  if (angle == null) return 1;
  const p = state.contacts[limb];
  const deviation = Math.abs(angle - bearing(limb, p, state.hip)) / tolerance(state.surface, p);
  return .73 + .65 * Math.min(1.3, deviation);
}

// Estimated share carried by the feet, used both for feedback and arm load.
export function footing(state) {
  if (state.route.big) return equilibrium(state).feet;
  const { lf, rf } = state.contacts;
  const balance = Math.abs(state.hip.x - clamp(state.hip.x, Math.min(lf.x, rf.x), Math.max(lf.x, rf.x)));
  const extension = (state.hip.y + .26) / .065;
  const slip = gripLoss(state.surface, lf) + gripLoss(state.surface, rf);
  return clamp(.58 + .14 * extension - .65 * balance - .16 * slip
    + .13 * (2 - friction(state, "lf") - friction(state, "rf")), .12, .87);
}

// A probe is reversible. Only move() may commit a contact or report progress.
// A vector of length one represents a normal pull, independent of screen size.
export function probe(state, limb, holdId, pull) {
  const target = options(state, limb).find(p => p.id === holdId);
  if (!target || (pull && (!Number.isFinite(pull.x) || !Number.isFinite(pull.y)))) return null;
  const contacts = { ...state.contacts, [limb]: target };
  const force = pull ? Math.hypot(pull.x, pull.y) : 0;
  const angle = pull ? Math.atan2(pull.x, pull.y) : null;
  const weight = clamp(force, 0, 1);
  const transfer = pull ? clamp(state.shift - .48 * clamp(pull.x, -1, 1), -1, 1) : state.shift;
  // Let the legs flex again between steps. Repeated pulls should not lock
  // the climber at full extension for the rest of the pitch.
  const extension = clamp(state.extension * (1 - .55 * weight) + weight * (limb[1] === "f" ? .48 : .12), -1, 1);
  const hip = pose(contacts, transfer, extension);
  const axis = bearing(limb, target, hip);
  const width = tolerance(state.surface, target);
  const deviation = pull ? Math.abs(angle - axis) / width : 0;
  const slip = force > pressure.limit || (force > pressure.rest && deviation > 1);
  const precise = force >= pressure.low && force <= pressure.high && deviation <= .45;
  const bearings = { ...state.bearings };
  if (force > pressure.rest) bearings[limb] = angle;
  else delete bearings[limb];
  const stance = { contacts, hip, shift: transfer, extension, bearings };
  // A secure hand can support a high step on the same side. Check it
  // against the intermediate stance, including the newly vacated hold.
  const foot = limb[0] + "f";
  const steps = precise && limb[1] === "h" && !finished(contacts, state.route)
    ? options({ ...state, ...stance }, foot).filter(p => p.z > contacts[foot].z && p.z < target.z)
    : [];
  return { target, stance, axis, width, angle, force, slip, precise, foot, steps };
}

// A limb in the air cannot support weight. Resolve forces before the
// transfer, and again on landing, rather than counting a free hand twice.
function load(state, arm, balance) {
  const hand = state.contacts[arm];
  const bent = clamp(1.2 - (hand.z - state.hip.z), 0, 1);
  if (balance) {
    const force = balance.forces[arm];
    const relative = force.load / (force.limit || 1);
    // Capacity already includes lip, wetness and accumulated fatigue. The
    // floor models grip maintenance while the force solver unloads one arm.
    return .015 + .72 * relative ** 1.65 * (1 + .4 * bent);
  }
  // The short top-rope school keeps its expedition fatigue contract.
  const centre = (state.contacts.lf.x + state.contacts.rf.x) / 2;
  const bias = clamp((state.hip.x - centre) * (arm === "lh" ? -2 : 2), -0.55, 0.55);
  const { surface } = state;
  // Both arms compensate for poor footholds. A slippery hand loads its
  // own forearm, including when it supports the other arm during a rest.
  return grip[hand.kind] * friction(state, arm) * (1 + bias) * (0.72 + 0.55 * bent)
    * (1 - footing(state)) / .42 / (1 - gripLoss(surface, hand));
}

function exert(state, arm, effort, balance) {
  state.fatigue[arm] = Math.min(1, state.fatigue[arm] + effort * load(state, arm, balance));
  if (state.fatigue[arm] >= 1) state.status = "fell";
}

export function tick(state, seconds, balance) {
  if (state.status !== "playing" || !state.moves || !(seconds > 0) || !Number.isFinite(seconds)) return;
  const rate = 0.001 + state.route.difficulty * 0.0012;
  state.seconds += seconds;
  if (state.route.big) balance ??= equilibrium(state);
  for (const arm of arms) exert(state, arm, seconds * rate, balance);
}

export function rest(state, arm) {
  if (state.status !== "playing" || !arms.includes(arm)) return "Choisis une main pour délayer.";
  const extra = state.fatigue[arm] - state.expeditionFatigue;
  if (extra <= 0) return state.expeditionFatigue
    ? "Il reste la fatigue de l’expédition. Repose-toi au pied de la voie."
    : "Cet avant-bras est déjà reposé.";
  const other = arm === "lh" ? "rh" : "lh";
  const single = state.route.big ? equilibrium(state, arm) : null;
  if (single?.margin < 0) return "Impossible de lâcher cette main dans cette posture.";
  const recovery = Math.min(extra, 0.32);
  if (state.fatigue[other] + 0.3 * recovery * load(state, other, single) >= 1) {
    return "L’autre bras est trop chargé. Déplace le bassin.";
  }
  exert(state, other, 0.3 * recovery, single);
  state.fatigue[arm] = Math.max(state.expeditionFatigue, state.fatigue[arm] - recovery);
}

export function move(state, limb, holdId, pull, stepId) {
  const contact = probe(state, limb, holdId, pull);
  if (!contact) return "Prise occupée ou hors de portée. Essaie un autre appui.";
  if (contact.slip) return contact.force > pressure.limit
    ? "Trop de force. Raccourcis ton geste."
    : "Ça glisse. Change l’angle de ton geste.";
  const { target, stance, precise, force } = contact;
  if (stepId != null && !contact.steps.some(p => p.id === stepId)) {
    return "Appui impossible. Cherche une autre prise de pied.";
  }
  const span = distance(state.contacts[limb], target);
  const effort = (0.005 + 0.004 * state.route.difficulty)
    * (0.5 + span) * (1 + gripLoss(state.surface, target) * span)
    * (precise ? .68 : force > pressure.high ? 1.45 : 1);
  const transfer = state.route.big && equilibrium({ ...state, ...stance }, limb);
  const landing = state.route.big && equilibrium({ ...state, ...stance });
  for (const arm of arms) {
    if (transfer) {
      exert(state, arm, effort * .7, transfer);
      exert(state, arm, effort * .3, landing);
      continue;
    }
    const supporting = limb[1] === "h" && limb !== arm;
    exert(state, arm, effort * (supporting ? 1.5 : 0.8));
  }
  state.moves++;
  if (state.status === "fell") return;
  Object.assign(state, stance);
  if (precise) state.precise++;
  state.height = Math.max(state.contacts.lh.z, state.contacts.rh.z);
  if (finished(state.contacts, state.route)) state.status = "won";
  // Two real moves, with the usual fatigue and fall check on each one.
  if (stepId != null) return move(state, contact.foot, stepId);
}

function finished({ lh, rh }, route) {
  return Math.min(lh.z, rh.z) >= route.top;
}

// Look past the next move: taking the highest reachable hold can strand the
// feet. Cache one solution per attempt outside gameplay / serialised state.
const plans = new WeakMap();
const stance = contacts => limbs.map(limb => contacts[limb].id).join(",");

export function syncSurface(state, weather) {
  if (state.status !== "playing" || !weather) return false;
  const next = wallSurface(weather);
  if (next.id === state.surface.id) return false;
  state.surface = next;
  plans.delete(state);
  return true;
}

function candidates(state) {
  const choices = [];
  for (const limb of limbs) {
    for (const p of options(state, limb)) {
      const contacts = { ...state.contacts, [limb]: p };
      const { lh, rh, lf, rf } = contacts;
      const gain = p.z - state.contacts[limb].z;
      const spread = Math.abs(lh.z - rh.z) + Math.abs(lf.z - rf.z);
      const alignment = Math.abs(rh.x - lh.x - 0.5) + Math.abs(rf.x - lf.x - 0.5);
      const reach = (lh.z + rh.z - lf.z - rf.z) / 2;
      // In heavy rain a positive hold can justify a detour of about
      // half a metre compared to a pinch. Keep every legal option.
      const score = gain - 0.75 * (spread + alignment) - Math.abs(1.42 - reach)
        - 2.2 * gripLoss(state.surface, p);
      choices.push({ contacts, score, action: { limb, holdId: p.id } });
    }
  }
  return choices.sort((a, b) => b.score - a.score);
}

export function hint(state) {
  if (state.status !== "playing") return null;
  const current = stance(state.contacts);
  const known = plans.get(state)?.get(current);
  if (known) return known;
  const seen = new Set(), path = new Map();
  function visit(contacts, depth) {
    if (finished(contacts, state.route)) return true;
    const key = stance(contacts);
    if (depth >= 100 || seen.size >= 500 || seen.has(key)) return false;
    seen.add(key);
    for (const next of candidates({ ...state, contacts })) {
      if (visit(next.contacts, depth + 1)) {
        path.set(key, next.action);
        return true;
      }
    }
    return false;
  }
  visit(state.contacts, 0);
  plans.set(state, path);
  return path.get(current) ?? null;
}

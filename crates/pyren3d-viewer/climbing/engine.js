import { gripLoss, wallSurface } from "./grip.js";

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
    holds.push({ id: "p" + n, x: x / 100, y: -(2 + (n * 7) % 4) / 100, z: z / 100, kind });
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
function pose(contacts, shift) {
  const { lh, rh, lf, rf } = contacts;
  const hands = (lh.z + rh.z) / 2, feet = (lf.z + rf.z) / 2;
  if (hands - feet < 0.92) return null;
  const centre = (lh.x + rh.x + lf.x + rf.x) / 4;
  const y = -0.26;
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
    if (low <= high) return { x, y, z: clamp((feet + hands) / 2, low, high) };
  }
  return null;
}

export function start(route, expeditionFatigue = 0, weather) {
  const contacts = {};
  for (const limb of limbs) contacts[limb] = route.holds.find(p => p.id === route.initial[limb]);
  const state = {
    route, contacts, hip: pose(contacts, 0), shift: 0, fatigue: { lh: 0, rh: 0 },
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

export function options(state, limb) {
  if (state.status !== "playing" || !limbs.includes(limb)) return [];
  const { contacts, route } = state;
  const occupied = Object.values(contacts);
  return route.holds.filter(p => !occupied.some(other => p.id === other.id)
    && distance(contacts[limb], p) <= (limb[1] === "h" ? 1.25 : 1.05)
    && pose({ ...contacts, [limb]: p }, 0));
}

export function shift(state, amount) {
  if (state.status !== "playing" || !Number.isFinite(amount)) return;
  state.shift = clamp(amount, -1, 1);
  state.hip = pose(state.contacts, state.shift);
}

// Load increases with a bent arm and a weak hold. Weight on the opposite
// side relieves the arm, so a transfer can protect a tired forearm.
function load(state, arm) {
  const hand = state.contacts[arm];
  const bent = clamp(1.2 - (hand.z - state.hip.z), 0, 1);
  const centre = (state.contacts.lf.x + state.contacts.rf.x) / 2;
  const bias = clamp((state.hip.x - centre) * (arm === "lh" ? -2 : 2), -0.55, 0.55);
  const { surface, contacts } = state;
  // Both arms compensate for poor footholds. A slippery hand loads its
  // own forearm, including when it supports the other arm during a rest.
  const feet = gripLoss(surface, contacts.lf) + gripLoss(surface, contacts.rf);
  return grip[hand.kind] * (1 + bias) * (0.72 + 0.55 * bent)
    * (1 + 0.15 * feet) / (1 - gripLoss(surface, hand));
}

function exert(state, arm, effort) {
  state.fatigue[arm] = Math.min(1, state.fatigue[arm] + effort * load(state, arm));
  if (state.fatigue[arm] >= 1) state.status = "fell";
}

export function tick(state, seconds) {
  if (state.status !== "playing" || !state.moves || !(seconds > 0) || !Number.isFinite(seconds)) return;
  const rate = 0.001 + state.route.difficulty * 0.0012;
  state.seconds += seconds;
  for (const arm of arms) exert(state, arm, seconds * rate);
}

export function rest(state, arm) {
  if (state.status !== "playing" || !arms.includes(arm)) return "Choisis une main pour délayer.";
  const extra = state.fatigue[arm] - state.expeditionFatigue;
  if (extra <= 0) return state.expeditionFatigue
    ? "Il reste la fatigue de l’expédition. Repose-toi au pied de la voie."
    : "Cet avant-bras est déjà reposé.";
  const other = arm === "lh" ? "rh" : "lh";
  const recovery = Math.min(extra, 0.32);
  if (state.fatigue[other] + 0.3 * recovery * load(state, other) >= 1) {
    return "L’autre bras est trop chargé. Déplace le bassin.";
  }
  exert(state, other, 0.3 * recovery);
  state.fatigue[arm] = Math.max(state.expeditionFatigue, state.fatigue[arm] - recovery);
}

export function move(state, limb, holdId) {
  const target = options(state, limb).find(p => p.id === holdId);
  if (!target) return "Prise occupée ou hors de portée. Essaie un autre appui.";
  const span = distance(state.contacts[limb], target);
  const effort = (0.005 + 0.004 * state.route.difficulty)
    * (0.5 + span) * (1 + gripLoss(state.surface, target) * span);
  for (const arm of arms) {
    const supporting = limb[1] === "h" && limb !== arm;
    exert(state, arm, effort * (supporting ? 1.5 : 0.8));
  }
  state.moves++;
  if (state.status === "fell") return;
  state.contacts[limb] = target;
  state.hip = pose(state.contacts, state.shift);
  state.height = Math.max(state.contacts.lh.z, state.contacts.rh.z);
  if (finished(state.contacts, state.route)) state.status = "won";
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

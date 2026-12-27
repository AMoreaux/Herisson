import { move, nearHolds, options, probe, shift, start, tick } from "./engine.js";
import { carriedWeight, defaultGear, validGear } from "./gear.js";
import { advanceBody, dynamics, land, settle } from "./dynamics.js";
export { settle } from "./dynamics.js";
import { equilibrium } from "./balance.js";
import { hasRock } from "./contact.js";
import { releaseRope, ropeReach, stepRope, tooFastToGrip } from "./rope.js";

export const limbs = ["lh", "rh", "lf", "rf"];
const ids = contacts => limbs.map(limb => contacts[limb].id);
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const lastClip = s => s.anchors.findLast(a => a.clipped);
const floor = s => Math.max(s.contacts.lf.z, s.contacts.rf.z) < .51;
const onLedge = s => s.route.ledges.some(z => Math.abs(z - Math.min(s.contacts.lf.z, s.contacts.rf.z)) < .35);
export const nearby = (s, p) => Math.hypot(s.hip.x - p.x, s.hip.z + .26 - p.z) <= 1.02;
const holdMaps = new WeakMap();
function holdsById(route) {
  if (!holdMaps.has(route)) holdMaps.set(route, new Map(route.holds.map(p => [p.id, p])));
  return holdMaps.get(route);
}

export function ascent(route, gear = defaultGear) {
  if (!validGear(gear)) throw new TypeError("Équipement de grande paroi invalide.");
  return Object.assign(start(route), {
    gear: { ...gear },
    anchors: [], bag: null, trail: [], hour: 7, day: 1, sleeping: false, falls: 0,
  });
}

function advance(s, minutes) {
  const total = Math.round(s.hour * 60) + minutes;
  s.day += Math.floor(total / 1440);
  s.hour = total % 1440 / 60;
}

export function equipment(s) {
  const clipped = lastClip(s);
  const ledge = floor(s) || onLedge(s);
  const secured = s.anchors.some(p => p.clipped && nearby(s, p));
  const hasBag = !s.bag || distance(s.hip, s.bag) < 1.18 || (floor(s) && s.bag.z === .25);
  const canSleep = hasBag && s.gear.sleep !== "none" && (ledge || (secured && s.gear.sleep === "ledge"));
  // Keep old saves with more clips than today's rack. No new clip is
  // possible until enough quickdraws have been recovered on descent.
  const remaining = Math.max(0, s.gear.rack - s.anchors.filter(a => a.clipped).length);
  return { clipped, ledge, secured, hasBag, canSleep, remaining, weight: carriedWeight(s.gear, s.bag) };
}

export function putAnchor(s, p) {
  if (s.rope) return "Retrouve tes appuis avant de poser un point.";
  if (!Number.isFinite(p.x) || !Number.isFinite(p.z) || p.z < .25 || p.z > s.route.top ||
      Math.abs(p.x) > 1 || !nearby(s, p)) return "Trop loin. Choisis la roche près de ton épaule.";
  if (!hasRock(s.route, p.x, p.z)) return "Zone sans relevé de roche. Impossible d’y poser un point.";
  if (s.anchors.some(a => distance(p, a) < .32)) return "Il y a déjà un point ici. Sélectionne-le pour y fixer la corde.";
  s.anchors.push({ x: p.x, y: -.05, z: p.z, clipped: false });
  s.anchors.sort((a, b) => a.z - b.z);
  advance(s, 4);
}

export function clip(s, anchor) {
  if (s.rope) return "Impossible de détacher la corde en suspension.";
  if (!s.anchors.includes(anchor) || !nearby(s, anchor)) return "Approche-toi de ce point pour manipuler la corde.";
  if (anchor.clipped) {
    if (lastClip(s) !== anchor) return "Détache d’abord la corde du point supérieur.";
    anchor.clipped = false;
    delete anchor.index;
    delete anchor.stance;
    delete s.hanging;
  } else {
    if (lastClip(s)?.z > anchor.z) return "La corde passe déjà par un point plus haut.";
    if (!equipment(s).remaining) return "Plus de dégaines. Redescends pour en récupérer ou détache le dernier point.";
    anchor.clipped = true;
    // Only a clipped point retains a fall. The checkpoint is a real stance
    // visited by this climber, never a teleport to a guessed pair of holds.
    anchor.index = s.trail.length;
    anchor.stance = [s.shift, s.extension];
  }
  advance(s, 1);
}

export function handleBag(s) {
  if (s.rope) return "Retrouve tes appuis avant de manipuler le sac.";
  if (s.bag) {
    if (!equipment(s).hasBag) return "Sac hors de portée. Redescends le chercher.";
    s.bag = null;
  } else {
    const { ledge, secured } = equipment(s);
    if (!ledge && !secured) return "Fixe la corde près de toi ou rejoins une vire pour déposer le sac.";
    const side = s.hip.x > .32 ? -1 : 1;
    s.bag = { x: s.hip.x + side * .56, y: -.12, z: floor(s) ? .25 : s.hip.z - .28 };
  }
  advance(s, 2);
}

export function bivouac(s, hours) {
  if (s.rope) return "Retrouve tes appuis avant de bivouaquer.";
  const { hasBag, canSleep } = equipment(s);
  if (s.gear.sleep === "none") return "Tu es parti sans couchage. Impossible de dormir sur cette voie.";
  if (!hasBag) return "Ton duvet est dans le sac. Redescends le chercher.";
  if (!canSleep && s.gear.sleep === "bag") return "Avec le duvet seul, rejoins une vire ou le pied de la falaise.";
  if (!canSleep) return "Pour dormir en paroi, fixe la corde à un point tout près de toi ou rejoins une vire.";
  if (![4, 8].includes(hours)) return "Choisis une durée de sommeil.";
  advance(s, hours * 60);
  for (const arm of ["lh", "rh"]) s.fatigue[arm] = Math.max(0, s.fatigue[arm] - hours * .125);
  s.sleeping = true;
}

// Store one reversible change per move. The descent replays the actual
// contacts in reverse order, even after traverses or non-standard choices.
function undo(s) {
  settle(s);
  delete s.hanging;
  const [limb, id, x, z] = s.trail.pop();
  s.contacts[limb] = holdsById(s.route).get(id);
  shift(s, x, z);
  s.height = Math.max(s.contacts.lh.z, s.contacts.rh.z);
  for (const a of s.anchors) {
    if (a.clipped && a.index > s.trail.length) {
      a.clipped = false;
      delete a.index;
      delete a.stance;
    }
  }
}

// Returning via another line can put the same ledge at a different step.
// Find a reachable stance along the current path without moving the player.
export function descentToBag(s) {
  if (s.rope || !s.bag || equipment(s).hasBag) return null;
  if (s.bag.z === .25) return 0;
  const path = { ...s, contacts: { ...s.contacts }, anchors: [], trail: s.trail.slice() };
  while (path.trail.length) {
    undo(path);
    if (equipment(path).hasBag) return path.trail.length;
  }
  return null;
}

export function descend(s) {
  if (s.rope || !s.trail.length || s.status !== "playing" || s.sleeping) return false;
  undo(s);
  advance(s, 1);
  return true;
}

function catchFall(s) {
  if (s.status !== "fell") return;
  const anchor = lastClip(s);
  const body = dynamics(s);
  // Capture the real launch position before rolling back route history.
  // The checkpoint remains a reversible path, never a physical support.
  if (anchor) s.rope = releaseRope(s, anchor, body);
  s.status = "playing";
  settle(s);
  // When climbing back below a high clip the new trail already describes
  // the terrain under it. A second fall must not erase that approach.
  if (!anchor || s.hip.z > s.rope.anchor.z || s.trail.length === anchor.index) {
    while (s.trail.length > (anchor?.index ?? 0)) undo(s);
    const [offset, extension] = anchor?.stance ?? [0, 0];
    shift(s, offset, extension);
  }
  s.fatigue = { lh: .5, rh: .5 };
  if (anchor) {
    s.hanging = true;
    if (body?.time > 0) stepRope(s, body.time);
  }
  s.falls++;
  advance(s, 30);
  return anchor ? "Chute · Tu es retenu par le dernier point mousquetonné." : "Aucune corde fixée. Retour au pied de la falaise.";
}

export function dropOnRope(s) {
  if (!lastClip(s) || s.status !== "playing" || s.sleeping || s.rope) return;
  s.status = "fell";
  return catchFall(s);
}

export function ropeOptions(s, key) {
  if (!s.rope?.caught || s.rope.recovery || !limbs.includes(key)) return [];
  return nearHolds(s.route, s.rope.hip.z, 1.28).filter(p => ropeReach(s, key, p));
}

// Find a stance near the actual catch, not necessarily near the bolt.
// Follow the reversible trail down and allow one new, reversible placement.
// This also permits traversing to a hold never touched before the fall.
function recoveryPlan(s, key, target) {
  const { hip } = s.rope;
  const base = { ...s, contacts: { ...s.contacts }, anchors: [], trail: s.trail.slice() };
  delete base.rope;
  delete base.hanging;
  let best, score = Infinity;
  for (;;) {
    shift(base, 0, 0);
    if (Math.abs(base.hip.z - hip.z) < 1.18) {
      const current = base.contacts[key];
      const change = current !== target;
      const stance = change ? probe(base, key, target.id)?.stance :
        { contacts: { ...base.contacts }, hip: base.hip, shift: 0, extension: 0, bearings: {} };
      if (stance) {
        const cost = distance(stance.hip, hip) + (change ? .055 : 0);
        const trial = { ...base, ...stance };
        if (cost < score && cost < .66 && ropeReach(s, key, target, stance.hip) &&
            (!change || options(trial, key).includes(current))) {
          const load = equilibrium(trial);
          if (load.margin >= 0) {
            const limits = Object.fromEntries(limbs.map(k => [k, load.forces[k].limit]));
            best = { stance, limits, key, index: base.trail.length, change, time: 0,
              order: [key, ...limbs.filter(k => k !== key)] };
            score = cost;
          }
        }
      }
    }
    if (!base.trail.length) break;
    // Older route sections can be far below us. A single nearby stance
    // suffices even if the player previously climbed past it multiple times.
    if (best && base.hip.z < hip.z - 1.2) break;
    undo(base);
  }
  return best;
}

export function graspRopeHold(s, key, id) {
  const r = s.rope;
  if (!r?.caught || r.recovery) return "Attends que la corde freine la chute.";
  const target = ropeOptions(s, key).find(p => p.id === id);
  if (!target) return "Hors de portée · Rapproche le bassin ou règle la corde.";
  if (tooFastToGrip(r)) {
    return "Trop de vitesse · Saisis au retour du balancement.";
  }
  const plan = recoveryPlan(s, key, target);
  if (!plan) return "Balance-toi vers la voie ou ravale un peu de corde.";
  r.grips[key] = target;
  r.recovery = plan;
}

function finishRecovery(s) {
  const { stance, key, change, index } = s.rope.recovery;
  const old = s.contacts;
  for (let i = s.trail.length - 1; i >= index; i--) {
    const [limb, id] = s.trail[i];
    old[limb] = holdsById(s.route).get(id);
  }
  s.trail.length = index;
  if (change) {
    s.trail.push([key, old[key].id, 0, 0]);
    s.moves++;
  }
  Object.assign(s, stance);
  s.height = Math.max(s.contacts.lh.z, s.contacts.rh.z);
  if (Math.min(s.contacts.lh.z, s.contacts.rh.z) >= s.route.top) s.status = "won";
  // The top quickdraw stays clipped even below the original clipping ledge.
  for (const point of s.anchors) {
    if (point.clipped && point.index >= index) {
      point.index = s.trail.length;
      point.stance = [s.shift, s.extension];
    }
  }
  delete s.rope;
  delete s.hanging;
  advance(s, 1);
}

export function strain(s, seconds, balance) {
  if (s.sleeping || s.status !== "playing" || !Number.isFinite(seconds) || seconds <= 0) return;
  if (s.rope) {
    const result = stepRope(s, seconds);
    if (result === "lost") return "La prise a lâché · La corde te retient encore.";
    if (result === "stood") {
      finishRecovery(s);
      return "Quatre appuis retrouvés · Tu peux reprendre l’ascension.";
    }
    return;
  }
  const loose = dynamics(s)?.loose;
  if (!loose) balance ??= equilibrium(s);
  if (advanceBody(s, seconds, balance)) s.status = "fell";
  if (s.trail.length) tick(s, seconds, dynamics(s)?.load ?? balance);
  return catchFall(s);
}

export function placeLimb(s, limb, id) {
  if (s.rope) return graspRopeHold(s, limb, id);
  if (s.sleeping || !limbs.includes(limb)) return "Choisis une main ou un pied.";
  if (dynamics(s)?.loose && dynamics(s).loose !== limb) return "Reprends d’abord ton appui libre.";
  const contact = probe(s, limb, id);
  if (!contact) return "Pas d’appui à cet endroit. La prise est occupée ou hors de portée.";
  const released = equilibrium({ ...s, ...contact.stance }, limb);
  // Keyboard moves and fast flicks also have a flight phase. Never add
  // another flight to a gesture already integrated during the drag.
  const active = dynamics(s);
  const elapsed = active?.free === limb ? active.elapsed : 0;
  const origin = active?.loose ? active.end : s.contacts[limb];
  const flight = Math.max(0, .12 + .14 * distance(contact.target, origin) - elapsed);
  if (advanceBody(s, flight, released)) {
    s.status = "fell";
    return catchFall(s);
  }
  const entry = [limb, s.contacts[limb].id, s.shift, s.extension];
  delete s.hanging;
  const error = move(s, limb, id);
  if (error) return error;
  land(s);
  advance(s, 3);
  if (s.status === "fell") return catchFall(s);
  s.trail.push(entry);
  if (s.status === "won" && equilibrium(s).margin < 0) {
    // Both hands reached the lip but this pose cannot support the body.
    s.status = "fell";
    return catchFall(s);
  }
}

// Use the line as a guide, never as an input constraint. After a deviation
// prefer reachable holds near the line that bring the lowest limb up.
export function suggestion(s) {
  const { line } = s.route;
  const reachable = Object.fromEntries(limbs.map(k => [k, options(s, k)]));
  const current = new Set(ids(s.contacts));
  for (const entry of line) {
    if (current.has(entry.holdId)) continue;
    const target = reachable[entry.limb].find(p => p.id === entry.holdId);
    if (target && target.z > s.contacts[entry.limb].z) return { limb: entry.limb, target };
  }
  let best, gain = 0;
  for (const limb of limbs) for (const target of reachable[limb]) {
    const diff = target.z - s.contacts[limb].z;
    if (diff > gain) {
      best = { limb, target };
      gain = diff;
    }
  }
  return best;
}

// Large climbs take multiple sessions. Keep just the local solo attempt,
// independently for each account and cliff, never in the Aventure save.
const key = (owner, route) => "herisson.falaise.v1." + owner + "." + route.id;
export function saveAscent(s, owner) {
  if (!owner) return false;
  try {
    const { route, contacts, hip, surface, rope, ...data } = s;
    if (rope) {
      const { hip, velocity, length, desired, peak, lowest, start, caught } = rope;
      data.rope = { hip, velocity, length, desired, peak, lowest, start, caught };
    }
    localStorage.setItem(key(owner, route), JSON.stringify({ ...data, holds: ids(contacts) }));
    return true;
  } catch { return false; }
}

export function resumeAscent(route, owner) {
  const s = ascent(route);
  if (!owner) return s;
  try {
    const data = JSON.parse(localStorage.getItem(key(owner, route)));
    if (!data || data.status !== "playing") return s;
    const gear = data.gear === undefined ? defaultGear : data.gear;
    if (!validGear(gear)) return s;
    const byId = holdsById(route);
    const valid = (p, y) => Number.isFinite(p.x) && Math.abs(p.x) <= 1 && p.y === y &&
      Number.isFinite(p.z) && p.z >= 0 && p.z <= route.top;
    if (data.holds.length !== 4 || new Set(data.holds).size !== 4 || !data.holds.every(id => byId.has(id)) ||
        !Array.isArray(data.trail) || data.trail.length > data.moves ||
        !data.anchors.every((a, i) => valid(a, -.05) && (!i || data.anchors[i-1].z <= a.z) &&
          (a.stance === undefined || Array.isArray(a.stance) && a.stance.length === 2 &&
            a.stance.every(n => Number.isFinite(n) && Math.abs(n) <= 1)) &&
          (a.clipped === false || a.clipped === true && Number.isInteger(a.index) && a.index >= 0 && a.index <= data.trail.length)) ||
        (data.bag !== null && !valid(data.bag, -.12)) ||
        data.hour < 0 || data.hour >= 24 || data.day < 1 ||
        [data.fatigue.lh, data.fatigue.rh].some(value => value < 0 || value >= 1) ||
        ![data.hour, data.day, data.fatigue.lh, data.fatigue.rh, data.shift, data.extension, data.moves, data.falls, data.seconds].every(Number.isFinite)) return s;
    const contacts = Object.fromEntries(limbs.map((limb, i) => [limb, byId.get(data.holds[i])]));
    const path = { ...s, contacts: { ...contacts } };
    for (let i = data.trail.length - 1; i >= 0; i--) {
      const [limb, id, x, z] = data.trail[i];
      if (!Number.isFinite(x) || !Number.isFinite(z) || !options(path, limb).some(p => p.id === id)) return s;
      path.contacts[limb] = byId.get(id);
    }
    if (limbs.some(key => path.contacts[key] !== s.contacts[key])) return s;
    const restored = { ...s, gear: { ...gear }, contacts, height: Math.max(contacts.lh.z, contacts.rh.z) };
    for (const k of ["hour","day","moves","seconds","fatigue","anchors","trail","bag","falls"]) restored[k] = data[k];
    shift(restored, data.shift, data.extension);
    if (data.hanging === true && lastClip(restored)) {
      restored.hanging = true;
      const r = restored.rope = releaseRope(restored, lastClip(restored));
      const saved = data.rope;
      if (saved) {
        const { hip, velocity, length, desired = length, peak, lowest, start, caught } = saved;
        const vector = p => [p.x,p.y,p.z].every(Number.isFinite);
        if (!vector(hip) || !vector(velocity) || ![length,desired,peak,lowest,start].every(Number.isFinite) ||
            Math.hypot(velocity.x,velocity.y,velocity.z) > 60 || Math.abs(hip.x) > route.top+4 ||
            hip.z < .68 || hip.z > route.top + 2 || hip.y > 0 || hip.y < -route.top-3 ||
            lowest < .68 || lowest > start || start > route.top + 2 || desired < .2 || desired > route.top+4 ||
            peak < 0 || peak > 1e6 || length < .2 || length > route.top+4 || typeof caught !== "boolean") return s;
        Object.assign(r, { hip, velocity, length, peak, lowest, start, caught, desired });
      }
    }
    if (restored.hip) return restored;
  } catch { /* Missing storage or an old route, start at the foot. */ }
  return s;
}

import { constrain, equilibrium } from "./balance.js";
import { transfer } from "./transfer.js";

// SI units, x across the wall, y into the rock, z up. The motion is a
// perturbation of the voluntary posture. The static solve supplies the
// muscle effort each limb aims for, not the instantaneous reaction.
const step = 1 / 120;
const keys = ["lh", "rh", "lf", "rf"];
const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
const add = (a, b, k = 1) => v(a.x + k*b.x, a.y + k*b.y, a.z + k*b.z);
const sub = (a, b) => add(a, b, -1);
const cross = (a, b) => v(a.y*b.z - a.z*b.y, a.z*b.x - a.x*b.z, a.x*b.y - a.y*b.x);
const size = a => Math.hypot(a.x, a.y, a.z);
const dot = (a, b) => a.x*b.x + a.y*b.y + a.z*b.z;
const motion = new WeakMap();

// Save points contain the last committed stance. Never serialize substeps,
// a pending catch, or an impulse into a later session.
export const dynamics = state => motion.get(state);
export const settle = state => motion.delete(state);

function start(state) {
  const full = equilibrium(state);
  const body = {
    offset: v(), velocity: v(), angle: v(), spin: v(), acceleration: v(),
    effort: { ...full.forces }, load: full, time: 0, elapsed: 0, free: null,
  };
  motion.set(state, body);
  return body;
}

// Keep the last grip as a possible destination, never as a hidden support.
// The free limb is a damped pendulum attached to the moving girdle.
function pivot(state, body, swing) {
  const arm = v(swing.side * (swing.hand ? .18 : .10), 0, swing.hand ? .25 : -.21);
  return add(add(add(state.hip, body.offset), v(0, 0, .21)), add(arm, cross(body.angle, arm)));
}

export function letGo(state, key, from = state.contacts[key]) {
  if (!keys.includes(key) || state.status !== "playing" || state.sleeping) return;
  const body = dynamics(state) ?? start(state);
  if (body.loose && body.loose !== key) return;
  const hand = key[1] === "h", side = key[0] === "l" ? -1 : 1;
  const swing = body.swing = { hand, side, length: hand ? .61 : .82, speed: 0 };
  const root = pivot(state, body, swing);
  const delta = sub(v(from.x, from.y ?? -.05, from.z), root);
  const radius = Math.max(.12, Math.hypot(delta.x, delta.z));
  swing.radius = Math.min(swing.length, radius);
  // A raised arm goes around the outside of its shoulder on the way down.
  const lateral = delta.z > 0 ? Math.max(.12, side * delta.x) : side * delta.x;
  swing.theta = Math.max(-.55, Math.min(hand ? 2.45 : 1.5, Math.atan2(lateral, -delta.z)));
  body.loose = key;
  body.elapsed = 0;
  body.end = add(root, delta, Math.min(1, (swing.length + .16) / size(delta)));
  body.reach = null;
  body.load = transfer(state, key, body.end, null, 0);
  body.effort[key] = v();
}

export function land(state) {
  const body = dynamics(state);
  if (!body) return;
  // Keep both velocities and all reactions on the other three holds.
  body.loose = body.free = body.swing = body.reach = body.end = null;
  body.elapsed = 0;
}

export function reachBack(state) {
  const body = dynamics(state);
  if (!body?.loose || body.reach) return;
  const target = state.contacts[body.loose];
  body.reach = { from: body.end, target, time: 0, duration: .07 + .14 * size(sub(target, body.end)) };
}

function swingLimb(state, body) {
  const { swing, reach, acceleration } = body;
  if (reach) {
    reach.time += step;
    const t = Math.min(1, reach.time / reach.duration);
    body.end = add(reach.from, sub(reach.target, reach.from), t*t*(3 - 2*t));
    if (t >= 1) land(state);
    return;
  }
  const { side, theta, speed, length } = swing;
  // Extend a bent limb progressively instead of throwing the hand upwards
  // to the full pendulum radius at the instant of release.
  swing.radius += (length - swing.radius) * (1 - Math.exp(-step / .19));
  const gravity = (9.81 + acceleration.z) * Math.sin(theta);
  const drive = side * acceleration.x * Math.cos(theta);
  swing.speed -= step * ((gravity + drive) / length + 2.9 * speed + 5 * (theta - .33));
  swing.theta += step * swing.speed;
  // The elbow or knee folds as the swing reaches the body's midline.
  if (swing.theta < -.16) {
    swing.theta = -.16;
    swing.speed = Math.abs(swing.speed) * .32;
  }
  const root = pivot(state, body, swing);
  const tip = add(root, v(side * (.065 + swing.radius * Math.sin(swing.theta)), -.10, -swing.radius * Math.cos(swing.theta)));
  tip.z = Math.max(.04, tip.z);
  body.end = add(body.end, sub(tip, body.end), 1 - Math.exp(-step / .055));
}

// A pad has a small area. Moving its centre of pressure can oppose rolling
// by at most radius * normal force. Twisting draws on the friction left
// after supporting the tangential load. Both limits vanish on release.
function contactMoment(key, contact, force, rate) {
  const normal = contact.normal;
  const pressure = Math.max(0, dot(force, normal));
  const tangential2 = Math.max(0, dot(force, force) - pressure**2);
  const reserve = Math.sqrt(Math.max(0, (contact.friction * pressure)**2 - tangential2));
  const radius = key[1] === "h" ? .019 : .027;
  const scale = radius / Math.hypot(.2, size(rate));
  const roll = add(rate, normal, -dot(rate, normal));
  return add(add(v(), roll, -pressure * scale), normal, -reserve * dot(rate, normal) * scale);
}

function integrate(body, target) {
  const { offset, velocity, angle, spin, effort } = body;
  const { weight, forces } = target;
  const mass = weight / 9.81;
  const centre = add(target.centre, offset);
  const goal = target.shift3D ?? v();
  const rate = add(spin, angle, 4);
  const reactions = {};
  let resultant = v(0, 0, -weight), moment = v();
  for (const key of keys) {
    const f = forces[key];
    if (!f.point || !f.bound) {
      // Detachment cuts the reaction immediately, including damping.
      effort[key] = v();
      reactions[key] = f;
      continue;
    }
    const r = sub(f.point, centre);
    // Linearised displacement and velocity at each fixed contact. The
    // lever arm couples translation to rotation in both directions.
    const stretch = add(sub(offset, goal), cross(angle, r));
    const speed = add(velocity, cross(spin, r));
    const stiff = 1350 + 4.5 * f.load;
    const damping = .055 * stiff;
    const activation = 1 - Math.exp(-step / .085);
    const command = add(effort[key], sub(f, effort[key]), activation);
    const cone = { n: f.normal, μ: f.friction, bound: f.bound };
    effort[key] = constrain(command, cone);
    const trial = add(add(effort[key], stretch, -stiff), speed, -damping);
    const force = constrain(trial, cone);
    resultant = add(resultant, force);
    const couple = contactMoment(key, f, force, rate);
    moment = add(add(moment, cross(r, force)), couple);
    reactions[key] = { ...f, ...force, couple, load: size(force) };
  }
  // Principal inertias of the reduced body (mass times squared radii
  // of gyration). Integrate velocities before position and orientation.
  body.acceleration = add(v(), resultant, 1 / mass);
  body.velocity = add(velocity, body.acceleration, step);
  body.offset = add(offset, body.velocity, step);
  const alpha = v(moment.x / .22, moment.y / .23, moment.z / .078);
  body.spin = add(spin, alpha, step / mass);
  body.angle = add(angle, body.spin, step);
  const feet = Math.max(0, Math.min(1, (reactions.lf.z + reactions.rf.z) / weight));
  // Margin measures whether the requested pose can be held at rest. The
  // actual residual also includes intentional accelerations and braking.
  const forceError = size(resultant), torqueError = size(moment);
  body.load = { ...target, centre, forces: reactions, resultant, moment, feet, forceError, torqueError,
    staticError: target.error, error: Math.hypot(forceError, torqueError / .65) / weight };
}

function beyondReach(body) {
  // The maximum excursion of the shoulder girdle or hips is finite.
  // A reversal before that limit is a real recovery, even at three holds.
  const { angle, offset } = body;
  return size(offset) > .21 || size(angle) > .39 ||
    size(add(offset, cross(angle, v(0, 0, .32)))) > .25 ||
    size(add(offset, cross(angle, v(0, 0, -.23)))) > .25;
}

// Returns true when the remaining contacts can no longer arrest the
// movement. Only purposeful travel without a reaction counts towards the
// next placement. Time spent dangling cannot shorten a subsequent reach.
export function advanceBody(state, seconds, target) {
  if (!motion.has(state) && !target?.free && target?.margin >= 0) return false;
  const body = dynamics(state) ?? start(state);
  body.time += Math.min(2, seconds);
  while (body.time + 1e-10 >= step) {
    body.time -= step;
    if (!target && body.loose) swingLimb(state, body);
    const goal = target ?? (body.loose ? transfer(state, body.loose, body.end, null, 0) : equilibrium(state));
    if (body.free !== goal.free) body.elapsed = 0;
    body.free = goal.free;
    if (target && body.free && !goal.forces[body.free].point) body.elapsed += step;
    integrate(body, goal);
    if (beyondReach(body)) return true;
  }
  return false;
}

import { rockDepth } from "./balance.js";
import { surfaceAt } from "./contact.js";
import { carriedWeight } from "./gear.js";

// Metres and seconds in the same frame as the contact solver. The running
// end goes through the lower gate of the last quickdraw to the tie-in loop.
const dt = 1 / 240;
const gravity = 9.81;
const floor = .69;
const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const norm = p => Math.hypot(p.x, p.y, p.z);
const dot = (a, b) => a.x*b.x + a.y*b.y + a.z*b.z;
const add = (a, b, k = 1) => v(a.x + b.x*k, a.y + b.y*k, a.z + b.z*k);

function span(route, gate, hip) {
  const depth = rockDepth(route, hip.z) - rockDepth(route, gate.z + .16);
  return v(hip.x - gate.x, hip.y + .107 + depth - gate.y, hip.z + .052 - gate.z);
}

export function ropeSlack(route, r) {
  return Math.max(0, r.length - norm(span(route, r.anchor, r.hip)));
}

export const tooFastToGrip = r => norm(r.velocity) > 2.45;

export function releaseRope(s, point, body) {
  const anchor = v(point.x, -.07, point.z - .16);
  const hip = add(s.hip, body?.offset ?? v());
  const velocity = { ...body?.velocity ?? v() };
  if (body) {
    // Velocity at the harness, not at the centre of mass.
    hip.x -= .21 * body.angle.y;
    hip.y += .21 * body.angle.x;
    velocity.x -= .21 * body.spin.y;
    velocity.y += .21 * body.spin.x;
  }
  hip.z = Math.max(floor, hip.z);
  hip.y = Math.min(-.20, hip.y);
  const length = Math.max(.31, norm(span(s.route, anchor, hip)) + .14);
  return {
    anchor, hip, velocity, length, desired: length, mass: 70 + carriedWeight(s.gear, s.bag),
    tension: 0, peak: 0, stretch: 0, elapsed: 0, remainder: 0, grips: {},
    ground: false, caught: false, lowest: hip.z, start: hip.z,
  };
}

// Unilateral spring and damper. Dissipation acts along the rope only.
// A shortened or slack strand cannot push the climber back down.
export function ropeTension(length, distance, radialSpeed, mass) {
  const extension = distance - length;
  if (extension <= 0) return 0;
  const stiffness = 18500 / (1 + .24 * length);
  const damping = .68 * Math.sqrt(mass * stiffness) * Math.min(1, extension / .065);
  return Math.max(0, stiffness * extension + damping * radialSpeed);
}

export function pump(r, direction) {
  if (!r.caught || r.recovery || !Number.isFinite(direction)) return;
  // A finite lateral push. Alternating it with the swing adds energy.
  const impulse = clamp(direction, -1, 1) * 102;
  r.velocity.x = clamp(r.velocity.x + impulse / r.mass, -3.2, 3.2);
}

export function reel(r, change) {
  if (!r.caught || r.recovery || !Number.isFinite(change)) return;
  const max = Math.max(.31, r.anchor.z - floor + .3);
  r.desired = clamp(r.desired + change, .26, max);
}

export function ropeReach(s, key, hold, hip = s.rope.hip) {
  const side = key[0] === "l" ? -1 : 1, hand = key[1] === "h";
  const dx = hold.x - hip.x - side * (hand ? .18 : .10);
  const dz = hold.z - hip.z - (hand ? .47 : 0);
  const dy = surfaceAt(s.route, hold).depth - rockDepth(s.route, hip.z) - hip.y - (hand ? .075 : 0);
  return Math.hypot(dx, dy, dz) <= (hand ? .78 : .98) &&
    (hand ? hold.z > hip.z + .12 : hold.z < hip.z - .09);
}

export function ropeGoals(r) {
  const { hip, velocity } = r;
  const goals = { hip };
  for (const [prefix, sign] of [["l",-1],["r",1]]) {
    const trail = clamp(velocity.x * .09, -.24, .24);
    goals[prefix+"h"] = v(hip.x + sign * .43 - trail * .55, hip.y + .10, hip.z + .67);
    goals[prefix+"f"] = v(hip.x + sign * .23 - trail, hip.y + .09, Math.max(.045, hip.z - .70));
  }
  return Object.assign(goals, r.grips);
}

// Pull in towards the chosen real hold, then engage the other limbs in
// sequence. The harness keeps supporting the body during the transfer.
function recover(s, r, force) {
  const plan = r.recovery;
  plan.time += dt;
  const { hip, contacts } = plan.stance;
  const delta = add(hip, r.hip, -1);
  const gap = norm(delta);
  if (gap > .88 || plan.time > 3 || !ropeReach(s, plan.key, contacts[plan.key])) {
    r.grips = {};
    delete r.recovery;
    return "lost";
  }
  const order = plan.order;
  for (let i = 1; i < order.length; i++) {
    if (plan.time >= .16*i && gap < .39) r.grips[order[i]] = contacts[order[i]];
  }
  const count = Object.keys(r.grips).length;
  const target = norm(span(s.route, r.anchor, hip));
  r.desired = Math.max(.23, target + (count === 4 ? .12 : -.04));
  const effort = add(add(add(v(), delta, 82*r.mass), r.velocity, -17*r.mass), force, -1);
  let capacity = 0;
  for (const key of Object.keys(r.grips)) capacity += plan.limits[key];
  const scale = Math.min(1, capacity / Math.max(1, norm(effort)));
  force.x += scale * effort.x;
  force.y += scale * effort.y;
  force.z += scale * effort.z;
  if (count === 4 && gap < .024 && norm(r.velocity) < .12 && r.tension < 30) return "stood";
}

function step(s, r) {
  const { hip, velocity, mass, anchor } = r;
  const oldDepth = rockDepth(s.route, hip.z);
  const line = span(s.route, anchor, hip);
  const distance = Math.max(1e-6, norm(line));
  const winding = clamp((r.desired - r.length) / dt, -.88, .75);
  r.length += winding * dt;
  const speed = dot(velocity, line) / distance;
  r.stretch = Math.max(0, distance - r.length);
  r.tension = ropeTension(r.length, distance, speed - winding, mass);
  r.peak = Math.max(r.peak, r.tension);
  if (r.tension > 0) r.caught = true;
  const force = add(v(0, 0, -mass * gravity), line, -r.tension / distance);
  const result = r.recovery && recover(s, r, force);
  // Weak air/gear losses allow lateral oscillations after the arrest.
  const drag = .17 + .026 * norm(velocity);
  velocity.x += dt * (force.x / mass - drag * velocity.x);
  velocity.y += dt * (force.y / mass - drag * velocity.y);
  velocity.z += dt * (force.z / mass - drag * velocity.z);
  hip.x += velocity.x * dt;
  hip.z += velocity.z * dt;
  r.ground = hip.z <= floor;
  if (r.ground) {
    hip.z = floor;
    r.caught = true;
    velocity.z = Math.max(0, velocity.z);
    velocity.x *= Math.exp(-4 * dt);
  }
  hip.y += velocity.y * dt + oldDepth - rockDepth(s.route, hip.z);
  if (hip.y > -.20) {
    hip.y = -.20;
    velocity.y = Math.min(0, velocity.y);
  }
  r.elapsed += dt;
  r.lowest = Math.min(r.lowest, hip.z);
  return result;
}

export function stepRope(s, seconds) {
  const r = s.rope;
  r.remainder += Math.min(seconds, 2);
  while (r.remainder + 1e-10 >= dt) {
    r.remainder -= dt;
    const event = step(s, r);
    if (event) return event;
  }
}

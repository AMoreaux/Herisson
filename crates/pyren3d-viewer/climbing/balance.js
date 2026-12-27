import { carriedWeight, defaultGear } from "./gear.js";
import { gripLoss } from "./grip.js";
import { surfaceAt } from "./contact.js";

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const keys = ["lh", "rh", "lf", "rf"];
const bodyMass = 70;
const g = 9.81;
const zero = () => ({ x: 0, y: 0, z: 0 });
const add = (a, b, t = 1) => ({ x: a.x + b.x * t, y: a.y + b.y * t, z: a.z + b.z * t });
const diff = (a, b) => add(a, b, -1);
const lerp = (a, b, t) => add(a, diff(b, a), t);
const dot = (a, b) => a.x*b.x + a.y*b.y + a.z*b.z;
const length = a => Math.sqrt(dot(a, a));

export function rockDepth(route, z) {
  if (!route.scan) return 0;
  const { line } = route.scan;
  const pos = clamp(z / route.top, 0, 1) * (line.length - 1);
  const i = Math.min(line.length - 2, Math.floor(pos));
  return line[i][2] + (pos - i) * (line[i+1][2] - line[i][2]);
}

// Positive for a wall that projects out over the feet.
export function overhang(route, z) {
  const bottom = clamp(z - .8, 0, route.top - 1.6);
  return (rockDepth(route, bottom) - rockDepth(route, bottom + 1.6)) / 1.6;
}

function bend(a, b, pole, segment) {
  const d = diff(b, a);
  const axis = add(pole, d, -dot(pole, d) / Math.max(1e-8, dot(d, d)));
  const height = Math.sqrt(Math.max(0, segment ** 2 - dot(d, d) / 4));
  return add(lerp(a, b, .5), axis, height / (length(axis) || 1));
}

// De Leva's adult male mass fractions. The joint centres and segment lengths
// belong to the game rig. Include the moving limb even when its force is zero.
function massCentre(s, points, gear, incline) {
  const hip = s.hip;
  const lean = clamp(((points.lh.x + points.rh.x) / 2 - hip.x) * .33 - s.shift * .04, -.13, .13);
  const neck = add(hip, { x: lean, y: .085 - incline * .46, z: .502 });
  let sum = zero();
  const part = (point, fraction) => { sum = add(sum, point, fraction); };
  part(lerp(hip, neck, .5514), .4346);
  part(add(neck, { x: 0, y: .03, z: .12 }), .0694);
  for (const [prefix, sign] of [["l", -1], ["r", 1]]) {
    const shoulder = add(neck, { x: sign * .16, y: sign * s.shift * .038, z: -.053 });
    const grip = points[prefix + "h"];
    const wrist = lerp(grip, shoulder, .12);
    const elbow = bend(shoulder, wrist, { x: sign * .85, y: -.64, z: -1.8 }, .322);
    part(lerp(shoulder, elbow, .5772), .0271);
    part(lerp(elbow, wrist, .4574), .0162);
    part(lerp(wrist, grip, .79), .0061);
    const root = add(hip, { x: sign * .095, y: -sign * s.shift * .044, z: -.012 });
    const toe = points[prefix + "f"];
    const ankle = add(toe, { x: -sign * .068, y: -.092, z: .106 });
    const knee = bend(root, ankle, { x: sign, y: .18, z: .42 }, .43);
    part(lerp(root, knee, .4095), .1416);
    part(lerp(knee, ankle, .4459), .0433);
    part(lerp(ankle, toe, .4415), .0137);
  }
  // Body mass fractions sum to 1. The rack, harness and rope remain on the
  // belt when the pack is set down. The extra load moves behind the torso.
  const belt = s.route.big ? carriedWeight(gear, true) : 0;
  const pack = s.route.big ? carriedWeight(gear, s.bag) - belt : 0;
  const mass = bodyMass + belt + pack;
  const back = add(lerp(hip, neck, .6), { x: 0, y: -.19, z: 0 });
  const centre = add(add(add(zero(), sum, bodyMass / mass), hip, belt / mass), back, pack / mass);
  return { centre, weight: mass * g };
}

// Coulomb cone about the effective contact surface. A shoe pushes on the
// outer shelf. Fingers wrap behind the lip and can pull into the wall.
// Coefficients and strength limits are game parameters, not LiDAR readings.
function support(s, key, surface, point, gear, incline, weight) {
  const hand = key[1] === "h", hold = s.contacts[key];
  const { normal, ledge, roughness } = surface;
  const wet = gripLoss(s.surface, hold);
  const suited = gear.shoes === "comfort" ? hold.kind === "bac" : ["pince", "reglette"].includes(hold.kind);
  const μ = (hand ? .77 : suited ? .96 : .83) * (1 - wet) * (.93 + .14 * roughness);
  const edge = clamp(.58 * ledge + .42 * normal.z, 0, 1);
  const tilt = Math.atan(incline);
  const angle = hand ? -.34 - .32 * edge - .36 * tilt : .82 - .29 * edge - .22 * tilt;
  const side = normal.x * (hand ? .29 : .34);
  const scale = Math.sqrt(1 - side * side);
  const n = { x: side, y: -Math.sin(angle) * scale, z: Math.cos(angle) * scale };
  const bend = clamp(1.2 - (point.z - s.hip.z), 0, 1);
  const fatigue = hand ? s.fatigue[key] : 0;
  const strength = hand ? (460 + 170 * edge) * (1 - .42 * fatigue) * (1 - .12 * bend)
    : (760 + 240 * edge) * (suited ? 1 : .93);
  // Lower cost on straight legs and larger ledges. On overhangs loaded
  // shoes lose leverage, making a hanging posture less expensive.
  const cost = hand ? (1.26 + .48 * bend + fatigue) * (1.2 - .35 * edge)
    : (suited ? .94 : 1.08) * (1.13 - .25 * edge) * Math.exp(3.7 * tilt);
  const limit = strength * (1 - wet * .5) / weight;
  const w = 1 / (1 + cost * .25);
  return { key, point, n, μ, limit, bound: limit, w, baseWeight: w };
}

// Orthogonal projection onto a unilateral friction cone capped by the
// maximum resultant force. The tip is the only admissible tensile contact.
export function constrain(v, c) {
  const n = c.n, axial = dot(v, n);
  const tangent = Math.sqrt(Math.max(0, dot(v, v) - axial * axial));
  if (axial + c.μ * tangent <= 0) return zero();
  if (tangent > c.μ * axial) {
    const along = (axial + c.μ * tangent) / (1 + c.μ ** 2);
    const t = along * c.μ / tangent;
    v = add(add(zero(), v, t), n, along - t * axial);
  }
  const load = length(v);
  return load > c.bound ? add(zero(), v, c.bound / load) : v;
}

// Minimum-effort equilibrium via alternating direction multipliers.
// First project onto the six Newton-Euler equalities, then onto each
// friction cone. Normalise force by body + kit weight, distance in metres.
// Recentering on the weighted contact centroid reduces the angular solve
// to a symmetric 3x3 matrix J = Σ w (|r|² I - r rᵀ).
function solve(contacts, centre) {
  let total = 0, pivot = zero();
  for (const c of contacts) {
    total += c.w;
    pivot = add(pivot, c.point, c.w);
  }
  pivot = add(zero(), pivot, 1 / total);
  let a = 1e-9, b = 0, d = 0, e = 1e-9, f = 0, h = 1e-9;
  for (const c of contacts) {
    const { x, y, z } = c.r = diff(c.point, pivot);
    const w = c.w;
    a += w * (y*y + z*z);
    b -= w * x*y;
    d -= w * x*z;
    e += w * (x*x + z*z);
    f -= w * y*z;
    h += w * (x*x + y*y);
    c.force = zero();
    c.dual = zero();
  }
  const A = e*h - f*f, B = d*f - b*h, D = b*f - d*e;
  const E = a*h - d*d, F = b*d - a*f, H = a*e - b*b;
  const det = Math.max(1e-20, a*A + b*B + d*D);
  const gravity = diff(centre, pivot);
  let last = Infinity;
  for (let iteration = 0; iteration < 960; iteration++) {
    let fx = 0, fy = 0, fz = 1, mx = gravity.y, my = -gravity.x, mz = 0;
    for (const c of contacts) {
      const r = c.r;
      const v = c.base = add(zero(), diff(c.force, c.dual), c.baseWeight);
      fx -= v.x;
      fy -= v.y;
      fz -= v.z;
      mx -= r.y * v.z - r.z * v.y;
      my -= r.z * v.x - r.x * v.z;
      mz -= r.x * v.y - r.y * v.x;
    }
    const u = (A*mx + B*my + D*mz) / det;
    const v = (B*mx + E*my + F*mz) / det;
    const t = (D*mx + F*my + H*mz) / det;
    let delta = 0;
    for (const c of contacts) {
      const r = c.r;
      const projected = add(c.base, {
        x: fx / total + v*r.z - t*r.y,
        y: fy / total + t*r.x - u*r.z,
        z: fz / total + u*r.y - v*r.x,
      }, c.w);
      const trial = add(projected, c.dual);
      const force = constrain(trial, c);
      const error = diff(force, projected), change = diff(force, c.force);
      delta += dot(error, error) + dot(change, change);
      c.force = force;
      c.dual = diff(trial, force);
    }
    if (delta < 1e-9) break;
    // Grazing contacts converge slowly. Give them more iterations, but
    // stop once the cone and force projections stay a fixed distance apart.
    if (iteration % 32 === 31) {
      if (Math.abs(delta - last) < 1e-4 * delta) break;
      last = delta;
    }
  }
}

// Return SI forces plus the actual unresolved wrench. A negative margin
// means no static hold was found within the game's force/moment tolerance.
export function equilibrium(s, free = null, endpoint = null, cap = null) {
  const gear = s.gear ?? defaultGear;
  const incline = clamp(overhang(s.route, s.hip.z), -.65, .65);
  const surfaces = {}, points = {};
  for (const key of keys) {
    const p = key === free && endpoint ? endpoint : s.contacts[key];
    const sample = surfaces[key] = surfaceAt(s.route, s.contacts[key]);
    const depth = key === free && endpoint ? p.y : sample.localDepth;
    points[key] = { x: p.x, y: clamp(depth, -.14, .14) - incline * (p.z - s.hip.z), z: p.z };
  }
  const { centre, weight } = massCentre(s, points, gear, incline);
  const supports = keys.filter(k => k !== free).map(k => support(s, k, surfaces[k], points[k], gear, incline, weight));
  // Voluntary unloading constrains the contact reaction inside the solve.
  // Its physiological capacity stays unchanged for peak effort and fatigue.
  if (cap) {
    const c = supports.find(c => c.key === cap.key);
    c.bound = clamp(cap.load / weight, 0, c.limit);
    // Scale this block's ADMM penalty by 1/grip. The equality projection
    // must lose leverage on a vanishing contact, even in an infeasible pose.
    // For cost k = 1/w - 1 and penalty p, the inverse Hessian is 1/(p+k)
    // and the coefficient on the previous iterate is p/(p+k).
    c.baseWeight = c.w / (c.w + (1 - c.w) * cap.grip);
    c.w = cap.grip * c.baseWeight;
  }
  solve(supports, centre);
  const forces = {};
  let resultant = { x: 0, y: 0, z: -weight }, moment = zero(), peak = 0;
  for (const c of supports) {
    const force = add(zero(), c.force, weight);
    const r = diff(c.point, centre);
    resultant = add(resultant, force);
    moment.x += r.y*force.z - r.z*force.y;
    moment.y += r.z*force.x - r.x*force.z;
    moment.z += r.x*force.y - r.y*force.x;
    const load = length(force), limit = c.limit * weight;
    peak = Math.max(peak, load / limit);
    forces[c.key] = { ...force, load, limit, bound: c.bound * weight, point: c.point, normal: c.n, friction: c.μ };
  }
  if (free) forces[free] = { ...zero(), load: 0 };
  const forceError = length(resultant), torqueError = length(moment);
  const error = Math.hypot(forceError, torqueError / .65) / weight;
  const margin = clamp(Math.min(1 - .9 * peak, 1 - error / .026), -1, 1);
  const feet = clamp((forces.lf.z + forces.rf.z) / weight, 0, 1);
  return { centre, weight, forces, feet, margin, resultant, moment, forceError, torqueError, error, free };
}

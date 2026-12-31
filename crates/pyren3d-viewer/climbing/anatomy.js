import { Euler, Vector3 } from "./three.js";
import { equilibrium } from "./balance.js";
import { shift } from "./engine.js";
import { dampedChannels, suspension, swingFrame } from "./motion.js";
import { depthAt } from "./wall-mesh.js";

const v = (x, y, z) => new Vector3(x, y, z);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const add = (a, b, t = 1) => a.clone().addScaledVector(b, t);
const sub = (a, b) => a.clone().sub(b);
const unit = x => Math.max(0, Math.min(1, x));
const sides = [["l", -1], ["r", 1]];

// Joint centres of the adult Blender rig in metres, independent of the
// apparent length on screen. The same segments are used for both sides.
export const lengths = { spine: .54, arm: .32, forearm: .27, palm: .09, thigh: .44, shin: .43 };
const legReach = lengths.thigh + lengths.shin - .004;

export function spatialGoals(goals, loose, reach, rope) {
  const result = { hip: goals.hip };
  for (const key of ["lh", "rh", "lf", "rf"]) {
    const p = goals[key];
    if (rope) {
      // Rope targets are measured from the surface at each endpoint.
      result[key] = { ...p, y: depthAt(p.x, p.z) + (p.id == null ? p.y : 0) };
      continue;
    }
    // A hanging endpoint is measured from the belt's wall datum. On an
    // overhang, draping it over the rock below would stretch the limb.
    if (key !== loose) {
      result[key] = { ...p, y: depthAt(p.x, p.z) };
      continue;
    }
    const datum = depthAt(goals.hip.x, goals.hip.z);
    const target = { ...p, y: datum + (p.y ?? goals.hip.y - .1) };
    result[key] = target;
    if (reach) {
      const t = unit(reach.time / reach.duration), u = t*t*(3 - 2*t);
      const old = reach.target;
      target.y += u * (depthAt(old.x, old.z) - datum - old.y);
      // A straight return path would pass through the shoulder. Guide
      // the hand around the outside before bringing it to the hold.
      if (key[1] === "h") {
        const arc = Math.sin(Math.PI * u);
        target.x += (key[0] === "l" ? -.27 : .27) * arc;
        target.y -= .083 * arc;
      }
    }
  }
  return result;
}

function planted(rig, free = () => false, tolerance = .001) {
  const clear = (p, radius) => p.y + radius < depthAt(p.x, p.z);
  if (!clear(rig.head, .14) || !clear(rig.pose.hip, .14)) return false;
  for (const l of rig.limbs) {
    const hand = l.prefix + "h", foot = l.prefix + "f";
    const toe = v(0, .134, -.017).applyEuler(new Euler(l.shoePitch, l.roll, l.shoeYaw, "ZYX")).add(l.toe);
    const tip = add(l.grip, sub(l.grip, l.wrist), .051 / lengths.palm);
    tip.y += .012;
    if (!free(hand) && (!clear(l.elbow, .048) || !clear(l.shoulder, .067) ||
        tip.distanceTo(l.hand) > tolerance)) return false;
    if (!free(foot) && (!clear(l.knee, .06) || !clear(l.ankle, .042) ||
        toe.distanceTo(rig.pose[foot]) > tolerance)) return false;
  }
  return true;
}

// The planar reach interval can still be too generous on an overhang.
// Back off along the user's requested motion, never along the direction
// of best balance. A reachable stance can still result in a fall.
export function moveBelt(state, x, z, loose) {
  const sample = createAnatomy();
  const candidate = { ...state };
  const dx = clamp(x, -1, 1) - state.shift, dz = clamp(z, -1, 1) - state.extension;
  const contacts = spatialGoals(state.contacts);
  function reachable(t) {
    shift(candidate, state.shift + t * dx, state.extension + t * dz);
    contacts.hip = candidate.hip;
    const balance = equilibrium(candidate, loose);
    return planted(sample(contacts, candidate, { balance, loose }, 0, 0), key => key === loose);
  }
  if (reachable(1)) return shift(state, x, z);
  let low = 0, high = 1;
  for (let i = 0; i < 8; i++) {
    const t = (low + high) / 2;
    if (reachable(t)) low = t;
    else high = t;
  }
  shift(state, state.shift + low * dx, state.extension + low * dz);
}

// Intersection of two spheres. The pole chooses a point on the resulting
// circle. Reject extension outside the anatomical envelope instead of
// scaling the bones. Fold limits keep hands out of shoulders and calves
// out of thighs. The endpoint remains exact for reachable poses.
function hinge(start, end, a, b, pole, min, s, clearance, previous, dt) {
  const axis = sub(end, start);
  const span = clamp(axis.length(), min, a + b - .001);
  if (axis.lengthSq() < 1e-10) axis.set(0, 0, 1);
  axis.normalize();
  end.copy(start).addScaledVector(axis, span);
  const along = (span * span + a * a - b * b) / (2 * span);
  const radius = Math.sqrt(Math.max(0, a * a - along * along));
  pole.addScaledVector(axis, -pole.dot(axis));
  if (pole.lengthSq() < .0001) {
    pole.set(s, 0, 0);
    if (Math.abs(axis.x) > .95) pole.set(0, -1, 0);
    pole.addScaledVector(axis, -pole.dot(axis));
  }
  const mid = add(start, axis, along);
  pole.normalize();
  if (previous && radius > .035) {
    // At a low wrist the bend pole can cross the reach axis in one
    // frame. Carry the last bend onto the new circle before steering
    // towards the new pole. This preserves both segment lengths.
    const last = sub(previous, mid);
    last.addScaledVector(axis, -last.dot(axis));
    if (last.lengthSq() > .0001) {
      last.normalize();
      const turn = Math.atan2(axis.dot(last.clone().cross(pole)), last.dot(pole));
      pole.copy(last.applyAxisAngle(axis, clamp(turn, -10 * dt, 10 * dt)));
    }
  }
  const joint = add(mid, pole, radius);
  // The elbow / knee has one rotational degree of freedom left. Stay
  // on its circle even when a bulge in the scan obstructs the usual bend.
  const gap = p => depthAt(p.x, p.z) - p.y - clearance;
  const free = gap(joint);
  if (free >= 0) return joint;
  const tangent = axis.clone().cross(pole);
  const test = v();
  let score = -free * 9;
  const samples = previous ? clamp(Math.round(dt * 14 / .075), 2, 30) : 30;
  for (let i = 1; i <= samples; i++) {
    const angle = i * .075;
    for (const sign of [-1, 1]) {
      test.copy(mid).addScaledVector(pole, radius * Math.cos(angle))
        .addScaledVector(tangent, radius * sign * Math.sin(angle));
      const penalty = angle * .045 + Math.max(0, -gap(test)) * 9 + Math.max(0, s * (mid.x - test.x));
      if (penalty < score) { score = penalty; joint.copy(test); }
    }
    if (angle * .045 > score) break;
  }
  return joint;
}

function foot(plant, step, s, lift, dangling, lowering) {
  const roll = (1 - dangling) * (clamp(-Math.atan(step.slope), -.32, .32) + s * .18 * lift) + dangling * s * .13;
  const toe = v(), ankle = v();
  let shoePitch = (1 - dangling) * (-.26 + lift * (.24 - .54 * lowering)) - dangling * .78;
  let shoeYaw = s * ((1 - dangling) * (.18 - .14 * lift) - dangling * .28);
  for (let i = 0; i < 6; i++) {
    const orientation = new Euler(shoePitch, roll, shoeYaw, "ZYX");
    toe.set(0, -.134, .017).applyEuler(orientation).add(plant);
    ankle.set(-s * .068, -.025, .098).applyEuler(orientation).add(toe);
    const obstruction = ankle.y + .058 - depthAt(ankle.x, ankle.z);
    if (i === 5 || obstruction <= 0) break;
    shoePitch += Math.min(.09, obstruction * 5);
    shoeYaw += s * Math.min(.04, obstruction * 2);
  }
  return { toe, ankle, roll, shoePitch, shoeYaw };
}

function fingers(p, shoulder, s, lift, hanging) {
  // The heel of the palm can turn towards a diagonal reach. Avoid an
  // inverted wrist when a grip is below the shoulder.
  const direction = sub(p, shoulder);
  const high = unit((direction.z - .23) / .42);
  const x = clamp(direction.x * 2 - s * .13, -.83, .83);
  const y = .18 + .17 * high + .23 * lift;
  if (hanging) {
    // The wrist turns outwards on a continuous arc as the hand descends.
    // Interpolating two opposite vectors would flip it at shoulder height.
    const down = unit((.16 - direction.z) / .56) * hanging;
    const angle = (1 - down) * Math.atan2(x, .95) + down * s * (Math.PI - .17);
    direction.set(Math.sin(angle), y * (1 - down), Math.cos(angle));
  } else direction.set(x, y, .95);
  direction.normalize();
  const grip = add(p, direction, -.051);
  grip.y -= .012;
  const wrist = add(grip, direction, -lengths.palm);
  return { wrist, grip };
}

// Guide a returning wrist around the outside of its shoulder. Near the
// shoulder even a short cursor movement can invert the reach axis. Bound
// angular and radial speed there, moving grip and wrist as one rigid palm.
function guideWrist(wrist, grip, draw, release, s, last, dt) {
  const close = unit((.36 - draw.length()) / .25);
  const target = add(draw, v(s * .21, .041, 0), close * close * unit(4 * release));
  if (last) {
    const from = sub(last.wrist, last.shoulder);
    const radius = clamp(target.length(), from.length() - 3.8 * dt, from.length() + 3.8 * dt);
    if (from.angleTo(target) > dt * 13) {
      const axis = from.clone().cross(target);
      if (axis.lengthSq() < 1e-10) axis.set(0, s, 0);
      target.copy(from.applyAxisAngle(axis.normalize(), dt * 13));
    }
    target.setLength(radius);
  }
  const delta = sub(target, draw);
  wrist.add(delta);
  grip.add(delta);
  draw.copy(target);
}

function roots(hip, spine, side, hipLine, s, hand, suspended = false) {
  const root = add(hip, hipLine, s);
  root.z -= .011;
  const shoulder = add(add(hip, spine, .47), side, s * .18);
  // A high arm pulling the suspended body recruits the clavicle a
  // little further than an ordinary overhead reach.
  if (hand) shoulder.z += (suspended ? .072 : .049) * unit((hand.z - shoulder.z - .39) / .31);
  return { root, shoulder };
}

// Bring the hips into the intersection of leg and arm reach before
// bending any joint. On the overhang the pelvis can be appreciably
// closer to the rock than the shoulders. Do not propel the whole body
// after the free hand when a pointer goes past its maximum reach.
function fit(hip, spine, side, hipLine, limbs, free, suspended = false) {
  for (let pass = 0; pass < (suspended ? 32 : 14); pass++) {
    const { x, y, z } = hip, incline = spine.y;
    for (const limb of limbs) {
      const { s, prefix, ankle, hand, handLift } = limb;
      const { root, shoulder } = roots(hip, spine, side, hipLine, s, hand, suspended);
      if (!free(prefix + "f")) {
        const leg = sub(ankle, root);
        const d = leg.length();
        // Let the shoe approach its hold before the new reach constrains the hips.
        const reach = legReach + limb.slack;
        if (d > reach || d < .31) hip.addScaledVector(leg, (d - clamp(d, .31, reach)) / Math.max(d, .001));
      }
      if (!free(prefix + "h")) {
        const { wrist } = fingers(hand, shoulder, s, handLift);
        const arm = sub(wrist, shoulder);
        const d = arm.length();
        const min = .24 * (1 - unit(handLift * 3));
        if (d > .642 || d < min) hip.addScaledVector(arm, (d - clamp(d, min, .642)) / Math.max(d, .001));
      }
    }
    hip.y = Math.min(hip.y, depthAt(hip.x, hip.z) - .172);
    // Hold the ribcage off the rock while retaining a fixed spine length.
    const upper = Math.min(depthAt(hip.x + .46 * spine.x, hip.z + .45) - .19,
      depthAt(hip.x + .54 * spine.x, hip.z + .70) - .215);
    spine.y = clamp(Math.min(spine.y, (upper - hip.y) / .54), -.58, .34);
    spine.z = Math.sqrt(Math.max(0, 1 - spine.x ** 2 - spine.y ** 2));
    if (hip.x === x && hip.y === y && hip.z === z && spine.y === incline) break;
  }
}

export function createAnatomy() {
  const step = dampedChannels();
  let previous;
  return function sample(goals, state, input, dt, time) {
    const follow = step(input.reducedMotion ? 0 : dt);
    const rope = input.rope ?? state.rope;
    const seat = suspension(goals, rope, follow, input);
    const load = seat ? null : input.balance;
    const { limb: selected, loose } = input;
    const dynamics = seat ?? input.dynamics;
    const unsupported = seat?.free ?? (key => key === loose);
    const tracing = input.dragging && !input.contact && input.pointer;
    const released = {};
    const free = seat?.free ?? (key => key === loose || (tracing && key === selected));
    const history = dynamics && dt > 0 && dt <= .3 && !input.reducedMotion && previous;
    if (input.reducedMotion) time = 0;
    const pose = {}, lifts = {}, stress = {};
    for (const key of ["lh", "rh", "lf", "rf"]) {
      const goal = goals[key], dragging = key === selected && input.dragging;
      released[key] = follow(key + "released", unsupported(key) ? 1 : 0, 19, seat);
      const pin = seat?.pin(key);
      const speed = seat ? (seat.reaching(key) ? 61 : 35) : dragging ? 34 : 18;
      const depth = goal.y ?? depthAt(goals.hip.x, goals.hip.z) + goals.hip.y - .1;
      const p = pose[key] = v(follow(key + "x", goal.x, speed, pin), follow(key + "y", depth, speed, pin),
        follow(key + "z", goal.z, speed, pin));
      const gap = Math.hypot(p.x - goal.x, p.z - goal.z);
      const lift = lifts[key] = follow(key + "lift", !goal.id ? 1 : unit(gap * 6), 29, seat);
      const force = load?.forces?.[key];
      stress[key] = follow(key + "stress", force?.limit ? unit(force.load / force.limit) : 0, 18, seat);
      if (unsupported(key)) {
        seat?.move(key, p, depthAt);
        p.y = Math.min(p.y, depthAt(p.x, p.z) - .042);
      } else {
        if (key[1] === "f") p.x += (key[0] === "l" ? -.043 : .043) * lift;
        p.y = Math.min(p.y, depthAt(p.x, p.z)) - lift * (key[1] === "h" ? .089 : .135);
      }
    }
    // The dynamic solver already includes the transfer of weight. Applying
    // it again here would double the shift and delay the body's response.
    const h = goals.hip, shift = dynamics ? null : load?.shift3D;
    const tilt = dynamics ? 0 : follow("fall", load?.tilt ?? 0, 16);
    const action = selected === "hip" ? 33 : 15;
    const hip = pose.hip = v(follow("x", h.x + (shift?.x ?? 0), action, seat),
      follow("y", depthAt(h.x, h.z) + h.y - (seat ? 0 : .044) + (shift?.y ?? 0), action, seat),
      follow("z", h.z + (shift?.z ?? 0) - Math.abs(tilt) * .17, action, seat));
    const brace = stress.rf - stress.lf, tension = stress.rh - stress.lh;
    const slide = follow("slide", seat ? 0 : state.shift, 18);
    const feet = unsupported("lf") || unsupported("rf") ? 0 : pose.rf.z - pose.lf.z;
    const pelvis = clamp(-.105 * slide + .115 * brace + .093 * (lifts.rf - lifts.lf)
      + feet * .25, -.25, .25);
    const hipLine = v(.091, -.02 * pelvis, .09 * pelvis);
    const neutral = unsupported("rh") ? { y: hip.y, z: hip.z + .49 } : pose.rh;
    const lh = unsupported("lh") ? v(hip.x - .18, neutral.y, Math.min(hip.z + .49, neutral.z)) : pose.lh;
    const rh = unsupported("rh") ? v(hip.x + .18, lh.y, Math.min(hip.z + .49, lh.z)) : pose.rh;
    function posture(key, value) {
      const eased = follow(key, value, 27);
      return dynamics ? eased : value;
    }
    const lean = posture("lean", clamp(((lh.x + rh.x) / 2 - hip.x) * .6 + .081 * tension
      - .09 * slide + tilt, -.31, .31));
    const neckY = Math.min(hip.y + .115, depthAt(hip.x + lean * .5, hip.z + .68) - .238);
    const incline = follow("spine", clamp((neckY - hip.y) / .54, -.58, .31), 19);
    const spine = v(lean, incline, Math.sqrt(1 - incline ** 2 - lean ** 2));
    const roll = posture("roll", clamp((rh.z - lh.z) * .36 + .096 * slide - tilt + .07 * tension, -.32, .32));
    const twist = posture("twist", clamp((rh.y - lh.y) * .87 + slide * .24 + (lifts.rh - lifts.lh) * .23, -.42, .42));
    const side = v(1, twist, roll).normalize();
    const contact = key => seat ? unsupported(key) ? { kind: "plat", slope: 0 } : goals[key] : state.contacts[key];
    const stepping = !seat && !loose && !input.reducedMotion && state.status === "playing" && !state.hanging;
    const limbs = sides.map(([prefix, s]) => {
      const key = prefix + "f", plant = pose[key], footLift = lifts[key];
      // Point the toe down in a descending reach. The lag in metres
      // rejects pointer jitter and returns to zero on a stationary hold.
      const height = follow(key + "height", plant.z, 13, !stepping);
      const lowering = unit((height - plant.z) / .16);
      return {
        s, prefix, hand: pose[prefix + "h"], hold: contact(prefix + "h"),
        handLift: lifts[prefix + "h"], footLift,
        slack: stepping && footLift > .001 ? .10 * footLift : 0,
        ...foot(plant, contact(key), s, footLift, released[key] * (1 - .85 * (seat?.brace ?? 0)), lowering),
      };
    });
    if (!seat) fit(hip, spine, side, hipLine, limbs, free);
    // Let the pelvis leave a reach limit progressively when lifting the
    // constraining foot. Then enforce the remaining contacts once more.
    hip.set(follow("fitX", hip.x, 23, seat), follow("fitY", hip.y, 23, seat), follow("fitZ", hip.z, 23, seat));
    spine.y = follow("fitIncline", spine.y, 23);
    spine.z = Math.sqrt(Math.max(0, 1 - spine.x ** 2 - spine.y ** 2));
    if (!seat && dt && !input.reducedMotion) fit(hip, spine, side, hipLine, limbs, free);
    const neck = add(hip, spine, lengths.spine);
    const upperHand = seat && unsupported("lh") && unsupported("rh") ? rope.anchor :
      unsupported("rh") || (!unsupported("lh") && lh.z > rh.z) ? lh : rh;
    const gaze = pose[selected] && selected !== "hip" && selected !== loose ? pose[selected] : upperHand;
    const look = follow("look", clamp((gaze.x - neck.x) * 2, -1, 1), 18);
    const pitch = follow("pitch", clamp(.24 + (gaze.z - neck.z) * 1.77, -1, 1), 16);
    const shake = follow("shake", load?.tremor ?? 0, 18);
    const headOffset = v(look * .036, .015 - pitch * .035, .17 + .004 * Math.sin(time * 2.45)).setLength(.175);

    // Impose the integrated motion after easing the voluntary movement.
    // Re-solve the planted limbs on that frame. At a reach limit reduce
    // only the excursion, never the length of a limb or its point of contact.
    function solve(amount) {
      const centre = hip.clone(), back = spine.clone(), lateral = side.clone(), belt = hipLine.clone();
      const frame = amount && swingFrame(dynamics, amount);
      if (frame) {
        if (!seat) frame.move(centre);
        frame.turn(back);
        frame.turn(lateral);
        frame.turn(belt);
      }
      if (frame || seat) fit(centre, back, lateral, belt, limbs, free, seat);
      const collar = add(centre, back, lengths.spine);
      const result = {
        pose: { ...pose, hip: centre }, neck: collar, head: add(collar, headOffset),
        tilt: roll - (frame?.y ?? 0), pelvis: pelvis - (frame?.y ?? 0),
        pitch, look, limbs: [],
      };
      if (frame) result.swing = { x: seat ? frame.x * .55 : frame.x, z: frame.z };
      if (seat) {
        // Match the metal loop on the Blender harness, including its
        // pelvic tilt and the rotation of the belt during the catch.
        const yaw = -.18 * state.shift + (result.swing?.z ?? 0);
        result.tieIn = v(0, .138, .071).applyEuler(new Euler(result.swing?.x ?? 0, -result.pelvis, yaw, "ZYX")).add(centre);
      }
      for (const target of limbs) {
        const limb = { ...target, ankle: target.ankle.clone(), toe: target.toe.clone() };
        const { s, prefix, hand, ankle, toe, handLift, footLift } = limb;
        const last = history && history[s < 0 ? 0 : 1];
        const release = released[prefix + "h"];
        const hanging = unsupported(prefix + "h") || release > .01;
        const { root, shoulder } = roots(centre, back, lateral, belt, s, hanging ? null : hand, seat);
        const { wrist, grip } = fingers(hand, shoulder, s, handLift, hanging && release);
        const draw = sub(wrist, shoulder);
        if (hanging) guideWrist(wrist, grip, draw, release, s, last, dt);
        shoulder.addScaledVector(draw.clone().normalize(), clamp(draw.length() - .56, -.038, .064));
        const palm = sub(grip, wrist);
        const fatigue = state.fatigue[prefix + "h"];
        const tremor = input.reducedMotion ? 0 : (shake * .19 + Math.max(0, fatigue - .65)) * Math.sin(time * 32 + s);
        const down = hanging ? unit((shoulder.z - wrist.z + .16) / .48) : 0;
        const bendArm = () => hinge(shoulder, wrist, lengths.arm, lengths.forearm,
          v(s * (1.39 + .27 * handLift) + tremor, -1.16 - .31 * down, -1.71 + 1.53 * down + .39 * stress[prefix + "h"]),
          .196, s, .056, last?.elbow, dt);
        let elbow = bendArm();
        // Avoid a hard wrist crease on low side pulls. Rotate the palm
        // about the fingertip and let the elbow follow the new wrist.
        const forearm = sub(wrist, elbow);
        const turn = clamp((palm.angleTo(forearm) - .6) * .44, 0, .45) * (1 - unit(14 * release));
        if (turn > 0) {
          const direction = palm.clone().normalize().lerp(forearm.normalize(), turn).normalize();
          const joint = add(hand, direction, -.051 - lengths.palm);
          joint.y -= .012;
          if (joint.distanceTo(shoulder) < .589 && joint.distanceTo(shoulder) > .196) {
            wrist.copy(joint);
            palm.copy(direction).multiplyScalar(lengths.palm);
            elbow = bendArm();
          }
        }
        grip.copy(wrist).add(palm);
        const shoe = sub(toe, ankle);
        const tuck = unsupported(prefix + "f") && seat ? seat.brace : 0;
        // At full extension a millimetre of ankle travel can snap the
        // knee sideways. Ease into that limit only while the foot is up.
        const { slack } = limb;
        if (slack > 0) {
          const leg = sub(ankle, root), span = leg.length();
          const excess = span - legReach + slack;
          if (excess > 0) ankle.copy(root).addScaledVector(leg, (legReach - slack * Math.exp(-excess / slack)) / span);
        }
        const knee = hinge(root, ankle, lengths.thigh, lengths.shin,
          v(s * (1.14 + .26 * footLift - .86 * tuck) + tremor * .45, .14 + 1.12 * tuck, .24 + .22 * footLift + .37 * tuck),
          .305, s, .078, last?.knee, dt);
        toe.copy(ankle).add(shoe);
        Object.assign(limb, { shoulder, elbow, wrist, grip, root, knee });
        if (hanging) {
          limb.hand = add(grip, palm, .051 / lengths.palm);
          limb.hand.y += .012;
          result.pose[prefix + "h"] = limb.hand;
        }
        if (unsupported(prefix + "f") || slack > 0) {
          result.pose[prefix + "f"] = v(0, .134, -.017)
            .applyEuler(new Euler(limb.shoePitch, limb.roll, limb.shoeYaw, "ZYX")).add(toe);
        }
        result.limbs.push(limb);
      }
      return result;
    }

    function finish(result) {
      previous = result.limbs;
      return result;
    }
    if (!dynamics) return finish(solve(0));
    const swung = solve(1);
    if (planted(swung, free, 1e-6)) return finish(swung);
    let low = 0, high = 1, safe = solve(0);
    for (let i = 0; i < 7; i++) {
      const mid = (low + high) / 2, sample = solve(mid);
      if (planted(sample, free, 1e-6)) { low = mid; safe = sample; }
      else high = mid;
    }
    return finish(safe);
  };
}

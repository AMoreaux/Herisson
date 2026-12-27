import { profiles } from "./rock.js";

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const offset = (p, x, y, z) => ({ x: p.x + x, y: p.y + y, z: p.z + z });
const keys = ["lh", "rh", "lf", "rf"];
const dot = (a, b) => a.x*b.x + a.y*b.y + a.z*b.z;
const along = (a, v, t) => offset(a, v.x*t, v.y*t, v.z*t);

// The integrator moves the centre of mass, about 21 cm above the belt.
// Apply its world-space ZYX rotation to the body only. Holds and loose
// targets already have world coordinates. Canvas and WebGL use the same axes.
export function swingFrame({ angle = {}, offset = {} }, amount = 1) {
  const x = (angle.x ?? 0) * amount, y = (angle.y ?? 0) * amount, z = (angle.z ?? 0) * amount;
  const cx = Math.cos(x), cy = Math.cos(y), cz = Math.cos(z);
  const sx = Math.sin(x), sy = Math.sin(y), sz = Math.sin(z);
  function turn(p) {
    const b = cx * p.y - sx * p.z, c = sx * p.y + cx * p.z;
    const a = cy * p.x + sy * c;
    p.z = cy * c - sy * p.x;
    p.x = cz * a - sz * b;
    p.y = sz * a + cz * b;
    return p;
  }
  function move(hip) {
    const axis = turn({ x: 0, y: 0, z: 1 });
    hip.x += (offset.x ?? 0) * amount - .21 * axis.x;
    hip.y += (offset.y ?? 0) * amount - .21 * axis.y;
    hip.z += (offset.z ?? 0) * amount + .21 * (1 - axis.z);
  }
  return { turn, move, x, y, z };
}

// Two equal-length segments. Keep the elbow/knee on the viewer's side
// of the surface as the wrist/ankle moves past the body's centreline.
function joint(a, b, length, pole) {
  const d = offset(b, -a.x, -a.y, -a.z);
  const mid = along(a, d, .5);
  const reach2 = dot(d, d);
  // Soften the two singularities: when the wrist comes very close to the
  // shoulder the bend plane is undefined, and at full extension the exact
  // radius has infinite slope. The extremities stay fixed in both cases.
  const bend = along(pole, d, -dot(pole, d) / (reach2 + .009));
  const slack = length*length - reach2/4;
  const radius = Math.sqrt((slack + Math.hypot(slack, .006)) * .5);
  const result = along(mid, bend, radius / Math.sqrt(dot(bend, bend) + .0001));
  if (result.y <= -.035) return result;
  // Rotate around the limb axis, keeping the lengths and the bend side.
  const span = Math.hypot(d.x, d.z);
  if (span < .001) return result;
  const dy = -.035 - mid.y;
  const t = -dy * d.y / (span*span);
  const side = Math.sign(d.z*bend.x - d.x*bend.z);
  const u = side * Math.sqrt(Math.max(0, radius*radius - dy*dy - t*t*span*span)) / span;
  return offset(mid, t*d.x + u*d.z, dy, t*d.z - u*d.x);
}

// A critically damped response integrated exactly for a constant goal.
// A change of grip redirects the current velocity instead of restarting
// a tween. All history belongs to this view, never to the saved ascent.
export function dampedChannels() {
  const channels = new Map();
  let elapsed;
  function follow(key, target, frequency, pinned = false) {
    const channel = channels.get(key);
    if (pinned || !channel || elapsed === 0) {
      channels.set(key, { value: target, velocity: 0 });
      return target;
    }
    const error = channel.value - target;
    const k = channel.velocity + frequency * error;
    const decay = Math.exp(-frequency * elapsed);
    channel.velocity = (channel.velocity - frequency * k * elapsed) * decay;
    channel.value = target + (error + k * elapsed) * decay;
    return channel.value;
  }

  return dt => {
    elapsed = dt > .3 ? 0 : dt;
    return follow;
  };
}

// The rope integrator supplies the moving belt, including lateral drift
// of the free extremities. The trunk rotates about the belt itself. The
// legs tuck into a sitting position and the torso trails the swing.
export function suspension(goals, rope, follow, input) {
  if (!rope) return;
  const { velocity, anchor, hip, tension, recovery } = rope;
  const free = key => goals[key].id == null;
  const load = tension / (9.81 * (rope.mass ?? 76));
  const brace = follow("seatLoad", clamp(load, 0, 1), 22);
  const catchLoad = follow("catch", clamp((load - 1) / 3, 0, 1), 32);
  const horizontal = follow("swing", Math.tanh(velocity.x / 1.8), 18);
  const vertical = follow("drop", Math.tanh(velocity.z / 3), 24);
  const normal = follow("normal", Math.tanh(velocity.y / 1.6), 18);
  const dx = anchor.x - hip.x;
  const strand = dx / Math.max(.4, Math.hypot(dx, anchor.z - hip.z));
  const hands = Number(free("lh")) + Number(free("rh"));
  const feet = Number(free("lf")) + Number(free("rf"));
  const freedom = follow("seat", .33 * hands + .17 * feet, 23);
  const angle = {
    x: (.16 + .42 * brace + .17 * catchLoad + .12 * normal) * freedom,
    y: (-.19 * strand * brace - .17 * horizontal) * freedom,
    z: (.20 * strand * brace - .19 * horizontal) * freedom,
  };

  function move(key, p, surface) {
    if (key === input.limb && input.dragging) return;
    const foot = key[1] === "f";
    p.y += (foot ? .075 * brace : -.04 * catchLoad) - .07 * normal;
    p.z += (foot ? .115 * brace + .12 * catchLoad : -.085 * catchLoad) - .09 * vertical;
    // The next chosen support approaches the rock over the transfer
    // interval. As soon as contact is made the exact hold takes over.
    if (!recovery) return;
    const start = .16 * (recovery.order.indexOf(key) - 1);
    const t = clamp((recovery.time - start) / .16, 0, 1);
    const amount = t * t * (3 - 2 * t);
    const hold = recovery.stance.contacts[key];
    p.x += (hold.x - p.x) * amount;
    p.y += (surface(hold.x, hold.z) - p.y) * amount - Math.sin(Math.PI * amount) * .075;
    p.z += (hold.z - p.z) * amount;
  }
  // Ease loose limbs away from the previous stance. A single tap may
  // choose a hold without a preceding drag. Finish that reach within
  // 80 ms, then keep the recovered contact immobile.
  const reaching = key => key === recovery?.key && recovery.time < .08;
  const pin = key => !reaching(key) && (key === "hip" || !free(key) || !!recovery || (key === input.limb && input.dragging));
  return { angle, brace, free, move, pin, reaching };
}

export function createMotion() {
  const step = dampedChannels();
  return function sample(goals, state, input, dt, time) {
    const follow = step(input.reducedMotion ? 0 : dt);
    const { limb: selected, loose } = input;
    const seat = suspension(goals, input.rope ?? state.rope, follow, input);
    const unsupported = seat?.free ?? (key => key === loose);
    const body = seat ? swingFrame(seat) : input.dynamics && swingFrame(input.dynamics);
    if (input.reducedMotion) time = 0;
    const pose = {}, load = {}, lift = {};
    const balance = seat || state.status === "fell" ? null : input.balance;
    for (const key of ["hip", ...keys]) {
      const goal = goals[key], hip = key === "hip";
      const tracing = selected === key && input.dragging;
      const pin = seat?.pin(key);
      const speed = seat ? (seat.reaching(key) ? 61 : 35) : hip ? (tracing ? 32 : 14) : tracing ? 51 : 20;
      const p = pose[key] = {
        x: follow(key + "x", goal.x, speed, pin),
        y: follow(key + "y", goal.y ?? goals.hip.y - .1, speed, pin),
        z: follow(key + "z", goal.z, speed, pin),
      };
      if (hip) continue;
      load[key] = follow(key + "load", clamp((balance?.forces?.[key]?.load ?? 0) /
        (balance?.weight || 750), 0, 1), 24);
      // Take the foot away from the face before bringing the toe back in.
      // Fixed contacts never drift with the hips or breathing.
      const distance = Math.hypot(goal.x - p.x, goal.z - p.z);
      const free = unsupported(key) || (!seat && tracing && input.pointer && !input.contact);
      const airborne = Math.max(free ? 1 : 0, Math.min(1, distance * 5));
      const amount = lift[key] = follow(key + "lift", airborne, 31, seat);
      if (free && seat) seat.move(key, p, () => 0);
      if (unsupported(key)) continue;
      const foot = key[1] === "f";
      p.y -= (foot ? .10 : .065) * amount;
      if (foot) {
        p.x += (key[0] === "l" ? -1 : 1) * .039 * amount;
        p.z += .034 * amount;
      }
    }

    const { hip } = pose;
    // A pendulous limb cannot steer the trunk, even if the player is
    // currently dragging the belt rather than that limb.
    const lh = unsupported("lh") ? { x: hip.x - .18, z: unsupported("rh") ? hip.z + .48 : pose.rh.z } : pose.lh;
    const rh = unsupported("rh") ? { x: hip.x + .18, z: lh.z } : pose.rh;
    const shift = follow("shift", seat ? 0 : state.shift, 23);
    const strain = follow("strain", clamp(-(balance?.margin ?? 1), 0, 1), 20);
    const effort = Math.max(state.fatigue.lh, state.fatigue.rh);
    const tension = load.rh - load.lh, brace = load.rf - load.lf;
    const sway = body ? 0 : strain * Math.sin(time * 7);
    const breath = Math.sin(time * 2.45) * (.004 + .004 * effort);
    const close = (hand, side) => clamp(1 - Math.hypot(hand.x - hip.x - side * .16,
      hand.z - hip.z - .48) / .31, 0, 1);
    const left = unsupported("lh") ? 0 : close(lh, -1), right = unsupported("rh") ? 0 : close(rh, 1);
    const fold = Math.max(left, right);
    const shoulderSlope = clamp((rh.z - lh.z) * .31 + shift * .093 + tension * .15 +
      sway * .038 + (left - right) * .17, -.28, .28);
    const lean = clamp(((lh.x + rh.x) * .5 - hip.x) * .31 - shift * .035 +
      tension * .044 + brace * .032 + sway * .018 + (left - right) * .065, -.135, .135);
    const trunk = { x: lean, y: .085 - .048 * strain, z: .52 + breath - .022 * strain - .037 * fold };
    const shoulderLine = { x: .166, y: shift * .038, z: .16 * shoulderSlope };
    const hipLine = { x: .095, y: -shift * .044, z: 0 };
    if (body) {
      if (!seat) body.move(hip);
      body.turn(trunk);
      body.turn(shoulderLine);
      body.turn(hipLine);
    }
    const neck = along(hip, trunk, 1);
    const tilt = body ? shoulderLine.z / .16 : shoulderSlope;

    // Gaze leads the reach. The head remains upright as the shoulder line
    // rolls beneath it, leaving the nape visible above the collar.
    const focus = seat && unsupported("lh") && unsupported("rh") ?
      (input.rope ?? state.rope).anchor : lh.z > rh.z ? lh : rh;
    const gaze = (selected !== "hip" && selected !== loose && goals[selected]) || focus;
    const look = follow("look", clamp((gaze.x - neck.x) * 2.35, -1, 1), 18);
    const pitch = follow("pitch", clamp((gaze.z - neck.z) * 1.65, -1, 1), 16);
    const head = offset(neck, look * .039 + lean * .065, .028, .168 + pitch * .01);
    const pelvis = follow("pelvis", .09 * shift + .29 * shoulderSlope + .066 * (lift.lf - lift.rf), 21) + (body?.y ?? 0);
    const packAngle = follow("pack", Math.atan2(trunk.x, trunk.z), 18);
    const bearings = seat || state.status === "fell" ? null : state.bearings;
    const limbs = [];
    for (const [side, s] of [["l", -1], ["r", 1]]) {
      const hand = side + "h", foot = side + "f";
      const hanging = unsupported(hand), dangling = unsupported(foot);
      const shoulder = along(neck, shoulderLine, s);
      shoulder.z -= .072;
      const contacts = seat ? goals : state.contacts;
      const hold = hanging ? { kind: "plat" } : contacts[hand];
      const step = dangling ? { kind: "plat" } : contacts[foot];
      const [, height, depth] = profiles[hold.kind];
      const [, lip, shelf] = profiles[step.kind];
      const grip = hanging ? pose[hand] : offset(pose[hand], 0, -follow(hand + "depth", depth + .017, 25),
        follow(hand + "lip", hold.kind === "pince" ? .02 : height - .04, 25));
      const root = along(hip, hipLine, s);
      root.z -= .012;
      const toe = dangling ? pose[foot] : offset(pose[foot], 0, -follow(foot + "depth", shelf, 24), follow(foot + "lip", lip - .01, 24));
      const slope = dangling ? s * .15 : -Math.atan(step.slope) - .25 * (bearings?.[foot] ?? 0);
      const roll = follow(foot + "roll", clamp(slope, -.42, .42), 18) + s * .22 * lift[foot];
      const sin = Math.sin(roll), cos = Math.cos(roll);
      const ankle = offset(toe, -s * .068 * cos + .106 * sin, -.092, .106 * cos + s * .068 * sin);
      if (dangling) {
        const d = offset(ankle, -root.x, -root.y, -root.z);
        const ratio = .85 / Math.sqrt(dot(d, d));
        if (ratio < 1) {
          const correction = ratio - 1;
          Object.assign(toe, along(toe, d, correction));
          Object.assign(ankle, along(ankle, d, correction));
        }
      }
      const tuckLeg = dangling && seat ? seat.brace : 0;
      const knee = joint(root, ankle, .43, {
        x: s * (.84 + .18 * lift[foot] - .65 * tuckLeg) + sway * .09, y: -.58 - .22 * lift[foot] + 1.95 * tuckLeg,
        z: .40 + .26 * load[foot] + .1 * strain,
      });
      const bearing = bearings?.[hand];
      if (hanging) {
        const d = offset(grip, -shoulder.x, -shoulder.y, -shoulder.z);
        const ratio = .7 / Math.sqrt(dot(d, d));
        if (ratio < 1) Object.assign(grip, along(shoulder, d, ratio));
      }
      const pull = hanging ? Math.atan2(shoulder.x - grip.x, grip.z - shoulder.z - .09)
        : follow(hand + "pull", bearing ?? Math.atan2(shoulder.x - grip.x,
          Math.max(.24, grip.z - shoulder.z)), 26);
      const wrist = offset(grip, .07 * Math.sin(pull), -.035, -.07 * Math.cos(pull));
      const inside = (shoulder.x - grip.x) * s;
      const tuck = clamp(Math.min(inside * .6, shoulder.z - wrist.z + .06), 0, .11);
      shoulder.y = Math.min(-.065, shoulder.y + tuck);
      const spread = clamp(.81 + 3.5 * inside, .62, 1.9) + 1.4 * (s < 0 ? left : right);
      const shake = input.reducedMotion ? 0 : Math.max(0, state.fatigue[hand] - .7) + .15 * strain;
      const elbow = joint(shoulder, wrist, .322, {
        x: s * spread + shake * .28 * Math.sin(time * 26 + s),
        y: -.76 - strain * .25, z: -1.65 + load[hand] * .46,
      });
      limbs.push({ s, shoulder, elbow, grip, root, knee, ankle, toe, roll, hold, pull, wrist,
        lead: hanging ? 32 : follow(hand + "lead", bearing == null ? 14 : 36, 24),
        handLift: lift[hand], footLift: lift[foot] });
    }
    const result = { pose, neck, head, tilt, pelvis, packAngle, look, pitch, fold, limbs };
    if (seat) result.tieIn = offset(hip, 0, .107, .052);
    return result;
  };
}

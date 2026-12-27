import { equilibrium } from "./balance.js";

// The voluntary shift towards the more heavily loaded contacts is a target
// for the dynamics controller. Tilt is a fallback for static pose previews.
function motion(full, actual, key, hip) {
  const from = full.forces[key].point;
  let x = 0, y = 0, z = 0, peak = 0;
  for (const [k, f] of Object.entries(actual.forces)) {
    if (!f.load) continue;
    peak = Math.max(peak, f.load / f.limit);
    if (k === key) continue;
    const gained = Math.max(0, f.load - full.forces[k].load) / full.weight;
    x += .62 * gained * (f.point.x - from.x);
    y += .23 * gained * (f.point.y - hip.y);
    z += .18 * gained * (f.point.z - from.z);
  }
  const distance = Math.hypot(x, y, z);
  const scale = distance ? .09 * Math.tanh(distance / .09) / distance : 1;
  const shift3D = { x: x * scale, y: y * scale, z: z * scale };
  const lateral = (actual.resultant.x + actual.moment.y / .65) / actual.weight;
  const tilt = actual.margin < 0 ? -.20 * actual.margin * Math.tanh(lateral / .035) : 0;
  return { shift3D, tilt, tremor: Math.min(1, peak ** 3) };
}

// Unload on the original stance, move the free limb, or test a new stance
// from probe() without committing it. Grip limits the norm of the contact
// force, relative to its unrestricted value in this same posture.
export function transfer(state, key, endpoint, contact, grip) {
  grip = Number.isFinite(grip) ? Math.min(1, Math.max(0, grip)) : 0;
  const stance = contact ? { ...state, ...contact.stance } : state;
  const full = equilibrium(stance);
  let actual = full;
  if (grip === 0) actual = equilibrium(stance, key, contact ? null : endpoint);
  else if (grip < 1) {
    actual = equilibrium(stance, null, null, { key, grip, load: grip * full.forces[key].load });
    // The gesture is still active, although this contact bears some load.
    actual.free = key;
  }
  return { ...actual, grip, ...motion(full, actual, key, stance.hip) };
}

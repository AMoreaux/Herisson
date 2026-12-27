// Bake four reference moves in the same joint coordinates and with the
// same grip forces as the real-time rig, for inspection in Blender.
import { mkdirSync, writeFileSync } from "node:fs";
import { createAnatomy, spatialGoals } from "../crates/pyren3d-viewer/climbing/anatomy.js";
import { dynamics, letGo, reachBack } from "../crates/pyren3d-viewer/climbing/dynamics.js";
import { probe, shift } from "../crates/pyren3d-viewer/climbing/engine.js";
import { sites } from "../crates/pyren3d-viewer/climbing/sites.js";
import { transfer } from "../crates/pyren3d-viewer/climbing/transfer.js";
import { ascent, placeLimb, strain } from "../crates/pyren3d-viewer/climbing/wall-engine.js";
import { depthAt } from "../crates/pyren3d-viewer/climbing/wall-mesh.js";

const run = ascent(sites.find(x => x.id === "zirben-david"));
const sample = createAnatomy();
const frames = [], fps = 24;
const unit = x => Math.max(0, Math.min(1, x));
// Optional inspection take with exactly five physics steps per frame.
// The same simulated contacts drive both the skeleton and finger pressure.
function swingTake() {
  for (let i = 0; i < 196; i++) {
    if (i === 12) letGo(run, "rh");
    if (i === 68) letGo(run, "lf");
    if (i === 119) letGo(run, "lh");
    if (i >= 123 && i <= 134) shift(run, (i - 123) / 11);
    if ([40, 92, 161].includes(i)) reachBack(run);
    const fall = strain(run, 1 / fps);
    if (fall) throw Error(fall);
    const body = dynamics(run), limb = body?.loose;
    const goals = { ...run.contacts, hip: run.hip };
    if (limb) goals[limb] = body.end;
    const input = { limb, loose: limb, balance: body?.load, grip: limb ? 0 : 1 };
    const pose = sample(spatialGoals(goals, limb, body?.reach), run,
      { ...input, dynamics: body }, 1 / fps, i / fps);
    const { gear, anchors, bag, shift: amount } = run;
    frames.push({ pose, state: { gear, anchors, bag, shift: amount }, input });
  }
}

if (process.argv.includes("--swing")) swingTake();
else for (const { limb, holdId } of run.route.line.slice(0, 4)) {
  for (let i = 0; i < 49; i++) {
    if (i <= 10) shift(run, (limb[0] === "l" ? 1 : -1) * .52 * i / 10);
    const hit = probe(run, limb, holdId);
    if (!hit) throw Error("Unreachable " + holdId);
    const grip = unit((18 - i) / 9) + unit((i - 30) / 12);
    const balance = transfer(run, limb, null, i >= 31 ? hit : null, grip);
    const state = i >= 31 ? { ...run, ...hit.stance } : run;
    const goal = { hip: state.hip };
    for (const [k,p] of Object.entries(state.contacts)) goal[k] = { ...p, y: depthAt(p.x, p.z) };
    const dragging = i >= 18 && i < 31;
    if (dragging) {
      const t = (i - 18) / 13, u = t * t * (3 - 2 * t);
      const from = goal[limb], to = hit.target;
      const x = from.x + (to.x - from.x) * u, z = from.z + (to.z - from.z) * u;
      goal[limb] = { x, z, y: depthAt(x, z) };
    }
    const input = { limb, balance, grip };
    const pose = sample(goal, state, { ...input, dragging, pointer: dragging }, 1 / fps, frames.length / fps);
    const { gear, anchors, bag, shift: amount } = state;
    frames.push({ pose, state: { gear, anchors, bag, shift: amount }, input });
  }
  const error = placeLimb(run, limb, holdId);
  if (error) throw Error(error);
}
const dir = new URL("../target/esc-check/rig/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("poses.json", dir), JSON.stringify({ frames, fps }));

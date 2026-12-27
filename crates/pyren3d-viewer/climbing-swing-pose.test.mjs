import assert from "node:assert/strict";
import { test } from "node:test";
import { Euler, Vector3 } from "three";
import { createAnatomy, spatialGoals } from "./climbing/anatomy.js";
import { equilibrium } from "./climbing/balance.js";
import { memberAt } from "./climbing/crag.js";
import { advanceBody, dynamics, letGo, reachBack } from "./climbing/dynamics.js";
import { createMotion, swingFrame } from "./climbing/motion.js";
import { createOrbit } from "./climbing/orbit.js";
import { sites } from "./climbing/sites.js";
import { ascent, placeLimb } from "./climbing/wall-engine.js";

const route = sites.find(site => site.id === "zirben-david");
const point = p => new Vector3(p.x, p.y, p.z);
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, x + " vs " + y);
const goals = s => ({ hip: s.hip, ...s.contacts });
const body = {
  offset: { x: .053, y: -.027, z: .019 },
  angle: { x: .12, y: .14, z: .18 },
};

function checkBones(rig, targets, loose) {
  close(rig.neck.distanceTo(rig.pose.hip), .54);
  for (const l of rig.limbs) {
    close(l.shoulder.distanceTo(l.elbow), .32);
    close(l.elbow.distanceTo(l.wrist), .27);
    close(l.wrist.distanceTo(l.grip), .09);
    close(l.root.distanceTo(l.knee), .44);
    close(l.knee.distanceTo(l.ankle), .43);
    const hand = l.prefix + "h", foot = l.prefix + "f";
    const tip = l.grip.clone().addScaledVector(l.grip.clone().sub(l.wrist), .051 / .09);
    tip.y += .012;
    const toe = new Vector3(0, .134, -.017).applyEuler(new Euler(l.shoePitch, l.roll, l.shoeYaw, "ZYX")).add(l.toe);
    close(tip.distanceTo(hand === loose ? rig.pose[hand] : targets[hand]), 0);
    close(toe.distanceTo(foot === loose ? rig.pose[foot] : targets[foot]), 0);
  }
}

test("belt and spine turn about the moving mass centre in the same axes as the climbing rig", () => {
  const frame = swingFrame(body);
  const { x, y, z } = body.angle;
  const rotation = new Euler(x, y, z, "ZYX");
  const belt = new Vector3(.2, -.3, 1.1), centre = belt.clone().add(new Vector3(0, 0, .21));
  frame.move(belt);
  close(belt.add(new Vector3(0, 0, .21).applyEuler(rotation)).distanceTo(centre.add(point(body.offset))), 0);
  const axis = new Vector3(1, .05, -.13);
  close(frame.turn(axis.clone()).distanceTo(axis.applyEuler(rotation)), 0);
});

test("the moving body does not apply the static transfer twice, even while dragging", () => {
  const s = ascent(route), balance = equilibrium(s);
  const target = spatialGoals(goals(s));
  const options = { dynamics: body, limb: "lh", dragging: true, balance };
  const still = createAnatomy()(target, s, { balance }, 0, 0);
  const moving = createAnatomy()(target, s, options, 0, 0);
  const shifted = { ...balance, tilt: .21, shift3D: { x: .09, y: .06, z: -.04 } };
  const replay = createAnatomy()(target, s, { ...options, balance: shifted }, 0, 0);
  assert.deepEqual(replay, moving);
  assert.ok(moving.neck.distanceTo(still.neck) > .04);
  const reduced = createAnatomy();
  const immediate = reduced(target, s, { ...options, reducedMotion: true }, .1, 0);
  assert.deepEqual(reduced(target, s, { ...options, reducedMotion: true }, .1, 1.6), immediate);
  assert.ok(immediate.neck.distanceTo(still.neck) > .04);
});

test("David keeps the remaining supports fixed while swinging through all 39 moves", () => {
  const s = ascent(route), sample = createAnatomy();
  for (const move of [null, ...route.line]) {
    if (move) assert.equal(placeLimb(s, move.limb, move.holdId), undefined);
    for (const loose of [undefined, "lh", "rh", "lf", "rf"]) {
      const target = goals(s);
      if (loose) target[loose] = {
        x: s.hip.x + (loose[0] === "l" ? -.32 : .32),
        z: s.hip.z - (loose[1] === "h" ? .19 : .82),
      };
      const spatial = spatialGoals(target, loose);
      const input = { dynamics: body, loose, limb: "hip", dragging: true, balance: equilibrium(s, loose) };
      const rig = sample(spatial, s, input, 0, 0);
      checkBones(rig, spatial, loose);
      if (!loose) continue;
      const side = rig.limbs[loose[0] === "l" ? 0 : 1];
      if (loose[1] === "h") assert.ok(side.grip.z < side.wrist.z);
      else assert.ok(side.shoePitch < -.3);
      const distant = { ...spatial, [loose]: { ...spatial[loose], x: 4, z: s.hip.z - 3 } };
      const far = sample(distant, s, input, 0, 0);
      close(far.pose.hip.distanceTo(rig.pose.hip), 0);
      close(far.neck.distanceTo(rig.neck), 0);
      checkBones(far, distant, loose);
    }
  }
});

test("the actual loose hand and shoe are pickable in both cameras at desktop and phone sizes", () => {
  const s = ascent(route);
  for (const loose of ["lh", "rf"]) {
    const target = { ...goals(s), [loose]: { x: loose === "lh" ? -1.2 : 1.2, z: .22 } };
    const rig = createAnatomy()(spatialGoals(target, loose), s, { loose, limb: "hip", dynamics: body }, 0, 0);
    const l = rig.limbs[loose === "lh" ? 0 : 1];
    const start = loose === "lh" ? l.wrist : l.ankle;
    assert.ok(Math.abs(rig.pose[loose].x - target[loose].x) > .08);
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      const orbit = createOrbit();
      for (const mode of ["back", "profile"]) {
        orbit.preset(mode);
        orbit.update({ width, height, zoom: 192, eye: 1, dt: 0 }, rig);
        const mid = orbit.project(start.clone().lerp(rig.pose[loose], .5));
        assert.equal(memberAt(rig, orbit.project, mid, 5), loose);
      }
    }
  }
});

test("a released arm can fall and return without reversing its elbow through the shoulder", () => {
  const s = ascent(route), sample = createAnatomy();
  let prev = sample(spatialGoals(goals(s)), s, { balance: equilibrium(s) }, 0, 0);
  letGo(s, "rh");
  for (let i = 1; i <= 105; i++) {
    if (i === 48) reachBack(s);
    assert.ok(!advanceBody(s, 1 / 60, null));
    const d = dynamics(s), target = goals(s);
    if (d.loose) target[d.loose] = d.end;
    const spatial = spatialGoals(target, d.loose, d.reach);
    const rig = sample(spatial, s, { dynamics: d, balance: d.load, loose: d.loose }, 1 / 60, i / 60);
    assert.ok(rig.limbs[1].elbow.distanceTo(prev.limbs[1].elbow) < .12);
    assert.ok(rig.pose.hip.distanceTo(prev.pose.hip) < .06);
    checkBones(rig, spatial, "rh");
    prev = rig;
  }
  assert.equal(dynamics(s).loose, null);
  assert.ok(prev.pose.rh.distanceTo(spatialGoals(goals(s)).rh) < .001);
});

test("canvas applies the same swing with stationary supports and a downward free palm", () => {
  const s = ascent(route), sample = createMotion();
  const target = { ...goals(s), lh: { x: -.42, z: s.hip.z - .23 } };
  const input = { loose: "lh", limb: "hip", dragging: true, reducedMotion: true };
  const rest = sample(target, s, input, 0, 0);
  const moved = sample(target, s, { ...input, dynamics: body }, 1/30, 2);
  assert.ok(point(rest.neck).distanceTo(moved.neck) > .04);
  assert.ok(moved.limbs[0].wrist.z > moved.limbs[0].grip.z);
  for (const key of ["rh", "lf", "rf"]) assert.deepEqual(moved.pose[key], rest.pose[key]);
  for (const i of [0, 1]) assert.deepEqual(moved.limbs[i].toe, rest.limbs[i].toe);
  assert.deepEqual(moved.limbs[1].grip, rest.limbs[1].grip);
});

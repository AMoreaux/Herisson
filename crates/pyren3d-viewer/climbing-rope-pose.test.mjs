import assert from "node:assert/strict";
import { test } from "node:test";
import { Euler, Vector3 } from "three";
import { createAnatomy, spatialGoals } from "./climbing/anatomy.js";
import { createMotion } from "./climbing/motion.js";
import { createRig } from "./climbing/rig.js";
import { releaseRope, ropeGoals, stepRope } from "./climbing/rope.js";
import { sites } from "./climbing/sites.js";
import { ascent, graspRopeHold, placeLimb, ropeOptions } from "./climbing/wall-engine.js";
import { depthAt } from "./climbing/wall-mesh.js";

const route = sites.find(site => site.id === "zirben-david");
const keys = ["lh", "rh", "lf", "rf"];
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, x + " vs " + y);
const spatial = rope => spatialGoals(ropeGoals(rope), null, null, rope);

function falling(s) {
  const rope = releaseRope(s, { x: s.hip.x + .26, z: s.hip.z + 2.5 });
  rope.tension = 850;
  rope.velocity = { x: 1.4, y: -.3, z: -.7 };
  return rope;
}

function checkPose(rig, targets) {
  close(rig.neck.distanceTo(rig.pose.hip), .54);
  close(rig.head.distanceTo(rig.neck), .175);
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
    close(tip.distanceTo(targets[hand].id ? targets[hand] : rig.pose[hand]), 0);
    close(toe.distanceTo(targets[foot].id ? targets[foot] : rig.pose[foot]), 0);
    close(l.handLift, targets[hand].id ? 0 : 1);
    close(l.footLift, targets[foot].id ? 0 : 1);
  }
}

test("rope endpoints use their own rock datum, without altering the shared hold", () => {
  const s = ascent(route), rope = falling(s);
  rope.grips.lh = s.contacts.lh;
  const goals = ropeGoals(rope);
  const original = structuredClone(goals);
  const target = spatialGoals(goals, "lh", undefined, rope);
  for (const k of keys) {
    close(target[k].y, depthAt(goals[k].x, goals[k].z) + (k === "lh" ? 0 : goals[k].y));
  }
  assert.deepEqual(goals, original);
});

test("all sixteen combinations of fixed hands and toes keep exact bone lengths on the rope", () => {
  const s = ascent(route), sample = createAnatomy();
  for (const move of [null, ...route.line]) {
    if (move) assert.equal(placeLimb(s, move.limb, move.holdId), undefined);
    const rope = falling(s);
    for (let mask = 0; mask < 16; mask++) {
      rope.grips = Object.fromEntries(keys.filter((k, i) => mask & (1 << i)).map(k => [k, s.contacts[k]]));
      const target = spatial(rope);
      checkPose(sample(target, s, { rope }, 1 / 60, .2), target);
    }
  }
});

test("the rope drives the belt and meets the moving metal loop of the Blender harness", () => {
  const s = ascent(route), rope = s.rope = falling(s);
  s.shift = -.6;
  rope.hip.y = -.66;
  const target = spatial(rope);
  const pose = createAnatomy()(target, s, { limb: "hip" }, 0, 0);
  close(pose.pose.hip.x, rope.hip.x);
  close(pose.pose.hip.y, depthAt(rope.hip.x, rope.hip.z) + rope.hip.y);
  close(pose.pose.hip.z, rope.hip.z);
  const rig = createRig();
  rig.update(pose, s);
  const loop = rig.root.getObjectByName("harness").localToWorld(new Vector3(0, .138, .071));
  close(loop.distanceTo(pose.tieIn), 0);
  target.lh.x -= 2.1;
  target.rf.z -= 1.3;
  const maxed = createAnatomy()(target, s, { dragging: true, limb: "lh" }, 0, 0);
  close(maxed.pose.hip.distanceTo(pose.pose.hip), 0);
  close(maxed.neck.distanceTo(pose.neck), 0);
  checkPose(maxed, target);
});

test("rope arrest raises free feet, tips the trunk back and retains swing even with reduced motion", () => {
  const s = ascent(route), rope = falling(s);
  rope.hip.y = -.6;
  const options = { rope, reducedMotion: true };
  for (const [sample, goals] of [[createAnatomy(), spatial], [createMotion(), ropeGoals]]) {
    const read = time => sample(goals(rope), s, options, 1 / 60, time);
    rope.velocity.x = 1.3;
    rope.tension = 0;
    const slack = read(0);
    rope.tension = 2200;
    const caught = read(1);
    assert.ok(caught.neck.y < slack.neck.y - .15);
    assert.ok(caught.pose.lf.z > slack.pose.lf.z + .08);
    assert.deepEqual(caught, read(3));
    rope.velocity.x = -1.3;
    assert.ok(read(4).neck.x > caught.neck.x + .06);
  }
});

test("an automatic first reach is eased, then the recovery keeps each new contact fixed", () => {
  const s = ascent(route);
  for (const move of route.line.slice(0, 17)) assert.equal(placeLimb(s, move.limb, move.holdId), undefined);
  const rope = s.rope = releaseRope(s, { x: s.hip.x + .03, z: s.hip.z + 2.6 });
  const sample = createAnatomy();
  const canvas = createMotion();
  const frame = () => sample(spatial(rope), s, { rope }, 1 / 60, rope.elapsed);
  const flat = () => canvas(ropeGoals(rope), s, { rope }, 1 / 60, rope.elapsed);
  let pose;
  for (let i = 0; i < 90; i++) {
    stepRope(s, 1 / 60);
    pose = frame();
    flat();
  }
  for (const p of ropeOptions(s, "rh").reverse()) if (!graspRopeHold(s, "rh", p.id)) break;
  assert.ok(rope.recovery);
  const next = frame(), target = spatial(rope).rh;
  assert.ok(next.pose.rh.distanceTo(target) < pose.pose.rh.distanceTo(target));
  assert.ok(next.pose.rh.distanceTo(target) > .02);
  const counts = new Set();
  for (let i = 0; i < 180; i++) {
    const event = stepRope(s, 1 / 60);
    const rig = frame(), fallback = flat();
    counts.add(Object.keys(rope.grips).length);
    if (rope.recovery.time >= .08) {
      checkPose(rig, spatial(rope));
      for (const [k, hold] of Object.entries(rope.grips)) {
        close(fallback.pose[k].x, hold.x);
        close(fallback.pose[k].z, hold.z);
      }
    }
    if (event === "stood") break;
    assert.equal(event, undefined);
  }
  assert.deepEqual([...counts], [1, 2, 3, 4]);
});

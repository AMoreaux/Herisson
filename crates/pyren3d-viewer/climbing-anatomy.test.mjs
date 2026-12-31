import { test } from "node:test";
import assert from "node:assert/strict";
import { Euler, Vector3 } from "three";
import { createAnatomy, moveBelt } from "./climbing/anatomy.js";
import { equilibrium } from "./climbing/balance.js";
import { surfaceAt } from "./climbing/contact.js";
import { createOrbit } from "./climbing/orbit.js";
import { createRig } from "./climbing/rig.js";
import { sites } from "./climbing/sites.js";
import { transfer } from "./climbing/transfer.js";
import { ascent, placeLimb } from "./climbing/wall-engine.js";
import { depthAt } from "./climbing/wall-mesh.js";

const route = sites.find(site => site.id === "zirben-david");
const wall = p => ({ ...p, y: depthAt(p.x, p.z) });
const close = (x, y, epsilon = 1e-8) => assert.ok(Math.abs(x - y) < epsilon, x + " vs " + y);
const clear = (point, radius) => assert.ok(point.y + radius < depthAt(point.x, point.z));
function goals(s) {
  return { hip: s.hip, ...Object.fromEntries(Object.entries(s.contacts).map(([k,p]) => [k, wall(p)])) };
}

function bones(p) {
  close(p.pose.hip.distanceTo(p.neck), .54);
  close(p.neck.distanceTo(p.head), .175);
  for (const l of p.limbs) {
    close(l.root.distanceTo(l.knee), .44);
    close(l.knee.distanceTo(l.ankle), .43);
    close(l.shoulder.distanceTo(l.elbow), .32);
    close(l.elbow.distanceTo(l.wrist), .27);
    close(l.wrist.distanceTo(l.grip), .09);
  }
}

test("David has the same depth at every hold in the WebGL mesh and the survey, up to a common datum", () => {
  const offset = p => depthAt(p.x, p.z) - surfaceAt(route, p).depth;
  assert.equal(route.holds.length, 192);
  for (const p of route.holds) close(offset(p), offset(route.holds[0]), .001);
});

test("David keeps planted contacts through the 39 reference moves and belt travel in eight directions", () => {
  const s = ascent(route), sample = createAnatomy();
  assert.equal(route.line.length, 39);
  for (const move of [null, ...route.line]) {
    if (move) assert.equal(placeLimb(s, move.limb, move.holdId), undefined);
    for (const x of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
      const state = { ...s };
      moveBelt(state, x, z);
      if (!move && !z) close(state.shift, x);
      const p = sample(goals(state), state, { balance: equilibrium(state), reducedMotion: true }, 0, 0);
      checkPose(p, x === 0 && z === 0);
    }
  }
  function checkPose(p, neutral) {
    bones(p);
    clear(p.head, .14);
    clear(p.pose.hip, .14);
    for (const l of p.limbs) {
      clear(l.shoulder, .067);
      clear(l.ankle, .042);
      clear(l.elbow, .048);
      clear(l.knee, .06);
      const toe = new Vector3(0, .134, -.017).applyEuler(new Euler(l.shoePitch, l.roll, l.shoeYaw, "ZYX")).add(l.toe);
      const palm = l.grip.clone().sub(l.wrist);
      const forearm = l.wrist.clone().sub(l.elbow);
      if (neutral) assert.ok(palm.angleTo(forearm) < 1);
      const tip = l.grip.clone().addScaledVector(palm, .051 / .09).add(new Vector3(0, .012, 0));
      close(toe.distanceTo(wall(s.contacts[l.prefix + "f"])), 0, .001);
      close(tip.distanceTo(wall(s.contacts[l.prefix + "h"])), 0, .001);
    }
  }
});

test("David bends the free knee before a high step and probes toe first on the way down", () => {
  const s = ascent(route);
  const [hand, foot] = route.line;
  assert.equal(placeLimb(s, hand.limb, hand.holdId), undefined);
  const low = { ...s };
  assert.equal(placeLimb(s, foot.limb, foot.holdId), undefined);
  assert.equal(foot.limb, "lf");
  const toe = l => new Vector3(0, .134, -.017)
    .applyEuler(new Euler(l.shoePitch, l.roll, l.shoeYaw, "ZYX")).add(l.toe);
  for (const [start, end] of [[low, s], [s, low]]) for (const fps of [24, 60, 120]) {
    const sample = createAnatomy(), from = goals(start).lf, to = goals(end).lf;
    const balance = transfer(start, "lf", null, null, 0), settled = equilibrium(end);
    let last = sample(goals(start), start, { balance: equilibrium(start) }, 0, 0).limbs[0];
    for (let frame = 1; frame <= 1.5 * fps; frame++) {
      const t = Math.min(1, frame / (.54 * fps)), u = t * t * (3 - 2 * t);
      const state = t === 1 ? end : start, target = goals(state);
      if (t < 1) target.lf = wall({ x: from.x + (to.x - from.x) * u, z: from.z + (to.z - from.z) * u });
      const p = sample(target, state, { limb: "lf", dragging: t < 1, pointer: t < 1,
        balance: t < 1 ? balance : settled }, 1 / fps, frame / fps);
      bones(p);
      const [leg, support] = p.limbs;
      for (const arm of p.limbs) {
        const tip = arm.grip.clone().addScaledVector(arm.grip.clone().sub(arm.wrist), .051 / .09);
        tip.y += .012;
        close(tip.distanceTo(target[arm.prefix + "h"]), 0, .001);
      }
      close(toe(support).distanceTo(target.rf), 0, .001);
      close(toe(leg).distanceTo(p.pose.lf), 0, .001);
      assert.ok(leg.knee.distanceTo(last.knee) * fps < 3, "knee snaps at " + frame + "/" + fps);
      if (t > .5 && t < .7) {
        assert.ok(leg.root.distanceTo(leg.ankle) < .85);
        assert.ok(start === low ? leg.shoePitch > -.12 : leg.shoePitch < -.3);
      }
      last = leg;
    }
    close(toe(last).distanceTo(to), 0, .001);
  }
});

test("unloading changes the pose and the rig without mutating contacts or stretching to follow a distant cursor", () => {
  const s = ascent(route), sample = createAnatomy(), rig = createRig();
  const target = goals(s);
  const original = JSON.stringify(s.contacts);
  const rest = sample(target, s, { balance: equilibrium(s) }, 0, 0);
  const balance = transfer(s, "lh", null, null, .35);
  const input = { balance, limb: "lh", grip: balance.grip, dragging: true };
  const lean = sample(target, s, input, 0, 0);
  assert.ok(rest.pose.hip.distanceTo(lean.pose.hip) > .005);
  rig.update(lean, s, input);
  rig.root.updateMatrixWorld(true);
  const meshes = rig.root.children.filter(x => x.isSkinnedMesh);
  assert.equal(meshes.length, 4);
  for (const mesh of meshes) {
    const weights = mesh.geometry.attributes.skinWeight;
    for (let i = 0; i < weights.count; i++) close(weights.getX(i) + weights.getY(i), 1, 1e-6);
    for (const bone of mesh.skeleton.bones) close(bone.matrixWorld.determinant(), 1);
  }
  input.pointer = {};
  target.lh = { x: 2, z: 2, y: -1 };
  let before = lean;
  for (let i = 1; i < 32; i++) {
    const p = sample(target, s, input, 1 / 60, i / 60);
    bones(p);
    assert.ok(p.pose.hip.distanceTo(before.pose.hip) < .1);
    before = p;
  }
  assert.equal(JSON.stringify(s.contacts), original);
  rig.update(lean, s, { firstPerson: true });
  assert.equal(rig.root.getObjectByName("head").visible, false);
});

test("the 360 camera returns to its starting point and picks the rock with zoom and perspective", () => {
  const s = ascent(route), rig = createAnatomy()(goals(s), s, {}, 0, 0);
  const orbit = createOrbit();
  for (const [width, height] of [[1280,800],[390,844]]) {
    const frame = () => orbit.update({ width, height, zoom: 210, eye: 1.05, dt: 0 }, rig);
    orbit.preset("back");
    frame();
    const pos = orbit.camera.position.clone();
    const dx = Math.min(800, width) * Math.PI / 4.8;
    orbit.turn(dx, 0);
    assert.equal(frame().cut, 1);
    orbit.turn(dx, 0);
    frame();
    close(pos.distanceTo(orbit.camera.position), 0);
    assert.ok(orbit.zoomBy(1.22));
    frame();
    for (const p of [s.contacts.lh, s.contacts.rh, { x: -.23, z: 1.12 }]) {
      const q = orbit.onWall(orbit.project(wall(p)));
      assert.ok(!q.miss);
      close(q.x, p.x, .001);
      close(q.z, p.z, .001);
    }
    assert.equal(orbit.zoomBy(.1), false);
    for (const mode of ["profile", "eyes", "void"]) {
      orbit.preset(mode);
      assert.equal(frame().firstPerson, mode !== "profile");
      assert.ok(orbit.camera.matrixWorld.elements.every(Number.isFinite));
    }
  }
});

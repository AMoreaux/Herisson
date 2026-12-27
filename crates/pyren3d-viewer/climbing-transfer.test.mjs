import { test } from "node:test";
import assert from "node:assert/strict";
import { equilibrium } from "./climbing/balance.js";
import { probe, shift, tick } from "./climbing/engine.js";
import { wallSurface } from "./climbing/grip.js";
import { sites } from "./climbing/sites.js";
import { transfer } from "./climbing/transfer.js";
import { ascent, limbs } from "./climbing/wall-engine.js";

const start = id => ascent(sites.find(route => route.id === id));
const close = (x, y, tolerance = 1e-7) => assert.ok(Math.abs(x - y) < tolerance, x + " vs " + y);
const norm = v => Math.hypot(v.x, v.y, v.z);

function sameBalance(actual, expected) {
  for (const field of Object.keys(expected)) assert.deepEqual(actual[field], expected[field]);
}

// During a gesture, 'free' identifies the moving limb. Even that limb can
// contribute a nonzero reaction. Rebuild all six residuals from the forces.
function checkPartial(b, full, key, grip) {
  assert.equal(b.free, key);
  assert.equal(b.grip, grip);
  assert.deepEqual(b.centre, full.centre);
  assert.ok(b.forces[key].load <= grip * full.forces[key].load + 1e-7);
  assert.ok(norm(b.shift3D) <= .09 && Math.abs(b.tilt) <= .2);
  assert.ok(b.tremor >= 0 && b.tremor <= 1);
  if (b.margin >= 0) assert.equal(b.tilt, 0);
  let fx = 0, fy = 0, fz = -b.weight, mx = 0, my = 0, mz = 0;
  for (const limb of limbs) {
    const f = b.forces[limb], n = f.normal;
    close(f.load, norm(f));
    close(f.limit, full.forces[limb].limit);
    assert.ok(f.load <= f.limit + 1e-7);
    const normal = f.x*n.x + f.y*n.y + f.z*n.z;
    const shear = Math.hypot(f.x - normal*n.x, f.y - normal*n.y, f.z - normal*n.z);
    assert.ok(normal >= -1e-8 && shear <= f.friction * normal + 1e-6);
    const x = f.point.x - b.centre.x, y = f.point.y - b.centre.y, z = f.point.z - b.centre.z;
    fx += f.x;
    fy += f.y;
    fz += f.z;
    mx += y*f.z - z*f.y;
    my += z*f.x - x*f.z;
    mz += x*f.y - y*f.x;
  }
  close(Math.hypot(fx, fy, fz), b.forceError);
  close(Math.hypot(mx, my, mz), b.torqueError);
  close(Math.hypot(fx, fy, fz, mx/.65, my/.65, mz/.65) / b.weight, b.error);
  assert.equal(b.margin < 0, b.error > .026);
}

test("full support, flight and a tentative landing retain the original balance on every wall", () => {
  for (const route of sites) {
    const s = ascent(route);
    const { limb: key, holdId } = route.line[0];
    const contact = probe(s, key, holdId);
    const before = structuredClone({ ...s, route: s.route.id, contact });
    const end = { x: s.hip.x + .21, y: -.11, z: s.hip.z + .75 };
    const next = { ...s, ...contact.stance };
    const full = transfer(s, key, end, null, 1);
    sameBalance(full, equilibrium(s));
    close(norm(full.shift3D), 0);
    const flight = transfer(s, key, end, null, 0);
    sameBalance(flight, equilibrium(s, key, end));
    assert.notDeepEqual(flight.centre, full.centre);
    sameBalance(transfer(s, key, end, contact, 0), equilibrium(next, key));
    const landing = transfer(s, key, end, contact, 1);
    sameBalance(landing, equilibrium(next));
    close(norm(landing.shift3D), 0);
    checkPartial(transfer(s, key, end, contact, .5), landing, key, .5);
    assert.deepEqual({ ...s, route: s.route.id, contact }, before);
  }
});

test("a partial reaction respects both its force cap and the original cone under load", () => {
  for (const route of sites) {
    const s = ascent(route);
    shift(s, -.65, .3);
    s.fatigue = { lh: .68, rh: .41 };
    s.surface = wallSurface({ precipMmH: 3 });
    const full = equilibrium(s);
    for (const key of limbs) {
      for (const grip of [.9, .5, .15]) {
        checkPartial(transfer(s, key, null, null, grip), full, key, grip);
      }
    }
  }
});

test("unloading on the Éperon transfers weight progressively without faking exhaustion", () => {
  const s = start("eperon"), full = equilibrium(s);
  let previous = transfer(s, "rf", null, null, 1);
  for (const grip of [.75, .5, .25, 0]) {
    const b = transfer(s, "rf", null, null, grip);
    close(b.forces.rf.load, full.forces.rf.load * grip, .01);
    assert.ok(b.forces.lf.z > previous.forces.lf.z && b.feet < previous.feet);
    assert.ok(b.shift3D.x < previous.shift3D.x && b.tremor > previous.tremor);
    assert.ok(b.margin > 0 && b.forceError < .1 && b.torqueError < .1);
    previous = b;
  }
  assert.ok(norm(previous.shift3D) > .05);
  const fatigue = [1, .5, 0].map(grip => {
    const state = start("eperon");
    state.moves = 1;
    tick(state, 30, transfer(state, "lh", null, null, grip));
    return state.fatigue;
  });
  assert.ok(fatigue[0].lh > fatigue[1].lh && fatigue[1].lh > fatigue[2].lh);
  assert.ok(fatigue[0].rh < fatigue[1].rh && fatigue[1].rh < fatigue[2].rh);
});

test("David p6 recovers during reloading, with continuous residuals at lift-off", () => {
  const s = start("zirben-david");
  shift(s, -1);
  const contact = probe(s, "lh", "p6");
  const load = grip => transfer(s, "lh", null, contact, grip);
  const free = load(0), almost = load(1e-6), partial = load(.1), secure = load(.25), full = load(1);
  close(free.error, .2253, .0001);
  close(almost.error, free.error, .00001);
  for (const key of limbs) close(almost.forces[key].load, free.forces[key].load, .01);
  checkPartial(partial, full, "lh", .1);
  checkPartial(secure, full, "lh", .25);
  assert.ok(partial.margin < 0 && partial.error < free.error);
  assert.ok(secure.margin > 0 && secure.error < .001);
  close(secure.forces.lh.load, 91.06, .1);
  // Neither the other arm nor the residual is a blend of the two end states.
  assert.ok(load(.5).forces.rh.load > (full.forces.rh.load + free.forces.rh.load) / 2 + 40);
  shift(s, 1);
  const right = probe(s, "lh", "p6");
  for (const grip of [0, .1, .25, .5, 1]) {
    const b = transfer(s, "lh", null, right, grip);
    assert.ok(b.margin > 0 && b.error < .001);
  }
});

test("unstable transfers tip in opposite directions on wet slopers", () => {
  for (const side of [-1, 1]) {
    const s = start("eperon");
    shift(s, side);
    s.surface = wallSurface({ precipMmH: 3 });
    s.fatigue = { lh: .5, rh: .5 };
    for (const key of limbs) s.contacts[key] = { ...s.contacts[key], kind: "plat" };
    const key = side < 0 ? "lh" : "rh";
    assert.equal(transfer(s, key, null, null, 1).tilt, 0);
    const b = transfer(s, key, null, null, .1);
    assert.ok(b.margin < 0 && b.tilt * side > 0);
  }
});

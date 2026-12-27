import { test } from "node:test";
import assert from "node:assert/strict";
import { equilibrium } from "./climbing/balance.js";
import { probe, shift, tick } from "./climbing/engine.js";
import { sites } from "./climbing/sites.js";
import { ascent, clip, handleBag, limbs, placeLimb, putAnchor, resumeAscent,
  saveAscent, strain } from "./climbing/wall-engine.js";

const route = id => sites.find(r => r.id === id);
const david = route("zirben-david");
const close = (x, y, tolerance = .1) => assert.ok(Math.abs(x-y) < tolerance, x + " vs " + y);
const keys = ["x","y","z"];

function checkWrench(load) {
  // Reconstruct the wrench from published contacts only. Components in N
  // and moments in N·m must close independently, including lateral torque.
  let fx = 0, fy = 0, fz = -load.weight, mx = 0, my = 0, mz = 0;
  for (const k of limbs) {
    const f = load.forces[k];
    if (k === load.free) {
      assert.equal(f.load, 0);
      continue;
    }
    const [x,y,z] = keys.map(i => f.point[i] - load.centre[i]);
    fx += f.x;
    fy += f.y;
    fz += f.z;
    mx += y*f.z - z*f.y;
    my += z*f.x - x*f.z;
    mz += x*f.y - y*f.x;
    const normal = keys.reduce((v, i) => v + f[i]*f.normal[i], 0);
    const tangent = Math.hypot(...keys.map(i => f[i] - normal*f.normal[i]));
    assert.ok(normal >= -1e-8 && tangent <= f.friction * normal + 1e-6);
    assert.ok(f.load <= f.limit + 1e-6);
  }
  close(Math.hypot(fx,fy,fz), load.forceError, 1e-7);
  close(Math.hypot(mx,my,mz), load.torqueError, 1e-7);
  if (load.margin >= 0) {
    close(load.forceError, 0);
    close(load.torqueError, 0);
  }
}

test("four and three contact wrench balance, unilateral friction and strength", () => {
  const s = ascent(route("eperon"));
  const four = equilibrium(s);
  checkWrench(four);
  close(four.weight, (70 + 11.1)*9.81, 1e-7);
  assert.ok(four.forces.lf.y < 0 && four.forces.rh.y > 0);
  const three = equilibrium(s, "rf");
  checkWrench(three);
  assert.ok(three.forces.lf.z > four.forces.lf.z);
  assert.ok(three.forces.lh.z > four.forces.lh.z);
  assert.ok(three.feet < four.feet);
  const loaded = four.centre.y;
  handleBag(s);
  const light = equilibrium(s);
  assert.ok(light.weight < four.weight && light.centre.y > loaded);
});

test("the same grip changes from a loss of balance to a sustainable transfer at David", () => {
  const target = david.holds.find(p => p.id === "p6");
  for (const side of [-1,1]) {
    const s = ascent(david);
    shift(s, side, 0);
    const { stance } = probe(s, "lh", target.id);
    const load = equilibrium({ ...s, ...stance }, "lh");
    checkWrench(load);
    assert.equal(load.margin > 0, side > 0);
    for (let i=0; i<30; ++i) if (strain(s, 1/30, load)) break;
    assert.equal(s.falls, side > 0 ? 0 : 1);
    if (side > 0) {
      assert.equal(placeLimb(s, "lh", target.id), undefined);
      assert.equal(s.contacts.lh, target);
    }
  }
});

test("vertical hand share rises through an otherwise identical 10 degree overhang", () => {
  const base = route("eperon");
  function trial(degrees) {
    const slope = Math.tan(degrees * Math.PI / 180);
    const s = ascent({ ...base, scan: { line: [[.5, 1, 0],[.5, 0, -slope * base.top]] } });
    const load = equilibrium(s);
    checkWrench(load);
    s.moves = 1;
    tick(s, 30);
    return [1 - load.feet, s.fatigue.lh + s.fatigue.rh];
  }
  const slab = trial(-10), vertical = trial(0), steep = trial(10);
  for (const i of [0,1]) assert.ok(slab[i] < vertical[i] && vertical[i] < steep[i]);
});

test("a near-tangent pose on Heidi is not rejected by an early solver cutoff", () => {
  const s = ascent(route("zirben-heidi"));
  for (const {limb, holdId} of s.route.line.slice(0,25)) {
    assert.equal(placeLimb(s,limb,holdId),undefined);
  }
  shift(s,1,0);
  const load = equilibrium(s);
  assert.ok(load.margin > 0 && load.error < .003);
});

test("an anchor must be on surveyed rock, including at the boundary", () => {
  const s = ascent(route("zirben-klupa"));
  shift(s, -1, -1);
  assert.match(putAnchor(s,{ x: -.9, z: .30 }), /sans relevé/);
  assert.equal(putAnchor(s,{ x: 0, z: .30 }), undefined);
  assert.equal(s.anchors.length,1);
});

test("a clipped checkpoint retains the actual weight transfer after reload and a fall", t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  let value;
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,"localStorage",previous);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{setItem:(_, v)=>{value=v;},getItem:()=>value}});
  const s = ascent(david);
  shift(s,1,-.3);
  assert.equal(putAnchor(s,{x:.38,z:1}), undefined);
  assert.equal(clip(s,s.anchors[0]), undefined);
  assert.ok(saveAscent(s,"sample"));
  const resumed = resumeAscent(david,"sample");
  shift(resumed,-1);
  assert.match(strain(resumed,1,equilibrium(resumed,"lh")),/retenu/);
  assert.equal(resumed.shift,1);
  assert.equal(resumed.extension,-.3);
  for (let i=0;i<120;i++) strain(resumed,1/30);
  assert.equal(resumed.falls,1);
});

test("motion exposure is independent of whether a drag was sampled before release", () => {
  function attempt(n) {
    const s = ascent(david);
    placeLimb(s,"lh","p6");
    shift(s,-1,1);
    const { target, stance } = probe(s,"lh","s13");
    for (let i=0;i<n;++i) strain(s,.034/n,equilibrium({ ...s, ...stance },"lh"));
    placeLimb(s,"lh",target.id);
    return [s.falls,s.contacts.lh.id];
  }
  assert.deepEqual(attempt(0),attempt(1));
  assert.deepEqual(attempt(0),attempt(4));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { sites } from "./climbing/sites.js";
import { ascent, clip, placeLimb, putAnchor, strain } from "./climbing/wall-engine.js";
import { dynamics, letGo, reachBack } from "./climbing/dynamics.js";
import { equilibrium } from "./climbing/balance.js";
import { transfer } from "./climbing/transfer.js";
import { probe, shift } from "./climbing/engine.js";

const david = sites.find(route => route.id === "zirben-david");
const dot = (a,b) => a.x*b.x + a.y*b.y + a.z*b.z;
const norm = v => Math.hypot(v.x,v.y,v.z);
const close = (x,y) => assert.ok(Math.abs(x-y) < 1e-8, x + " vs " + y);
const step = 1/120;

function release(side, key = "lh") {
  const s = ascent(david);
  shift(s,side);
  letGo(s,key);
  return s;
}

test("the unsupported limb cannot exert a force or a couple and actually swings", () => {
  for (const key of ["rh","lf","rf"]) {
    const s = release(0,key);
    const body = dynamics(s);
    assert.equal(body.load.forces[key].load,0);
    const start = body.end;
    strain(s,.25);
    const initial = body.swing.speed;
    assert.ok(body.end.z < start.z);
    assert.ok(norm(body.velocity) > .01);
    assert.ok(norm(body.spin) > .005);
    let reversed = false;
    for (let n = 0; n < 180; n++) {
      assert.equal(strain(s,step),undefined);
      if (initial * body.swing.speed < 0) reversed = true;
      const {load,couple} = body.load.forces[key];
      assert.equal(load,0);
      assert.equal(couple,undefined);
    }
    assert.ok(reversed);
    assert.equal(s.moves,0);
    assert.equal(s.falls,0);
  }
});

test("contact forces and torques reproduce linear and angular acceleration within grip limits", () => {
  const s = release(0);
  const body = dynamics(s);
  for (let n = 0; n < 180; n++) {
    const { velocity, spin } = body;
    if (n === 57) reachBack(s);
    assert.equal(strain(s,step),undefined);
    const { centre, forces, weight, moment, resultant } = body.load;
    const mass = weight / 9.81;
    let fx = 0, fy = 0, fz = -weight, mx = 0, my = 0, mz = 0;
    for (const [k,f] of Object.entries(forces)) {
      if (!f.point) continue;
      const normal = dot(f,f.normal);
      const tangent2 = Math.max(0,dot(f,f) - normal**2);
      const reserve2 = (f.friction*normal)**2 - tangent2;
      assert.ok(normal >= -1e-8 && reserve2 >= -1e-7 && norm(f) <= f.bound + 1e-8);
      const radius = k[1] === "h" ? .019 : .027;
      const twist = dot(f.couple,f.normal);
      const roll2 = dot(f.couple,f.couple) - twist**2;
      assert.ok(roll2 <= (radius*normal)**2 + 1e-8);
      assert.ok(twist**2 <= radius**2 * reserve2 + 1e-8);
      const x = f.point.x-centre.x, y = f.point.y-centre.y, z = f.point.z-centre.z;
      fx += f.x; fy += f.y; fz += f.z;
      mx += y*f.z - z*f.y + f.couple.x;
      my += z*f.x - x*f.z + f.couple.y;
      mz += x*f.y - y*f.x + f.couple.z;
    }
    for (const [axis,force,torque,r2] of [["x",fx,mx,.22],["y",fy,my,.23],["z",fz,mz,.078]]) {
      close(force,resultant[axis]);
      close(torque,moment[axis]);
      close(force,mass * (body.velocity[axis] - velocity[axis]) / step);
      close(torque,mass * r2 * (body.spin[axis] - spin[axis]) / step);
    }
  }
});

test("releasing and catching give the same trajectory at different display rates", () => {
  function run(fps) {
    const s = release(0), samples = [];
    for (let n = 0; n < 2 * fps; n++) {
      if (n === fps/2) reachBack(s);
      assert.equal(strain(s,1/fps),undefined);
      const {offset,angle,velocity,spin,end} = dynamics(s);
      if ((n+1) % (fps/10) === 0) samples.push({offset,angle,velocity,spin,end});
    }
    return samples;
  }
  assert.deepEqual(run(30),run(120));
  assert.deepEqual(run(60),run(120));
});

test("the belt can arrest a rotation on three supports, but a late correction fails", () => {
  const s = release(-1);
  strain(s,.25);
  assert.ok(dynamics(s).spin.z > 0);
  shift(s,1);
  assert.equal(strain(s,1.8),undefined);
  assert.equal(dynamics(s).loose,"lh");
  assert.equal(dynamics(s).load.forces.lh.load,0);
  assert.ok(norm(dynamics(s).spin) < .1);
  const late = release(-1);
  strain(late,.45);
  shift(late,1);
  assert.match(strain(late,1),/Aucune corde/);
  assert.equal(dynamics(late),undefined);
});

test("a reach takes time, carries momentum through impact and damps on the new supports", () => {
  const s = release(0);
  strain(s,.5);
  const body = dynamics(s);
  reachBack(s);
  strain(s,.05);
  assert.equal(body.load.forces.lh.load,0);
  for (let i=0; body.loose && i<40; i++) strain(s,step);
  assert.equal(body.loose,null);
  assert.ok(body.load.forces.lh.load > 0);
  assert.ok(norm(body.velocity) > .04 && norm(body.spin) > .1);
  const angle = body.angle.z;
  strain(s,.35);
  assert.ok(body.angle.z < angle && body.spin.z < 0);
  strain(s,1.6);
  assert.ok(norm(body.offset) < .01 && norm(body.angle) < .02);
  assert.equal(s.moves,0);
});

test("the same stable fourth contact brakes an early swing and fails to arrest a late one", () => {
  for (const duration of [.4,.55]) {
    const s = ascent(david);
    shift(s,-1);
    const {stance} = probe(s,"lh","p6");
    const air = equilibrium({...s,...stance},"lh");
    assert.equal(strain(s,duration,air),undefined);
    const { velocity, spin } = dynamics(s);
    assert.equal(placeLimb(s,"lh","p6"),undefined);
    assert.equal(dynamics(s).velocity,velocity);
    assert.equal(dynamics(s).spin,spin);
    assert.ok(equilibrium(s).margin > 0);
    strain(s,1.8);
    assert.equal(s.falls,duration === .4 ? 0 : 1);
  }
});

test("partial unloading does not consume flight time or exceed the tested grip", () => {
  const s = ascent(david);
  const trial = transfer(s,"lh",null,null,.32);
  strain(s,.32,trial);
  assert.equal(dynamics(s).elapsed,0);
  assert.ok(dynamics(s).load.forces.lh.load <= trial.forces.lh.bound + 1e-8);
  strain(s,.1,equilibrium(s,"lh"));
  close(dynamics(s).elapsed,.1);
  assert.equal(placeLimb(s,"lh","p6"),undefined);
  assert.equal(dynamics(s).elapsed,0);
});

test("a failed reach returns to the clipped stance without carrying a second impulse", () => {
  const s = ascent(david);
  assert.equal(putAnchor(s,{x:.38,z:1}),undefined);
  assert.equal(clip(s,s.anchors[0]),undefined);
  shift(s,-1);
  letGo(s,"lh");
  strain(s,.45);
  reachBack(s);
  assert.match(strain(s,1),/retenu/);
  assert.equal(s.shift,0);
  assert.equal(dynamics(s),undefined);
  assert.equal(strain(s,2),undefined);
  assert.equal(s.falls,1);
});

test("dangling does not prepay the flight to a new hold", () => {
  const s = release(1);
  strain(s,1.3);
  const body = dynamics(s);
  const before = body.offset;
  assert.equal(body.elapsed,0);
  assert.equal(placeLimb(s,"lh","p6"),undefined);
  assert.notEqual(body.offset,before);
  assert.equal(body.loose,null);
  assert.equal(s.contacts.lh.id,"p6");
  assert.equal(strain(s,1),undefined);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { sites } from "./climbing/sites.js";
import { dynamics, letGo } from "./climbing/dynamics.js";
import { defaultGear } from "./climbing/gear.js";
import { pump, reel, ropeSlack, ropeTension } from "./climbing/rope.js";
import { ascent, bivouac, clip, descend, dropOnRope, equipment, graspRopeHold,
  handleBag, placeLimb, putAnchor, resumeAscent, ropeOptions, saveAscent, strain } from "./climbing/wall-engine.js";

const david = sites.find(site => site.id === "zirben-david");
const spur = sites.find(site => site.id === "eperon");
const climb = (s, from, to) => {
  for (const { limb, holdId } of s.route.line.slice(from,to)) {
    assert.equal(placeLimb(s,limb,holdId),undefined);
  }
};
const wait = (s, seconds) => {
  for (let i=0; i<Math.round(seconds*120); i++) strain(s,1/120);
};
function launch(route = david, at = 16, until = 22, dx = -.38, dz = .50, gear) {
  const s = ascent(route,gear);
  climb(s,0,at);
  assert.equal(putAnchor(s,{ x:s.hip.x+dx, z:s.hip.z+dz }),undefined);
  assert.equal(clip(s,s.anchors[0]),undefined);
  climb(s,at,until);
  strain(s,1.5);
  return s;
}

test("the strand is unilateral, dissipative and more compliant at greater paid length", () => {
  assert.equal(ropeTension(2,1.99,10,80),0);
  assert.equal(ropeTension(2,2,10,80),0);
  const force = ropeTension(2,2.1,0,80);
  assert.ok(ropeTension(2,2.1,2,80) > force);
  assert.ok(ropeTension(2,2.1,-2,80) < force);
  assert.equal(ropeTension(2,2.1,-12,80),0);
  assert.ok(ropeTension(4,4.1,0,80) < force);
});

test("a real balance failure enters flight without teleporting to a checkpoint", () => {
  const s = launch(david,9,20,0,.44);
  const start = s.hip.z;
  assert.equal(putAnchor(s,{x:s.hip.x,z:s.hip.z+.2}),undefined);
  letGo(s,"lh");
  let velocity;
  for (let i=0; i<180 && !s.rope; i++) {
    velocity = dynamics(s).velocity;
    strain(s,1/120);
  }
  assert.equal(s.falls,1);
  assert.ok(Math.abs(s.rope.hip.z-start) < .24);
  assert.ok(Math.abs(s.rope.velocity.z-velocity.z) < .12);
  assert.equal(s.rope.anchor.z,s.anchors[0].z-.16);
  assert.equal(s.anchors[1].clipped,false);
  assert.ok(ropeSlack(s.route,s.rope) > 0);
  assert.equal(s.rope.tension,0);
  assert.deepEqual(s.rope.grips,{});
  assert.equal(dynamics(s),undefined);
  wait(s,2);
  assert.ok(s.rope.lowest < s.rope.anchor.z);
  assert.ok(s.rope.peak > s.rope.mass*9.81);
  assert.equal(s.falls,1);
});

test("the last clipped point arrests the fall progressively, with identical swing at 30, 60 and 120 fps", () => {
  function run(fps) {
    const s = launch();
    dropOnRope(s);
    const r = s.rope;
    const samples = [];
    for (let i=1;i<=5*fps;i++) {
      strain(s,1/fps);
      if (i%(fps/10) === 0) samples.push([r.hip.x,r.hip.z,r.velocity.x,r.velocity.z,r.tension]);
    }
    assert.equal(samples[2][4],0);
    assert.ok(samples[2][3] < -2.7);
    assert.ok(r.peak > 3000 && r.peak < 7800);
    assert.ok(r.start-r.lowest > 1.65 && r.start-r.lowest < 2.2);
    assert.ok(samples.some(([x]) => x < r.anchor.x-.25));
    assert.ok(samples.slice(16).some(([x]) => x > r.anchor.x+.25));
    assert.ok(samples.some(([,z,,vz]) => vz > .5 && z < r.anchor.z));
    assert.ok(s.hanging && !r.ground);
    return samples;
  }
  assert.deepEqual(run(30),run(60));
  assert.deepEqual(run(120),run(60));
});

test("equipment mass, winding and deliberate lateral impulses affect the motion", () => {
  const heavy = launch(), light = launch(david,16,22,-.38,.50,{ ...defaultGear,sleep:"none" });
  for (const s of [heavy,light]) {
    dropOnRope(s);
    wait(s,2);
  }
  assert.ok(heavy.rope.mass > light.rope.mass);
  assert.ok(heavy.rope.peak > light.rope.peak);
  const r = heavy.rope, speed = r.velocity.x, length = r.length;
  pump(r,-1);
  assert.ok(r.velocity.x < speed);
  reel(r,-.38);
  assert.equal(r.length,length);
  wait(heavy,.25);
  assert.ok(r.length < length && r.length > r.desired);
  wait(heavy,1);
  assert.ok(Math.abs(r.length-(length-.38)) < 1e-7);
  reel(r,.38);
  wait(heavy,1);
  assert.ok(Math.abs(r.length-length) < 1e-7);
});

test("a high-speed or unreachable catch fails and leaves the line attached", () => {
  const s = launch();
  dropOnRope(s);
  assert.deepEqual(ropeOptions(s,"lh"),[]);
  wait(s,.625);
  const target = ropeOptions(s,"lh")[0];
  assert.ok(target);
  assert.match(graspRopeHold(s,"lh",target.id),/vitesse/);
  assert.match(placeLimb(s,"rh",david.holds.at(-1).id),/portée/);
  assert.deepEqual(s.rope.grips,{});
  assert.equal(descend(s),false);
  assert.ok(clip(s,s.anchors[0]));
  assert.ok(handleBag(s));
  assert.ok(bivouac(s,8));
  assert.ok(equipment(s).clipped);
});

test("losing a first grip under momentum resumes the swing under the upper quickdraw", () => {
  const s = launch(david,9,16,0,.4);
  assert.equal(putAnchor(s,{ x:s.hip.x-.38, z:s.hip.z+.50 }),undefined);
  const upper = s.anchors[1];
  assert.equal(clip(s,upper),undefined);
  climb(s,16,22);
  wait(s,1.5);
  dropOnRope(s);
  const r = s.rope;
  assert.equal(r.anchor.x,upper.x);
  assert.equal(r.anchor.z,upper.z-.16);
  wait(s,80/120);
  assert.equal(graspRopeHold(s,"lh","p8"),undefined);
  assert.equal(r.grips.lh.id,"p8");
  let event;
  for (let i=0;i<360 && !event;i++) {
    const length = r.length;
    event = strain(s,1/120);
    assert.ok(Math.abs(length-r.length) <= .88/120+1e-8);
  }
  assert.match(event,/prise a lâché/);
  assert.equal(s.rope,r);
  assert.deepEqual(r.grips,{});
  assert.equal(s.falls,1);
  assert.ok(s.anchors.every(a => a.clipped));
  wait(s,4);
  assert.ok(ropeOptions(s,"lh").some(p => !graspRopeHold(s,"lh",p.id)));
  wait(s,2);
  assert.equal(s.rope,undefined);
  assert.equal(equipment(s).clipped,upper);
});

test("all seven routes allow a new hold, transfer through partial support and downclimbing", () => {
  const cases = [[4,"lh","s19"],[4,"lh","s30"],[4,"lh","s41"],[13,"rh","p11"],
    [12,"lh","p12"],[12,"lh","p12"],[11,"lh","p12"]];
  for (const [i,[at,key,id]] of cases.entries()) {
    const s = launch(sites[i],at,at,0,.44);
    dropOnRope(s);
    wait(s,4);
    assert.notEqual(s.contacts[key].id,id);
    assert.equal(graspRopeHold(s,key,id),undefined,s.route.name);
    assert.deepEqual(Object.keys(s.rope.grips),[key]);
    assert.equal(s.rope.grips[key].id,id);
    wait(s,.24);
    assert.ok(s.rope);
    wait(s,2);
    assert.equal(s.rope,undefined,s.route.name);
    assert.equal(s.contacts[key].id,id);
    assert.ok(s.anchors[0].clipped);
    assert.equal(s.falls,1);
    while (descend(s)) {}
    assert.equal(s.trail.length,0);
  }
});

test("a second flight below the same high clip preserves the lower route on reload", t => {
  const old = Object.getOwnPropertyDescriptor(globalThis,"localStorage");
  t.after(() => old ? Object.defineProperty(globalThis,"localStorage",old) : delete globalThis.localStorage);
  let data;
  Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
    setItem:(_,json)=>{data=json;},getItem:()=>data,
  }});
  const s = launch(spur,32,67,0,.44);
  dropOnRope(s);
  wait(s,4);
  assert.ok(s.rope.ground && s.rope.hip.z > 0);
  assert.equal(graspRopeHold(s,"lh","p4"),undefined);
  wait(s,2);
  assert.ok(!s.rope && equipment(s).clipped);
  climb(s,0,22);
  wait(s,1);
  dropOnRope(s);
  wait(s,4);
  assert.ok(s.trail.length > 0 && s.rope.hip.z < s.rope.anchor.z);
  reel(s.rope,-.15);
  assert.ok(saveAscent(s,"test"));
  const resumed = resumeAscent(spur,"test");
  assert.deepEqual(resumed.rope.hip,s.rope.hip);
  assert.deepEqual(resumed.rope.velocity,s.rope.velocity);
  assert.equal(resumed.rope.desired,s.rope.desired);
  wait(resumed,2);
  assert.ok(ropeOptions(resumed,"lh").some(p => !graspRopeHold(resumed,"lh",p.id)));
  wait(resumed,2);
  assert.ok(!resumed.rope && !resumed.hanging);
  assert.ok(saveAscent(resumed,"test"));
  assert.deepEqual(resumeAscent(spur,"test").contacts,resumed.contacts);
  const invalid = JSON.parse(data);
  invalid.hanging = true;
  invalid.rope = { ...s.rope, length:-5 };
  data = JSON.stringify(invalid);
  assert.equal(resumeAscent(spur,"test").moves,0);
});

test("recovering onto the final lip completes the route", () => {
  const s = launch(david,38,38,0,.44);
  dropOnRope(s);
  wait(s,4);
  reel(s.rope,.28-s.rope.length);
  wait(s,3);
  assert.equal(graspRopeHold(s,"rh","p25"),undefined);
  wait(s,2);
  assert.equal(s.status,"won");
});

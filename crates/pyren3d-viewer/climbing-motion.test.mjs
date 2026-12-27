import { test } from "node:test";
import assert from "node:assert/strict";
import { createMotion } from "./climbing/motion.js";
import { daylight } from "./climbing/lighting.js";
import { equilibrium } from "./climbing/balance.js";
import { probe, shift } from "./climbing/engine.js";
import { sites } from "./climbing/sites.js";
import { ascent, placeLimb } from "./climbing/wall-engine.js";

const route = name => sites.find(r => r.id === "zirben-" + name);
const goals = s => ({ hip: s.hip, ...s.contacts });
const gap = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
const point = p => ({ x: p.x, y: p.y, z: p.z });

test("the nape stays clear of both shoulders on all surveyed pitches", () => {
  for (const name of ["david", "heidi", "klupa"]) {
    const s = ascent(route(name)), sample = createMotion();
    for (const step of s.route.line) {
      const rig = sample(goals(s), s, { balance: equilibrium(s) }, 0, 0);
      for (const side of rig.limbs) {
        assert.ok(rig.head.z - side.shoulder.z > .18);
        assert.ok(side.knee.y < 0 && side.elbow.y < 0);
      }
      assert.equal(placeLimb(s, step.limb, step.holdId), undefined);
    }
  }
});

test("weight transfers pivot about planted contacts at different refresh rates", () => {
  function transfer(fps) {
    const s = ascent(route("david")), sample = createMotion();
    const before = sample(goals(s), s, {}, 0, 0);
    shift(s, 1, .7);
    const input = { dragging: true, limb: "hip", balance: equilibrium(s) };
    let frame;
    for (let i = 1; i <= fps / 10; ++i) {
      frame = sample(goals(s), s, input, 1/fps, i/fps);
      for (const key of ["lh", "rh", "lf", "rf"]) assert.deepEqual(frame.pose[key], point(s.contacts[key]));
      for (let j = 0; j < 2; j++) {
        assert.deepEqual(frame.limbs[j].toe, before.limbs[j].toe);
        assert.deepEqual(frame.limbs[j].grip, before.limbs[j].grip);
      }
    }
    assert.ok(frame.pose.hip.x > before.pose.hip.x && frame.pose.hip.x < s.hip.x);
    return frame.pose.hip;
  }
  assert.ok(gap(transfer(30), transfer(60)) < 1e-8);
  assert.ok(gap(transfer(60), transfer(120)) < 1e-8);
});

test("a high step eases the torso into the new stance and the shoe rolls progressively", () => {
  const s = ascent(route("heidi")), sample = createMotion();
  for (const {limb, holdId} of s.route.line.slice(0,23)) placeLimb(s,limb,holdId);
  const old = sample(goals(s), s, {}, 0, 0);
  const contact = probe(s, "rf", "p13"), preview = { ...s, ...contact.stance };
  const input = { limb: "rf", dragging: true, contact, balance: equilibrium(preview, "rf") };
  assert.ok(gap(old.pose.hip, preview.hip) > .4);
  let frame = old;
  for (let i = 1; i <= 45; ++i) {
    const prev = frame;
    frame = sample(goals(preview), preview, input, 1/60, i/60);
    assert.ok(gap(prev.head, frame.head) < .05);
    assert.ok(Math.abs(frame.limbs[1].roll - prev.limbs[1].roll) < .16);
  }
  assert.ok(gap(frame.pose.hip, preview.hip) < .001);
  assert.deepEqual(old.pose.hip, s.hip);
  // Motion history must not leak into a new ascent or a reduced-motion frame.
  const instant = sample(goals(s), s, {reducedMotion:true}, 1/60, 0);
  assert.deepEqual(instant, old);
});

test("a wrist crossing its own shoulder does not invert the elbow", () => {
  const s = ascent(route("heidi")), sample = createMotion();
  for (const {limb, holdId} of s.route.line.slice(0,26)) placeLimb(s,limb,holdId);
  const end = probe(s, "rh", "p19").target;
  const start = s.contacts.rh;
  let previous = sample(goals(s), s, {balance: equilibrium(s)}, 0, 0);
  for (let i = 1; i <= 32; ++i) {
    const u = i/34;
    const hand = { x: start.x + (end.x-start.x)*u + .042*Math.sin(Math.PI*u), y: -.1,
      z: start.z + (end.z-start.z)*u + .025*Math.sin(Math.PI*u) };
    const input = {limb:"rh", dragging:true, pointer:hand, balance:equilibrium(s, "rh", hand)};
    const next = sample({...goals(s), rh:hand},s,input,1/60,i/60);
    assert.ok(gap(previous.limbs[1].elbow, next.limbs[1].elbow) < .085);
    previous = next;
  }
});

test("the sun fades at twilight and overcast skies soften shadows", () => {
  const at = hour => daylight({hour});
  assert.ok(at(7).gold > at(13).gold && at(13).y > at(7).y);
  assert.ok(at(19.9).darkness < at(20).darkness && at(20).darkness < at(20.1).darkness);
  assert.equal(at(22).density, 0);
  assert.equal(at(2).darkness, 1);
  assert.equal(daylight({hour:13,sleeping:true}).darkness, 1);
  assert.ok(daylight({hour:13,surface:{severity:1}}).density < at(13).density);
});

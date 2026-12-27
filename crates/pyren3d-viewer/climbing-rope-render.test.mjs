import { test } from "node:test";
import assert from "node:assert/strict";
import { ropeCurve, ropePass, ropeSteps } from "./climbing/climber.js";
import { releaseRope } from "./climbing/rope.js";
import { sites } from "./climbing/sites.js";
import { ascent } from "./climbing/wall-engine.js";

const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
const length = line => line.slice(1).reduce((total, p, i) => total + distance(line[i], p), 0);
const route = sites.find(site => site.id === "zirben-david");

test("the hanging lead uses the solver's lower gate and free length on a sloping scan", () => {
  const state = ascent(route);
  const pin = { x: .10, z: 3.5 };
  const gate = ropePass(pin);
  for (const x of [-1.2, 0, 1.2]) {
    state.hip = { x, y: -.42, z: 2.2 };
    const rope = releaseRope(state, pin);
    assert.deepEqual(gate, rope.anchor);
    const tie = { x, y: -.58, z: 2.29 };
    const line = ropeCurve(gate, tie, { route, rope });
    assert.equal(line.length, ropeSteps + 1);
    assert.deepEqual(line[0], gate);
    assert.deepEqual(line.at(-1), tie);
    // The true rig's tie-in can be displaced from the physics proxy.
    // Preserve the spare length measured by the solver, not that offset.
    assert.ok(Math.abs(length(line) - distance(gate, tie) - .14) < .001);
    rope.tension = 850;
    const caught = ropeCurve(gate, tie, { route, rope });
    assert.ok(Math.abs(length(caught) - distance(gate, tie)) < 1e-6);
  }
});

test("gravity sags a slack strand below the chord and does not change its endpoints", () => {
  const a = Object.freeze({ x: -.5, y: -.2, z: 3 });
  const b = Object.freeze({ x: .5, y: -.2, z: 3 });
  const lead = ropeCurve(a, b);
  const paid = ropeCurve(a, b, undefined, false);
  assert.ok(Math.abs(length(lead) - 1.14) < .001);
  assert.ok(Math.abs(length(paid) - 1.014) < .001);
  const middle = lead[ropeSteps / 2];
  assert.ok(Math.abs(middle.x) < 1e-6);
  assert.ok(middle.z < 2.80 && middle.z < paid[ropeSteps / 2].z);
  for (const p of lead) assert.equal(p.y, a.y);
});

test("a vertical strand keeps its bight at the gate even on a very long pitch", () => {
  const a = { x: 0, y: -.07, z: 1 };
  for (const dz of [0, .1, -3, 5, 867]) {
    const b = { ...a, z: a.z + dz };
    const line = ropeCurve(a, b);
    assert.ok(Math.abs(length(line) - Math.abs(dz) - .14) < .004);
    const low = Math.min(...line.map(p => p.z));
    assert.ok(Math.abs(low - Math.min(a.z, b.z) + .07) < .001);
  }
});

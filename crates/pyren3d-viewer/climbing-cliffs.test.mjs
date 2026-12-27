import { test } from "node:test";
import assert from "node:assert/strict";
import { cliffs } from "./climbing/cliffs.js";
import { move, options, start } from "./climbing/engine.js";
import { ascent, bivouac, placeLimb, strain } from "./climbing/wall-engine.js";

test("the three big walls have distinct, separated holds ordered by height", () => {
  assert.deepEqual(cliffs.map(route => route.top), [180, 360, 720]);
  for (const { big, holds, top, ledges } of cliffs) {
    assert.ok(big);
    assert.equal(new Set(holds.map(p => p.id)).size, holds.length);
    assert.ok(ledges[0] >= 4 && ledges[0] <= 6, "first bivouac near the base");
    assert.ok(ledges.every((z, i) => z > (ledges[i - 1] ?? 0) && z < top));
    for (const [i, p] of holds.entries()) {
      assert.ok(Math.abs(p.x) <= .94 && p.z >= (holds[i - 1]?.z ?? 0) && p.z <= top);
      for (let j = i - 1; j >= 0 && p.z - holds[j].z < .4; j--) {
        assert.ok(Math.hypot(p.x - holds[j].x, p.z - holds[j].z) >= .4);
      }
    }
  }
});

function transfer(state, { limb, holdId }) {
  return placeLimb(state, limb, holdId) || strain(state, 2);
}

for (const route of cliffs) {
  test(route.name + " can be climbed with three-support transfers and ledge bivouacs", () => {
    let state = ascent(route), swaps = 0;
    const rests = new Set(route.ledges);
    for (let i = 0; i < route.line.length; i++) {
      const step = route.line[i];
      // A failed transfer unwinds the trail. Try it on a copy so the
      // alternate order starts from the same rested or fatigued stance.
      const trial = {
        ...state, contacts: { ...state.contacts }, fatigue: { ...state.fatigue }, trail: state.trail.slice(),
      };
      if (!transfer(trial, step)) {
        state = trial;
      } else {
        // Only exchange adjacent moves, budgeting one swap per started 100 m.
        swaps++;
        const next = route.line[i + 1];
        assert.ok(next && swaps <= Math.ceil(route.top / 100), `blocked at ${step.holdId}`);
        assert.equal(transfer(state, next), undefined, `moving ${next.limb} first to ${next.holdId}`);
        assert.equal(transfer(state, step), undefined, `retrying ${step.limb} to ${step.holdId}`);
        i++;
      }
      if (rests.delete(Math.min(state.contacts.lf.z, state.contacts.rf.z))) {
        assert.equal(bivouac(state, 8), undefined);
        state.sleeping = false;
      }
    }
    assert.equal(state.moves, route.line.length);
    assert.equal(state.falls, 0);
    assert.equal(state.status, "won");
  });

  test(route.name + " reaches the summit and allows downclimbing before topping out", () => {
    // Isolate reachability from the player's decisions to rest or bivouac.
    const state = start(route);
    const wayBack = [], reachable = new Set(Object.values(route.initial));
    const footholds = new Set();
    for (const { limb, holdId } of route.line.slice(0, -1)) {
      wayBack.push({ limb, holdId: state.contacts[limb].id });
      for (const p of options(state, limb)) reachable.add(p.id);
      state.fatigue = { lh: 0, rh: 0 };
      assert.equal(move(state, limb, holdId), undefined, `ascending with ${limb} to ${holdId}`);
      footholds.add(Math.min(state.contacts.lf.z, state.contacts.rf.z));
    }
    // Placing the second hand ends the game. Keep the preceding stance
    // available to check the reverse path all the way back to the pack.
    const summit = { ...state, fatigue: { lh: 0, rh: 0 } };
    const last = route.line.at(-1);
    assert.equal(move(summit, last.limb, last.holdId), undefined);
    assert.equal(summit.status, "won");
    reachable.add(last.holdId);
    assert.equal(reachable.size, route.holds.length, "each alternative is available along the main line");
    assert.ok(route.ledges.every(z => footholds.has(z)), "each ledge can be reached with both feet");
    for (const { limb, holdId } of wayBack.reverse()) {
      state.fatigue = { lh: 0, rh: 0 };
      assert.equal(move(state, limb, holdId), undefined, `descending with ${limb} to ${holdId}`);
    }
    assert.deepEqual(state.contacts, start(route).contacts);
  });
}

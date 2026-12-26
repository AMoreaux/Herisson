import { test } from "node:test";
import assert from "node:assert/strict";
import { hint, move, options, rest, routes, start, syncSurface, tick } from "./climbing/engine.js";
import { gripLoss, slippery, wallSurface } from "./climbing/grip.js";

const prairie = routes[0];
const dry = { precipMmH: 0, wet: false };
const damp = { precipMmH: 0, wet: true };
const rain = { precipMmH: 0.4 };
const downpour = { precipMmH: 3.5, wet: true };
const snow = { freshSnow: true };
const snowfall = { precipMmH: 1, snowing: true };

test("the surface follows the local phase, then the state of the rock after precipitation", () => {
  for (const [id, weather] of Object.entries({ dry, damp, rain, downpour, snow, snowfall })) {
    assert.equal(wallSurface(weather).id, id);
    assert.equal(wallSurface({ ...weather }), wallSurface(weather));
  }
  assert.equal(wallSurface({ label: "Neige", ...rain }).id, "rain");
  assert.equal(wallSurface({ ...downpour, snowing: true }).id, "snowfall");
  assert.equal(wallSurface({ label: "Pluie forte" }).id, "dry");
  assert.equal(wallSurface().id, "dry");
});

test("only the less secure holds are marked, all remain usable", () => {
  for (const kind of ["bac", "pince", "plat", "reglette"]) {
    const hold = { kind };
    assert.equal(slippery(wallSurface(dry), hold), false);
    assert.equal(gripLoss(wallSurface(dry), hold), 0);
    for (const weather of [damp, rain, downpour, snow, snowfall]) {
      const surface = wallSurface(weather);
      assert.equal(slippery(surface, hold), kind !== "bac");
      const loss = gripLoss(surface, hold);
      assert.ok(loss > 0 && loss < 1);
      if (kind !== "bac") assert.ok(loss > gripLoss(surface, { kind: "bac" }));
    }
  }
});

test("wet hands and feet require extra effort both on placement and at rest", () => {
  for (const [limb, id] of [["lh", "p6"], ["lf", "p2"]]) {
    // Keep the stance and the distance identical, change only the shape.
    function effort(kind, weather) {
      const route = structuredClone(prairie);
      route.holds.find(p => p.id === id).kind = kind;
      const state = start(route, 0.2, weather);
      assert.equal(move(state, limb, id), undefined);
      const placement = state.fatigue.lh;
      tick(state, 10);
      const hold = state.fatigue.lh - placement;
      const before = state.fatigue.lh;
      assert.equal(rest(state, "rh"), undefined);
      assert.equal(state.expeditionFatigue, 0.2);
      return { placement, hold, transfer: state.fatigue.lh - before };
    }
    const bac = effort("bac", downpour);
    const pinch = effort("pince", downpour);
    const normal = effort("bac", dry);
    for (const metric of ["placement", "hold", "transfer"]) {
      assert.ok(pinch[metric] > bac[metric] && bac[metric] > normal[metric], limb + " " + metric);
    }
  }
});

test("a shower changes the cached hint without moving the climber or resetting fatigue", () => {
  const state = start(prairie, 0.35);
  for (const limb of ["lh", "lf"]) {
    const next = hint(state);
    assert.equal(next.limb, limb);
    move(state, limb, next.holdId);
    tick(state, 3);
  }
  const suggested = hint(state);
  const kind = action => prairie.holds.find(p => p.id === action.holdId).kind;
  assert.equal(kind(suggested), "pince");
  const before = structuredClone(state);
  assert.equal(syncSurface(state, downpour), true);
  assert.equal(kind(hint(state)), "bac");
  assert.ok(options(state, suggested.limb).some(p => p.id === suggested.holdId));
  assert.equal(syncSurface(state, null), false);
  assert.equal(syncSurface(state, downpour), false);
  assert.ok(move(state, "lh", "p33"));
  assert.equal(syncSurface(state, dry), true);
  assert.deepEqual(hint(state), suggested);
  assert.deepEqual(state, before);
});

test("the same dry sequence remains possible and costs progressively more as grip decreases", () => {
  const attempts = [undefined, dry, damp, rain, snow, downpour, snowfall].map(w => start(prairie, 0, w));
  const practice = attempts[0];
  while (practice.status === "playing" && practice.moves < 80) {
    const { limb, holdId } = hint(practice);
    for (const state of attempts) {
      assert.equal(move(state, limb, holdId), undefined);
      tick(state, 3);
    }
  }
  assert.deepEqual(practice, attempts[1]);
  for (const state of attempts) {
    assert.equal(state.status, "won");
    assert.equal(syncSurface(state, damp), false);
  }
  for (const arm of ["lh", "rh"]) {
    const effort = attempts.map(s => s.fatigue[arm]);
    assert.deepEqual(effort, [...effort].sort((a, b) => a - b));
    assert.ok(effort[5] > effort[1]);
  }
});

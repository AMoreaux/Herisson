import { test } from "node:test";
import assert from "node:assert/strict";
import { sites } from "./climbing/sites.js";
import { overhang, tick } from "./climbing/engine.js";
import { ascent, descend, descentToBag, equipment, handleBag, placeLimb, resumeAscent,
  saveAscent, suggestion } from "./climbing/wall-engine.js";

const ids = ["zirben-david", "zirben-heidi", "zirben-klupa"];

test("the scanned depth profile changes arm strain for the same pose and load", () => {
  const route = routeFor(ids[0]);
  function effort(slope) {
    const line = [[.5, 1, 0], [.5, 0, -slope * route.top]];
    const s = ascent({ ...route, scan: { ...route.scan, line } });
    s.moves = 1;
    tick(s, 30);
    return s.fatigue.lh;
  }
  const vertical = effort(0);
  assert.ok(effort(-.3) < vertical && effort(.3) > vertical);
  assert.ok(Number.isFinite(effort(1)) && effort(-1) > 0);
  const angles = route.scan.line.map((_, i) => overhang(route, i * .1));
  assert.ok(Math.min(...angles) < 0 && Math.max(...angles) > 0);
});

function routeFor(id) {
  const found = sites.filter(route => route.id === id);
  assert.equal(found.length, 1, `expected a unique route for ${id}`);
  return found[0];
}

function followHint(s, step) {
  const next = suggestion(s);
  assert.ok(next, `missing hint on ${s.route.id} at ${s.height} m`);
  assert.equal(next.limb, step.limb);
  assert.equal(next.target.id, step.holdId);
  assert.equal(placeLimb(s, next.limb, next.target.id), undefined);
}

for (const id of ids) {
  test(id + " has a bottom-to-top scan and a continuous line of reachable holds", () => {
    const route = routeFor(id);
    const { scan, holds, initial, line, top } = route;
    assert.ok(route.big && top > 0);
    assert.equal(scan.src, `assets/climbing/${id}.webp`);
    assert.ok(scan.width > 0 && scan.height > 0 && scan.line.length >= 2);
    const span = (scan.line[0][1] - scan.line.at(-1)[1]) * scan.height;
    assert.ok(Math.abs(span - top) < .01, "the vertical image scale matches the climb");
    for (const [i, point] of scan.line.entries()) {
      const [x, y, depth] = point;
      assert.ok(Number.isFinite(depth) && x >= 0 && x <= 1 && y >= 0 && y <= 1);
      if (i) assert.ok(y < scan.line[i - 1][1], "the panorama must map height unambiguously");
    }
    const contacts = new Set(holds.map(p => p.id));
    assert.equal(contacts.size, holds.length);
    assert.equal(new Set(Object.values(initial)).size, 4);
    assert.ok(Object.values(initial).every(key => contacts.has(key)));
    for (const [i, p] of holds.entries()) {
      assert.ok([p.x, p.y, p.z, p.slope].every(Number.isFinite));
      assert.ok(p.z >= (holds[i - 1]?.z ?? 0) && p.z <= top);
      for (let j = i - 1; j >= 0 && p.z - holds[j].z < .4; j--) {
        const primary = p.id.startsWith("p") && holds[j].id.startsWith("p");
        const separation = primary ? .4 : .16;
        assert.ok(Math.hypot(p.x - holds[j].x, p.z - holds[j].z) >= separation - 1e-9, "separate touch targets");
      }
    }
    const s = ascent(route);
    for (const step of line) followHint(s, step);
    assert.equal(s.status, "won");
    assert.equal(s.falls, 0);
    assert.equal(s.height, top);
  });
}

test("each Zirbenwald save restores its own way back to the pack", t => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) },
  });

  // Save all three routes under one account before reopening the first.
  const attempts = ids.map(id => {
    const s = ascent(routeFor(id));
    assert.equal(handleBag(s), undefined);
    for (const step of s.route.line.slice(0, -1)) followHint(s, step);
    assert.equal(equipment(s).hasBag, false);
    assert.ok(saveAscent(s, "climber"));
    return s;
  });
  for (const attempt of attempts) {
    const s = resumeAscent(attempt.route, "climber");
    assert.deepEqual(s, attempt);
    assert.equal(descentToBag(s), 0);
    while (s.trail.length) assert.ok(descend(s));
    assert.deepEqual(s.contacts, ascent(s.route).contacts);
    assert.equal(handleBag(s), undefined);
    assert.equal(s.bag, null);
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { elcap } from "./climbing/elcap-data.js";
import { elCapitan } from "./climbing/elcap.js";
import { options } from "./climbing/engine.js";
import { ascent, bivouac, equipment, placeLimb, strain, suggestion } from "./climbing/wall-engine.js";

const route = elCapitan(elcap);

test("El Capitan follows the measured traverse and places rests from changes of depth", () => {
  assert.equal(route.id, "elcap");
  assert.equal(route.top, 868);
  assert.equal(route.scan.src, "assets/climbing/elcap.webp");
  assert.equal(route.scan.line.length, route.top + 1);
  for (const [x, y, d] of route.scan.line) {
    assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1 && Number.isFinite(d));
  }
  assert.deepEqual(elCapitan(elcap), route);
  const vertical = elCapitan({ ...elcap, line: elcap.line.map(([, y, d]) => [.5, y, d]) });
  const flat = elCapitan({ ...elcap, line: elcap.line.map(([x, y]) => [x, y, 0]) });
  assert.ok(route.holds.some((p, i) => p.x !== vertical.holds[i].x));
  assert.notDeepEqual(route.ledges, flat.ledges);
  assert.ok(route.ledges[0] >= 4 && route.ledges[0] <= 6);
  for (const [i, p] of route.holds.entries()) {
    assert.ok(Math.abs(p.x) <= .94 && p.z >= (route.holds[i - 1]?.z ?? 0) && p.z <= route.top);
    for (let j = i - 1; j >= 0 && p.z - route.holds[j].z < .4; j--) {
      const other = route.holds[j];
      assert.ok(Math.hypot(p.x - other.x, p.z - other.z) >= .4, "separate touch targets");
    }
  }
});

test("hints reach the summit of El Capitan with the starting kit and ledge bivouacs", () => {
  const s = ascent(route);
  const reachable = new Set(Object.values(route.initial));
  const rests = new Set();
  for (const step of route.line) {
    const next = suggestion(s);
    assert.ok(next, `missing hint at ${s.height} m`);
    const { limb, target } = next;
    assert.equal(limb, step.limb);
    assert.equal(target.id, step.holdId);
    for (const p of options(s, limb)) reachable.add(p.id);
    assert.equal(placeLimb(s, limb, target.id), undefined);
    assert.equal(strain(s, 2), undefined);
    const feet = Math.min(s.contacts.lf.z, s.contacts.rf.z);
    if (route.ledges.includes(feet) && !rests.has(feet)) {
      assert.ok(equipment(s).canSleep);
      assert.equal(bivouac(s, 8), undefined);
      s.sleeping = false;
      rests.add(feet);
    }
  }
  assert.equal(reachable.size, route.holds.length);
  assert.equal(rests.size, route.ledges.length);
  assert.equal(s.falls, 0);
  assert.equal(s.status, "won");
});

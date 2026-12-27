import assert from "node:assert/strict";
import { test } from "node:test";
import { extraHolds, hasRock, surfaceAt } from "./climbing/contact.js";
import { sites } from "./climbing/sites.js";

function contact(route, hold, measured) {
  const result = surfaceAt(route, hold);
  const { normal: n, roughness, ledge, depth, localDepth } = result;
  assert.equal(result.measured, measured);
  assert.ok(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-8 && n.y < 0);
  assert.ok(roughness >= 0 && roughness <= 1 && ledge >= 0 && ledge <= 1);
  assert.ok(Number.isFinite(depth) && Math.abs(localDepth) <= .127);
  return result;
}

// Known missing cells inside the photographed sections, in local metres.
for (const [name, x, z] of [["david", .47, 6.68], ["heidi", .56, 7.39], ["klupa", -.9, .3]]) {
  const route = sites.find(s => s.id === "zirben-" + name);
  test(name + " rejects anchors on holes, but retains nearby rock", () => {
    assert.equal(hasRock(route, x, z), false);
    assert.equal(hasRock(route, 0, z), true);
    for (const [u, v] of [[5, 1], [-5, 1], [0, -2], [0, route.top + 2], [NaN, 1]]) {
      assert.equal(hasRock(route, u, v), false);
    }
  });

  test(name + " secondary contacts occupy real, separated, positive edges", () => {
    const extra = extraHolds(route);
    const primary = route.holds.filter(h => h.id.startsWith("p"));
    assert.deepEqual(extra, route.holds.filter(h => h.id.startsWith("s")));
    assert.ok(extra.length > 100 && extra.some(h => h.x <= -.8) && extra.some(h => h.x >= .8));
    for (const h of primary) {
      assert.ok(hasRock(route, h.x, h.z));
      contact(route, h, true);
    }
    const used = [...primary];
    for (const [i, h] of extra.entries()) {
      assert.equal(h.id, "s" + i);
      assert.ok(Math.abs(h.x) <= .95 && h.z >= (extra[i - 1]?.z ?? 0) && h.z < route.top);
      assert.ok(h.y < 0 && Math.abs(h.slope) <= .55);
      assert.ok(["reglette", "plat", "pince", "bac"].includes(h.kind));
      assert.ok(hasRock(route, h.x, h.z));
      assert.ok(contact(route, h, true).ledge >= .1);
      assert.ok(used.every(p => Math.hypot(p.x - h.x, p.z - h.z) >= .16 - 1e-8));
      used.push(h);
    }
  });
}

test("David distinguishes a measured overhang from the top of a ledge", () => {
  const david = sites.find(s => s.id === "zirben-david");
  const point = id => david.holds.find(h => h.id === id);
  const start = surfaceAt(david, point("p0"));
  const ledge = surfaceAt(david, point("p15"));
  assert.equal(start.depth, -15.391);
  assert.equal(ledge.depth, -16.228);
  assert.ok(start.normal.z < 0 && ledge.normal.z > .8);
  assert.ok(ledge.ledge > start.ledge && ledge.localDepth < 0);
  assert.deepEqual(ledge, surfaceAt(david, { ...point("p15"), kind: "plat", slope: 0 }));
});

test("El Capitan pairs each generated lip with a metric plane from the survey", () => {
  const route = sites.find(s => s.id === "elcap");
  assert.deepEqual(extraHolds(route), []);
  for (const hold of route.holds) {
    const { depth } = contact(route, hold, false);
    const nearest = route.scan.line[Math.round(hold.z)][2];
    assert.ok(Math.abs(depth - nearest) < 1.5);
    assert.ok(hasRock(route, hold.x, hold.z));
  }
  const point = route.holds[0];
  const jug = surfaceAt(route, { ...point, kind: "bac" });
  const sloper = surfaceAt(route, { ...point, kind: "plat" });
  assert.equal(jug.depth, sloper.depth);
  assert.ok(jug.ledge > sloper.ledge && jug.normal.z > sloper.normal.z);
});

test("fictional routes derive the normal from the local lip and its slope", () => {
  const route = sites.find(s => s.id === "eperon");
  assert.deepEqual(extraHolds(route), []);
  assert.ok(hasRock(route, 0, 0));
  const a = contact(route, { kind: "reglette", y: -.04, slope: .2 }, false);
  const b = contact(route, { kind: "reglette", y: -.04, slope: -.2 }, false);
  assert.equal(a.depth, -.04);
  assert.equal(a.normal.x, -b.normal.x);
  assert.ok(a.normal.x < 0 && a.normal.z > 0);
});

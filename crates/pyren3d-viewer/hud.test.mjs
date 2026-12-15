import test from "node:test";
import assert from "node:assert/strict";
import { elapsed, remaining, upcoming } from "./hud.js";

test("the simulation timer keeps hours past midnight", () => {
  assert.equal(elapsed(65), "00:01:05");
  assert.equal(elapsed(27 * 3600 + 5), "27:00:05");
});

test("remaining ascent interpolates cumulative climbs and stays constant downhill", () => {
  const track = [
    [0, 1500, 0],
    [100, 1540, 40],
    [200, 1520, 40],
    [300, 1530, 50],
  ];
  assert.equal(remaining(track, 0), 50);
  assert.equal(remaining(track, 50), 30);
  assert.equal(remaining(track, 150), 10);
  assert.equal(remaining(track, 300), 0);
  assert.equal(remaining(track, 301), 0);
  assert.equal(remaining([], 10), 0);
});

test("upcoming opportunities are ordered along the route, including uncertain sources", () => {
  const points = {
    water: [
      { m: 10, potable: true },
      { m: 350, potable: false },
    ],
    huts: [{ m: 230, name: "Refuge" }],
  };
  const next = upcoming(points, 100);
  assert.deepEqual(
    next.map((e) => e.m),
    [230, 350],
  );
  assert.match(next[1].title, /inconnue/);
  assert.equal(upcoming(null, 0).length, 0);
  assert.equal(upcoming(points, 500).length, 0);
});

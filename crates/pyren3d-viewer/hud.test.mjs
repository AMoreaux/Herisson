import test from "node:test";
import assert from "node:assert/strict";
import { elapsed, remaining, upcoming, packRows } from "./hud.js";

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

test("worn and packed items retain their original indices and individual water levels", () => {
  const pack = {
    layers: [
      { name: "Polaire", index: 0, worn: false, g: 290, after: { state: "chaud" } },
      { name: "Veste", index: 1, worn: true, g: 210, after: { state: "froid", wet: true } },
    ],
    change: 30,
    gear: [{ name: "Makalu", key: "crampons", label: "Crampons", worn: false, g: 935 }],
    water: [0, 350].map((ml, i) => ({ name: "Flasque", number: i + 1, ml, max: 500, sip: 150 })),
    food: [{ name: "<gel>", qty: 2, g: 30 }],
  };
  const rows = packRows(pack, { crampons: { enabled: true, detail: "2 min" } });
  assert.ok(rows.indexOf("use:layer:1") < rows.indexOf("use:layer:0"));
  assert.match(rows, /Retirer · 30 s/);
  assert.match(rows, /effort accru/);
  assert.match(rows, /Chausser/);
  assert.match(rows, /use:water:0"[^>]+disabled/);
  assert.match(rows, /use:water:1"[^>]+>Boire 150 ml/);
  assert.match(rows, /&lt;gel&gt; × 2/);
  const paused = packRows({ ...pack, paused: true }, {});
  assert.equal((paused.match(/ disabled/g) || []).length, 6);
});

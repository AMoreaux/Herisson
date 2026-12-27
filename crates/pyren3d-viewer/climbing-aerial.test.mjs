import { test } from "node:test";
import assert from "node:assert/strict";
import { aerialFrame, dronePoint, stops, viewAt } from "./climbing/aerial.js";
import { sites } from "./climbing/sites.js";
import { elevations } from "./climbing/map-data.js";

test("the full wall, drone and regional map have distinct zoom intervals", () => {
  for (const [view, scale] of Object.entries(stops)) assert.equal(viewAt(scale), view);
  assert.equal(viewAt(.99), "drone");
  assert.equal(viewAt(.499), "atlas");
  assert.equal(viewAt(16), "wall");
});

test("the measured route projects to the Blender camera at the foot, middle and top", () => {
  const route = sites.find(r => r.id === "elcap");
  for (const [z, x, y] of [[0, .473220, .688197], [400, .499712, .499649], [868, .521824, .278559]]) {
    const [u, v] = dronePoint(route, z);
    assert.ok(Math.hypot(u - x, v - y) < .000001);
  }
  for (const [id, u, v] of [["zirben-david", .570265, .581073], ["zirben-heidi", .624743, .559424],
    ["zirben-klupa", .368354, .495680]]) {
    const [x, y] = dronePoint(sites.find(r => r.id === id), 0);
    assert.ok(Math.hypot(u - x, v - y) < .000001);
  }
});

test("all seven drone paths stay in frame and a tap selects the corresponding height", () => {
  for (const route of sites) {
    for (const [w, h] of [[320, 640], [390, 844], [844, 390], [1280, 800], [1920, 1080]]) {
      const frame = aerialFrame(route, w, h, stops.drone);
      for (const part of [0, .25, .5, .75, 1]) {
        const z = route.top * part, p = frame.point(z);
        assert.ok(p.x > 0 && p.x < w && p.y > 0 && p.y < h, route.id);
        assert.ok(Math.abs(frame.pick(p) - z) < .01, route.id + " " + z);
      }
      assert.equal(frame.pick({ x: 0, y: 0 }), null);
    }
  }
});

test("regional scale, sector and altitude labels use the same normalized map", () => {
  for (const route of sites) {
    const frame = aerialFrame(route, 390, 844, stops.atlas);
    assert.equal(frame.pick({ x: 195, y: 385 }), "drone");
    assert.equal(frame.pick({ x: 35, y: 500 }), null);
    assert.equal(frame.width / frame.height, 1.6);
    assert.ok(elevations[frame.key].length);
    for (const [u, v, z] of elevations[frame.key]) {
      assert.ok(u > 0 && u < 1 && v > 0 && v < 1);
      assert.equal(z % 10, 0);
    }
  }
});

test("a pinch tracks the terrain under the fingers and panning stops at the border", () => {
  const frame = aerialFrame(sites[0], 1280, 800, stops.atlas);
  const from = { x: 500, y: 404 }, to = { x: 573, y: 353 };
  const selected = [from.x / frame.width, from.y / frame.height];
  const after = aerialFrame(sites[0], 1280, 800, stops.atlas * 2, frame.move(from, to, 2));
  const p = after.project(selected);
  assert.ok(Math.hypot(p.x - to.x, p.y - to.y) < 1e-8);
  for (const dir of [-1, 1]) {
    const pan = after.move(from, { x: dir * 4000, y: dir * 4000 });
    const edge = aerialFrame(sites[0], 1280, 800, stops.atlas * 2, pan);
    assert.equal(edge.x, dir > 0 ? 0 : -1280);
    assert.equal(edge.y, dir > 0 ? 0 : -800);
  }
});

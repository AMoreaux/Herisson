import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { flightView, mountLaunchMap } from "./sports/wing-map.js";

test("the chart reads the same versioned terrain index as the offline viewer", () => {
  const source = file => readFileSync(new URL(file, import.meta.url), "utf8");
  const [index] = source("./startup.js").match(/tiles\/index\.json\?v=\d+/);
  assert.ok(source("./sports/wing-map.js").includes(index));
});

test("the chart keeps north up and both endpoints on screen as the flight closes in", () => {
  const sites = [
    [[2727, 1153], { x: 3170, y: 2365 }],
    [[3647, 2696], { x: 4506, y: 180 }],
    [[-769, 7161], { x: 3140, y: 6368 }],
  ];
  for (const [w, h] of [[1280, 800], [390, 844], [640, 360], [320, 480]]) {
    for (const [position, target] of sites) {
      for (const elapsedS of [0, 2, 5, 120]) {
        const { scale, project } = flightView({ position, elapsedS }, target, w, h);
        assert.ok(scale > 0);
        const [u, v] = project(...position);
        const [east, north] = project(target.x, target.y);
        assert.ok(Math.abs((east - u) / scale - (target.x - position[0])) < 1e-8);
        assert.ok(Math.abs((v - north) / scale - (target.y - position[1])) < 1e-8);
        for (const [x, y] of [[u, v], [east, north]]) {
          assert.ok(x > 12 && x < w - 12 && y > 12 && y < h - 12);
        }
      }
      const close = [target.x + 5, target.y - 5];
      assert.ok(flightView({ position: close, elapsedS: 90 }, target, w, h).scale >
        flightView({ position, elapsedS: 90 }, target, w, h).scale);
    }
  }
});

test("without a meadow the map follows the free-flight pilot", () => {
  const view = position => flightView({ position, elapsedS: 8 }, null, 1280, 720).project(...position);
  assert.deepEqual(view([100, 100, 1300]), view([200, 300, 1270]));
});

test("the Picada approach uses spare horizontal space before exposing an edge of the chart", () => {
  const { grid } = JSON.parse(readFileSync(new URL("./assets/home-routes.json", import.meta.url)));
  const { project } = flightView({ position: [3819, 2193], elapsedS: 39 },
    { x: 4506, y: 180 }, 640, 360, grid.size);
  assert.ok(project(grid.size / 2, 0)[0] >= 640);
  assert.ok(project(-grid.size / 2, 0)[0] <= 0);
});

async function picker(t) {
  const index = {
    root_size_m: 20000,
    projection: { center_lon_deg: 0, center_lat_deg: 0, meters_per_deg_lon: 1000, meters_per_deg_lat: 1000 },
    bounds_wgs84: { west: -9.0009, east: 9.0009, south: -10, north: 10 },
  };
  const mocks = {
    Image: class {},
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    fetch: async path => ({ json: async () => path.includes("index.json") ? index : { features: [] } }),
  };
  for (const [name, value] of Object.entries(mocks)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
    globalThis[name] = value;
  }
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 800, clientHeight: 640, style: {},
    getBoundingClientRect: () => ({ left: 35, top: 70 }),
    setAttribute() {}, setPointerCapture() {}, getContext() {},
  });
  const send = (type, x, y, id = 1, props = {}) => canvas.dispatchEvent(Object.assign(
    new Event(type, { cancelable: true }), { button: 0, clientX: x + 35, clientY: y + 70, pointerId: id }, props));
  const tap = (x, y) => { send("pointerdown", x, y); send("pointerup", x, y); };
  const key = (key, shiftKey = false) => send("keydown", 0, 0, 1, { key, shiftKey });
  const choices = [], points = [{ x: -1000, y: 0 }, { x: 1000, y: 0 }];
  const map = mountLaunchMap(canvas, choice => {
    choices.push(choice);
    map.update({ point: points[choice.site] ?? choice, points, heading: 90, blocked: choice.site == null });
  });
  map.update({ point: points[0], points, heading: 0, blocked: false });
  await new Promise(resolve => setImmediate(resolve));
  return { map, choices, send, tap, key };
}

test("a map tap chooses projected metres or a marked launch, arrows fine tune it", async t => {
  const { choices, tap, key, map } = await picker(t);
  tap(450, 220);
  key("ArrowUp");
  key("ArrowLeft", true);
  tap(567, 320);
  assert.deepEqual(choices, [{ x: 300, y: 600 }, { x: 300, y: 601 }, { x: 290, y: 601 }, { site: 1 }]);
  map.dispose();
  tap(400, 320);
  key("ArrowRight");
  assert.equal(choices.length, 4);
});

test("dragging and pinching move the terrain without selecting on release", async t => {
  const { choices, map, send, tap } = await picker(t);
  send("pointerdown", 400, 320);
  send("pointermove", 450, 370);
  send("pointerup", 450, 370);
  tap(400, 320);
  map.fit(); // Fit includes the new point, so the centre is now 150 m north.
  send("pointerdown", 350, 320, 1);
  send("pointerdown", 450, 320, 2);
  send("pointermove", 300, 320, 1);
  send("pointermove", 500, 320, 2);
  send("pointerup", 300, 320, 1);
  send("pointerup", 500, 320, 2);
  tap(450, 220);
  assert.deepEqual(choices, [{ x: -300, y: 300 }, { x: 150, y: 450 }]);
  map.dispose();
});

test("wheel zoom keeps its anchor, clicks and arrow keys respect the projected limits", async t => {
  const { choices, map, send, tap, key } = await picker(t);
  send("wheel", 470, 450, 1, { deltaY: -120, deltaMode: 0 });
  tap(470, 450);
  map.fit();
  map.zoom(.01);
  tap(0, 320);
  tap(400 + (9000.8 - 420) * .032, 320);
  key("ArrowRight");
  assert.deepEqual(choices, [{ x: 420, y: -780 }, { x: 9000, y: -780 }, { x: 9000, y: -780 }]);
  map.dispose();
});

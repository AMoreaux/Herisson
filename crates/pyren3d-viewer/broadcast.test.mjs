import test from "node:test";
import assert from "node:assert/strict";
import { broadcast, liveMotion, locate, replayAt } from "./broadcast.js";
import { comparison, sectorLeaders } from "./race-live.js";
test("camera clamps to the route and follows the projected course orientation", () => {
  const at = (m) =>
    locate(
      [
        [0, 1, 100],
        [10, 1, 120],
        [20, 1, 140],
      ],
      [0, 10, 20],
      m,
    );
  assert.equal(at(-1).x, 0);
  assert.deepEqual(at(5351), { x: 10, z: 1, alt: 120, heading: 90, cameraHeading: 90 });
  assert.equal(at(10750).alt, 140);
});
test("a hairpin turns progressively and the camera anticipates it earlier", () => {
  const at = (m) =>
    locate(
      [
        [0, 0, 0],
        [0, 10, 0],
        [0, 10, 0],
        [0, 0, 0],
      ],
      [0, 10, 10, 20],
      m,
      20,
    );
  assert.equal(at(10).z, 10);
  assert.equal(at(11).z, 9);
  assert.ok(at(8.5).cameraHeading > at(8.5).heading);
  let prev = at(7).heading;
  for (let i = 71; i <= 130; i++) {
    const next = at(i / 10).heading;
    assert.ok(next >= prev && next - prev < 7);
    prev = next;
  }
  assert.equal(prev, 180);
  const north = locate(
    [
      [1, 0, 0],
      [0, 10, 0],
      [1, 20, 0],
    ],
    [0, 10, 20],
    10,
    20,
  );
  assert.ok(north.heading < 2 && north.cameraHeading < 2);
});

test("server corrections change forward speed without jumping or reversing", () => {
  const row = { status: "running", m: 160, speed: 3.6 };
  for (const hz of [3, 60, 120]) {
    for (const start of [158, 162]) {
      let m = start;
      for (let i = 1; i <= 9 * hz; i++) {
        const next = liveMotion(m, row, (i * 1000) / hz, 1 / hz, 500);
        assert.ok(next.m > m && next.m - m <= 1.81 / hz);
        assert.ok(next.speed > 0);
        m = next.m;
      }
      assert.ok(Math.abs(m - 169) < 0.02);
    }
  }
  assert.equal(row.m, 160);
});

test("live motion respects a stop, stale data and the official finish", () => {
  const row = { status: "running", m: 100, speed: 7.2 };
  assert.deepEqual(liveMotion(102, { ...row, speed: 0 }, 0, 0.1, 120), { m: 102, speed: 0 });
  assert.deepEqual(liveMotion(118, row, 10000, 0.1, 120), { m: 118, speed: 0 });
  assert.deepEqual(liveMotion(10, row, 0, 0.1, 120, true), { m: 100, speed: 7.2 });
  assert.ok(liveMotion(102, row, 0, 0.1, 120, true).m > 102);
  assert.ok(liveMotion(119.95, row, 9999, 0.1, 120).m < 120);
  assert.deepEqual(liveMotion(119, { status: "finished", m: 120 }, 0, 0.1, 120), { m: 120, speed: 0 });
});

test("replay includes stops and the last fractional interval", () => {
  const row = { time: 33, m: 19, trace: [0, 0, 16] };
  assert.deepEqual(replayAt(row, 12), { m: 0, speed: 0 });
  assert.deepEqual(replayAt(row, 32), { m: 18, speed: 3.6 });
  assert.deepEqual(replayAt(row, 34), { m: 19, speed: 0 });
});
test("final split comparison honours ties and excludes non-finishers from descent", () => {
  const rows = [
    { me: true, name: "a", summit: 50, time: 80, status: "finished" },
    { name: "b", summit: 48, time: 85, status: "finished" },
    { name: "c", summit: 51, time: 81, status: "finished" },
    { name: "d", summit: 60, time: 65, status: "out" },
  ];
  assert.deepEqual(comparison(rows), { name: "c", climb: -1, descent: 0 });
  assert.deepEqual(sectorLeaders(rows)[2].names, ["a", "c"]);
  assert.equal(comparison(rows.slice(1)), undefined);
});

test("accelerated motion scales distance without inflating the runner's speed", () => {
  const runner = { status: "running", m: 20, speed: 7.2 };
  assert.deepEqual(liveMotion(20, runner, 1000, 1, 1000, false, 60), { m: 140, speed: 7.2 });
  assert.equal(liveMotion(null, runner, 1000, 1, 100, false, 60).m, 99.99);
});

test("Auto times shots in viewing seconds during fast live races and replays", (t) => {
  let now = 0;
  let frame;
  const canvas = { dataset: {}, hasAttribute: () => false };
  t.mock.method(performance, "now", () => now);
  globalThis.document = { getElementById: () => canvas, body: { classList: { toggle() {} } } };
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.requestAnimationFrame = (cb) => {
    frame = cb;
    return 1;
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.matchMedia;
    delete globalThis.requestAnimationFrame;
  });
  const scene = broadcast({
    root: { querySelectorAll: () => [], querySelector: () => ({ value: "180" }) },
    route: { points: [[0, 0, 0], [0, 10000, 0]], m: 10000 },
    d: [0, 10000],
    board: { events() {} },
    loadViewer: async () => {},
    clock: String,
  });
  const rows = [{ bib: 1, rank: 1, m: 100, speed: 0, status: "running", time: 20000 }];
  const shots = [];
  function tick() {
    frame(now);
    const { drone, elapsed } = JSON.parse(canvas.dataset.aneto);
    if (drone !== shots.at(-1)?.drone) shots.push({ ms: now, drone });
    now += 125;
    return elapsed;
  }
  // The change of rank at 158 s must not leave a half-second flash
  // of the chase camera just before the next scheduled drone shot.
  while (now < 170000) {
    if (now === 158000) rows[0].rank = 2;
    if (now % 2000 === 0) scene.update({ phase: "live", now, start: 0, timeScale: 60, rows });
    tick();
  }
  assert.deepEqual(shots, [
    { ms: 0, drone: true },
    { ms: 6500, drone: false },
    { ms: 75125, drone: true },
    { ms: 90000, drone: false },
    { ms: 158000, drone: true },
    { ms: 164500, drone: false },
  ]);
  shots.length = 0;
  scene.update({ phase: "finished", now, start: 0, rows });
  const replay = { dataset: {}, hasAttribute: (attr) => attr === "data-replay" };
  scene.action(replay);
  const start = now;
  while (now < start + 78000) tick();
  scene.action(replay);
  while (now < start + 98000) assert.equal(tick(), 78 * 180);
  assert.deepEqual(shots, [{ ms: start, drone: false }, { ms: start + 75000, drone: true }]);
});

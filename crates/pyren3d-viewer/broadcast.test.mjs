import test from "node:test";
import assert from "node:assert/strict";
import { broadcast, liveMotion, locate, replayAt, stationTraces, stationAt, stationLane } from "./broadcast.js";
import { comparison, sectorLeaders } from "./race-live.js";

test("the 3D stand follows official distance and retains the approach at a turnaround", () => {
  const route = { m: 20, aid: 10, points: [[2, 0], [2, 12], [2, 0]] };
  const [{ trace: approach }] = stationTraces(route, [0, 12, 24]);
  assert.deepEqual(approach[2], [2, 12]);
  assert.ok(approach[1][1] < 12 && approach[3][1] < 12);
  for (const aid of [null, undefined, 0, 20, 42])
    assert.deepEqual(stationTraces({ ...route, aid }, [0, 12, 24]), []);
});

test("circuit restocks exclude the finish and do not duplicate the main stand", () => {
  const route = { m: 15000, aid: 5000, destId: "tour:pyrenees/a", points: [[0, 0], [15000, 0]] };
  const positions = (r) => stationTraces(r, [0, 15000]).map(({ trace }) => trace[2][0]);
  assert.deepEqual(positions(route), [5000, 10000]);
  assert.deepEqual(positions({ ...route, aid: 7500 }), [5000, 7500, 10000]);
  assert.deepEqual(positions({ ...route, destId: undefined, circuit: true, aid: null }), [5000, 10000]);
});

test("a later stop on the same trail stays hidden until its scheduled passage", () => {
  const stations = stationTraces(
    { m: 2000, aid: 1500, banana: true, points: [[0, 0], [0, 1000], [0, 0]] },
    [0, 1000, 2000],
  );
  assert.equal(stationAt(stations, 500), undefined);
  assert.equal(stationAt(stations, 1500).fruit, true);
  assert.deepEqual(stationAt(stations, 1491).trace[2], [0, 500]);
  for (const lane of [-3.5, 0, 3.5]) {
    assert.ok(Math.abs(stationLane(lane, 4)) < 1.3);
    assert.equal(stationLane(lane, 40), lane);
  }
});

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
    root: { querySelectorAll: () => [], querySelector: key => key === "[data-sound]" ? null : { value: "180" } },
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

// Exercise the actual frame loop, including the wire format consumed by Rust.
// The clock here is wall time. Race snapshots can advance at ×60.
function broadcastSession(t, { narrow = false, reduced = false, phone = false, mobile = phone, aid, mapOnly = false } = {}) {
  let now = 1000, tick, skip;
  const dataset = { renderMode: mapOnly ? "2d" : "3d" };
  const loads = [], pins = [], mapControls = [];
  const canvas = {
    dataset: {},
    hasAttribute(key) { return key.slice(5) in this.dataset; },
    removeAttribute(key) { delete this.dataset[key.slice(5)]; },
  };
  t.after(() => scene.destroy());
  const globals = {
    performance: { now: () => now },
    window: new EventTarget(),
    document: { documentElement: { dataset }, getElementById: () => canvas, body: { classList: { toggle() {}, remove() {} } } },
    matchMedia: (query) => ({ matches: query.includes("reduced-motion") ? reduced : narrow,
      addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame(fn) { tick = fn; return 1; },
    cancelAnimationFrame() {},
  };
  for (const [k,v] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, k);
    t.after(() => prior ? Object.defineProperty(globalThis, k, prior) : delete globalThis[k]);
    globalThis[k] = v;
  }
  const overlays = [];
  const controls = {
    "[data-camera]": { dataset: {}, hasAttribute: key => key === "data-camera" },
    "[data-sound]": { dataset: {}, hasAttribute: key => key === "data-sound",
      setAttribute(key, value) { this[key] = value; } },
  };
  const scene = broadcast({
    mobile,
    loadViewer: phone ? undefined : async () => { loads.push(now); canvas.dataset.filming = ""; },
    root: { querySelector: key => controls[key] ?? {} },
    route: { m: 1000, up: 70, aid, points: [[10, 5, 50], [510, 5, 120]] },
    d: [0,500], board: { events: rows => pins.push(rows), control: key => mapControls.push(key) }, clock: String,
    shot: {
      start(n) { overlays.push(n); },
      finish(data, onSkip) { overlays.push(data); skip = onSkip; },
      clear() { overlays.push("clear"); },
    },
  });
  return {
    scene, overlays, controls, loads, pins, mapControls,
    render(mode) {
      dataset.renderMode = mode;
      window.dispatchEvent(new Event("pyren3d-render-mode"));
    },
    skip: () => skip(),
    frame(ms) {
      now = ms;
      tick(now);
      return canvas.dataset.aneto && JSON.parse(canvas.dataset.aneto);
    },
    update(phase, status, m, time = 0, trace) {
      scene.update({
        phase, start: 20000, now: 10000, serverNow: 12000, timeScale: 60,
        me: { plan: { flasks: 1 } },
        rows: [
          { bib: 1, m, status, time, rank: 1 },
          { bib: 2, m, status, time, trace, rank: 2, me: true },
        ],
      });
    },
  };
}

test("live broadcast only animates new receipts on the followed bib", t => {
  const { scene, frame } = broadcastSession(t);
  const feed = [];
  const mine = [{ id: "old", bib: 2, at: 1, kind: "eat", name: "Banane", carbsG: 20 }];
  const update = now => scene.update({
    phase: "live", start: 0, now, timeScale: 60,
    me: { plan: { flasks: 1 }, state: { feed: [...mine] } },
    feed: [...feed],
    rows: [1, 2].map(bib => ({ bib, me: bib === 2, m: 230, time: now * 0.06, status: "running" })),
  });
  update(1000);
  assert.equal(frame(1000).riders[0].gesture, undefined);
  mine.push({ id: "skip", bib: 2, kind: "missed", action: "drink", at: 63 });
  update(1100);
  assert.equal(frame(1100).riders[0].gesture, undefined);
  mine.push({ id: "private-receipt", bib: 2, kind: "drink", ml: 155, at: 70 });
  update(1200);
  const sip = frame(1200);
  assert.deepEqual(sip.riders[0].gesture, { kind: "drink", progress: 0 });
  assert.equal(sip.riders[1].gesture, undefined);
  assert.doesNotMatch(JSON.stringify(sip), /private-receipt|feed|Banane|"ml"/);
  update(1400);
  const progress = frame(1400).riders[0].gesture.progress;
  assert.ok(progress > 0.1 && progress < 0.12);
  for (let ms = 1600; ms <= 3200; ms += 200) frame(ms);
  assert.equal(frame(3300).riders[0].gesture, undefined);
  scene.action({ dataset: { follow: "1" }, hasAttribute: () => false });
  mine.push({ id: "mine", bib: 2, kind: "drink", ml: 120, at: 201 });
  feed.push({ id: "stop", bib: 1, kind: "stop", at: 202 });
  update(3400);
  assert.equal(frame(3400).riders[0].gesture, undefined);
  feed.push({ id: "aid", bib: 1, kind: "refill", at: 207 });
  update(3500);
  const full = frame(3500).riders;
  assert.equal(full[0].bib, 1);
  assert.deepEqual(full[0].gesture, { kind: "fill", progress: 0 });
  assert.equal(full[1].gesture, undefined);
  assert.equal(frame(15000).riders[0].gesture, undefined);
});

test("a fast solo replay freezes the hands on pause and drops old actions on seek", t => {
  const { scene, frame, controls } = broadcastSession(t);
  controls["[data-multiplier]"] = { value: "180" };
  const replay = { dataset: {}, hasAttribute: key => key === "data-replay" };
  scene.update({
    solo: true, phase: "finished", start: 0, now: 1000, me: { plan: { flasks: 1 } },
    rows: [{ bib: 0, me: true, status: "finished", m: 1000, time: 600, trace: [0, 40, 100] }],
    events: [{ t_s: 5, key: "manger", label: "Manger ?" }],
    gestures: [[15, "drink"], [80, "eat"], [130, "poles"], [180, "stow-poles"], [190, "stow-jacket"]],
  });
  scene.action(replay);
  assert.equal(frame(1100).riders[0].gesture.kind, "drink");
  const sip = frame(1200).riders[0].gesture;
  assert.ok(sip.progress > 0 && sip.progress < 0.1);
  scene.action(replay);
  assert.deepEqual(frame(1900).riders[0].gesture, sip);
  scene.seek(100);
  assert.equal(frame(2000).riders[0].gesture, undefined);
  scene.action(replay);
  assert.equal(frame(2100).riders[0].gesture, undefined);
  scene.seek(60);
  scene.action(replay);
  assert.equal(frame(2250).riders[0].gesture.kind, "eat");
  scene.seek(220);
  const end = frame(2300).riders[0];
  assert.ok(!end.poles && !end.jacket);
  scene.seek(150);
  const middle = frame(2450).riders[0];
  assert.ok(middle.poles && middle.jacket);
  scene.seek(0);
  assert.equal(frame(2500).riders[0].poles, false);
});

test("reduced motion suppresses even a public refill in a 3D replay", t => {
  const { scene, controls, frame } = broadcastSession(t, { reduced: true });
  controls["[data-multiplier]"] = { value: "10" };
  scene.update({
    phase: "finished", start: 0, now: 1000,
    rows: [{ bib: 1, status: "finished", m: 1000, time: 600, trace: [0, 40] }],
    feed: [{ bib: 1, at: 1, kind: "refill" }],
  });
  const view = controls["[data-camera]"];
  view.value = "chase";
  view.onchange();
  scene.action({ dataset: {}, hasAttribute: key => key === "data-replay" });
  assert.equal(frame(1200).riders[0].gesture, undefined);
});

test("a 2D start keeps the map and replay usable without warming up WebGPU", t => {
  const { scene, loads, pins, mapControls, controls, update, frame, render } = broadcastSession(t, { mapOnly: true });
  update("waiting", "waiting", 0);
  assert.equal(frame(6000), undefined);
  update("finished", "finished", 1000, 30, [0, 400, 1000]);
  scene.seek(15);
  assert.equal(frame(6500), undefined);
  assert.equal(pins.at(-1).find(p => p.me).m, 200);
  assert.equal(controls["[data-camera]"].disabled, true);
  scene.action({ dataset: { mapControl: "fit" }, hasAttribute: () => false });
  assert.deepEqual(mapControls, ["fit"]);
  assert.deepEqual(loads, []);
  render("3d");
  assert.equal(controls["[data-camera]"].disabled, false);
  assert.equal(loads.length, 1);
});

test("losing the mobile renderer stops filming and keeps live positions on the canvas", t => {
  const { scene, loads, pins, update, frame, render } = broadcastSession(t, { mobile: true, narrow: true });
  update("live", "running", 50);
  assert.ok(frame(0).overview);
  render("2d");
  scene.setMobileCamera("drone");
  update("live", "running", 150);
  assert.equal(frame(20000), undefined);
  assert.equal(pins.at(-1).find(p => p.me).m, 75);
  assert.equal(loads.length, 1);
});

test("the view and sound switch follow the same runner into the replay", async t => {
  const prior = globalThis.AudioContext;
  t.after(() => prior ? globalThis.AudioContext = prior : delete globalThis.AudioContext);
  globalThis.AudioContext = class { async resume() {} async suspend() {} close() {} };
  const { controls, scene, update } = broadcastSession(t);
  update("live", "running", 350);
  const view = controls["[data-camera]"];
  assert.equal(view.value, "auto");
  view.value = "drone";
  view.onchange();
  const sound = controls["[data-sound]"];
  await scene.action(sound);
  assert.equal(sound["aria-checked"], "true");

  controls["[data-camera]"] = { ...view, value: "auto" };
  const replaySound = { ...sound, "aria-checked": "false" };
  controls["[data-sound]"] = replaySound;
  update("finished", "finished", 1000, 340);
  assert.equal(controls["[data-camera]"].value, "drone");
  assert.equal(replaySound["aria-checked"], "true");
  await scene.action(replaySound);
  assert.equal(replaySound["aria-checked"], "false");
});

test("the pack narrows at the aid stand and parks beyond the finish gate", t => {
  const { update, frame } = broadcastSession(t, { aid: 500 });
  update("live", "running", 500);
  const stop = frame(1100);
  assert.deepEqual(stop.station[2], [260, 5]);
  assert.equal(stop.gate, undefined);
  assert.ok(Math.abs(stop.riders[0].z - 5) < 0.7);
  update("finished", "finished", 1000, 343);
  const finish = frame(1200);
  assert.equal(finish.station, undefined);
  assert.equal(finish.gate.finish, true);
  assert.ok(finish.riders[1].x > finish.gate.x);
});

test("the finish crowd takes precedence over a restock just before the line", t => {
  const { update, frame } = broadcastSession(t, { aid: 990 });
  update("live", "running", 990);
  const approach = frame(1100);
  assert.equal(approach.gate.finish, true);
  assert.equal(approach.station, undefined);
  update("finished", "finished", 1000, 343);
  const finish = frame(1300);
  assert.equal(finish.station, undefined);
  assert.equal(finish.riders[1].z, 3.8);
});

test("the registered bib stays centred under the gate over the last five real seconds", t => {
  const { update, frame, overlays } = broadcastSession(t, { narrow: true });
  update("waiting", "waiting", 0);
  assert.equal(!!frame(3999)?.startShot, false);
  assert.deepEqual(overlays, []);
  const start = frame(4000);
  assert.equal(start?.startShot, true);
  assert.deepEqual(start.gate, { x: 10, z: 5, heading: 90, finish: false });
  assert.equal(start.riders[0].bib, 2);
  assert.equal(start.riders[0].z, 5);
  assert.notEqual(start.riders[1].z, 5);
  assert.equal(start.elapsed, 0);
  frame(4500);
  frame(8000);
  frame(9000);
  assert.deepEqual(overlays, [5, 1, 0]);
  update("live", "running", 400);
  const live = frame(9100);
  assert.equal(live.startShot, false);
  assert.equal(live.riders[0].x, 210);
  assert.equal(overlays.at(-1), "clear");
});

test("a missing start response releases the lobby without simulating the race locally", t => {
  const { update, frame, overlays } = broadcastSession(t);
  update("waiting", "waiting", 0);
  assert.equal(frame(4000).startShot, true);
  assert.equal(frame(9000).elapsed, 0);
  assert.equal(frame(10000), undefined);
  assert.deepEqual(overlays, [5, 0, "clear"]);
});

test("even the final finisher gets four seconds before the collective podium", t => {
  const { update, frame, overlays } = broadcastSession(t);
  update("live", "running", 900);
  frame(1300);
  update("finished", "finished", 1000, 343);
  assert.deepEqual(overlays, [{ time: 343, meters: 1000, ascent: 70 }]);
  const finish = frame(1300);
  assert.deepEqual(finish.gate, { x: 510, z: 5, heading: 90, finish: true });
  assert.equal(finish.finishShot, 0);
  assert.equal(finish.ceremony, false);
  assert.equal(finish.riders[0].bib, 2);
  assert.equal(finish.riders[0].z, 5);
  assert.equal(frame(3300).finishShot, 0.5);
  update("finished", "finished", 1000, 343);
  const podium = frame(5300);
  assert.equal(podium.finishShot, undefined);
  assert.equal(podium.gate, undefined);
  assert.equal(podium.ceremony, true);
  assert.equal(overlays.length, 2);
  assert.equal(overlays.at(-1), "clear");
});

test("skipping a personal finish restores the tactical map and never replays it", t => {
  const { controls, update, frame, overlays, skip } = broadcastSession(t);
  update("live", "running", 350);
  assert.equal(frame(1000).gate, undefined);
  const view = controls["[data-camera]"];
  view.value = "map";
  view.onchange();
  update("live", "running", 940);
  frame(1100);
  update("live", "finished", 1000, 240);
  assert.equal(frame(2100)?.finishShot, 0.25);
  skip();
  assert.equal(frame(2300), undefined);
  update("finished", "finished", 1000, 240);
  frame(2700);
  assert.deepEqual(overlays, [{ time: 240, meters: 1000, ascent: 70 }, "clear"]);
});

test("previous finishers leave the camera's arc clear before, during and after the shot", t => {
  const { scene, frame } = broadcastSession(t);
  const racers = Array.from({ length: 9 }, (_, i) =>
    ({ name: "R" + i, bib: i + 1, m: 1000, time: 250 + i, status: "finished" }));
  const update = (status, m) => scene.update({
    phase: "live", start: 0, now: 290000, me: { plan: { flasks: 1 } },
    rows: [...racers, { bib: 10, me: true, m, time: 290, status }],
  });
  update("running", 970);
  const parked = frame(1100).riders.slice(1);
  assert.equal(parked.length, 9);
  for (const { x, z } of parked) {
    assert.ok(x > 510);
    assert.ok(z < 5 && z > 1.8);
  }
  update("finished", 1000);
  assert.deepEqual(frame(3100).riders.slice(1), parked);
  assert.deepEqual(frame(5100).riders.slice(1), parked);
});

test("opening a completed race goes directly to the podium", t => {
  const { update, frame, overlays } = broadcastSession(t);
  update("finished", "finished", 1000, 343);
  assert.equal(frame(1100).ceremony, true);
  assert.deepEqual(overlays, []);
});

test("withdrawal and replay never trigger an arrival", t => {
  const { update, frame, overlays, scene } = broadcastSession(t);
  update("live", "running", 970);
  frame(1200);
  update("finished", "out", 980);
  assert.equal(frame(1300).finishShot, undefined);
  scene.seek(20);
  update("finished", "finished", 1000, 240);
  assert.equal(frame(1400).finishShot, undefined);
  assert.deepEqual(overlays, []);
});

for (const mode of ["phone", "reduced"]) {
  test("no finish camera is forced for " + mode, t => {
    const { update, frame, overlays } = broadcastSession(t, { [mode]: true });
    update("live", "running", 900);
    frame(1100);
    update("finished", "finished", 1000, 343);
    assert.equal(frame(1300)?.finishShot, undefined);
    assert.deepEqual(overlays, []);
  });
}

test("pausing or scrubbing a moving replay emits no new contacts", async t => {
  let starts = 0, now = 0;
  globalThis.AudioContext = class {
    sampleRate = 8000;
    get currentTime() { return now; }
    resume() {}
    close() {}
    createBuffer(_, n) { return {getChannelData: () => new Float32Array(n)}; }
    createBiquadFilter() { return {frequency:{},connect(){}}; }
    createBufferSource() { return { connect: x => x, start() { starts++; }, stop() {} }; }
  };
  t.after(() => { delete globalThis.AudioContext; });
  const { controls, frame, scene, update } = broadcastSession(t, {phone:true});
  const get = document.getElementById;
  document.getElementById = id => id === "viewport" ? get(id) : null;
  controls["[data-multiplier]"] = {value:1};
  const replay = {dataset:{},hasAttribute: key => key === "data-replay"};
  const tick = () => frame(1000 + (++now * 1000));
  update("finished", "finished", 1000, 300, [0,50,100,150,200,250]);
  await scene.action(controls["[data-sound]"]);
  scene.action(replay);
  tick();
  assert.equal(starts, 1);
  scene.action(replay);
  tick();
  scene.seek(60);
  tick();
  assert.equal(starts, 1);
  scene.action(replay);
  tick();
  assert.equal(starts, 2);
});

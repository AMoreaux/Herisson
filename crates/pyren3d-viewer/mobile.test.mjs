import { legacySips } from "./race-catalog.js";
import test from "node:test";
import assert from "node:assert/strict";
import { setMobileViews, gestures, transform, mobileClock, sheetGrip, sheetStep, drinkStock, raceConditions } from "./mobile.js";

test("broadcast and renderer share steady 30 Hz deadlines across jitter and suspend", () => {
  for (const hz of [30, 60, 75, 90, 120, 144]) {
    const due = mobileClock();
    let count = 0;
    for (let i = 0; i < hz * 10; i++) {
      const t = i * 1000 / hz + (i % 3) * .4;
      const frame = due(t);
      assert.equal(due(t), frame);
      if (frame) count++;
    }
    assert.equal(count, 300);
    assert.ok(due(80000));
    assert.ok(!due(80005));
  }
});

test("two fingers pinch, rotate across north and tilt around their centre", () => {
  const result = transform({x:0,y:0},{x:60,y:0},{x:30,y:-40},{x:30,y:80});
  assert.deepEqual(result, {scale:2, rotation:90, dy:20});
  const short = transform({x:0,y:0},{x:-90,y:1},{x:0,y:0},{x:-90,y:-1});
  assert.ok(Math.abs(short.rotation) < 2);
});

test("only a single stationary touch can issue a destination", () => {
  const callbacks = {}, commands = [];
  const surface = {
    addEventListener(type, cb) { callbacks[type] = cb; },
    setPointerCapture() {},
    classList: { contains() { return false; } },
  };
  gestures(surface, change => commands.push(change));
  function touch(type, id, x, y = 80) {
    callbacks[type]({
      type, pointerId:id, clientX:x, clientY:y, pointerType:"touch",
      target:{closest:()=>false}, stopImmediatePropagation(){}, preventDefault(){},
    });
  }
  touch("pointerdown",1,100);
  touch("pointerup",1,102);
  touch("pointerdown",2,100);
  touch("pointercancel",2,100);
  touch("pointerdown",3,100);
  touch("pointermove",3,135);
  touch("pointerup",3,100);
  touch("pointerdown",4,10);
  touch("pointerdown",5,40);
  touch("pointermove",5,70);
  touch("pointerup",5,70);
  touch("pointerup",4,10);
  touch("pointerdown",6,40);
  touch("lostpointercapture",6,40);
  touch("pointerup",6,40);
  assert.deepEqual(commands, [
    {tap:true,x:102,y:80},
    {dx:35,dy:0},
    {scale:2,rotation:0,dy:0},
  ]);
});

test("live camera switches keep the same bib moving without reloading the world", async t => {
  const { broadcast } = await import("./broadcast.js");
  let nextFrame, loads = 0;
  const canvas = { dataset: {}, hasAttribute: () => false, removeAttribute() {} };
  const globals = {
    document: { getElementById: () => canvas, body: { classList: { toggle() {}, remove() {} } } },
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame(fn) { nextFrame = fn; return 1; },
    cancelAnimationFrame() {},
  };
  for (const [k,v] of Object.entries(globals)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, k);
    t.after(() => prior ? Object.defineProperty(globalThis, k, prior) : delete globalThis[k]);
    globalThis[k] = v;
  }
  const scene = broadcast({
    mobile: true, loadViewer: async () => { loads++; },
    root: { querySelectorAll: () => [], querySelector: () => ({}) },
    route: { m: 100, points: [[0,0,0],[100,0,0]] }, d: [0,100], board: { events() {} },
  });
  const row = { status: "running", time: 12, speed: 7.2 };
  scene.update({ phase: "live", start: 0, now: 12000, me: { plan: { flasks: 2 } },
    rows: [{ ...row, bib: 1, m: 33 }, { ...row, bib: 2, m: 24, me: true }] });
  let x = 0, now = performance.now();
  for (const view of [null, "drone", "eyes", "drone", "map"]) {
    if (view) scene.setMobileCamera(view);
    nextFrame(now += 250);
    const frame = JSON.parse(canvas.dataset.aneto);
    assert.equal(frame.eyes, view === "eyes");
    assert.equal(frame.drone, view === "drone");
    assert.equal(frame.overview, !view || view === "map");
    assert.deepEqual(frame.riders.map(p => p.bib), [2,1]);
    assert.ok(frame.riders[0].x > x);
    x = frame.riders[0].x;
  }
  assert.equal(loads, 1);
  scene.destroy();
});

test("race panel ignores small movements and moves one level per swipe", () => {
  assert.equal(sheetStep(1, -12), 1);
  assert.equal(sheetStep(1, 45), 2);
  assert.equal(sheetStep(1, -45), 0);
  assert.equal(sheetStep(0, 340), 1);
  assert.equal(sheetStep(0, -50), 0);
  assert.equal(sheetStep(2, 50), 2);
});

test("drink tiles count each flask's last sip and update through empty and refill", () => {
  const tile = { dataset: {}, setAttribute(k,v) { this[k] = v; } };
  for (const [ml, count] of [[1000,8], [850,7], [550,5], [500,4], [50,1], [0,0], [1000,8]]) {
    const sips = legacySips({ flasks: 2 }, ml);
    assert.equal(sips, count);
    drinkStock(tile, ml, sips);
    assert.equal(+tile.dataset.count, count);
    assert.equal(tile.dataset.short, ml + " ml");
    assert.equal(tile["aria-label"], "Boire · " + count + (count === 1 ? " gorgée" : " gorgées") + " · " + ml + " ml");
  }
});

test("solo drinking distinguishes the next dose from the total stock and keeps the water warning", () => {
  const tile = { dataset: {}, setAttribute(k,v) { this[k] = v; } };
  assert.equal(drinkStock(tile, 1000, 8, false, 150), "Boire 150 ml");
  assert.equal(tile.dataset.short, "1000 ml");
  assert.equal(drinkStock(tile, 550, 5, true, 50), "Boire 50 ml ⚠");
  assert.equal(tile["aria-label"], "Boire 50 ml · 5 gorgées · 550 ml · risque de nausée");
  assert.equal(drinkStock(tile, 0, 0, false, 0), "Vide");
});

test("race conditions distinguish night from lamp use and missing readings from zero", () => {
  const night = raceConditions({ wind: 8, temp: -2 }, true, false);
  assert.match(night, /8 km\/h.*-2 °C.*Nuit.*Sans éclairage/s);
  assert.match(raceConditions(null, true, true), /Frontale allumée/);
  assert.match(raceConditions({ wind: 0, temp: 0 }, false), /0 km\/h.*0 °C.*Jour/s);
  assert.doesNotMatch(raceConditions(null), /Jour|Nuit|NaN|undefined/);
});

test("a grip commits only the captured gesture, including taps and keyboard activation", () => {
  const events = [], preview = [];
  const handle = { setPointerCapture(id) { assert.equal(id, 1); } };
  sheetGrip(handle, dy => events.push(dy), dy => preview.push(dy));
  function send(type, y, x = 0, id = 1) {
    handle["onpointer" + type]({ pointerId: id, isPrimary: id === 1, button: 0, clientY: y, clientX: x });
  }
  send("down", 100);
  send("move", 60);
  send("up", 50, 0, 2);
  send("up", 40);
  handle.onclick({ detail: 1 });
  assert.deepEqual(events, [60]);
  assert.deepEqual(preview, [40, 0]);
  send("down", 100);
  send("up", 155);
  send("down", 100);
  send("up", 102);
  handle.onclick({ detail: 0 });
  assert.deepEqual(events, [60, -55, 0, 0]);
  send("down", 100);
  send("up", 80);
  send("down", 100);
  send("up", 40, 120);
  send("down", 100);
  send("cancel", 20);
  send("up", 20);
  send("down", 100);
  handle.onlostpointercapture({ pointerId: 1 });
  send("up", 20);
  assert.deepEqual(events, [60, -55, 0, 0]);
  assert.equal(preview.at(-1), 0);
});

test("Adventure starts in drone view with four views and restores the race menu on exit", () => {
  const view = { replaceChildren(...options) { this.options = options; } };
  const original = globalThis.Option;
  globalThis.Option = class {
    constructor(label, value) { this.label = label; this.value = value; }
  };
  try {
    setMobileViews(view, true);
    assert.equal(view.value, "drone");
    assert.deepEqual(view.options.map(o => [o.label, o.value]), [
      ["Immersive", "eyes"], ["Poursuite", "chase"], ["Drone", "drone"], ["Carte", "map"],
    ]);
    setMobileViews(view, false);
    assert.equal(view.value, "map");
    assert.deepEqual(view.options.map(o => o.value), ["map", "drone", "eyes"]);
  } finally {
    if (original === undefined) delete globalThis.Option;
    else globalThis.Option = original;
  }
});

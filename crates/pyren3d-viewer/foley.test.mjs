import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadFoley, playFoley } from "./foley.js";
import { footsteps, raceSound } from "./broadcast.js";

function context() {
  const events = [];
  return {
    events, currentTime: 0, destination: {}, sampleRate: 48000,
    decodeAudioData: async () => ({ duration: 48.9 }),
    resume() {}, suspend() {}, close() {},
    createGain: () => ({ gain: {}, connect() {} }),
    createBufferSource: () => ({
      playbackRate: {}, connect: gain => gain,
      start(at, offset, duration) { events.push({ at, offset, duration, node: this }); },
      stop() { this.stopped = true; },
    }),
  };
}

function mockBank(t) {
  const file = readFileSync(new URL("./assets/sons/massif.mp3", import.meta.url));
  assert.ok(file.length > 10000 && file.length < 500000);
  return t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, "assets/sons/massif.mp3");
    return new Response(file);
  });
}

test("foley is loaded once per context, skips missed cues and avoids consecutive duplicates", async t => {
  const ctx = context(), request = mockBank(t);
  const loaded = loadFoley(ctx);
  loadFoley(ctx);
  assert.equal(playFoley(ctx, {}, "ford", .3), undefined);
  await loaded;
  assert.equal(request.mock.callCount(), 1);
  assert.equal(ctx.events.length, 0);
  for (let i = 0; i < 10; i++) playFoley(ctx, {}, "ford", .3, i, 1.1);
  ctx.events.forEach(({ at, offset, duration }, i) => {
    assert.equal(at, i);
    assert.ok(offset >= 8 && offset + duration < 11);
    assert.notEqual(offset, ctx.events[i - 1]?.offset);
  });
  assert.equal(playFoley(ctx, {}, "stone", 0), undefined);
  assert.equal(playFoley(ctx, {}, "unknown", 1), undefined);
});

test("a missing bank leaves the built-in effects available", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, {status: 404}));
  const ctx = context();
  await loadFoley(ctx);
  assert.equal(playFoley(ctx, {}, "door", .2), undefined);
  assert.equal(ctx.events.length, 0);
});

test("only the owner's live bib can use their personal reserve", () => {
  const route = { m: 200, points: [[0,0,1800],[100,0,1804],[200,0,1830]] };
  const dist = [0,100,200], race = { me: { state: { reserve: 12 } } };
  const sound = (m, me, replay = null) => raceSound({m, me}, race, replay, route, dist);
  assert.deepEqual(sound(50, true), { footing:"grass", slope:.04, reserve:12 });
  assert.equal(sound(50, false).reserve, undefined);
  assert.equal(sound(50, true, 0).reserve, undefined);
  assert.equal(sound(150, true).footing, "stone");
});

test("race controls separate breathing and contacts and retire active samples", async t => {
  const ctx = context(), sliders = { "steps-volume": 0, "breath-volume": 100 };
  mockBank(t);
  await loadFoley(ctx);
  globalThis.document = { getElementById: id => id in sliders ? { valueAsNumber: sliders[id] } : null };
  globalThis.AudioContext = class { constructor() { return ctx; } };
  t.after(() => { delete globalThis.AudioContext; delete globalThis.document; });
  const player = footsteps();
  await player.toggle();
  const play = () => player.play(12, { footing:"stone", reserve:20 });
  play();
  assert.equal(ctx.events.length, 1);
  assert.ok(ctx.events[0].offset >= 12.8);
  player.stop();
  assert.ok(ctx.events[0].node.stopped);
  sliders["steps-volume"] = 100;
  sliders["breath-volume"] = 0;
  play();
  play();
  assert.equal(ctx.events.length, 2);
  assert.ok(ctx.events[1].offset < 2);
  await player.toggle();
  assert.ok(ctx.events[1].node.stopped);
  player.destroy();
});

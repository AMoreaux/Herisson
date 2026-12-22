import test from "node:test";
import assert from "node:assert/strict";
import { landscapeAmbience, landscapeMix, nightCamp, storageSound } from "./landscape-audio.js";

test("story selection keeps a close fire and night insects without dawn birds", () => {
  const camp = landscapeMix(nightCamp);
  assert.ok(camp.fire > .8 && camp.insects > .45);
  assert.equal(camp.birds + camp.rain, 0);
});

const valley = { altitude: 1700, forest: false, rock: false, shore: null,
  sun: 5, azimuth: 95, wind: 6, rain: 0, snow: false };
const mix = overrides => landscapeMix({ ...valley, ...overrides });

test("woodland sunrise favours birds, dusk and night favour insects", () => {
  const dawn = mix({ forest: true }), evening = mix({ forest: true, azimuth: 260 });
  assert.ok(dawn.birds > evening.birds && dawn.birds > mix().birds);
  assert.ok(evening.insects > dawn.insects);
  assert.equal(mix({ sun: -12 }).birds, 0);
  assert.ok(mix({ sun: -12 }).insects > 0);
  assert.equal(mix({ sun: -12, snow: true }).insects, 0);
});

test("exposed high rock, sheltered woods and lake edge have distinct mixes", () => {
  const pass = mix({ altitude: 3000, rock: true }), woods = mix({ forest: true });
  assert.ok(pass.wind > mix().wind && mix().wind > woods.wind);
  assert.ok(woods.leaves > 0);
  assert.equal(pass.leaves + pass.birds + pass.insects, 0);
  assert.equal(mix().lake, 0);
  assert.ok(mix({ shore: 2 }).lake > mix({ shore: 30 }).lake);
  assert.equal(mix({ shore: 55 }).lake, 0);
});

test("weather masks calls and all levels stay bounded at extremes", () => {
  assert.ok(mix({ wind: 80 }).wind > mix().wind);
  assert.equal(mix({ rain: 8 }).birds, 0);
  for (const sun of [-90, -1, 0, 5, 90])
    for (const azimuth of [0, 110, 180, 260, 359])
      for (const rain of [0, 1, 60])
        for (const v of Object.values(mix({ sun, azimuth, rain, wind: 120, shore: 0 })))
          assert.ok(v >= 0 && v <= 1);
});

test("the hearth fades with distance and goes silent when extinguished", () => {
  const camp = distance => mix({ fire: 1, fireDistance: distance }).fire;
  assert.equal(camp(0), 1);
  assert.ok(camp(4) > camp(18));
  assert.equal(camp(36), 0);
  assert.equal(mix({ fireDistance: 1 }).fire, 0);
  assert.equal(mix({}).fire, 0);
});

test("one thunder roll and two reflections per strike, even across repeated polls", () => {
  const starts = [];
  const param = { setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
  const node = () => ({
    connect: target => target, gain: param, frequency: param, Q: {}, pan: param, playbackRate: {},
    start: time => starts.push(time), stop() {},
  });
  const scene = { ...valley, thunder: [12, 0.6, -0.5] };
  const ctx = {
    sampleRate: 16, currentTime: 0, createBuffer: () => ({ getChannelData: () => new Float32Array(64) }),
    createBufferSource: node, createGain: node, createStereoPanner: node, createBiquadFilter: node,
  };
  const play = landscapeAmbience(ctx);
  play(valley, 1);
  assert.equal(starts.length, 1);
  play(scene, 1);
  play(scene, 1);
  assert.equal(starts.length, 4);
  assert.ok(starts[1] < starts[2] && starts[2] < starts[3]);
  play({ ...scene, thunder: [13, 1, 0] }, 1);
  assert.equal(starts.length, 7);
  ctx.currentTime = 1.5;
  play({ ...scene, thunder: [14, 1, 0] }, 1);
  assert.equal(starts[7], 1.515);
  assert.equal(starts[9], 1.515 + 1.32);
  play(null, 0);
});

test("the Vénasque chorus rises on the ascent and settles at the pass", () => {
  assert.equal(mix({ dawn: 495, morning: false }).birds, mix().birds);
  const birds = dawn => mix({ altitude: 2450, rock: true, dawn }).birds;
  assert.equal(birds(20), birds(undefined));
  assert.ok(birds(493) > birds(20) + 0.3);
  assert.equal(birds(700), birds(undefined));
});

test("the firefly picks up air above the pass and leaves the meadow behind", () => {
  const low = {story:"luciole", walkerDistance:2, sun:-14, altitude:1860, wind:2, forest:false};
  const high = {...low, walkerDistance:200, altitude:3170};
  assert.ok(mix(low).insects > 0 && mix(high).insects === 0);
  assert.ok(mix(high).wind > mix({...high,story:"aube"}).wind);
  assert.equal(mix(low).leaves, 0);
});

test("the indoor mix keeps the hearth and muffles only the outdoor weather", () => {
  const inside = mix({ indoor: true, wind: 40, rain: 6, shore: 0, forest: true });
  assert.equal(inside.birds + inside.leaves + inside.insects + inside.lake, 0);
  assert.ok(inside.fire > 0 && inside.rain > 0 && inside.wind > 0);
  assert.ok(inside.wind < mix({ wind: 40 }).wind && inside.rain < mix({ rain: 6 }).rain);
});

test("live rain and wind controls leave the lake level intact", () => {
  const bands = new Map();
  const param = () => ({ setTargetAtTime(value) { this.target = value; } });
  const node = () => ({
    gain: param(), pan: param(), frequency: param(), Q: {}, start() {}, stop() {},
    connect(target) {
      if (this.type === "bandpass") bands.set(this.frequency.value, target.gain);
      return target;
    },
  });
  const destination = {};
  const ctx = {
    destination, sampleRate: 16, currentTime: 0,
    createBuffer: () => ({ getChannelData: () => new Float32Array(64) }),
    createBufferSource: node, createGain: node, createStereoPanner: node, createBiquadFilter: node,
  };
  const levels = {};
  const play = landscapeAmbience(ctx, levels);
  const scene = { ...valley, rain: 2, shore: 1, forest: true };
  play(scene, .45);
  const wind = bands.get(185), leaves = bands.get(1850), rain = bands.get(3900), lake = bands.get(620);
  const before = [wind.target, leaves.target, rain.target, lake.target];
  assert.ok(before.every(value => value > 0));
  levels.wind = 0;
  levels.rain = .5;
  play(scene, .45);
  assert.deepEqual([wind.target, leaves.target, rain.target, lake.target], [0, 0, before[2] / 2, before[3]]);
  play(null, 0);
});

test("storage sounds follow the live pull, stay silent on frozen frames and land once", () => {
  const starts = [], stops = [];
  const node = () => ({
    connect: target => target, gain: {setValueAtTime() {}, linearRampToValueAtTime() {}}, frequency: {}, Q: {},
    start: time => starts.push(time), stop: time => stops.push(time),
  });
  const ctx = {createBufferSource: node, createGain: node, createBiquadFilter: node};
  let previous;
  const poll = frame => {
    storageSound(ctx, {}, {}, 2, frame, previous);
    previous = frame;
  };
  poll({time: 1.5, cloth: .4});
  poll({time: 1.5, cloth: .4});
  assert.equal(starts.length, 1);
  poll({time: 4, drop: true});
  poll({time: 4.12, drop: true});
  poll({time: 4.42, zip: .52});
  poll({time: 5.2, zip: 1});
  poll({time: 7.6, zip: .43});
  poll(null);
  assert.deepEqual(starts, [2,2,2,2]);
  assert.ok(stops.every(time => time <= 2.141));
});

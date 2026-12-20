import test from "node:test";
import assert from "node:assert/strict";
import { landscapeAmbience, landscapeMix } from "./landscape-audio.js";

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
  const play = landscapeAmbience({
    sampleRate: 16, currentTime: 0, createBuffer: () => ({ getChannelData: () => new Float32Array(64) }),
    createBufferSource: node, createGain: node, createStereoPanner: node, createBiquadFilter: node,
  });
  play(valley, 1);
  assert.equal(starts.length, 1);
  play(scene, 1);
  play(scene, 1);
  assert.equal(starts.length, 4);
  assert.ok(starts[1] < starts[2] && starts[2] < starts[3]);
  play({ ...scene, thunder: [13, 1, 0] }, 1);
  assert.equal(starts.length, 7);
  // An offline block schedules thunder on the movie clock even though
  // the audio context has not started processing samples yet.
  play({ ...scene, thunder: [14, 1, 0] }, 1, .65, 1, 1.5);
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

test("the wind story keeps the canopy audible between trees and calms after the gusts", () => {
  const leaves = wind => mix({ windStory: true, forest: false, wind }).leaves;
  assert.ok(leaves(45) > 3 * leaves(5));
  assert.ok(leaves(0) > 0 && leaves(80) <= 1);
  assert.equal(mix({ forest: false }).leaves, 0);
});

test("the indoor mix keeps the hearth and muffles only the outdoor weather", () => {
  const inside = mix({ indoor: true, wind: 40, rain: 6, shore: 0, forest: true });
  assert.equal(inside.birds + inside.leaves + inside.insects + inside.lake, 0);
  assert.ok(inside.fire > 0 && inside.rain > 0 && inside.wind > 0);
  assert.ok(inside.wind < mix({ wind: 40 }).wind && inside.rain < mix({ rain: 6 }).rain);
});

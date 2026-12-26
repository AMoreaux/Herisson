import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { waterGain, waterSample, waterAmbience } from "./water-audio.js";

test("the packaged network contains directed ways and unique, georeferenced falls", () => {
  const { lines, falls } = JSON.parse(readFileSync(new URL("./assets/waterways.json", import.meta.url)));
  assert.ok(lines.length > 0);
  const coords = new Set();
  for (const { points, width } of lines) {
    assert.ok(points.length >= 2 && width > 0 && width <= 25);
    for (const p of points) {
      assert.ok(p.length === 2 && p.every(Number.isFinite));
      coords.add(p.join());
    }
  }
  assert.ok(falls.some(f => f.name === "Salto d'Aiguallut"));
  assert.equal(new Set(falls.map(f => f.id)).size, falls.length);
  for (const f of falls) assert.ok(coords.has(f.point.join()));
});

test("distance attenuates a channel regardless of bearing, with a longer reach for falls", () => {
  for (const fall of [false, true]) {
    const radius = fall ? 155 : 70;
    assert.equal(waterGain([0,0,0], fall), 1);
    assert.ok(waterGain([0,6,0], fall) > waterGain([12,0,0], fall));
    assert.equal(waterGain([12,0,0], fall), waterGain([0,0,-12], fall));
    assert.equal(waterGain([0,radius,0], fall), 0);
    assert.equal(waterGain([0,0,radius+15], fall), 0);
  }
  assert.ok(waterGain([0,0,82], true) > 0);
});

test("mono beds produce different, finite, audible waveforms with headroom", () => {
  function power(fall) {
    let seed = 42;
    const pcm = waterSample(44100, fall, () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32));
    assert.ok(pcm.every(x => Number.isFinite(x) && Math.abs(x) < 1));
    return pcm.reduce((sum, x) => sum + x*x, 0) / pcm.length;
  }
  const stream = power(false);
  assert.ok(stream > 0.0001);
  assert.ok(power(true) > stream);
});

test("turning moves two existing voices, mute releases both and prevents restarts", () => {
  const panners = [], air = [];
  let started = 0, stopped = 0;
  const param = () => ({ setTargetAtTime(v) { this.value = v; } });
  const node = { connect(other) { return other; }, disconnect() {} };
  const ctx = {
    currentTime: 1, sampleRate: 8000, destination: node,
    createBuffer: () => ({ copyToChannel() {} }),
    createBufferSource: () => ({ ...node, start() { started++; }, stop() { stopped++; } }),
    createGain: () => ({ ...node, gain: param() }),
    createBiquadFilter() {
      const filter = { ...node, frequency: param(), Q: param() };
      air.push(filter);
      return filter;
    },
    createPanner() {
      const pan = { ...node, positionX: param(), positionY: param(), positionZ: param() };
      panners.push(pan);
      return pan;
    },
  };
  const update = waterAmbience(ctx);
  update([[1,2,-3], [4,5,6]], 0.5);
  update([[-1,2,3], [-4,5,-6]], 0.5);
  assert.equal(started, 2);
  assert.deepEqual(panners.map(p => p.positionX.value), [-1,-4]);
  assert.ok(air.every(f => f.type === "lowpass" && f.frequency.value < ctx.sampleRate / 2));
  const near = air[0].frequency.value;
  update([[60,0,0], [60,0,0]], 0.5);
  assert.equal(air.length, 2);
  assert.ok(air[0].frequency.value < near);
  assert.ok(air[0].frequency.value < air[1].frequency.value);
  update([], 0);
  update([[1,2,3], null], 0);
  assert.equal(stopped, 2);
  assert.equal(started, 2);
});

import test from "node:test";
import assert from "node:assert/strict";
import { flightAudio, varioTone, wingMix } from "./sports/wing-audio.js";

const flow = { windMps: 4, windDirDeg: 90, liftMps: 0, turbulence: .1 };
const glide = { phase: "flying", airspeedMps: 11, groundspeedMps: 7, sinkMps: 1.2, headingDeg: 90, flow };
const mix = overrides => wingMix({ ...glide, ...overrides }, 1);
const wing = (leftPressure, rightPressure, leftBrake = 0, rightBrake = 0) => ({
  ...glide,
  canopy: { pressure: (leftPressure + rightPressure) / 2, leftPressure, rightPressure, leftBrake, rightBrake },
});

test("steady drift and vertical transport do not add to the slipstream", () => {
  const steady = mix({});
  assert.deepEqual(mix({ headingDeg: 270, groundspeedMps: 15 }), steady);
  assert.deepEqual(mix({ sinkMps: -1.8, flow: { ...flow, liftMps: 3 } }), steady);
  const flare = mix({ airspeedMps: 6 });
  assert.ok(flare.rush < steady.rush && flare.lines < steady.lines);
  const reserve = mix({ reserve: true, reserveInflation: 1, airspeedMps: 0, sinkMps: 5 });
  assert.ok(reserve.rush > 0 && reserve.lines === 0);
});

test("crosswind on launch gives way to bank and asymmetric fabric movement", () => {
  const launch = { phase: "inflating", inflation: .5, airspeedMps: 0, headingDeg: 0 };
  assert.ok(mix(launch).pan > 0 && mix({ ...launch, headingDeg: 180 }).pan < 0);
  assert.ok(mix(launch).cloth > mix({ ...launch, inflation: 1 }).cloth);
  assert.ok(mix({ bankDeg: -28 }).pan < 0 && mix({ bankDeg: 28 }).pan > 0);
  assert.ok(mix({ flow: { ...flow, turbulence: .8 } }).cloth > mix({}).cloth);
  const collapse = mix({ collapse: .6 });
  assert.ok(collapse.cloth > mix({}).cloth && collapse.pan > 0);
});

test("a loose tip flutters on its side and the lines regain pitch as it refills", () => {
  const taut = wing(.96, .96), loose = wing(.42, .96);
  const steady = wingMix(taut, 1, taut);
  const loss = wingMix(loose, 1, taut);
  const opposite = wingMix(wing(.96, .42), 1, taut);
  assert.equal(loss.rush, steady.rush);
  assert.equal(loss.pan, steady.pan);
  assert.ok(loss.cloth > steady.cloth && loss.clothPan < 0);
  assert.equal(loss.clothPan, -opposite.clothPan);
  assert.ok(loss.lines < steady.lines && loss.lineHz < steady.lineHz);
  const refill = wingMix(taut, 1, loose);
  assert.ok(loss.pulse < 0 && refill.pulse > 0);
  assert.equal(refill.lineHz, steady.lineHz);
  assert.equal(wingMix(loose, 1, loose).pulse, 0);
  assert.equal(wingMix(wing(.95, .96), 1, taut).pulse, 0);
});

test("inflation rustles briefly as the cells pressurize, independently of lift", () => {
  const fill = pressure => ({ ...wing(pressure, pressure), phase: "inflating", inflation: .8 });
  const flat = fill(0), loaded = fill(.79);
  assert.equal(wingMix(flat, 1).lines, 0);
  assert.ok(wingMix(fill(.5), 1).cloth > wingMix(loaded, 1).cloth);
  assert.ok(wingMix(loaded, 1, fill(.64)).pulse > 0);
  assert.equal(wingMix(loaded, 1, loaded).pulse, 0);
  assert.equal(wingMix(glide, 1, loaded).pulse, 0);
});

test("brakes move the cloth image before a turn and reserve bypasses the main wing", () => {
  const taut = wing(1, 1);
  const right = wing(1, 1, 0, .7);
  const neutral = mix(taut), pulled = mix(right);
  assert.ok(pulled.clothPan > 0 && pulled.cloth > neutral.cloth);
  assert.ok(pulled.lines < neutral.lines && pulled.lineHz < neutral.lineHz);
  assert.equal(mix(wing(1, 1, .7, .7)).clothPan, 0);
  const reserve = { ...wing(0, .3, 0, 1), reserve: true, reserveInflation: .5 };
  assert.deepEqual(wingMix(reserve, 1, taut), mix({ reserve: true, reserveInflation: .5 }));
  assert.ok(mix(reserve).cloth > mix({ ...reserve, reserveInflation: 1 }).cloth);
});

function soundFixture(t) {
  const tones = [], gains = [], starts = [];
  const param = () => ({
    events: [],
    setTargetAtTime(value, at) { this.events.push({ value, at }); this.value = value; },
    setValueAtTime() {}, linearRampToValueAtTime() {},
  });
  const node = () => ({ gain: param(), frequency: param(), pan: param(), Q: {}, connect: target => target });
  const ctx = {
    state: "running", currentTime: 0, destination: {}, sampleRate: 16,
    createGain() { const gain = node(); gains.push(gain.gain); return gain; },
    createBuffer: () => ({ getChannelData: () => new Float32Array(64) }),
    createBufferSource: () => ({ ...node(), start() { starts.push(ctx.currentTime); } }),
    createBiquadFilter: node, createStereoPanner: node,
    createOscillator: () => ({ ...node(), start() { tones.push(this.frequency.value); }, stop() {} }),
    async close() { this.state = "closed"; },
  };
  const wind = { valueAsNumber: 100 }, settings = new Map();
  const doc = Object.assign(new EventTarget(), { getElementById: id => id === "wind-volume" ? wind : null });
  const globals = {
    AudioContext: class { constructor() { return ctx; } },
    document: doc,
    localStorage: { getItem: k => settings.get(k), setItem: (k, v) => settings.set(k, v) },
  };
  for (const [name, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => saved ? Object.defineProperty(globalThis, name, saved) : delete globalThis[name]);
  }
  return { audio: flightAudio(), ctx, gains, starts, tones, doc, wind };
}

test("pressure transients decay between polls and never replay after silence", t => {
  const { audio, ctx, gains, doc, wind } = soundFixture(t);
  const full = wing(.96, .96), low = wing(.47, .96);
  audio.unlock();
  const pulse = gains[4].events;
  const tick = (f, paused) => { ctx.currentTime += .125; audio.update(f, paused); };
  tick(full);
  tick(low);
  assert.ok(pulse[0].value > 0);
  assert.equal(pulse[1].value, 0);
  assert.ok(pulse[1].at > pulse[0].at && pulse[1].at < pulse[0].at + .125);
  tick(low, true);
  tick(full);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  doc.hidden = false;
  tick(low);
  audio.toggle();
  audio.toggle();
  tick(full);
  ctx.currentTime += 1;
  tick(low);
  wind.valueAsNumber = 0;
  tick(full);
  assert.equal(pulse.filter(e => e.value > 0).length, 1);
  wind.valueAsNumber = 100;
  tick(low);
  tick(full);
  assert.equal(pulse.filter(e => e.value > 0).length, 3);
  audio.close();
});

test("one wind source, net climb beeps and immediate muting throughout the flight", t => {
  const { audio, ctx, gains, starts, tones, doc, wind } = soundFixture(t);
  const climb = { ...glide, sinkMps: -4 };
  audio.update(climb);
  assert.equal(starts.length, 0);
  audio.unlock();
  audio.update({ ...glide, flow: { ...flow, liftMps: 1 } });
  assert.deepEqual(tones, []);
  assert.ok(gains[1].value > 0);
  wind.valueAsNumber = 0;
  for (let tick = 0; tick <= 8; tick++) {
    ctx.currentTime = tick / 8;
    audio.update(climb);
  }
  assert.equal(gains[1].value, 0);
  assert.deepEqual(tones, Array(6).fill(varioTone(4).hz));
  audio.update(climb, true);
  assert.equal(gains[0].value, 0);
  ctx.currentTime = 20;
  audio.update(climb);
  assert.equal(tones.length, 7);
  assert.equal(gains[0].value, 1);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(gains[0].value, 0);
  audio.update(climb);
  doc.hidden = false;
  audio.toggle();
  assert.equal(flightAudio().enabled, false);
  audio.update(climb);
  assert.equal(tones.length, 7);
  assert.equal(starts.length, 1);
  audio.close();
  assert.equal(ctx.state, "closed");
});

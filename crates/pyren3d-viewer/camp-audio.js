import { playFoley } from "./foley.js";
import { audioOutput } from "./master-audio.js";
// The tent stays at the bivouac when the dream changes location or time.
const clamp = x => Math.max(0, Math.min(1, x));

export function shelterMix(camp, t) {
  const { wind, gust, headwind, forest, tarp, rain, snow, altitude } = camp;
  const swell = (.5 + .31 * Math.sin(.73 * t) + .19 * Math.sin(1.69 * t)) ** 2;
  const speed = wind + Math.max(0, gust - wind) * swell;
  const exposure = (forest ? .8 : 1) * (1 + .25 * headwind * clamp(speed / 5));
  const pressure = clamp(speed * exposure / 52);
  const shower = clamp(Math.sqrt(rain / 6));
  const ridge = clamp((altitude - 1600) / 1100);
  return {
    taps: .61 * clamp(Math.sqrt(rain / 1.4)),
    patter: .32 * clamp((rain - .4) / 7),
    air: (.042 + .09 * ridge + .37 * pressure) * (tarp ? 1.3 : 1) * (snow ? .78 : 1),
    flutter: .29 * pressure ** 1.5 * (.6 + .4 * Math.sin(13 * t + 3 * swell)),
    call: (1 - ridge) * (1 - shower) * (1 - pressure) ** 2 * (tarp ? 1 : .68),
  };
}

// A drop strikes one patch of cloth. A short noisy attack gives way to
// a lower, rapidly damped resonance. Wrap tails across the loop boundary.
function rainOnCanvas(ctx, seconds, density) {
  const rate = Math.min(24000, ctx.sampleRate);
  const size = Math.round(seconds * rate);
  const buffer = ctx.createBuffer(2, size, rate);
  const left = buffer.getChannelData(0), right = buffer.getChannelData(1);
  for (let i = 0; i < density * seconds; i++) {
    const start = Math.floor(Math.random() * size);
    const pan = Math.random();
    const hz = 470 + Math.random() ** 2 * 1470;
    const strength = .13 + .24 * Math.random() ** 2;
    const decay = Math.exp(-1 / (rate * (.002 + .003 * Math.random())));
    let envelope = strength, rustle = 0;
    for (let j = 0; j < rate * .025; j++) {
      const knock = Math.sin(2 * Math.PI * hz * j / rate);
      rustle = .57 * rustle + Math.random() - .5;
      const sample = envelope * (.62 * knock + 2.15 * rustle);
      const k = (start + j) % size;
      left[k] += sample * (1 - .8 * pan);
      right[k] += sample * (.2 + .8 * pan);
      envelope *= decay;
    }
  }
  return buffer;
}

// A low, two-part owl call from the valley, with a much softer return.
function owl(ctx, output, t, level) {
  const pitch = 398 + Math.random() * 43, side = Math.random() * 1.4 - .7;
  for (const [delay, length, hz, volume, pan] of [
    [0, .48, pitch, 1, side], [.38, .52, pitch, .17, -side],
    [1.32, .91, pitch * .91, .78, side], [1.7, .94, pitch * .91, .13, -side],
  ]) {
    const at = t + delay;
    const voice = ctx.createOscillator(), envelope = ctx.createGain(), place = ctx.createStereoPanner();
    place.pan.value = pan;
    voice.frequency.setValueAtTime(hz * .89, at);
    voice.frequency.exponentialRampToValueAtTime(hz, at + .13);
    voice.frequency.exponentialRampToValueAtTime(hz * .94, at + length);
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(.034 * level * volume, at + .115);
    envelope.gain.exponentialRampToValueAtTime(.00001, at + length);
    voice.connect(envelope).connect(place).connect(output);
    voice.start(at);
    voice.stop(at + length);
  }
}

export function shelterAmbience(ctx, volumes = {}) {
  let taps, patter, bed;
  function start(noise, t) {
    const output = ctx.createGain(), direction = ctx.createStereoPanner();
    output.gain.value = 0;
    direction.connect(output).connect(audioOutput(ctx));
    const sources = [];
    function loop(buffer) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.start();
      sources.push(source);
      return source;
    }
    const wind = loop(noise);
    function band(hz, q) {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = hz;
      filter.Q.value = q;
      return wind.connect(filter);
    }
    function channel(source, target) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(target);
      return gain.gain;
    }
    const fabric = ctx.createGain();
    fabric.connect(direction);
    const levels = { air: channel(band(144, .72), direction), flutter: channel(band(485, 1.8), fabric) };
    let nextFabric = 0;
    let nextCall = t + 5 + Math.random() * 6;
    return {
      update(camp, volume, time) {
        const mix = shelterMix(camp, time);
        mix.air *= volumes.wind ?? 1;
        fabric.gain.setTargetAtTime(volumes.wind ?? 1, time, .045);
        if (mix.flutter > .045 && time >= nextFabric && playFoley(ctx, fabric, "canvas", mix.flutter * .85))
          nextFabric = time + 4 + Math.random() * 5;
        mix.taps *= volumes.rain ?? 1;
        mix.patter *= volumes.rain ?? 1;
        mix.call *= volumes.chorus ?? 1;
        // Unequal loop lengths keep individual impacts moving through the wash.
        if (mix.taps && !levels.taps)
          levels.taps = channel(loop(taps ??= rainOnCanvas(ctx, 6.17, 37)), output);
        if (mix.patter && !levels.patter)
          levels.patter = channel(loop(patter ??= rainOnCanvas(ctx, 4.73, 310)), output);
        for (const [name, level] of Object.entries(levels))
          level.setTargetAtTime(mix[name], time, name === "flutter" ? .045 : .25);
        direction.pan.setTargetAtTime(.63 * camp.pan, time, .45);
        output.gain.setTargetAtTime(volume, time, .16);
        if (time >= nextCall) {
          if (mix.call > .12) owl(ctx, output, time, mix.call);
          nextCall = time + 19 + Math.random() * 26;
        }
      },
      stop(time) {
        output.gain.setTargetAtTime(0, time, .045);
        for (const source of sources) source.stop(time + .36);
      },
    };
  }
  return (scene, volume, noise) => {
    const camp = scene?.campNight;
    const t = ctx.currentTime;
    if (!camp || !volume || scene.indoor) {
      bed?.stop(t);
      bed = null;
      return;
    }
    bed ??= start(noise, t);
    const fade = clamp(scene.sleepRemaining / 3);
    bed.update(camp, volume * camp.depth * fade * (scene.story ? .74 : 1), t);
  };
}

import { dreamLight } from "./dream.js";
import { haltPlayer, scorePlayer } from "./story-score.js";

const clamp = x => Math.max(0, Math.min(1, x));

// One stereo impulse per audio context. Sparse early bounces give way
// to a darker, diffuse tail. No feedback loop survives a pause or seek.
export function reflections(ctx) {
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(2, Math.floor(2.6 * rate), rate);
  for (let ear = 0; ear < 2; ear++) {
    const samples = buffer.getChannelData(ear);
    let low = 0;
    for (let i = Math.floor(.056 * rate); i < samples.length; i++) {
      low += .32 * (2 * Math.random() - 1 - low);
      samples[i] = low * Math.exp(-2.8 * i / rate);
    }
    for (const [time, level] of [[.039, 10], [.087, -8], [.19, 5], [.34, 3]])
      samples[Math.floor((time + .011 * ear) * rate)] = level;
  }
  return buffer;
}

export function outdoorLevel(scene) {
  if (scene?.story === "songe") return 1-dreamLight(scene.storySeconds).immersion;
  return (1-(scene?.tunnel ?? 0))**2;
}

export function perspective(scene) {
  const depth = scene.tunnel ?? 0;
  // Keep the walker audible in the default phone drone shot (~43 m).
  // During a halt let the quiet details through the wind.
  const distance = (scene.walkerDistance ?? 0) * (scene.adventure ? .55 : 1);
  const listening = scene.adventure && scene.panorama;
  const high = clamp((distance - 10) / 75);
  const close = clamp(9 / Math.max(distance, 1));
  return {
    detail: (1 - .84 * high) * (listening ? 1.24 : 1),
    foot: close ** 1.55 * (1 - depth) + .72 * depth,
    air: (.48 + .45 * high) * (listening ? .8 : 1),
    outside: outdoorLevel(scene),
    depth,
  };
}

// A heel, a sliding sole and loose grains. The walker is a point in the
// camera's frame, whereas the listener enters a passage in first person.
const surfaces = {
  // sole resonance, grit, number of impacts, release
  grass: [330, 1650, 2, .14],
  leaves: [365, 3450, 7, .23],
  stone: [580, 2480, 5, .15],
  snow: [260, 1210, 9, .28],
};

function step(ctx, noise, output, scene, view, index, at) {
  if (view.foot < .018) return;
  const surface = view.depth > .4 ? "stone" : scene.footing;
  const [sole, grit, grains, release] = surfaces[surface] ?? surfaces.grass;
  const side = index % 2 ? .11 : -.11;
  const pan = ctx.createStereoPanner();
  pan.pan.value = Math.max(-1, Math.min(1, (scene.walkerPan ?? 0) * (1 - view.depth) + side));
  pan.connect(output);
  const t = at + .012 + .017 * Math.random();
  const weight = view.foot * (.42 + Math.random() * .38);
  const source = ctx.createBufferSource();
  source.buffer = noise;
  source.playbackRate.value = .87 + Math.random() * .21;
  function impact(freq, q, when, strength, length) {
    const band = ctx.createBiquadFilter(), level = ctx.createGain();
    band.type = "bandpass";
    band.frequency.value = freq;
    band.Q.value = q;
    level.gain.value = 0;
    level.gain.setValueAtTime(0, when);
    level.gain.linearRampToValueAtTime(strength * weight, when + .009);
    level.gain.exponentialRampToValueAtTime(.00001, when + length);
    source.connect(band).connect(level).connect(pan);
  }
  impact(105 + Math.random() * 43, 1.4, t, .74, .22);
  impact(sole, .85, t + .035, .21, release);
  for (let i = 0; i < grains; i++) {
    impact(grit * (.55 + Math.random() * .82), 2.2, t + Math.random() * release * .74,
      .025 + .065 * Math.random(), .024 + .07 * Math.random());
  }
  source.start(t, Math.random() * 3);
  source.stop(t + .36);
}

// Drops under stone and the small rising resonances at a wet lake edge.
function drop(ctx, output, level, deep, at) {
  const t = at + Math.random() * .082;
  const pitch = (deep ? 450 : 760) * (1 + Math.random() ** 2 * 2.2);
  const tone = ctx.createOscillator(), gain = ctx.createGain(), pan = ctx.createStereoPanner();
  pan.pan.value = Math.random() * 1.8 - .9;
  tone.frequency.setValueAtTime(pitch, t);
  tone.frequency.exponentialRampToValueAtTime(pitch * 1.25, t + .036);
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(level, t + .004);
  gain.gain.exponentialRampToValueAtTime(.00001, t + (deep ? .125 : .052));
  tone.connect(gain).connect(pan).connect(output);
  tone.start(t);
  tone.stop(t + .24);
}

// Both modes send the instruments through the same hall. Only a story
// has underground passages and a timeline controlled by the viewer.
function soundtrack(ctx, story, noise, near, room, compressor) {
  const score = ctx.createGain(), music = ctx.createGain();
  music.gain.value = 0;
  score.connect(music).connect(compressor);
  const hall = ctx.createGain();
  hall.gain.value = 1.55;
  music.connect(hall).connect(room);
  let cave;
  if (story) {
    const rumble = ctx.createBiquadFilter();
    cave = ctx.createGain();
    rumble.type = "bandpass";
    rumble.frequency.value = 103;
    rumble.Q.value = 1.8;
    cave.gain.value = 0;
    noise.connect(rumble).connect(cave).connect(near);
  }
  const players = new Set();
  const play = story ? scorePlayer(ctx, score, story, players) : haltPlayer(ctx, score, players);
  let duckUntil = 0, playing = false;
  return {
    stop() {
      for (const source of players) source.stop(ctx.currentTime + .32);
    },
    update(scene, depth, water, musicLevel, t) {
      if (scene.thunder) duckUntil = t + 3;
      if (!story && (!scene.panorama || scene.stride != null || !musicLevel)) {
        if (playing) {
          play(null);
          music.gain.setTargetAtTime(0, t, .18);
          for (const source of players) source.stop(t + 1);
          playing = false;
        }
        return;
      }
      cave?.gain.setTargetAtTime(depth * .3 + water * .52, t, .18);
      const level = musicLevel * (1 - .87 * depth) * (t < duckUntil ? .23 : 1);
      music.gain.setTargetAtTime(level, t, story || t < duckUntil ? .1 : .85);
      play(scene, t);
      playing = true;
    },
  };
}

export function storyStage(ctx, output, noise, impulse, story) {
  const outside = ctx.createGain(), near = ctx.createGain();
  const wet = ctx.createGain(), room = ctx.createConvolver(), stone = ctx.createBiquadFilter();
  const compressor = ctx.createDynamicsCompressor();
  for (const bus of [outside, near]) bus.gain.value = 0;
  // Leave headroom for the first thunderclap.
  compressor.threshold.value = -13;
  compressor.knee.value = 8;
  compressor.ratio.value = 5;
  compressor.attack.value = .003;
  compressor.release.value = .36;
  compressor.connect(output);
  room.buffer = impulse;
  room.connect(compressor);
  outside.connect(stone).connect(compressor);
  stone.type = "lowpass";
  near.connect(wet).connect(room);
  near.connect(compressor);
  let track;
  let stride = -1, nextDrop = 0;
  const strides = [];
  return {
    outside,
    stop() {
      track?.stop();
    },
    update(scene, mix, view, musicLevel, nature, t = ctx.currentTime) {
      const { depth } = view;
      const water = story === "songe" ? (1-view.outside) * (1-dreamLight(scene.storySeconds).sky) : 0;
      if (story || (scene.adventure && scene.panorama && musicLevel))
        track ??= soundtrack(ctx, story, noise, near, room, compressor);
      track?.update(scene, depth, water, musicLevel, t);
      near.gain.setTargetAtTime(nature, t, .035);
      outside.gain.setTargetAtTime(view.outside * nature, t, .09);
      stone.frequency.setTargetAtTime(16500 * view.outside + 480, t, .09);
      const reflection = scene.adventure ? (scene.rock ? .68 : scene.forest ? .18 : .35) : .45;
      wet.gain.setTargetAtTime(reflection + 1.45 * depth + water, t, .16);
      if (scene.adventure) {
        if (scene.stride != null && scene.stride !== stride)
          step(ctx, noise.buffer, near, scene, view, scene.stride, t);
        stride = scene.stride;
      } else if (scene.team) {
        // Contacts come from each skeleton, including the staggered stops.
        scene.team.forEach((runner, i) => {
          if (runner.moving && runner.stride !== strides[i]) {
            const ear = perspective(runner);
            ear.foot *= .62;
            step(ctx, noise.buffer, near, { ...runner, footing: scene.footing }, ear, runner.stride, t);
          }
          strides[i] = runner.stride;
        });
      } else {
        const cadence = story === "traversee" ? 2.84 : 2.32;
        const n = Math.floor(scene.storySeconds * cadence + .22 * Math.sin(scene.storySeconds * 1.1));
        if (n !== stride && (scene.walking || depth > .32))
          step(ctx, noise.buffer, near, scene, view, n, t);
        stride = n;
      }
      if (t >= nextDrop) {
        const rain = Math.max(mix.rain, mix.lake);
        if (water > .15) {
          drop(ctx, near, .038 * water, true, t);
          nextDrop = t + .12 + Math.random()**2*.7;
        } else if (depth > .28) {
          drop(ctx, near, .033 * depth, true, t);
          nextDrop = t + .53 + 1.07 * Math.random();
        } else if (rain > .08) {
          drop(ctx, outside, .015 * rain * view.detail, false, t);
          nextDrop = t + (.065 + Math.random() ** 2 * .64) / rain;
        }
      }
    },
  };
}

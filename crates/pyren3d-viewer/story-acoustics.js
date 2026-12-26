import { playFoley } from "./foley.js";
import { delivery } from "./christmas.js";
import { dreamLight, immersion, windowLevel } from "./dream.js";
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
  const camp = scene?.campNight;
  if (camp) return 1 - camp.depth * (camp.tarp ? .6 : .84);
  if (scene?.story === "goutte") return 1-immersion(scene.storySeconds);
  if (scene?.story === "braise") return 1-.97*windowLevel(scene.storySeconds,38,72,109,153);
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
    foot: close ** (scene.adventure ? 1.18 + .37 * high : 1.55) * (1 - depth) + .72 * depth,
    air: (.48 + .45 * high) * (listening ? .8 : 1) + .42 * (scene.ridgeGust ?? 0),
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
  powder: [205, 630, 3, .31],
  crust: [420, 2260, 5, .15],
  ice: [680, 3150, 2, .11],
};

// The two resonances share a single transient, panned at the actual bounce.
function pebbleStrike(ctx, noise, output, [, distance, side, speed], t) {
  const close = 1 / (1 + (distance / 5) ** 2);
  const source = ctx.createBufferSource(), pan = ctx.createStereoPanner();
  source.buffer = noise;
  pan.pan.value = Math.max(-1, Math.min(1, side));
  pan.connect(output);
  for (const [frequency, q, duration, level] of [
    [750 + 460 * speed, 3, .054, .82],
    [1850 + 2400 * close, 12, .105, .58],
  ]) {
    const band = ctx.createBiquadFilter(), envelope = ctx.createGain();
    band.type = "bandpass";
    band.frequency.value = frequency;
    band.Q.value = q;
    envelope.gain.setValueAtTime(0, t);
    envelope.gain.linearRampToValueAtTime(level * speed * close, t + .002);
    envelope.gain.exponentialRampToValueAtTime(.00001, t + duration);
    source.connect(band).connect(envelope).connect(pan);
  }
  source.start(t, Math.random() * 3);
  source.stop(t + .11);
}

function step(ctx, noise, output, scene, view, index, at) {
  if (view.foot < .018) return;
  const surface = view.depth > .4 ? "stone" : scene.footing;
  const [sole, grit, grains, release] = surfaces[surface] ?? surfaces.grass;
  const side = index % 2 ? .11 : -.11;
  const pan = ctx.createStereoPanner();
  pan.pan.value = Math.max(-1, Math.min(1, (scene.walkerPan ?? 0) * (1 - view.depth) + side));
  pan.connect(output);
  const t = at + .012 + .017 * Math.random();
  const material = scene.splash ? "ford" : surface === "crust" || surface === "powder" ? "snow" : surface;
  const volume = material === "ford" ? .39 : material === "stone" ? .32 : surface === "powder" ? .14 : .22;
  const sampled = playFoley(ctx, pan, material, volume * view.foot, t, .94 + Math.random() * .12);
  if (scene.poleWater) playFoley(ctx, pan, "pole", .14 * view.foot, at, 1.2);
  if (scene.grip) playFoley(ctx, pan, "scrape", .06 * view.foot, t + .055, .92 + Math.random() * .16);
  const weight = view.foot * (.42 + Math.random() * .38);
  const source = ctx.createBufferSource();
  source.buffer = noise;
  source.playbackRate.value = .87 + Math.random() * .21;
  function impact(freq, q, when, strength, length, attack = .009, endFreq) {
    const band = ctx.createBiquadFilter(), level = ctx.createGain();
    band.type = "bandpass";
    band.frequency.value = freq;
    if (endFreq) {
      band.frequency.setValueAtTime(freq, when);
      band.frequency.exponentialRampToValueAtTime(endFreq, when + length);
    }
    band.Q.value = q;
    level.gain.value = 0;
    level.gain.setValueAtTime(0, when);
    level.gain.linearRampToValueAtTime(strength * weight, when + attack);
    level.gain.exponentialRampToValueAtTime(.00001, when + length);
    source.connect(band).connect(level).connect(pan);
  }
  if (scene.poleStone) {
    // The opposite pole strikes just before the heel. Its short, bright
    // click shares the steps bus and the same distance attenuation.
    const tip = 2850 + 520 * Math.random();
    impact(tip, 4, at, .34, .029, .001);
    impact(tip * 1.65, 16, at + .002, .26, .084, .0015);
  }
  const soft = surface === "powder";
  // The runner brakes on the heel downhill and loads the forefoot uphill.
  // Stay on the original contact and its bus, including with recorded soles.
  const land = ["stone", "grass", "leaves"].includes(surface) && !scene.grip && !scene.splash;
  const grade = land ? Math.max(-1, Math.min(1, (scene.slopeDeg ?? 0) / 26)) : 0;
  impact(105 + Math.random() * 43, 1.4, t, soft ? .46 : .74 - .19 * grade, .22, soft ? .033 : .009);
  if (grade < -.15) {
    const stone = surface === "stone";
    impact(stone ? 2160 : 1320, 1.2, t + .052, -.24 * grade, .146, .021, stone ? 780 : 530);
  } else if (grade > .15) {
    impact(sole, 1.1, t + .09, .27 * grade, .12, .019);
  }
  if (soft) {
    // Compression, then a soft release of grains around the ankle.
    impact(490, .72, t + .017, .32, .32, .068, 220);
  } else if (surface === "crust") {
    // Brittle shell gives way just after the heel takes the load.
    const crack = t + .024 + .035 * Math.random();
    impact(1750, 1.6, crack, .42, .048, .002);
    impact(3650, 2.4, crack + .014, .21, .033, .001);
  } else if (surface === "ice" && scene.crampons) {
    // Steel points bite separately, then scrape as weight shifts forward.
    const bite = 3100 + 420 * Math.random();
    impact(bite, 14, t, .39, .071, .002);
    impact(bite * 1.57, 19, t + .013, .33, .082, .002);
    impact(4400, 6, t + .048, .24, .21, .036, 1680);
  }
  // Retain the weight of the heel and equipment. A recorded sole
  // replaces the fine grains, including on the far side of the ford.
  if (!sampled) impact(sole, .85, t + .035, .21, release);
  for (let i = 0; !sampled && i < grains; i++) {
    impact(grit * (.55 + Math.random() * .82), 2.2, t + Math.random() * release * .74,
      .025 + .065 * Math.random(), .024 + .07 * Math.random());
  }
  source.start(scene.poleStone ? at : t, Math.random() * 3);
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

export function storyStage(ctx, output, noise, impulse, story, levels = {}) {
  const outside = ctx.createGain(), near = ctx.createGain();
  const steps = ctx.createGain();
  steps.connect(near);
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
  // Share the landscape noise. The chest animation drives both phases,
  // so pausing or muting cannot leave a scheduled exhale behind.
  let breath;
  let track;
  let stride = -1, nextDrop = 0, lastPebble, cable;
  const strides = [];
  const accents = story && filmSounds(ctx, near, noise.buffer, story);
  return {
    outside,
    stop() {
      track?.stop();
    },
    update(scene, mix, view, musicLevel, nature, t = ctx.currentTime) {
      const { depth } = view;
      const water = story === "goutte" ? 1-view.outside : story === "songe" ? (1-view.outside) * (1-dreamLight(scene.storySeconds).sky) : 0;
      if (story || (scene.adventure && scene.panorama && musicLevel))
        track ??= soundtrack(ctx, story, noise, near, room, compressor);
      track?.update(scene, depth, water, musicLevel, t);
      accents?.(scene, mix, t);
      steps.gain.setTargetAtTime(levels.steps ?? 1, t, .035);
      near.gain.setTargetAtTime(nature, t, .035);
      outside.gain.setTargetAtTime(view.outside * nature, t, .09);
      stone.frequency.setTargetAtTime(16500 * view.outside + 480, t, .09);
      const reflection = scene.adventure ? (scene.rock ? .68 : scene.forest ? .18 : .35) : .45;
      wet.gain.setTargetAtTime(reflection + 1.45 * depth + water, t, .16);
      const flow = scene.adventure ? scene.breath ?? 0 : 0;
      if (flow && !breath) {
        const lungs = ctx.createGain();
        lungs.gain.value = 0;
        lungs.connect(near);
        const filter = ctx.createBiquadFilter(), level = ctx.createGain();
        filter.type = "bandpass";
        filter.Q.value = 1.1;
        level.gain.value = 0;
        noise.connect(filter).connect(level).connect(near);
        breath = { filter, level, lungs, phase: 0 };
      }
      if (breath) {
        const inhale = flow > 0;
        breath.filter.frequency.setTargetAtTime(inhale ? 1280 : 640, t, .08);
        const phase = Math.abs(flow) > .045 ? Math.sign(flow) : 0;
        const level = (levels.breath ?? 1) * view.foot;
        if (phase && phase !== breath.phase) {
          breath.sample?.stop(t);
          breath.sample = playFoley(ctx, breath.lungs, inhale ? "inhale" : "exhale", inhale ? .085 : .14, t);
        }
        breath.phase = phase;
        breath.lungs.gain.setTargetAtTime(level * Math.sqrt(Math.abs(flow)), t, .04);
        const air = (inhale ? .066 : .1) * (breath.sample ? .32 : 1);
        breath.level.gain.setTargetAtTime(Math.abs(flow) * level * air, t, .055);
      }
      if (scene.adventure) {
        // Only a change of state on the Sacs cable makes a click.
        // Resuming in the middle of a pitch does not clip in again.
        if (cable != null && scene.cable != null && scene.cable !== cable)
          playFoley(ctx, steps, "clip", .2 * view.foot, t);
        cable = scene.cable;
        if (scene.pebble && scene.pebble[0] !== lastPebble)
          pebbleStrike(ctx, noise.buffer, steps, scene.pebble, t);
        lastPebble = scene.pebble?.[0];
        if (scene.stride != null && scene.stride !== stride)
          step(ctx, noise.buffer, steps, scene, view, scene.stride, t);
        stride = scene.stride;
        const other = scene.companion;
        if (other && other.stride !== strides[0]) {
          const ear = perspective(other);
          ear.foot *= .55;
          step(ctx, noise.buffer, steps, { ...other, footing: scene.footing }, ear, other.stride, t);
        }
        strides[0] = other?.stride;
      } else if (scene.team) {
        // Contacts come from each skeleton, including the staggered stops.
        scene.team.forEach((runner, i) => {
          if (runner.moving && runner.stride !== strides[i]) {
            const ear = perspective(runner);
            ear.foot *= .62;
            step(ctx, noise.buffer, steps, { ...runner, footing: scene.footing }, ear, runner.stride, t);
          }
          strides[i] = runner.stride;
        });
      } else {
        const cadence = story === "traversee" ? 2.84 : 2.32;
        const n = Math.floor(scene.storySeconds * cadence + .22 * Math.sin(scene.storySeconds * 1.1));
        if (n !== stride && (scene.walking || depth > .32))
          step(ctx, noise.buffer, steps, scene, view, n, t);
        stride = n;
      }
      if (t >= nextDrop) {
        const rain = Math.max(mix.rain * (levels.rain ?? 1), mix.lake * (levels.lake ?? 1));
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

// Two distant calls followed by the four wolves visible at the stream.
const wolfCalls = [
  [148, 308, -.86, 4.7], [154, 368, .78, 4.1], [165, 279, -.35, 4.9],
  [167, 352, .47, 4.7], [170, 317, .74, 4.8], [171.8, 411, -.62, 4.2],
];

// Integrate the pitch curve so the harmonics stay phase-locked. A short
// breath opens into a sustained vowel, then breaks up as the pitch falls.
function howl(ctx, bus, time, pitch, pan, duration, offset) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate*duration), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  const tau = 2*Math.PI;
  let phase = 0, air = 0, seed = pitch;
  for (let i=0; i<samples.length; i++) {
    const t = i/ctx.sampleRate, u = t/duration;
    const rise = 1-Math.exp(-t*3.4);
    const fall = Math.max(0,(u-.59)/.41);
    const tremor = Math.sin(t*(25+pitch*.018)+Math.sin(t*7));
    const drift = Math.sin(t*3.1+pitch)*.024 + Math.sin(t*5.7)*.009;
    const hz = pitch*(.81+.52*rise-.39*fall*fall+drift+.007*tremor);
    phase += tau*hz/ctx.sampleRate;
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    air = .84*air + .16*(seed/2147483648-1);
    const open = Math.sin(Math.PI*u);
    const voice = Math.sin(phase) + (.17+.23*open)*Math.sin(2*phase)
      + .12*open*Math.sin(3*phase) + .048*Math.sin(4*phase);
    const envelope = Math.min(1,t/.38)**2 * (1-fall**2)**2;
    samples[i] = .046*envelope*((.92+.06*tremor)*voice+air*(.22+.58*fall));
  }
  const source = ctx.createBufferSource(), spatial = ctx.createStereoPanner();
  source.buffer = buffer;
  spatial.pan.value = pan;
  source.connect(spatial).connect(bus);
  source.start(time,offset);
  source.stop(time+duration-offset);
}

// Short spatial accents use the same nature fader and canyon reverb as
// footsteps. A seek starts a new stage and never queues missed accents.
function filmSounds(ctx, bus, noise, story) {
  let last = -1;
  function sound(t, hz, end, len, attack, level, side, band = 0) {
    const source = band ? ctx.createBufferSource() : ctx.createOscillator();
    const env = ctx.createGain(), pan = ctx.createStereoPanner();
    if (band) {
      source.buffer = noise;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = hz;
      filter.Q.value = band;
      source.connect(filter).connect(env);
    } else {
      source.frequency.setValueAtTime(hz, t);
      source.frequency.exponentialRampToValueAtTime(end, t+len*.64);
      source.frequency.exponentialRampToValueAtTime(end*.88, t+len);
      source.connect(env);
    }
    pan.pan.value = side;
    env.gain.setValueAtTime(0,t);
    env.gain.linearRampToValueAtTime(level,t+attack);
    env.gain.exponentialRampToValueAtTime(.00001,t+len);
    env.connect(pan).connect(bus);
    source.start(t);
    source.stop(t+len+.01);
  }
  return (scene,mix,t) => {
    const s = scene.storySeconds;
    const every = period => Math.floor(s/period) !== Math.floor(last/period);
    const cue = time => last < time && s >= time && s-time < .55;
    const side = Math.sin(s*1.72)*.79;
    if (["aube","lac","retour"].includes(story)) {
      const end = story === "retour" ? 300 : 240;
      const flight = windowLevel(s,10,26,end-26,end-10);
      // The sleeper's exhalation and the draft through the pass share a pulse.
      if (flight < 1 && every(4.6)) {
        sound(t,560,0,1.7,.65,.085*(1-flight),-.18,1.2);
        sound(t+1.9,325,0,2.2,.72,.11*(1-flight),.18,1);
      }
      if (story === "aube") {
        const rise = windowLevel(s,49,86,138,178);
        if (rise && every(2.6)) {
          const note = 293.66 * [1,1.5,2,2.5][Math.floor(s/2.6)%4];
          sound(t,note*.5,note,3.8,1.7,.032*rise,side);
          sound(t+.38,note,note*2,2.8,1.1,.013*rise,-side);
        }
      } else if (story === "lac") {
        const rain = windowLevel(s,46,74,164,201);
        if (rain && every(.43)) {
          const hz=440*[1,1.125,1.5,2,2.25][Math.floor(s/.43)%5];
          sound(t,hz*.6,hz,.68,.44,.036*rain,side);
          sound(t+.42,hz*2,hz,1.1,.013,.014*rain,-side);
        }
      } else if (flight && every(6)) {
        const bell=146.83*[1,1.5,1.125,2,1.5][Math.floor(s/6)%5];
        for (const ratio of [1,2.01,2.76,4.08]) {
          sound(t,bell*ratio,bell*ratio,4,.015,.039*flight/ratio,side);
          sound(t+1.3,bell*ratio,bell*ratio,3,.14,.017*flight/ratio,-side);
        }
      }
    } else if (story === "frontales") {
      const field = windowLevel(s,28,58,98,118)+windowLevel(s,234,254,274,288);
      if (field && every(.34)) {
        sound(t,480,0,.18,.009,.29*field,side,1.3);
        sound(t+.075,2230,0,.12,.004,.105*field,-side,2.1);
      }
      if (field && every(1.38)) {
        sound(t,750,0,1.04,.28,.088*field,-.21,.95);
        sound(t+.49,520,0,.8,.18,.071*field,.2,.77);
      }
      const cheers=windowLevel(s,96,113,125,137);
      if (cheers && every(.21)) {
        // Irregular handclaps over the murmur, with detuned cowbells.
        for (let i=0;i<5;i++) sound(t+i*.041,1300+600*i,0,.13,.004,cheers*.084,Math.sin(i+s)*.9,1.1);
        if(every(1.5)) {
          for(const ratio of [1,1.52,2.61]) sound(t,475*ratio,474*ratio,1.47,.007,.029*cheers/ratio,side);
          for(const pitch of [243,313,339]) sound(t+.23,pitch,pitch*1.39,1.4,.29,.012*cheers,-side);
        }
      }
    } else if (story === "noel") {
      const { presence, camp } = delivery(s);
      mix.wind *= 1-.88*presence;
      mix.fire = camp ? .82*presence : 0;
      if (every(1.6) && s < 233) {
        const pan = Math.sin(s*.089)*.65;
        for (const [delay, hz] of [[0,1319],[.16,1976],[.51,1568]]) {
          sound(t+delay,hz,hz*.995,.54,.005,.012*(1-.82*presence),pan);
        }
      }
    } else if (story === "gypaete") {
      mix.wind *= (1-.91*windowLevel(s,65,90,128,157))*(1-.98*windowLevel(s,221,234,240,241));
      const dive=windowLevel(s,9,23,26,43);
      if (dive && every(.65)) sound(t,180+880*dive,0,1.3,.24,.31*dive,side,.67);
      if ((s<17 || s>148 && s<189 || s>211 && s<225) && every(2.4)) {
        sound(t,140,0,1.35,.17,.43,-.58,.8);
        sound(t+.055,225,0,1.02,.15,.36,.58,.7);
        sound(t+.53,827,0,.73,.11,.07,.29,.77);
      }
    } else if (story === "goutte") {
      if (cue(267)) sound(t,440,0,1.6,.09,.21,0,.62);
      if (s>273 && every(1.7)) {
        const pitch=[587,880,1175,1319,1760][Math.floor((s-273)/5)%5];
        sound(t,pitch,pitch*1.5,2.4,.51,.018,side);
      }
      const falls=windowLevel(s,119,155,172,177);
      mix.lake=Math.max(mix.lake,.87*windowLevel(s,26,38,172,179));
      if (falls && every(.47)) sound(t,540,0,1.78,.34,.22*falls,side,.53);
      if (cue(174)) sound(t,171,0,2.2,.045,.58,0,.72);
      if (every(.73) && s<170) {
        const pitch=[587,880,1175,1319,1760][Math.floor(s/.73)%5];
        sound(t,pitch*.68,pitch,1.17,.012,.024,side);
      }
    } else if (story === "eclipse") {
      if ((s<67 || s>136) && every(4.7)) {
        sound(t,2040,2830,.19,.021,.012,side);
        sound(t+.24,2520,1980,.28,.035,.01,side);
      }
      if(cue(137)) sound(t,659,988,3.8,.41,.035,0);
    } else if (story === "loup") {
      if (s>107 && s<143 && every(.32)) {
        sound(t,350,0,.13,.012,.16,-.71,.9);
        sound(t+.14,630,0,.17,.011,.13,.72,1.3);
      }
      if (every(1.2) && s<149) sound(t,662,0,.82,.16,.088,0,.68);
      if (every(.37) && s<154 && (s<71 || s>99)) sound(t,1600,0,.16,.019,.093,side,.56);
      if (cue(26) || cue(56) || cue(106)) sound(t,2160,0,.24,.009,.18,-.9,1.29);
      if (cue(115)) sound(t,802,0,2.9,.45,.26,.45,.64);
      for (const [when, pitch, pan, duration] of wolfCalls) {
        if (last < when && s >= when && s < when + duration) {
          howl(ctx, bus, t, pitch, pan, duration, s-when);
        }
      }
    } else if (story === "souffle") {
      const pass = windowLevel(s,58,85,134,176)+windowLevel(s,181,212,239,276);
      if (pass && every(1.93)) {
        const pitch=138+scene.wind*1.4;
        sound(t,pitch,pitch*(1.12+.14*side),3.64,1.1,.029*pass,side);
        sound(t,pitch*2.99,0,2.9,.66,.23*pass,-side,7);
      }
    } else if (story === "automnes") {
      mix.leaves=Math.max(mix.leaves,.67*windowLevel(s,88,102,124,141));
      // The same thaw returns on the opposite side of the shelter.
      const thaw=windowLevel(s,0,6,26,38)+windowLevel(s,196,211,230,240);
      if (thaw && every(1.37)) {
        const pan=s<40 ? -.52 : .52;
        sound(t,980+side*110,1420,.19,.003,.025*thaw,pan);
        sound(t+.17,740,1020,.31,.005,.012*thaw,pan*.6);
      }
      if (s>44 && s<84 && every(3.1)) {
        sound(t,746,723,1.78,.007,.018,side);
        sound(t+.56,1118,975,.85,.025,.01,-side);
      }
      const gust=windowLevel(s,141,158,166,174)+windowLevel(s,183,190,192,201);
      if (gust && every(2.5)) sound(t,420,0,2.4,.74,.12*gust,side,1.4);
    } else if (story === "braise") {
      const hearth=1-windowLevel(s,7,34,148,174);
      mix.fire=Math.max(mix.fire,.85*hearth);
      const echo=windowLevel(s,81,105,129,153);
      if(echo && every(1.6)) {
        const hz=[392,494,587,784][Math.floor(s/1.6)%4];
        sound(t,hz,hz*.998,3.8,.18,.018*echo,side);
        sound(t+.42,2*hz,2*hz,2.1,.04,.008*echo,-side);
      }
      if(cue(173)) sound(t,2100,0,.32,.003,.26,0,1.3);
      const u=windowLevel(s,6,45,128,174);
      if (u && every(.54)) sound(t,1318+side*220,1864+side*300,2.48,.04,.019*u,side);
    }
    last=s;
  };
}

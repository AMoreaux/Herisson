import { playFoley } from "./foley.js";
import { audioOutput } from "./master-audio.js";
import { shelterAmbience } from "./camp-audio.js";
import { perspective, reflections, storyStage } from "./story-acoustics.js";

// The selection is always a dry summer night, regardless of the live valley.
export const nightCamp = Object.freeze({
  campMenu: true, altitude: 1840, sun: -20, azimuth: 325, wind: 2, rain: 0,
  fire: 1, fireDistance: 2, firePan: .24, windPan: 0,
});

// The sun follows the rendered scene, including the accelerated seated view.
// Phrases and gusts keep their natural duration on the audio clock.
const clamp = x => Math.max(0, Math.min(1, x));
export function landscapeMix({ indoor, altitude, forest, rock, shore, sun, azimuth, wind, rain, snow, dawn, morning = true, story, walkerDistance = 0, fire = 0, fireDistance = Infinity }) {
  if (indoor) return {
    fire: 0.88, wind: 0.04 + 0.12 * clamp((wind || 0) / 48), rain: 0.08 * clamp((rain || 0) / 6),
    leaves: 0, lake: 0, birds: 0, insects: 0,
  };
  const high = clamp((altitude - 1900) / 800);
  const exposure = forest ? 0.22 : rock ? 1 : 0.38 + high * 0.62;
  const breeze = clamp(wind / 48);
  const shower = clamp(Math.sqrt(rain / 6));
  const day = clamp((sun + 6) / 12);
  const sunrise = clamp(1 - Math.abs(sun - 5) / 16) * clamp((200 - azimuth) / 40);
  const dusk = clamp(1 - Math.abs(sun + 1) / 15) * clamp((azimuth - 160) / 40);
  const habitat = (1 - high) * (rock ? 0.12 : 1) * (1 - shower) * (1 - breeze * 0.8);
  // A few calls from the valley below the pass, falling quiet at the end.
  const calls = !morning || dawn == null ? 0 : 0.35 * clamp((dawn-395)/90) * clamp((620-dawn)/100);
  // In flight, air rushes past the listener even on a still night.
  const slipstream = story === "luciole" ? .32 * clamp((walkerDistance - 4) / 140) : 0;
  return {
    fire: clamp(fire) * clamp(1 - fireDistance / 36) ** 2,
    wind: slipstream + (0.13 + exposure * (0.22 + breeze * 0.65)) * (0.75 + day * 0.25),
    leaves: forest ? (0.2 + 0.7 * breeze) * (snow ? 0.3 : 1) : 0,
    lake: shore == null ? 0 : clamp(1 - shore / 55) ** 2,
    rain: shower * (forest ? 0.65 : 1),
    birds: calls + habitat * (forest ? 1 : 0.55) * day * (0.28 + sunrise * 0.72),
    insects: snow ? 0 : habitat * (forest ? 0.5 : 1) * (0.55 * (1 - day) + 0.45 * dusk),
  };
}

// A single, short, decorrelated stereo noise buffer feeds the ambient bands.
function stereoNoise(ctx) {
  const noise = ctx.createBuffer(2, 4 * ctx.sampleRate, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = noise.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  return noise;
}

function background(ctx, master, noise, impulse, story, levels) {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const stage = impulse && storyStage(ctx, master, source, impulse, story, levels);
  const output = stage ? stage.outside : master;
  const chorus = ctx.createGain(), storm = ctx.createGain();
  chorus.connect(output);
  storm.connect(output);
  source.loop = true;
  let nextGust = 0, nextEmbers = 0;
  const bands = [
    ["fire", 440, 0.9, 0.19],
    ["wind", 185, 0.62, 0.48],
    ["leaves", 1850, 0.78, 0.085],
    ["lake", 620, 1.15, 0.125],
    ["rain", 3900, 0.5, 0.12],
  ].map(([name, hz, q, scale]) => {
    const filter = ctx.createBiquadFilter(), level = ctx.createGain();
    filter.type = "bandpass";
    filter.frequency.value = hz;
    filter.Q.value = q;
    level.gain.value = 0;
    const pan = name === "fire" || name === "wind" || (stage && name === "leaves") ? ctx.createStereoPanner() : null;
    const input = source.connect(filter);
    if (stage && name === "wind") {
      const soft = ctx.createBiquadFilter();
      soft.type = "lowpass";
      soft.frequency.value = 860;
      input.connect(soft).connect(level);
    } else input.connect(level);
    level.connect(pan || output);
    pan?.connect(output);
    return { name, filter, level, scale, pan };
  });
  // Short, independently spaced bursts of filtered noise over the low roar.
  const sparks = ctx.createBiquadFilter(), crackle = ctx.createGain();
  sparks.type = "highpass";
  sparks.frequency.value = 1500;
  crackle.gain.value = 0;
  source.connect(sparks).connect(crackle).connect(bands.find(b => b.name === "fire").pan);
  source.start();
  return {
    thunder: (level, side, t) => thunder(ctx, storm, noise, level, side, t),
    chorus,
    output,
    stop() {
      stage?.stop();
      source.stop(ctx.currentTime + .45);
    },
    update(mix, t, scene, musicLevel, nature) {
      if (stage) {
        const view = perspective(scene);
        stage.update(scene, mix, view, musicLevel, nature, t);
        mix.wind *= view.air;
        mix.leaves *= view.detail;
        mix.lake *= view.detail;
        mix.birds *= view.detail;
        mix.insects *= view.detail;
        // A low gust pushes through the crowns before the fine needles answer.
        const wind = clamp(scene.wind / 48);
        mix.leaves *= .78 + .45 * Math.sin(t * 1.36 + .7 * Math.sin(t * 2.3));
        mix.rain *= .55 + .15 * Math.sin(t * .74);
        mix.fire *= 1.13;
        for (const band of bands) {
          if (band.name === "leaves") {
            band.filter.frequency.setTargetAtTime(810 + 1720 * wind + 310 * Math.sin(t * 1.8), t, .2);
            band.pan.pan.setTargetAtTime(.48 * Math.sin(t * .64) - .32 * (scene.windPan ?? 0), t, .2);
          }
        }
      }
      chorus.gain.setTargetAtTime(levels.chorus ?? 1, t, .04);
      storm.gain.setTargetAtTime(levels.rain ?? 1, t, .04);
      mix.wind *= levels.wind ?? 1;
      mix.leaves *= levels.wind ?? 1;
      mix.fire *= levels.fire ?? 1;
      mix.rain *= levels.rain ?? 1;
      mix.lake *= levels.lake ?? 1;
      if (mix.fire > 0 && Math.random() < 0.32) {
        const at = t + Math.random() * 0.045;
        crackle.gain.setValueAtTime(mix.fire * (stage ? .11 : .066) * (.2 + .8 * Math.random()), at);
        crackle.gain.exponentialRampToValueAtTime(0.00001, at + 0.01 + Math.random() * 0.035);
      }
      const gust = 0.55 + 0.24 * Math.sin(t * 0.53) + 0.2 * Math.sin(t * 1.27);
      const ripple = (0.5 + 0.5 * Math.sin(t * 2.4 + Math.sin(t * 0.71) + 0.4 * Math.sin(t * 1.68))) ** 3;
      for (const { name, filter, level, scale, pan } of bands) {
        if (name === "wind" && mix.wind > .12 && !scene.indoor && t >= nextGust) {
          if (playFoley(ctx, level, "wind", .56, t, .93 + Math.random() * .14))
            nextGust = t + 11 + Math.random() * 14;
        }
        if (name === "fire" && mix.fire > .1 && t >= nextEmbers) {
          if (playFoley(ctx, level, "embers", 1.7, t)) nextEmbers = t + 3 + Math.random() * 3;
        }
        if (pan && name !== "leaves") {
          const side = name === "fire" ? scene.firePan : -0.5 * scene.windPan;
          pan.pan.setTargetAtTime(side || 0, t, 0.14);
        }
        let motion = name === "rain" ? 1 : name === "lake" ? 0.21 + 0.72 * ripple : 0.35 + gust;
        if (stage && name === "fire") motion = .76 + .2 * Math.sin(t * 3.8) + .13 * Math.sin(t * 1.3);
        if (stage && name === "rain") filter.frequency.setTargetAtTime(2350 + 850 * gust, t, .34);
        if (name === "wind") {
          // A sheltered rustle gives way to a brighter gust above the trees.
          const ridge = scene.indoor || scene.forest ? 0 : clamp(((scene.altitude ?? 0) - 1750) / 1200);
          const lift = ridge * (110 + 240 * clamp((scene.wind ?? 0) / 48)) * gust;
          filter.frequency.setTargetAtTime(115 + 200 * gust + lift, t, 0.4);
        }
        level.gain.setTargetAtTime(mix[name] * scale * motion, t, name === "lake" ? 0.23 : 0.75);
      }
    },
  };
}

// The scene sends the arrival, after propagation. A low roll and two
// softer reflections spread across the valley, all on the landscape bus.
function thunder(ctx, output, noise, level, side, at) {
  const t = at + 0.015;
  for (const [delay, gain, bearing] of [[0, 1, side], [0.47, 0.53, -0.62 * side], [1.32, 0.32, 0.35 * side]]) {
    const source = ctx.createBufferSource(), low = ctx.createBiquadFilter();
    const volume = ctx.createGain(), pan = ctx.createStereoPanner();
    const start = t + delay;
    source.buffer = noise;
    source.playbackRate.value = 0.62 + 0.09 * Math.random();
    low.type = "lowpass";
    low.Q.value = 0.78;
    low.frequency.setValueAtTime(165 + 310 * level * gain, start);
    low.frequency.exponentialRampToValueAtTime(78, start + 2.8);
    pan.pan.value = bearing;
    const amplitude = 1.65 * level * gain;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(amplitude, start + 0.075 + 0.12 * (1 - level));
    volume.gain.exponentialRampToValueAtTime(amplitude * 0.33, start + 0.42);
    volume.gain.linearRampToValueAtTime(amplitude * 0.61, start + 0.7);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 3.8);
    source.connect(low).connect(volume).connect(pan).connect(output);
    source.start(start, Math.random() * 0.65);
    source.stop(start + 3.9);
  }
}

function phrase(ctx, output, insect, strength, at, side, pitch) {
  const pan = ctx.createStereoPanner();
  pan.pan.value = side ?? Math.random() * 1.7 - 0.85;
  pan.connect(output);
  if (!insect && pitch == null && playFoley(ctx, pan, "bird", .11 * strength, at, .91 + .18 * Math.random())) return;
  const base = pitch ?? (insect ? 3950 + Math.random() * 550 : 1750 + Math.random() * 1050);
  let t = at + 0.02;
  const notes = insect ? 8 : 2 + Math.floor(Math.random() * 4);
  for (let i = 0; i < notes; i++) {
    const tone = ctx.createOscillator(), gain = ctx.createGain();
    const length = insect ? 0.033 : 0.075 + Math.random() * 0.13;
    const hz = base * (insect ? 1 : 0.88 + Math.random() * 0.3);
    tone.frequency.setValueAtTime(hz, t);
    tone.frequency.exponentialRampToValueAtTime(hz * (insect ? 1.02 : 1.24), t + length * 0.43);
    tone.frequency.exponentialRampToValueAtTime(hz * (insect ? 1 : 0.86 + Math.random() * 0.25), t + length);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime((insect ? 0.028 : 0.042) * strength, t + length * 0.24);
    gain.gain.exponentialRampToValueAtTime(0.00001, t + length);
    tone.connect(gain).connect(pan);
    tone.start(t);
    tone.stop(t + length);
    t += length + (insect ? 0.018 + (i === 3 ? 0.15 : 0) : 0.035 + Math.random() * 0.12);
  }
}

export function storyFade(scene) {
  if (scene?.dawn == null) return 1;
  const t = scene.storySeconds;
  let level = clamp((720 - scene.dawn) / 18);
  if (scene.sleepRemaining != null)
    level *= clamp((scene.campNight?.dreamRemaining ?? scene.sleepRemaining) / 3);
  if (scene.story === "eclipse") level *= 1-clamp((t-95)/20)+clamp((t-130)/11);
  if (scene.story === "frontales") level *= clamp((t-4)/13);
  if (scene.story === "souffle") level *= 1-clamp((t-280)/14);
  return level;
}

// Short, filtered tones on the landscape bus. The muted syllables are
// intentionally unintelligible and never use a player's microphone.
function lodgeSound(ctx, output, door) {
  if (door && playFoley(ctx, output, "latch", .23)) {
    playFoley(ctx, output, "door", .19, ctx.currentTime + .49);
    return;
  }
  if (!door && playFoley(ctx, output, "table", .058)) return;
  const count = door ? 3 : 6;
  for (let i = 0; i < count; i++) {
    const tone = ctx.createOscillator(), gain = ctx.createGain();
    const t = ctx.currentTime + i * (door ? 0.105 : 0.16);
    const hz = door ? [230, 330, 98][i] : 132 + Math.random() * 65;
    tone.type = "triangle";
    tone.frequency.setValueAtTime(hz, t);
    tone.frequency.exponentialRampToValueAtTime(hz * (door ? 0.49 : 0.92), t + 0.12);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(door ? 0.09 : 0.009, t + (door ? 0.005 : 0.065));
    gain.gain.exponentialRampToValueAtTime(0.00001, t + 0.19);
    tone.connect(gain).connect(output);
    tone.start(t);
    tone.stop(t + 0.2);
  }
}

// A single call, then a higher answer across the valley. Sample the wake
// clock so a pause never schedules a burst of missed notes on return.
const dawnCalls = [
  [2, -.55, 1870], [5.4, .64, 2590], [8.6, -.55, 1870],
  [10.5, .64, 2590], [13.5, -.55, 1870], [14.9, .64, 2590],
];

// Short, closely spaced teeth. Only sample the current pull, so pausing
// or leaving the scene cannot queue the rest of the sound.
function zipSound(ctx, bus, noise, t, opening) {
  const speed = Math.sin(Math.PI * opening) ** .5;
  const source = ctx.createBufferSource(), metal = ctx.createBiquadFilter(), level = ctx.createGain();
  source.buffer = noise;
  metal.type = "bandpass";
  metal.frequency.value = 1400 + 1750 * speed;
  metal.Q.value = 1.6;
  source.connect(metal).connect(level).connect(bus);
  level.gain.setValueAtTime(0, t);
  for (let delay = 0; delay < .10; delay += .016 - .009 * speed) {
    level.gain.linearRampToValueAtTime(.14 * speed, t + delay + .002);
    level.gain.linearRampToValueAtTime(.025 * speed, t + delay + .006);
  }
  level.gain.linearRampToValueAtTime(0, t + .115);
  source.start(t, opening);
  source.stop(t + .12);
}

// Render only the current tenth of a second. The caller supplies the same
// zipper opening and fabric tension as the animation, in both directions.
export function storageSound(ctx, bus, noise, now, frame, previous) {
  if (!frame || frame.time === previous?.time) return;
  if (frame.zip > 0 && frame.zip < 1) zipSound(ctx, bus, noise, now, frame.zip);
  const drop = frame.drop && !previous?.drop;
  if (!drop && !frame.cloth) return;
  const source = ctx.createBufferSource(), fabric = ctx.createBiquadFilter(), level = ctx.createGain();
  source.buffer = noise;
  fabric.type = drop ? "lowpass" : "bandpass";
  fabric.frequency.value = drop ? 240 : 570 + 640 * frame.cloth + 170 * Math.sin(frame.time * 8);
  fabric.Q.value = drop ? 2 : .8;
  source.connect(fabric).connect(level).connect(bus);
  level.gain.setValueAtTime(0, now);
  level.gain.linearRampToValueAtTime(drop ? .72 : .108 * frame.cloth, now + (drop ? .006 : .032));
  level.gain.linearRampToValueAtTime(0, now + .13);
  source.start(now, frame.time % 3);
  source.stop(now + .14);
}

export function landscapeAmbience(ctx, levels = {}) {
  let inside = false;
  let bed, output, expiry, next = 0, insect, lastThunder, reply;
  let noise, impulse, story, adventure, lastSeconds, lastPoll;
  let lastWake = -1, lastStorage;
  const shelter = shelterAmbience(ctx, levels);
  function stop() {
    shelter(null, 0);
    stopBed();
  }
  function stopBed() {
    reply = null;
    if (!bed) return;
    output.gain.setTargetAtTime(0, ctx.currentTime, 0.055);
    bed.stop();
    bed = null;
  }
  return (scene, volume, musicLevel = .65, nature = 1) => {
    clearTimeout(expiry);
    if (!scene || !volume) return stop();
    const t = ctx.currentTime;
    const jump = scene.story && (scene.storySeconds < lastSeconds ||
      Math.abs(scene.storySeconds - lastSeconds - (t - lastPoll)) > .65);
    const trail = !!scene.adventure && !scene.indoor;
    if (scene.story !== story || jump || trail !== adventure || (scene.wakeSeconds != null) !== (lastWake >= 0)) {
      stopBed();
      if (scene.story !== story || jump) lastThunder = undefined;
    }
    adventure = trail;
    story = scene.story;
    lastSeconds = scene.storySeconds;
    lastPoll = t;
    if (!bed) {
      output = ctx.createGain();
      output.gain.value = 0;
      output.connect(audioOutput(ctx));
      noise ??= stereoNoise(ctx);
      const spatial = story || adventure;
      if (spatial) impulse ??= reflections(ctx);
      bed = background(ctx, output, noise, spatial ? impulse : null, story, levels);
      next = t + (scene.campMenu ? .85 : 2);
    }
    const fade = storyFade(scene);
    output.gain.setTargetAtTime(volume * fade, t, 0.12);
    if (scene.indoor && !inside) lodgeSound(ctx, output, true);
    inside = !!scene.indoor;
    shelter(scene, volume * nature, noise);
    const camp = scene.campNight;
    const mix = landscapeMix(camp ? {
      ...scene, ...camp, sun: -20, morning: false,
    } : scene);
    if (camp) mix.rain *= 1 - camp.depth;
    bed.update(mix, t, scene, musicLevel, nature);
    if (scene.thunder && scene.thunder[0] !== lastThunder) {
      const [id, level, side] = scene.thunder;
      lastThunder = id;
      if (!inside) bed.thunder(level, side, t);
    }
    storageSound(ctx, bed.output, noise, t, scene.storage, lastStorage);
    lastStorage = scene.storage;
    if (scene.wakeSeconds != null) {
      const seconds = scene.wakeSeconds;
      if (scene.zip > 0 && scene.zip < 1 && seconds > lastWake)
        zipSound(ctx, bed.output, noise, t, scene.zip);
      const weather = (1 - .8 * clamp(scene.rain / 4)) * (1 - .65 * clamp(scene.wind / 50));
      const habitat = scene.forest ? 1 : scene.snow || scene.altitude > 2500 ? .4 : .75;
      for (const [at, side, pitch] of dawnCalls) {
        if (lastWake < at && seconds >= at && seconds - at < .45)
          phrase(ctx, bed.chorus, false, (.46 + .4 * clamp(seconds / 10)) * weather * habitat, t, side, pitch);
      }
      lastWake = seconds;
    } else {
      lastWake = -1;
    }
    // Give the new chorus a chance to enter after a fast sunset.
    if (insect !== (mix.insects > mix.birds)) {
      insect = mix.insects > mix.birds;
      next = t + (scene.campMenu ? .85 : 2);
    }
    if (inside && t >= next) {
      lodgeSound(ctx, output, false);
      next = t + 5 + Math.random() * 9;
    }
    // Forest birds call from opposite sides. Recheck the habitat on the
    // next poll so a pause, a storm or a closed door cancels the answer.
    const duet = !scene.story && scene.wakeSeconds == null && !insect && scene.forest &&
      mix.birds > .22 && levels.chorus !== 0;
    if (reply && (!duet || t > reply.at + .45)) reply = null;
    if (reply && t >= reply.at) {
      phrase(ctx, bed.chorus, false, .62 * Math.sqrt(mix.birds), t, reply.side, 2240 + 500 * Math.random());
      reply = null;
    }
    if (scene.wakeSeconds == null && t >= next) {
      const strength = Math.max(mix.birds, mix.insects);
      if (strength > 0.065) {
        const side = duet ? (Math.random() < .5 ? -.58 : .58) : undefined;
        phrase(ctx, bed.chorus, insect, Math.sqrt(strength), t, side);
        if (duet) reply = { side: -side, at: t + 1.65 };
        next = scene.campMenu ? t + 1.6 + Math.random() * 3.2
          : t + (insect ? 2 : 4) + (1 - strength) * 7 + Math.random() * 6;
      }
    }
    expiry = setTimeout(stop, 900);
  };
}

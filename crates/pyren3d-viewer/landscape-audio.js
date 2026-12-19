// The sun follows the rendered scene, including the accelerated seated view.
// Phrases and gusts keep their natural duration on the audio clock.
const clamp = x => Math.max(0, Math.min(1, x));
export function landscapeMix({ altitude, forest, rock, shore, sun, azimuth, wind, rain, snow, fire = 0, fireDistance = Infinity }) {
  const high = clamp((altitude - 1900) / 800);
  const exposure = forest ? 0.22 : rock ? 1 : 0.38 + high * 0.62;
  const breeze = clamp(wind / 48);
  const shower = clamp(Math.sqrt(rain / 6));
  const day = clamp((sun + 6) / 12);
  const sunrise = clamp(1 - Math.abs(sun - 5) / 16) * clamp((200 - azimuth) / 40);
  const dusk = clamp(1 - Math.abs(sun + 1) / 15) * clamp((azimuth - 160) / 40);
  const habitat = (1 - high) * (rock ? 0.12 : 1) * (1 - shower) * (1 - breeze * 0.8);
  return {
    fire: clamp(fire) * clamp(1 - fireDistance / 36) ** 2,
    wind: (0.13 + exposure * (0.22 + breeze * 0.65)) * (0.75 + day * 0.25),
    leaves: forest ? (0.2 + 0.7 * breeze) * (snow ? 0.3 : 1) : 0,
    lake: shore == null ? 0 : clamp(1 - shore / 55) ** 2,
    rain: shower * (forest ? 0.65 : 1),
    birds: habitat * (forest ? 1 : 0.55) * day * (0.28 + sunrise * 0.72),
    insects: snow ? 0 : habitat * (forest ? 0.5 : 1) * (0.55 * (1 - day) + 0.45 * dusk),
  };
}

// A single, short, decorrelated stereo noise buffer feeds the ambient bands.
function background(ctx, output) {
  const noise = ctx.createBuffer(2, 4 * ctx.sampleRate, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = noise.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const source = ctx.createBufferSource();
  source.buffer = noise;
  source.loop = true;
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
    const pan = name === "fire" || name === "wind" ? ctx.createStereoPanner() : null;
    source.connect(filter).connect(level).connect(pan || output);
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
    stop: () => source.stop(ctx.currentTime + 0.45),
    update(mix, t, scene) {
      if (mix.fire > 0 && Math.random() < 0.32) {
        const at = t + Math.random() * 0.045;
        crackle.gain.setValueAtTime(mix.fire * (0.012 + 0.054 * Math.random()), at);
        crackle.gain.exponentialRampToValueAtTime(0.00001, at + 0.01 + Math.random() * 0.035);
      }
      const gust = 0.55 + 0.24 * Math.sin(t * 0.53) + 0.2 * Math.sin(t * 1.27);
      const ripple = (0.5 + 0.5 * Math.sin(t * 2.4 + Math.sin(t * 0.71) + 0.4 * Math.sin(t * 1.68))) ** 3;
      for (const { name, filter, level, scale, pan } of bands) {
        if (pan) {
          const side = name === "fire" ? scene.firePan : -0.5 * scene.windPan;
          pan.pan.setTargetAtTime(side || 0, t, 0.14);
        }
        const motion = name === "rain" ? 1 : name === "lake" ? 0.21 + 0.72 * ripple : 0.35 + gust;
        if (name === "wind") filter.frequency.setTargetAtTime(115 + 200 * gust, t, 0.4);
        level.gain.setTargetAtTime(mix[name] * scale * motion, t, name === "lake" ? 0.23 : 0.75);
      }
    },
  };
}

function phrase(ctx, output, insect, strength) {
  const pan = ctx.createStereoPanner();
  pan.pan.value = Math.random() * 1.7 - 0.85;
  pan.connect(output);
  const base = insect ? 3950 + Math.random() * 550 : 1750 + Math.random() * 1050;
  let t = ctx.currentTime + 0.02;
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

export function landscapeAmbience(ctx) {
  let bed, output, expiry, next = 0, insect;
  function stop() {
    if (!bed) return;
    output.gain.setTargetAtTime(0, ctx.currentTime, 0.055);
    bed.stop();
    bed = null;
  }
  return (scene, volume) => {
    clearTimeout(expiry);
    if (!scene || !volume) return stop();
    const t = ctx.currentTime;
    if (!bed) {
      output = ctx.createGain();
      output.gain.value = 0;
      output.connect(ctx.destination);
      bed = background(ctx, output);
      next = t + 2;
    }
    output.gain.setTargetAtTime(volume, t, 0.12);
    const mix = landscapeMix(scene);
    bed.update(mix, t, scene);
    // Give the new chorus a chance to enter after a fast sunset.
    if (insect !== (mix.insects > mix.birds)) {
      insect = mix.insects > mix.birds;
      next = t + 2;
    }
    if (t >= next) {
      const strength = Math.max(mix.birds, mix.insects);
      if (strength > 0.065) {
        phrase(ctx, output, insect, Math.sqrt(strength));
        next = t + (insect ? 2 : 4) + (1 - strength) * 7 + Math.random() * 6;
      }
    }
    expiry = setTimeout(stop, 900);
  };
}

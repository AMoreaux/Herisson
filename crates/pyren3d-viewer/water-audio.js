import { audioOutput } from "./master-audio.js";
// Two mono beds in listener coordinates (right, up, back). The water is
// synthesized locally once per audio context. No streaming or microphone.
export function waterSample(rate, fall, random = Math.random) {
  const pcm = new Float32Array(Math.round(rate * 6));
  let low = 0, middle = 0;
  const bass = 1 - Math.exp(-2 * Math.PI * 180 / rate);
  const mid = 1 - Math.exp(-2 * Math.PI * 1700 / rate);
  for (let i = 0; i < pcm.length; i++) {
    const n = random() * 2 - 1;
    low += (n - low) * bass;
    middle += (n - middle) * mid;
    const phase = i / pcm.length * 2 * Math.PI;
    const surge = 0.87 + 0.08 * Math.sin(phase * 5) + 0.05 * Math.sin(phase * 11);
    pcm[i] = surge * (fall ? 1.53 * low + 0.33 * middle + 0.07 * n : 0.28 * middle + 0.035 * n);
  }
  // Rising, short resonances of bubbles breaking at different depths.
  for (let i = 0; i < (fall ? 120 : 510); i++) {
    const start = Math.floor(random() * pcm.length);
    const hz = 360 + 2600 * random() ** 2;
    const gain = (0.03 + 0.09 * random()) * (fall ? 0.34 : 1);
    for (let j = 0; j < rate * 0.055; j++) {
      const t = j / rate;
      pcm[(start + j) % pcm.length] += gain * Math.sin(2 * Math.PI * hz * t * (1 + t))
        * Math.min(1, t * 850) * Math.exp(-t * 95);
    }
  }
  return pcm;
}

const audibleRadius = fall => fall ? 155 : 70;

export function waterGain(position, fall) {
  const d = Math.hypot(...position);
  const x = Math.min(1, d / audibleRadius(fall));
  return (1 - x * x) ** 2 / (1 + d / (fall ? 25 : 10));
}

export function waterAmbience(ctx) {
  const buffers = [], voices = [];
  let expiry;
  function start(index, t) {
    if (!buffers[index]) {
      const pcm = waterSample(ctx.sampleRate, index === 1);
      const buffer = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
      buffer.copyToChannel(pcm, 0);
      buffers[index] = buffer;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffers[index];
    source.loop = true;
    const pan = ctx.createPanner();
    pan.panningModel = "HRTF";
    // The distance law above already includes the fade at the audible limit.
    pan.rolloffFactor = 0;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const air = ctx.createBiquadFilter();
    air.type = "lowpass";
    air.Q.value = -3;
    source.connect(air).connect(gain).connect(pan).connect(audioOutput(ctx));
    source.onended = () => pan.disconnect();
    source.start(t);
    return { source, pan, gain, air };
  }
  function stop(i, t = ctx.currentTime) {
    const voice = voices[i];
    if (!voice) return;
    voice.gain.gain.setTargetAtTime(0, t, 0.045);
    voice.source.stop(t + 0.3);
    voices[i] = null;
  }
  function mute() {
    stop(0);
    stop(1);
  }
  return (positions, volume) => {
    const t = ctx.currentTime;
    clearTimeout(expiry);
    for (const i of [0, 1]) {
      const p = positions?.[i];
      if (!p || !volume) {
        stop(i, t);
        continue;
      }
      const { pan, gain, air } = voices[i] ??= start(i, t);
      const [x,y,z] = p;
      // The spray recedes before the low roar. Keep the existing distance
      // gain, listener bearing and independent stream/fall volume.
      const distance = Math.min(1, Math.hypot(x, y, z) / audibleRadius(i === 1));
      const cutoff = 1100 + 9200 * (1 - distance) ** 2;
      air.frequency.setTargetAtTime(Math.min(cutoff, ctx.sampleRate * .47), t, .16);
      for (const [param, value] of [[pan.positionX,x], [pan.positionY,y], [pan.positionZ,z],
        // Keep space for thunder near the foot of a waterfall.
        [gain.gain, volume * waterGain(p, i === 1) * (i === 1 ? .65 : 1)]]) {
        param.setTargetAtTime(value, t, 0.05);
      }
    }
    // A hidden 3D scene stops sending frames (home, planning, teardown).
    if (voices.some(Boolean)) expiry = setTimeout(mute, 800);
  };
}

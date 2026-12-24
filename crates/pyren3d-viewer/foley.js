import { assetUrl } from "./public-assets.js";

// One mono atlas, positioned by the existing listener and room. Each cue has
// a silent guard at the end. Times are seconds, independent of sample rate.
const cues = {
  // first offset, slot duration, variations
  stone: [0, .5, 4], grass: [2, .5, 4], leaves: [4, .5, 4], snow: [6, .5, 4],
  ford: [8, .75, 4], scrape: [11, .6, 3],
  exhale: [12.8, .7, 3], inhale: [14.9, .6, 3],
  latch: [16.7, .7, 1], door: [17.4, .7, 1], bird: [18.1, 1.1, 2],
  wind: [20.3, 8.6, 1], embers: [28.9, 2.9, 2], canvas: [34.7, 3.6, 2],
  pole: [41.9, .55, 3], clip: [43.55, .55, 2], bell: [44.65, 1.25, 1], table: [45.9, 1.5, 2],
};

const banks = new WeakMap();

// Only start a fetch after audio has been unlocked. A late download must
// never replay an old contact. The procedural mix also works offline.
export function loadFoley(ctx) {
  if (!ctx.decodeAudioData || banks.has(ctx)) return;
  const bank = { last: new Map() };
  banks.set(ctx, bank);
  return fetch(assetUrl("assets/sons/massif.mp3"))
    .then(r => r.ok ? r.arrayBuffer() : null)
    .then(data => data && ctx.decodeAudioData(data))
    .then(buffer => { if (buffer?.duration >= 48.85) bank.buffer = buffer; })
    .catch(() => {});
}

export function playFoley(ctx, output, name, volume, at = ctx.currentTime, rate = 1) {
  const bank = banks.get(ctx);
  if (!bank?.buffer || !(volume > 0) || !Object.hasOwn(cues, name)) return;
  const [offset, duration, count] = cues[name];
  const last = bank.last.get(name);
  const skip = count > 1 && last !== undefined;
  let index = Math.floor(Math.random() * (skip ? count - 1 : count));
  if (skip && index >= last) index++;
  bank.last.set(name, index);
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = bank.buffer;
  source.playbackRate.value = rate;
  gain.gain.value = volume;
  source.connect(gain).connect(output);
  source.start(at, offset + index * duration, duration - .025);
  return source;
}

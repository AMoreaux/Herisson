import { audioOutput } from "../master-audio.js";

const key = "pyren3d.paraglider.vario";
const unit = x => Math.max(0, Math.min(1, x));

// An updraft slower than the wing's sink doesn't trigger the instrument.
export function varioTone(climb) {
  if (!(climb >= .1)) return null;
  const rate = Math.min(6, climb);
  return { hz: 550 + 160 * rate, period: 1 / (1 + rate) };
}

// Compare the two halves independently. A tip can fold and refill while
// the other half carries most of the load. Ignore small trim fluctuations.
function fabricPulse(f, previous) {
  if (!previous || f.reserve || previous.reserve) return 0;
  if (f.phase === "inflating" && previous.phase === "inflating") {
    const fill = f.canopy?.pressure ?? f.inflation;
    const before = previous.canopy?.pressure ?? previous.inflation;
    return before < .68 && fill >= .68 ? .8 : 0;
  }
  if (f.phase !== "flying" || previous.phase !== "flying" || !f.canopy || !previous.canopy) return 0;
  const left = f.canopy.leftPressure - previous.canopy.leftPressure;
  const right = f.canopy.rightPressure - previous.canopy.rightPressure;
  const change = Math.abs(left) > Math.abs(right) ? left : right;
  if (Math.abs(change) <= .018) return 0;
  // Negative for a softer flap, positive for the brighter snap under load.
  return Math.sign(change) * unit((Math.abs(change) - .018) * 5);
}

export function wingMix(f, t, previous) {
  const { flow, phase, headingDeg, bankDeg = 0, collapse = 0 } = f;
  const flying = phase === "flying";
  // A crosswind moves the entire glider with the air mass. Once airborne
  // only motion through that air is audible, including descent under reserve.
  const cross = flow.windMps * Math.sin((flow.windDirDeg - headingDeg) * Math.PI / 180);
  const air = flying ? Math.hypot(f.airspeedMps, f.sinkMps + flow.liftMps)
    : phase === "running" ? Math.hypot(f.airspeedMps, cross) : flow.windMps;
  const speed = unit(air / 14), roll = bankDeg / 52, rough = flow.turbulence;
  const surge = .5 + .32 * Math.sin(t * 1.13) + .18 * Math.sin(t * 2.61);
  const rush = speed * (.76 + .2 * surge + rough * (.15 + .35 * surge));
  const canopy = f.reserve ? null : f.canopy;
  const pressure = canopy?.pressure ?? (phase === "inflating" ? f.inflation : 1);
  const opening = phase === "inflating" ? Math.sin(Math.PI * pressure) ** 4
    : f.reserve ? Math.sin(Math.PI * f.reserveInflation) : 0;
  const brake = canopy ? Math.max(canopy.leftBrake, canopy.rightBrake) : 0;
  const loss = canopy && flying ? unit((.9 - Math.min(canopy.leftPressure, canopy.rightPressure)) / .8) : 0;
  const slack = f.reserve ? 0 : f.stalled ? 1 : Math.max(loss, Math.abs(collapse));
  const pan = flying ? .5 * roll + .5 * collapse : .45 * Math.tanh(cross / 3);
  const clothPan = canopy ? .15 * pan + .65 * (canopy.leftPressure - canopy.rightPressure)
    + .2 * (canopy.rightBrake - canopy.leftBrake) : pan;
  return {
    speed, rush, pan, clothPan,
    pulse: fabricPulse(f, previous),
    lines: f.reserve || f.stalled ? 0 : rush * speed * pressure * (1 - .3 * brake) * (1 + .6 * Math.abs(roll)),
    lineHz: (430 + 750 * speed) * (.55 + .45 * Math.sqrt(pressure)) * (1 - .12 * brake),
    cloth: unit(.7 * opening + .54 * slack + speed * (.4 * rough + .15 * Math.abs(roll) + .13 * brake)),
  };
}

// A single stereo noise loop feeds the low air rush, the thinner resonance
// of taut lines, and the irregular rustle of ripstop as the cells fill.
function wind(ctx, output) {
  const source = ctx.createBufferSource();
  const noise = ctx.createBuffer(2, 4 * ctx.sampleRate, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = noise.getChannelData(channel);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  source.buffer = noise;
  source.loop = true;
  const side = ctx.createStereoPanner(), fabric = ctx.createStereoPanner();
  side.connect(output);
  fabric.connect(output);
  function band(q, smoothing, target = side) {
    const filter = ctx.createBiquadFilter(), level = ctx.createGain();
    filter.type = "bandpass";
    filter.Q.value = q;
    level.gain.value = 0;
    source.connect(filter).connect(level).connect(target);
    return (t, hz, amount) => {
      filter.frequency.setTargetAtTime(hz, t, smoothing);
      level.gain.setTargetAtTime(amount, t, smoothing);
      return level.gain;
    };
  }
  const rush = band(.66, .18), lines = band(4.5, .12);
  const cloth = band(.9, .036, fabric), pulse = band(.8, .006, fabric);
  source.start();
  const landscape = document.getElementById("landscape-volume");
  const windTrack = document.getElementById("wind-volume");
  let previous, at = -Infinity;
  return (f, t) => {
    if (!f) {
      previous = undefined;
      pulse(t, 600, 0);
      return;
    }
    const mix = wingMix(f, t, t - at <= .35 ? previous : undefined);
    previous = f;
    at = t;
    const volume = (landscape?.valueAsNumber ?? 45) * (windTrack?.valueAsNumber ?? 100) / 10000;
    const rustle = (.5 + .5 * Math.sin(17 * t + 1.7 * Math.sin(6.3 * t))) ** 2;
    side.pan.setTargetAtTime(mix.pan, t, .1);
    fabric.pan.setTargetAtTime(mix.clothPan, t, .044);
    rush(t, 110 + 175 * mix.speed, .44 * volume * mix.rush);
    lines(t, mix.lineHz, .115 * volume * mix.lines);
    cloth(t, 680 + 1130 * rustle, (.06 + .2 * rustle) * volume * mix.cloth);
    // Let the audio clock finish the transient between instrument updates.
    if (mix.pulse) {
      const hz = mix.pulse > 0 ? 1680 : 510;
      pulse(t, hz, .18 * volume * Math.abs(mix.pulse)).setTargetAtTime(0, t + .022, .029);
    }
  };
}

function beep(ctx, output, t, tone) {
  const voice = ctx.createOscillator(), level = ctx.createGain();
  const length = Math.min(.145, tone.period * .48);
  voice.frequency.value = tone.hz;
  level.gain.setValueAtTime(0, t);
  level.gain.linearRampToValueAtTime(.026, t + .012);
  level.gain.linearRampToValueAtTime(.022, t + length * .56);
  level.gain.linearRampToValueAtTime(0, t + length);
  voice.connect(level).connect(output);
  voice.start(t);
  voice.stop(t + length);
}

export function flightAudio() {
  let enabled = true, supported = !!globalThis.AudioContext;
  let ctx, output, air, last;
  try { enabled = localStorage.getItem(key) !== "off"; } catch {}
  function mute() {
    last = undefined;
    air?.(null, ctx.currentTime);
    output?.gain.setTargetAtTime(0, ctx.currentTime, .006);
  }
  function visibility() {
    if (document.hidden) mute();
  }
  function close() {
    if (!ctx) return;
    document.removeEventListener("visibilitychange", visibility);
    ctx.close().catch(() => {});
    ctx = output = air = last = undefined;
  }
  function fail() {
    close();
    supported = false;
  }
  // Creating or resuming a context is reserved for an explicit gesture.
  function unlock() {
    if (!enabled || !supported) return;
    try {
      if (!ctx) {
        ctx = new AudioContext();
        output = ctx.createGain();
        output.gain.value = 0;
        output.connect(audioOutput(ctx));
        air = wind(ctx, output);
        document.addEventListener("visibilitychange", visibility);
      }
      if (ctx.state !== "running") ctx.resume().catch(() => {});
    } catch { fail(); }
  }
  return {
    unlock, close,
    get enabled() { return enabled; },
    get supported() { return supported; },
    toggle() {
      if (!supported) return;
      enabled = !enabled;
      try { localStorage.setItem(key, enabled ? "on" : "off"); } catch {}
      if (enabled) unlock();
      else mute();
    },
    update(f, paused) {
      if (!ctx) return;
      try {
        if (!enabled || !f || paused || document.hidden || ctx.state !== "running") return mute();
        const t = ctx.currentTime;
        output.gain.setTargetAtTime(1, t, .025);
        air(f, t);
        const tone = f.phase === "flying" && varioTone(-f.sinkMps);
        if (!tone) last = undefined;
        else if (last == null || last + tone.period <= t + .06) {
          // Look ahead half a HUD poll to keep a steady cadence. After a
          // delayed frame, start a new beat instead of replaying a backlog.
          last = last == null || last + tone.period < t - .125 ? t : last + tone.period;
          beep(ctx, output, Math.max(t, last), tone);
        }
      } catch { fail(); }
    },
  };
}

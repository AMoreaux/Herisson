// Colour, path of the light, number of lights, first and last frequency (Hz).
export const passages = {
  aube: ["#ffba61", "sunrise", 1, 330, 660],
  lac: ["#9be5ff", "upstream", 24, 288, 432],
  retour: ["#ffce87", "lanterns", 7, 523, 520],
  luciole: ["#dafa77", "dance", 1, 880, 1320],
  orage: ["#d0deff", "flash", 3, 82, 33],
  etoiles: ["#deefff", "scatter", 32, 740, 1480],
  traversee: ["#cddde8", "tunnel", 18, 185, 277],
  songe: ["#bbcaff", "meteor", 1, 1175, 587],
  frontales: ["#fff9dd", "trail", 16, 392, 494],
  gypaete: ["#f6dcc0", "wings", 2, 247, 147],
  goutte: ["#86d8ff", "drop", 1, 988, 440],
  eclipse: ["#ffe0a2", "corona", 36, 196, 98],
  loup: ["#ffd16a", "eyes", 2, 293, 392],
  automnes: ["#ed924b", "leaves", 14, 415, 311],
  braise: ["#ff782e", "embers", 9, 165, 330],
  souffle: ["#d1eade", "pulse", 28, 110, 165],
};

const clamp = x => Math.max(0, Math.min(1, x));
const smooth = x => clamp(x) ** 2 * (3 - 2 * clamp(x));

function path(shape, i, count, t) {
  const u = i / count, angle = 2 * Math.PI * u;
  const x = Math.sin(i * 42), y = Math.cos(i * 17);
  const phase = t * Math.PI * 2;
  switch (shape) {
    case "sunrise": return [0, 16 - 25*t, 2 + 22*t];
    case "upstream": return [x*44, 40*y - 65*t, .7];
    case "lanterns": return [(u-.4)*62, 9*Math.sin(angle)-12*t, 2];
    case "dance": return [22*Math.sin(phase), 9*Math.sin(phase*2)-13*t, 2];
    case "flash": return [x*24, -20+y*8, 35*Math.max(0, 1-Math.abs(t-.34-i*.16)*10)];
    case "scatter": return [x*49*t, y*45*t, 1];
    case "tunnel": return [58*t*t*Math.cos(angle), 58*t*t*Math.sin(angle), 2*t];
    case "meteor": return [48-95*t, -38+65*t, 2];
    case "trail": return [(u-.5)*68, 8*Math.sin(angle+phase)-13*u, .8];
    case "wings": return [(i*2-1)*42*t, -24*t+6*Math.sin(phase), 4];
    case "drop": return [0, -37+65*t*t, 2];
    case "corona": return [13*Math.cos(angle), 13*Math.sin(angle), 1.5];
    case "eyes": return [i*8-4, -2, 1.5];
    case "leaves": return [x*34+12*Math.sin(phase+i), y*20-23+49*t, 1.6];
    case "embers": return [x*17*t, 15-48*t*(.6+u), .8];
    case "pulse": {
      const r = 11-5*Math.cos(phase);
      return [r*Math.cos(angle), r*Math.sin(angle), 1];
    }
  }
}

export function passage(film, story, returning, signal, reveal, finish) {
  const layer = film.querySelector(".ph-passage");
  const camp = layer.querySelector(".ph-camp");
  const [color, shape, count] = passages[story.id];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const duration = reduced ? 900 : returning ? 4700 : 7400;
  layer.style.opacity = returning ? 0 : 1;
  layer.hidden = false;
  layer.style.setProperty("--glow", color);
  film.classList.add("ph-crossing");
  film.scrollTop = 0;
  if (!returning && !reduced) {
    film.querySelector("header").animate(
      [{opacity: 1, visibility: "visible"}, {opacity: 0, visibility: "visible"}],
      {duration: 950, easing: "ease-out"});
  }
  const lights = Array.from({length: reduced || returning ? 0 : count}, () =>
    layer.appendChild(document.createElement("i")));
  const title = document.createElement("div");
  title.className = "ph-caption";
  title.textContent = returning ? story.to : story.title;
  film.append(title);
  const sound = { signal, returning, id: story.id, progress: 0 };
  window.dispatchEvent(new CustomEvent("pyren3d-passage", {detail: sound}));
  let elapsed = 0, last = performance.now(), revealed = false;
  const resetClock = () => { last = performance.now(); };
  document.addEventListener("visibilitychange", resetClock, {signal});
  function frame(now) {
    if (signal.aborted) return;
    if (!document.hidden) elapsed += Math.max(0, now-last);
    last = now;
    const t = sound.progress = clamp(elapsed/duration);
    const journey = returning ? 1-t : t;
    if (!reduced) {
      // Measure in the untransformed frame so the lens follows the sleeper
      // even when a phone rotates. Pass the hearth before moving to the face.
      const img = camp.querySelector("img");
      const near = smooth((journey-.27)/.46), move = smooth(journey/.56);
      const zoom = 1 + 1.1*move + (layer.clientWidth < 600 ? 2 : 3.8)*near;
      const dx = (layer.clientWidth/2-camp.offsetLeft)*move -
        (img.offsetLeft + img.offsetWidth*.74 - camp.offsetWidth/2)*near*zoom;
      const dy = (layer.clientHeight/2-camp.offsetTop-camp.offsetHeight*.48)*move -
        (img.offsetTop + img.offsetWidth*.14 - camp.offsetHeight*.48)*near*zoom;
      camp.style.transform = 'translate(calc(-50% + '+dx+'px),'+dy+'px) scale('+zoom+')';
      layer.querySelector(".ph-wood").style.transform = 'scale('+(1+.32*move)+')';
      const p = clamp((t-.36)/.6);
      lights.forEach((light, i) => {
        const [x,y,size] = path(shape, i, count, p);
        light.style.transform = 'translate('+x+'vmin,'+y+'vmin) scale('+size+')';
        light.style.opacity = Math.sin(Math.PI*p);
      });
    }
    const dissolve = reduced ? smooth(t) : returning ? smooth(t/.32) : smooth((t-.68)/.32);
    layer.style.opacity = returning ? dissolve : 1-dissolve;
    if (returning) camp.style.opacity = smooth((t-.12)/.44);
    title.style.opacity = reduced ? 0 : returning ? smooth(t*5)*(1-smooth((t-.48)*3))
      : smooth((t-.69)*7)*(1-smooth((t-.9)*10));
    if (!returning && !revealed && t >= (reduced ? .12 : .66)) {
      revealed = true;
      reveal();
    }
    if (t < 1) requestAnimationFrame(frame);
    else {
      document.removeEventListener("visibilitychange", resetClock);
      lights.forEach(light => light.remove());
      title.remove();
      if (!returning) {
        layer.hidden = true;
        film.classList.remove("ph-crossing");
      }
      finish();
    }
  }
  requestAnimationFrame(frame);
}

// A band of air rises with the sleeper's breath. A pitched overtone takes
// over as the landscape comes into focus. Follow the visual clock on tab hide.
export function passageVoice(ctx, id) {
  const [, shape, , from, to] = passages[id];
  const air = ctx.createBufferSource(), tone = ctx.createOscillator();
  air.buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const samples = air.buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random()*2-1;
  air.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  const breath = ctx.createGain(), note = ctx.createGain();
  breath.gain.value = note.gain.value = 0;
  air.connect(filter).connect(breath).connect(ctx.destination);
  tone.connect(note).connect(ctx.destination);
  air.start();
  tone.start();
  return (t, level) => {
    const now = ctx.currentTime;
    const inhale = Math.sin(Math.PI * clamp((t-.18)/.57)) ** 2;
    const p = clamp((t-.44)/.56);
    const swell = Math.sin(Math.PI*p) ** 2;
    const thunder = shape === "flash";
    filter.frequency.setTargetAtTime(thunder ? 125 : 480 + 760*inhale, now, .08);
    breath.gain.setTargetAtTime(level*inhale*(thunder ? .55 : .095), now, .07);
    tone.frequency.setTargetAtTime(from*(to/from)**p, now, .07);
    note.gain.setTargetAtTime(level*swell*(thunder ? .05 : .012), now, .065);
    if (t >= 1) {
      air.stop(now+.35);
      tone.stop(now+.35);
    }
  };
}

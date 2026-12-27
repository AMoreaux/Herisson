import { assetUrl } from "./public-assets.js";
import { loadFoley, playFoley } from "./foley.js";
import { audioOutput } from "./master-audio.js";
import { passageVoice } from "./passage.js";
import { outdoorLevel } from "./story-acoustics.js";
import { storyMix } from "./parentheses.js";
import { landscapeAmbience, nightCamp, storyFade } from "./landscape-audio.js";
import { waterAmbience } from "./water-audio.js";

// The journal lives on this device. No wildlife coordinates go to multiplayer.
export const species = [
  [
    "Ours brun",
    "Ursus arctos",
    "Forêts et clairières",
    "Sa bosse à l’épaule et sa tête basse dessinent une silhouette massive. Cherche les ouvertures dans les bois à la tombée du jour.",
  ],
  [
    "Marmotte des Alpes",
    "Marmota marmota",
    "Pelouses rocheuses",
    "Un cri aigu, une tête au-dessus des pierres. La sentinelle se redresse avant de regagner son terrier.",
  ],
  [
    "Isard",
    "Rupicapra pyrenaica",
    "Éboulis et versants raides",
    "Repère son masque sombre et ses deux cornes fines recourbées vers l’arrière. Une harde peut gagner la pente en quelques bonds.",
  ],
  [
    "Gypaète barbu",
    "Gypaetus barbatus",
    "Falaises et crêtes",
    "Des ailes effilées, une poitrine rousse et une longue queue en losange. Il longe le relief en vol plané.",
  ],
  [
    "Vautour fauve",
    "Gyps fulvus",
    "Parois et courants ascendants",
    "Sa queue courte contraste avec ses larges ailes aux extrémités sombres. Plusieurs oiseaux peuvent partager la même ascendance.",
  ],
  [
    "Mouton",
    "Ovis aries",
    "Estives",
    "Les brebis se déplacent par petits groupes dans le pâturage. Les sonnailles signalent leur présence derrière un repli du terrain.",
  ],
  [
    "Vache",
    "Bos taurus",
    "Prairies de montagne",
    "Observe le mouvement du mufle dans l’herbe et les coups de queue. Les cloches résonnent à des hauteurs différentes.",
  ],
];
const keys = {
  book: "pyren3d.carnet.v1",
  world: "pyren3d.habitat.v1",
  sound: "pyren3d.faune.volume",
  water: "pyren3d.water.volume",
  landscape: "pyren3d.landscape.volume",
};
function read(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function store(key, value) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}
export function loadBook(text) {
  try {
    const b = JSON.parse(text);
    return species.map((_, i) => {
      const e = b[i];
      if (
        !Number.isSafeInteger(e?.count) ||
        e.count < 1 ||
        !Array.isArray(e.recent) ||
        !e.recent.length
      )
        return null;
      const check = (r) =>
        r?.kind === i &&
        Number.isFinite(r.stamp) &&
        Math.abs(r.stamp) < 8.64e15 &&
        Number.isFinite(r.alt) &&
        Number.isFinite(r.metres);
      return check(e.first) && e.recent.every(check) ? e : null;
    });
  } catch {
    return species.map(() => null);
  }
}
export function note(book, r) {
  const k = r.kind;
  const entry = book[k] ?? { count: 0, first: r, recent: [] };
  entry.count++;
  entry.recent = [r, ...entry.recent].slice(0, 12);
  book[k] = entry;
}

// Coordinates already use the camera's right/up/front axes, in metres.
// One voice per cue, recomputed as the listener turns, with terrain filtering.
export function positionVoice(voice, s, now, spatial = false) {
  const [, , x, y, z, clear] = s;
  // Close recorded calls can otherwise drown out the campfire. Leave
  // the much softer bells, wingbeats and exploration mix unchanged.
  const trim = spatial && voice.recorded ? .15 : 1;
  for (const [param, value] of [
    [voice.pan.positionX, x],
    [voice.pan.positionY, y],
    [voice.pan.positionZ, z],
    [voice.filter.frequency, clear ? 14500 : 720],
    [voice.level.gain, trim * (clear ? 1 : 0.22)],
  ]) {
    param.setTargetAtTime(value, now, 0.038);
  }
}
function ambience() {
  let ctx, master, water, landscape;
  const muted = read(keys.sound, "0.55");
  let volume = Number.isFinite(+muted) ? Math.max(0, Math.min(1, +muted)) : 0.55;
  function volumeControl(id, key, fallback, mute) {
    const slider = document.getElementById(id);
    const label = slider.parentElement.querySelector("output");
    const saved = key ? Number(read(key, String(fallback))) : fallback;
    slider.value = Math.round(100 * (Number.isFinite(saved) ? saved : fallback));
    const paint = () => { label.value = slider.valueAsNumber ? slider.value + " %" : "Coupé"; };
    paint();
    slider.oninput = () => {
      if (key) store(key, String(slider.valueAsNumber / 100));
      paint();
      unlock();
      if (!slider.valueAsNumber) mute?.();
    };
    return () => slider.valueAsNumber / 100;
  }
  const masterVolume = volumeControl("master-volume", "pyren3d.master.volume", 1);
  const waterVolume = volumeControl("water-volume", keys.water, volume ? 0.45 : 0, () => water?.([], 0));
  const landscapeVolume = volumeControl("landscape-volume", keys.landscape,
    volume || waterVolume() ? 0.45 : 0, () => landscape?.(null, 0));
  const haltVolume = volumeControl("halt-volume", null, .3);
  const levels = {};
  for (const slider of document.querySelectorAll("input[data-track]")) {
    const track = slider.dataset.track;
    const value = volumeControl(slider.id, "pyren3d.landscape." + track, 1);
    levels[track] = value();
    slider.addEventListener("input", () => { levels[track] = value(); });
  }
  const samples = new Map(),
    voices = new Set(),
    cooldowns = new Map();
  function unlock() {
    if ((!volume && !waterVolume() && !landscapeVolume()) || !window.AudioContext) return;
    if (!ctx) {
      ctx = new AudioContext();
      loadFoley(ctx);
      water = waterAmbience(ctx);
      landscape = landscapeAmbience(ctx, levels);
      master = ctx.createGain();
      master.gain.value = volume;
      master.connect(audioOutput(ctx));
      for (const [k, name] of [
        [1, "marmotte"],
        [5, "mouton"],
        [6, "vache"],
      ]) {
        fetch(assetUrl(`assets/faune/${name}.mp3`))
          .then((r) => r.arrayBuffer())
          .then((b) => ctx.decodeAudioData(b))
          .then((b) => samples.set(k, b))
          .catch(() => {});
      }
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
  }
  for (const event of ["pointerdown", "keydown"])
    window.addEventListener(event, unlock, { capture: true });
  let stamp;
  window.addEventListener("adventure-stamp", async () => {
    if (!ctx || ctx.state !== "running" || !landscapeVolume() || document.hidden) return;
    try {
      stamp ??= fetch(assetUrl("assets/tampon.mp3")).then(r => r.arrayBuffer()).then(b => ctx.decodeAudioData(b));
      const buffer = await stamp;
      if (ctx.state !== "running" || document.hidden || !document.body.hasAttribute("data-adventure")) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const level = ctx.createGain();
      level.gain.value = landscapeVolume();
      source.connect(level).connect(audioOutput(ctx));
      source.start();
    } catch { stamp = null; }
  });
  function sound(s, bell, spatial) {
    const [, k, , , , , , motion, seed] = s;
    const t = ctx.currentTime;
    const pan = new PannerNode(ctx, {
      panningModel: "HRTF",
      distanceModel: "inverse",
      refDistance: 6,
      rolloffFactor: 0.83,
    });
    const filter = ctx.createBiquadFilter(),
      level = ctx.createGain(),
      mix = ctx.createGain();
    mix.connect(filter).connect(level).connect(pan).connect(master);
    const voice = { pan, filter, level, id: s[0], recorded: !bell && samples.has(k) };
    for (const [param, n] of [
      [pan.positionX, s[2]],
      [pan.positionY, s[3]],
      [pan.positionZ, s[4]],
      [level.gain, 0],
    ])
      param.value = n;
    positionVoice(voice, s, t, spatial);
    voices.add(voice);
    let source;
    if (k === 0 || k === 2 || k === 3 || k === 4) {
      // Soft, filtered foley for brush, scree and the air moved by a wing.
      const wings = k === 3 || k === 4;
      const duration = wings ? 0.48 : k === 0 ? 0.36 : 0.19;
      const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const fraction = i / data.length;
        const envelope = wings
          ? Math.sin(Math.PI * fraction) ** 2
          : Math.min(fraction * 42, 1) * Math.exp(-5 * fraction);
        data[i] = (Math.random() * 2 - 1) * envelope;
      }
      source = ctx.createBufferSource();
      source.buffer = buf;
      const tone = ctx.createBiquadFilter();
      tone.type = "lowpass";
      tone.frequency.value = wings ? 490 : k === 0 ? 810 : 3800;
      mix.gain.value = wings ? 0.33 : k === 0 ? 0.38 : 0.16;
      source.connect(tone).connect(mix);
      source.start();
    } else if (bell) {
      if (k === 6) source = playFoley(ctx, mix, "bell", .17, t, .85 + seed);
      if (!source) {
        // Inharmonic overtones of a suspended bronze livestock bell.
        const fundamental = (k === 5 ? 630 : 390) * (0.86 + seed * 0.32);
        for (const ratio of [2.78, 1.52, 4.16, 1]) {
          source = ctx.createOscillator();
          source.frequency.value = fundamental * ratio;
          const env = ctx.createGain();
          env.gain.setValueAtTime(0, t);
          env.gain.linearRampToValueAtTime((0.053 + motion * 0.038) / ratio, t + 0.006);
          env.gain.exponentialRampToValueAtTime(0.0001, t + 1.5 / Math.sqrt(ratio));
          source.connect(env).connect(mix);
          source.start();
          source.stop(t + 1.55);
        }
      }
    } else {
      source = ctx.createBufferSource();
      source.buffer = samples.get(k);
      source.playbackRate.value = 0.94 + seed * 0.12;
      // Raw bleat peaks 22 dB below the cow. Keep a little distance
      // between species even at the same position (+15.6 / -3.1 dB).
      mix.gain.value = k === 1 ? .68 : k === 5 ? 6 : .7;
      source.connect(mix);
      source.start();
    }
    source.onended = () => {
      voices.delete(voice);
      pan.disconnect();
    };
  }
  // The valley continues to render behind the selection. Only one scene
  // owns the landscape bus, including while the menu is muted.
  let inMenu = false, quiet = false;
  window.addEventListener("pyren3d-night-menu", ({ detail: { button, signal } }) => {
    inMenu = true;
    water?.([], 0);
    landscape?.(null, 0);
    master?.gain.setTargetAtTime(0, ctx.currentTime, .04);
    button.hidden = !window.AudioContext || !landscapeVolume();
    function play() {
      const audible = !quiet && !document.hidden && ctx?.state === "running";
      button.setAttribute("aria-pressed", String(audible));
      button.title = audible ? "Couper le son du bivouac" : "Écouter le bivouac";
      landscape?.(nightCamp, audible ? landscapeVolume() : 0);
    }
    button.onclick = () => {
      quiet = button.getAttribute("aria-pressed") === "true";
      if (!quiet) unlock();
      play();
    };
    if (!quiet && !button.hidden) unlock();
    play();
    const timer = setInterval(play, 115);
    document.addEventListener("visibilitychange", play, { signal });
    signal.addEventListener("abort", () => {
      clearInterval(timer);
      landscape?.(null, 0);
      inMenu = false;
    }, { once: true });
  });
  window.addEventListener("pyren3d-passage", ({detail}) => {
    if (!ctx || storyMix.muted || !landscapeVolume()) return;
    const { signal, returning, id } = detail;
    const voice = returning ? null : passageVoice(ctx, id);
    inMenu = true;
    water([], 0);
    master.gain.setTargetAtTime(0, ctx.currentTime, .04);
    let timer;
    function finish() {
      clearInterval(timer);
      signal.removeEventListener("abort", finish);
      voice?.(1, 0);
      if (inMenu) landscape(null, 0);
      inMenu = false;
    }
    function tick() {
      const t = detail.progress;
      if (t >= 1) return finish();
      const level = document.hidden ? 0 : landscapeVolume()*storyMix.nature;
      if (voice) voice(t, level);
      if (inMenu && !returning && t >= .65) {
        landscape(null, 0);
        inMenu = false;
      }
      if (inMenu) {
        const gain = returning ? Math.min(1, t*2) : Math.min(1+t, (.65-t)*4);
        landscape(nightCamp, quiet ? 0 : gain*level);
      }
    }
    signal.addEventListener("abort", finish, {once:true});
    timer = setInterval(tick, 65);
    tick();
  });
  // The room HUD ticks every 160 ms in both 3D and map mode. Give it
  // exclusive control of the same landscape bus until the room closes.
  let inHut = false;
  window.pyrenHutSound = (room, state) => {
    // The guardian stays mounted under the practice flight.
    if (!room || document.getElementById("massif-flight")?.open) {
      if (inHut && !inMenu) landscape?.(null, 0);
      inHut = false;
      return;
    }
    inHut = true;
    if (inMenu || !ctx) return;
    const { journal, weather } = state;
    const active = masterVolume() > 0 && !state.paused && !state.idlePaused && !journal.rest && !window.pyrenFieldGuideOpen();
    const reading = room.hasAttribute("data-list") ||
      (document.activeElement !== document.body && !room.contains(document.activeElement));
    update([], active, [], {
      indoor: true, hut: journal.room, reading,
      wind: weather?.wind, rain: weather?.snowing ? 0 : weather?.precipMmH,
      shot: room.dataset.shot, shotTime: room.hutShotTime,
      listener: reading || room.dataset.shot ? null : room.hutListener,
    });
  };
  function update(sources, active, flow, habitat) {
    if (inMenu) return;
    if (!ctx) return;
    const scene = active && !document.hidden && !document.body.matches(".course-mode,.home-mode");
    const running = scene && ctx.state === "running";
    const film = habitat?.story;
    const spatial = film || habitat?.adventure;
    const enabled = running && !(film && storyMix.muted);
    const nature = film ? storyMix.nature : 1;
    const outside = habitat?.indoor ? 0 : nature * storyFade(habitat) * outdoorLevel(habitat);
    water(flow, enabled ? waterVolume() * outside : 0);
    const level = enabled ? landscapeVolume() * (habitat?.reading ? .4 : 1) : 0;
    landscape(habitat, level, film ? storyMix.music : haltVolume(), nature);
    const t = ctx.currentTime;
    master.gain.setTargetAtTime(enabled ? volume * outside : 0, t, .04);
    const audible = enabled && volume * outside > 0;
    for (const v of voices) {
      const s = audible && sources.find((p) => p[0] === v.id);
      if (s) positionVoice(v, s, t, spatial);
      else v.level.gain.setTargetAtTime(0, t, 0.03);
    }
    if (!audible || ctx.state !== "running") return;
    const dist = (s) => Math.hypot(s[2], s[3], s[4]);
    for (const s of sources.sort((a, b) => dist(a) - dist(b))) {
      const [, k, , , , , alarm, motion, seed] = s;
      if (voices.size >= 5) break;
      if (k === 0 || k === 2 || k === 3 || k === 4) {
        if (motion > 0.42 && dist(s) < (k === 0 ? 36 : 24) && t >= (cooldowns.get(k) ?? 0)) {
          sound(s, false, spatial);
          cooldowns.set(k, t + (k === 0 ? 0.47 : k === 2 ? 0.28 : 0.62));
        }
        continue;
      }
      if (k === 1 && !alarm) continue;
      const bell = k !== 1 && seed < 0.28 && (motion > 0.1 || alarm);
      const key = k + (bell ? 10 : 0);
      if ((cooldowns.get(key) ?? 0) > t || (!bell && !samples.has(k))) continue;
      sound(s, bell, spatial);
      cooldowns.set(
        key,
        t + (bell ? 1.2 + Math.random() * 3 : k === 1 ? 6 : 15 + Math.random() * 16),
      );
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) update([], false);
  });
  return {
    update(...args) { if (!inHut || args[3]?.practice) update(...args); },
    get volume() {
      return volume;
    },
    set volume(v) {
      volume = v;
      store(keys.sound, String(v));
      unlock();
      if (master) master.gain.setTargetAtTime(v, ctx.currentTime, 0.025);
    },
  };
}

// Original field-guide silhouettes. The species plate stays available before a sighting.
const profiles = [
  "M12 63Q7 49 17 42Q22 28 42 32L57 29Q69 19 77 30L80 26Q86 23 85 32L92 37L99 41L97 46L83 47L76 54L74 70L80 74L66 74L62 57L57 73L48 73L52 58L35 55L29 69L35 74L21 74L19 59L15 71L19 74L8 74Z",
  "M16 74Q5 68 19 66L31 66Q30 56 39 49Q41 38 51 31L53 24Q49 15 57 19Q68 17 74 28L72 32L64 34L61 40L68 44L66 48L59 45Q64 56 58 68L66 73L42 73Q27 77 16 74",
  "M15 42L11 35L21 39Q33 35 56 40L67 28L58 21L71 24Q61 2 58 16Q57 3 65 9L75 23Q68 1 66 8Q69 2 73 9L78 25L88 36L85 39L73 34L62 49L61 72L67 75L58 75L54 54L48 71L51 75L45 75L50 53L32 52L22 61L27 75L22 75L16 61L21 51L14 56L9 73L13 75L6 75L9 54Z",
  "M5 18Q24 20 48 36Q52 23 55 38L76 22L99 16L90 27L94 26L84 34L87 34L75 40L55 47L63 59L51 75L41 60L47 47L24 40L12 32L17 32L8 25L16 28Z",
  "M2 25L16 30L7 21L20 27L15 18L32 26L47 39Q50 25 54 39L68 26L87 18L81 27L95 20L86 29L99 25L88 34L96 32L84 41L91 40L76 50L55 51L60 60Q50 65 40 60L45 51L23 49L10 40L18 41L4 32L15 34Z",
  "M13 46Q8 38 18 34Q18 25 31 27Q39 22 48 26Q56 21 67 27L74 31L88 27L84 33L94 43L91 49L78 45L70 56L67 73L61 73L61 57L55 58L54 73L48 73L49 57L34 56L27 73L21 73L22 57L16 73L11 73L16 54Q7 52 13 46",
  "M11 61L11 40Q13 30 25 31L55 32L70 29L78 30L71 23L83 28L91 21L88 31L97 45L95 50L86 49L76 43L66 55L67 73L60 73L58 54L54 73L48 73L51 54L34 55L27 59L25 73L18 73L20 54L14 71L8 71L15 52L15 37L12 41L13 61Z",
];
function plate(i) {
  const sky = i === 0 ? "#dfa979" : i === 2 ? "#b8cace" : "#e6c6a0";
  const flying = i === 3 || i === 4;
  return `<svg class="fn-plate" viewBox="0 0 400 150" aria-hidden="true">
   <path fill="${sky}" d="M0 0H400V150H0Z"/><circle fill="#fff1cd" cx="280" cy="50" r="32"/>
   <path fill="#9c9991" d="M0 58L39 35 62 57 96 24 141 63 154 54 194 79 261 54 278 67 306 47 341 69 377 46 400 68V150H0Z"/>
   <path fill="#f3e5cf" d="M63 56L96 24 141 63 96 37 86 47 83 43ZM283 63L306 47 335 67 308 56 301 60 300 56Z"/>
   <path fill="#637576" d="M0 63L49 82 79 68 160 102 238 72 271 88 340 57 400 75V150H0Z"/>
   <path fill="#354e50" d="M0 77L60 96 93 86 184 128 277 100 331 98 400 80V150H0Z"/>
   <path fill="#172f32" d="M0 106L50 118 115 131 166 122 210 123 241 126 264 122 321 132 400 108V150H0Z"/>
   <path transform="${flying ? "translate(115 -11) scale(1.55)" : "translate(127 16) scale(1.48)"}" fill="#172829" d="${profiles[i]}"/>
  </svg>`;
}
const date = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const num = (n) => Math.round(Number(n)).toLocaleString("fr-FR");
function mount() {
  const book = loadBook(read(keys.book, "[]"));
  let selection = book.findIndex(Boolean);
  if (selection < 0) selection = 1;
  let durable = true;
  const audio = ambience();
  const panel = document.createElement("dialog");
  panel.id = "fauna";
  panel.setAttribute("aria-labelledby", "fn-title");
  panel.innerHTML = `<header><div><small>PYRÉNÉES · MALADETA</small><h2 id="fn-title">Carnet naturaliste</h2></div>
    <div id="fn-count"></div><button id="fn-close" aria-label="Fermer le carnet" autofocus>×</button></header>
    <div class="fn-body"><nav aria-label="Espèces du massif"></nav><article aria-live="polite"></article></div>
    <footer><label>Son de la faune <input type="range" min="0" max="100" step="1" value="${Math.round(audio.volume * 100)}"><output></output></label>
    <span id="fn-local"></span><a href="assets/CREDITS.md" target="_blank" rel="noopener">Crédits</a></footer>`;
  document.body.append(panel);
  const el = (q) => panel.querySelector(q);
  const volume = el("input");
  const fauna = document.getElementById("fauna-volume");
  function paintVolume() {
    fauna.value = volume.value;
    fauna.parentElement.querySelector("output").value = volume.value === "0" ? "Coupé" : volume.value + " %";
    el("output").textContent = volume.value === "0" ? "Coupé" : volume.value + " %";
  }
  fauna.oninput = () => {
    volume.value = fauna.value;
    volume.oninput();
  };
  volume.oninput = () => {
    audio.volume = +volume.value / 100;
    paintVolume();
  };
  paintVolume();
  el("#fn-close").onclick = () => panel.close();
  panel.onclick = (e) => {
    if (e.target === panel) panel.close();
  };
  const cards = species.map(([name], i) => {
    const b = document.createElement("button");
    b.innerHTML = `<svg viewBox="0 0 100 85" aria-hidden="true"><path fill="currentColor" d="${profiles[i]}"/></svg><span>${name}</span><b></b>`;
    b.onclick = () => {
      selection = i;
      paint();
    };
    el("nav").append(b);
    return b;
  });
  function paint() {
    const i = selection,
      r = book[i],
      s = species[i];
    el("#fn-count").textContent = `${book.filter(Boolean).length} / 7 espèces`;
    el("#fn-local").textContent = durable
      ? "Enregistré sur cet appareil"
      : "Sauvegarde locale indisponible";
    cards.forEach((b, k) => {
      b.setAttribute("aria-pressed", k === i);
      b.querySelector("b").textContent = book[k] ? num(book[k].count) : "·";
      b.title = book[k] ? "Rencontres enregistrées" : "À observer";
    });
    el("article").innerHTML =
      `${plate(i)}<div class="fn-info"><small>${s[2]}</small><h3>${s[0]}</h3><em>${s[1]}</em>
    <p>${s[3]}</p>
    ${
      r
        ? `<h4>${num(r.count)} rencontre${r.count === 1 ? "" : "s"} · Première le ${date.format(r.first.stamp)}</h4>
    ${r.recent
      .map(
        (
          v,
        ) => `<div class="fn-log"><b>${date.format(v.stamp)}</b><span>${num(v.alt)} m d’altitude · à ${num(v.metres)} m</span>
      <span>${v.snow ? "Neige" : v.rain > 0 ? "Pluie" : v.sun < 6 ? "Lumière rasante" : "Temps sec"}${v.temp != null ? " · " + num(v.temp) + " °C" : ""} · vent ${num(v.wind * 3.6)} km/h</span></div>`,
      )
      .join("")}`
        : `<h4>À observer</h4><p>En vue Carte ou Trail, garde l’animal en vue un instant. Le carnet note automatiquement chaque rencontre, une fois par groupe.</p>`
    }
    </div>`;
    el("article").scrollTop = 0;
  }
  window.openNaturalist = () => {
    if (
      panel.open ||
      document.querySelector("dialog[open]") ||
      document.body.classList.contains("course-mode")
    )
      return;
    const resume = window.holdForJournal?.();
    panel.onclose = () => resume?.();
    paint();
    panel.showModal();
  };
  document.getElementById("fauna-open").onclick = window.openNaturalist;
  window.addEventListener(
    "keydown",
    (e) => {
      if (document.body.hasAttribute("data-race-shot")) return;
      if (panel.open) {
        e.stopImmediatePropagation();
        if (e.key === "Escape" || (e.shiftKey && e.code === "KeyN")) {
          e.preventDefault();
          panel.close();
        }
        return;
      }
      if (
        !e.repeat &&
        e.shiftKey &&
        e.code === "KeyN" &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.target.closest?.("input,textarea,select,[contenteditable=true]")
      ) {
        e.stopImmediatePropagation();
        e.preventDefault();
        window.openNaturalist();
      }
    },
    true,
  );
  window.pyrenFieldGuideOpen = () => panel.open;
  window.pyrenHabitat = () => read(keys.world, "[]");
  window.pyrenWildlife = (data) => {
    const { sources, records, active, save, water, landscape } = JSON.parse(data);
    if (save) durable = store(keys.world, JSON.stringify(save));
    if (records.length) {
      for (const r of records) {
        note(book, r);
      }
      durable = store(keys.book, JSON.stringify(book));
      if (panel.open) paint();
    }
    audio.update(sources, active, water, landscape);
  };
}
if (typeof window !== "undefined") mount();

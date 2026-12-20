import { dreamOverlay } from "./dream.js";
// The viewer owns the clock. The controls only read it or request a change.
export const stories = [
  { minutes: 12, id: "aube", title: "Avant que le monde ne s’éveille", from: "Refuge de Vénasque · 4 h 30", to: "Port de Vénasque · 7 h 37" },
  { minutes: 12, id: "lac", title: "Après la pluie", from: "Vallée de Benasque · 14 h 20", to: "Ibón de Villamuerta · 16 h" },
  { minutes: 12, id: "retour", title: "Une lumière au loin", from: "Port de Vénasque · 19 h 50", to: "Refuge de Vénasque · 22 h 55" },
  { minutes: 3, id: "vent", title: "Le bois qui chante", from: "Villamuerta · Le vent se lève", to: "Un silence de neige" },
  { minutes: 4, id: "orage", title: "Le lac des éclairs", from: "Boums de Vénasque · Le ciel gronde", to: "Refuge de Vénasque · La pluie s’est tue" },
  { minutes: 5, id: "etoiles", title: "La nuit en une poignée d’étoiles", from: "Port de Vénasque · Le jour s’efface", to: "La première lumière" },
  { minutes: 10, id: "traversee", title: "De l’autre côté du monde", from: "Sept paysages · Six passages sous la montagne", to: "Un feu sous les Perséides" },
  { minutes: 5, id: "songe", title: "Là où dorment les étoiles", from: "Villamuerta · Une étoile tombe derrière la crête", to: "La braise veille encore" },
];

// Project an uneven rock opening over the live landscape. Its radius
// reaches zero before the viewer changes trails, even at low frame rates.
function passage(film) {
  const wall = document.createElement("div");
  wall.className = "ph-rock";
  wall.hidden = true;
  film.prepend(wall);
  const edge = Array.from({length: 48}, (_, i) => {
    const a = i * Math.PI / 24;
    const r = 1 + .11*Math.sin(7*a) + .05*Math.cos(17*a);
    return [r*Math.cos(a), r*Math.sin(a)];
  });
  return depth => {
    wall.hidden = !depth;
    if (!depth) return;
    const radius = 86 * (1-depth)**2;
    const hole = edge.map(([x,y]) =>
      `calc(50% + ${x*radius}vmax) calc(50% + ${y*radius}vmax)`);
    wall.style.clipPath = `polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,${hole},${hole[0]})`;
    wall.style.filter = `brightness(${1-depth**5})`;
  };
}

// Keep the same fullscreen session when switching stories.
let storyFullscreen = false;
// Shared with the audio renderer only while the dialog is mounted.
export const storyMix = { nature: 1, music: .65, muted: false };

export function parenthese(story) {
  const film = document.createElement("dialog");
  film.id = "parenthese";
  film.setAttribute("aria-label", story.title);
  film.innerHTML = `
    <header>
      <small>Parenthèses &nbsp; / &nbsp; 0${stories.indexOf(story)+1}</small>
      <h1>${story.title}</h1>
      <p>${story.from}</p>
      <div class="ph-play">
        <button data-start disabled>Préparation du sentier…</button>
        <button data-film hidden aria-haspopup="dialog">Film 4K</button>
      </div>
      <nav aria-label="Autres récits">
        ${stories.filter(s => s !== story).sort((a,b) => a.minutes-b.minutes).map(s =>
          `<a href="#vallee/${s.id}"><span>${s.title}</span><span>${s.minutes} min</span></a>`).join("")}
      </nav>
    </header>
    <div class="ph-controls">
      <button data-toggle aria-keyshortcuts="Space">Pause</button>
      <input type="range" min="0" max="${story.minutes*60}" step="1" value="0" aria-label="Position dans le récit">
      <time></time>
      <button data-free>Explorer ici</button>
    </div>
    <div class="ph-tools">
      <button data-sound aria-expanded="false" aria-controls="ph-mix">Son</button>
      <div id="ph-mix" hidden>
        <label>Paysage <input data-mix="nature" type="range" min="0" max="100"><output></output></label>
        <label>Musique <input data-mix="music" type="range" min="0" max="100"><output></output></label>
        <button data-mute></button>
      </div>
      <button data-quality aria-label="Qualité graphique" aria-controls="ph-quality" aria-expanded="false" title="Qualité graphique">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path d="M3 7h4m6 0h8M3 17h8m6 0h4"/><circle cx="10" cy="7" r="3"/><circle cx="14" cy="17" r="3"/>
        </svg>
      </button>
      <div id="ph-quality" hidden></div>
      <button data-screen aria-keyshortcuts="F" hidden>Plein écran</button>
      <button data-home>Accueil</button>
    </div>`;
  document.body.append(film);
  const el = selector => film.querySelector(selector);
  const dream = story.id === "songe" ? dreamOverlay(film) : null;
  const tunnel = story.id === "traversee" ? passage(film) : null;
  const start = el("[data-start]"), toggle = el("[data-toggle]"), slider = el("input");
  const send = (value, seconds) => {
    dream?.move(value, seconds);
    return JSON.parse(window.pyren3dCourse(JSON.stringify({
      action: "hud-control", name: "parenthese", story: story.id, value, seconds,
    })));
  };
  const movie = el("[data-film]");
  let cinema;
  movie.onclick = async () => {
    movie.disabled = true;
    try {
      const { openCinema } = await import("./film.js");
      if (film.isConnected && (!begun || done)) cinema = openCinema(film, story, send, () => { cinema = null; });
    } catch {
      movie.textContent = "Film indisponible";
    } finally {
      movie.disabled = false;
    }
  };
  const clock = seconds => Math.floor(seconds/60) + ":" + String(Math.floor(seconds%60)).padStart(2,"0");
  let ready = false, begun = false, paused = true, done = false, timer, hide;
  const signal = new AbortController();
  const mixer = el("#ph-mix"), sound = el("[data-sound]"), mute = el("[data-mute]");
  function showMixer(open) {
    mixer.hidden = !open;
    sound.setAttribute("aria-expanded", String(open));
  }
  function paintMix() {
    sound.textContent = storyMix.muted ? "Son coupé" : "Son";
    mute.textContent = storyMix.muted ? "Rétablir le son" : "Couper le son";
    for (const range of mixer.querySelectorAll("input")) {
      range.value = Math.round(100 * storyMix[range.dataset.mix]);
      range.nextElementSibling.value = range.value + " %";
    }
  }
  paintMix();
  sound.onclick = () => {
    if (!panel.hidden) showQuality(false);
    showMixer(mixer.hidden);
    wake();
  };
  mute.onclick = () => { storyMix.muted = !storyMix.muted; paintMix(); wake(); };
  mixer.oninput = e => {
    storyMix[e.target.dataset.mix] = e.target.valueAsNumber / 100;
    storyMix.muted = false;
    paintMix();
    wake();
  };
  // Move the wired control into the modal so it remains accessible in fullscreen.
  const panel = el("#ph-quality"), qualityButton = el("[data-quality]");
  const quality = document.getElementById("graphics-quality");
  const marker = document.createComment("graphics-quality");
  qualityButton.hidden = !quality;
  function showQuality(open) {
    panel.hidden = !open;
    qualityButton.setAttribute("aria-expanded", String(open));
    if (open) {
      quality.before(marker);
      panel.append(quality);
    } else if (marker.isConnected) marker.replaceWith(quality);
    wake();
  }
  qualityButton.onclick = () => {
    showMixer(false);
    showQuality(panel.hidden);
  };
  const wake = () => {
    clearTimeout(hide);
    film.classList.remove("ph-quiet");
    if (begun && !done && panel.hidden) hide = setTimeout(() => {
      showMixer(false);
      film.classList.add("ph-quiet");
    }, mixer.hidden ? 2000 : 6500);
  };
  const screen = el("[data-screen]");
  const root = document.documentElement;
  const enter = root.requestFullscreen || root.webkitRequestFullscreen;
  const exit = document.exitFullscreen || document.webkitExitFullscreen;
  const active = () => document.fullscreenElement || document.webkitFullscreenElement;
  screen.hidden = !(enter && exit && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled));
  function syncScreen() {
    if (!active()) storyFullscreen = false;
    screen.textContent = active() ? "Quitter le plein écran" : "Plein écran";
    wake();
  }
  async function toggleScreen() {
    if (screen.hidden || screen.disabled) return;
    screen.disabled = true;
    try {
      if (active()) await exit.call(document);
      else {
        await enter.call(root);
        storyFullscreen = true;
      }
      syncScreen();
    } catch {
      screen.textContent = "Plein écran indisponible";
    } finally {
      screen.disabled = false;
    }
  }
  screen.onclick = toggleScreen;
  for (const event of ["fullscreenchange", "webkitfullscreenchange"])
    document.addEventListener(event, syncScreen, {signal: signal.signal});
  syncScreen();

  function destroy() {
    clearInterval(timer);
    clearTimeout(hide);
    dream?.stop();
    cinema?.close();
    signal.abort();
    const switching = stories.some(s => location.hash === `#vallee/${s.id}`);
    if (!switching) Object.assign(storyMix, { nature: 1, music: .65, muted: false });
    if (storyFullscreen && !switching) {
      storyFullscreen = false;
      if (active() === root) Promise.resolve(exit.call(document)).catch(() => {});
    }
    if (ready) send(location.hash === "#vallee" ? "stop" : "leave");
    if (marker.isConnected) marker.replaceWith(quality);
    film.close();
    film.remove();
  }
  function update(state) {
    if (state.error) {
      movie.hidden = true;
      clearInterval(timer);
      start.textContent = "Retour à l’accueil";
      el("p").textContent = state.error;
      start.disabled = false;
      start.onclick = () => location.replace("#accueil");
      clearTimeout(hide);
      film.className = "";
      return;
    }
    if (state.loading) return;
    ready = true;
    movie.hidden = document.body.hasAttribute("data-mobile") ||
      !(window.VideoEncoder && window.AudioEncoder && window.OfflineAudioContext && window.OffscreenCanvas);
    start.disabled = false;
    const wasDone = done;
    done = state.time >= state.duration;
    paused = state.paused;
    tunnel?.(state.tunnel);
    dream?.sync(state);
    film.classList.toggle("ph-ended", done);
    film.classList.toggle("ph-paused", paused);
    film.style.setProperty("--black", String(Math.max(0, (state.time - state.duration+6)/6)));
    start.textContent = done ? "Revoir le récit" : `Lancer le récit · ${state.duration/60} min`;
    toggle.textContent = paused ? "Reprendre" : "Pause";
    el("p").textContent = done ? story.to : story.from;
    slider.max = state.duration;
    if (!slider.matches(":active")) slider.value = Math.floor(state.time);
    slider.setAttribute("aria-valuetext", clock(state.time));
    el("time").textContent = clock(state.time);
    if (done !== wasDone) wake();
  }
  function play() {
    if (!ready) return;
    showMixer(false);
    begun = true;
    film.classList.add("ph-begun");
    update(send(paused ? "play" : "pause"));
    film.focus();
    wake();
  }
  start.onclick = toggle.onclick = play;
  el("[data-home]").onclick = () => location.replace("#accueil");
  el("[data-free]").onclick = () => location.replace("#vallee");
  slider.oninput = () => { update(send("seek", +slider.value)); wake(); };
  film.oncancel = e => {
    e.preventDefault();
    if (!mixer.hidden) { showMixer(false); sound.focus(); return; }
    if (!panel.hidden) {
      showQuality(false);
      return qualityButton.focus();
    }
    if (active()) return void toggleScreen();
    location.replace(begun ? "#vallee" : "#accueil");
  };
  let lastX, lastY;
  film.onpointermove = e => {
    if (e.clientX === lastX && e.clientY === lastY) return;
    if (film.hasPointerCapture(e.pointerId)) {
      if (e.clientX !== lastX) send("orbit", (lastX-e.clientX)*0.28);
      if (e.clientY !== lastY) send("tilt", (e.clientY-lastY)*0.2);
    }
    lastX = e.clientX;
    lastY = e.clientY;
    wake();
  };
  film.onfocusin = wake;
  film.onpointerdown = e => {
    if (e.target !== sound && !mixer.contains(e.target)) showMixer(false);
    if (!panel.hidden && !panel.contains(e.target) && !qualityButton.contains(e.target)) showQuality(false);
    wake();
    if (!begun || done || e.target !== film || !e.isPrimary) return;
    lastX = e.clientX;
    lastY = e.clientY;
    film.setPointerCapture(e.pointerId);
  };
  film.onwheel = e => {
    if (!begun || done || e.target !== film || e.ctrlKey) return;
    e.preventDefault();
    send("zoom", Math.sign(e.deltaY)*0.12);
    wake();
  };
  film.ondblclick = e => {
    if (begun && !done && e.target === film) send("reset");
  };
  const directions = new Map([
    ["ArrowUp", 1], ["ArrowDown", 2], ["ArrowRight", 4], ["ArrowLeft", 8],
    ["PageUp", 16], ["PageDown", 32],
  ]);
  let held = 0;
  window.addEventListener("keyup", e => {
    if (held & directions.get(e.code)) {
      held &= ~directions.get(e.code);
      send("fly", held);
    }
  }, {signal:signal.signal});
  window.addEventListener("blur", () => {
    if (held) send("fly", held = 0);
  }, {signal:signal.signal});
  window.addEventListener("keydown", e => {
    if (cinema || e.ctrlKey || e.metaKey || e.altKey) return;
    wake();
    if (panel.contains(e.target) || mixer.contains(e.target)) return e.stopImmediatePropagation();
    if (begun && !done && e.target !== slider && directions.has(e.code)) {
      e.preventDefault();
      held |= directions.get(e.code);
      if (!e.repeat) send("fly", held);
    }
    if (e.key.toLowerCase() === "f" && !e.repeat) toggleScreen();
    if (e.code === "Space" && !e.target.closest("button")) {
      e.preventDefault();
      if (!e.repeat) play();
    }
    e.stopImmediatePropagation();
  }, {capture:true, signal:signal.signal});
  document.addEventListener("visibilitychange", () => {
    if (!cinema && document.hidden && ready && !paused) update(send("pause"));
  }, {signal:signal.signal});
  film.showModal();
  timer = setInterval(() => { if (!cinema) update(send(ready ? "status" : "prepare")); }, 200);
  return destroy;
}

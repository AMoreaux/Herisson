import { passage } from "./passage.js";
import { dreamOverlay } from "./dream.js";
// The viewer owns the clock. The controls only read it or request a change.
export const stories = [
  { minutes: 4, id: "aube", title: "Le voleur d’aurore", from: "Au bivouac · Une étincelle emporte le matin", to: "Le dormeur respire encore" },
  { minutes: 4, id: "lac", title: "Le lac à l’envers", from: "Au bivouac · La pluie retourne aux étoiles", to: "Le dormeur respire encore" },
  { minutes: 5, id: "retour", title: "Le fil des lanternes", from: "Au bivouac · Une cloche appelle au loin", to: "Le dormeur respire encore" },
  { minutes: 3, id: "luciole", title: "À la lueur d’une luciole", from: "La Besurta · La nuit prend son envol", to: "Vénasque · Une dernière lueur sur l’eau" },
  { minutes: 4, id: "orage", title: "L’Aneto sous les éclairs", from: "Col de Coronas · Trois frontales sous la pluie", to: "Sommet de l’Aneto · Le jour se lève" },
  { minutes: 5, id: "etoiles", title: "La nuit en une poignée d’étoiles", from: "Port de Vénasque · Le jour s’efface", to: "La première lumière" },
  { minutes: 10, id: "traversee", title: "De l’autre côté du monde", from: "Vingt paysages · De la brume aux étoiles", to: "Un feu sous les Perséides" },
  { minutes: 5, id: "songe", title: "Là où dorment les étoiles", from: "Villamuerta · Une étoile tombe derrière la crête", to: "La braise veille encore" },
  { minutes: 5, id: "frontales", title: "La nuit des mille frontales", from: "La Renclusa · Un fleuve de lumière", to: "Aneto · Les derniers feux de la nuit" },
  { minutes: 4, id: "gypaete", title: "Le souffle du gypaète", from: "Maladeta · Le vide sous les ailes", to: "Le ciel pour seule terre" },
  { minutes: 5, id: "goutte", title: "La mémoire de l’eau", from: "Au cœur du nuage · Une goutte se détache", to: "Villamuerta · Le ciel à la surface" },
  { minutes: 4, id: "eclipse", title: "L’éclipse", from: "Col de Coronas · Il fait encore jour", to: "Le premier rayon sur la neige" },
  { minutes: 3, id: "loup", title: "Les yeux de la nuit", from: "La Besurta · Sur la piste de la meute", to: "On lui répond dans la vallée" },
  { minutes: 4, id: "automnes", title: "Mille automnes", from: "La Renclusa · La neige recule", to: "Les pierres gardent la chaleur de l’été" },
  { minutes: 3, id: "braise", title: "La dernière braise", from: "La Besurta · Une étincelle s’échappe", to: "Un autre feu, de l’autre côté du col" },
  { minutes: 5, id: "souffle", title: "La montagne respire", from: "Vallée de Benasque · Le premier frisson", to: "Tout près du sommet, le silence" },
];

// Keep the same fullscreen session when switching stories.
let storyFullscreen = false;
// Shared with the audio renderer only while the dialog is mounted.
export const storyMix = { nature: 1, music: .65, muted: false };

export function storiesByDuration(filter) {
  return stories.filter(s => filter === "all" || (filter === "short" ? s.minutes <= 5 : s.minutes > 5));
}

function choices(current, selection = stories) {
  return selection.filter(s => s !== current).sort((a,b) => a.minutes-b.minutes).map(s =>
    `<a href="#vallee/${s.id}"><span>${s.title}</span><span>${s.minutes} min</span></a>`).join("");
}

function campScene() {
  const sparks = Array.from({length: 8}, (_, i) =>
    `<i style="--delay:${-i*.41}s;--x:${Math.round(Math.cos(i*3.6)*11)}px"></i>`).join("");
  return `
    <div class="ph-night" aria-hidden="true">
      <div class="ph-meteors"><i></i><i></i><i></i></div>
      <div class="ph-crest"></div><div class="ph-wood"></div>
      <div class="ph-camp"><b></b><img src="/assets/parentheses/sleeper.svg" alt="">${sparks}</div>
    </div>
  `;
}

export function storyMenu() {
  const menu = document.createElement("dialog");
  menu.id = "parenthese";
  menu.setAttribute("aria-label", "Choisir un récit");
  menu.className = "ph-library";
  menu.innerHTML = `${campScene()}
    <div class="ph-library-tools">
      <button data-home>←&nbsp; Accueil</button>
      <button data-night-sound hidden aria-label="Ambiance du bivouac" aria-pressed="false">
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path d="M3 9h4l5-4v14l-5-4H3z"/>
          <path class="ph-on" d="M15.5 9q3 3 0 6M18 5.5q6 6.5 0 13"/>
          <path class="ph-off" d="m16 10 5 5m0-5-5 5"/>
        </svg>
      </button>
      <button data-random><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h2c5 0 8 14 13 14h3m-3-3 3 3-3 3M3 19h2q2 0 5-4m4-6q2-4 4-4h3m-3-3 3 3-3 3"/></svg> Me surprendre</button>
    </div>
    <h1>Parenthèses</h1>
    <div class="ph-duration" role="group" aria-label="Durée du récit">
      <button data-duration="all" aria-pressed="true">Tous les récits</button>
      <button data-duration="short" aria-pressed="false">3 à 5 min</button>
      <button data-duration="long" aria-pressed="false">10 min</button>
    </div>
    <nav aria-label="Récits">${choices()}</nav>`;
  let selection = stories;
  const list = menu.querySelector("nav");
  const filters = menu.querySelectorAll("[data-duration]");
  for (const button of filters) button.onclick = () => {
    for (const option of filters) option.setAttribute("aria-pressed", String(option === button));
    selection = storiesByDuration(button.dataset.duration);
    list.innerHTML = choices(null, selection);
    list.scrollTop = 0;
  };
  menu.querySelector("[data-random]").onclick = () => {
    const story = selection[Math.floor(Math.random() * selection.length)];
    location.hash = "#vallee/" + story.id;
  };
  const leave = () => location.replace("#accueil");
  menu.querySelector("[data-home]").onclick = leave;
  menu.oncancel = e => { e.preventDefault(); leave(); };
  menu.onkeydown = e => e.stopPropagation();
  document.body.append(menu);
  menu.showModal();
  const life = new AbortController();
  window.dispatchEvent(new CustomEvent("pyren3d-night-menu", {
    detail: { button: menu.querySelector("[data-night-sound]"), signal: life.signal },
  }));
  return () => { life.abort(); menu.close(); menu.remove(); };
}

export function parenthese(story) {
  const film = document.createElement("dialog");
  film.id = "parenthese";
  film.setAttribute("aria-label", story.title);
  film.innerHTML = `
    <div class="ph-last-sky" aria-hidden="true"></div>
    <div class="ph-passage" aria-hidden="true">${campScene()}</div>
    <header>
      <small>Parenthèses &nbsp; / &nbsp; ${String(stories.indexOf(story)+1).padStart(2,"0")}</small>
      <h1>${story.title}</h1>
      <p>${story.from}</p>
      <button data-start disabled>Préparation du sentier…</button>
      <nav aria-label="Autres récits">
        ${choices(story)}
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
  const dream = ["aube", "lac", "retour", "songe", "goutte", "braise", "souffle", "gypaete", "automnes"].includes(story.id)
    ? dreamOverlay(film, story.id) : null;
  const start = el("[data-start]"), toggle = el("[data-toggle]"), slider = el("input");
  const send = (value, seconds) => {
    dream?.move(value, seconds);
    return JSON.parse(window.pyren3dCourse(JSON.stringify({
      action: "hud-control", name: "parenthese", story: story.id, value, seconds,
    })));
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
  const chooseStory = () => location.replace("#vallee/recits");
  function syncScreen() {
    // Browsers can consume Escape before the dialog sees it in fullscreen.
    if (!active() && storyFullscreen && !screen.disabled) chooseStory();
    if (!active()) storyFullscreen = false;
    screen.textContent = active() ? "Quitter le plein écran" : "Plein écran";
    wake();
  }
  async function toggleScreen() {
    if (screen.hidden || screen.disabled) return;
    screen.disabled = true;
    try {
      if (active()) {
        storyFullscreen = false;
        await exit.call(document);
      } else {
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

  let crossing = false;
  function cross(returning) {
    crossing = true;
    showMixer(false);
    showQuality(false);
    film.focus();
    passage(film, story, returning, signal.signal, () => {
      begun = true;
      film.classList.add("ph-begun");
      update(send("play"));
    }, () => {
      crossing = false;
      if (returning) chooseStory();
      else wake();
    });
  }
  function destroy() {
    clearInterval(timer);
    clearTimeout(hide);
    dream?.stop();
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
    start.disabled = false;
    const wasDone = done;
    done = state.time >= state.duration;
    paused = state.paused;
    dream?.sync(state);
    film.classList.toggle("ph-ended", done);
    film.classList.toggle("ph-paused", paused);
    film.style.setProperty("--sky", String(Math.max(0, (state.time - state.duration+5)/5)));
    start.textContent = done ? "Revoir le récit" : `Lancer le récit · ${state.duration/60} min`;
    toggle.textContent = paused ? "Reprendre" : "Pause";
    el("p").textContent = done ? story.to : story.from;
    slider.max = state.duration;
    if (!slider.matches(":active")) slider.value = Math.floor(state.time);
    slider.setAttribute("aria-valuetext", clock(state.time));
    el("time").textContent = clock(state.time);
    if (done && !wasDone && !crossing) {
      clearInterval(timer);
      cross(true);
    }
  }
  function play() {
    if (!ready || crossing) return;
    if (!begun) return cross(false);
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
    chooseStory();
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
    if (crossing || !begun || done || e.target !== film || !e.isPrimary) return;
    lastX = e.clientX;
    lastY = e.clientY;
    film.setPointerCapture(e.pointerId);
  };
  film.onwheel = e => {
    if (crossing || !begun || done || e.target !== film || e.ctrlKey) return;
    e.preventDefault();
    send("zoom", Math.sign(e.deltaY)*0.12);
    wake();
  };
  film.ondblclick = e => {
    if (!crossing && begun && !done && e.target === film) send("reset");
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
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) chooseStory();
      return;
    }
    if (crossing) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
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
    if (document.hidden && ready && !paused && !crossing) update(send("pause"));
  }, {signal:signal.signal});
  film.showModal();
  timer = setInterval(() => update(send(ready ? "status" : "prepare")), 200);
  return destroy;
}

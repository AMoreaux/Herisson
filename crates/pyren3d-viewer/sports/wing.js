import { drawFlight } from "./wing-scene.js";

const courses = [
  ["Le grand pré", "Initiation", "Garde le cap et apprends à freiner au bon moment."],
  ["Les lacets", "Intermédiaire", "Le vent pousse à droite. Corrige ta trajectoire par petites touches."],
  ["La traverse", "Expert", "Anticipe les virages pour traverser la vallée malgré le vent de côté."],
];
const keys = { ArrowLeft: "left", ArrowRight: "right", ArrowDown: "brake", Space: "brake" };
const icons = {
  back: "M20 12H4m7-7-7 7 7 7",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2Q12 12 12 14m0 3v.2",
  pause: "M8 5v14m8-14v14",
  wind: "M3 8h10a3 3 0 1 0-3-3M2 12h16a3 3 0 1 1-3 3M5 16h4a2 2 0 1 1-2 2",
  left: "M8 5 2 11l6 6M2 11h10q8 0 8 9",
  right: "m16 5 6 6-6 6m6-6H12q-8 0-8 9",
  brake: "m5 5 7 7 7-7M5 12l7 7 7-7",
  launch: "M3 11Q12-4 21 11Q12 7 3 11Zm2-1 6 8m8-8-6 8m-2 0 1 3 3-2",
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
const measure = m => (m < 10 ? m.toFixed(1).replace(".", ",") : Math.round(m)) + " m";
const speed = mps => Math.round(mps * 3.6) + " km/h";
const distance = (f, p) => Math.hypot(f.position[0] - p.x, f.position[1] - p.y);

export function record(owner, course, state) {
  if (!owner) return 0;
  const key = "herisson.parapente.v1." + owner + "." + course;
  try {
    const saved = Number(localStorage.getItem(key));
    const best = Number.isInteger(saved) && saved > 0 && saved <= 1000 ? saved : 0;
    if (state.status !== "landed" || state.score <= best) return best;
    localStorage.setItem(key, String(state.score));
    return state.score;
  } catch { return 0; }
}

// The arrow indicates a course correction relative to the track over the
// ground. A crosswind can push the pilot sideways despite a centred wing.
export function guidance(state) {
  const { flight: f, gates, target, windFrom, windSpeed } = state;
  if (f.phase === "inflating") return "Gonflage · Laisse monter la voile";
  if (f.phase === "running") return "Course d’élan · Garde les freins libres";
  const gate = gates.find(g => !g.passed && !g.missed);
  const goal = gate ?? target;
  if (!gate && f.clearanceM <= 1.6) return "Freine maintenant et maintiens";
  if (!gate && f.clearanceM < 6) return "Garde la voile à plat · Freine à 1,5 m";
  const rad = Math.PI / 180;
  const east = Math.sin(f.headingDeg * rad) * f.airspeedMps - Math.sin(windFrom * rad) * windSpeed;
  const north = Math.cos(f.headingDeg * rad) * f.airspeedMps - Math.cos(windFrom * rad) * windSpeed;
  const [x, y] = f.position;
  const angle = Math.atan2(goal.x - x, goal.y - y) - Math.atan2(east, north);
  const correction = Math.atan2(Math.sin(angle), Math.cos(angle)) / rad;
  const d = distance(f, goal);
  const aim = Math.abs(correction) < 4 || d < 10 ? "Tout droit" : correction > 0 ? "À droite →" : "← À gauche";
  return `${gate ? "Anneau " + (gates.indexOf(gate) + 1) : "Cible"} à ${measure(d)} · ${aim}`;
}

// This small standalone binary links the same Rust Flight as Aventure.
// Load it only for this route, before acquiring the dialog or any listeners.
export async function loadWing() {
  const { default: init, WingSchool } = await import("../wing-school.js");
  await init();
  return (root, options) => mount(root, options, WingSchool);
}

function mount(root, { owner, onExit, fromRefuge = false }, WingSchool) {
  const exitLabel = fromRefuge ? "Retour au refuge" : "Accueil";
  const dialog = document.createElement("dialog");
  dialog.id = "wing-school";
  dialog.setAttribute("aria-label", "Parapente · Vol de précision");
  dialog.innerHTML = `<canvas aria-label="Vue depuis l’arrière de la voile"></canvas>
    <header>
      <button data-wing="back" aria-label="Retour">${icon("back")}</button>
      <div class="ws-title"><small>Parapente</small><strong></strong></div>
      <button data-wing="help" aria-label="Comment voler">${icon("help")}</button>
      <button data-wing="pause" aria-label="Pause">${icon("pause")}</button>
    </header>
    <div class="ws-info">
      <div><small>Hauteur sol</small><strong data-height></strong></div>
      <div><small>Vitesse sol</small><strong data-speed></strong></div>
      <div><small>Anneaux</small><strong data-rings></strong></div>
    </div>
    <footer>
      <div class="ws-hint"></div>
      <div class="ws-deck">${["left", "brake", "right"].map((id, i) =>
        `<button data-stick="${id}">${icon(id)}${["Gauche", "Freiner", "Droite"][i]}</button>`).join("")}</div>
    </footer>
    <section></section>`;
  root.append(dialog);
  dialog.showModal();
  const find = sel => dialog.querySelector(sel);
  const canvas = find("canvas"), panel = find("section");
  const controls = [...dialog.querySelectorAll("[data-stick]")];
  const hint = find(".ws-hint"), height = find("[data-height]");
  const groundspeed = find("[data-speed]"), rings = find("[data-rings]");
  const held = new Map();
  let selected = 0, school, state, screen, frame, last, disposed = false;
  const button = (op, label, primary = false) =>
    `<button data-wing="${op}" class="${primary ? "ws-primary" : ""}">${label}</button>`;

  function release() {
    held.clear();
    for (const b of controls) b.removeAttribute("data-held");
  }
  function show(name, html = "") {
    screen = name;
    dialog.dataset.screen = name;
    cancelAnimationFrame(frame);
    release();
    panel.hidden = !html;
    panel.innerHTML = html;
    const overlay = name === "pause" || name === "help" || name === "result";
    find("header").inert = overlay;
    if (overlay) panel.setAttribute("role", "dialog");
    else panel.removeAttribute("role");
    dialog.tabIndex = -1;
    (find("section .ws-primary") ?? dialog).focus({ preventScroll: true });
  }
  function paint() {
    // At the course selector, preview the approach before the first gate.
    const preview = screen === "ready" || (screen === "help" && !state.flight.elapsedS);
    const flight = preview ? { ...state.flight, position: [0, 62, 1789], phase: "flying", inflation: 1 } : state.flight;
    drawFlight(canvas, { ...state, flight }, flight.elapsedS);
  }
  function resize() {
    const scale = Math.min(window.devicePixelRatio || 1, 2, 1800 / Math.max(canvas.clientWidth, canvas.clientHeight));
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
    paint();
  }
  function ready(index) {
    selected = index;
    school?.free();
    school = new WingSchool(index);
    state = JSON.parse(school.step(0, 0, 0));
    const [name, , copy] = courses[index];
    const wind = { 0: "N", 330: "NNO", 45: "NE" }[state.windFrom];
    const best = record(owner, selected, state);
    find(".ws-title strong").textContent = name;
    show("ready", `<div class="ws-card">
      <div class="ws-pick" role="group" aria-label="Choisir le parcours">
        ${courses.map(([, title], i) => `<button data-course="${i}" aria-pressed="${i === index}">${title}</button>`).join("")}
      </div>
      <h2>${name}</h2>
      <div class="ws-facts">${icon("wind")} Vent ${wind} ${speed(state.windSpeed)} · Cible Ø ${state.target.radius * 2} m</div>
      <p>Traverse les trois anneaux et pose-toi dans le cercle. ${copy}</p>
      <div class="ws-row">${button("start", icon("launch") + "Décoller", true)}
        <span>${best ? "Record local<br>" + best + " / 1 000" : "Vol école<br>≈ 1 min"}</span></div>
    </div>`);
    paint();
  }
  function update() {
    const f = state.flight;
    const write = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    write(height, measure(f.clearanceM));
    write(groundspeed, speed(f.groundspeedMps));
    write(rings, state.gates.filter(g => g.passed).length + " / 3");
    write(hint, guidance(state));
    dialog.toggleAttribute("data-flare", f.phase === "flying" && f.position[1] > 160 && f.clearanceM <= 1.6);
  }
  function fly() {
    show("playing");
    last = performance.now();
    update();
    paint();
    frame = requestAnimationFrame(advance);
  }
  function advance(now) {
    if (disposed || screen !== "playing") return;
    const dt = Math.min((now - last) / 1000, .2);
    if (dt >= .016) {
      last = now;
      const active = name => controls.find(b => b.dataset.stick === name).hasAttribute("data-held");
      state = JSON.parse(school.step(dt, Number(active("right")) - Number(active("left")), Number(active("brake"))));
      update();
      paint();
      if (state.status !== "active") return finish();
    }
    frame = requestAnimationFrame(advance);
  }
  function finish() {
    const { flight: f, target, gates, status, message, score } = state;
    const best = record(owner, selected, state);
    const landed = status === "landed";
    show("result", `<div class="ws-card">
      <small>${courses[selected][0]} · ${measure(f.distanceM)} parcourus</small>
      <h2>${landed ? "Vol réussi" : "Fin du vol"}</h2><p>${message}</p>
      <div class="ws-facts">${gates.filter(g => g.passed).length} / 3 anneaux
        ${landed ? " · À " + measure(distance(f, target)) + " du centre" : ""}</div>
      <p><strong>${score} / 1 000 pts</strong>${best ? " · Record local " + best : ""}</p>
      ${button("retry", "Revoler", true)}${button("courses", "Choisir un parcours")}${button("leave", exitLabel)}
    </div>`);
  }
  function pause() {
    show("pause", `<div class="ws-card"><h2>Vol en pause</h2>${button("resume", "Reprendre", true)}
      ${button("retry", "Recommencer")}${button("courses", "Changer de parcours")}${button("leave", exitLabel)}</div>`);
  }
  let returnFromHelp;
  function help() {
    returnFromHelp = screen;
    show("help", `<div class="ws-card">
      <small>Parapente · Entraînement</small><h2>Comment voler</h2>
      <p>Laisse la voile se gonfler. La course d’élan est automatique. Freiner à ce stade interrompt le décollage.</p>
      <p>Maintiens Gauche ou Droite pour tourner et relâche pour redresser la voile. Compense le vent par de petites corrections.</p>
      <p>Après le dernier anneau, aligne-toi avec le centre de la cible. À 1,5 m du sol, maintiens Freiner jusqu’au posé.</p>
      <p>150 points par anneau, 250 pour un posé doux et jusqu’à 300 pour la précision. Seuls les posés doux comptent pour le record.</p>
      <p>Clavier · ← et → pour tourner, ↓ ou Espace pour freiner, Échap pour la pause.</p>
      ${button("resume", "Compris", true)}</div>`);
  }
  function resume() {
    if (screen === "help" && returnFromHelp === "ready") ready(selected);
    else fly();
  }
  function back() {
    if (screen === "playing") pause();
    else if (screen === "pause" || screen === "help") resume();
    else onExit();
  }
  function input(id, name) {
    if (name) held.set(id, name);
    else held.delete(id);
    const active = new Set(held.values());
    for (const b of controls) b.toggleAttribute("data-held", active.has(b.dataset.stick));
  }
  dialog.oncancel = e => { e.preventDefault(); back(); };
  dialog.onclick = e => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.course != null) return ready(Number(b.dataset.course));
    switch (b.dataset.wing) {
      case "back": back(); break;
      case "pause": pause(); break;
      case "help": help(); break;
      case "start": fly(); break;
      case "resume": resume(); break;
      case "retry": ready(selected); fly(); break;
      case "courses": ready(selected); break;
      case "leave": onExit(); break;
    }
  };
  for (const b of controls) {
    b.onpointerdown = e => {
      if (screen !== "playing" || e.button !== 0) return;
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      input(e.pointerId, b.dataset.stick);
    };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = e => input(e.pointerId);
    b.oncontextmenu = e => e.preventDefault();
  }
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (screen !== "playing" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "KeyP") { e.preventDefault(); if (!e.repeat) pause(); }
    const key = keys[e.code];
    if (key) {
      e.preventDefault();
      if (!e.repeat) input(e.code, key);
    }
  };
  dialog.onkeyup = e => {
    e.stopPropagation();
    if (keys[e.code]) input(e.code);
  };
  const blur = () => { if (screen === "playing") pause(); };
  const hide = () => { if (document.hidden) blur(); };
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("blur", blur);
  const observer = new ResizeObserver(resize);
  ready(0);
  resize();
  observer.observe(canvas);
  return () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    document.removeEventListener("visibilitychange", hide);
    window.removeEventListener("blur", blur);
    school.free();
    dialog.close();
    dialog.remove();
  };
}

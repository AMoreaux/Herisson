import { followLanguage, gameText } from "./language.js";
import { mountSupplies } from "./pip-supplies.js";

// One frame loop, even when both windows are visible. A pending callback in
// a hidden window can remain suspended indefinitely. Transfer it on each move.
let present;
export function startFrames(frame) {
  let host = window, handle;
  function draw() {
    // Both windows have their own time origin. Rust uses the opener's clock.
    frame(window.performance.now());
    handle = host.requestAnimationFrame(draw);
  }
  present = (target) => {
    host.cancelAnimationFrame(handle);
    host = target;
    handle = host.requestAnimationFrame(draw);
  };
  present(window);
}

// Project the current solo controls into the floating window. Keep the original
// handlers in charge of validation, recording, pause ownership and resumption.
function decisionPanel(overlay, dialog, notice) {
  if (overlay && !overlay.hidden) {
    return {
      detail: [overlay.querySelector("#so-detail"), overlay.querySelector("#so-impact strong")]
        .map(el => el?.textContent).filter(Boolean).join(" · "),
      buttons: [...overlay.querySelectorAll(".so-guard-b button[data-so]")],
    };
  }
  if (dialog?.open) {
    const card = dialog.querySelector("[data-decision]");
    const lamp = !card && dialog.querySelector("[data-light]");
    const section = card || lamp;
    if (!section) return null;
    const message = dialog.querySelector(':scope > [role="status"]')?.textContent;
    const back = dialog.querySelector("[data-back], [data-close-light]") || dialog.querySelector("header button");
    return {
      title: section.querySelector("strong")?.textContent,
      detail: message || section.querySelector("[data-charge]")?.textContent,
      buttons: [...section.querySelectorAll("button[data-race-act]")].filter(b => !b.hidden),
      back,
    };
  }
  if (notice && !notice.hidden && !document.querySelector("dialog[open]"))
    return { buttons: [notice], open: notice };
  return null;
}

function currentPanel(adventure) {
  if (adventure) {
    const dialog = document.getElementById("av-dialog");
    return dialog?.open ? { buttons: [...dialog.querySelectorAll('button[data-av="decide"]')] } : null;
  }
  return decisionPanel(document.getElementById("sortie-overlay"),
    document.getElementById("rh-incidents"), document.getElementById("rh-incident-now"));
}

function renderChoices(container, panel, run, activeRun, adventure) {
  const sources = panel?.buttons ?? [];
  const previous = [...container.children];
  // Keep focus while the timer advances. The source nodes are replaced on
  // a new prompt, even when two consecutive incidents have the same title.
  if (previous.length === sources.length && previous.every((b, i) => b.source === sources[i])) {
    for (const button of previous) button.disabled = button.source.disabled;
    return;
  }
  container.replaceChildren(...sources.map(source => {
    const button = container.ownerDocument.createElement("button");
    button.source = source;
    const hint = source.querySelector("small")?.textContent;
    button.textContent = source === panel.open ? "Décider" :
      source.firstChild?.textContent.trim() || source.textContent.trim();
    button.title = hint || source.title;
    button.disabled = source.disabled;
    if (source.hasAttribute("aria-pressed")) button.setAttribute("aria-pressed", source.getAttribute("aria-pressed"));
    if (source.dataset.so === "guard-end") button.className = "end";
    button.onclick = event => {
      if (event.detail > 1 || activeRun() !== run || source.disabled || !currentPanel(adventure)?.buttons.includes(source)) return;
      for (const other of container.children) other.disabled = true;
      source.click();
    };
    return button;
  }));
}

function instruments(doc, { colors, changeIntensity }) {
  const intensity = doc.querySelector("input");
  const target = doc.querySelector("em");
  function showTarget(value) {
    target.textContent = value + " %";
    intensity.setAttribute("aria-valuetext", target.textContent);
  }
  intensity.oninput = () => {
    if (intensity.disabled) return;
    showTarget(intensity.valueAsNumber);
    changeIntensity(intensity.valueAsNumber, false);
  };
  intensity.onchange = () => {
    if (!intensity.disabled) changeIntensity(intensity.valueAsNumber, true);
  };
  const meter = doc.querySelector('[role="meter"]');
  const label = doc.querySelector("output");
  const track = doc.querySelector("i");
  const route = doc.querySelector(".progress");
  const water = doc.querySelector(".water");
  const energy = doc.querySelector(".energy");
  function gauge(el, reading) {
    el.hidden = !reading;
    if (!reading) return;
    el.lastElementChild.textContent = reading.text;
    el.style.setProperty("--level", Math.max(0, Math.min(100, reading.level)) + "%");
    el.classList.toggle("low", reading.alert);
  }
  let edges;
  return state => {
    const progress = state.indicators?.route || "";
    route.hidden = !progress;
    if (route.textContent !== progress) route.textContent = progress;
    gauge(water, state.indicators?.water);
    gauge(energy, state.indicators?.energy);
    intensity.disabled = state.blocked;
    if (!intensity.matches(":active")) {
      if (intensity.valueAsNumber !== state.intensity) intensity.valueAsNumber = state.intensity;
      showTarget(state.intensity);
    }
    const boundaries = [0, ...state.thresholds.slice(0, 5), 1];
    if (edges !== boundaries.join()) {
      edges = boundaries.join();
      const stops = colors.map((color, i) =>
        color + " " + boundaries[i] * 100 + "% " + boundaries[i + 1] * 100 + "%");
      const zones = "linear-gradient(to right," + stops.join(",") + ")";
      track.style.background = zones;
      intensity.style.setProperty("--zones", zones);
    }
    const percent = Math.max(0, Math.min(100, state.effort * 100));
    track.style.setProperty("--position", percent + "%");
    label.style.color = colors[state.zone];
    label.textContent = (state.zone ? "Z" + state.zone : state.band) + " · " + state.bpm + " bpm";
    meter.title = state.band + " · " + state.bpm + " bpm · " + Math.round(percent) + " %";
    meter.setAttribute("aria-valuenow", Math.round(percent));
    meter.setAttribute("aria-valuetext", meter.title);
  };
}

export function coursePip(button, pause, controls) {
  if (!window.documentPictureInPicture || document.body.hasAttribute("data-mobile")) return () => {};
  const canvas = document.getElementById("viewport");
  let current, pip, timer, stats, toggle, notice, choices, detail, updateInstruments, updateSupplies;
  const changed = () => document.dispatchEvent(new Event("course-pip-change"));

  function paint() {
    pip.document.body.toggleAttribute("data-navigation",
      !!current.adventure && !current.paused && !current.blocked && !current.reason);
    updateInstruments(current);
    updateSupplies(current);
    timer.textContent = current.timer;
    stats.textContent = current.stats;
    const panel = current.reason || current.blocked ? currentPanel(current.adventure) : null;
    const reason = panel?.title || current.reason || (current.blocked ? "Décision en attente" : "");
    notice.hidden = !reason;
    if (notice.textContent !== reason) notice.textContent = reason;
    const description = current.detail || panel?.detail || "";
    if (detail.textContent !== description) detail.textContent = description;
    renderChoices(choices, panel, current.id, () => pip && current?.id, current.adventure);
    const back = panel?.back;
    toggle.disabled = current.blocked && !back;
    toggle.textContent = back ? "Retour" : current.paused ? "Reprendre" : "Pause";
    toggle.onclick = () => {
      if (back) {
        if (currentPanel()?.back === back) back.click();
      } else if (current && !current.blocked) pause();
    };
  }

  button.onclick = async () => {
    if (pip) return pip.close();
    if (!current || button.disabled) return;
    button.disabled = true;
    const run = current.id;
    try {
      const win = await window.documentPictureInPicture.requestWindow({ width: 460, height: 300 });
      if (!current || current.id !== run) return win.close();
      pip = win;
      const marker = document.createComment("viewport");
      canvas.before(marker);
      win.addEventListener("pagehide", () => {
        marker.replaceWith(canvas);
        pip = null;
        timer = stats = toggle = notice = choices = detail = updateInstruments = updateSupplies = null;
        button.setAttribute("aria-pressed", "false");
        present(window);
        changed();
      }, { once: true });
      const doc = win.document;
      doc.title = "Hérisson · Course";
      doc.body.innerHTML = `<style>
        body { margin:0; background:#101923; color:white; font:14px system-ui; }
        canvas { display:block; width:100vw; height:calc(100vh - 48px); pointer-events:none }
        body[data-navigation] canvas { pointer-events:auto; touch-action:none }
        canvas[data-cursor="crosshair"] { cursor:crosshair }
        canvas[data-cursor="not-allowed"] { cursor:not-allowed }
        canvas[data-cursor="grabbing"] { cursor:grabbing }
        footer { display:flex; align-items:center; justify-content:space-between; height:48px; padding:0 10px; gap:10px;
          font-variant-numeric:tabular-nums; white-space:nowrap }
        time { font-weight:700 }
        span { display:block; font-size:11px; color:#d5e0eb }
        label { display:grid; gap:1px; flex:1; max-width:110px; min-width:62px; font:600 12px system-ui; text-align:center }
        em { color:#ffb780; font-style:normal }
        input { appearance:none; width:100%; min-width:0; height:17px; margin:0; background:none; cursor:pointer }
        input::-webkit-slider-runnable-track { height:4px; background:var(--zones); border-radius:4px }
        input::-webkit-slider-thumb { appearance:none; width:12px; height:12px; margin-top:-4px;
          border-radius:50%; background:white; box-shadow:0 0 0 2px #101923,0 0 0 3px #ffffff42 }
        input:focus-visible { outline:1px solid #ffb780; outline-offset:2px; border-radius:5px }
        .summary { position:fixed; inset:8px 8px auto; display:flex; align-items:flex-start; gap:8px; pointer-events:none }
        .progress, .resources { background:#0b1524d9; border-radius:9px;
          padding:6px 9px; font:600 11px/1.3 system-ui; font-variant-numeric:tabular-nums }
        .progress { text-wrap:balance }
        .resources { flex:none; margin-left:auto; display:grid; gap:4px; pointer-events:auto }
        .resources:not(:has(button:not([hidden]))) { display:none }
        .resources button:not([hidden]) { display:flex; align-items:center; gap:5px; justify-content:space-between }
        .resources { padding:3px; gap:0 }
        .resources button { padding:4px 6px; background:none; color:inherit; font:inherit; cursor:pointer }
        .resources button:hover, .resources button:focus-visible { background:#ffffff26 }
        .resources svg { width:13px; height:13px; fill:var(--ink) }
        .resources u { position:relative; width:40px; height:4px; border-radius:4px; background:#ffffff38 }
        .resources u::before { content:""; display:block; height:100%; width:var(--level); background:var(--ink); border-radius:4px }
        .resources .water u::before { position:absolute; width:4px; height:8px; top:-2px; left:clamp(0px,calc(var(--level) - 2px),36px) }
        .water { --ink:#81d6ff }
        .energy { --ink:#ffcd70 }
        .resources .low { --ink:#ff887a; color:var(--ink) }
        .low strong::before { content:"! " }
        .resources strong { min-width:39px; font-weight:600; text-align:right }
        @media(max-width:335px) {
          .resources u { display:none }
        }
        label:has(:disabled) { opacity:.55 }
        [role=meter] { flex:1; max-width:142px; font:600 12px system-ui; text-align:center }
        i { position:relative; display:block; height:5px; border-radius:4px; margin:6px 3px 3px }
        i::after { content:""; position:absolute; left:var(--position); top:50%; transform:translate(-50%,-50%);
          background:white; border:2px solid #101923; width:6px; height:10px; border-radius:5px }
        @media(max-width:410px) {
          footer { padding:0 5px; gap:5px }
          span { font-size:10px }
          [role=meter] { font-size:10px }
          footer button { font-size:11px; padding:5px }
        }
        @media(max-width:335px) { span { display:none } }
        button { border:0; border-radius:8px; background:#ffad70; color:#15212c; padding:8px; font-weight:650 }
        button:disabled { display:none }
        .supply-menu { position:fixed; inset:8px 8px auto auto; margin:0; max-height:calc(100vh - 82px);
          width:min(270px,calc(100vw - 40px)); padding:8px; border:1px solid #ffffff26; border-radius:12px;
          color:white; background:#101923f7; color-scheme:dark }
        .supply-menu::backdrop { background:#0002 }
        .supply-menu h2 { margin:0 6px; font-size:14px }
        .supply-menu button { cursor:pointer; font:600 13px system-ui; color:white; background:#28394c }
        .supply-menu div button { display:block; width:100%; text-align:left; margin-top:5px }
        .supply-menu button:disabled { opacity:.5; cursor:default }
        .supply-menu button[aria-pressed=true] { color:#ffb780 }
        .supply-menu button:hover:not(:disabled) { background:#405269 }
        .supply-note:not(:empty) { position:fixed; bottom:54px; left:50%; transform:translateX(-50%);
          width:max-content; max-width:85vw; padding:6px 10px; border-radius:9px; font-size:12px;
          background:#101923ed; text-align:center; pointer-events:none }
        aside { position:fixed; bottom:56px; left:8px; right:8px; padding:9px; border-radius:12px;
          background:#101923f5; max-height:calc(100vh - 84px); overflow:auto; color-scheme:dark }
        aside:has(b[hidden]) { display:none }
        header { display:flex; align-items:center; justify-content:space-between; gap:6px }
        aside button { cursor:pointer; font:600 13px system-ui; color:white; background:#314357 }
        header button { flex:none; font-size:12px; color:#ffb780; background:transparent; padding:4px }
        p { font-size:12px; line-height:1.35; color:#d5e0eb; margin:4px 0; max-height:18vh; overflow:auto }
        p:empty, nav:empty { display:none }
        nav { display:grid; gap:5px; margin-top:6px; grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr)) }
        nav button:disabled { display:block; opacity:.5; cursor:default }
        nav button:only-child, nav [aria-pressed=true] { background:#ffad70; color:#15212c }
        nav .end { background:#703432 }
        aside button:hover:not(:disabled) { box-shadow:inset 0 0 0 1px #ffb780 }
      </style><footer>
        <div><time></time><span></span></div>
        <div role="meter" aria-label="Effort réel" aria-valuemin="0" aria-valuemax="100"><output></output><i></i></div>
        <label><div>Cible <em></em></div><input type="range" min="0" max="100" step="1" aria-label="Intensité cible"></label>
        <button></button>
      </footer>
      <section class="summary" aria-label="Suivi de la marche">
      <div hidden class="progress"></div>
      <div class="resources">
        <button hidden class="water" aria-haspopup="dialog" title="Bilan hydrique · équilibre à 0 ml">
          <svg viewBox="0 0 24 24" aria-label="Hydratation"><path d="M12 2Q5 11 5 15a7 7 0 0 0 14 0q0-4-7-13Z"/></svg>
          <u></u><strong></strong>
        </button>
        <button hidden class="energy" aria-haspopup="dialog" title="Énergie · glycogène restant">
          <svg viewBox="0 0 24 24" aria-label="Énergie"><path d="M14 2 4 14h7l-1 8 10-13h-7z"/></svg>
          <u></u><strong></strong>
        </button>
      </div>
      </section>
      <dialog class="supply-menu" aria-labelledby="supply-title">
        <header><h2 id="supply-title"></h2><button aria-label="Fermer">×</button></header>
        <div></div>
      </dialog>
      <div role="status" class="supply-note"></div>
      <aside><header><b hidden role="status"></b><button>Onglet ↗</button></header>
      <p></p><nav aria-label="Décisions de course"></nav></aside>`;
      updateInstruments = instruments(doc, controls);
      updateSupplies = mountSupplies(doc, controls);
      timer = doc.querySelector("time");
      stats = doc.querySelector("span");
      toggle = doc.querySelector("button");
      notice = doc.querySelector("b");
      choices = doc.querySelector("nav");
      detail = doc.querySelector("p");
      doc.querySelector("aside header button").onclick = () => window.focus();
      followLanguage(win);
      doc.body.prepend(canvas);
      doc.addEventListener("visibilitychange", changed);
      button.setAttribute("aria-pressed", "true");
      paint();
      present(win);
      changed();
    } catch (error) {
      pip?.close();
      if (error.name !== "AbortError") window.alert(gameText("Impossible d’ouvrir la fenêtre flottante dans ce navigateur."));
    } finally {
      button.disabled = false;
    }
  };
  window.addEventListener("pagehide", () => pip?.close());
  return (state) => {
    if (pip && (!state || current?.id !== state.id)) pip.close();
    current = state;
    button.hidden = !state;
    if (pip && state) paint();
  };
}

// Commands go to the active world only. Never synthesize a click on release.
function send(change) {
  window.pyren3dCourse?.(JSON.stringify({ action: "hud-touch", ...change }));
}

export function transform(a, b, c, d) {
  const angle = (p, q) => Math.atan2(q.y - p.y, q.x - p.x);
  const distance = (p, q) => Math.max(12, Math.hypot(q.x - p.x, q.y - p.y));
  const turn = angle(c, d) - angle(a, b);
  return {
    scale: distance(c, d) / distance(a, b),
    rotation: Math.atan2(Math.sin(turn), Math.cos(turn)) * 180 / Math.PI,
    dy: (c.y + d.y - a.y - b.y) / 2,
  };
}

export function gestures(surface, issue, signal) {
  const points = new Map();
  let start, moved;
  function pointer(e) {
    if (e.pointerType !== "touch") return;
    if (surface.classList.contains("tv-stage") && !document.body.classList.contains("race-tv")) return;
    if (e.type === "pointerdown" && e.target.closest("button,a,input,select")) return;
    const id = e.pointerId;
    const p = { x: e.clientX, y: e.clientY };
    if (e.type !== "pointerdown" && !points.has(id)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.type === "pointerdown") {
      surface.setPointerCapture(id);
      moved = points.size > 0;
      start = p;
      points.set(id, p);
      return;
    }
    const last = points.get(id);
    moved ||= Math.hypot(p.x - start.x, p.y - start.y) > 6;
    if (e.type !== "pointermove") {
      points.delete(id);
      if (!moved && e.type === "pointerup") issue({ tap: true, ...p });
      moved = true;
      return;
    }
    const [a, b] = points.values();
    points.set(id, p);
    if (points.size === 2) issue(transform(a, b, ...points.values()));
    if (points.size === 1 && moved) issue({ dx: p.x - last.x, dy: p.y - last.y });
  }
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"])
    surface.addEventListener(type, pointer, { capture: true, passive: false, signal });
}

// Both the broadcast and WASM renderer get the same animation timestamp.
// Keep one deadline so neither repeats a pose, even if callbacks swap order.
export function mobileClock() {
  const period = 1000 / 30;
  let next, accepted;
  return now => {
    if (now === accepted) return true;
    if (now + 2 < next) return false;
    accepted = now;
    // Allow normal vsync jitter. After a stall resume without a catch-up burst.
    next = (next == null || now - next >= period / 2 ? now : next) + period;
    return true;
  };
}

export const mobileFrameDue = mobileClock();

const batteryKey = "herisson.batterySaver";
let batterySaver;
export function bindBatterySaver(root) {
  const input = root.querySelector("[data-battery-choice]");
  if (!input) return;
  if (batterySaver === undefined) {
    try { batterySaver = localStorage.getItem(batteryKey) === "1"; }
    catch { batterySaver = false; }
  }
  function apply() {
    window.pyren3dMobileFrameDue = mobileFrameDue;
    document.getElementById("viewport")?.toggleAttribute("data-battery-saver", batterySaver);
    for (const choice of document.querySelectorAll("[data-battery-choice]")) {
      choice.checked = batterySaver;
    }
  }
  input.onchange = () => {
    batterySaver = input.checked;
    apply();
    try { localStorage.setItem(batteryKey, batterySaver ? "1" : "0"); }
    catch { /* Keep this session's choice when storage is disabled. */ }
  };
  apply();
}

export function installMobile() {
  window.pyren3dMobileFrameDue = mobileFrameDue;
  document.getElementById("sac-dialog")?.remove();
  document.body.dataset.mobile = "";
  const canvas = document.getElementById("viewport");
  canvas.dataset.mobileMap = "";
  gestures(canvas, send);
}

export const adventureViews = { eyes: "Immersive", chase: "Poursuite", drone: "Drone", map: "Carte" };

export const initialMobileCamera = adventure => adventure ? "drone" : "map";

export function setMobileViews(view, adventure) {
  const names = adventure ? adventureViews : { map: "Carte", drone: "Drone", eyes: "Immersive" };
  view.replaceChildren(...Object.entries(names).map(([key, label]) => new Option(label, key)));
  view.value = initialMobileCamera(adventure);
}

export function mobileView(onChange) {
  const view = document.createElement("select");
  view.className = "mobile-view";
  view.setAttribute("aria-label", "Vue de la caméra");
  setMobileViews(view, false);
  view.onchange = () => onChange(view.value);
  return view;
}

export function installRaceMap(stage, signal, onView) {
  const view = mobileView(onView);
  const centre = document.createElement("button");
  centre.className = "mobile-centre";
  centre.setAttribute("aria-label", "Recentrer sur le coureur");
  centre.title = "Recentrer sur le coureur";
  centre.innerHTML = '<svg aria-hidden="true"><use href="assets/navigation.svg#focus-2"/></svg>';
  centre.onclick = () => send({ reset: true });
  stage.querySelector(".tv-cameras").prepend(centre);
  stage.querySelector(".tv-view").append(view);
  gestures(stage, (change) => {
    if (!change.tap && document.body.classList.contains("race-tv")) send(change);
  }, signal);
}

// Keep the engine's own buttons, including disabled, worn and pending states.
export function mountRaceControls(root, signal) {
  const q = selector => root.querySelector(selector);
  const nav = q(".tv-mobile");
  const rank = nav.querySelector("[data-pane=rank]");
  if (rank) nav.append(rank);
  root.dataset.raceControls = "";
  signal.addEventListener("abort", () => delete root.dataset.raceControls, { once: true });
  const rail = q(".tv-rail");
  const metrics = q(".race-metrics");
  q("[data-kit], [data-drive] > .tv-actions").classList.add("race-kit");
  const showDecision = () => { rail.scrollTop = 0; };
  root.addEventListener("show-race-controls", showDecision, { signal });
  let previous;
  return () => {
    const distance = q(".tv-distance")?.textContent;
    const heart = q(".tv-heart b")?.textContent;
    const alert = q(".tv-gauge.is-strained .tv-caption")?.firstChild?.textContent;
    const text = [distance, heart, alert].filter(Boolean).join(" · ");
    if (metrics.textContent !== text) metrics.textContent = text;
    // Surface a new decision once without interrupting the journal or resetting
    // the user's scroll position on every subsequent live update.
    const decision = q("[data-decision]")?.dataset.decision;
    if (decision && previous !== decision && root.dataset.screen === "run") showDecision();
    previous = decision;
  };
}

// Both engines expose the same station choices, but keep their own click handlers.
export function stationTiles(root, names = { refill: "Plein", cup: "Boire", banana: "Banane", rest: "2 min" }) {
  for (const b of root.querySelectorAll("[data-live-station] .tv-actions button")) {
    const key = b.dataset.stop ?? b.dataset.raceAct;
    if (!names[key]) continue;
    b.setAttribute("aria-label", b.textContent.trim());
    const art = key === "refill" ? "flask" : key;
    b.innerHTML = `<svg aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#${art}"/></svg><span>${names[key]}</span>`;
  }
}

export function drinkStock(button, ml, sips, untreated = false, sip) {
  const volume = Math.round(ml) + " ml";
  const action = sip === 0 ? "Vide" : sip ? "Boire " + Math.round(sip) + " ml" : "Boire";
  const label = action + " · " + sips + (sips === 1 ? " gorgée" : " gorgées") + " · " + volume + (untreated ? " · risque de nausée" : "");
  if (button.dataset.short !== volume) button.dataset.short = volume;
  if (button.dataset.count !== String(sips)) button.dataset.count = sips;
  if (button.title !== label) {
    button.title = label;
    button.setAttribute("aria-label", label);
  }
  return untreated ? action + " ⚠" : action;
}

export function raceConditions(weather, dark, lamp) {
  const reading = (value, unit) => Number.isFinite(value) ? Math.round(value) + " " + unit : "N/D";
  const light = dark == null ? "N/D" : dark ? "Nuit" : "Jour";
  const note = dark && lamp != null ? (lamp ? "Frontale allumée" : "Sans éclairage") : "";
  return `<dl class="race-conditions">
    <div><dt>Vent</dt><dd>${reading(weather?.wind, "km/h")}</dd></div>
    <div><dt>Température</dt><dd>${reading(weather?.temp, "°C")}</dd></div>
    <div><dt>Luminosité</dt><dd>${light}${note ? `<small>${note}</small>` : ""}</dd></div>
  </dl>`;
}

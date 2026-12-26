// The engine rechecks the strip and the weather on launch. The instruments
// below only display readings. Input changes are independent of frame rate.
const round = Math.round;
export function bearing(degrees) {
  const d = (round(degrees) % 360 + 360) % 360;
  return ["N", "NE", "E", "SE", "S", "SO", "O", "NO"][round(d / 45) % 8] + " " + d + "°";
}

export function relativeWind({ heading, from, wind }) {
  const angle = (from - heading) * Math.PI / 180;
  const front = round(wind * Math.cos(angle));
  const side = round(wind * Math.sin(angle));
  if (!front && !side) return "Vent calme";
  return [
    front && (front > 0 ? "Face" : "Arrière") + " " + Math.abs(front) + " km/h",
    side && (side > 0 ? "De droite" : "De gauche") + " " + Math.abs(side) + " km/h",
  ].filter(Boolean).join(" · ");
}

export function flightInputs(keys) {
  const down = new Set(keys.values());
  return { turn: Number(down.has("ArrowRight")) - Number(down.has("ArrowLeft")), brake: Number(down.has("ArrowDown")) };
}

export function mountParaglider(command) {
  const panel = document.createElement("dialog");
  panel.id = "av-wing";
  panel.setAttribute("aria-label", "Parapente");
  panel.innerHTML = `
    <section class="wing-check">
      <header><h2>Parapente</h2><button data-do="close" aria-label="Fermer">×</button></header>
      <p data-wind></p>
      <div class="wing-bearing">
        <button data-do="left" aria-label="Tourner de 15 degrés à gauche">−15°</button>
        <span>
          <svg width="90" height="90" viewBox="-45 -45 90 90" aria-hidden="true">
            <circle r="37" fill="#091e30" stroke="#69869c"/>
            <circle r="33" fill="none" stroke="#537285" stroke-width="4" stroke-dasharray="1 7.64"/>
            <path d="M-19 0 Q0 -16 19 0 L17 7 Q0 -6 -17 7Z" fill="#ff9854"/>
            <path d="M-17 7 0 16 17 7 M0 18V12" fill="none" stroke="#f8ddd0" stroke-width="1.5"/>
            <path d="M0 -21 -5 -14 0 -16 5 -14Z" fill="white"/>
            <path data-arrow d="M0 -43V-25 M-6 -31 0 -25 6 -31" fill="none" stroke="#83e9ff" stroke-width="3.5" stroke-linecap="round"/>
          </svg>
          Cap de départ<b></b>
        </span>
        <button data-do="right" aria-label="Tourner de 15 degrés à droite">+15°</button>
      </div>
      <p data-relative></p><p data-slope></p><strong role="status"></strong>
      <small>Simulation uniquement · Le vol interrompt le chrono à pied. La sauvegarde reste au départ jusqu’à un posé réussi.</small>
      <button data-do="launch">Gonfler et courir</button>
    </section>
    <section class="wing-flight" hidden>
      <div class="wing-readings">
        <header><strong></strong><button data-do="camera">Vue pilote</button><button data-do="pause">Pause</button></header>
        <div class="wing-metrics">
          <span>Hauteur<b></b></span><span>Altitude<b></b></span><span>Sol<b></b></span><span>Vario<b></b></span>
        </div>
        <div data-course></div>
      </div>
      <div class="wing-pilot">
        <button data-do="cancel">Interrompre le décollage</button>
        <div data-pilot hidden>
          <button data-key="ArrowLeft" aria-label="Virer à gauche">←</button>
          <button data-key="ArrowDown">↓ Freiner</button>
          <button data-key="ArrowRight" aria-label="Virer à droite">→</button>
        </div>
      </div>
    </section>
    <section class="wing-done" hidden><h2>Fin du vol</h2><p></p><button data-do="close">Continuer à pied</button></section>`;
  document.body.append(panel);
  const el = selector => panel.querySelector(selector);
  const call = (action, data) => command("paraglider", { command: action, ...data });
  const held = new Map();
  let heading, timer, mode, drag;
  function show(next) {
    mode = next;
    for (const section of panel.children) section.hidden = !section.classList.contains("wing-" + mode);
    panel.dataset.mode = mode;
  }
  function check() {
    const s = call("check", { heading });
    heading = s.heading;
    el("[data-wind]").textContent = `Vent ${round(s.wind)} km/h · Origine ${bearing(s.from)} · Rafales ${round(s.gust)} km/h`;
    el(".wing-bearing b").textContent = bearing(heading);
    el("[data-arrow]").setAttribute("transform", "rotate(" + (s.from - heading) + ")");
    el("[data-relative]").textContent = relativeWind(s);
    el("[data-slope]").textContent = s.grade == null ? "Pente inconnue" :
      `Sur 20 m · ${s.grade < 0 ? "Montée" : "Descente"} de ${round(Math.abs(s.grade))} %`;
    el("[role=status]").textContent = s.blocked || "Voile prête · Piste dégagée";
    el("[data-do=launch]").disabled = !!s.blocked;
  }
  function done(message) {
    clearInterval(timer);
    held.clear();
    drag = null;
    show("done");
    el(".wing-done p").textContent = message;
    el(".wing-done button").focus();
  }
  const metrics = panel.querySelectorAll(".wing-metrics b");
  function update() {
    if (!panel.open) return;
    try {
      if (mode === "check") return check();
      if (mode !== "flight") return;
      const { flight: f, message, paused, eyes, wind, from } = call("state");
      if (!f) return done(message);
      const flying = f.phase === "flying";
      el(".wing-readings strong").textContent = paused ? "En pause" : flying ? bearing(f.headingDeg) :
        f.phase === "running" ? "Course d’élan" : `Gonflage ${round(f.inflation * 100)} %`;
      el("[data-do=camera]").textContent = eyes ? "Poursuite" : "Vue pilote";
      el("[data-do=pause]").textContent = paused ? "Reprendre" : "Pause";
      el("[data-do=cancel]").hidden = flying;
      el("[data-pilot]").hidden = !flying;
      metrics[0].textContent = round(f.clearanceM) + " m";
      metrics[1].textContent = round(f.position[2]) + " m";
      metrics[2].textContent = round(f.groundspeedMps * 3.6) + " km/h";
      metrics[3].textContent = (-f.sinkMps).toFixed(1).replace(".", ",") + " m/s";
      el("[data-course]").textContent = `Air ${round(f.airspeedMps * 3.6)} km/h · Vent ${round(wind)} km/h · Origine ${bearing(from)}`;
    } catch (e) { done(e.message); }
  }
  function steer() {
    if (mode !== "flight") return;
    for (const b of panel.querySelectorAll("[data-key]"))
      b.classList.toggle("held", [...held.values()].includes(b.dataset.key));
    try { call("steer", flightInputs(held)); } catch { update(); }
  }
  function release() {
    drag = null;
    held.clear();
    steer();
  }
  function act(action) {
    if (action === "close") return panel.close();
    try {
      if (action === "left" || action === "right") heading += action === "left" ? -15 : 15;
      else if (action === "launch") {
        call("launch", { heading });
        show("flight");
        el("[data-do=camera]").focus();
        clearInterval(timer);
        timer = setInterval(update, 125);
      } else {
        if (action === "pause") release();
        call(action);
      }
      update();
    } catch (e) {
      if (mode === "check") el("[role=status]").textContent = e.message;
      else update();
    }
  }
  panel.addEventListener("click", e => {
    const action = e.target.closest("[data-do]")?.dataset.do;
    if (action) act(action);
  });
  panel.addEventListener("pointerdown", e => {
    if (mode !== "flight" || e.target.closest("[data-do]")) return;
    panel.setPointerCapture(e.pointerId);
    if (e.target.dataset.key) {
      held.set(e.pointerId, e.target.dataset.key);
      steer();
    } else drag = e.pointerId;
  });
  panel.addEventListener("pointermove", e => {
    if (drag === e.pointerId) {
      try { call("look", { x: e.movementX * 0.3, y: e.movementY * 0.3 }); }
      catch { update(); }
    }
  });
  panel.addEventListener("lostpointercapture", e => {
    if (drag === e.pointerId) drag = null;
    if (held.delete(e.pointerId)) steer();
  });
  panel.addEventListener("keydown", e => {
    e.stopPropagation();
    if (mode !== "flight" || !["ArrowLeft", "ArrowRight", "ArrowDown", "Space"].includes(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === "Space") return act("pause");
    held.set(e.code, e.code);
    steer();
  });
  panel.addEventListener("keyup", e => {
    e.stopPropagation();
    if (held.delete(e.code)) steer();
  });
  panel.addEventListener("cancel", e => {
    if (mode === "flight") {
      e.preventDefault();
      act("pause");
    }
  });
  window.addEventListener("blur", () => { if (panel.open) release(); });
  panel.addEventListener("close", () => {
    if (panel.open) return;
    clearInterval(timer);
    held.clear();
    drag = null;
  });
  return {
    open() {
      if (panel.open) return;
      heading = undefined;
      show("check");
      panel.showModal();
      timer = setInterval(update, 1000);
      update();
    },
    close() { if (panel.open) panel.close(); },
  };
}

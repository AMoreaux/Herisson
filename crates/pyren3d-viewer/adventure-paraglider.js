// The engine rechecks the strip and the weather on launch. The instruments
// below only display readings. Input changes are independent of frame rate.
import { audioOutput } from "./master-audio.js";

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

function verticalSpeed(speed) {
  const value = round(speed * 10) / 10;
  return (value > 0 ? "+" : "") + value.toFixed(1).replace(".", ",") + " m/s";
}

export function airReading(flow) {
  const { liftMps, thermalMps, ridgeMps, turbulence } = flow;
  const source = liftMps <= -.1 ? "Descendance" : liftMps < .1 ? "Air neutre" :
    thermalMps > ridgeMps && thermalMps >= .1 ? "Thermique" :
    ridgeMps >= .1 ? "Ascendance de pente" : "Ascendance";
  const strength = turbulence >= .65 ? "fortes" : turbulence >= .4 ? "modérées" : "faibles";
  return source + " " + verticalSpeed(liftMps) + " · Turbulences " + strength;
}

export function pilotAlert(f) {
  if (f.reserve) return f.reserveInflation < 1 ?
    "Ouverture du secours · " + Math.floor(100 * f.reserveInflation) + " %" :
    "Secours ouvert · Dérive au vent";
  if (f.stalled) return "Décrochage · Relâche les freins";
  if (f.collapse > .01) return "Fermeture à droite · Contre à gauche ←";
  if (f.collapse < -.01) return "Fermeture à gauche · Contre à droite →";
  if (f.stallRisk >= .5) return "Risque de décrochage · Relâche les freins";
  if (f.flow.turbulence >= .65) return "Risque de fermeture · Quitte la zone";
  return "";
}

// Only the wing's net climb drives the sound. Lift can be positive while
// the pilot is still descending, for instance during a tight turn.
export function varioTone(climb) {
  if (!(climb >= .1)) return null;
  const rate = Math.min(6, climb);
  return { hz: 550 + 160 * rate, period: 1 / (1 + rate) };
}

function variometer(button) {
  const key = "pyren3d.paraglider.vario";
  let enabled = true, ctx, voice, last;
  try { enabled = localStorage.getItem(key) !== "off"; } catch {}
  button.hidden = !window.AudioContext;
  function paint() {
    button.setAttribute("aria-pressed", String(enabled));
    button.title = (enabled ? "Couper" : "Activer") + " le son du variomètre (V)";
  }
  paint();
  function silence() {
    voice?.disconnect();
    voice = last = undefined;
  }
  function close() {
    silence();
    ctx?.close().catch(() => {});
    ctx = undefined;
  }
  // Browsers require a user gesture to open or resume an audio context.
  function unlock() {
    if (!enabled || button.hidden) return;
    try {
      ctx ??= new AudioContext();
      if (ctx.state !== "running") ctx.resume().catch(() => {});
    } catch { button.hidden = true; }
  }
  return {
    unlock,
    close,
    toggle() {
      if (button.hidden) return;
      enabled = !enabled;
      try { localStorage.setItem(key, enabled ? "on" : "off"); } catch {}
      paint();
      if (enabled) unlock();
      else silence();
    },
    play(climb) {
      const tone = varioTone(climb);
      if (!enabled || !tone || ctx?.state !== "running" || document.hidden) return silence();
      const now = ctx.currentTime;
      if (last != null && now - last < tone.period) return;
      try {
        const end = now + Math.min(.13, tone.period * .55);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(.045, now + .008);
        gain.gain.linearRampToValueAtTime(0, end);
        gain.connect(audioOutput(ctx));
        voice = ctx.createOscillator();
        voice.frequency.value = tone.hz;
        voice.connect(gain);
        voice.start(now);
        voice.stop(end);
        // Keep the fractional interval between 125 ms instrument updates.
        // Otherwise every climb faster than 3 m/s produces the same cadence.
        last = last == null ? now : now - (now - last) % tone.period;
      } catch {
        // A failed audio output must never cost the pilot the controls.
        close();
        button.hidden = true;
      }
    },
  };
}

export function mountParaglider(command) {
  const panel = document.createElement("dialog");
  panel.id = "av-wing";
  panel.setAttribute("aria-label", "Parapente");
  panel.innerHTML = `
    <section class="wing-check">
      <header><h2>Parapente</h2><button data-do="close" aria-label="Fermer">×</button></header>
      <div class="wing-strip">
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
        <p data-relative></p><p data-slope></p>
      </div>
      <div class="wing-launch">
        <p data-air></p><strong role="status"></strong>
        <details>
          <summary>Commandes et vol à plusieurs</summary>
          <p>Maintiens ← ou → pour virer. Freine brièvement avec ↓ pour l’arrondi. Si la voile décroche, relâche les freins.</p>
          <p>Les bips accélèrent quand tu montes. Touche le haut-parleur ou appuie sur V pour les couper.</p>
          <p>Le secours (R) s’ouvre en trois secondes et te laisse dériver. Un posé brutal peut te blesser ou nécessiter une évacuation.</p>
          <p>Pour voler ensemble, rends-toi visible dans Rencontres et décolle hors groupe. En vol, le compteur indique les autres pilotes dans un rayon de 1 km.</p>
        </details>
        <small>Simulation uniquement · Le vol interrompt le chrono à pied. Si tu quittes en vol, tu repars du décollage.</small>
        <button data-do="launch">Gonfler et courir</button>
      </div>
    </section>
    <section class="wing-flight" hidden>
      <div class="wing-readings">
        <div class="wing-instruments">
          <header>
            <strong></strong>
            <button data-do="sound" aria-label="Son du variomètre" aria-keyshortcuts="V">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 9h4l5-4v14l-5-4H3z"/>
                <path class="wing-on" d="M16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14"/>
                <path class="wing-off" d="m16 10 5 5m0-5-5 5"/>
              </svg>
            </button>
            <button data-do="camera">Vue pilote</button>
            <button data-do="pause" aria-keyshortcuts="Space">Pause</button>
          </header>
          <div class="wing-metrics">
            <span>Hauteur<b></b></span><span>Altitude<b></b></span><span>Sol<b></b></span><span>Vario<b></b></span>
          </div>
        </div>
        <div class="wing-air">
          <div data-course>
            <span></span>
            <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true">
              <path d="M0 -7V6 M-5 1 0 6 5 1" stroke="#83e9ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
            </svg>
            <span></span>
          </div>
          <div data-air></div>
          <small data-nearby hidden></small>
          <p data-alert role="status" hidden></p>
        </div>
      </div>
      <div class="wing-pilot">
        <button data-do="cancel">Interrompre le décollage</button>
        <div data-pilot hidden>
          <button data-key="ArrowLeft" aria-label="Virer à gauche">←</button>
          <button data-key="ArrowDown">↓ Freiner</button>
          <button data-key="ArrowRight" aria-label="Virer à droite">→</button>
          <button data-do="reserve" title="Déployer le parachute de secours (R)" aria-keyshortcuts="R">
            <svg width="24" height="22" viewBox="0 0 24 22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
              <path d="M2 10a10 9 0 0 1 20 0l-10 9zM2 10q3-3 6 0 4-3 8 0 3-3 6 0M12 1q-4 3-4 9l4 9 4-9q0-6-4-9"/>
            </svg>
            Secours
          </button>
        </div>
      </div>
    </section>
    <section class="wing-done" hidden>
      <h2>Fin du vol</h2>
      <p></p>
      <div class="wing-summary" hidden>
        <span>Distance<b></b></span><span>Durée<b></b></span>
        <span>Altitude max.<b></b></span><span>Montée max.<b></b></span>
        <span>Thermique max.<b></b></span><span>Secours<b></b></span>
      </div>
      <button data-do="close">Continuer</button>
    </section>`;
  document.body.append(panel);
  const el = selector => panel.querySelector(selector);
  const call = (action, data) => command("paraglider", { command: action, ...data });
  const held = new Map();
  const vario = variometer(el("[data-do=sound]"));
  const reserve = el("[data-do=reserve]");
  let heading, timer, mode, drag;
  function show(next) {
    mode = next;
    for (const section of panel.children) section.hidden = !section.classList.contains("wing-" + mode);
    panel.dataset.mode = mode;
  }
  function check() {
    const s = call("check", { heading });
    heading = s.heading;
    el("[data-wind]").textContent = `Vent de ${bearing(s.from)} · ${round(s.wind)} km/h · Rafales ${round(s.gust)} km/h`;
    el(".wing-bearing b").textContent = bearing(heading);
    el("[data-arrow]").setAttribute("transform", "rotate(" + (s.from - heading) + ")");
    el("[data-relative]").textContent = relativeWind(s);
    el(".wing-check [data-air]").textContent = s.flow ? airReading(s.flow) : "";
    el("[data-slope]").textContent = s.grade == null ? "Pente inconnue" :
      `Sur 20 m · ${s.grade < 0 ? "Montée" : "Descente"} de ${round(Math.abs(s.grade))} %`;
    el("[role=status]").textContent = s.blocked || "Voile prête · Piste dégagée";
    el("[data-do=launch]").disabled = !!s.blocked;
  }
  function done(message, summary) {
    clearInterval(timer);
    vario.close();
    held.clear();
    for (const key of keys) key.classList.remove("held");
    drag = null;
    show("done");
    el(".wing-done p").textContent = message;
    el(".wing-done p").classList.toggle("wing-injury", !!summary?.hard);
    el(".wing-summary").hidden = !summary;
    if (summary) {
      const values = panel.querySelectorAll(".wing-summary b");
      const seconds = round(summary.elapsedS);
      values[0].textContent = round(summary.distanceM).toLocaleString("fr-FR") + " m";
      values[1].textContent = Math.floor(seconds / 60) + " min " + seconds % 60 + " s";
      values[2].textContent = round(summary.maxAltitudeM) + " m";
      values[3].textContent = verticalSpeed(summary.peakClimbMps);
      values[4].textContent = verticalSpeed(summary.bestThermalMps);
      values[5].textContent = summary.reserve ? "Déployé" : "Non utilisé";
    }
    el(".wing-done button").focus();
  }
  const metrics = panel.querySelectorAll(".wing-metrics b");
  const alert = el("[data-alert]");
  const nearby = el("[data-nearby]");
  const keys = panel.querySelectorAll("[data-key]");
  function update() {
    if (!panel.open) return;
    try {
      if (mode === "check") return check();
      if (mode !== "flight") return;
      const state = call("state");
      const { flight: f, message, paused, eyes, wind, from } = state;
      if (!f) return done(message, state.summary);
      const flying = f.phase === "flying";
      const climb = -f.sinkMps;
      vario.play(flying && !paused ? climb : 0);
      el(".wing-readings strong").textContent = paused ? "En pause" : flying ? bearing(f.headingDeg) :
        f.phase === "running" ? "Course d’élan" : `Gonflage ${round(f.inflation * 100)} %`;
      el("[data-do=camera]").textContent = eyes ? "Poursuite" : "Vue pilote";
      el("[data-do=pause]").textContent = paused ? "Reprendre" : "Pause";
      el("[data-do=cancel]").hidden = flying;
      el("[data-pilot]").hidden = !flying;
      const locked = paused || f.reserve;
      if (locked && held.size) release();
      if (locked && el("[data-pilot] :focus")) el("[data-do=pause]").focus();
      reserve.disabled = !flying || locked;
      for (const key of keys) key.disabled = locked;
      metrics[0].textContent = round(f.clearanceM) + " m";
      metrics[1].textContent = round(f.position[2]) + " m";
      metrics[2].textContent = round(f.groundspeedMps * 3.6) + " km/h";
      metrics[3].textContent = verticalSpeed(climb);
      metrics[3].className = climb >= .1 ? "rising" : climb <= -3 ? "sinking" : "";
      el("[data-course] span").textContent = `Air ${round(f.airspeedMps * 3.6)} km/h`;
      el("[data-course] svg").style.transform = "rotate(" + (from - f.headingDeg) + "deg)";
      el("[data-course] span:last-child").textContent = `Vent de ${bearing(from)} · ${round(wind)} km/h`;
      el(".wing-flight [data-air]").textContent = airReading(f.flow);
      nearby.hidden = !state.nearby;
      if (state.nearby) nearby.textContent = state.nearby + (state.nearby > 1 ? " pilotes à proximité" : " pilote à proximité");
      const warning = flying ? pilotAlert(f) : "";
      alert.hidden = !warning;
      if (alert.textContent !== warning) alert.textContent = warning;
    } catch (e) { done(e.message); }
  }
  function steer() {
    if (mode !== "flight") return;
    for (const b of keys)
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
        vario.unlock();
        show("flight");
        el("[data-do=camera]").focus();
        clearInterval(timer);
        timer = setInterval(update, 125);
      } else if (action === "sound") vario.toggle();
      else {
        if (action === "reserve" && reserve.disabled) return;
        if (action === "pause" || action === "reserve") release();
        if (action === "pause") vario.unlock();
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
    if (mode !== "flight" || e.target.closest("[data-do]") || e.target.disabled) return;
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
    if (mode !== "flight" || e.ctrlKey || e.metaKey || e.altKey ||
      !["ArrowLeft", "ArrowRight", "ArrowDown", "Space", "KeyV", "KeyR"].includes(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === "Space") return act("pause");
    if (e.code === "KeyV") return act("sound");
    if (e.code === "KeyR") return act("reserve");
    if (keys[0].disabled) return;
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
  document.addEventListener("visibilitychange", () => {
    if (mode === "flight" && panel.open && document.hidden) {
      release();
      vario.play(0);
    }
  });
  panel.addEventListener("close", () => {
    if (panel.open) return;
    vario.close();
    clearInterval(timer);
    held.clear();
    drag = null;
  });
  return {
    get opened() { return panel.open; },
    open() {
      if (panel.open) return;
      heading = undefined;
      el("details").open = false;
      show("check");
      panel.showModal();
      timer = setInterval(update, 1000);
      update();
    },
    close() { if (panel.open) panel.close(); },
  };
}

// The engine rechecks the strip and the weather on launch. The instruments
// below only display readings. Input changes are independent of frame rate.
import { mountDeparture } from "./sports/wing-departure.js";
import { flightAudio } from "./sports/wing-audio.js";
import { mountFlightMap } from "./sports/wing-map.js";
import { approach, mountNavigation } from "./sports/wing-nav.js";
export { varioTone } from "./sports/wing-audio.js";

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

const symbol = path => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
const back = symbol("M20 12H4m7-7-7 7 7 7");
const wing = symbol("M2 12C2 0 22 0 22 12Q12 6 2 12Zm0 0 8 8m12-8-8 8M7 10l4 9m6-9-4 9m-3 1h4");
const panorama = symbol("M3 9V4h5M16 4h5v5M3 15v5h5m8 0h5v-5M4 16l5-6 4 5 3-3 4 4");
const briefing = `
  <section class="wing-check wing-brief">
    <header>
      <button data-do="close" aria-label="Retour">${back}</button>
      <span data-view>Parapente</span>
      <button data-do="choose" aria-expanded="false" aria-controls="wing-picker" aria-keyshortcuts="M">${symbol("m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16m6-14v16")}<span>Choisir sur la carte</span></button>
      <button data-do="help" aria-label="Comment voler">?</button>
    </header>
    <div class="wing-picker" id="wing-picker" hidden>
      <canvas tabindex="0" aria-label="Choisir le décollage. Flèches pour déplacer le point, Maj pour dix mètres."></canvas>
      <div class="wing-zoom">
        <button data-do="zoom-in" aria-label="Zoom avant">+</button>
        <button data-do="zoom-out" aria-label="Zoom arrière">−</button>
        <button data-do="fit" aria-label="Recentrer la carte">${symbol("M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6M9 12h6m-3-3v6")}</button>
      </div>
      <p>Touche une pente pour choisir ton départ</p>
    </div>
    <div class="wing-guide" hidden>
      <h2>Lire le ciel</h2>
      <p>Choisis un départ ou pose ton point sur la carte. Le jeu cherche un cap selon la pente et le vent. En vol libre, choisis toi-même ton lieu de posé.</p>
      <p>Règle l’heure locale à la minute ou touche Lever ou Coucher. Le soleil peut rester caché derrière les crêtes. La lumière et le vent évoluent pendant le vol.</p>
      <p>La voile prend son élan seule. Maintiens ← ou → pour virer et relâche pour redresser. Fais glisser le paysage pour regarder autour de toi.</p>
      <p>Sur la boussole, le point blanc suit ta route au sol. Le vent vient de la flèche bleue. Le repère orange indique le pré, si tu veux le rejoindre. Touche la boussole ou appuie sur M pour passer du paysage à la carte, nord en haut.</p>
      <p>Les oiseaux tournent dans l’air qui monte. Le variomètre tient compte de la chute de la voile. Ses bips accélèrent quand tu gagnes de l’altitude.</p>
      <p>Pour te poser, garde la voile à plat et freine avec ↓ près du sol. Un freinage prolongé peut faire décrocher la voile. R ouvre le secours.</p>
      <p>Espace ou Échap pour la pause, V pour le son, C pour la caméra et H pour masquer les instruments.</p>
      <small>Conditions simulées. Ces départs et ces prés ne sont pas des sites de vol vérifiés.</small>
      <button data-do="help">Retour au décollage</button>
      <button data-do="precision">Exercice de précision</button>
    </div>
    <div class="wing-departure">
      <div class="wing-site">
        <div class="wing-step"><span>Maladeta</span><span data-index></span></div>
        <div class="wing-place">
          <h2></h2>
          <div>
            <button data-do="previous" aria-label="Départ précédent">${symbol("m15 6-6 6 6 6")}</button>
            <button data-do="next" aria-label="Départ suivant">${symbol("m9 6 6 6-6 6")}</button>
          </div>
        </div>
        <p data-meadow-label></p>
        <p data-weather></p>
        <p data-conditions role="status"></p>
        <button data-do="near" hidden>Chercher une pente proche</button>
        <p data-search-result role="status"></p>
      </div>
      <div class="wing-options">
        <div class="wing-clock">
          <div class="wing-date"><label for="wing-clock">Heure locale · <span data-date></span></label>
            <button data-do="restore" hidden>Départ conseillé</button>
          </div>
          <div class="wing-hours">
            <button data-do="sunrise">${symbol("M2 19h20M6 16a6 6 0 0 1 12 0M3 16H1m22 0h-2M12 8V2m-3 3 3-3 3 3M5 10 3 8m16 2 2-2")}<span>Lever<b></b></span></button>
            <input id="wing-clock" data-clock type="time" step="60" required>
            <button data-do="sunset">${symbol("M2 19h20M6 16a6 6 0 0 1 12 0M3 16H1m22 0h-2M12 2v6m-3-3 3 3 3-3M5 10 3 8m16 2 2-2")}<span>Coucher<b></b></span></button>
          </div>
          <input type="range" min="0" max="1439" step="1" data-timeline aria-label="Heure de décollage">
        </div>
        <button data-do="launch" disabled>${wing} Décoller</button>
      </div>
    </div>
  </section>`;

export function mountMassifFlight(root, options) {
  const request = (_, data) => {
    const reply = JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "wing-school", ...data })));
    if (reply.error) throw Error(reply.error);
    return reply;
  };
  let precision;
  const flight = mountParaglider(request, {
    ...options,
    precision(mount) {
      precision = mount(root, options);
      flight.close();
      request(null, { command: "close" });
    },
  });
  flight.open();
  return () => {
    precision?.();
    flight.dispose();
    if (!precision) request(null, { command: "close" });
  };
}

export function mountParaglider(command, school = null) {
  const panel = document.createElement("dialog");
  panel.className = "wing-panel";
  panel.id = school ? "massif-flight" : "av-wing";
  panel.setAttribute("aria-label", "Parapente");
  panel.innerHTML = (school ? briefing : `
    <section class="wing-check">
      <header><h2>Parapente</h2><button data-do="controls">Commandes</button>
        <button data-do="close" aria-label="Fermer">×</button></header>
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
        <small id="wing-launch-effects">Simulation uniquement · À l’atterrissage, le chrono à pied s’arrête et cette sortie ne compte plus pour les records d’endurance. Si tu quittes en vol, tu repars du décollage.</small>
        <button data-do="launch" aria-describedby="wing-launch-effects">Gonfler et courir</button>
      </div>
    </section>
    <section class="wing-controls" hidden>
      <button data-do="return">${back} Retour au décollage</button>
      <h2>Commandes et vol à plusieurs</h2>
      <p>Maintiens ← ou → pour virer. Freine brièvement avec ↓ pour l’arrondi. Si la voile décroche, relâche les freins.</p>
      <p>Le point blanc suit ta route au sol et la flèche bleue montre d’où vient le vent. Touche la boussole pour ouvrir la carte (M). Les bips accélèrent quand tu montes. V coupe le son du vol, H masque les instruments.</p>
      <p>Le secours (R) s’ouvre en trois secondes et te laisse dériver. Un posé brutal peut te blesser ou nécessiter une évacuation.</p>
      <p>Pour voler ensemble, rends-toi visible dans Rencontres et décolle hors groupe. En vol, le compteur indique les autres pilotes dans un rayon de 1 km.</p>
    </section>
    `) + `<section class="wing-flight" hidden>
      <button class="wing-compass" data-do="map" aria-keyshortcuts="M" aria-pressed="false" title="Carte du vol (M)"></button>
      <button class="wing-panorama" data-do="panorama" title="Masquer les instruments (H)" aria-label="Vue dégagée" aria-pressed="false">${panorama}</button>
      <div class="wing-readings">
        <div class="wing-instruments">
          <header>
            <strong></strong>
            <button data-do="sound" aria-label="Son du vol" aria-keyshortcuts="V">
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
          <small data-temperature hidden></small>
          <small data-nearby hidden></small>
          <p data-alert role="status" hidden></p>
        </div>
      </div>
      <p class="wing-approach" hidden></p>
      ${school ? `<div class="wing-break" hidden>
        <h2>Vol en pause</h2>
        <button data-do="pause">Reprendre le vol</button>
        <button data-do="retry">Changer de départ</button>
        <button data-do="close">${school.fromRefuge ? "Retour au refuge" : "Retour à l’accueil"}</button>
      </div>` : ""}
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
      ${school ? '<button data-do="retry">Voler à nouveau</button>' : ""}
      <button data-do="close">${school ? "Retour" : "Continuer"}</button>
    </section>`;
  document.body.append(panel);
  const el = selector => panel.querySelector(selector);
  const call = (action, data) => command("paraglider", { command: action, ...data });
  const held = new Map();
  const compass = mountNavigation(el(".wing-compass"));
  const sound = el("[data-do=sound]");
  const scenery = el("[data-do=panorama]");
  const guide = el(".wing-guide");
  const camera = el("[data-do=camera]");
  const dial = el(".wing-compass");
  let chartOpen = false;
  const canvas = document.createElement("canvas");
  canvas.className = "wing-map";
  canvas.setAttribute("aria-label", "Carte du vol, nord en haut");
  canvas.hidden = true;
  panel.prepend(canvas);
  const map = mountFlightMap(canvas);
  function drawMap(f) {
    // WebGPU can also be lost mid-flight. Keep flying on the same terrain.
    const flat = document.documentElement.dataset.renderMode === "2d";
    if (flat) {
      chartOpen = true;
      dial.disabled = true;
      dial.title = "Boussole";
      if (school) el("[data-view]").textContent = "Parapente 2D";
    }
    camera.hidden = chartOpen;
    dial.setAttribute("aria-pressed", String(chartOpen));
    canvas.hidden = !chartOpen;
    map.update(f, target);
  }
  let audio, target;
  const departure = school && mountDeparture(panel, call, bearing, map, (f, meadow) => {
    target = meadow;
    map.reset();
    drawMap(f);
  });
  function showSound() {
    sound.hidden = !audio.supported;
    sound.setAttribute("aria-pressed", String(audio.enabled));
    sound.title = (audio.enabled ? "Couper" : "Activer") + " le son du vol (V)";
  }
  function quiet(value) {
    if (value && el(".wing-instruments :focus, .wing-compass:focus")) scenery.focus();
    panel.toggleAttribute("data-quiet", value);
    scenery.setAttribute("aria-pressed", String(value));
    scenery.title = (value ? "Afficher" : "Masquer") + " les instruments (H)";
  }
  const reserve = el("[data-do=reserve]");
  let heading, timer, mode, drag, guideRevision = 0;
  function show(next) {
    mode = next;
    for (const section of panel.querySelectorAll(":scope > section")) section.hidden = !section.classList.contains("wing-" + mode);
    panel.dataset.mode = mode;
  }
  function check() {
    if (school) return departure.refresh();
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
    if (mode === "aborted") return;
    clearInterval(timer);
    audio?.close();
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
      audio.update(f, paused);
      showSound();
      compass.update(f, target);
      drawMap(f);
      if (paused) quiet(false);
      if (school) {
        const resuming = !paused && !el(".wing-break").hidden;
        el(".wing-break").hidden = !paused;
        el(".wing-readings").inert = paused;
        el(".wing-pilot").hidden = paused;
        scenery.hidden = paused;
        if (resuming) el("[data-do=pause]").focus();
        if (paused && !el(".wing-break :focus")) el(".wing-break button").focus();
      }
      const heat = el("[data-temperature]");
      heat.hidden = !state.temperature;
      if (state.temperature) heat.textContent = `${round(state.temperature.air)} °C · Ressenti ${round(state.temperature.felt)} °C`;
      el(".wing-readings strong").textContent = paused ? "En pause" : flying ? bearing(f.headingDeg) :
        f.phase === "running" ? "Course d’élan" : `Gonflage ${round(f.inflation * 100)} %`;
      camera.textContent = eyes ? "Poursuite" : "Vue pilote";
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
      const hint = el(".wing-approach");
      const text = school && flying && !warning && !paused ? approach(f, target) : "";
      hint.hidden = !text;
      if (hint.textContent !== text) hint.textContent = text;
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
  function prepare() {
    clearInterval(timer);
    audio?.close();
    held.clear();
    drag = null;
    heading = undefined;
    quiet(false);
    compass.reset();
    chartOpen = false;
    canvas.hidden = true;
    dial.title = "Carte du vol (M)";
    map.reset();
    el(".wing-readings").inert = false;
    for (const key of keys) key.classList.remove("held");
    show("check");
    timer = setInterval(update, 1000);
    try {
      if (school) departure.select();
      else check();
      if (panel.open && !panel.contains(document.activeElement)) el("[data-do=launch]").focus();
    } catch (e) { done(e.message); }
  }
  function act(action) {
    if (action === "close") return school ? school.onExit() : panel.close();
    if (action === "retry") return prepare();
    if (action === "camera" && chartOpen) return;
    if (action === "map") {
      if (dial.disabled) return;
      if (panel.hasAttribute("data-quiet")) quiet(false);
      if (document.activeElement === camera) dial.focus();
      chartOpen = !chartOpen;
      dial.title = chartOpen ? "Retour au paysage (M)" : "Carte du vol (M)";
      return update();
    }
    if (action === "precision") {
      const button = el("[data-do=precision]");
      button.disabled = true;
      const revision = guideRevision;
      import("./sports/wing.js").then(m => m.loadWing()).then(mount => {
        // A slow download must never replace a flight started meanwhile.
        if (panel.open && mode === "check" && revision === guideRevision) school.precision(mount);
      }).catch(() => {
        button.textContent = "Réessayer l’exercice de précision";
      }).finally(() => { button.disabled = false; });
      return;
    }
    if (action === "controls") {
      show("controls");
      panel.scrollTop = 0;
      el("[data-do=return]").focus();
      return;
    }
    if (action === "return") {
      show("check");
      el("[data-do=controls]").focus();
      return update();
    }
    if (action === "help") {
      departure.hideMap();
      guideRevision++;
      guide.hidden = !guide.hidden;
      el(".wing-departure").hidden = !guide.hidden;
      el("[data-do=choose]").hidden = !guide.hidden;
      el("header [data-do=help]").focus();
      el("header [data-do=help]").setAttribute("aria-label", guide.hidden ? "Comment voler" : "Retour au décollage");
      return;
    }
    if (action === "panorama") {
      if (chartOpen && !dial.disabled) act("map");
      return quiet(!panel.hasAttribute("data-quiet"));
    }
    try {
      if (mode === "check" && departure?.action(action)) return;
      if (action === "left" || action === "right") heading += action === "left" ? -15 : 15;
      else if (action === "launch") {
        call("launch", { heading });
        departure?.hideMap();
        audio = flightAudio();
        audio.unlock();
        show("flight");
        el("[data-do=pause]").focus();
        clearInterval(timer);
        timer = setInterval(update, 125);
      } else if (action === "sound") audio.toggle();
      else {
        if (action === "reserve" && reserve.disabled) return;
        if (action === "pause" || action === "reserve") release();
        if (action === "pause") audio.unlock();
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
    if (mode !== "flight" || e.target.closest("[data-do],.wing-break") || e.target.disabled) return;
    panel.setPointerCapture(e.pointerId);
    if (e.target.dataset.key) {
      held.set(e.pointerId, e.target.dataset.key);
      steer();
    } else if (!chartOpen) drag = e.pointerId;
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
    if (school && mode === "check" && guide.hidden) {
      if (e.target.matches("input") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "KeyM") {
        if (!e.repeat) act("choose");
        return;
      }
      if (e.target.matches("canvas") || !["ArrowLeft", "ArrowRight"].includes(e.code)) return;
      e.preventDefault();
      if (!e.repeat) act(e.code === "ArrowLeft" ? "previous" : "next");
      return;
    }
    if (mode !== "flight" || e.ctrlKey || e.metaKey || e.altKey ||
      !["ArrowLeft", "ArrowRight", "ArrowDown", "Space", "KeyV", "KeyR", "KeyC", "KeyH", "KeyM"].includes(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === "Space") return act("pause");
    if (school && !el(".wing-break").hidden) return;
    if (e.code === "KeyH") return act("panorama");
    if (e.code === "KeyM") return act("map");
    if (e.code === "KeyC") return act("camera");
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
    if (mode === "aborted") return e.preventDefault();
    if (mode === "controls") {
      e.preventDefault();
      return act("return");
    }
    if (mode === "flight") {
      e.preventDefault();
      act("pause");
    } else if (school) {
      e.preventDefault();
      if (mode === "check" && departure.planning) departure.hideMap();
      else act(mode === "check" && !guide.hidden ? "help" : "close");
    }
  });
  const blur = () => { if (panel.open && mode === "flight") release(); };
  const hide = () => { if (document.hidden) blur(); };
  // The modal makes the rest of the page inert. Restore focus after moving
  // the restart control inside it. Never call the aborted engine.
  function abort() {
    if (!panel.open) return;
    clearInterval(timer);
    audio?.close();
    show("aborted");
    release();
    const fatal = document.getElementById("fatal");
    panel.append(fatal);
    if (!fatal.hidden) el("#retry-map").focus();
  }
  window.addEventListener("pyren3d-render-aborted", abort);
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("blur", blur);
  panel.addEventListener("close", () => {
    if (panel.open) return;
    audio?.close();
    clearInterval(timer);
    held.clear();
    drag = null;
  });
  return {
    get opened() { return panel.open; },
    open() {
      if (panel.open) return;
      if (!school) show("check");
      panel.showModal();
      prepare();
    },
    close() { if (panel.open) panel.close(); },
    dispose() {
      window.removeEventListener("pyren3d-render-aborted", abort);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("blur", blur);
      clearInterval(timer);
      audio?.close();
      panel.close();
      departure?.dispose();
      panel.remove();
    },
  };
}

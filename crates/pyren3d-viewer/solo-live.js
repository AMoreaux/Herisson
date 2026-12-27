import { drinkStock, raceConditions, stationTiles } from "./mobile.js";
import { courseMap, distances } from "./course-map.js";
import { stopLabels } from "./race-catalog.js";
import { autoDrone, footsteps, cameraControls, watchRenderMode } from "./broadcast.js";
import { digestion, localReadings, mountReadings } from "./race-vitals.js";
import { soloRecorder } from "./solo-recovery.js";

const icon = (id) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${id}"/></svg>`;
const number = (n) => Math.round(n).toLocaleString("fr-FR");
const fmt = (m) => (m >= 1000 ? (m / 1000).toFixed(2).replace(".", ",") + " km" : number(m) + " m");

export function soloActionLabel(item) {
  if (item.kind === "water") return "Boire une gorgée";
  if (item.kind === "food") return "Manger (" + item.badge.replace("×", "") + ")";
  const gear = {
    batons: ["Sortir les bâtons", "Ranger les bâtons"],
    piolet: ["Sortir le piolet", "Ranger le piolet"],
    crampons: ["Chausser les crampons", "Retirer les crampons"],
  };
  if (item.kind !== "layer") return gear[item.kind]?.[Number(item.worn)] ?? item.badge;
  const article = ["Veste", "Polaire", "Doudoune", "Couche"].includes(item.badge) ? "la " : "le ";
  return (item.worn ? "Retirer " : "Mettre ") + article + item.badge.toLowerCase();
}

export function soloCamera(mode, state) {
  if (mode !== "auto") return mode;
  return autoDrone(state.realPlayedS) ? "drone" : "chase";
}

export function grade(slope) {
  if (!Number.isFinite(slope)) return "";
  const value = Math.round(Math.abs(slope) * 100);
  return (value ? (slope < 0 ? "−" : "+") : "") + value + " %";
}

// Profile samples already include the climbs between them. The height difference
// is ascent minus descent, including on routes that end above or below the start.
export function routeProgress(profile, cursor) {
  if (!profile?.length || !Number.isFinite(cursor)) return null;
  const last = profile.at(-1);
  const x = Math.max(profile[0][0], Math.min(cursor, last[0]));
  const i = profile.findIndex(([m]) => m >= x);
  const a = profile[Math.max(0, i - 1)], b = profile[i];
  const t = i ? (x - a[0]) / (b[0] - a[0]) : 0;
  const loss = ([, h, up]) => up + profile[0][1] - h;
  function progress(start, end, total) {
    total = Math.max(0, total);
    const done = Math.max(0, Math.min(total, start + t * (end - start)));
    return { done, total };
  }
  return { climb: progress(a[2], b[2], last[2]), descent: progress(loss(a), loss(b), loss(last)) };
}

// Match the recorded session, which filters small altitude fluctuations.
export function elevationMeters(delta, measured) {
  const done = Number.isFinite(measured) ? measured : delta?.done;
  return done >= 0.5 || delta?.total >= 0.5 ? number(done) + " m" : "";
}

// The detailed heart drift stays in État. The engine appends the active
// constraint after its supporting figures (heat, drift, acceleration).
export function courseLimit(summary) {
  const active = summary.split(" · ").filter((entry) => !entry.startsWith("dérive ")).at(-1);
  if (!active) return "";
  return active.replace(/^chaleur \+(\d+)$/, "Chaleur +$1 bpm").replace(/^./, c => c.toUpperCase());
}

export function runnerNotice(vitals) {
  if (!vitals?.current) return "";
  if (vitals.dilution > 0) return "Risque de dilution";
  if (vitals.current.water <= -1000) return "Déficit hydrique";
  if (["vomiting", "nausea", "bloating"].includes(vitals.digestion)) return digestion[vitals.digestion];
  return { froid: "Froid", chaud: "Chaud" }[vitals.current.comfort] ?? "";
}

// The HUD reports the current multiplier index, including automatic slowdowns.
const multipliers = [1, 2, 5, 10, 20, 50];
export function nextStop(cursor, aid, near, { velocity, speed } = {}) {
  const site = aid?.m > cursor && (!near || aid.m <= near.m) ? { m: aid.m, title: "Ravito" } : near;
  const tenRealSeconds = Number.isFinite(velocity) ? 10 * velocity * (multipliers[speed] ?? 1) : 0;
  if (!site || site.m <= cursor || site.m - cursor > Math.max(175, tenRealSeconds)) return "";
  return site.title + " dans " + fmt(Math.max(1, site.m - cursor));
}

export function stationPlan(s, aid) {
  const ahead = aid?.m > s.cursor;
  const editable = ahead && s.auto && s.free;
  const note = !ahead || !s.free ? ""
    : !s.auto ? "Reprends le suivi automatique pour planifier l’arrêt."
    : s.paused ? "Course en pause. Choisis les services à utiliser au passage."
    : "À faire au passage";
  return { ahead, editable, note };
}

const markup = (mobile) => `
<header class="tv-title">
  <button data-h="home" aria-label="Retour à l’accueil">${icon("arrow-left")}</button>
  <div><h1></h1><small data-local-name></small></div>
</header>
<section class="solo-pause" aria-label="Pause">
  <details hidden>
    <summary>Sortie en pause</summary>
    <div>
      <button data-solo="resume" aria-label="Reprendre la course">Reprendre</button>
      <button data-solo="finish" aria-label="Terminer la sortie et voir le bilan">Terminer la sortie</button>
      <button data-solo="save">Sauvegarder et quitter</button>
    </div>
  </details>
  <small class="solo-save" role="status"></small>
</section>
<section class="tv-stage">
  <div class="hm-relief">
    <canvas class="race-map" aria-label="Parcours et position du coureur"></canvas>
    <div class="hm-loading" role="status">Chargement du relief…</div>
    <div class="race-scale"></div>
    <small>© IGN / CNIG · Copernicus · © OpenStreetMap</small>
  </div>
  ${cameraControls(mobile)}
  <button class="solo-near" data-open-aid hidden></button>
  <div class="solo-profile">
    <div class="solo-elevation">
      <span data-slope><span>Pente</span> <b></b></span>
      <span data-completed>Parcouru</span>
      <span data-up>D+ <b></b></span><span data-down>D− <b></b></span>
    </div>
    <canvas class="race-chart" aria-label="Profil de la course"></canvas>
  </div>
</section>
<nav class="solo-nav" aria-label="Suivi de course">${[
  ["run", "run", "Course"],
  ["stats", "gauge", "État"],
  ["map", "map", "Carte"],
  ["aid", "flag-3", "Ravito"],
  ["journal", "clock", "Journal"],
]
  .map(([key, id, label]) => `<button data-pane="${key}">${icon(id)}${label}</button>`)
  .join("")}</nav>
<aside class="tv-rail">
  <section class="tv-run" aria-label="Course">
    <div class="solo-metrics">
      <div>Distance<b data-distance></b><small data-length></small></div>
      <div>Altitude<b data-altitude></b></div>
      <div>Vitesse<b data-velocity></b></div>
    </div>
    <div class="tv-effort">
      <div><label for="rh-power">Effort cible</label><span data-pulse></span></div>
      <div class="tv-slider"><span>0 %</span><span>100 %</span></div>
    </div>
    <div class="tv-actions" data-kit></div>
    <div class="solo-tools"></div>
    <button data-h="follow" hidden>Reprendre le suivi du tracé</button>
  </section>
  <section class="solo-state" aria-label="État" hidden>
    <div class="solo-mobile-route"></div>
    <p class="solo-gauge-help">Sélectionne une jauge pour voir son détail.</p>
    <div class="tv-readings"></div>
    <div data-conditions></div>
    <div class="solo-tools">
      <button data-h="athlete" aria-expanded="false" aria-controls="rh-runner">Fiche athlète</button>
      <button data-h="effort" aria-expanded="false" aria-controls="rh-explain" aria-describedby="rh-effort-reading">Effort réel</button>
    </div>
  </section>
  <section data-live-station aria-label="Ravitaillement" hidden>
    <h2 data-next></h2>
    <p data-stock></p>
    <p data-plan-note></p>
    <div class="tv-actions" data-stops></div>
    <p role="status" data-error></p>
    <p data-place></p>
  </section>
</aside>`;

// Only the local engine owns time and position. Never create a room or a synthetic bib.
export function mountSoloLive({ root, route, journal, log, control, call, tick, quickArt, openLamp }) {
  const view = document.createElement("section");
  view.id = "solo-live";
  view.className = "is-live aneto";
  const mobile = document.body.hasAttribute("data-mobile");
  view.innerHTML = markup(mobile);
  root.append(view);
  const q = (sel) => view.querySelector(sel);
  const rail = q(".tv-rail"),
    gauges = q(".tv-readings");
  // The solo viewport ends above the controls, unlike the free exploration sheet.
  if (mobile) document.getElementById("viewport").removeAttribute("data-sheet");
  const small = matchMedia("(max-width:970px)");
  const audio = footsteps();
  const restore = [];
  function move(selector, parent, before = null) {
    const node = root.querySelector(selector);
    const slot = document.createComment("solo");
    node.before(slot);
    parent.insertBefore(node, before);
    restore.push(() => slot.replaceWith(node));
  }
  move(".rh-clock", q("header"));
  move("#rh-more", q("header"));
  if (mobile) move('.rh-clock [data-h="end"]', root.querySelector("#rh-options"));
  move("#rh-target", q(".tv-effort > div"), q("[data-pulse]"));
  move("#rh-power", q(".tv-slider"), q(".tv-slider").lastElementChild);
  move("#rh-limit", q(".tv-effort"));
  move("#rh-river", q(".tv-run"), q("[data-kit]"));
  move("#rh-bag", q(".solo-tools"));
  move("#rh-plan", q(".solo-tools"));
  move("#rh-journal", rail);
  log.removeAttribute("id");
  log.classList.add("tv-journal");
  journal.resize("full");
  if (mobile) {
    move("#rh-center", q(".tv-cameras"), q(".tv-view"));
    move("#rh-mobile-view", q(".tv-view"));
  }

  const updateGauges = mountReadings(gauges, true);
  const pause = q(".solo-pause details"), notice = q(".solo-save");
  let lastConditions, state;
  const showReadings = () => updateGauges({ ...localReadings(state), solo: true });
  function pane(key) {
    if (small.matches) pause.open = false;
    view.dataset.screen = key;
    for (const b of view.querySelectorAll("[data-pane]"))
      b.setAttribute("aria-pressed", b.dataset.pane === key);
    q(".tv-run").hidden = key !== "run";
    if (key !== "run") q("[data-open-aid]").hidden = true;
    q(".solo-state").hidden = key !== "stats";
    if (key === "stats") showReadings();
    q("[data-live-station]").hidden = key !== "aid";
    rail.scrollTop = 0;
  }
  const resize = () => {
    if (!small.matches && view.dataset.screen === "map") pane("run");
  };
  pane("run");
  small.addEventListener("change", resize);

  const board = courseMap(view, null, { preview: true, atlas: true });
  const d = distances(route.points);
  const meters = d.at(-1);
  const length = route.profile.at(-1)[0];
  const aid = route.aid;
  const stations = [...route.water, ...route.huts];
  if (aid) {
    stations.push(aid);
    for (const [key, label] of Object.entries(stopLabels)) {
      if (key === "banana" && !aid.banana) continue;
      const b = document.createElement("button");
      b.dataset.stop = key;
      b.textContent = label;
      q("[data-stops]").append(b);
    }
  }
  stationTiles(view, stopLabels);
  if (mobile) {
    q("[data-kit]").insertAdjacentHTML("beforeend", `<button hidden data-headlamp aria-haspopup="dialog" aria-controls="rh-incidents">
      <svg aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#lamp"/></svg><span>Frontale</span></button>`);
    q("[data-headlamp]").onclick = openLamp;
  }
  const peak = route.points.reduce((a, b) => (a[2] >= b[2] ? a : b));
  board.set(
    route.points,
    [{ x: peak[0], y: peak[1], alt: peak[2], kind: "sommet", name: "Point haut" }],
    null,
    route.grid,
  );
  board.hydration(
    stations.map((site) => {
      const i = d.findIndex((m) => m >= (site.m / length) * meters);
      const label = site === aid ? "R" : site.name ? "H" : site.potable ? "E" : "?";
      return { label, pos: route.points[i < 0 ? d.length - 1 : i] };
    }),
  );

  let mode =
    mobile || small.matches || matchMedia("(prefers-reduced-motion: reduce)").matches ? "map" : "auto";
  let requested, mapOnly;
  const paintMap = () => view.toggleAttribute("data-tactical", mapOnly || (mode === "map" && !mobile));
  const unwatch = watchRenderMode(active => {
    mapOnly = active;
    if (active) requested = undefined;
    paintMap();
    if (active) board.control("fit");
  });
  function select(key) {
    if (mapOnly) return;
    mode = key;
    requested = soloCamera(mode, state);
    control("camera", requested);
  }
  const camera = q("[data-camera]");
  if (camera) camera.onchange = () => select(camera.value);
  // Keep native button activation without sending Space to the viewer's pause shortcut.
  view.addEventListener("keydown", e => {
    if (e.code === "Space" && e.target.closest(".solo-pause, [data-stop], [data-open-aid], [data-pane=aid], .tv-cameras button"))
      e.stopPropagation();
  });
  view.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.solo === "resume") {
      call("resume");
      q("#rh-pause").focus({ preventScroll: true });
      return tick();
    }
    if (b.dataset.solo === "finish") {
      // A second queued End command would also confirm the guard.
      b.disabled = true;
      if (control("end").error) b.disabled = false;
      return;
    }
    if (b.dataset.solo === "save") {
      view.inert = true;
      try {
        const left = await soloRecorder.saveAndQuit(state.runId, meta =>
          JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "solo-suspend", ...meta }))));
        if (left) return;
      } catch { /* Leave the current run available on any bridge error. */ }
      finally { view.inert = false; }
      if (!notice.hasAttribute("data-error")) {
        notice.textContent = "Sortie conservée en cours. Réessaie de sauvegarder avant de quitter.";
        notice.setAttribute("data-error", "");
      }
      b.focus({ preventScroll: true });
      return;
    }
    if (b.dataset.mapControl) return board.control(b.dataset.mapControl);
    if (b.dataset.pane) pane(b.dataset.pane);
    if (b.hasAttribute("data-open-aid")) {
      pane("aid");
      q('[data-pane="aid"]').focus();
    }
    if (b.dataset.stop) {
      const reply = call("station", undefined, { kind: b.dataset.stop, runId: state.runId });
      put("[data-live-station] [data-error]", reply.error || "");
      if (!reply.error) tick();
    }
    if (b.hasAttribute("data-sound")) {
      try {
        await audio.toggle();
        b.setAttribute("aria-checked", String(audio.enabled));
      } catch {
        b.title = "Son indisponible";
        b.setAttribute("aria-label", b.title);
        b.disabled = true;
      }
    }
  });
  const put = (sel, text) => {
    const el = q(sel);
    if (el.textContent !== text) el.textContent = text;
  };
  function kit(items) {
    const grid = q("[data-kit]");
    for (const b of grid.querySelectorAll("[data-key]")) if (!items[b.dataset.key]) b.remove();
    for (const [id, item] of Object.entries(items)) {
      let b = grid.querySelector('[data-key="' + id + '"]');
      if (!b) {
        b = document.createElement("button");
        b.dataset.key = id;
        b.dataset.h = "quick:" + id;
        grid.insertBefore(b, grid.querySelector("[data-headlamp]"));
      }
      if (b.dataset.art !== item.art) {
        b.dataset.art = item.art;
        b.innerHTML = `<svg viewBox="0 0 32 32" aria-hidden="true">${quickArt[item.art]}</svg><span></span>` +
          (item.kind === "water" ? "<small></small>" : "");
      }
      if (item.kind === "water") {
        const { water, untreated } = state.quick;
        const label = drinkStock(b, state.water * 1000, water?.sips ?? 0, untreated, water?.sip ?? 0);
        const action = b.querySelector("span");
        const stock = water ? "Stock · " + b.dataset.short : "";
        if (action.textContent !== label) action.textContent = label;
        if (b.lastElementChild.textContent !== stock) b.lastElementChild.textContent = stock;
      } else {
        const short = item.kind === "food" ? "Manger" : item.badge;
        if (b.lastElementChild.textContent !== short) b.lastElementChild.textContent = short;
        if (item.kind === "food") b.dataset.count = item.badge === "Vide" ? "0" : item.badge.replace("×", "");
        b.title = item.label;
        b.setAttribute("aria-label", item.enabled ? soloActionLabel(item) : item.label);
      }
      b.disabled = !item.enabled;
      if (item.kind !== "water" && item.kind !== "food") b.setAttribute("aria-pressed", item.worn);
    }
  }
  return {
    update(s, actions, near, snapshot) {
      if (!s.free) q(".gauge-detail[open]")?.close();
      if (mobile) {
        const lamp = q("[data-headlamp]");
        lamp.hidden = !snapshot?.headlamp;
        lamp.setAttribute("aria-pressed", !!snapshot?.lamp);
        lamp.disabled = !s.free || s.finished;
      }
      if (state && !state.free && s.free && document.activeElement === document.body) {
        q('[data-pane][aria-pressed="true"]').focus({ preventScroll: true });
      }
      const previous = state;
      const first = !previous;
      state = s;
      if (first) view.toggleAttribute("data-demo", !!s.demo);
      if (!mapOnly) {
        if (!requested) select(mode);
        else if (s.camera !== requested) mode = requested = s.camera;
        else if (mode === "auto" && requested !== soloCamera(mode, s)) select("auto");
        if (camera && camera.value !== mode) camera.value = mode;
        paintMap();
      }
      if (s.paused || s.swimming || s.finished || s.ready) audio.stop();
      else audio.play(s.velocity * 3.6, { reserve: s.breath * 100, footing: s.footing, slope: s.slope });
      if (first || previous.name !== s.name) {
        const title = route.catalogueName || s.name || "Trail";
        const local = s.name && s.name !== title ? s.name : "";
        put("h1", (s.demo ? "Profil fictif · " : "") + title);
        put("[data-local-name]", local);
        put(".solo-mobile-route", local ? title + " · " + local : title);
      }
      if (first) q('[data-solo="save"]').hidden = !!s.demo;
      const paused = s.paused && s.free && !s.ready && !s.finished;
      if (pause.hidden && paused) {
        q('[data-solo="finish"]').disabled = false;
        pause.open = true;
      }
      pause.hidden = !paused;
      q('[data-h="follow"]').hidden = s.auto || !s.free || !s.canFollow;
      put("[data-distance]", fmt(s.cursor));
      if (first) put("[data-length]", "sur " + fmt(length));
      put("[data-altitude]", number(s.alt) + " m");
      put("[data-velocity]", (s.velocity * 3.6).toFixed(1).replace(".", ",") + " km/h");
      put("[data-pulse]", number(s.hr) + " bpm" + (s.actual ? " · Z" + s.actual : ""));
      const slope = grade(s.slope);
      q("[data-slope]").hidden = !slope && !s.swimming;
      q("[data-slope] span").hidden = s.swimming;
      put("[data-slope] b", s.swimming ? "Nage" : slope);
      const html = raceConditions(s.weather, snapshot?.dark ?? s.dark, snapshot?.lamp);
      if (html !== lastConditions) q("[data-conditions]").innerHTML = lastConditions = html;

      const { ahead, editable, note } = stationPlan(s, aid);
      const upcoming = s.auto ? nextStop(s.cursor, aid, near, s) : "";
      q("[data-open-aid]").hidden =
        !upcoming || !s.free || !q("#rh-river").hidden || view.dataset.screen !== "run";
      put("[data-open-aid]", upcoming);
      put("[data-next]", ahead ? "Ravito dans " + fmt(Math.max(1, aid.m - s.cursor))
        : aid ? "Ravito passé" : "Ravito tous les 5 km");
      put("[data-place]", near ? near.title + " dans " + fmt(near.m - s.cursor) : "");
      const water = s.capacity ? number(s.water * 1000) + " ml d’eau" : "Sans flasque";
      const food = s.portions + (s.portions === 1 ? " portion" : " portions");
      put("[data-stock]", "Dans le sac · " + water + " · " + food);
      put("[data-plan-note]", note);
      q("[data-stops]").hidden = !ahead;
      if (!ahead) put("[data-live-station] [data-error]", "");
      if (ahead)
        for (const b of view.querySelectorAll("[data-stop]")) {
          b.hidden = b.dataset.stop === "refill" && !s.capacity;
          b.disabled = !editable;
          b.setAttribute("aria-pressed", !!s.station?.[b.dataset.stop]);
        }
      kit(actions);
      if (first || previous.cursor !== s.cursor || previous.ascent !== s.ascent || previous.descent !== s.descent) {
        const progress = routeProgress(route.profile, s.cursor);
        for (const [selector, name, delta, measured] of [
          ["[data-up]", "Dénivelé positif parcouru", progress?.climb, s.ascent],
          ["[data-down]", "Dénivelé négatif parcouru", progress?.descent, s.descent],
        ]) {
          const field = q(selector);
          const value = elevationMeters(delta, measured);
          field.hidden = !value;
          if (value) {
            put(selector + " b", value);
            field.title = name + " · " + value;
          }
        }
        q("[data-completed]").hidden = q("[data-up]").hidden && q("[data-down]").hidden;
      }
      if (first || previous.cursor !== s.cursor) {
        board.events([{ m: (s.cursor / length) * meters, color: "#e94e13", me: true }], -1);
      }
      if (view.dataset.screen === "stats") showReadings();
    },
    destroy() {
      unwatch();
      small.removeEventListener("change", resize);
      board.destroy();
      audio.destroy();
      log.id = "rh-journal";
      log.classList.remove("tv-journal");
      for (const undo of restore) undo();
      view.remove();
    },
  };
}

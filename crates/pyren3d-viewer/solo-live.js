import { drinkStock, raceConditions, raceSheet, stationTiles } from "./mobile.js";
import { courseMap, distances } from "./course-map.js";
import { stopLabels } from "./race-catalog.js";
import { autoDrone, footsteps, liveCameras } from "./broadcast.js";
import { mountReadings } from "./race-vitals.js";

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

const markup = () => `
<header class="tv-title">
  <button data-h="home" aria-label="Retour à l’accueil">${icon("arrow-left")}</button>
  <div><h1></h1><small>Sortie solo</small></div>
  <b data-status></b>
</header>
<section class="tv-stage">
  <div class="hm-relief">
    <canvas class="race-map" aria-label="Parcours et position du coureur"></canvas>
    <div class="hm-loading" role="status">Chargement du relief…</div>
    <div class="race-scale"></div><canvas class="race-chart" aria-label="Profil de la course"></canvas>
    <small>© IGN / CNIG · Copernicus · © OpenStreetMap</small>
  </div>
  <div class="tv-cameras">${liveCameras.map(([key, label]) => `<button data-camera="${key}">${label}</button>`).join("")}<button data-sound aria-pressed="false">Son</button></div>
  <div class="tv-float"><strong></strong><span></span></div>
</section>
<aside class="tv-rail">
  <div class="tv-tabs"><strong>Mon coureur</strong></div>
  <div class="tv-run">
    <section class="tv-stats">
      <div class="tv-distance"></div>
      <div class="tv-readings"></div>
      <div data-conditions></div>
    </section>
    <div class="tv-effort">
      <div><label for="rh-power">Effort cible</label></div>
      <div class="tv-slider"><span>0 %</span><span>100 %</span></div>
    </div>
    <div class="tv-bag"><span data-stock></span></div>
    <div class="tv-actions" data-kit></div>
    <section data-live-station aria-label="Ravitaillement">
      <div class="tv-bag"><b>${icon("flag-3")} Ravito</b><span data-next></span></div>
      <p data-place></p><div class="tv-actions" data-stops></div>
    </section>
    <details class="an-alert"><summary>Alertes de course <span></span></summary>
      <div class="tv-actions"><button data-h="auto">Automatique</button><button data-h="ask">Me demander</button></div>
      <button data-h="incidents">Imprévus de course</button>
    </details>
    <div class="solo-tools"><button data-h="athlete">Fiche athlète</button><button data-h="effort">Effort réel</button></div>
  </div>
</aside>
<nav class="tv-mobile">${[
  ["run", "gauge", "Course"],
  ["map", "map", "Carte"],
  ["journal", "clock", "Journal"],
]
  .map(([key, id, label]) => `<button data-pane="${key}">${icon(id)}${label}</button>`)
  .join("")}</nav>`;

// Only the local engine owns time and position. Never create a room or a synthetic bib.
export function mountSoloLive({ root, route, journal, log, control, call, tick, quickArt, openLamp }) {
  const view = document.createElement("section");
  view.id = "solo-live";
  view.className = "is-live aneto";
  view.innerHTML = markup();
  root.append(view);
  const q = (sel) => view.querySelector(sel);
  const stage = q(".tv-stage"),
    rail = q(".tv-rail"),
    gauges = q(".tv-readings");
  const mobile = document.body.hasAttribute("data-mobile");
  const refreshSheet = mobile ? raceSheet(view) : null;
  const small = matchMedia("(max-width:970px)");
  const canvas = document.getElementById("viewport");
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
  if (mobile) {
    move('.rh-clock [data-h="end"]', root.querySelector("#rh-options"));
    q(".an-alert").open = true;
  }
  move("#rh-target", q(".tv-effort > div"));
  move("#rh-power", q(".tv-slider"), q(".tv-slider").lastElementChild);
  move("#rh-limit", q(".tv-effort"));
  move("#rh-river", q(".tv-run"), q(".an-alert"));
  if (mobile) {
    const menu = root.querySelector("#rh-options");
    move("#rh-plan", menu, menu.firstElementChild);
    q(".solo-tools").remove();
  } else move("#rh-plan", q(".solo-tools"));
  move("#rh-bag", q(".tv-bag"), q("[data-stock]"));
  move("#rh-journal", stage);
  log.removeAttribute("id");
  log.classList.add("tv-journal");
  if (mobile) move("#rh-views", stage);
  const narrow = () => {
    if (small.matches) {
      rail.append(log);
      q("[data-conditions]").before(gauges);
    } else {
      stage.append(log, gauges);
    }
    journal.resize(small.matches ? "full" : "compact");
    pane("run");
  };
  function pane(key) {
    view.dataset.screen = key;
    for (const b of view.querySelectorAll("[data-pane]"))
      b.setAttribute("aria-pressed", b.dataset.pane === key);
    canvas.toggleAttribute("data-sheet", mobile && small.matches && key !== "map");
    rail.scrollTop = 0;
  }
  narrow();
  small.addEventListener("change", narrow);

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
  if (mobile) {
    stationTiles(view);
    q("[data-kit]").insertAdjacentHTML("beforeend", `<button hidden data-headlamp aria-haspopup="dialog" aria-controls="rh-incidents">
      <svg aria-hidden="true" viewBox="0 0 64 64"><use href="assets/race-pack.svg#lamp"/></svg><span>Frontale</span></button>`);
    q("[data-headlamp]").onclick = openLamp;
  }
  const peak = route.points.reduce((a, b) => (a[2] >= b[2] ? a : b));
  const updateGauges = mountReadings(gauges, mobile);
  let lastPosition, lastConditions, state;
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
  let requested;
  function select(key) {
    mode = key;
    requested = soloCamera(mode, state);
    control("camera", requested);
  }
  view.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.pane) pane(b.dataset.pane);
    if (b.dataset.camera) select(b.dataset.camera);
    if (b.dataset.stop) {
      const reply = call("station", undefined, { kind: b.dataset.stop, runId: state.runId });
      if (reply.error) put("[data-place]", reply.error);
      else tick();
    }
    if (b.hasAttribute("data-sound")) {
      try {
        await audio.toggle();
        b.setAttribute("aria-pressed", audio.enabled);
      } catch {
        b.textContent = "Son indisponible";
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
      const label = soloActionLabel(item);
      if (mobile) {
        if (b.dataset.art !== item.art) {
          b.dataset.art = item.art;
          b.innerHTML = `<svg viewBox="0 0 32 32" aria-hidden="true">${quickArt[item.art]}</svg><span></span>`;
        }
        const short = item.kind === "food" ? "Manger" : item.badge;
        if (b.lastElementChild.textContent !== short) b.lastElementChild.textContent = short;
        if (item.kind === "food") b.dataset.count = item.badge === "Vide" ? "0" : item.badge.replace("×", "");
        if (item.kind === "water") {
          drinkStock(b, state.water * 1000, state.quick?.water?.sips ?? 0);
        } else b.setAttribute("aria-label", item.label);
      } else if (b.textContent !== label) b.textContent = label;
      if (!mobile || item.kind !== "water") b.title = item.label;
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
      const first = !state;
      state = s;
      if (first) select(mode);
      else if (s.camera !== requested) mode = requested = s.camera;
      else if (mode === "auto" && requested !== soloCamera(mode, s)) select("auto");
      view.toggleAttribute("data-tactical", mode === "map" && !mobile);
      for (const b of view.querySelectorAll("[data-camera]"))
        b.setAttribute("aria-pressed", b.dataset.camera === mode);
      if (!s.paused) audio.play(s.velocity * 3.6, s.breath * 100);
      put("h1", s.name || "Sortie solo");
      put("[data-status]", s.paused ? "En pause" : "● Direct");
      const weather = s.weather
        ? number(s.weather.temp) + " °C · Vent " + number(s.weather.wind) + " km/h"
        : "";
      put(".tv-float strong", "Mon coureur · " + fmt(s.cursor));
      put(".tv-float span", weather);
      put(
        ".tv-distance",
        fmt(s.cursor) +
          " · " +
          number(s.alt) +
          " m · " +
          (s.velocity * 3.6).toFixed(1).replace(".", ",") +
          " km/h",
      );
      if (mobile) {
        const html = raceConditions(s.weather, snapshot?.dark ?? s.dark, snapshot?.lamp);
        if (html !== lastConditions) q("[data-conditions]").innerHTML = lastConditions = html;
      } else put("[data-conditions]", weather);
      put(
        "[data-stock]",
        number(s.water * 1000) + " ml · " + s.portions + (s.portions === 1 ? " portion" : " portions"),
      );
      const ahead = aid && aid.m > s.cursor;
      put("[data-next]", ahead ? "Dans " + fmt(aid.m - s.cursor) : aid ? "Passé" : "Circuit · tous les 5 km");
      put("[data-place]", near ? near.title + " dans " + fmt(near.m - s.cursor) : "");
      q("[data-stops]").hidden = !ahead;
      if (ahead)
        for (const b of view.querySelectorAll("[data-stop]")) {
          b.hidden = b.dataset.stop === "refill" && !s.capacity;
          b.disabled = !s.free || s.paused;
          b.setAttribute("aria-pressed", !!s.station?.[b.dataset.stop]);
        }
      put("summary span", s.asking ? "Me demander" : "Automatique");
      for (const b of view.querySelectorAll(".an-alert .tv-actions button"))
        b.setAttribute("aria-pressed", (b.dataset.h === "ask") === s.asking);
      kit(actions);
      if (lastPosition !== s.cursor) {
        board.events([{ m: (s.cursor / length) * meters, color: "#e94e13", me: true }], -1);
        lastPosition = s.cursor;
      }
      updateGauges({ vitals: s.vitals, food: s.portions, bpm: Math.round(s.hr), zone: s.actual, weather: s.weather });
      refreshSheet?.();
    },
    destroy() {
      small.removeEventListener("change", narrow);
      board.destroy();
      audio.destroy();
      log.id = "rh-journal";
      log.classList.remove("tv-journal");
      for (const undo of restore) undo();
      view.remove();
      canvas.removeAttribute("data-sheet");
    },
  };
}

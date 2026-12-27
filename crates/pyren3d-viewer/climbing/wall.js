import { equilibrium } from "./balance.js";
import { dynamics, land, letGo, reachBack } from "./dynamics.js";
import { pump, reel, ropeGoals, ropeSlack, tooFastToGrip } from "./rope.js";
import { transfer as distribute } from "./transfer.js";
import { options, probe, shift, rest } from "./engine.js";
import { ascent, bivouac, clip, descend, descentToBag, dropOnRope, equipment, graspRopeHold, handleBag, limbs, nearby, placeLimb, putAnchor, ropeOptions,
  saveAscent, strain, settle } from "./wall-engine.js";
import { sites, heightLabel, siteLabel } from "./sites.js";
import { gearSummary, kg, prepareGear } from "./prepare.js";
import { createScene } from "./scene.js";
import { drawPanorama, loadOverview } from "./panorama.js";
import { stops, viewAt } from "./aerial.js";

const names = { lh: "Main gauche", rh: "Main droite", lf: "Pied gauche", rf: "Pied droit", hip: "Bassin" };
const smooth = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const testGrip = ms => .55 * smooth((ms - 600) / 310);
const icons = {
  back: "M20 12H4m7-7-7 7 7 7", routes: "m6 9 6 6 6-6", pause: "M8 5v14m8-14v14",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2Q12 12 12 14m0 3v.2",
  map: "M2 19 10 5l4 7 3-4 5 11ZM7 11l3 2 3-2",
  drone: "M4 4h3m10 0h3M5.5 4v5m13-5v5M3 9h18m-12 0 1 4h4l1-4M7 14l-2 4m12-4 2 4M10 17h4v3h-4z",
  atlas: "m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15m6-12v15",
  center: "M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5m5-3h8m-4-4v8",
  rear: "M12 3a4 4 0 1 1 0 8 4 4 0 1 1 0-8M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2M9 15v5h6v-5",
  profile: "M5 8a6 6 0 1 1 12 0l2 4h-3v4h-4v5M5 21l2-8-2-5",
  eyes: "M2 12Q12-3 22 12Q12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  void: "M2 6h7l-4 5 4 3-3 7M22 6h-3l1 5-2 4 2 6M13 3v10m-3-3 3 3 3-3",
  anchor: "M10 10a4 4 0 1 1 4 0l1 6a3 3 0 0 1-6 0l1-6ZM9 8l-4 4 1 5 5 4 7-1 1-9-4-4M12 5v1",
  rope: "M3 21V8a5 5 0 0 1 10 0v9a3 3 0 1 0 6 0V6M7 21V8a1 1 0 0 1 2 0v9a7 7 0 0 0 14 0V6",
  bag: "M9 5V3h6v2M5 10a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v10H5ZM5 12H2v6h3m14-6h3v6h-3M8 20v-6h8v6M9 9h6",
  sleep: "M20 15a9 9 0 0 1-11-12A9.5 9.5 0 1 0 20 15ZM14 4h6l-6 6h6",
  descend: "M12 3v14m-6-6 6 6 6-6M4 21h16", balance: "M3 19h18M5 16v-5m5 5V4m5 12V8m5 8v-3",
  left: "M19 18Q7 17 5 6m-2 8 2-8 8 2", right: "M5 18Q17 17 19 6m2 8-2-8-8 2",
  haul: "M12 21V7m-6 6 6-6 6 6M4 3h16", grab: "M5 13V6a1.5 1.5 0 0 1 3 0v5-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v8l2-3q3-1 2 2l-4 7q-8 5-12-7Z",
};
const svg = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
const button = (op, label, primary = false) =>
  `<button data-wall="${op}" class="${primary ? "pc-primary" : ""}">${label}</button>`;
const metres = z => z.toFixed(1).replace(".", ",") + " m";
const tension = n => (n / 1000).toFixed(2).replace(".", ",") + " kN";
const swingTip = "Glisse le baudrier pour prendre de l’élan. Touche un rebord pour le saisir.";
const clock = h => [Math.floor(h), Math.floor(h * 60 + .00001) % 60].map(n => String(n).padStart(2, "0")).join(":");

function layout() {
  const toolbar = { anchor: "Ancrage", rope: "Corde", bag: "Sac", sleep: "Dormir", descend: "Descendre", balance: "Efforts" };
  const belay = { left: "Gauche", right: "Droite", haul: "Ravaler", slack: "Mou", grab: "Saisir", forces: "Efforts" };
  return `<canvas tabindex="0" aria-label="Glisse les mains, les pieds ou le bassin. Clique sur la roche pour poser un point."></canvas>
    <canvas class="bw-overview" tabindex="0" aria-label="Vue d’ensemble de la falaise" hidden></canvas>
    <span class="bw-image-state" role="status"></span>
    <header>
      <button data-wall="leave" aria-label="Accueil">${svg("back")}</button>
      <button class="pc-route" data-wall="routes"><b></b><span><small></small><strong></strong></span>${svg("routes")}</button>
      <button data-wall="map" class="bw-map" aria-label="Vue d’ensemble de la falaise" title="Dézoomer">${svg("map")}<span>Falaise</span></button>
      <div class="bw-views" role="group" aria-label="Point de vue" hidden>
        ${button("wall", svg("map") + "Paroi")}${button("drone", svg("drone") + "Drone")}${button("atlas", svg("atlas") + "Carte")}
      </div>
      <button data-wall="help" aria-label="Comment grimper">${svg("help")}</button>
      <button data-wall="pause" aria-label="Pause">${svg("pause")}</button>
    </header>
    <aside class="bw-stats">
      <strong></strong> <span></span>
      <div class="bw-height"><i></i></div>
      <time></time>
    </aside>
    <aside class="bw-arms">
      <small>Fatigue des bras</small>
      ${["lh","rh"].map((arm,i) => `<button data-wall="${arm}" aria-label="Délayer le bras ${i ? "droit" : "gauche"}">
        ${i ? "D" : "G"}<span><i></i></span><output>0 %</output></button>`).join("")}
    </aside>
    <div class="bw-camera" role="group" aria-label="Caméra 3D" hidden>
      <small>360°</small>
      ${button("rear", svg("rear") + "Dos")}${button("profile", svg("profile") + "Profil")}
      ${button("eyes", svg("eyes") + "Yeux")}${button("void", svg("void") + "Vide")}
    </div>
    <footer>
      <div class="pc-tip"><span role="status"></span><button class="pc-primary" data-wall="recover" hidden>Reprendre</button></div>
      <div class="bw-bar">
        <div class="bw-meta"><span></span><span></span><span></span></div>
        <div class="bw-tools">${Object.entries(toolbar).map(([op, text]) => button(op, svg(op) + text)).join("")}</div>
        <div class="bw-tools bw-belay" hidden>${Object.entries(belay).map(([op, text]) =>
          button(op, svg(op === "slack" ? "descend" : op === "forces" ? "balance" : op) + text, op === "grab")).join("")}</div>
      </div>
      <div class="bw-return" hidden></div>
    </footer>
    <section class="pc-overlay" hidden><div role="dialog" aria-modal="true" aria-labelledby="wall-title"></div></section>`;
}

export function mountWall(root, { owner, onExit }, school) {
  const dialog = document.createElement("dialog");
  dialog.id = "prairie-climb";
  dialog.className = "prairie big-wall";
  dialog.setAttribute("aria-label", "Escalade · Grandes parois");
  dialog.innerHTML = layout();
  root.append(dialog);
  dialog.showModal();
  const find = sel => dialog.querySelector(sel);
  const control = key => find(`[data-wall="${key}"]`);
  const canvas = find("canvas"), map = find(".bw-overview");
  const previousView = document.createElement("canvas");
  previousView.className = "bw-flight";
  previousView.setAttribute("aria-hidden", "true");
  map.onanimationend = () => previousView.remove();
  const modal = find(".pc-overlay"), panel = modal.firstElementChild, tip = find(".pc-tip span");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const scene = createScene(canvas, find("footer"));
  const cameras = find(".bw-camera");
  let stage, landing, beforeTrial;
  const meta = Array.from(dialog.querySelectorAll(".bw-meta span"));
  let state, frame, last = performance.now(), disposed = false, saved = false, dismissGear;
  let physicsTime = last;
  let limb, targets, focus, frameHolds, drag, point, anchor, placing, overview, inspect, descent;
  let magnification = 1, centre, pan, framing;
  const pointers = new Map();
  function cameraControls() {
    cameras.hidden = !stage || state?.route.id !== "zirben-david" || !!overview || inspect != null ||
      state.sleeping || descent != null;
    if (cameras.hidden) return;
    const { mode } = stage.orbit;
    for (const id of ["rear", "profile", "eyes", "void"]) {
      control(id).setAttribute("aria-pressed", (id === "rear" ? "back" : id) === mode);
    }
  }
  function flatView() {
    stage = null;
    scene.setStage(null);
    cameras.hidden = true;
    if (state?.route.id === "zirben-david") message("3D indisponible · Tu peux continuer en vue de dos.");
  }
  // Only the climbing dialog needs a WebGL context. A missing adapter or
  // a context loss leaves the original playable front view intact.
  import("./crag.js").then(({ createCrag }) => {
    if (disposed) return;
    stage = createCrag(canvas, sites.find(r => r.id === "zirben-david").scan, flatView);
    if (!stage) return flatView();
    scene.setStage(stage);
    cameraControls();
  }).catch(error => {
    console.warn("Caméra d’escalade indisponible", error);
    if (!disposed) flatView();
  });

  function message(text) {
    if (tip.textContent !== text) tip.textContent = text;
  }
  function save() { if (state && !beforeTrial) saved = saveAscent(state, owner); }
  function bodyLoad(now = performance.now()) {
    if (state.rope) return;
    const body = dynamics(state);
    if (!limbs.includes(drag?.key) || body?.loose && !drag.pointer) {
      return body?.loose ? body.load : equilibrium(state);
    }
    if (state.route.id === "zirben-david" || body?.loose) {
      // Pressing alone tests the other supports without lifting. Once a
      // drag begins, finish unloading before moving the hand or shoe.
      const held = 1 - .68 * smooth((Math.min(drag.departure ?? now, now) - drag.startTime - 70) / 230);
      const release = body?.loose ? 1 : drag.pointer ? smooth((now - drag.departure) / 155) : 0;
      drag.planted = release < 1;
      if (drag.planted) return distribute(state, drag.key, null, null, held * (1 - release));
      if (drag.contact) {
        const test = testGrip(now - drag.arrival);
        return distribute(state, drag.key, null, drag.contact, test);
      }
    }
    if (!drag.pointer) return equilibrium(state);
    if (drag.contact) return equilibrium({ ...state, ...drag.contact.stance }, drag.key);
    const pos = scene.onWall(drag.pointer);
    const hand = drag.key[1] === "h";
    const rootX = state.hip.x + (drag.key[0] === "l" ? -1 : 1) * (hand ? .20 : .12);
    const rootZ = state.hip.z + (hand ? .50 : 0);
    const dx = pos.x - rootX, dz = pos.z - rootZ;
    const t = Math.min(1, (hand ? .8 : .94) / Math.hypot(dx, dz));
    const end = { x: rootX + dx * t, y: -.10, z: rootZ + dz * t };
    return state.route.id === "zirben-david" ? distribute(state, drag.key, end, null, 0)
      : equilibrium(state, drag.key, end);
  }
  function showLoad(load) {
    if (state.rope) return showRope();
    const body = dynamics(state);
    const value = body?.reach ? "Rattrapage"
      : load.margin < 0 ? "En déséquilibre" : Math.round(load.feet * 100) + " % sur les pieds";
    if (value !== meta[2].textContent) {
      meta[2].textContent = value;
      meta[2].dataset.safe = load.margin >= 0;
    }
  }
  function showRope() {
    const r = state.rope;
    const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
    set(find(".bw-stats strong"), metres(r.hip.z));
    set(meta[0], tension(r.tension));
    set(meta[1], "Brin " + metres(r.length));
    set(meta[2], r.recovery ? "En reprise" : r.ground ? "Au sol" : !r.caught ? "En chute"
      : r.stretch > .14 ? "Freinage" : r.tension ? "En tension" : "Corde molle");
    if (meta[0].dataset.safe !== String(!!r.tension)) meta[0].dataset.safe = !!r.tension;
    if (meta[2].dataset.safe !== String(r.caught)) meta[2].dataset.safe = r.caught;
    const disabled = !r.caught || !!r.recovery;
    for (const op of ["left","right","haul","slack","grab"]) {
      const el = control(op);
      if (el.disabled !== disabled) el.disabled = disabled;
    }
  }
  function refresh() {
    const { clipped, weight } = equipment(state);
    find(".bw-stats strong").textContent = metres(state.hip.z);
    find(".bw-stats span").textContent = " / " + heightLabel(state.route);
    find(".bw-height i").style.width = 100 * state.height / state.route.top + "%";
    find("time").textContent = "Jour " + state.day + " · " + clock(state.hour);
    meta[0].textContent = clipped ? "Corde à " + metres(clipped.z)
      : state.anchors.length ? "Corde libre" : "Sans ancrage";
    meta[0].dataset.safe = !!clipped;
    meta[1].textContent = state.bag ? "Sac à " + metres(state.bag.z) : "Sac porté · " + kg(weight);
    find(".bw-tools").hidden = !!state.rope;
    find(".bw-belay").hidden = !state.rope;
    for (const op of ["lh", "rh"]) control(op).disabled = !!state.rope;
    const body = dynamics(state);
    control("recover").hidden = !body?.loose || !!body.reach;
    showLoad(body?.load ?? bodyLoad());
    control("anchor").setAttribute("aria-pressed", !!placing);
    updateArms();
  }
  function updateArms() {
    for (const arm of ["lh", "rh"]) {
      const row = control(arm), value = Math.round(state.fatigue[arm] * 100);
      if (row.querySelector("output").value === value + " %") continue;
      row.querySelector("output").value = value + " %";
      row.querySelector("i").style.width = value + "%";
      row.toggleAttribute("data-danger", value >= 75);
    }
  }
  function select(key, target) {
    limb = key;
    targets = key ? state.rope ? ropeOptions(state, key) : options(state, limb) : [];
    focus = target;
  }
  function resetPose() {
    landing = null;
    drag = null;
    select(dynamics(state)?.loose);
    frameHolds = state.rope ? [] : limbs.flatMap(k => options(state, k));
    refresh();
  }
  function releaseLimb(key, from) {
    if (advancePlayer()) return;
    letGo(state, key, from?.miss ? undefined : from);
    resetPose();
    message(names[key] + " libre · Vise une prise ou reprends l’ancienne.");
    canvas.focus({preventScroll:true});
  }
  function recover() {
    if (advancePlayer() || !dynamics(state)?.loose) return;
    reachBack(state);
    resetPose();
    message("Rattrapage en cours…");
    canvas.focus({preventScroll:true});
  }
  function movingBody() {
    const body = dynamics(state);
    const aiming = drag?.key === body?.loose && drag?.pointer;
    return { dynamics: body, loose: !aiming && body?.loose, endpoint: body?.end };
  }
  function hud() {
    const away = !!overview || inspect != null;
    const special = away || state.sleeping || descent != null;
    dialog.toggleAttribute("data-away", away);
    find(".bw-bar").hidden = special;
    find(".bw-return").hidden = !special;
    find(".bw-return").innerHTML = !special ? "" : state.sleeping ? button("wake", "Se lever", true)
      : descent != null ? button("stop", "Arrêter la descente", true)
      : button("return", "Revenir au grimpeur", true);
    if (overview) {
      find(".bw-return").insertAdjacentHTML("afterbegin",
        '<button data-wall="far" aria-label="Dézoomer">−</button><button data-wall="near" aria-label="Zoomer">+</button>'
        + '<button data-wall="center" title="Recentrer" aria-label="Recentrer sur la voie">' + svg("center") + '</button>');
    } else {
      previousView.remove();
      delete dialog.dataset.view;
    }
    control("map").hidden = !!overview;
    find(".bw-views").hidden = !overview;
    for (const op of ["routes", "help", "map"]) control(op).disabled = state.sleeping || descent != null;
    control("map").setAttribute("aria-pressed", !!overview);
    map.hidden = !overview;
    cameraControls();
  }
  function prepare(route, retry = false) {
    dismissGear = prepareGear(dialog, {
      route, current: state, owner, retry, back: cancelGear,
      school: () => action("school"), play: begin,
    });
  }
  function cancelGear() {
    dismissGear();
    dismissGear = null;
    if (!state) return action("leave");
    if (state.status === "won") return results();
    closePanel();
  }
  function begin(run) {
    dismissGear?.();
    dismissGear = null;
    state = run;
    stage?.orbit.preset("back");
    pointers.clear();
    settle(state);
    const { route } = state;
    loadOverview(route.scan);
    overview = inspect = descent = pan = null;
    placing = false;
    find(".pc-route small").textContent = (route.scan ? "LiDAR · " : "Grande paroi · ") + heightLabel(route);
    find(".pc-route strong").textContent = route.name;
    find(".pc-route b").textContent = route.grade;
    resetPose();
    hud();
    closePanel();
    save();
    message(state.rope ? swingTip : state.moves || state.anchors.length ? "Reprise à " + metres(state.hip.z) + " · Glisse un membre pour continuer."
      : "Touche une main ou un pied pour lâcher. Glisse pour changer de prise.");
    // The first click after packing must use this route's camera, even
    // when it arrives before the browser's next animation frame.
    scene.draw(state, { targets, frameHolds, reducedMotion: reduced.matches });
  }
  function destroy() {
    if (disposed) return;
    save();
    disposed = true;
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", hide);
    window.removeEventListener("resize", resize);
    window.removeEventListener("pagehide", save);
    scene.destroy();
    dialog.close();
    dialog.remove();
  }
  function show(title, content, dismiss = true) {
    drag = null;
    pointers.clear();
    modal.hidden = false;
    for (const el of dialog.children) el.inert = el !== modal;
    panel.innerHTML = `<small>${state.route.name} · ${heightLabel(state.route)}</small><h2 id="wall-title">${title}</h2>`
      + content + (dismiss ? button("resume", "Retour") : "");
    panel.scrollTop = 0;
    panel.querySelector("button").focus({preventScroll:true});
  }
  function closePanel() {
    modal.hidden = true;
    panel.replaceChildren();
    for (const el of dialog.children) el.inert = false;
    physicsTime = last = performance.now();
    canvas.focus({preventScroll:true});
  }
  function pause() {
    save();
    show("En pause", `<p>${beforeTrial ? "Exercice de pendule · Ta tentative reste intacte." : saved ? "Position enregistrée sur cet appareil." : "Position conservée pendant cette partie."}</p>`
      + button("resume", "Reprendre", true) + button("help", "Comment grimper")
      + (beforeTrial ? button("stop-trial", "Terminer l’exercice") : button("restart", "Modifier l’équipement et recommencer"))
      + button("leave", "Accueil"), false);
  }
  function hide() { if (document.hidden && !dismissGear && modal.hidden && state.status === "playing") pause(); }
  function resize() {
    drag = pan = null;
    pointers.clear();
    if (overview) overview = drawPanorama(map, state, magnification, centre, framing);
  }
  function returnToClimber() {
    overview = inspect = descent = pan = null;
    pointers.clear();
    state.sleeping = false;
    physicsTime = last = performance.now();
    hud();
    resetPose();
    // Restore the perspective projection before the next finger lands.
    scene.draw(state, { targets, frameHolds, balance: bodyLoad(), ...movingBody(), reducedMotion: reduced.matches });
    message(state.rope ? swingTip : "Glisse une main, un pied ou le bassin.");
    canvas.focus({preventScroll:true});
  }
  function maxZoom() {
    return state.route.id === "elcap" ? 16 : state.route.scan ? 2 : 1;
  }
  function zoomOut(scale = 1, z = inspect ?? state.rope?.hip.z ?? state.hip.z, position) {
    if (!modal.hidden || state.sleeping || descent != null) return;
    drag = null;
    placing = false;
    inspect = pan = null;
    map.hidden = false;
    centre = z;
    framing = position;
    magnification = Math.max(stops.atlas, Math.min(maxZoom(), scale));
    const previous = overview?.mode;
    // Keep the outgoing landscape behind the incoming one. Otherwise
    // fading between map and drone would briefly reveal the close-up.
    if (previous && previous !== viewAt(magnification) && !reduced.matches && map.dataset.image === "ready") {
      previousView.width = map.width;
      previousView.height = map.height;
      previousView.getContext("2d").drawImage(map, 0, 0);
      map.before(previousView);
    }
    overview = drawPanorama(map, state, magnification, centre, framing);
    if (!previous) {
      hud();
      map.focus({ preventScroll: true });
    }
    control("far").disabled = magnification <= stops.atlas;
    control("near").disabled = magnification >= maxZoom();
    if (previous !== overview.mode) {
      map.style.setProperty("--from", previous && stops[previous] < magnification ? ".88" : "1.22");
      dialog.dataset.view = overview.mode;
      for (const mode of Object.keys(stops)) control(mode).setAttribute("aria-pressed", overview.mode === mode);
      const location = overview.region?.title;
      message(overview.mode === "wall" ? "Touche une hauteur pour examiner la paroi."
        : overview.mode === "drone" ? location + " · Touche le tracé pour examiner la roche."
        : location + " · Glisse la carte ou touche le secteur pour le survoler.");
      map.setAttribute("aria-label", control(overview.mode).textContent + " · " + state.route.name);
    }
  }
  function observe(z) {
    inspect = Math.max(0, Math.min(state.route.top, z));
    message("Observation à " + metres(inspect) + (state.route.scan
      ? " · Glisse la roche pour suivre le profil." : " · Ton grimpeur reste en place."));
  }
  function inspectAt(z) {
    pointers.clear();
    observe(z);
    overview = null;
    hud();
    canvas.focus({ preventScroll: true });
  }
  function navigate(scale, from, to = from) {
    const next = Math.max(stops.atlas, Math.min(maxZoom(), scale));
    if (viewAt(next) !== overview.mode) return zoomOut(next, centre);
    if (overview.move) return zoomOut(next, centre, overview.move(from, to, next / magnification));
    const half = state.route.top / (2 * magnification);
    const middle = Math.max(half, Math.min(centre, state.route.top - half));
    zoomOut(next, overview.pick(from) + (middle - overview.pick(to)) * magnification / next);
  }
  function zoomStep(near) {
    if (!overview) {
      if (interactive() && scene.orbit?.zoomBy(near ? 1.4 : 1 / 1.4)) return;
      return zoomOut();
    }
    const factor = near ? 2 : .5;
    const scale = 2 ** Math.round(Math.log2(magnification * factor));
    navigate(scale, { x: map.clientWidth / 2, y: map.clientHeight / 2 });
  }
  dialog.onwheel = e => {
    if (!modal.hidden || dismissGear || e.metaKey || drag || !e.deltaY || e.target !== canvas && e.target !== map) return;
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode ? 30 : e.ctrlKey ? 6 : 1);
    if (overview) {
      const p = pointer(e);
      if (e.deltaY < 0 && magnification === maxZoom()) return inspectAt(overview.pick(p));
      navigate(magnification * Math.exp(-Math.max(-.7, Math.min(.7, delta / 215))), p);
    } else if (interactive() && scene.orbit?.zoomBy(Math.exp(-delta / 440))) return;
    else if (e.deltaY > 0) zoomOut(maxZoom());
    else if (inspect != null) returnToClimber();
  };
  function routes() {
    show("Choisir une falaise", sites.map(r => button("cliff-" + r.id, siteLabel(r),
      r === state.route)).join("") + button("school", "École · 5 voies de 11 m")
      + (state.status === "won" ? button("results", "Revoir le bilan") : ""), state.status !== "won");
  }
  function bagMenu() {
    const { hasBag, weight } = equipment(state);
    if (!state.bag) show("Sac porté · " + kg(weight), gearSummary(state) +
      "<p>Dépose le sac pour soulager tes bras, puis reviens le chercher.</p>"
      + button("drop", "Déposer le sac", true));
    else show("Sac à " + metres(state.bag.z), hasBag ? button("take", "Reprendre le sac", true)
      : descentToBag(state) != null ? button("fetch", "Redescendre au sac", true)
      : "<p>Le sac est hors de portée de tes appuis précédents. Rejoins-le en grimpant.</p>");
  }
  function chooseClip(a) {
    anchor = a;
    show("Point à " + metres(a.z), `<p>${a.clipped ? "La corde passe par ce point." : "Le point est posé. La corde reste libre ici."}</p>
      <p>Dégaines disponibles · ${equipment(state).remaining} / ${state.gear.rack}</p>`
      + button("clip", a.clipped ? "Détacher la corde" : "Fixer la corde", true)
      + (equipment(state).clipped ? button("fall", "Lâcher la paroi") : ""));
  }
  function anchorMenu() {
    const sorted = state.anchors.slice().sort((a,b) => Math.abs(a.z - state.hip.z) - Math.abs(b.z - state.hip.z));
    const near = sorted.filter(a => nearby(state, a));
    const { clipped } = equipment(state);
    const next = near.find(a => !a.clipped && (!clipped || a.z >= clipped.z)) ?? near.find(a => a === clipped);
    if (next) chooseClip(next);
    else show("Corde", `<p>Dégaines disponibles · ${equipment(state).remaining} / ${state.gear.rack}</p>
      <p>Pose un point à portée de main. Clique ensuite sur le mousqueton pour y fixer ta corde.</p>`
      + button("anchor", "Choisir un ancrage", true)
      + (clipped ? button("fall", "Lâcher la paroi") : "")
      + (state.route.id === "zirben-david" && !beforeTrial
        ? "<p>Exercice à 4,4 m de hauteur, sans modifier ta tentative.</p>" + button("pendulum", "Essayer le pendule") : ""));
  }
  function trial() {
    const run = ascent(state.route, state.gear);
    for (const { limb, holdId } of run.route.line.slice(0,22)) {
      const error = placeLimb(run, limb, holdId);
      if (error) return message(error);
      if (run.moves === 16) {
        const issue = putAnchor(run, { x: run.hip.x - .38, z: run.hip.z + .50 }) || clip(run, run.anchors[0]);
        if (issue) return message(issue);
      }
    }
    beforeTrial = state;
    begin(run);
    show("Le pendule", "<p>Tu es au-dessus de ta dernière dégaine. Observe le mou, puis le freinage. Au retour, déplace le baudrier ou utilise Gauche et Droite pour atteindre une prise.</p>"
      + button("fall", "Lâcher la paroi", true) + button("stop-trial", "Terminer l’exercice"), false);
  }
  function stopTrial() {
    const run = beforeTrial;
    beforeTrial = null;
    begin(run);
  }
  function grab(key, p, radius) {
    const r = state.rope;
    if (!r?.caught || r.recovery) return;
    const goals = ropeGoals(r);
    const tries = [];
    for (const k of limbs.includes(key) ? [key] : ["lh","rh"]) {
      for (const hold of ropeOptions(state,k)) {
        const q = p ? scene.project(hold) : hold;
        const d = p ? Math.hypot(q.x-p.x, q.y-p.y) : Math.hypot(q.x-goals[k].x, q.z-goals[k].z);
        if (!p || d < radius) tries.push({ k, hold, d });
      }
    }
    select();
    for (const { k, hold } of tries.sort((a,b) => a.d-b.d)) {
      const error = graspRopeHold(state, k, hold.id);
      if (!error) return message(names[k] + " à " + metres(hold.z) + " · Reprise des appuis…");
      if (tooFastToGrip(r)) return message(error);
    }
    message(p ? "Glisse vers un rebord à portée ou utilise Saisir." : "Balance-toi vers la voie ou ravale un peu de corde.");
  }
  function manageRope(op) {
    if (advancePlayer()) return;
    const r = state.rope;
    if (op === "forces") {
      return show("Efforts dans la corde",
        `<p>Tension au baudrier · <b>${tension(r.tension)}</b><br>Maximum · ${tension(r.peak)}
        <br>Chute verticale · ${metres(r.start-r.lowest)}<br>Vitesse · ${Math.hypot(r.velocity.x,r.velocity.y,r.velocity.z).toFixed(1).replace(".",",")} m/s</p>
        <p>Dernier point · ${metres(r.anchor.z+.16)}<br>Brin au repos · ${metres(r.length)}
        <br>Mou · ${Math.round(100*ropeSlack(state.route,r))} cm<br>Allongement · ${Math.round(r.stretch*100)} cm</p>
        <p>Gauche et Droite donnent de l’élan. Ravaler raccourcit le brin, Mou l’allonge. Saisir tente une prise voisine. Ces estimations sont propres au jeu.</p>`);
    }
    canvas.focus({preventScroll:true});
    if (!r.caught || r.recovery) return;
    if (op === "grab") return grab(limb);
    if (op === "left" || op === "right") pump(r, op === "left" ? -1 : 1);
    else reel(r, op === "haul" ? -.38 : .38);
    message(swingTip);
  }
  function startDescent(index) {
    if (index == null || state.status !== "playing") return;
    descent = index;
    hud();
    message("Descente sur tes appuis précédents…");
  }
  function stepDown() {
    resetPose();
    if (state.trail.length <= descent) {
      returnToClimber();
      save();
      if (state.bag && equipment(state).hasBag) bagMenu();
      else message("Descente terminée · " + metres(state.hip.z));
    }
  }
  function done(error, success) {
    resetPose();
    save();
    message(error || success);
    if (state.status === "won") results();
  }
  function results() {
    show(state.route.id.startsWith("zirben-") ? "Section terminée" : "Sommet atteint", `<p>${heightLabel(state.route)} · Jour ${state.day} · ${state.moves} mouvements<br>
      ${state.anchors.length} points posés · ${state.falls} chutes</p>`
      + button("routes", "Choisir une falaise", true) + button("leave", "Accueil"), false);
  }
  function place(p, gesture) {
    if (!gesture && advancePlayer()) return;
    const key = limb;
    const previous = scene.orbit && !reduced.matches && !dynamics(state)?.loose && { ...state };
    const error = placeLimb(state, key, p?.id);
    done(error, "Appui chargé · Déplace le bassin ou libère un autre membre.");
    if (!error && previous && state.moves > previous.moves && state.status === "playing") {
      const start = performance.now();
      const elapsed = gesture?.departure ? start - gesture.departure : 0;
      const arrival = gesture?.arrival ? start - gesture.arrival : 0;
      landing = { key, previous, start, release: Math.max(0, 155 - elapsed),
        flight: Math.max(0, 280 - arrival), grip: testGrip(arrival) };
    }
  }
  // A tap, keyboard press or fast flick may finish between two frames.
  // Show the unweighting and catch without charging a second flight in
  // strain(). A new gesture always takes priority over this follow-through.
  function followThrough(now) {
    if (!landing) return;
    const { start, key, release, flight, previous, grip } = landing;
    const t = now - start;
    if (reduced.matches || drag || limb || !scene.orbit || t >= release + flight + 250) {
      landing = null;
      return;
    }
    if (t < release) {
      const balance = distribute(previous, key, null, null, smooth((release - t) / 155));
      return { limb: key, contact: { stance: previous }, balance };
    }
    const pressure = grip + (1 - grip) * smooth((t - release - flight) / 250);
    return { limb: key, balance: distribute(state, key, null, null, pressure) };
  }
  function action(op) {
    const cancelPoint = op === "anchor" && placing;
    if (!modal.hidden) closePanel();
    drag = null;
    placing = false;
    control("anchor").setAttribute("aria-pressed", "false");
    if (op === "pendulum") return trial();
    if (op === "stop-trial" && beforeTrial) return stopTrial();
    if (op === "fall") {
      if (state.rope || !equipment(state).clipped) return;
      physicsTime = performance.now();
      return done(dropOnRope(state));
    }
    if (state.rope && ["left","right","haul","slack","grab","forces"].includes(op)) return manageRope(op);
    if (state.rope && ["anchor","rope","descend","bag","sleep","lh","rh","recover"].includes(op)) return;
    if (op === "recover") return recover();
    if (dynamics(state)?.loose && ["anchor", "rope", "bag", "sleep", "descend", "lh", "rh"].includes(op)) {
      return message("Reprends appui avant cette action.");
    }
    if (op === "leave") {
      destroy();
      onExit(state?.status ?? "playing");
    } else if (op === "school") {
      destroy();
      school();
    } else if (op === "routes") {
      if (beforeTrial) return show("Exercice de pendule", "<p>Termine l’exercice pour retrouver ta tentative et changer de falaise.</p>" + button("stop-trial", "Terminer l’exercice", true));
      save(); routes();
    }
    else if (op.startsWith("cliff-")) {
      const route = sites.find(r => r.id === op.slice(6));
      if (state.route !== route || state.status === "won") prepare(route);
    }
    else if (op === "results") results();
    else if (op === "pause") pause();
    else if (op === "restart") prepare(state.route, true);
    else if (["rear", "profile", "eyes", "void"].includes(op) && scene.orbit) {
      scene.orbit.preset(op === "rear" ? "back" : op);
      cameraControls();
      message(op === "eyes" || op === "void" ? "Glisse pour regarder autour de toi. Dos retrouve le grimpeur."
        : "Glisse la roche pour tourner à 360°. La molette règle la distance.");
      if (dynamics(state)?.loose) message(names[dynamics(state).loose] + " libre · Vise une prise ou reprends l’ancienne.");
      canvas.focus({ preventScroll: true });
    }
    else if (op === "map") overview ? returnToClimber() : zoomOut();
    else if (Object.hasOwn(stops, op)) zoomOut(stops[op]);
    else if (op === "center" && overview) zoomOut(stops[overview.mode]);
    else if (op === "far" || op === "near") zoomStep(op === "near");
    else if (op === "return" || op === "wake" || op === "stop") { returnToClimber(); save(); }
    else if (op === "help") show("Ta première longueur",
      `<p><b>Grimper.</b> Prends une main ou un chausson et cherche un rebord sur la roche. Glisse le baudrier pour décaler le bassin. Sur mobile, utilise un deuxième doigt pendant la recherche. Touche G ou D pour délayer un bras.</p>
       <p><b>Ballant.</b> Touche brièvement une main ou un pied, ou lâche-le dans le vide. Le corps peut pivoter autour des trois appuis restants. Contrebalance avec le bassin. Glisse le membre libre vers une prise, touche un rebord ou choisis Reprendre. Même après la saisie, il faut freiner le mouvement.</p>
       <p><b>David en 3D.</b> Maintiens une main ou un pied pour l’alléger. Glisse vers une nouvelle prise. Reste dessus pour la charger progressivement, puis relâche pour valider. Reviens sur la prise de départ pour te rattraper.</p>
       <p>Glisse le décor pour tourner autour du grimpeur. La roche s’efface si la caméra passe derrière. Profil montre le dévers, Yeux et Vide placent la caméra sous le casque. Dos rétablit le cadrage de départ. Au clavier, utilise les flèches pour tourner sans membre sélectionné, V pour la vue subjective et 0 pour revenir de dos.</p>
       <p><b>T’assurer.</b> Clique sur la roche près de toi, pose un point, puis sélectionne le mousqueton pour fixer la corde. Sans corde, tu repars du pied. Pour tester une chute au dernier point relié, choisis Corde puis Lâcher la paroi.</p>
       <p><b>En suspension.</b> Glisse le baudrier ou utilise les flèches gauche et droite pour te balancer. Ravale de la corde avec la flèche du haut ou donne du mou avec celle du bas. Glisse une main ou un pied vers la roche, touche une prise ou appuie sur Espace pour essayer de la saisir. Attends que ta vitesse diminue.</p>
       <p><b>Passer la nuit.</b> Le duvet permet de dormir au pied ou sur une vire. Avec la tente suspendue, tu peux aussi dormir près d’un point relié. Le sac peut rester sur place. Descendre te ramène sur tes appuis.</p>
       <p><b>Lire la voie.</b> Falaise ouvre la vue d’ensemble. Les repères horizontaux indiquent les vires. Sur une paroi scannée, utilise les boutons de zoom, touche une hauteur et fais glisser la roche. Le profil montre le dévers, qui fatigue davantage les bras.</p>
       <p><b>Prendre du recul.</b> Après la paroi, dézoome encore pour survoler la falaise puis voir le massif. Pince la roche loin du grimpeur ou utilise la molette. Glisse pour explorer. Touche le secteur sur la carte, puis le tracé dans la vue drone. La partie reste en pause.</p>
       <p>Clavier · 1 à 4 pour les membres, Espace pour lâcher ou reprendre, flèches et Entrée pour les prises, ZQSD pour le bassin, M pour la vue d’ensemble, + et − pour le zoom, 0 pour recentrer.</p>
       <p><b>Zirbenwald.</b> Trois sections issues du laser terrestre et de la photogrammétrie. Les appuis sont estimés sur le relief. Maillage, éclairage et adaptation des tracés d’après
       <a href="https://doi.org/10.5281/zenodo.13838949" target="_blank" rel="noopener">Rocktopo</a>
       de C. Bottaro, L.-Y. Chang, D. Thomas, S. Jai, A. Kedich et J. Doornbos (2024),
       <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>.</p>
       <p><b>El Capitan.</b> Relief issu du relevé laser de l’<a href="https://doi.org/10.5066/P1YT5RK3" target="_blank" rel="noopener">USGS</a> (2022). Le tracé, les prises, les vires et la cotation sont simulés. Ces parois ne sont pas des topos d’escalade.</p>
       <p><b>Paysages.</b> Vues drone composées dans Blender. Les cartes situent les secteurs approximativement, avec des courbes tous les 100 m. Les voies de la Maladeta sont inventées.</p>
       <p>Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.</p>`);
    else if (op === "anchor") {
      if (cancelPoint) return message("Glisse une main, un pied ou le bassin.");
      placing = true;
      select();
      control("anchor").setAttribute("aria-pressed", "true");
      message("Clique sur la roche à portée de main pour placer le point.");
    } else if (op === "place") done(putAnchor(state, point), "Point posé · Clique sur le mousqueton pour fixer la corde.");
    else if (op === "rope") anchorMenu();
    else if (op === "clip") {
      const error = clip(state, anchor);
      done(error, anchor.clipped ? "Corde fixée · Ce point te retient en cas de chute." : "Corde détachée de ce point.");
    } else if (op === "bag") bagMenu();
    else if (op === "take" || op === "drop") done(handleBag(state), state.bag ? "Sac déposé · Tu grimpes plus léger." : "Sac repris · " + kg(equipment(state).weight) + " portés.");
    else if (op === "sleep") {
      const { hasBag, canSleep } = equipment(state);
      show("Bivouac", state.gear.sleep === "none" ? "<p>Tu es parti sans couchage. Tu peux délayer tes bras avec G et D.</p>"
        : !hasBag ? "<p>Ton duvet est dans le sac. Rejoins-le pour dormir.</p>" + button("bag", "Localiser le sac", true)
        : !canSleep && state.gear.sleep === "bag" ? "<p>Avec le duvet seul, rejoins une vire ou le pied de la falaise.</p>"
        : !canSleep ? "<p>Fixe ta corde à un point tout près de toi ou rejoins une vire.</p>" + button("rope", "Voir la corde", true)
        : "<p>Quatre heures soulagent les bras. Huit heures effacent la fatigue.</p>"
          + button("eight", "Dormir 8 h", true) + button("four", "Dormir 4 h"));
    } else if (op === "eight" || op === "four") {
      const error = bivouac(state, op === "eight" ? 8 : 4);
      done(error, "Bivouac · Réveil à " + clock(state.hour));
      hud();
    } else if (op === "descend") show("Descendre", state.trail.length
      ? "<p>Tu reprends tes mouvements en sens inverse. La corde se détache des points dépassés.</p>"
        + (descentToBag(state) != null ? button("fetch", "Redescendre au sac", true) : "")
        + button("one", "Reculer d’un mouvement") + button("base", "Revenir au pied")
      : "<p>Tu es au pied de la falaise.</p>");
    else if (op === "fetch") startDescent(descentToBag(state));
    else if (op === "base") startDescent(0);
    else if (op === "one") startDescent(state.trail.length - 1);
    else if (op === "lh" || op === "rh") {
      const error = rest(state, op);
      if (!error) scene.shakeOut(op, state.moves);
      done(error, "Avant-bras reposé.");
    } else if (op === "balance") {
      if (state.rope) return manageRope("forces");
      const load = dynamics(state)?.load ?? equilibrium(state);
      const rows = limbs.map(key => {
        const f = load.forces[key];
        return `<tr><th scope="row">${names[key]}</th><td>${Math.round(f.load)} N</td><td>${Math.round(f.z)} N</td></tr>`;
      }).join("");
      const { ledge } = equipment(state);
      show("Efforts sur la paroi", `<p>${load.free ? names[load.free] + " libre" : "Quatre appuis"} · ${Math.round(100*load.feet)} % du poids sur les pieds</p>
        <table class="bw-forces"><thead><tr><th>Appui</th><th>Force</th><th>Verticale</th></tr></thead><tbody>${rows}</tbody></table>
        <p>Poids avec équipement · ${Math.round(load.weight)} N<br>Moment résultant · ${load.torqueError.toFixed(1).replace(".", ",")} N·m</p>
        <p>Pendant le balancement, les appuis accélèrent ou freinent le corps. La somme des forces verticales peut alors dépasser le poids ou lui être inférieure.</p>
        <p>La force totale inclut les efforts latéraux. ${ledge && !load.free ? "Tu peux te reposer ici." : ""}</p>
        <p>Estimations du jeu pour un corps de 70 kg, hors tension de la corde.</p>`);
    }
  }
  dialog.onclick = e => {
    const b = e.target.closest("[data-wall]");
    if (b) action(b.dataset.wall);
  };
  dialog.oncancel = e => {
    e.preventDefault();
    if (dismissGear) return cancelGear();
    if (state.status === "won") return results();
    if (!modal.hidden) closePanel();
    else if (overview || inspect != null || placing || drag || descent != null || state.sleeping) {
      placing = false;
      returnToClimber();
    } else pause();
  };
  function interactive() {
    return !dismissGear && modal.hidden && !overview && inspect == null && !state.sleeping && descent == null && state.status === "playing";
  }
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (dismissGear || !modal.hidden || e.metaKey || e.ctrlKey || e.altKey || drag) return;
    if (e.key.toLowerCase() === "m") return action("map");
    if (interactive() && state.rope) {
      const op = { ArrowLeft:"left", ArrowRight:"right", ArrowUp:"haul", ArrowDown:"slack",
        q:"left", a:"left", d:"right", z:"haul", w:"haul", s:"slack", " ":"grab", Enter:"grab" }[e.key];
      if (op) {
        if (["Enter"," "].includes(e.key) && e.target !== canvas) return;
        e.preventDefault();
        if (!e.repeat) action(op);
        return;
      }
      if (/^Digit[1-4]$/.test(e.code)) {
        const key = limbs[Number(e.code.at(-1))-1];
        select(key);
        message(names[key] + " · Touche la roche ou appuie sur Espace.");
        canvas.focus({preventScroll:true});
        return;
      }
    }
    if (interactive() && scene.orbit) {
      if (e.key === "0") return action("rear");
      if (e.key.toLowerCase() === "v") return action(scene.orbit.firstPerson ? "rear" : "eyes");
      if (!targets.length && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const dx = (e.key === "ArrowRight") - (e.key === "ArrowLeft");
        const dy = (e.key === "ArrowDown") - (e.key === "ArrowUp");
        scene.orbit.turn(dx * 36, dy * 36);
        cameraControls();
        return;
      }
    }
    if (e.key === "-" || (overview || scene.orbit) && ["+", "=", "0"].includes(e.key)) {
      e.preventDefault();
      return action(e.key === "0" ? "center" : e.key === "-" ? "far" : "near");
    }
    if (overview && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const dx = (e.key === "ArrowRight") - (e.key === "ArrowLeft");
      const dy = (e.key === "ArrowDown") - (e.key === "ArrowUp");
      const x = map.clientWidth / 2, y = map.clientHeight / 2;
      return navigate(magnification, { x, y }, { x: x - dx * 80, y: y - dy * 80 });
    }
    if (!interactive() || state.rope) return;
    const index = ["Digit1","Digit2","Digit3","Digit4"].indexOf(e.code);
    const key = e.key.toLowerCase();
    const body = dynamics(state);
    if (body?.reach) return;
    if (e.code === "Space" && (body?.loose || limbs.includes(limb)) && e.target === canvas) {
      if (!e.repeat) body?.loose ? recover() : releaseLimb(limb);
    } else if (index >= 0) {
      if (body?.loose && body.loose !== limbs[index]) return message("Reprends d’abord ton appui libre.");
      select(limbs[index]);
      message(names[limb] + " · Espace pour lâcher ou reprendre, flèches pour viser, Entrée pour poser.");
    } else if (e.key.startsWith("Arrow") && targets.length) {
      const delta = ["ArrowUp", "ArrowRight"].includes(e.key) ? 1 : -1;
      const i = focus ? targets.indexOf(focus) + delta : 0;
      focus = targets[(i + targets.length) % targets.length];
      const dx = Math.round((focus.x - state.contacts[limb].x) * 100);
      message(names[limb] + " · " + metres(focus.z) + " · " + Math.abs(dx) + (dx < 0 ? " cm à gauche" : " cm à droite"));
    } else if (e.key === "Enter" && e.target === canvas && focus) place(focus);
    else if (["z","w","q","a","s","d"].includes(key)) {
      const dx = key === "d" ? 1 : key === "q" || key === "a" ? -1 : 0;
      moveBelt(state.shift + dx * .2, state.extension + (dx ? 0 : key === "s" ? -.2 : .2));
      refresh();
    } else return;
    e.preventDefault();
    if (modal.hidden) canvas.focus({preventScroll:true});
  };

  function closest(points, p, radius) {
    let pick;
    for (const q of points) {
      const pos = scene.project(q);
      const d = Math.hypot(pos.x - p.x, pos.y - p.y);
      if (d < radius) { radius = d; pick = q; }
    }
    return pick;
  }
  const pointer = e => ({ x: e.offsetX, y: e.offsetY });
  // Both surfaces use pointer events for taps, pans and pinches. Cancel
  // the browser's competing swipe so a fast pan cannot swallow the next
  // toolbar click (notably Recenter in Chromium on touch screens).
  for (const surface of [canvas, map]) {
    surface.addEventListener("touchstart", e => e.preventDefault(), { passive: false });
  }
  function track(target, e) {
    target.setPointerCapture(e.pointerId);
    const p = pointer(e);
    pointers.set(e.pointerId, { ...p, start: p, moved: false });
    if (pointers.size > 1) for (const finger of pointers.values()) finger.moved = true;
  }
  map.onpointerdown = e => {
    if (e.button === 0 && pointers.size < 2) track(map, e);
  };
  function explore(e) {
    const finger = pointers.get(e.pointerId);
    if (!finger) return;
    const p = pointer(e);
    const other = Array.from(pointers.values()).find(q => q !== finger);
    if (other) {
      const gap = a => Math.max(12, Math.hypot(a.x - other.x, a.y - other.y));
      const mid = a => ({ x: (a.x + other.x) / 2, y: (a.y + other.y) / 2 });
      const ratio = gap(p) / gap(finger);
      if (overview) navigate(magnification * ratio, mid(finger), mid(p));
      else if (!scene.orbit?.zoomBy(ratio)) zoomOut(maxZoom());
    } else if (overview) {
      if (!finger.moved && Math.hypot(p.x - finger.start.x, p.y - finger.start.y) < 6) return;
      finger.moved = true;
      navigate(magnification, finger, p);
    }
    Object.assign(finger, p);
  }
  function release(e) {
    const finger = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (!finger || finger.moved || !overview || e.type !== "pointerup") return;
    const p = pointer(e);
    const selection = overview.pick(p);
    if (selection === "drone") return zoomOut(stops.drone);
    if (selection != null) return inspectAt(selection);
    navigate(magnification * 1.5, p);
  }
  map.onpointermove = explore;
  map.onpointerup = map.onpointercancel = map.onlostpointercapture = release;
  canvas.oncontextmenu = e => { if (scene.orbit) e.preventDefault(); };
  canvas.onpointerdown = e => {
    // Two fingers on empty rock control the camera. A held hand or
    // foot reserves the second finger for the climber's balance.
    if (e.pointerType === "touch" && !e.isPrimary && (drag && !drag.key && !placing || pan)) {
      const first = pan ?? drag;
      pointers.set(first.id, { ...(first.pointer ?? first.start), moved: true });
      track(canvas, e);
      if (!scene.orbit || pan) zoomOut(maxZoom());
      drag = null;
      return;
    }
    if (inspect != null && state.route.scan && e.isPrimary && e.button === 0) {
      canvas.setPointerCapture(e.pointerId);
      pan = { id: e.pointerId, start: pointer(e), z: inspect };
      return;
    }
    if (!interactive() || e.button !== 0 && !(e.button === 2 && scene.orbit)) return;
    const p = pointer(e), radius = e.pointerType === "touch" ? 32 : 24;
    if (drag) {
      if (state.rope || !limbs.includes(drag.key) || drag.balance || e.pointerType !== "touch") return;
      const hip = drag.contact?.stance.hip ?? state.hip;
      if (!closest([hip], p, radius)) return;
      canvas.setPointerCapture(e.pointerId);
      drag.balance = { id: e.pointerId, start: p, shift: state.shift, extension: state.extension };
      return;
    }
    if (!e.isPrimary) return;
    if (advancePlayer()) return;
    const body = dynamics(state);
    if (body?.reach || state.rope?.recovery) return;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({preventScroll:true});
    const all = { ...state.contacts, hip: state.hip };
    if (state.rope) {
      const goals = ropeGoals(state.rope);
      for (const k in all) all[k] = scene.member(k) ?? goals[k];
    }
    if (body?.loose) all[body.loose] = scene.member(body.loose) ?? body.end;
    const contact = closest(Object.values(all), p, radius);
    const key = !placing && e.button === 0 &&
      (Object.keys(all).find(k => all[k] === contact) ?? (scene.orbit && stage.memberAt(p, radius)));
    if (body?.loose && key && key !== body.loose && key !== "hip") {
      return message("Déplace le bassin ou le membre libre.");
    }
    // Keep the entire glove easy to grab. At the wall, match the edge
    // under the fingertip instead of snapping across neighbouring lips.
    const snap = state.route.id.startsWith("zirben-") ? (e.pointerType === "touch" ? 19 : 14) : radius + 3;
    drag = { id: e.pointerId, start: p, startTime: performance.now(), key, radius, snap,
      rotate: !key && !placing && !!scene.orbit, secondary: e.button === 2, shift: state.shift, extension: state.extension };
    if (key) {
      select(key);
      if (state.rope) return message(key === "hip" ? "Glisse de côté pour prendre de l’élan." : names[key] + " · Vise une prise.");
      message(key === "hip" ? "Glisse le baudrier pour répartir le poids." : state.route.id === "zirben-david"
        ? names[key] + " · Maintiens pour alléger, glisse pour déplacer."
        : names[key] + " · Cherche un rebord dans la roche.");
    }
  };
  function moveBelt(x, z) {
    // A second finger can still counterbalance a deliberately free limb.
    if (scene.orbit && !limbs.includes(drag?.key)) stage.moveBelt(state, x, z, dynamics(state)?.loose);
    else shift(state, x, z);
  }
  function transfer(finger, p) {
    let delta = scene.orbit?.shiftDelta(finger.start, p);
    if (!delta) {
      const start = scene.onWall(finger.start), end = scene.onWall(p);
      delta = { x: end.x - start.x, z: end.z - start.z };
    }
    moveBelt(finger.shift + delta.x / .18, finger.extension + delta.z / .16);
    // Re-evaluate the preview before the first finger commits the limb.
    if (drag.contact) drag.contact = probe(state, limb, drag.contact.target.id);
    const balance = bodyLoad();
    showLoad(balance);
    message(balance.margin < 0 ? "Le corps bascule · Reprends appui." :
      "Centre de gravité · " + Math.round(balance.feet * 100) + " % du poids sur les pieds.");
  }
  canvas.onpointermove = e => {
    if (pointers.has(e.pointerId)) return explore(e);
    if (pan?.id === e.pointerId) {
      pan.pointer = pointer(e);
      const start = scene.onWall(pan.start);
      return observe(pan.z + start.z - scene.onWall(pointer(e)).z);
    }
    if (drag?.balance?.id === e.pointerId) return transfer(drag.balance, pointer(e));
    if (drag?.id !== e.pointerId) return;
    const p = pointer(e), dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if (!drag.pointer && Math.hypot(dx, dy) < 4) return;
    if (drag.key && advancePlayer()) return;
    const previous = drag.pointer ?? drag.start;
    if (!drag.pointer) drag.departure = performance.now();
    drag.pointer = p;
    if (drag.rotate && scene.orbit) {
      scene.orbit.turn(p.x - previous.x, p.y - previous.y);
      cameraControls();
      message(scene.orbit.firstPerson ? "Vue subjective · Glisse pour regarder autour de toi."
        : "Orbite libre · Dos rétablit le cadrage de départ.");
    } else if (state.rope) {
      if (limbs.includes(drag.key)) {
        const hit = closest(ropeOptions(state, drag.key), p, drag.snap);
        message(hit ? "Relâche à " + metres(hit.z) + " pour saisir." : "Cherche un rebord à portée.");
      }
    } else if (drag.key === "hip") {
      transfer(drag, p);
    } else if (drag.key) {
      const hit = closest(targets, p, drag.snap);
      if (hit && drag.contact?.target === hit) return;
      drag.contact = hit && probe(state, limb, hit.id);
      drag.arrival = performance.now();
      const load = bodyLoad();
      showLoad(load);
      if (load.margin < 0) message(drag.contact ? "Le corps bascule · Relâche pour saisir." : "Le corps bascule · Reprends appui.");
      else if (drag.contact) message(names[limb] + " · Relâche à " + metres(hit.z));
      else message(names[limb] + " libre · Trois appuis en charge.");
    }
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (pointers.has(e.pointerId)) return release(e);
    if (pan?.id === e.pointerId) { pan = null; return; }
    if (drag?.id !== e.pointerId && drag?.balance?.id !== e.pointerId) return;
    if (!state.rope) shift(state, drag.shift, drag.extension);
    resetPose();
    message("Geste annulé.");
  };
  canvas.onpointerup = e => {
    if (pointers.has(e.pointerId)) return release(e);
    if (pan?.id === e.pointerId) { pan = null; return; }
    if (drag?.balance?.id === e.pointerId) {
      drag.balance = null;
      return;
    }
    if (drag?.id !== e.pointerId) return;
    if (drag.key && advancePlayer()) return;
    const gesture = drag;
    const { key, pointer: moved, radius, snap, secondary } = gesture;
    const p = pointer(e);
    drag = null;
    if (secondary || moved && !key) return;
    if (state.rope) {
      if (key === "hip" && moved) {
        const dx = scene.orbit?.shiftDelta(gesture.start,p)?.x ?? scene.onWall(p).x - scene.onWall(gesture.start).x;
        pump(state.rope, dx / .28);
        select();
        return message(swingTip);
      }
      return grab(key || limb, p, moved ? snap : radius);
    }
    const member = limbs.includes(key);
    const loose = dynamics(state)?.loose;
    if (member && moved && !closest(targets, p, snap) && closest([state.contacts[key]], p, snap)) {
      land(state);
      return done(null, "Appui repris.");
    }
    if (moved && key === "hip") return done(null, "Bassin déplacé · " + Math.round(bodyLoad().feet * 100) + " % sur les pieds.");
    if (moved && member) {
      const hit = closest(targets, p, snap);
      return hit ? place(hit, gesture) : releaseLimb(key, scene.onWall(p));
    }
    if (loose) {
      select(loose);
      const hit = closest(targets, p, snap);
      if (hit && !key) return place(hit);
      if (key === loose || closest([state.contacts[loose]], p, radius)) return recover();
      return message(names[loose] + " libre · Cherche une prise à portée.");
    }
    // The carabiner hangs 16 cm below its bolt. Both are tappable.
    const gate = scene.project({ x: 0, y: -.05, z: .16 }).y;
    const bolt = scene.project({ x: 0, y: -.05, z: 0 }).y;
    const a = closest(state.anchors, p, radius) ?? (scene.orbit
      ? stage.gateAt(state.anchors, p, radius)
      : closest(state.anchors, { x: p.x, y: p.y + gate - bolt }, radius));
    // A stationary tap can select a quickdraw under the hand. A drag
    // at the same spot still starts from the planted limb.
    if (!placing && a) { resetPose(); return chooseClip(a); }
    if (member && performance.now() - gesture.startTime < 245) return releaseLimb(key);
    if (member) { resetPose(); return message("Appui repris."); }
    if (!placing && key) return;
    if (!placing && state.bag && closest([state.bag], p, radius + 5)) return bagMenu();
    point = scene.onWall(p);
    if (point.miss || Math.abs(point.x) > 1 || point.z < .25) {
      message("Vise la roche à portée de bras.");
      return;
    }
    show("Ancrage à " + metres(point.z), "<p>Pose le point, puis fixe la corde au mousqueton.</p>"
      + button("place", "Poser un point", true));
  };
  // Integrate up to each input change as well as each frame. A slow GPU
  // can skip an entire unloading or grip ramp between two repaints.
  function advancePlayer(now = performance.now()) {
    let time = Math.max(physicsTime, now - 1000);
    physicsTime = now;
    if (state.rope) {
      const caught = state.rope.caught;
      const result = strain(state, (now - time) / 1000);
      if (result) {
        done(result);
        return true;
      }
      if (!caught && state.rope.caught) message(swingTip);
      return false;
    }
    const body = dynamics(state);
    const reaching = body?.reach;
    const swinging = body?.loose && !(drag?.key === body.loose && drag.pointer);
    const ramp = !swinging && limbs.includes(drag?.key) && (scene.orbit || body?.loose);
    while (time < now) {
      const end = ramp ? Math.min(time + 1000/120, now) : now;
      const load = swinging ? undefined : bodyLoad((time + end) / 2);
      const fall = strain(state, (end - time) / 1000, load);
      if (fall) {
        done(fall);
        return true;
      }
      time = end;
    }
    if (reaching && !body.loose) done(null, "Appui repris.");
    return false;
  }
  let lastStep = 0;
  function draw(now) {
    frame = requestAnimationFrame(draw);
    const interval = !reduced.matches && (drag || state?.rope || dynamics(state)?.loose || scene.moving(now)) ? 14 : 30;
    if (dismissGear || now - last < interval || !modal.hidden || overview) return;
    last = now;
    let balance;
    if (descent != null && now - lastStep > 170) {
      lastStep = now;
      // Bound the duration on a multi-day route. Each skipped frame still
      // unwinds the exact intermediate steps and their rope state.
      const count = Math.ceil((state.trail.length - descent) / 22);
      for (let i = 0; i < count; i++) descend(state);
      stepDown();
    } else if (interactive()) {
      advancePlayer();
      balance = dynamics(state)?.load ?? bodyLoad();
      if (drag?.key && balance?.grip != null && !drag.balance) {
        if (balance.margin < 0) message("Le corps bascule · Reprends vite appui.");
        else if (drag.contact && !drag.planted) {
          const test = balance.grip > 0 ? "Test à " + Math.round(balance.forces[drag.key].load) + " N · " : "";
          message(test + "Relâche à " + metres(drag.contact.target.z) + " pour saisir.");
        }
      }
      showLoad(balance);
      updateArms();
    }
    const follow = followThrough(now);
    scene.draw(state, { limb, targets, balance, frameHolds, inspect, dragging: !!drag,
      pointer: drag?.key && !drag.planted && drag.pointer, contact: !drag?.planted && drag?.contact,
      reducedMotion: reduced.matches, ...follow, ...movingBody() });
  }
  document.addEventListener("visibilitychange", hide);
  window.addEventListener("resize", resize);
  window.addEventListener("pagehide", save);
  prepare(sites[0]);
  draw(last + 35);
  return destroy;
}

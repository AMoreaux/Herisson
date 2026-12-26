import { loadFoley, playFoley } from "./foley.js";
import { audioOutput } from "./master-audio.js";
import { mobileFrameDue } from "./mobile.js";
import { courses } from "./race-catalog.js";
import { raceFlasks, raceFood, raceLayer } from "./race-props.js";
import { isCircuit } from "./itineraries.js";

function segment(dist, x) {
  let i = 1,
    j = dist.length - 1;
  while (i < j) {
    const mid = (i + j) >> 1;
    if (dist[mid] < x) i = mid + 1;
    else j = mid;
  }
  return i;
}

// Match the official course distance to the projected polyline. Smooth the
// heading across bends without cutting corners in the official progress.
export function locate(points, dist, m, length = courses.aneto.m) {
  const scale = dist.at(-1) / length;
  const d = Math.min(length, Math.max(0, m)) * scale;
  // Integrate angles, not vectors. Opposite legs of a hairpin otherwise
  // cancel out and flip the runner by 180 degrees in one frame.
  function heading(behind, ahead) {
    const lo = Math.max(0, d - behind * scale);
    const hi = Math.min(dist.at(-1), d + ahead * scale);
    let angle = 0,
      sum = 0;
    for (let i = segment(dist, lo); i < dist.length && dist[i - 1] < hi; i++) {
      const weight = Math.min(hi, dist[i]) - Math.max(lo, dist[i - 1]);
      if (weight <= 0) continue;
      const [x, z] = points[i - 1];
      const next = (Math.atan2(points[i][0] - x, points[i][1] - z) * 180) / Math.PI;
      angle += turn(angle, next);
      sum += angle * weight;
    }
    return (sum / (hi - lo || 1) + 360) % 360;
  }
  const i = segment(dist, d);
  const f = (d - dist[i - 1]) / (dist[i] - dist[i - 1] || 1);
  const [x, z, alt] = points[i].map((n, k) => points[i - 1][k] + (n - points[i - 1][k]) * f);
  return { x, z, alt, heading: heading(1.2, 1.8), cameraHeading: heading(4, 6) };
}
// Sample both legs of a turn, just as the solo renderer does. The heading
// at the tip of an out-and-back points across the trail.
export function stationTraces(route, dist) {
  const stops = new Set();
  if (Number.isFinite(route.aid) && route.aid > 0 && route.aid < route.m) stops.add(route.aid);
  if ((isCircuit(route) || route.circuit) && Number.isFinite(route.m)) {
    for (let m = 5000; m < route.m; m += 5000) stops.add(m);
  }
  return [...stops].sort((a, b) => a - b).map((m) => ({
    m,
    fruit: m === route.aid && !!route.banana,
    trace: [-8, -4, 0, 4, 8].map((delta) => {
      const { x, z } = locate(route.points, dist, m + delta, route.m);
      return [x, z];
    }),
  }));
}

// The same physical trail may be used on two different legs.
export function stationAt(stations, progress) {
  let nearest;
  for (const stop of stations) {
    const gap = Math.abs(stop.m - progress);
    if (gap <= 350 && (!nearest || gap < Math.abs(nearest.m - progress))) nearest = stop;
  }
  return nearest;
}

const stationApproach = 26;
export function stationLane(lane, distance) {
  if (distance >= stationApproach) return lane;
  const narrow = Math.tanh(lane / 1.15) * 1.15;
  return narrow + (lane - narrow) * Math.max(0, (distance - 10) / (stationApproach - 10));
}

function turn(from, to) {
  const delta = (((to - from) % 360) + 360) % 360;
  return delta > 180 ? delta - 360 : delta;
}
// Limit prediction on a dropped connection. Only the server can cross the line.
export function liveAt(row, age, length = courses.aneto.m, scale = 1) {
  if (row.status !== "running") return { m: row.m, speed: 0 };
  const v = row.speed || 0;
  const seconds = Math.max(0, Math.min(10, age / 1000));
  return { m: Math.min(length - 0.01, row.m + (v / 3.6) * seconds * scale), speed: seconds < 10 ? v : 0 };
}
// Live display only. Ease out prediction errors by varying forward speed,
// never by rewinding a runner. Keep stops and the finish authoritative.
export function liveMotion(old, row, age, dt, length, rejoining = false, scale = 1) {
  const { m: goal, speed } = liveAt(row, age, length, scale);
  if (old == null || row.status === "finished") return { m: goal, speed };
  // A sleeping tab may have missed minutes. Rejoin once, without
  // spending the rest of the race behind the live pack.
  if (rejoining && goal > old) return { m: goal, speed };
  if (!speed || dt <= 0) return { m: old, speed: 0 };
  const stride = (speed / 3.6) * dt * scale;
  const correction = (goal - old - stride) * (1 - Math.exp(-dt / 1.5));
  const advance = Math.max(0.45 * stride, Math.min(1.8 * stride, stride + correction));
  const m = Math.min(length - 0.01, old + advance);
  return { m, speed: ((m - old) / (dt * scale)) * 3.6 };
}
export function replayAt(row, t) {
  if (!row.trace?.length || t >= row.time) return { m: row.m, speed: 0 };
  const i = Math.min(Math.floor(t / 15), row.trace.length - 1);
  const next = row.trace[i + 1] ?? row.m;
  const seconds = Math.max(1, Math.min(15, row.time - i * 15));
  const v = (next - row.trace[i]) / seconds;
  return { m: row.trace[i] + v * (t - 15 * i), speed: v * 3.6 };
}

// Only completed actions have a cue. Neither plans, aggregate volumes nor a
// stop near the stand say what someone actually took from their vest.
function gesturesFor(race, rider) {
  const cues = [];
  function add(id, at, kind) {
    if (Number.isFinite(at) && at >= 0 && at <= rider.time) cues.push({ id, at, kind });
  }
  for (const e of race.feed ?? []) {
    if (e.bib === rider.bib && e.kind === "refill") add(e.id, e.at, "fill");
  }
  if (rider.me) {
    const { state, plan } = race.me ?? {};
    const gear = { "Bâtons": "poles", Piolet: "axe", Crampons: "spikes" };
    for (const e of state?.feed ?? []) {
      if (e.bib !== rider.bib) continue;
      if (e.kind === "drink" && e.ml > 0) {
        add(e.id, e.at, state.cup && state.aid === e.at && e.ml === 200 ? "cup" : "drink");
      } else if (e.kind === "eat" && e.carbsG > 0) {
        add(e.id, e.at, raceFood(plan, e.name));
      } else if (e.kind === "mix" && e.ml > 0) {
        add(e.id, e.at, "mix");
      } else if (e.kind === "lampMode" || (e.kind === "equipment" && e.name === "Frontale")) {
        add(e.id, e.at, "light");
      } else if (e.kind === "equipment" && typeof e.on === "boolean") {
        const part = Object.hasOwn(gear, e.name) ? gear[e.name] : raceLayer(plan, e.name);
        if (part) add(e.id, e.at, (e.on ? "" : "stow-") + part);
      }
    }
    if (race.solo) {
      for (const [at, kind] of race.gestures ?? []) add(cues.length, at, kind);
    }
  }
  return cues.sort((a, b) => a.at - b.at);
}

const liveCameras = [
  ["auto", "Auto"],
  ["chase", "Immersion"],
  ["drone", "Drone"],
  ["map", "Tactique"],
];

// Loss of the renderer can precede this screen or happen during a race.
// The simulation clock and the position markers belong to the same session.
export function watchRenderMode(change) {
  const sync = () => change(document.documentElement?.dataset.renderMode === "2d");
  globalThis.window?.addEventListener("pyren3d-render-mode", sync);
  sync();
  return () => globalThis.window?.removeEventListener("pyren3d-render-mode", sync);
}

// Touch screens use the world's own camera options and recenter command.
export function cameraControls(mobile) {
  const view = mobile ? "" : `<select data-camera aria-label="Vue de la caméra">
    ${liveCameras.map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}
  </select>`;
  return `<div class="tv-cameras">
    <div class="tv-map-tools">
      <button type="button" data-map-control="out" aria-label="Zoom arrière">−</button>
      <button type="button" data-map-control="in" aria-label="Zoom avant">+</button>
      <button type="button" data-map-control="fit" aria-label="Voir tout le parcours" title="Voir tout le parcours">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg>
      </button>
    </div>
    <div class="tv-view">
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/></svg>
      ${view}
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
    </div>
    <button type="button" data-sound role="switch" aria-checked="false" aria-label="Sons de course" title="Sons de course">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M3 9h4l5-4v14l-5-4H3z"/>
        <path class="muted" d="m16 10 5 5m0-5-5 5"/>
        <path class="audible" d="M16 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12"/>
      </svg>
      <span aria-hidden="true"></span>
    </button>
  </div>`;
}

// Keep the same shot lengths at every race and replay speed.
export function autoDrone(realPlayedS) {
  return realPlayedS % 90 > 75;
}

// A public bib carries no personal reserve or detailed surface. Estimate
// effort from the current segment and never reuse a final state in a replay.
export function raceSound(focus, race, replay, course, dist) {
  const i = segment(dist, focus.m / course.m * dist.at(-1));
  const height = course.points[i][2], rise = height - course.points[i - 1][2];
  const slope = rise / Math.max(1, dist[i] - dist[i - 1]) || 0;
  const reserve = replay == null && focus.me ? race.me?.state?.reserve : undefined;
  const footing = height >= 2200 || Math.abs(slope) >= .15 ? "stone" : "grass";
  return { reserve, footing, slope };
}

export function footsteps() {
  let context, pending = false, nextStep = 0, nextBreath = 0, inhale = false;
  const level = name => (document.getElementById(name + "-volume")?.valueAsNumber ?? 100) / 100;
  const sources = new Set();
  function track(source) {
    sources.add(source);
    source.onended = () => sources.delete(source);
  }
  function stop() {
    for (const source of sources) source.stop();
    sources.clear();
    nextStep = nextBreath = 0;
    inhale = false;
  }
  function visibility() {
    if (document.hidden) stop();
  }
  document.addEventListener?.("visibilitychange", visibility);
  return {
    enabled: false,
    stop,
    async toggle() {
      if (pending) return;
      pending = true;
      try {
        context ??= new AudioContext();
        if (this.enabled) {
          stop();
          await context.suspend();
        } else {
          loadFoley(context);
          await context.resume();
        }
        this.enabled = !this.enabled;
      } finally {
        pending = false;
      }
    },
    play(speed, { reserve, footing, slope = 0 }) {
      if (!this.enabled) return;
      if (!(speed > 0) || document.hidden) return stop();
      const t = context.currentTime;
      if (t < nextStep && t < nextBreath) return;
      const load = Math.min(1, speed / 18 + Math.max(0, slope) * 2);
      const effort = Math.max(load, 1 - (reserve ?? 100) / 100);
      const output = audioOutput(context);
      // One independent breathing cycle, in real time even at ×60.
      if (t >= nextBreath) {
        const volume = level("breath") * (.025 + .055 * effort);
        const voice = playFoley(context, output, inhale ? "inhale" : "exhale",
          volume * (inhale ? .7 : 1), t, .85 + .25 * effort);
        if (voice) track(voice);
        nextBreath = t + (inhale ? .4 : .6) / (.28 + .42 * effort);
        inhale = !inhale;
      }
      if (t < nextStep) return;
      nextStep = t + Math.max(.26, .55 - speed * .022);
      const steps = level("steps");
      if (!steps) return;
      const sample = playFoley(context, output, footing, steps * .115, t, .93 + .14 * Math.random());
      if (sample) return track(sample);
      // Keep the original gravel impact available while the atlas loads.
      const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * .095), context.sampleRate);
      const wave = buffer.getChannelData(0);
      for (let i = 0; i < wave.length; i++)
        wave[i] = (Math.random() * 2 - 1) * steps * .18 * Math.exp(-i / (context.sampleRate * .022));
      const source = context.createBufferSource(), filter = context.createBiquadFilter();
      source.buffer = buffer;
      filter.frequency.value = 1050;
      source.connect(filter).connect(output);
      track(source);
      source.start();
    },
    destroy() {
      document.removeEventListener?.("visibilitychange", visibility);
      stop();
      context?.close();
    },
  };
}

export function broadcast({ root, route, d, board, mobile, loadViewer, notify, clock, initialCamera, shot }) {
  const course = route;
  const stations = stationTraces(course, d);
  // Paired bibs intentionally run without the world loader.
  const mobile3d = mobile && !!loadViewer;
  const canvas = document.getElementById("viewport"),
    q = (s) => root.querySelector(s);
  const small = matchMedia("(max-width:970px)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const audio = footsteps();
  let race,
    arrivedAt = 0,
    follow,
    camera = mobile3d ? "overview" :
      mobile || small.matches || reduced.matches ? "map" : initialCamera ?? "auto";
  let raf,
    loading = false,
    failed = false,
    mapOnly = false,
    stopped = false,
    lastBoard = -Infinity,
    lastSnapshot = 0,
    last = 0;
  let replay = null,
    playing = false,
    duration = 0,
    shotSeconds = 0,
    autoUntil = 0,
    priorRank,
    cameraHeading;
  const positions = new Map();
  const lanes = new Map();
  let cues = [], nextCue = 0, gesture, flasks = 0;
  const pending = [];
  // Only the owner's journal can rebuild these two pieces of race kit.
  // Infer the starting state from the first recorded change, then apply
  // changes up to the replay cursor, including while seeking backwards.
  const replayKit = {};
  function applyGear(kind, initial = false) {
    const on = !kind.startsWith("stow-");
    const part = on ? kind : kind.slice(5);
    if (part !== "jacket" && part !== "poles") return;
    if (initial) replayKit[part] ??= !on;
    else replayKit[part] = on;
  }
  function resetGestures(at) {
    pending.length = 0;
    gesture = undefined;
    nextCue = 0;
    replayKit.jacket = replayKit.poles = undefined;
    for (const cue of cues) applyGear(cue.kind, true);
    if (at != null) while (cues[nextCue]?.at <= at) applyGear(cues[nextCue++].kind);
  }
  function enqueue(kind) {
    // Keep a short burst (e.g. refill, cup and banana), never a backlog at ×180.
    if (pending.length === 4) pending.shift();
    pending.push(kind);
  }
  function refreshGestures(row, previous) {
    flasks = raceFlasks(race.me?.plan);
    const prior = previous?.rows.find(p => p.bib === row.bib);
    const same = prior && previous.id === race.id && prior.me === row.me;
    if (same && replay !== null && previous.phase === "finished") return;
    const known = new Set(cues.map(e => e.id));
    cues = gesturesFor(race, row);
    if (same && previous.phase === "live" && race.phase === "live" &&
        race.now >= previous.now && race.now - previous.now <= 20000) {
      for (const e of cues) {
        if (e.at >= prior.time && e.id != null && !known.has(e.id)) enqueue(e.kind);
      }
    } else {
      resetGestures(replay);
    }
  }
  function sampleGesture(dt, visible) {
    if (replay !== null) {
      while (cues[nextCue]?.at <= replay) {
        const { kind } = cues[nextCue++];
        applyGear(kind);
        enqueue(kind);
      }
    }
    if (!visible || document.hidden || reduced.matches || camera === "eyes") {
      pending.length = 0;
      gesture = undefined;
      return;
    }
    // Race time selects the event. The hands move in viewing seconds,
    // including at high multipliers, and freeze with a paused replay.
    if (replay !== null && !playing) return gesture;
    if (gesture) {
      const { kind } = gesture;
      const seconds = kind === "drink" || kind === "cup" ? 1.85 :
        ["eat", "bar", "banana", "puree"].includes(kind) ? 1.65 : 2.15;
      gesture.progress += Math.max(0, dt) / seconds;
      if (gesture.progress >= 1) gesture = undefined;
    }
    if (!gesture && pending.length) gesture = { kind: pending.shift(), progress: 0 };
    return gesture;
  }
  let countdown, finishAt, film = false;
  const in3d = () => (mobile3d || (!mobile && !small.matches)) && camera !== "map" && !failed && !mapOnly;

  function clearShot() {
    if (countdown == null && finishAt == null) return;
    countdown = finishAt = undefined;
    shot.clear();
  }
  function skipFinish() {
    clearShot();
    showCamera();
  }
  function highlight(ms) {
    // Restart the cycle so a scheduled shot cannot immediately follow
    // a short cut back from an event.
    shotSeconds = 0;
    autoUntil = performance.now() + ms;
  }
  function resetView() {
    cameraHeading = undefined;
    lanes.clear();
  }
  function stop3d() {
    film = false;
    clearShot();
    resetView();
    canvas.removeAttribute("data-aneto");
    canvas.removeAttribute("data-route");
    canvas.removeAttribute("data-filming");
    document.body.classList.remove("race-tv");
  }
  function syncSound() {
    const button = q("[data-sound]");
    if (button) button.setAttribute("aria-checked", String(audio.enabled));
  }
  function showCamera() {
    const view = q("[data-camera]");
    if (view) {
      const selected = mapOnly ? "map" : camera;
      if (view.value !== selected) view.value = selected;
      view.disabled = failed || mapOnly;
    }
    // Warm up the terrain behind the lobby or tactical map. An accelerated
    // runner can cover well over 100 m between two snapshots.
    const row = race?.rows.find((p) => p.bib === follow);
    const nearFinish = row?.status === "running" && !reduced.matches &&
      course.m - row.m <= Math.max(100, 15 * (race.timeScale ?? 1) * (row.speed || 7.2) / 3.6);
    const warm = shot && loadViewer && !failed && !mapOnly && (race?.phase === "waiting" || nearFinish || finishAt != null);
    if (!in3d() && !warm) {
      if (film) stop3d();
      return;
    }
    film = true;
    if (!canvas.hasAttribute("data-route"))
      canvas.dataset.route = JSON.stringify(route.points.map(([x, z]) => [x, z]));
    if (!loading) {
      loading = true;
      loadViewer().catch(() => {
        if (!stopped && !mapOnly) {
          failed = true;
          camera = "map";
          showCamera();
          notify("3D indisponible. La carte reste active.");
        }
      });
    }
  }
  function update(r, syncedAt) {
    if (r === race) return;
    const now = performance.now();
    const previous = race;
    race = r;
    arrivedAt = syncedAt ?? now - Math.max(0, (r.serverNow ?? r.now) - r.now);
    const mine = r.rows.find((x) => x.me);
    follow ??= mine?.bib ?? r.rows[0].bib;
    const row = r.rows.find((p) => p.bib === follow);
    refreshGestures(row, previous);
    if (previous?.phase !== r.phase) {
      lastBoard = -Infinity;
      if (previous?.phase === "waiting") positions.clear();
      if (countdown != null) clearShot();
    }
    // The live stage is rebuilt when the phase or the viewer's bib changes.
    if (previous?.phase !== r.phase || !!previous?.me !== !!r.me) {
      const view = q("[data-camera]");
      if (view) view.onchange = () => action(view);
      const touch = q(".mobile-view");
      if (touch) touch.value = camera === "overview" ? "map" : camera;
      if (previous) syncSound();
    }
    // Only the followed bib crossing on the server triggers an arrival.
    // A results screen opened directly, an abandonment and a replay do not.
    if (shot && film && previous?.phase === "live" && row.status === "finished" &&
        previous.rows.find((p) => p.bib === follow)?.status === "running" &&
        replay === null && !r.solo && !reduced.matches && !document.hidden && canvas.hasAttribute("data-filming")) {
      finishAt = now;
      shot.finish({ time: row.time, meters: course.m, ascent: course.up }, skipFinish);
    }
    if (replay === null &&
        (priorRank !== row.rank || Math.abs(row.m - course.aid) < 12 || Math.abs(row.m - course.summit) < 12))
      highlight(6500);
    priorRank = row.rank;
    duration = Math.max(...r.rows.map((p) => p.time));
    showCamera();
    if (!raf) {
      last = now;
      raf = requestAnimationFrame(frame);
    }
  }
  function frame(now) {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    if (mobile3d && !mapOnly && !mobileFrameDue(now)) return;
    const waiting = race.phase === "waiting";
    if (waiting) {
      // Wall time, never accelerated. Hold "Partez !" briefly while the
      // first live snapshot arrives, without inventing any runner motion.
      const left = race.start - race.now - (now - arrivedAt);
      if (left <= -1000) {
        if (film) stop3d();
        return;
      }
      const seconds = Math.max(0, Math.ceil(left / 1000));
      if (shot && film && race.rows.length >= 2 && seconds <= 5 && seconds !== countdown && canvas.hasAttribute("data-filming")) {
        countdown = seconds;
        shot.start(seconds);
      }
    }
    if (finishAt != null && (reduced.matches || now - finishAt >= 4000)) skipFinish();
    const finishShot = finishAt == null ? undefined : Math.max(0, now - finishAt) / 4000;
    const special = countdown != null || finishShot != null;
    if (!film && !playing && !audio.enabled && now - lastBoard < 360) return;
    const rejoining = now - last > 10000 || race.now - lastSnapshot > 20000;
    lastSnapshot = race.now;
    const dt = Math.min(playing ? 0.25 : 0.5, (now - last) / 1000);
    last = now;
    if (playing || (replay === null && race.phase === "live")) shotSeconds += dt;
    if (playing) {
      replay = Math.min(duration, replay + dt * Number(q("[data-multiplier]").value));
      if (replay >= duration) {
        playing = false;
        q("[data-replay]").textContent = "Revoir";
      }
    }
    const t =
      replay ??
      (race.phase === "live"
        ? Math.max(0, (race.now - race.start + Math.min(10000, now - arrivedAt)) * (race.timeScale ?? 1) / 1000)
        : duration);
    const rows = race.rows.map((p) => {
      if (replay != null) return { ...p, ...replayAt(p, t) };
      const motion = liveMotion(positions.get(p.bib), p, now - arrivedAt, dt, course.m, rejoining, race.timeScale);
      positions.set(p.bib, motion.m);
      return { ...p, ...motion };
    });
    const focus = rows.find((p) => p.bib === follow);
    const ceremony =
      film &&
      !special &&
      !race.solo &&
      race.phase === "finished" &&
      replay === null &&
      camera === "auto" &&
      rows[0].status === "finished";
    if (audio.enabled) {
      if (replay === null ? race.phase === "live" : playing)
        audio.play(focus.speed, raceSound(focus, race, replay, course, d));
      else audio.stop();
    }
    if (!waiting && now - lastBoard > (playing ? 65 : 360)) {
      lastBoard = now;
      const pins = rows.map((p) => ({
        ...p,
        m: (p.m / course.m) * d.at(-1),
        color: p.me ? "#e94e13" : p.bib === follow ? "#197c76" : "#172a43",
      }));
      board.events(
        pins.sort((a, b) => Number(a.me) - Number(b.me)),
        -1,
      );
      if (replay != null) {
        q("[data-weather]").hidden = true;
        q("[data-scrub]").value = t;
        q("[data-replay-time]").textContent = clock(Math.floor(t));
      }
      q("[data-following]").textContent = ceremony
        ? "Podium · La Renclusa"
        : focus.name + " · " + (focus.m / 1000).toFixed(2).replace(".", ",") + " km";
    }
    const active = replay === null ? race.phase === "live" && focus.status === "running" &&
      !rejoining && now - arrivedAt <= 10000 : t < focus.time;
    const handling = sampleGesture(dt, active && film && in3d() && !special && !ceremony);
    if (!film) return;
    let gate;
    if (!race.solo && !ceremony && Math.min(focus.m, course.m - focus.m) <= 100) {
      const finish = focus.m > course.m / 2;
      const { x, z, heading } = locate(route.points, d, finish ? course.m : 0, course.m);
      gate = { x, z, heading, finish };
    }
    const eventShot = replay === null && now < autoUntil;
    const drone =
      !special && !ceremony && (camera === "drone" || (camera === "auto" && (eventShot || autoDrone(shotSeconds))));
    const group = ceremony
      ? rows.filter((p) => p.rank && p.rank <= 3)
      : [focus, ...rows.filter((p) => p !== focus && (mobile3d || Math.abs(p.m - focus.m) < 500))];
    // A final circuit restock can be just one metre before the finish.
    // Keep the gate crowd and the parked runners clear for the entire approach.
    const stop = ceremony ? undefined : stationAt(stations, focus.m);
    const station = stop && !race.solo && course.m - stop.m < stationApproach ? undefined : stop;
    const riders = group.map((p, i) => {
      const pos = locate(route.points, d, p.m, course.m);
      // Reserve the centre of the gate for the followed runner, even
      // when they have the highest bib number in a ten-person pack.
      const offset = gate && p === focus ? 0 :
        rows.filter((o) => (o.bib < p.bib || (gate && o === focus)) && Math.abs(o.m - p.m) < 2).length;
      const lane = ceremony
        ? Math.ceil(i / 2) * (i % 2 ? 1 : -1) * 1.25
        : Math.ceil(offset / 2) * (offset % 2 ? 1 : -1) * (gate ? 0.6 : 0.7);
      // Finished bibs are ordered first behind the focus. Let them stand
      // beyond the arch on the right, clear of the orbit on the left.
      // Keep those places when the shot ends. The map uses official metres.
      const parked = gate?.finish && i > 0 && p.status === "finished" && replay === null;
      const ahead = parked ? 1.5 + Math.floor((i - 1) / 3) : 0;
      const previous = lanes.get(p.bib) ?? lane;
      const side = parked ? 1.2 + ((i - 1) % 3) * 0.8
        : ceremony ? lane : previous + (lane - previous) * (1 - Math.exp(-dt * 3));
      lanes.set(p.bib, side);
      const gap = station ? Math.hypot(station.trace[2][0] - pos.x, station.trace[2][1] - pos.z) : Infinity;
      const lateral = stationLane(side, gap);
      const heading = (pos.heading * Math.PI) / 180;
      if (!i && !ceremony) {
        cameraHeading ??= pos.cameraHeading;
        const delta = turn(cameraHeading, pos.cameraHeading);
        cameraHeading = (cameraHeading + delta * (1 - Math.exp(-dt * 3)) + 360) % 360;
      }
      const kit = p === focus && p.me && replay !== null ? replayKit : undefined;
      return {
        x: pos.x + lateral * Math.cos(heading) + ahead * Math.sin(heading),
        z: pos.z - lateral * Math.sin(heading) + ahead * Math.cos(heading),
        heading: pos.heading,
        bib: p.bib,
        speed: p.speed / 3.6,
        jacket: kit?.jacket ?? !!p.gear?.jacket,
        poles: kit?.poles ?? !!p.gear?.poles,
        flasks: p.me ? flasks : 2,
        gesture: p === focus ? handling : undefined,
      };
    });
    canvas.dataset.aneto = JSON.stringify({
      riders,
      gate,
      startShot: countdown != null,
      finishShot,
      station: station?.trace,
      fruit: station?.fruit,
      solo: race.solo,
      overview: !special && camera === "overview",
      eyes: !special && camera === "eyes",
      cameraHeading: ceremony ? undefined : cameraHeading,
      ceremony,
      drone,
      at: race.start + t * 1000,
      elapsed: t,
      evolving: race.evolving ?? false,
      weather: race.weather,
    });
    document.body.classList.toggle("race-tv", !waiting && in3d() && canvas.hasAttribute("data-filming"));
  }
  function action(b) {
    if (b.dataset.mapControl) return board.control(b.dataset.mapControl);
    if (finishAt != null) skipFinish();
    if (b.hasAttribute("data-camera") && !mapOnly) {
      camera = b.value;
      showCamera();
    }
    if (b.dataset.follow) {
      if (race.phase === "finished" && camera === "auto") camera = "chase";
      audio.stop();
      follow = Number(b.dataset.follow);
      refreshGestures(race.rows.find(p => p.bib === follow));
      resetView();
      showCamera();
      if (replay === null) highlight(3600);
    }
    if (b.hasAttribute("data-sound"))
      return audio.toggle().then(syncSound).catch(() => notify("Son indisponible."));
    if (b.hasAttribute("data-replay")) {
      if (replay === null || replay >= duration) {
        resetView();
        replay = 0;
        resetGestures();
        shotSeconds = 0;
      }
      audio.stop();
      playing = !playing;
      b.textContent = playing ? "Pause" : "Reprendre";
    }
  }
  small.addEventListener("change", showCamera);
  const unwatch = watchRenderMode(active => {
    mapOnly = active;
    if (race) showCamera();
  });
  return {
    update,
    action,
    setMobileCamera(view) {
      // "map" in the broadcast is the lightweight 2D fallback.
      if (mobile3d && !failed && !mapOnly) camera = view === "map" ? "overview" : view;
    },
    seek(n) {
      if (finishAt != null) skipFinish();
      resetView();
      if (replay === null) shotSeconds = 0;
      audio.stop();
      replay = Math.min(n, duration);
      resetGestures(replay);
      playing = false;
      q("[data-replay]").textContent = "Reprendre";
    },
    destroy() {
      stopped = true;
      unwatch();
      small.removeEventListener("change", showCamera);
      cancelAnimationFrame(raf);
      stop3d();
      audio.destroy();
    },
  };
}

import { mountain, drawRock, ground, granite, hold, loadScenery, sceneryVersion } from "./rock.js";
import { climber } from "./climber.js";
import { createMotion } from "./motion.js";
import { daylight, atmosphere } from "./lighting.js";
import { nearHolds, rockDepth, overhang } from "./engine.js";
import { loadOverview } from "./panorama.js";
import { ropeGoals } from "./rope.js";
export { granite, holdGeometry } from "./rock.js";
export { topRopeAnchor } from "./climber.js";

// Local wall coordinates in metres. The observer faces the rock along +Y.
// The backdrop and static geometry are cached separately from the articulated pose.
const point = (x, y, z) => ({ x, y, z });
const add = (a, b) => point(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a, k) => point(a.x * k, a.y * k, a.z * k);
const sub = (a, b) => add(a, scale(b, -1));
const mix = (a, b, t) => add(a, scale(sub(b, a), t));
const length = a => Math.hypot(a.x, a.y, a.z);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const TAU = Math.PI * 2;

function random(seed) {
  return () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
}

function shape(c, points, fill, stroke, width = 1) {
  c.beginPath();
  for (const p of points) c.lineTo(p.x, p.y);
  if (fill) {
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  }
}

function gradient(c, from, to, colors) {
  const g = c.createLinearGradient(from.x, from.y, to.x, to.y);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}

function precipitation(c, w, h, id, time) {
  const snow = id === "snowfall";
  if (!snow && id !== "rain" && id !== "downpour") return;
  const rand = random(892);
  const count = clamp(w * h / 11000, 32, 90) * (id === "downpour" ? 2 : 1);
  // A single path per frame. Seeded offsets keep the trajectories continuous.
  c.beginPath();
  for (let i = 0; i < count; i++) {
    const depth = .5 + rand() * .7;
    const fall = time * depth * (snow ? 65 : 660);
    const x = (rand() * w + fall * .17) % w;
    const y = (rand() * h + fall) % h;
    c.moveTo(x, y);
    if (snow) c.arc(x, y, depth * 2, 0, TAU);
    else c.lineTo(x + depth * 2, y + depth * 12);
  }
  if (snow) {
    c.fillStyle = "#f4fcffb0";
    c.fill();
  } else {
    c.lineWidth = 1.2;
    c.strokeStyle = "#dcf6ff72";
    c.stroke();
  }
}

// Section through the observed route. Maintain the same scale on both
// axes and mark exactly the level at the centre of the main view.
function profile(c, route, z, w, h) {
  const slope = overhang(route, z);
  const label = slope > .085 ? "Dévers" : slope < -.085 ? "Dalle" : "Verticale";
  const radius = route.id === "elcap" ? 6 : 1.5;
  const depth = rockDepth(route, z);
  const trace = [];
  let extent = radius;
  for (let i = -30; i <= 30; i++) {
    const level = z + radius * i / 30;
    if (level < 0 || level > route.top) continue;
    const dx = rockDepth(route, level) - depth;
    extent = Math.max(extent, Math.abs(dx) * 1.65);
    trace.push({ x: dx, y: z - level });
  }
  const scale = 60 / extent;
  c.save();
  c.translate(w - (w < 700 ? 57 : 82), h < 520 ? h / 2 : 169);
  c.beginPath();
  c.roundRect(-47, -83, 94, 166, 14);
  c.fillStyle = "#081b26df";
  c.fill();
  const edge = trace.map(p => ({ x: p.x * scale, y: p.y * scale }));
  shape(c, [...edge, { x: 41, y: edge.at(-1).y }, { x: 41, y: edge[0].y }], "#bcced539");
  shape(c, edge, null, "#e1ecec", 2);
  shape(c, [{ x: -40, y: 0 }, { x: 40, y: 0 }], null, "#ffcb68b0");

  c.textAlign = "center";
  c.fillStyle = "#e6eef1";
  c.font = "600 11px system-ui";
  c.fillText("Profil · " + 2 * radius + " m", 0, -66);
  c.fillStyle = "#ffd181";
  c.font = "bold 12px system-ui";
  c.fillText(label, 0, 74);
  c.restore();
}

export function createScene(canvas, footer, map) {
  // The school, cliff and map already handle pans and pinches through
  // pointer events. A competing native fling can swallow the next tap
  // on a toolbar button in Chromium, even after pointerup.
  for (const surface of map ? [canvas, map] : [canvas]) {
    surface.addEventListener("touchstart", e => e.preventDefault(), { passive: false });
  }
  loadScenery();
  const c = canvas.getContext("2d", { alpha: false });
  const layer = canvas.ownerDocument.createElement("canvas");
  const bg = layer.getContext("2d", { alpha: false });
  const rock = granite();
  const sample = createMotion();
  let pose, activeUntil = 0, lastMoves, cameraSpeed = 0, sideFocus = 0;
  const released = {};
  let falls, slip;
  let w, h, zoom, baseZoom, eye, session, lastTime, pixelRatio, floor, ceiling, surface, scenery;
  const strip = { src: "assets/climbing/elcap-strip.webp" };
  let wallImage, ready, stage, active;

  function project(p) {
    if (active) return stage.project(p);
    const s = session.route.scan ? zoom : zoom * 5 / (5 + p.y);
    return { x: w / 2 + (p.x - sideFocus) * s, y: h / 2 - (p.z - eye) * s };
  }
  function onWall(p) {
    if (active) return stage.orbit.onWall(p);
    const inverse = (session.route.scan ? 1 : .99) / zoom;
    return point((p.x - w / 2) * inverse + sideFocus, -.05, eye - (p.y - h / 2) * inverse);
  }

  function draw(state, input = {}) {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2600000 / (width * height)));
    const render3d = !!stage && state.route.id === "zirben-david" && input.inspect == null && !state.sleeping;
    const resized = width !== w || height !== h || ratio !== pixelRatio || active !== render3d;
    if (resized) {
      w = width;
      h = height;
      pixelRatio = ratio;
      // Space for the highest reachable hand, the low feet and touch controls.
      floor = footer ? Math.min(h, footer.getBoundingClientRect().top - canvas.getBoundingClientRect().top) : h;
      ceiling = w < 760 && h > w ? 125 : state.route.big ? 84 : w < 880 ? 64 : 24;
      zoom = baseZoom = Math.min(w / (render3d ? 1.83 : 2.25), Math.max(100, floor - ceiling) / (render3d ? 2.39 : 2.92));
      canvas.width = layer.width = Math.round(w * ratio);
      canvas.height = layer.height = Math.round(h * ratio);
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      bg.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    const now = performance.now() / 1000;
    const time = input.reducedMotion ? 0 : now;
    const reset = session !== state || resized || active !== render3d;
    active = render3d;
    if (stage) stage.canvas.hidden = !active;
    if (reset || state.rope || input.reducedMotion || input.dragging || input.inspect != null || state.sleeping) {
      slip = null;
    } else if (state.falls > falls) {
      // Only animate local recovery. Long falls reset directly at the
      // checkpoint so the camera never races through multiple pitches.
      const drop = pose.hip.z - state.hip.z;
      slip = drop > 1.4 ? null : { start: now, hip: pose.hip };
    }
    falls = state.falls;
    const dt = reset || input.reducedMotion ? 0 : now - lastTime;
    if (input.dragging || slip || lastMoves !== state.moves || (pose && length(sub(pose.hip, state.hip)) > .002)) {
      activeUntil = now + .45;
    }
    lastMoves = state.moves;
    lastTime = now;
    session = state;
    const rope = input.inspect == null && state.rope;
    if (rope) {
      state = { ...state, hip: rope.hip };
      input = { ...input, rope };
    }
    const previousSide = sideFocus, previousZoom = zoom;
    const room = rope ? Math.min(baseZoom, w / 3.25, (floor-ceiling) / 3.12) : baseZoom;
    zoom += (room - zoom) * (reset || !dt ? 1 : 1 - Math.exp(-8 * dt));
    if (Math.abs(zoom - room) < .02) zoom = room;
    sideFocus = !active && rope ? Math.sign(rope.hip.x) * Math.max(0, Math.abs(rope.hip.x) - .26) : 0;
    const { route } = state;
    const elcap = route.id === "elcap";
    if (reset) wallImage = loadOverview(elcap ? strip : route.scan);

    // Keep feet and upper reach in frame. Freeze the camera during a drag so
    // that the selected target remains under the player's finger.
    const margin = clamp(.14 * zoom, 15, 35) + 6;
    const targets = input.frameHolds ?? input.targets ?? [];
    const frame = rope ? [rope.hip] : [...Object.values(state.contacts), ...targets];
    // Leave room to pull below a low foothold, including on downclimbs.
    const pullSpace = state.route.big ? margin : h < 520 ? 34 : 54;
    const low = Math.min(...frame.map(p => {
      const gap = targets.includes(p) ? pullSpace : margin;
      return p.z + (floor - h / 2 - gap) * (route.scan ? 1 : 1 + p.y / 5) / zoom;
    }));
    // On short screens give the targets priority over the resting hands.
    // The top margin of planted fingers can shrink while reaching down.
    const high = Math.max(...frame.map(p => {
      const gap = targets.includes(p) ? margin : 4;
      return p.z - (h / 2 - ceiling - gap) * (route.scan ? 1 : 1 + p.y / 5) / zoom;
    }));
    const goal = clamp(state.hip.z + (rope ? .15 : .18) + (floor + ceiling - h) / (2 * zoom), high, low);
    let newEye = input.inspect ?? (!reset && input.dragging && !rope ? eye : goal);
    if (input.inspect != null || input.dragging || !dt || dt > .3 || Math.abs(eye - goal) > 3 ||
        (Math.abs(eye - goal) * zoom < .3 && Math.abs(cameraSpeed) < .02)) {
      cameraSpeed = 0;
    } else {
      // Start the camera at rest on release so a high step doesn't jerk
      // the entire cliff down on the very next frame.
      const rate = rope ? 24 : 13, decay = Math.exp(-rate * dt);
      const change = dt * (cameraSpeed + rate * (eye - goal));
      newEye = goal + (eye - goal + change) * decay;
      cameraSpeed = (cameraSpeed - rate * change) * decay;
    }
    if (active) eye = newEye;
    else if (reset || previousZoom !== zoom || previousSide !== sideFocus || eye !== newEye || surface !== state.surface || scenery !== sceneryVersion() || ready !== wallImage?.naturalWidth) {
      ready = wallImage?.naturalWidth;
      scenery = sceneryVersion();
      eye = newEye;
      surface = state.surface;
      mountain(bg, w, h, eye / state.route.top);
      drawRock(bg, project, rock, zoom, eye, h, route, ready && wallImage);
      if (!ready || elcap) ground(bg, project, w, h, zoom);
      const wet = surface?.severity;
      const snow = surface?.id === "snow" || surface?.id === "snowfall";
      if (wet) {
        bg.globalAlpha = .38 + .62 * wet;
        bg.fillStyle = gradient(bg, { x: 0, y: 0 }, { x: w, y: h },
          snow ? ["#e2f5ffbf", "#6b94cc7f", "#14314c99"] : ["#7ab7d980", "#132e55a1", "#061a3099"]);
        bg.fillRect(0, 0, w, h);
        bg.globalAlpha = 1;
      }
      for (const p of nearHolds(state.route, eye, (h / 2 + 60) / zoom)) {
        if (Math.abs(p.z - eye) * zoom >= h / 2 + 60) continue;
        // Surveyed rock already contains the edges. At coarser scale use
        // physical relief in the material, never a target or touch overlay.
        if (!route.scan || elcap) hold(bg, project, p, Number(p.id.slice(1)), zoom, wet, snow, route.big);
      }
    }
    if (!active) {
      c.drawImage(layer, 0, 0, w, h);
      if (!input.reducedMotion) precipitation(c, w, h, surface?.id, time);
    }
    const stance = input.contact?.linked ?? input.contact?.stance ?? state;
    const goals = rope ? ropeGoals(rope) : { ...stance.contacts, hip: stance.hip };
    const { limb, pointer } = input;
    if (pointer && !input.contact && limb !== "hip") {
      const hand = limb[1] === "h", side = limb[0] === "l" ? -1 : 1;
      const root = add(goals.hip, point(side * (hand ? .20 : .12), 0, hand ? .50 : 0));
      const target = active || rope ? onWall(pointer) : { x: (pointer.x - w / 2) / zoom, z: eye - (pointer.y - h / 2) / zoom };
      const to = point(target.x, -.10, target.z);
      goals[limb] = mix(root, to, Math.min(1, (hand ? .8 : .94) / length(sub(to, root))));
    }
    if (input.loose) goals[input.loose] = input.endpoint;
    // A successful rest relieves one forearm. Let the hand drop, shake it
    // out and replace it. A new move immediately takes priority.
    for (const arm of ["lh", "rh"]) {
      if (reset || rope || input.loose || input.reducedMotion || state.status !== "playing" ||
          (limb === arm && input.dragging)) released[arm] = null;
      const rest = released[arm];
      if (!rest || rest.moves !== state.moves) continue;
      const t = (now - rest.now) / .72;
      if (t >= 1) continue;
      const side = arm === "lh" ? -1 : 1;
      const loose = add(state.hip, point(side * .38, -.12, .06 + .085 * Math.sin(t * 25)));
      goals[arm] = mix(state.contacts[arm], loose, Math.min(1, t * 5, (1 - t) * 5));
    }
    if (slip && now - slip.start > .78) slip = null;
    if (state.status === "fell" || slip || (state.hanging && !state.rope && !input.dragging)) {
      const origin = slip?.hip ?? state.hip;
      const dz = Math.max(0, origin.z - Math.max(.72, state.hip.z - .36));
      const t = slip ? now - slip.start : 1;
      const drop = Math.min(dz, 4.905 * t * t);
      const sway = slip ? (state.hip.x - origin.x) * (1 - Math.cos(t * 5.5) * Math.exp(-3.2 * t)) : 0;
      goals.hip = add(origin, point(sway, -.2, -drop));
      for (const [side, s] of [["l", -1], ["r", 1]]) {
        goals[side + "h"] = add(goals.hip, point(s * .32, .13, .18 + .4 * Math.exp(-4 * t)));
        goals[side + "f"] = add(goals.hip, point(s * .21, .29, -.61));
      }
      if (slip && t > .55) {
        const recover = (t - .55) / .23;
        for (const k in goals) goals[k] = mix(goals[k], k === "hip" ? state.hip : state.contacts[k], recover);
      }
    }
    const light = daylight(state);
    const model = { ...state, ...stance };
    if (active) {
      pose = stage.draw({ goals, model, input, dt, time, eye, zoom, width, height, light, reset });
      return;
    }
    const rig = sample(goals, model, input, dt, time);
    pose = rig.pose;
    climber(c, project, rig, zoom, model, time, h, light);
    atmosphere(c, w, h, light, state, rig, project, zoom);
    if (input.inspect != null && route.scan) profile(c, route, input.inspect, w, h);
  }

  function shakeOut(arm, moves) {
    released[arm] = { now: performance.now() / 1000, moves };
    activeUntil = released[arm].now + .94;
  }

  function destroy() {
    layer.width = layer.height = 0;
    session = null;
    stage?.destroy();
  }

  return { draw, project, onWall, shakeOut, destroy,
    member: key => pose?.[key],
    moving: now => now < activeUntil * 1000 || (active && stage.orbit.moving()),
    setStage(value) { stage?.destroy(); stage = value; active = false; session = null; },
    get orbit() { return active ? stage.orbit : null; },
  };
}

import { refugeLife, serviceSeconds, passageSeconds } from "./refuge-life.js";
import { floorPlan } from "./refuge-path.js";

// [action, label, sign in Blender XYZ, approach in floor XY]. Keep the same
// circulation space around the tables even in huts with individual chairs.
export const stations = [
  ["advice", "Gardien", [-3.1, 2.85, 1.94], [-3.1, 1.18]],
  ["shop", "Boutique", [-1.46, 2.37, 1.09], [-1.46, 1.18]],
  ["pack", "Équipement", [4.63, 3.32, 1.24], [4.63, 1.83]],
  ["map", "Carte", [2.44, 3.75, 1.18], [2.44, 2.32]],
  ["board", "Expéditions", [.53, 3.75, 2.22], [.53, 2.32]],
  ["kitchen", "Cuisine", [-4.77, 2.37, 1.09], [-4.77, 1.18]],
  ["dorm", "Dormir", [3.03, -2.72, 1.74], [3.03, -2.13]],
  ["bench", "Sieste", [-2.7, -2.94, 1.34], [-2.7, -2.13]],
  ["exit", "Sortir", [0, -3.69, 1.62], [0, -2.61]],
];

export const floor = floorPlan([-5.54, -3.39, 5.54, 3.42], [
  [-6, 1.76, -.37, 4], [3.25, 2.47, 6, 4], // counter, equipment
  [-5.43, -1.86, -2.32, .55], [2.32, -1.86, 5.43, .55], // dining tables
  [-6, -4, -1.35, -2.48], [1.36, -4, 6, -2.39], // stove, bunks
]);

export function viewpoint(position, yaw, pitch, width, height, eyeHeight = 1.58) {
  const x = Math.sin(yaw), y = Math.cos(yaw), s = Math.sin(pitch), c = Math.cos(pitch);
  const camera = [y,-x,0, -x*s,-y*s,c, x*c,y*c,s];
  const eye = [...position, eyeHeight];
  const focal = Math.max(.49*width, Math.min(.60*height, .8*width));
  function project([a,b,z]) {
    const dx = a-eye[0], dy = b-eye[1], dz = z-eye[2];
    const forward = dx*x + dy*y;
    const depth = forward*c + dz*s;
    if (depth < .16) return null;
    return [width/2 + focal*(dx*y-dy*x)/depth, height/2 - focal*(dz*c-forward*s)/depth];
  }
  function ray(u,v) {
    const up = height/2 - v, side = u - width/2;
    const forward = focal*c - up*s;
    return [x*forward+y*side, y*forward-x*side, up*c+focal*s];
  }
  function ground(u,v) {
    const [dx,dy,dz] = ray(u,v);
    if (dz >= 0) return null;
    return [eye[0]-eye[2]*dx/dz, eye[1]-eye[2]*dy/dz];
  }
  return { eye, camera, width, height, focal, project, ground, ray };
}

const distance = ([x,y],[a,b]) => Math.hypot(x-a,y-b);
const clamp = (n,low,high) => Math.max(low,Math.min(n,high));
const directions = ["z","w","s","a","q","d","arrowup","arrowdown","arrowleft","arrowright"];

export function walk(room, { draw, pick, refugeActors, guests, gestures, conditions, dialogue }, signal, readLook) {
  const find = sel => room.querySelector(sel);
  const canvas = find(".hut-stage canvas"), stick = find(".hut-stick");
  const stop = find("[data-stop]"), turn = find("[data-turn]"), controls = find(".hut-controls");
  const markers = stations.map(([key,label,anchor,point]) =>
    ({ key, label, anchor, point, button: find('nav [data-av="'+key+'"]') }));
  const dot = find(".hut-point"), seat = find("[data-seat]");
  const nav = find("nav"), help = find("#hut-help");
  const table = { button:seat, label:"À table", anchor:[3.108,-1.355,1.22], point:[2.02,-.61] };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const keys = new Set();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal });
  let position = [0,-3.15], yaw = canvas.clientWidth < 570 ? -.33 : 0, pitch = -.105;
  const section = find("[data-turn] span");
  let width, height, view, light, storm, locked, paused, frame, previous, flicker;
  let entered, pausedAt, stride = 0, bob = 0;
  let drag, thumb, strafe = 0, forward = 0, path = [], goal, opening;
  const active = () => !locked && !room.dataset.shot && !room.hasAttribute("data-list") && !document.hidden &&
    room.open && (room.contains(document.activeElement) || document.activeElement === document.body);

  function cancel() {
    const walking = !!path.length;
    path = [];
    goal = null;
    stop.hidden = dot.hidden = true;
    return walking;
  }

  function reset() {
    keys.clear();
    drag = thumb = null;
    strafe = forward = 0;
    stick.firstElementChild.style.transform = "";
    cancel();
  }
  on(window, "blur", reset);
  on(document, "visibilitychange", reset);
  on(room, "focusout", e => { if (!room.contains(e.relatedTarget)) reset(); });
  signal.addEventListener("abort", () => {
    reset();
    delete room.hutListener;
    delete room.hutShotTime;
    cancelAnimationFrame(frame);
    clearInterval(flicker);
    resize.disconnect();
  });

  // Try the projected location first, then stagger neighbours vertically.
  // Never leave an invisible button over the scenery or in the tab order.
  function place() {
    const stickEdge = stick.offsetLeft + stick.offsetWidth, stickTop = stick.offsetTop;
    const sectionLabel = Math.cos(yaw) > 0 ? "Coin nuit" : "Accueil";
    if (section.textContent !== sectionLabel) section.textContent = sectionLabel;
    const occupied = [];
    const bottom = controls.offsetTop - 34;
    const priority = m => m === goal || m.button.hasAttribute("data-lesson-target") ? 0
      : distance(position,m.point) < .96 ? 1 : m.key === "advice" || m.key === "exit" ? 2 : 3;
    const visible = markers.map(marker => ({ marker, xy: view.project(marker.anchor) }))
      .filter(({xy}) => xy && xy[0] > 0 && xy[0] < width && xy[1] > 0 && xy[1] < height)
      .sort((a,b) => priority(a.marker)-priority(b.marker) || Math.abs(a.xy[0]-width/2)-Math.abs(b.xy[0]-width/2));
    for (const {marker, xy:[u,v]} of visible) {
      if (width < 490 && occupied.length === 3) break;
      const w = marker.width/2;
      const base = clamp(u, w+6, width-w-6);
      const top = clamp(v-(marker.key === "advice" && width < 490 ? 72 : 29),30,bottom);
      // Try both sides of each neighbour. Keep a sign close to its object,
      // especially when the tutorial leaves very little vertical space.
      const xs = [base, ...occupied.flatMap(p => [p.x-p.w-w-7,p.x+p.w+w+7])];
      let best, cost = Infinity;
      for (const x of xs) {
        if (x < w+6 || x > width-w-6 || Math.abs(base-x)>30) continue;
        const limit = stickEdge && x-w < stickEdge ? Math.min(bottom,stickTop-36) : bottom;
        if (limit < 30) continue;
        const gaps = occupied.filter(p => Math.abs(p.x-x)<p.w+w+6)
          .map(p => [p.y, Math.abs(p.x-x)<Math.max(w,p.w)+7 ? 65 : 48]);
        for (const y of [Math.min(top,limit), ...gaps.flatMap(([cy,gap]) => [cy-gap,cy+gap])]) {
          if (y < 30 || y > limit || Math.abs(top-y)>80) continue;
          if (!seat.hidden && x+w > width-seat.offsetWidth-15 && y < 82) continue;
          if (gaps.some(([cy,gap]) => Math.abs(cy-y)<gap-.01)) continue;
          const d = Math.hypot((base-x)*1.5,top-y);
          if (d < cost) { best = { x,y,w,marker }; cost = d; }
        }
      }
      if (!best) continue;
      occupied.push(best);
      marker.button.style.setProperty("--x", best.x+"px");
      marker.button.style.setProperty("--y", best.y+"px");
    }
    // Reserve room for hover and keyboard focus so labels never jostle
    // their neighbours. A single name is visible at rest.
    for (const m of markers) {
      m.button.toggleAttribute("data-feature", m === occupied[0]?.marker);
      m.button.toggleAttribute("data-away", !occupied.some(p => p.marker === m));
      m.button.toggleAttribute("data-near", distance(position,m.point) < .96);
    }
    const target = path.length && !goal && view.project([...path.at(-1), .02]);
    dot.hidden = !target;
    if (target) {
      dot.style.left = target[0]+"px";
      dot.style.top = target[1]+"px";
    }
  }

  function elapsed(time) {
    if (reduced.matches) return 0;
    const now = pausedAt ?? time;
    entered ??= now;
    return (now-entered)*.001;
  }

  function render(time) {
    if (!width || !height || room.dataset.shot || room.hasAttribute("data-list")) return;
    view = viewpoint(position,yaw,pitch,width,height,1.58+bob);
    room.hutListener = {position,yaw};
    view.faces = life.equipment;
    draw(view,light,storm,elapsed(time), path.length || thumb || keys.size || drag);
    conversation();
    place();
  }

  // Ease between the bench and the actual walking camera. Interpolating
  // yaw on the short arc avoids the long spin when looking past south.
  function joinWalk(shot,seconds) {
    if (seconds >= .88) return;
    const u = clamp(1-seconds/.88,0,1), blend = u*u*(3-2*u);
    const start = Math.atan2(shot.camera[6],shot.camera[7]);
    const arc = Math.atan2(Math.sin(yaw-start),Math.cos(yaw-start));
    const tilt = Math.asin(shot.camera[8]);
    const eye = shot.eye.map((v,i) => v+((position[i] ?? 1.58)-v)*blend);
    const next = viewpoint(eye.slice(0,2),start+arc*blend,tilt+(pitch-tilt)*blend,width,height,eye[2]);
    shot.eye = next.eye;
    shot.camera = next.camera;
    shot.focal += (next.focal-shot.focal)*blend;
  }

  const life = refugeLife(room,signal,reduced,readLook,refugeActors,(actors,kind,time) => {
    room.hutShotTime = time;
    if (kind === "arrival") entered = null;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (width && height) {
      if (kind === "arrival" || kind === "departure") {
        const fade = kind === "arrival" ? time : passageSeconds-time;
        room.style.setProperty("--threshold",clamp(fade/.58,0,1));
      }
      const serving = kind === "meal" && time < serviceSeconds;
      const shot = actors.shot(serving ? "service" : kind,
        kind === "meal" && !serving ? time-serviceSeconds : time,width,height);
      if (kind === "arrival") joinWalk(shot,passageSeconds-time);
      if (kind === "departure") joinWalk(shot,time);
      shot.cinematic = kind;
      draw(shot,light,storm,time,!reduced.matches);
    }
  },() => render(performance.now()));
  const resize = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    // data-away uses visibility so even off-camera labels can be measured.
    nav.setAttribute("data-measure","");
    for (const m of markers) if (m.button.offsetWidth) m.width = m.button.offsetWidth;
    nav.removeAttribute("data-measure");
    life.resize();
    render(performance.now());
  });
  resize.observe(canvas);

  function aim(marker, factor) {
    const angle = Math.atan2(marker.anchor[0]-position[0], marker.anchor[1]-position[1]);
    yaw += Math.atan2(Math.sin(angle-yaw),Math.cos(angle-yaw))*factor;
    const elevation = Math.atan2(marker.anchor[2]-1.58, distance(position,marker.anchor));
    pitch += (elevation*.65 - .06 - pitch)*factor;
  }

  function arrive(marker) {
    cancel();
    bob = 0;
    if (!active()) return;
    if (!marker?.button) {
      if (marker) {
        yaw = marker.yaw;
        pitch = -.105;
      }
      render(performance.now());
      return;
    }
    if (marker.button.disabled) return;
    aim(marker, 1);
    render(performance.now());
    opening = true;
    marker.button.click();
    opening = false;
  }

  function tick(now) {
    frame = null;
    if (!active()) return reset();
    const dt = clamp((now-previous)/1000, 0, path.length ? .3 : .06);
    previous = now;
    const from = position;
    if (path.length) {
      let remaining = dt*3.65;
      while (path.length) {
        const next = path[0], d = distance(position,next);
        if (d > remaining) {
          position = position.map((n,i) => n + (next[i]-n)*remaining/d);
          break;
        }
        remaining -= d;
        position = path.shift();
      }
      if (!path.length) {
        arrive(goal);
        return;
      }
      if (goal?.button) aim(goal,Math.min(1,dt*7));
      else if (goal) {
        // Ease the half-turn through the open aisle instead of cutting
        // between two opposing viewpoints at the end of the walk.
        const progress = clamp(1-distance(position,path.at(-1))/goal.length,0,1);
        const t = progress*progress*(3-2*progress);
        yaw = goal.start + t*goal.angle;
        pitch = goal.pitch + t*(-.105-goal.pitch);
      }
    } else {
      const held = (...codes) => Number(codes.some(code => keys.has(code)));
      yaw += (held("arrowright")-held("arrowleft"))*dt*2;
      const dx = held("d")-held("a","q")+strafe;
      const dy = held("arrowup","z","w")-held("arrowdown","s")+forward;
      const scale = 2.75*dt/Math.max(1,Math.hypot(dx,dy));
      const x = Math.sin(yaw), y = Math.cos(yaw);
      position = floor.move(position, [scale*(dx*y+dy*x), scale*(dy*y-dx*x)]);
    }
    const step = distance(from,position);
    stride += step;
    bob = step && !reduced.matches ? .016*Math.sin(stride*2*Math.PI/.84) : 0;
    render(now);
    if (path.length || keys.size || thumb) frame = requestAnimationFrame(tick);
  }

  function start() {
    if (!frame) {
      previous = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  function go(point, marker) {
    reset();
    canvas.focus({preventScroll:true});
    path = floor.route(position,point);
    if (!path.length) return;
    goal = marker;
    if (reduced.matches || distance(position,point) < .2) {
      position = point;
      arrive(marker);
    } else {
      if (marker && !marker.button) {
        marker.length = distance(position,point);
        marker.start = yaw;
        marker.angle = Math.atan2(Math.sin(marker.yaw-yaw),Math.cos(marker.yaw-yaw));
        marker.pitch = pitch;
      }
      stop.hidden = false;
      stop.textContent = (marker?.label || "Marche") + " · Arrêter";
      start();
    }
  }

  function approach(marker) {
    if (!marker || marker.button.disabled || !active() || distance(position,marker.point)<.96) return false;
    go(marker.point,marker);
    return true;
  }

  on(stop, "click", () => { cancel(); canvas.focus(); });
  on(turn,"click", () => {
    if (!active()) return;
    // Back away from the destination wall before turning. At the threshold
    // a rotation alone would show only the glass of the door.
    if (Math.cos(yaw)>0) go([0,2.95], { yaw:Math.PI, label:"Coin nuit" });
    else go([0,-3.15], { yaw:width < 570 ? -.33 : 0, label:"Accueil" });
  });
  on(room,"keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey || !active() || e.target.closest("input,textarea,select,[contenteditable]")) return;
    const key = e.key.toLowerCase();
    if (directions.includes(key)) {
      e.preventDefault();
      canvas.focus({preventScroll:true});
      cancel();
      keys.add(key);
      start();
    }
    if (key === "e" && !e.repeat) {
      const near = markers.filter(m => !m.button.hasAttribute("data-away") && distance(position,m.point)<.96);
      near.sort((a,b) => distance(position,a.point)-distance(position,b.point))[0]?.button.click();
    }
  });
  on(room,"keyup", e => keys.delete(e.key.toLowerCase()));
  on(canvas,"pointerdown", e => {
    if (e.button || !active()) return;
    if (drag) { drag.multi = true; return; }
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    cancel();
    drag = { id:e.pointerId, x:e.clientX, y:e.clientY, yaw, pitch, moved:false, multi:thumb != null || !e.isPrimary };
  });
  on(canvas,"pointermove", e => {
    if (e.pointerId !== drag?.id) return;
    const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
    if (Math.hypot(dx,dy)<5 && !drag.moved) return;
    drag.moved = true;
    yaw = drag.yaw - dx*3.1/Math.min(800,width);
    pitch = clamp(drag.pitch + dy*1.7/height,-1.03,.62);
    start();
  });
  on(canvas,"pointerup", e => {
    if (e.pointerId !== drag?.id || drag.moved || drag.multi || !view || !active()) return;
    const r = canvas.getBoundingClientRect();
    const u = e.clientX-r.left, v = e.clientY-r.top;
    const hit = pick(view.eye,view.ray(u,v));
    if (hit === "floor") {
      const point = view.ground(u,v);
      if (point && floor.free(point)) go(point);
    } else if (hit === "seat" && !seat.hidden) {
      if (!approach(table)) seat.click();
    } else if (hit === "people") {
      find('[data-av="people"]').click();
    } else if (hit) {
      // Only click on arrival. A nested click on the same button is ignored
      // by the browser if reduced motion makes arrival synchronous.
      const marker = markers.find(m => m.key === hit);
      if (!approach(marker)) marker?.button.click();
    }
  });
  function endDrag(e) {
    if (e.pointerId !== drag?.id) return;
    drag = null;
    start();
  }
  on(canvas,"lostpointercapture",endDrag);
  on(canvas,"pointercancel",endDrag);
  function joystick(e) {
    if (e.pointerId !== thumb) return;
    const box = stick.getBoundingClientRect();
    const dx = (e.clientX-box.left)/box.width-.5, dy = (e.clientY-box.top)/box.height-.5;
    const limit = Math.max(.33,Math.hypot(dx,dy));
    strafe = dx/limit;
    forward = -dy/limit;
    stick.firstElementChild.style.transform = "translate("+strafe*27+"px,"+-forward*27+"px)";
    start();
  }
  on(stick,"pointerdown", e => {
    if (e.button || !active() || thumb != null) return;
    cancel();
    e.preventDefault();
    canvas.focus({preventScroll:true});
    if (drag) drag.multi = true;
    thumb = e.pointerId;
    stick.setPointerCapture(thumb);
    joystick(e);
  });
  on(stick,"pointermove",joystick);
  function endStick(e) {
    if (e.pointerId !== thumb) return;
    thumb = null;
    strafe = forward = 0;
    stick.firstElementChild.style.transform = "";
  }
  on(stick,"lostpointercapture",endStick);
  on(stick,"pointercancel",endStick);

  function inView(anchor) {
    const p = view.project(anchor);
    return p && p[0] > -60 && p[0] < width+60 && p[1] > -60 && p[1] < height+60;
  }
  function conversation() {
    const line = !reduced.matches && inView([3.41,-.66,1.22]) && dialogue();
    if (line && help.dataset.dialogue !== line) help.dataset.dialogue = line;
    else if (!line && help.dataset.dialogue) delete help.dataset.dialogue;
  }
  on(reduced,"change",() => render(performance.now()));
  flicker = setInterval(() => {
    if (!active() || paused || frame || drag || reduced.matches || !view) return;
    const t = elapsed(performance.now());
    if (storm || inView([-3.95,-2.87,.6]) || gestures(t,inView)) {
      draw(view,light,storm,t);
      conversation();
    }
  },150);
  return {
    cancel: () => life.stop(true) || cancel(), reset, life,
    guests(list) {
      guests(list);
      render(performance.now());
    },
    approach(button) {
      return !opening && approach(markers.find(m => m.button === button));
    },
    update(s,hour) {
      const j = s.journal;
      if (s.paused && !paused) pausedAt = performance.now();
      else if (!s.paused && paused) {
        if (entered != null) entered += performance.now()-pausedAt;
        pausedAt = undefined;
      }
      paused = !!s.paused;
      locked = !!j.rest || !!j.incident;
      if ((locked && (path.length || keys.size || drag || thumb)) || goal?.button?.disabled) reset();
      if (turn.disabled !== locked) turn.disabled = locked;
      const next = j.light < .3 ? .03 : j.light < .65 ? .47 : 1;
      const weather = s.weather;
      const wet = weather?.snowing || /neige/i.test(weather?.label) ? -1
        : Number(weather?.precipMmH > 0 || /pluie|averse|orage/i.test(weather?.label));
      if (conditions(s.scene,hour,wet) || next !== light || wet !== storm) {
        light = next;
        storm = wet;
        render(performance.now());
      }
      life.update(s);
    },
  };
}

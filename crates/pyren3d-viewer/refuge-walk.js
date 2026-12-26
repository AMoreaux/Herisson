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

export function viewpoint(position, yaw, pitch, width, height) {
  const x = Math.sin(yaw), y = Math.cos(yaw), s = Math.sin(pitch), c = Math.cos(pitch);
  const camera = [y,-x,0, -x*s,-y*s,c, x*c,y*c,s];
  const eye = [...position, 1.58];
  const focal = Math.max(.49*width, Math.min(.60*height, .8*width));
  function project([a,b,z]) {
    const dx = a-eye[0], dy = b-eye[1], dz = z-eye[2];
    const forward = dx*x + dy*y;
    const depth = forward*c + dz*s;
    if (depth < .16) return null;
    return [width/2 + focal*(dx*y-dy*x)/depth, height/2 - focal*(dz*c-forward*s)/depth];
  }
  function ground(u,v) {
    const up = height/2 - v, side = u - width/2;
    const down = -up*c - focal*s;
    if (down <= 0) return null;
    const d = eye[2]/down, forward = focal*c - up*s;
    return [eye[0]+d*(x*forward+y*side), eye[1]+d*(y*forward-x*side)];
  }
  return { eye, camera, width, height, focal, project, ground };
}

const distance = ([x,y],[a,b]) => Math.hypot(x-a,y-b);
const clamp = (n,low,high) => Math.max(low,Math.min(n,high));
const directions = ["z","w","s","a","q","d","arrowup","arrowdown","arrowleft","arrowright"];

export function walk(room, draw, signal) {
  const find = sel => room.querySelector(sel);
  const canvas = find(".hut-stage canvas"), stick = find(".hut-stick");
  const stop = find("[data-stop]"), turn = find("[data-turn]");
  const markers = stations.map(([key,label,anchor,point]) =>
    ({ key, label, anchor, point, button: find('nav [data-av="'+key+'"]') }));
  const dot = find(".hut-point");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const keys = new Set();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal });
  let position = [0,-3.15], yaw = canvas.clientWidth < 570 ? -.33 : 0, pitch = -.105;
  const section = find("[data-turn] span");
  let width, height, view, light, storm, locked, frame, previous, flicker;
  let drag, thumb, strafe = 0, forward = 0, path = [], goal, opening;
  const active = () => !locked && !room.hasAttribute("data-list") && !document.hidden &&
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
    const visible = markers.map(marker => ({ marker, xy: view.project(marker.anchor) }))
      .filter(({xy}) => xy && xy[0] > 0 && xy[0] < width && xy[1] > 0 && xy[1] < height)
      .sort((a,b) => Math.abs(a.xy[0]-width/2)-Math.abs(b.xy[0]-width/2));
    for (const {marker, xy:[u,v]} of visible) {
      if (width < 490 && occupied.length === 3) break;
      const w = marker.width/2;
      const x = clamp(u, w+6, width-w-6);
      for (const offset of [0,-68,68]) {
        const y = clamp(v-29+offset,30,height-(height < 400 ? 83 : 122));
        if (stickEdge && x-w < stickEdge && y+35 > stickTop) continue;
        if (occupied.some(p => Math.abs(p.x-x)<p.w+w+6 && Math.abs(p.y-y)<(Math.abs(p.x-x)<Math.max(w,p.w)+7 ? 65 : 48))) continue;
        occupied.push({x,y,w,marker});
        marker.button.style.setProperty("--x", x+"px");
        marker.button.style.setProperty("--y", y+"px");
        break;
      }
    }
    for (const m of markers) {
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

  function render(time) {
    if (!width || !height || room.hasAttribute("data-list")) return;
    view = viewpoint(position,yaw,pitch,width,height);
    draw(view,light,storm,reduced.matches ? 0 : time*.001, path.length || thumb || keys.size || drag);
    place();
  }

  const resize = new ResizeObserver(() => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    // data-away uses visibility so even off-camera labels can be measured.
    for (const m of markers) m.width = m.button.offsetWidth;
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
    } else {
      const held = (...codes) => Number(codes.some(code => keys.has(code)));
      yaw += (held("arrowright")-held("arrowleft"))*dt*2;
      const dx = held("d")-held("a","q")+strafe;
      const dy = held("arrowup","z","w")-held("arrowdown","s")+forward;
      const scale = 2.75*dt/Math.max(1,Math.hypot(dx,dy));
      const x = Math.sin(yaw), y = Math.cos(yaw);
      position = floor.move(position, [scale*(dx*y+dy*x), scale*(dy*y-dx*x)]);
    }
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
      stop.hidden = false;
      stop.textContent = (marker?.label || "Marche") + " · Arrêter";
      start();
    }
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
    if (e.button || !active() || drag) return;
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    cancel();
    drag = { id:e.pointerId, x:e.clientX, y:e.clientY, yaw, pitch, moved:false };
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
    if (e.pointerId !== drag?.id || drag.moved || !view) return;
    const r = canvas.getBoundingClientRect();
    const point = view.ground(e.clientX-r.left,e.clientY-r.top);
    if (point && floor.free(point)) go(point);
  });
  on(canvas,"lostpointercapture", () => { drag = null; start(); });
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
    thumb = e.pointerId;
    stick.setPointerCapture(thumb);
    joystick(e);
  });
  on(stick,"pointermove",joystick);
  on(stick,"lostpointercapture", () => {
    thumb = null;
    strafe = forward = 0;
    stick.firstElementChild.style.transform = "";
  });

  flicker = setInterval(() => {
    if (!active() || frame || reduced.matches || !view) return;
    const fire = view.project([-3.95,-2.87,.6]);
    if (fire && fire[0] > -60 && fire[0] < width+60 && fire[1] > -60 && fire[1] < height+60) {
      draw(view,light,storm,performance.now()*.001);
    }
  },180);
  return {
    cancel, reset,
    approach(button) {
      if (opening || !active()) return false;
      const marker = markers.find(m => m.button === button);
      if (!marker) return false;
      if (distance(position,marker.point)<.96) {
        cancel();
        return false;
      }
      go(marker.point,marker);
      return true;
    },
    update(s) {
      const j = s.journal;
      locked = !!j.rest || !!j.incident;
      if ((locked && (path.length || keys.size || drag || thumb)) || goal?.button?.disabled) reset();
      if (turn.disabled !== locked) turn.disabled = locked;
      const next = j.light < .3 ? .03 : j.light < .65 ? .47 : 1;
      const wet = Number(/pluie|averse|orage|neige/i.test(s.weather?.label));
      if (next !== light || wet !== storm) {
        light = next;
        storm = wet;
        render(performance.now());
      }
    },
  };
}

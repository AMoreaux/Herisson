import { refugeLife, serviceSeconds, passageSeconds } from "./refuge-life.js";
import { layoutFor } from "./refuge-layout.js";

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

export function walk(room, { draw, pick, refugeActors, guests, gestures, house, seat: chair, conditions, dialogue }, signal, readLook) {
  const find = sel => room.querySelector(sel);
  const canvas = find(".hut-stage canvas"), stick = find(".hut-stick");
  const stop = find("[data-stop]"), turn = find("[data-turn]"), controls = find(".hut-controls");
  const layout = layoutFor(house);
  const { floor, height: level, stations, bedroom, restaurant } = layout;
  const dining = find("[data-dining]");
  const diningLabel = dining.querySelector("span");
  dining.hidden = !restaurant;
  const markers = stations.map(([key,label,anchor,point]) =>
    ({ key, label, anchor, point, button: find('nav [data-av="'+key+'"]') }));
  const dot = find(".hut-point"), seat = find("[data-seat]");
  const nav = find("nav"), help = find("#hut-help");
  const table = { button:seat, label:"À table", anchor:chair, point:layout.seat ?? [2.02,-.61] };
  const kitchen = markers.find(m => m.key === "kitchen");
  const pack = markers.find(m => m.key === "pack");
  const map = markers.find(m => m.key === "map");
  const wallMap = { anchor:map.anchor, point:map.point };
  const guide = { ...map,...layout.guide };
  const counter = { anchor:kitchen.anchor, point:kitchen.point };
  const rack = { anchor:pack.anchor, point:pack.point };
  const buffet = { ...kitchen, ...layout.meal };
  const locker = { ...pack, ...layout.locker };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const keys = new Set();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal });
  const entryYaw = () => canvas.clientWidth < 570 ? -.33 : restaurant ? -.25 : 0;
  let position = [0,-3.15], yaw = entryYaw(), pitch = -.105;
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
    dining.hidden = true;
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
    const night = layout.night(position);
    const west = restaurant && position[0] < -5.7;
    const sectionLabel = bedroom ? (night ? "Accueil" : bedroom.label)
      : Math.cos(yaw) > 0 ? "Coin nuit" : "Accueil";
    if (restaurant) {
      const label = west ? "Accueil" : restaurant.label;
      if (diningLabel.textContent !== label) diningLabel.textContent = label;
      // Use the nearby object as the destination for each shared service.
      Object.assign(kitchen, west ? layout.meal : counter);
      if (layout.guide) Object.assign(map, west ? layout.guide : wallMap);
      if (layout.locker) {
        const atLockers = position[0]<1.4 && position[1]<.9 && position[0]>-2;
        Object.assign(pack, atLockers ? layout.locker : rack);
      }
    }
    if (section.textContent !== sectionLabel) section.textContent = sectionLabel;
    const occupied = [];
    const bottom = controls.offsetTop - 34;
    const priority = m => m === goal || m.button.hasAttribute("data-lesson-target") ? 0
      : distance(position,m.point) < .96 ? 1 : m.key === "advice" || m.key === "exit" ? 2 : 3;
    const visible = markers.filter(marker => !bedroom ||
      ((marker.key === "dorm") === night && layout.visible(position,marker.anchor)))
      .map(marker => ({ marker, xy: view.project(marker.anchor) }))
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
          if (y < 82 && ((!seat.hidden && x+w > width-seat.offsetWidth-15)
              || (!dining.hidden && x-w < dining.offsetWidth+15))) continue;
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
    const target = path.length && !goal && view.project([...path.at(-1), level(path.at(-1))+.02]);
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
    const z = level(position);
    view = viewpoint(position,yaw,pitch,width,height,z+1.58+bob);
    room.hutListener = {position,yaw,z,house};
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
    // When the tutorial and starter kit share a short phone screen, keep
    // the keeper in reach. The table shortcut still opens the conversation.
    dining.hidden = !restaurant || (height < 270 && width < 415);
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
    const elevation = Math.atan2(marker.anchor[2]-level(position)-1.58, distance(position,marker.anchor));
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

  // Aim along the next stretch of the route, not through the ceiling at
  // a bed. Anticipate the next bend and ease into the final viewpoint.
  function follow(dt) {
    let ahead = position, remaining = 1.65;
    for (const point of path) {
      const d = distance(ahead,point);
      if (d > remaining) {
        ahead = ahead.map((n,i) => n+(point[i]-n)*remaining/d);
        break;
      }
      remaining -= d;
      ahead = point;
    }
    const change = angle => Math.atan2(Math.sin(angle),Math.cos(angle));
    const direction = to => Math.atan2(to[0]-position[0],to[1]-position[1]);
    const heading = direction(ahead);
    const slope = Math.atan2(level(ahead)-level(position),distance(position,ahead));
    const end = goal.button ? direction(goal.anchor) : goal.yaw;
    const ease = remaining / 1.65;
    const factor = Math.min(1,dt*6 + ease*ease);
    yaw += change(heading + change(end-heading)*ease-yaw)*factor;
    pitch += (-.105 + slope*.81*(1-ease)-pitch)*factor;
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
      if (goal && bedroom) follow(dt);
      else if (goal?.button) aim(goal,Math.min(1,dt*7));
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
      if (marker && !marker.button && !bedroom) {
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
  function home() {
    go([0,-3.15], { yaw:entryYaw(), label:"Accueil" });
  }
  on(dining,"click", () => {
    if (!active() || !restaurant) return;
    if (position[0] < -5.7) home();
    else go(restaurant.point,restaurant);
  });
  on(turn,"click", () => {
    if (!active()) return;
    if (bedroom) {
      if (layout.night(position)) home();
      else go(bedroom.point,bedroom);
      return;
    }
    // Back away from the destination wall before turning. At the threshold
    // a rotation alone would show only the glass of the door.
    if (Math.cos(yaw)>0) go([0,2.95], { yaw:Math.PI, label:"Coin nuit" });
    else home();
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
      if (distance(position,table.point)<.96 && !seat.disabled) near.push(table);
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
    const point = [];
    const hit = pick(view.eye,view.ray(u,v),point);
    if (hit === "floor") {
      if (floor.free(point)) go(point);
    } else if (hit === "bedroom" || hit === "restaurant") {
      const area = layout[hit];
      go(area.point,area);
    } else if (hit === "seat" && !seat.hidden) {
      if (!approach(table)) seat.click();
    } else if (hit === "people") {
      find('[data-av="people"]').click();
    } else if (hit) {
      // Only click on arrival. A nested click on the same button is ignored
      // by the browser if reduced motion makes arrival synchronous.
      const marker = hit === "guide" ? guide : hit === "locker" ? locker : hit === "buffet" ? buffet
        : markers.find(m => m.key === hit);
      if (marker && !approach(marker)) {
        opening = true;
        marker.button.click();
        opening = false;
      }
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
    if (bedroom && (layout.night(position) || !layout.visible(position,anchor))) return false;
    const p = view.project(anchor);
    return p && p[0] > -60 && p[0] < width+60 && p[1] > -60 && p[1] < height+60;
  }
  function conversation() {
    const line = !reduced.matches && !level(position) && inView([chair[0]+.302,-.66,1.22]) && dialogue();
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
      if (dining.disabled !== locked) dining.disabled = locked;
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

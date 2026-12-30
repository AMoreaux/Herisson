// The engine still owns movement, discovery and the save. Only project the
// terrain and locations it has disclosed to this character's notebook.
import { drawRoute, drawTerrain, mapScale } from "./adventure-navigation.js";
import { gestures } from "./mobile.js";

export function projection([east, north], [cx, cy], metres) {
  return {
    screen: (x, y) => [cx + (x - east) / metres, cy - (y - north) / metres],
    world: (x, y) => [east + (x - cx) * metres, north - (y - cy) * metres],
  };
}

export function walkBlock(s) {
  const j = s?.journal;
  if (!s?.adventure || !j?.position) return "Attends que la carte soit prête.";
  if (j.distress) return "Ouvre SOS pour choisir comment rentrer.";
  if (j.incident) return "Règle l’imprévu avant de repartir.";
  if (j.room) return "Sors du refuge pour marcher.";
  if (s.idlePaused || s.paused) return "Jeu en pause. Choisis Reprendre pour marcher.";
  if (j.waiting) return "Attends que la cordée soit de nouveau réunie.";
  if (j.sight) return "Range les jumelles pour marcher.";
  if (j.campPreview) return "Ferme l’aperçu du bivouac pour marcher.";
  if (j.rest) return "Attends la fin du repos pour marcher.";
  if (j.busy) return "Attends la fin du geste en cours.";
  if (j.camp) return "Replie ton abri pour repartir.";
  if (s.fall) return "Attends que ton personnage se relève.";
  if (j.sacs?.active || j.rock?.pitch || (j.rock?.section > 0 && j.rock.section < j.rock.total))
    return "Termine le passage technique pour marcher.";
  return "";
}
export const walkAllowed = s => !walkBlock(s);

function drawLayers(ctx, layers, screen) {
  for (const [key, colour] of Object.entries({
    heat: "#ffbc5044", hot: "#ff982f88", fauna: "#73edb444", past: "#f5fafc", live: "#ff934a", daily: "#56e4ff",
  })) {
    if (!layers?.[key]?.length) continue;
    ctx.beginPath();
    for (const line of layers[key])
      line.forEach(([x, y], i) => ctx[i ? "lineTo" : "moveTo"](...screen(x, y)));
    if (["heat", "hot", "fauna"].includes(key)) {
      ctx.fillStyle = colour;
      ctx.fill();
    } else {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
  }
}

function marker(ctx, x, y, colour, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.stroke();
}

export function fallbackMap(command, notify, gesture) {
  let canvas, ctx, live, snapshot, version, layers, pins, overview, frame;
  let centre, metres, origin, mouse, painted, bounds, peers = [];
  const enabled = () => document.documentElement.dataset.renderMode === "2d";
  const project = () => projection(centre || live.journal.position, origin, metres);
  function invalidate() {
    if (live && !frame) frame = requestAnimationFrame(paint);
  }
  function recenter() {
    centre = null;
    invalidate();
  }
  function zoom(factor) {
    metres = Math.min(60, Math.max(0.2, metres / factor));
    gesture();
    invalidate();
  }
  function move({ tap, x, y, dx, dy, scale }) {
    if (!live || !origin) return;
    if (scale) return zoom(scale);
    if (tap) {
      const reason = walkBlock(live);
      if (reason) return notify(reason);
      try {
        command("map-walk", { xy: project().world(x, y) });
        version = null;
      } catch (error) {
        notify(error.message);
      }
      return;
    }
    centre = project().world(origin[0] - dx, origin[1] - dy);
    gesture();
    invalidate();
  }
  function mount() {
    // A canvas with a WebGPU context cannot acquire a 2D context.
    canvas = document.createElement("canvas");
    canvas.id = "av-fallback";
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "Carte de marche. Glisse pour explorer, touche pour marcher. Plus et moins pour zoomer.");
    ctx = canvas.getContext("2d");
    document.body.append(canvas);
    gestures(canvas, move);
    canvas.onpointerdown = e => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      mouse = { x: e.clientX, y: e.clientY, tap: true };
    };
    canvas.onpointermove = e => {
      if (!mouse) return;
      const dx = e.clientX - mouse.x, dy = e.clientY - mouse.y;
      if (mouse.tap && Math.hypot(dx, dy) < 6) return;
      mouse = { x: e.clientX, y: e.clientY, tap: false };
      move({ dx, dy });
    };
    canvas.onpointerup = e => {
      if (mouse?.tap) move({ tap: true, x: e.clientX, y: e.clientY });
      mouse = null;
    };
    canvas.onlostpointercapture = canvas.onpointercancel = () => { mouse = null; };
    canvas.onwheel = e => {
      e.preventDefault();
      zoom(e.deltaY > 0 ? 0.8 : 1.25);
    };
    canvas.onkeydown = e => {
      if (e.key === "Home") recenter();
      else if (["+", "=", "-"].includes(e.key)) zoom(e.key === "-" ? 0.8 : 1.25);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("resize", invalidate);
    document.getElementById("rh-center")?.addEventListener("click", e => {
      if (!live) return;
      e.stopPropagation();
      recenter();
    });
  }

  function paint() {
    frame = null;
    if (!live || !ctx) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * ratio)) canvas.width = Math.round(w * ratio);
    if (canvas.height !== Math.round(h * ratio)) canvas.height = Math.round(h * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const { screen } = project();
    const j = live.journal;
    const [px, py] = screen(...j.position);
    const fade = ctx.createRadialGradient(px, py, 0, px, py, Math.min(800, Math.max(w, h) * 0.6));
    fade.addColorStop(0, "#1c4352");
    fade.addColorStop(1, "#0b1c2b");
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
    const terrain = snapshot?.terrain;
    if (terrain) drawTerrain(ctx, layers && !layers.trails ? { ...terrain, trails: [] } : terrain, screen, terrain.step / metres);
    // A faint metric grid gives a sense of motion even in uncharted sectors.
    const spacing = mapScale(metres).width;
    const [u, v] = screen(0, 0);
    ctx.strokeStyle = "#b0d1db20";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = u % spacing; x < w; x += spacing) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = v % spacing; y < h; y += spacing) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();
    drawLayers(ctx, layers, screen);
    if (snapshot?.approachLine?.length && !snapshot.route?.length) {
      ctx.beginPath();
      for (const point of snapshot.approachLine) ctx.lineTo(...screen(...point));
      ctx.strokeStyle = "#ffca97";
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    drawRoute(ctx, snapshot?.route, j.partners, screen);
    const target = j.objective || j.goal;
    if (target?.xy && !overview) {
      const [x, y] = screen(...target.xy);
      marker(ctx, x, y, "#279dc7", 7);
      ctx.font = "600 14px system-ui";
      ctx.textAlign = "center";
      const title = target.name;
      const half = Math.min(w * 0.42, ctx.measureText(title).width / 2);
      const left = Math.max(half + 12, Math.min(w - half - 12, x));
      const top = y >= py ? y + 20 : y - 46;
      ctx.fillStyle = "#0b1c2bef";
      ctx.beginPath();
      ctx.roundRect(left - half - 8, top, 2 * half + 16, 26, 8);
      ctx.fill();
      ctx.fillStyle = "#ffca97";
      ctx.fillText(title, left, top + 18, 2 * half);
    }
    ctx.fillStyle = "#fca76833";
    ctx.beginPath();
    ctx.arc(px, py, 23, 0, Math.PI * 2);
    ctx.fill();
    marker(ctx, px, py, "#102439", 13);
    ctx.fillStyle = "#ff9957";
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.fill();
    if (!overview) return;
    // Keep the notebook's accessible buttons and their regular place dialogs.
    function pin(button, xy) {
      if (!button) return;
      const [x, y] = xy ? screen(...xy) : [-100, -100];
      const visible = x > 0 && x < w && y > 0 && y < h;
      button.classList.toggle("av-on-map", visible);
      if (visible) {
        button.style.setProperty("--flat-x", x + "px");
        button.style.setProperty("--flat-y", y + "px");
      }
    }
    const places = new Map((snapshot?.places || []).map(p => [p.id, p.xy]));
    for (const place of pins.places) if (place.xy) places.set(place.id, place.xy);
    for (const button of pins.host.children) pin(button, places.get(button.dataset.id));
    for (const peer of peers) if (peer.outdoors) pin(document.getElementById("av-peer-" + peer.id), [peer.x, peer.y]);
  }
  function reset() {
    if (canvas) canvas.hidden = true;
    live = snapshot = version = layers = bounds = centre = overview = mouse = origin = painted = null;
  }
  window.addEventListener("pyren3d-render-mode", reset);
  window.addEventListener("adventure-people", ({ detail }) => {
    peers = detail?.peers || [];
    if (overview) invalidate();
  });
  function update(s, host, places) {
    if (!enabled() || !s?.adventure || !s.journal?.position || s.journal.room) {
      if (live) reset();
      return;
    }
    if (!canvas) mount();
    canvas.hidden = false;
    live = s;
    const newPins = pins?.places !== places;
    pins = { host, places };
    const j = s.journal;
    if (overview !== (s.camera === "map")) {
      overview = s.camera === "map";
      metres = overview ? 1.8 : 0.8;
      if (!overview) layers = bounds = null;
      recenter();
    }
    // The notebook can request a track before the overview becomes visible.
    if (overview && bounds && canvas.clientWidth && canvas.clientHeight) {
      const [l, b, r, t] = bounds;
      centre = [(l + r) / 2, (b + t) / 2];
      metres = Math.max(0.4, 1.3 * (r - l) / canvas.clientWidth, 1.8 * (t - b) / canvas.clientHeight);
      bounds = null;
      invalidate();
    }
    const sheet = document.getElementById("rh-mobile")?.getBoundingClientRect();
    // In landscape the side panel leaves more room beside it than above it.
    const beside = sheet && sheet.right > 0 && sheet.right < canvas.clientWidth * 0.7;
    const x = beside ? (sheet.right + canvas.clientWidth) / 2 : canvas.clientWidth / 2;
    const bottom = (beside ? sheet.bottom : sheet?.top) || canvas.clientHeight;
    const guide = document.getElementById("av-tutorial")?.getBoundingClientRect();
    const direction = document.getElementById("av-direction")?.getBoundingClientRect();
    const top = guide?.right > x ? guide.bottom :
      direction?.right > x ? Math.max(100, direction.bottom) : 100;
    origin = [x, Math.min(canvas.clientHeight * 0.6, (top + bottom) / 2)];
    const key = [j.trip, j.rev, s.walkName, s.walkRemaining != null, j.objective?.id, j.goal?.id].join("/");
    if (version !== key) {
      version = key;
      try {
        snapshot = command("info", { view: "map" });
      } catch (error) {
        snapshot = null;
        notify(error.message);
      }
      invalidate();
    }
    const view = [j.position, j.partners, j.objective?.xy, j.goal?.xy, origin].join("/");
    if (newPins || view !== painted) invalidate();
    painted = view;
    return metres;
  }
  function control(op, data) {
    if (enabled()) {
      if (op === "map-in" || op === "map-out") return zoom(op === "map-in" ? 1.5 : 1 / 1.5);
      if (op === "map-north") return recenter();
      if (op === "map-layers") {
        layers = data?.layers;
        bounds = data?.bounds;
        invalidate();
        return;
      }
    }
    return command(op, data);
  }
  return { update, control, book: () => snapshot };
}

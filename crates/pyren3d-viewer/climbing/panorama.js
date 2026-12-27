import { mountain } from "./rock.js";
import { aerialFrame, drawAerial } from "./aerial.js";

const clamp = x => Math.max(0, Math.min(1, x));
const cache = new WeakMap();

// Keep the current face and the last one visited. Each Zirbenwald route can
// have its own high-resolution crop, so retaining every decode is expensive.
const scans = new Map();
const pending = new WeakMap();

export function loadOverview(scan) {
  if (!scan) return;
  let image = scans.get(scan.src);
  if (!image) {
    image = new Image();
    image.src = scan.src;
  }
  scans.delete(scan.src);
  scans.set(scan.src, image);
  if (scans.size > 2) scans.delete(scans.keys().next().value);
  return image;
}

// The orthographic scan has its own vertical margins. Line samples are
// equally spaced in climbing height, but not necessarily in image pixels.
function scanFrame({ scan, top, id }, w, upper, lower, scale, centre) {
  const { line } = scan;
  const n = line.length - 1;
  const range = top / scale;
  const start = Math.max(0, Math.min(top - range, centre - range / 2));
  function sample(z, field) {
    const index = clamp(z / top) * n, i = Math.min(n - 1, Math.floor(index));
    return line[i][field] + (line[i+1][field] - line[i][field]) * (index - i);
  }
  const bottom = sample(start, 1), summit = sample(start + range, 1);
  const span = bottom - summit;
  const height = (lower - upper) / span;
  const width = height * scan.width / scan.height;
  const y = upper - summit * height;
  // Centre on the route in portrait, keeping the full face when it fits.
  const xs = line.slice(Math.floor(start / top * n), Math.ceil((start + range) / top * n) + 1).map(p => p[0]);
  const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
  const x = id !== "elcap" || w >= width + 128 ? (w - width) / 2
    : Math.max((w - width + 64) / 2, Math.min(78, w / 2 + 16 - middle * width));
  function point(z, object) {
    const axis = sample(z, 0);
    // The short routes use wall-centred metres. El Capitan uses lateral
    // offsets from the local centreline as the camera travels up the wall.
    const u = object ? (id === "elcap" ? axis : .5) + object.x / scan.width : axis;
    return { x: x + u * width, y: y + sample(z, 1) * height };
  }
  function inspect(_, screenY) {
    const v = (screenY - y) / height;
    let lo = 0, hi = n;
    while (hi > lo + 1) {
      const i = (hi + lo) >> 1;
      if (line[i][1] > v) lo = i;
      else hi = i;
    }
    const t = clamp((line[lo][1] - v) / (line[lo][1] - line[hi][1]));
    return top * (lo + t) / n;
  }
  return { x, y, width, height, point, inspect, range, start, scale, centre };
}

function scanBackdrop(c, state, w, h, frame, image) {
  const { canvas } = c;
  const { x, y, width, height } = frame;
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#56849d");
  sky.addColorStop(.58, "#f5d6ac");
  sky.addColorStop(1, "#142632");
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);
  if (state.route.id === "elcap") {
    c.globalAlpha = .38;
    mountain(c, w, h, 0);
    c.globalAlpha = 1;
  }
  if (image.naturalWidth) {
    if (state.route.id !== "elcap" && width < w) {
      // Extend the colour of the narrow scan into the margins. Only the
      // sharp central image carries measurements and route information.
      const tint = canvas.ownerDocument.createElement("canvas");
      tint.width = 12;
      tint.height = 24;
      tint.getContext("2d").drawImage(image, 0, 0, 12, 24);
      c.drawImage(tint, 0, y, w, height);
      c.fillStyle = "#0e202ec7";
      c.fillRect(0, 0, w, h);
    }
    c.drawImage(image, x, y, width, height);
  } else {
    c.fillStyle = "#142936";
    c.fillRect(0, 0, w, h);
  }
  const shade = c.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, "#0b1c2acc");
  shade.addColorStop(.19, "#0b1c2a00");
  shade.addColorStop(.76, "#0b1c2a00");
  shade.addColorStop(1, "#0b1c2aee");
  c.fillStyle = shade;
  c.fillRect(0, 0, w, h);

}

// The overview exaggerates the traverses. Height is shared with the close
// view, so any point on a contour opens the same section of the pitch.
function traverse(t, phase) {
  return Math.sin(t * Math.PI) * (.108 * Math.sin(t * 15 + phase)
    + .048 * Math.sin(t * 33 - phase) + .019 * Math.sin(t * 81));
}

function random(seed) {
  return () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
}

// Value noise at successively smaller scales splits the main buttress into
// spurs, gullies and ledges. Cache one camera-independent relief per canvas.
function cliff(canvas, phase) {
  const rand = random(121 + phase * 300);
  const values = Float32Array.from({ length: 65536 }, () => rand() - .5);
  function noise(x, y) {
    const i = Math.floor(x), j = Math.floor(y);
    const a = i & 255, b = (i + 1) & 255;
    const u = (j & 255) * 256, v = ((j + 1) & 255) * 256;
    const f = x - i, g = y - j;
    return (values[u + a] * (1 - f) + values[u + b] * f) * (1 - g)
      + (values[v + a] * (1 - f) + values[v + b] * f) * g;
  }
  const scale = canvas.clientWidth < 600 ? 480 : 640;
  const w = Math.round(1.7 * scale), h = Math.round(1.34 * scale);
  const layer = canvas.ownerDocument.createElement("canvas");
  layer.width = w;
  layer.height = h;
  const c = layer.getContext("2d");
  const image = c.createImageData(w, h);
  const pixels = image.data;
  const row = new Float32Array(w);
  const shade = new Float32Array(w);
  for (let j = 0; j < h; j++) {
    const t = j / scale - .1;
    let left = 0, shadow = 0;
    for (let i = 0; i < w; i++) {
      const x = i / scale - .85;
      const grain = .009 * noise(x * 91, t * 131) + .004 * noise(x * 232, t * 318);
      const bend = .035 * noise(x * 16, t * 13) + .012 * noise(x * 41, t * 56) + grain;
      const u = x + bend, v = t - x * .14 + bend;
      const ridge = u - .06 * Math.sin(v * 7 + phase) + .08 * noise(u * 6, v * 3);
      const cracks = noise(u * 20, v * 5) * .056 + noise(u * 35, v * 21) * .024 + grain;
      const ledge = .018 * Math.floor((v + .14 * noise(u * 5, v * 7)) * 11);
      const face = .26 + ledge + cracks - Math.abs(ridge) * .55;
      const crown = phase === 1 ? .9 * Math.abs(u)
        : phase === 2 ? Math.max(.18 * Math.abs(u), Math.abs(u) * 1.5 - .38)
        : .72 * Math.abs(u) - .066 * Math.cos(u * 29) * clamp(Math.abs(u) * 6);
      const crest = .039 + t - crown + .095 * noise(u * 11, v * 8) + bend;
      const walls = Math.min(crest * 2.4, face);
      const shoulder = Math.min((t + .12 - Math.abs(u) * 1.08 + .18 * noise(u * 6, v * 3)) * 1.32,
        .15 + ledge * 1.36 - Math.abs(Math.abs(u) - .43) * .85 + cracks);
      const floor = 1.58 * (t - .76 + .06 * Math.abs(x) + .072 * noise(x * 4, t * 5)) + grain * .46;
      const depth = Math.max(0, walls, shoulder, floor);
      // A ridge blocks the light of the descending ray from the upper left.
      const above = row[i], horizon = Math.max(shadow - .88 / scale, depth);
      shadow = shade[i];
      shade[i] = horizon;
      row[i] = depth;
      const dx = (depth - left) * scale, dy = (depth - above) * scale;
      left = depth;
      if (!depth) continue;
      const sun = clamp((.53 + .77 * dx + .56 * dy) / Math.sqrt(1 + dx * dx + dy * dy));
      const lit = sun * clamp(1 - (horizon - depth) * 110);
      const dust = (rand() - .5) * 42 + noise(u * 58, v * 47) * 21;
      const snow = t < phase * .064 + .25 * noise(u * 7, v * 5) && dy > .98 && floor < depth;
      const grass = floor === depth;
      const shadowing = Math.min(1, (horizon - depth) * 18);
      const value = (snow ? 140 : grass ? 24 : 65) + dust - shadowing * 25;
      const k = (j * w + i) * 4;
      pixels[k] = value + lit * (grass ? 43 : 151);
      pixels[k + 1] = value + (grass ? 19 : 10) + lit * (grass ? 51 : 119);
      pixels[k + 2] = value + (grass ? 11 : 26) + lit * (grass ? 24 : 76);
      const fade = grass ? clamp((t - .75) * 8) * clamp((1.21 - t) * 8) : 1;
      pixels[k + 3] = 255 * fade * clamp((.84 - Math.abs(x)) * 9);
    }
  }
  c.putImageData(image, 0, 0);
  // The tree line provides a scale reference against the foot of the wall.
  for (let n = 0; n < 1350; n++) {
    const x = rand() * w;
    const t = 1.15 - .24 * Math.abs(x / scale - .85) + .1 * noise(x / 79, 10) + rand() * .11;
    const y = t * scale, size = 6 + 22 * rand() ** 2;
    c.fillStyle = rand() < .5 ? "#173833b9" : "#24473acb";
    c.globalAlpha = clamp((w / 2 - Math.abs(x - w / 2)) / 65);
    c.beginPath();
    for (let k = 0; k < 5; k++) {
      const row = y - size * (1 - k * .16);
      const spread = size * (.063 + k * .023);
      c.moveTo(x, row);
      c.lineTo(x + spread, row + size * .29);
      c.lineTo(x - spread, row + size * .29);
    }
    c.fill();
  }
  return layer;
}

function caption(c, p, label, left, color) {
  c.font = "bold 12px system-ui, sans-serif";
  const width = Math.ceil(c.measureText(label).width + 20);
  const x = left ? p.x - 16 - width : p.x + 16;
  c.beginPath();
  c.moveTo(p.x, p.y);
  c.lineTo(left ? x + width : x, p.y);
  c.strokeStyle = color;
  c.lineWidth = 2;
  c.stroke();
  c.beginPath();
  c.roundRect(x, p.y - 13, width, 26, 7);
  c.fillStyle = "#0e1e2dea";
  c.fill();
  c.strokeStyle = color;
  c.lineWidth = 1;
  c.stroke();
  c.fillStyle = color;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(label, x + width / 2, p.y);
}

function backdrop(c, state, w, h, phase, upper, lower, width) {
  const canvas = c.canvas, height = lower - upper;
  if (cache.get(canvas)?.phase !== phase) cache.set(canvas, { phase, layer: cliff(canvas, phase) });
  mountain(c, w, h, .55);
  const hour = state.hour ?? 13;
  const night = state.sleeping || hour < 6 || hour >= 20;
  const sunset = night ? 0 : clamp(Math.abs(hour - 13) - 5.2);
  if (sunset) {
    const sky = c.createLinearGradient(0, 0, 0, h * .53);
    sky.addColorStop(0, "#432450");
    sky.addColorStop(.63, "#ec8c55");
    sky.addColorStop(1, "#ffe8ac00");
    c.globalAlpha = sunset * .8;
    c.fillStyle = sky;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 1;
  }
  if (night) {
    c.fillStyle = "#090b2de3";
    c.fillRect(0, 0, w, h);
    const rand = random(921);
    c.fillStyle = "#faf8ffd2";
    for (let i = 0; i < 170; i++) c.fillRect(rand() * w, rand() * h * .33, rand() * 1.6, rand() * 1.6);
  }
  const foot = c.createLinearGradient(0, lower - height * .12, 0, lower + height * .22);
  foot.addColorStop(0, "#182e3200");
  foot.addColorStop(1, "#122e30");
  c.fillStyle = foot;
  c.fillRect(0, 0, w, h);
  c.drawImage(cache.get(canvas).layer, w / 2 - width * .85, upper - height * .1, width * 1.7, height * 1.34);
  if (night) {
    c.fillStyle = "#081331ad";
    c.fillRect(0, 0, w, h);
  }
}

function routeLine(c, route, point, drone = false) {
  const top = route.top;
  c.lineCap = "round";
  const summit = point(top);
  c.beginPath();
  c.moveTo(summit.x, summit.y);
  c.lineTo(summit.x, summit.y - 21);
  c.lineTo(summit.x + 17, summit.y - 16);
  c.lineTo(summit.x, summit.y - 11);
  c.lineWidth = 2;
  c.strokeStyle = "#112632";
  c.stroke();
  c.fillStyle = "#ffb043";
  c.fill();
  // Ledges are short shelves. Keep the line readable when many are in view.
  let lastY = Infinity;
  for (const z of drone ? [] : route.ledges ?? []) {
    const p = point(z);
    if (route.scan && lastY - p.y < 17) continue;
    lastY = p.y;
    c.fillStyle = "#141d27b8";
    c.fillRect(p.x - 7, p.y - 1, 14, 3.5);
    c.fillStyle = "#ffeece";
    c.fillRect(p.x - 6, p.y, 12, 1.5);
  }
  c.beginPath();
  const segments = route.scan ? route.scan.line.length - 1 : 160;
  for (let i = 0; i <= segments; i++) {
    const p = point(top * i / segments);
    c.lineTo(p.x, p.y);
  }
  c.strokeStyle = "#10212ed8";
  c.lineWidth = 4.5;
  c.stroke();
  c.setLineDash([4, 5]);
  c.lineWidth = 2;
  c.strokeStyle = route.scan ? route.id === "elcap" ? "#ffda8b" : "#8df1df" : "#fff4d0";
  c.stroke();
  c.setLineDash([]);
}

function metres(z) {
  return String(Math.round(z * 10) / 10).replace(".", ",") + " m";
}

function ruler(c, x, upper, lower, top, point, scan) {
  const height = lower - upper;
  const ticks = height > 370 ? 6 : height > 180 ? 3 : 2;
  const step = (scan?.range ?? top) / ticks;
  const side = c.createLinearGradient(x - 63, 0, x + 11, 0);
  side.addColorStop(0, "#172732e3");
  side.addColorStop(1, "#1727329e");
  c.beginPath();
  c.roundRect(x - 58, upper - 15, 65, height + 30, 7);
  c.fillStyle = side;
  c.fill();
  c.fillStyle = "#f7f5ea";
  c.font = "600 11px system-ui, sans-serif";
  c.textAlign = "right";
  c.textBaseline = "middle";
  c.fillRect(x, upper, 1, height);
  for (let n = 0; n <= ticks * 4; n++) {
    const z = (scan?.start ?? 0) + step * n / 4;
    const y = point(z).y;
    const length = n % 4 ? 3 : 7;
    c.fillRect(x - length, y, length, 1.4);
    if (!(n % 4)) {
      c.fillText(metres(top > 100 ? Math.round(z) : z), x - 11, y);
    }
  }
}

// Draw once, outside the game loop. A late decode must never replace a
// newer view after panning, rotating the phone or changing cliffs.
function backdropImage(canvas, source, redraw) {
  pending.get(canvas)?.();
  const image = loadOverview(source);
  canvas.dataset.image = !image || image.naturalWidth ? "ready" : image.complete ? "error" : "loading";
  if (image && !image.complete) {
    const cancel = () => {
      image.removeEventListener("load", update);
      image.removeEventListener("error", update);
      pending.delete(canvas);
    };
    const update = () => {
      cancel();
      if (!canvas.hidden && canvas.clientWidth) redraw();
    };
    pending.set(canvas, cancel);
    image.addEventListener("load", update);
    image.addEventListener("error", update);
  }
  return image;
}

export function drawPanorama(canvas, state, scale = 1, centre = (state.rope?.hip ?? state.hip).z, focus) {
  if (state.rope) state = { ...state, hip: state.rope.hip };
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2600000 / (w * h)));
  const top = state.route.top;
  const aerial = scale < 1 && aerialFrame(state.route, w, h, scale, focus);
  const image = backdropImage(canvas, aerial || state.route.scan, () => drawPanorama(canvas, state, scale, centre, focus));
  if (canvas.width !== Math.round(w * ratio)) canvas.width = Math.round(w * ratio);
  if (canvas.height !== Math.round(h * ratio)) canvas.height = Math.round(h * ratio);
  const c = canvas.getContext("2d");
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.save();
  if (aerial) {
    const progress = "Toi · " + metres(state.hip.z) + " / " + metres(top);
    drawAerial(c, aerial, image, w, h, state, progress);
    if (aerial.mode === "drone") {
      routeLine(c, state.route, aerial.point, true);
      const player = aerial.point(state.hip.z);
      const left = player.x > w - 158;
      if (state.bag) caption(c, aerial.point(state.bag.z), "Sac", !left, "#ffda8b");
      caption(c, player, progress, left, "#fff5d4");
    }
    c.restore();
    return aerial;
  }
  let upper = h < 520 ? 93 : w < 740 ? 144 : 121;
  let lower = Math.max(upper + 1, h - (h < 520 ? 98 : 165));
  if (state.route.id === "elcap") {
    // Fit the whole scan beside the ruler in portrait. The first zoom
    // opens the vertical margins as the camera moves in on the route.
    const available = lower - upper;
    const fit = (w - 84) * top / state.route.scan.width;
    const inset = Math.max(0, (available - fit) / 2) * clamp(2 - scale);
    upper += inset;
    lower -= inset;
  }
  const height = lower - upper, width = Math.min(w * .85, Math.max(height * .98, w * .42));
  const phase = top / 180;
  // Narrow the traverses on small phones to leave room for both captions.
  const spread = Math.min(width, Math.max(100, (w - 266) * 2.8));
  const scan = state.route.scan && scanFrame(state.route, w, upper, lower, scale, centre);
  const point = scan?.point ?? (z => {
    const t = 1 - clamp(z / top);
    return { x: w / 2 + traverse(t, phase) * spread, y: upper + t * height };
  });
  if (scan) scanBackdrop(c, state, w, h, scan, image);
  else backdrop(c, state, w, h, phase, upper, lower, width);
  routeLine(c, state.route, point);
  const x = scan
    ? Math.max(66, Math.min(w / 2 - 146, scan.x - 12), h < 520 && w > 610 ? w * .25 + 76 : 0)
    : Math.max(66, w / 2 - Math.max(width * .62, 241));
  ruler(c, x, upper, lower, top, point, scan);
  const player = point(state.hip.z, state.hip);
  const distance = z => metres(scan && top < 20 ? z : Math.round(z));
  const playerLeft = !!scan && player.x > w - 112;
  if (state.bag) {
    const bag = point(state.bag.z, state.bag);
    // On the same ledge, keep the bag label clear of the player's marker.
    const same = Math.abs(bag.y - player.y) < (scan ? 28 : 24);
    const left = !scan || (same ? !playerLeft : bag.x > x + 72);
    if (same) bag.x = left ? Math.min(bag.x, player.x) : Math.max(bag.x, player.x);
    const label = (left ? bag.x - x : w - bag.x) < 121 ? "Sac" : "Sac · " + distance(state.bag.z);
    caption(c, bag, label, left, "#ffda8b");
  }
  caption(c, player, "Toi · " + distance(state.hip.z), playerLeft, "#fff5d4");
  for (const anchor of state.anchors) {
    const p = point(anchor.z, anchor);
    c.beginPath();
    c.moveTo(p.x - 3, p.y - 2);
    c.lineTo(p.x + 2, p.y - 2);
    c.lineTo(p.x + 1, p.y + 5);
    c.lineTo(p.x - 2, p.y + 5);
    c.closePath();
    c.strokeStyle = anchor.clipped ? "#ffae46" : "#eee6d4";
    c.lineWidth = 1.5;
    c.stroke();
  }
  c.restore();
  return { mode: "wall", pick: p => scan ? scan.inspect(p.x, p.y) : top * clamp((lower - p.y) / height) };
}

import { elevations } from "./map-data.js";

// Camera stops are relative to the full wall. The transitions change
// projection, so they do not represent a continuous photographic scale.
export const stops = { wall: 1, drone: .5, atlas: .125 };
export const viewAt = zoom => zoom >= stops.wall ? "wall" : zoom >= stops.drone ? "drone" : "atlas";

const regions = {
  elcap: { title: "Yosemite", site: "El Capitan",
    drone: "assets/climbing/drone-elcap.webp", atlas: "assets/climbing/map-elcap.webp" },
  zirben: { title: "Alpes de l’Ötztal", site: "Zirbenwald",
    drone: "assets/climbing/drone-zirben.webp", atlas: "assets/climbing/map-zirben.webp" },
  pyrenees: { title: "Massif de la Maladeta", site: "Secteur fictif",
    drone: "assets/climbing/drone-pyrenees.webp", atlas: "assets/climbing/map-pyrenees.webp" },
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// Same perspective cameras as tools/cliff-drone-{elcap,zirben}.py.
// The optical axis intersects the local origin, the image is 16:10.
function project(x, y, z, yaw, dip, distance, lens) {
  const right = Math.cos(yaw) * x + Math.sin(yaw) * y;
  const front = Math.cos(yaw) * y - Math.sin(yaw) * x;
  const depth = distance + Math.cos(dip) * front - Math.sin(dip) * z;
  return [.5 + lens / 36 * right / depth, .5 - lens / 22.5 * (Math.cos(dip) * z + Math.sin(dip) * front) / depth];
}

export function dronePoint({ id, top, scan }, z) {
  const t = clamp(z / top, 0, 1);
  if (!scan) {
    // Foot and summit on the fictional Pyrenean buttress.
    const bend = Math.sin(t * Math.PI) * Math.sin(t * 15 + top / 180);
    return [.513435 - .030999 * t + .018 * bend, .709594 - .420148 * t];
  }
  const n = scan.line.length - 1, i = Math.min(n - 1, Math.floor(t * n));
  const a = scan.line[i], b = scan.line[i + 1];
  const sample = k => a[k] + (b[k] - a[k]) * (t * n - i);
  if (id === "elcap") {
    return project(37 + scan.width * sample(0) - 350, sample(2) - 630, t * top + 68 - 470, .36, .235, 3600, 38);
  }
  // Undo the local crop and wall rotation from cliff-zirben.py.
  const lateral = scan.origin[0] + (sample(0) - .5) * scan.width;
  const [x, y] = id === "zirben-klupa" ? [lateral, sample(2)] : [-sample(2), lateral];
  return project(x - 10.3, y - 18.05, scan.origin[1] + t * top,
    Math.atan2(.815, .58), 16.5 * Math.PI / 180, 82, 36 * 82 / 104);
}

export function aerialFrame(route, w, h, zoom, focus) {
  const key = route.id === "elcap" ? "elcap" : route.scan ? "zirben" : "pyrenees";
  const mode = viewAt(zoom), region = regions[key];
  const scale = zoom / stops[mode];
  const width = Math.max(w, h * 1.6) * scale, height = width / 1.6;
  const home = mode === "atlas" ? [.5, .5] : dronePoint(route, route.top / 2);
  const [u, v] = focus ?? home;
  const x = clamp(w / 2 - u * width, w - width, 0);
  const y = clamp(h / 2 - v * height, h - height, 0);
  const project = ([a, b]) => ({ x: x + a * width, y: y + b * height });
  const point = z => project(dronePoint(route, z));
  // A pan and a zoom both keep the image point at 'from' under 'to'.
  function move(from, to, factor = 1) {
    return [(from.x - x + (w / 2 - to.x) / factor) / width,
      (from.y - y + (h / 2 - to.y) / factor) / height];
  }
  function pick(p) {
    if (mode === "atlas") {
      const site = project(home);
      return Math.abs(p.x - site.x) < 82 && p.y - site.y > -66 && p.y - site.y < 24 ? "drone" : null;
    }
    // The projected line can double back slightly. Pick the nearest
    // section in screen space, including on narrow phone crops.
    let best = 30, z = null;
    const n = Math.max(100, Math.ceil(route.top));
    for (let i = 0; i <= n; i++) {
      const at = i * route.top / n, q = point(at);
      const distance = Math.hypot(p.x - q.x, p.y - q.y);
      if (distance < best) { best = distance; z = at; }
    }
    return z;
  }
  return { mode, key, src: region[mode], region, width, height, x, y, point, project, move, pick };
}

function atlas(c, frame, w, h, progress) {
  const { project, region, key, width } = frame;
  const site = project([.5, .5]);
  c.textAlign = "center";
  c.lineJoin = "round";
  c.lineWidth = 3;
  c.strokeStyle = "#fffbe9ba";
  c.fillStyle = "#192f39";
  c.font = "600 12px system-ui, sans-serif";
  for (const [u, v, z] of elevations[key]) {
    const p = project([u, v]);
    if (p.x < 38 || p.x > w - 38 || p.y < (w < 740 && h >= 520 ? 134 : 88)
      || p.y > h - (w < 740 && h >= 520 ? 165 : 110)
      || p.x > w - 94 && p.y < 180
      || Math.abs(p.x - site.x) < 116 && Math.abs(p.y - site.y) < 72) continue;
    const label = "▲ " + z.toLocaleString("fr-FR") + " m";
    c.strokeText(label, p.x, p.y);
    c.fillText(label, p.x, p.y);
  }
  c.translate(site.x, site.y);
  c.fillStyle = "#0e2431f5";
  c.beginPath();
  c.roundRect(-81, -64, 162, 52, 10);
  c.moveTo(-9, -13);
  c.lineTo(0, 0);
  c.lineTo(9, -13);
  c.fill();
  c.fillStyle = "#ffca70";
  c.font = "bold 15px system-ui, sans-serif";
  c.fillText(region.site, 0, -42);
  c.fillStyle = "#fff";
  c.font = "600 12px system-ui, sans-serif";
  c.fillText(progress, 0, -24);
  c.translate(-site.x, -site.y);
  const x = w - 39, y = h < 520 ? 99 : 143;
  c.font = "bold 13px system-ui, sans-serif";
  c.strokeStyle = "#172935";
  c.strokeText("N", x, y - 13);
  c.fillText("N", x, y - 13);
  c.beginPath();
  c.moveTo(x, y - 8);
  c.lineTo(x - 8, y + 15);
  c.lineTo(x, y + 10);
  c.lineTo(x + 8, y + 15);
  c.closePath();
  c.strokeStyle = "#172935";
  c.stroke();
  c.fill();
  // Cropping does not change the 24 km across the complete image.
  const km = width < 1050 ? 2 : width < 2400 ? 1 : width < 5300 ? .5 : .25;
  const length = width * km / 24;
  const base = h - (w < 740 && h >= 520 ? 165 : w < 640 ? 128 : 43);
  c.fillStyle = "#0e2431ec";
  c.beginPath();
  c.roundRect(15, base - 25, length + 28, 40, 8);
  c.fill();
  c.fillStyle = "#fff";
  c.font = "600 12px system-ui, sans-serif";
  c.fillText(km < 1 ? km * 1000 + " m" : km + " km", 29 + length / 2, base - 7);
  c.fillRect(29, base, length, 2);
  for (const dx of [0, length / 2, length - 2]) c.fillRect(29 + dx, base - 3, 2, 5);
}

export function drawAerial(c, frame, image, w, h, state, progress) {
  c.save();
  if (image.naturalWidth) {
    c.drawImage(image, frame.x, frame.y, frame.width, frame.height);
    if (frame.mode === "drone" && (state.hour < 6 || state.hour >= 20)) {
      c.fillStyle = "#07143aa8";
      c.fillRect(0, 0, w, h);
    }
  } else {
    c.fillStyle = "#183540";
    c.fillRect(0, 0, w, h);
  }
  const shade = c.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, "#0617239c");
  shade.addColorStop(.24, "#06172300");
  shade.addColorStop(.74, "#06172300");
  shade.addColorStop(1, "#061723af");
  c.fillStyle = shade;
  c.fillRect(0, 0, w, h);
  if (frame.mode === "atlas") atlas(c, frame, w, h, progress);
  c.restore();
}

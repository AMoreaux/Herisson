import { assetUrl } from "../public-assets.js";

const ink = "#092136", amber = "#ffb650";
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

// North stays up on the chart. The cockpit compass rotates with the wing.
// Keep both ends of the glide clear of the instruments and the touch controls.
export function flightView({ position: [x, y], elapsedS }, target, w, h, size = Infinity) {
  const dx = target ? target.x - x : 0, dy = target ? target.y - y : 0;
  const narrow = w <= 570 && h >= w, landscape = w > h && h <= 560;
  const compact = narrow && h < 620;
  const top = landscape && h <= 410 ? 163 : compact ? 247 : narrow ? 369 : 253;
  const bottom = h - (landscape ? 123 : 185);
  // Before launch on a phone, site information is above the chart and the
  // clock is below it. The instruments occupy different space once flying.
  const stacked = w <= 730 && h >= w;
  const ceiling = elapsedS ? Math.min(top, bottom - 38) : stacked ? Math.min(285, h * .44) : Math.min(100, h * .21);
  const floor = elapsedS ? bottom : h - (stacked ? Math.min(h * .44, 280) : Math.min(h * .52, 258));
  const centre = w / 2 - (compact && elapsedS ? 55 : 0);
  const scale = Math.min(Math.max(60, centre * 1.65) / Math.max(580, Math.abs(dx)),
    Math.max(38, floor - ceiling) / Math.max(430, Math.abs(dy)), elapsedS ? .45 : .27);

  // Close to a chart edge, use spare space around the glide to bring the
  // relief back into frame without moving either endpoint under a control.
  const radius = size * scale / 2;
  const fit = (origin, extent, room) => {
    const shift = radius * 2 < extent ? extent / 2 : clamp(origin, extent - radius, radius);
    return clamp(shift, origin - room, origin + room);
  };
  const cx = fit(centre - (x + dx / 2) * scale, w, Math.max(0, centre - 42 - Math.abs(dx) * scale / 2));
  const cy = fit((ceiling + floor) / 2 + (y + dy / 2) * scale, h,
    Math.max(0, (floor - ceiling - Math.abs(dy) * scale) / 2));
  return { scale, project: (east, north) => [cx + east * scale, cy - north * scale] };
}

const fetchData = path => fetch(assetUrl(path)).then(response => response.json());
function loadChart() {
  const relief = new Image();
  const chart = { relief };
  relief.crossOrigin = "anonymous";
  relief.onload = () => chart.redraw?.();
  relief.src = assetUrl("assets/relief.webp");
  // Same offline terrain revision as startup.js. Flights continue on the
  // metric grid while the base chart loads or if an optional layer fails.
  fetchData("tiles/index.json?v=4275").then(index => {
    chart.size = index.root_size_m;
    const p = index.projection;
    const xy = ([lon, lat]) => [(lon - p.center_lon_deg) * p.meters_per_deg_lon,
      (lat - p.center_lat_deg) * p.meters_per_deg_lat];
    const { west, east, north, south } = index.bounds_wgs84;
    chart.bounds = [...xy([west, south]), ...xy([east, north])];
    chart.redraw?.();
    fetchData("assets/refuges.geojson").then(data => {
      chart.huts = data.features.map(f => ({ pos: xy(f.geometry.coordinates), name: f.properties.name }));
      chart.redraw?.();
    }).catch(() => {});
    return fetchData("assets/osm-areas.geojson").then(data => {
      const lakes = new Path2D();
      for (const { geometry, properties } of data.features) {
        if (properties.kind !== "water" || geometry.type !== "Polygon") continue;
        for (const ring of geometry.coordinates) {
          ring.forEach((point, i) => lakes[i ? "lineTo" : "moveTo"](...xy(point)));
          lakes.closePath();
        }
      }
      chart.lakes = lakes;
      chart.redraw?.();
    });
  }).catch(() => {});
  return chart;
}

function terrain(c, chart, { project, scale }, w, h, metres) {
  c.fillStyle = "#29495a";
  c.fillRect(0, 0, w, h);
  const { size, relief, lakes } = chart;
  if (size && relief.complete && relief.naturalWidth) {
    c.drawImage(relief, ...project(-size / 2, size / 2), size * scale, size * scale);
  }
  if (lakes) {
    c.save();
    c.translate(...project(0, 0));
    c.scale(scale, -scale);
    c.lineWidth = 2 / scale;
    c.strokeStyle = "#f4edd4";
    c.stroke(lakes);
    c.fillStyle = "#247b91";
    c.fill(lakes, "evenodd");
    c.restore();
  }
  const [x, y] = project(0, 0), step = metres * scale;
  c.beginPath();
  for (let i = x % step; i < w; i += step) { c.moveTo(i, 0); c.lineTo(i, h); }
  for (let j = y % step; j < h; j += step) { c.moveTo(0, j); c.lineTo(w, j); }
  c.lineWidth = 1;
  c.strokeStyle = "#fff9e42b";
  c.stroke();
  const shade = c.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, "#0b243d55");
  shade.addColorStop(.45, "#0b243d08");
  shade.addColorStop(1, "#0b243d85");
  c.fillStyle = shade;
  c.fillRect(0, 0, w, h);
}

function canopy(c, [x, y], flight) {
  c.save();
  c.translate(x, y);
  c.rotate(flight.headingDeg * Math.PI / 180);
  c.scale(Math.cos((flight.bankDeg || 0) * Math.PI / 180), 1);
  c.strokeStyle = ink;
  c.fillStyle = "#ff722f";
  c.lineWidth = 3;
  c.beginPath();
  c.moveTo(-26, 2);
  c.bezierCurveTo(-18, -24, 18, -24, 26, 2);
  c.lineTo(21, 8);
  c.quadraticCurveTo(0, -9, -21, 8);
  c.closePath();
  if (flight.reserve) c.fillStyle = "#ee3e4d";
  c.shadowColor = "#091b2699";
  c.shadowOffsetY = 3;
  c.shadowBlur = 5;
  c.stroke();
  c.fill();
  c.shadowBlur = c.shadowOffsetY = 0;
  c.beginPath();
  c.moveTo(-19, -3);
  c.quadraticCurveTo(0, -21, 19, -3);
  c.strokeStyle = "#fff1dc";
  c.lineWidth = 2;
  c.stroke();
  c.beginPath();
  c.moveTo(-20, 8);
  c.lineTo(0, 15);
  c.lineTo(20, 8);
  c.strokeStyle = ink;
  c.stroke();
  c.beginPath();
  c.arc(0, 15, 4, 0, Math.PI * 2);
  c.fillStyle = "white";
  c.fill();
  c.stroke();
  c.restore();
}

function scaleBar(c, metres, len) {
  c.fillStyle = "#092136bd";
  c.beginPath();
  c.roundRect(-12, -28, len + 24, 37, 10);
  c.fill();
  c.beginPath();
  c.moveTo(0, -6);
  c.lineTo(0, 0);
  c.lineTo(len, 0);
  c.lineTo(len, -6);
  c.strokeStyle = "white";
  c.lineWidth = 2;
  c.stroke();
  c.fillStyle = "white";
  c.fillText(metres >= 1000 ? metres / 1000 + " km" : metres + " m", len / 2, -15);
}

function landmark(c, u, v, name, peak = false) {
  c.strokeStyle = "#fff8e9";
  c.fillStyle = ink;
  c.lineWidth = 3;
  c.strokeText(name, u, v + 16);
  c.fillText(name, u, v + 16);
  c.beginPath();
  c.moveTo(u - 6, v + 4);
  if (!peak) c.lineTo(u - 6, v - 1);
  c.lineTo(u, v - 6);
  if (!peak) c.lineTo(u + 6, v - 1);
  c.lineTo(u + 6, v + 4);
  c.closePath();
  c.stroke();
  c.fill();
}

export function mountFlightMap(canvas) {
  let c, chart;
  const trace = [];
  function update(flight, target) {
    if (!flight) return;
    // Keep a continuous track even with the instrument closed. Load the
    // topographic layers only when the pilot first opens the chart.
    const [x, y] = flight.position;
    const last = trace.at(-1);
    if (!last || Math.hypot(last[0] - x, last[1] - y) > 5) {
      trace.push([x, y]);
      if (trace.length > 1200) trace.shift();
    }
    if (canvas.hidden) return;
    c ??= canvas.getContext("2d");
    if (!c) return;
    chart ??= loadChart();
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w < 100 || h < 100) return;
    const dpi = Math.min(2, devicePixelRatio);
    if (canvas.width !== Math.round(w * dpi)) canvas.width = Math.round(w * dpi);
    if (canvas.height !== Math.round(h * dpi)) canvas.height = Math.round(h * dpi);
    c.setTransform(dpi, 0, 0, dpi, 0, 0);
    const view = flightView(flight, target, w, h, chart.size);
    const { scale, project } = view;
    const metres = [2000, 1000, 500, 250, 100, 50].find(m => m * scale <= (w < 571 ? 75 : 118)) ?? 50;
    terrain(c, chart, view, w, h, metres);

    const pilot = project(x, y);
    const goal = target && project(target.x, target.y);
    c.lineJoin = c.lineCap = "round";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "600 12px Inter, system-ui, sans-serif";
    const portraitPreview = !flight.elapsedS && w <= 730 && h >= w;
    for (const hut of chart.huts ?? []) {
      const [u, v] = project(...hut.pos);
      const margin = c.measureText(hut.name).width / 2 + 8;
      if (u < margin || u > w - margin || v < (flight.elapsedS ? 220 : portraitPreview ? 270 : 95) ||
          v > h - (flight.elapsedS ? 160 : 300) ||
          Math.hypot(pilot[0] - u, pilot[1] - v) < 94 ||
          (goal && Math.hypot(goal[0] - u, goal[1] - v) < 120)) continue;
      landmark(c, u, v, hut.name);
    }
    c.beginPath();
    for (const [east, north] of trace) c.lineTo(...project(east, north));
    c.lineTo(...pilot);
    c.strokeStyle = ink;
    c.lineWidth = 5;
    c.stroke();
    c.lineWidth = 2.5;
    c.strokeStyle = "#ffcd76";
    c.stroke();

    if (goal) {
      const [u, v] = goal;
      c.beginPath();
      c.moveTo(...pilot);
      c.lineTo(u, v);
      c.strokeStyle = "#fffcf0";
      c.setLineDash([5, 7]);
      c.stroke();
      c.setLineDash([]);
      c.beginPath();
      c.arc(u, v, 10, 0, Math.PI * 2);
      c.strokeStyle = ink;
      c.lineWidth = 3;
      c.stroke();
      c.fillStyle = amber;
      c.fill();
      c.beginPath();
      c.arc(u, v, 4, 0, Math.PI * 2);
      c.fillStyle = ink;
      c.fill();
      const width = c.measureText(target.name).width + 24;
      const beside = h < 650 && (portraitPreview || w > h) && Math.abs(v - pilot[1]) > 35;
      const labelX = beside ? (u < w / 2 ? u + 18 : u - 18 - width) : u - width / 2;
      const left = clamp(labelX, 8, w - width - 8);
      const top = beside ? v - 14 : v < pilot[1] ? v - 46 : v + 18;
      c.beginPath();
      c.roundRect(left, top, width, 27, 14);
      c.fill();
      c.fillStyle = amber;
      c.fillText(target.name, left + width / 2, top + 14);
    }
    canopy(c, pilot, flight);
    const len = metres * scale;
    if (w <= 570 && h >= w && h < 620) return;
    c.save();
    if (w <= 570 && h >= w) {
      c.translate(22, flight.elapsedS ? 253 : 270);
    } else if (!flight.elapsedS) c.translate(22, h > 560 ? 102 : 85);
    else c.translate(22, h - 58);
    scaleBar(c, metres, len);
    c.restore();
  }
  return {
    update,
    reset() { trace.length = 0; },
    // The departure picker and the instruments use the same terrain layers.
    planner(picker, pick) { return mountLaunchMap(picker, pick, chart ??= loadChart()); },
  };
}

// The coloured cursor reports the latest strip check made by the simulator.
// At high magnification show its actual footprint (20 m run and 4 m behind).
function launchCursor(c, [x, y], scale, heading, blocked) {
  const colour = blocked ? "#ff7369" : "#6ce9ac";
  c.save();
  c.translate(x, y);
  c.rotate(heading * Math.PI / 180);
  c.fillStyle = colour;
  c.strokeStyle = ink;
  c.lineWidth = 3;
  const length = Math.max(26, scale * 20);
  if (scale >= 1.5) {
    c.fillStyle = colour + "59";
    c.fillRect(-4.5 * scale, -length, 9 * scale, 24 * scale);
    c.strokeRect(-4.5 * scale, -length, 9 * scale, 24 * scale);
  }
  c.beginPath();
  c.moveTo(0, 0);
  c.lineTo(0, -length);
  c.moveTo(-6, -length + 7);
  c.lineTo(0, -length);
  c.lineTo(6, -length + 7);
  c.lineWidth = 6;
  c.stroke();
  c.lineWidth = 3;
  c.strokeStyle = colour;
  c.stroke();
  c.rotate(-heading * Math.PI / 180);
  c.beginPath();
  c.arc(0, 0, 11, 0, Math.PI * 2);
  c.fillStyle = ink;
  c.fill();
  c.stroke();
  c.beginPath();
  if (blocked) {
    c.moveTo(-4, -4); c.lineTo(4, 4);
    c.moveTo(4, -4); c.lineTo(-4, 4);
  } else {
    c.moveTo(-5, 0); c.lineTo(-1, 4); c.lineTo(6, -4);
  }
  c.stroke();
  c.restore();
}

function launchLabels(c, chart, { point, points, peaks, heading, blocked }, view, w, h) {
  const { project, scale } = view;
  const cursor = project(point.x, point.y);
  const sites = points.map(site => project(site.x, site.y));
  const names = [];
  const occupied = [cursor, ...sites].map(([x, y]) => [x, y, 18, 19]);
  occupied.push([62, h - 30, 66, 30], [29, 29, 20, 20]);
  // The guidance wraps on small screens and disappears in landscape.
  // Measure both overlays to avoid clipping labels under the controls.
  const origin = c.canvas.getBoundingClientRect();
  for (const overlay of c.canvas.parentElement.querySelectorAll(".wing-zoom, p")) {
    const { left, top, width, height } = overlay.getBoundingClientRect();
    if (width && height) occupied.push([left - origin.left + width / 2, top - origin.top + height / 2,
      width / 2 + 5, height / 2 + 5]);
  }
  const angle = heading * Math.PI / 180, length = Math.max(26, scale * 20);
  const dx = Math.sin(angle) * length / 2, dy = -Math.cos(angle) * length / 2;
  occupied.push([cursor[0] + dx, cursor[1] + dy, Math.abs(dx) + 10, Math.abs(dy) + 10]);
  const free = (x, y, a, b) => x > a && x < w - a && y > b && y < h - b &&
    !occupied.some(([u, v, r, t]) => Math.abs(x - u) < a + r && Math.abs(y - v) < b + t);
  for (const [i, [x, y]] of sites.entries()) {
    if (x < 0 || y < 0 || x > w || y > h) continue;
    c.beginPath();
    c.arc(x, y, 12, 0, Math.PI * 2);
    c.fillStyle = amber;
    c.fill();
    c.strokeStyle = ink;
    c.lineWidth = 2;
    c.stroke();
    c.fillStyle = ink;
    c.fillText(i + 1, x, y);
    const name = points[i].name;
    const a = c.measureText(name).width / 2 + 10;
    const label = [[x - a - 21, y], [x + a + 21, y], [x, y + 34], [x, y - 34]]
      .find(([u, v]) => free(u, v, a, 13));
    if (!label) continue;
    const [u, v] = label;
    names[i] = { u, v, halfWidth: a };
    occupied.push([u, v, a, 13]);
    c.beginPath();
    c.roundRect(u - a, v - 12, a * 2, 24, 12);
    c.fill();
    c.fillStyle = amber;
    c.fillText(name, u, v);
  }

  c.font = "600 12px Inter, system-ui, sans-serif";
  const label = ([u, v], name, peak) => {
    if (u < 0 || u > w || v < 0 || v > h) return;
    const a = c.measureText(name).width / 2 + 6;
    if (!free(u, v + 8, a, 19)) return;
    occupied.push([u, v + 8, a, 19]);
    landmark(c, u, v, name, peak);
  };
  for (const hut of chart.huts ?? []) label(project(...hut.pos), hut.name, false);
  for (const p of peaks) {
    if (!p.name?.trim()) continue;
    label(project(p.x, p.y), p.name + (p.alt ? " · " + Math.round(p.alt) + " m" : ""), true);
  }
  launchCursor(c, cursor, scale, heading, blocked);
  return names;
}

export function mountLaunchMap(canvas, pick, chart = loadChart()) {
  const c = canvas.getContext("2d");
  const controller = new AbortController();
  const pointers = new Map();
  let model, frame, scale, x, y, dragged, fitted = true, names = [];
  chart.redraw = redraw;
  const screen = (u, v) => [canvas.clientWidth / 2 + (u - x) * scale, canvas.clientHeight / 2 + (y - v) * scale];
  const world = (u, v) => [x + (u - canvas.clientWidth / 2) / scale, y - (v - canvas.clientHeight / 2) / scale];

  function redraw() {
    if (!frame && !controller.signal.aborted) frame = requestAnimationFrame(paint);
  }
  function paint() {
    frame = null;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!c || !model || !scale || !w || !h) return;
    const dpi = Math.min(2, devicePixelRatio);
    if (canvas.width !== Math.round(w * dpi)) canvas.width = Math.round(w * dpi);
    if (canvas.height !== Math.round(h * dpi)) canvas.height = Math.round(h * dpi);
    c.setTransform(dpi, 0, 0, dpi, 0, 0);
    const metres = [5000, 2000, 1000, 500, 250, 100, 50, 25, 10].find(m => m * scale <= 96);
    const view = { scale, project: screen };
    terrain(c, chart, view, w, h, metres);
    if (chart.bounds) {
      const [west, south, east, north] = chart.bounds;
      const [a, b] = screen(west, north);
      c.fillStyle = "#00182ab3";
      c.beginPath();
      c.rect(0, 0, w, h);
      c.rect(a, b, (east - west) * scale, (north - south) * scale);
      c.fill("evenodd");
    }
    c.lineJoin = c.lineCap = "round";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.font = "700 13px Inter, system-ui, sans-serif";
    names = launchLabels(c, chart, model, view, w, h);
    c.save();
    c.translate(25, h - 22);
    scaleBar(c, metres, metres * scale);
    c.restore();
    c.fillStyle = ink;
    c.beginPath();
    c.arc(29, 29, 17, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#fff";
    c.fillText("N", 29, 34);
    c.beginPath();
    c.moveTo(29, 16); c.lineTo(24, 24); c.lineTo(34, 24);
    c.fill();
  }
  function fit() {
    fitted = true;
    if (!model || !canvas.clientWidth || !canvas.clientHeight) return;
    const sites = [model.point, ...model.points];
    const axis = key => sites.map(p => p[key]);
    const l = Math.min(...axis("x")), r = Math.max(...axis("x"));
    const b = Math.min(...axis("y")), t = Math.max(...axis("y"));
    x = (l + r) / 2;
    y = (t + b) / 2;
    scale = Math.max(.01, Math.min(canvas.clientWidth / (r - l + 2800), canvas.clientHeight / (t - b + 3200)));
    redraw();
  }
  function move(factor, from, to = from) {
    if (!scale) return;
    const [east, north] = world(...from);
    const minimum = Math.min(canvas.clientWidth, canvas.clientHeight) / (chart.size || 20000);
    scale = clamp(scale * factor, minimum, 5);
    x = east - (to[0] - canvas.clientWidth / 2) / scale;
    y = north + (to[1] - canvas.clientHeight / 2) / scale;
    if (chart.bounds) {
      const [west, south, east, north] = chart.bounds;
      x = clamp(x, west, east);
      y = clamp(y, south, north);
    }
    fitted = false;
    redraw();
  }
  function zoom(factor) {
    if (!model || !scale) return;
    const [u, v] = screen(model.point.x, model.point.y);
    const center = [canvas.clientWidth / 2, canvas.clientHeight / 2];
    const visible = u >= 0 && u <= canvas.clientWidth && v >= 0 && v <= canvas.clientHeight;
    move(factor, visible ? [u, v] : center, center);
  }
  function pickPoint(east, north) {
    const [west, south, right, top] = chart.bounds;
    pick({ x: clamp(Math.round(east), Math.ceil(west), Math.floor(right)),
      y: clamp(Math.round(north), Math.ceil(south), Math.floor(top)) });
  }
  function choose(u, v) {
    const site = model.points.findIndex((p, i) => {
      const [px, py] = screen(p.x, p.y);
      const name = names[i];
      return Math.hypot(u - px, v - py) <= 17 ||
        (name && Math.abs(u - name.u) <= name.halfWidth && Math.abs(v - name.v) <= 12);
    });
    if (site >= 0) return pick({ site });
    const [east, north] = world(u, v);
    const [l, b, r, t] = chart.bounds;
    if (east >= l && east <= r && north >= b && north <= t) pickPoint(east, north);
  }

  const local = e => {
    const rect = canvas.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  };
  const pair = () => {
    const [[a, b], [u, v]] = pointers.values();
    return { centre: [(a + u) / 2, (b + v) / 2], span: Math.max(12, Math.hypot(u - a, v - b)) };
  };
  const listen = (name, handler) => canvas.addEventListener(name, handler, { signal: controller.signal, passive: false });
  canvas.tabIndex = 0;
  canvas.style.touchAction = "none";
  canvas.setAttribute("aria-label", "Décollage, nord en haut. Flèches pour déplacer le point de 1 m, Maj et flèches pour 10 m. Plus et moins pour zoomer.");
  listen("pointerdown", e => {
    if (e.button !== 0 || !scale || pointers.size >= 2) return;
    dragged = pointers.size > 0;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, local(e));
  });
  listen("pointermove", e => {
    const start = pointers.get(e.pointerId);
    if (!start) return;
    const next = local(e);
    if (pointers.size === 2) {
      const before = pair();
      pointers.set(e.pointerId, next);
      const after = pair();
      move(after.span / before.span, before.centre, after.centre);
    } else if (dragged || Math.hypot(next[0] - start[0], next[1] - start[1]) > 5) {
      dragged = true;
      pointers.set(e.pointerId, next);
      move(1, start, next);
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) listen(type, e => {
    const start = pointers.get(e.pointerId);
    if (!start) return;
    pointers.delete(e.pointerId);
    if (type !== "pointerup" || dragged || !chart.bounds) return;
    const [u, v] = local(e);
    if (Math.hypot(u - start[0], v - start[1]) <= 5) choose(u, v);
  });
  listen("wheel", e => {
    e.preventDefault();
    move(Math.exp(-clamp(e.deltaY * (e.deltaMode ? .06 : .002), -.7, .7)), local(e));
  });
  listen("keydown", e => {
    if (!model || e.metaKey || e.ctrlKey || e.altKey) return;
    const step = e.shiftKey ? 10 : 1;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (delta && chart.bounds) {
      pickPoint(model.point.x + delta[0], model.point.y + delta[1]);
    } else if (e.key === "Home") fit();
    else if (["+", "=", "-"].includes(e.key)) zoom(e.key === "-" ? .5 : 2);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  const observer = new ResizeObserver(() => fitted ? fit() : redraw());
  observer.observe(canvas);
  return {
    fit, zoom,
    update({ point, points, heading, blocked, peaks = [] }) {
      const changed = point.x !== model?.point.x || point.y !== model?.point.y;
      model = { point, points, heading, blocked, peaks };
      if (!scale) return fit();
      if (changed) {
        const [u, v] = screen(point.x, point.y);
        if (u < 20 || u > canvas.clientWidth - 20 || v < 20 || v > canvas.clientHeight - 20) {
          x = point.x; y = point.y;
        }
      }
      redraw();
    },
    dispose() {
      controller.abort();
      observer.disconnect();
      chart.redraw = undefined;
      pointers.clear();
      if (frame) cancelAnimationFrame(frame);
    },
  };
}

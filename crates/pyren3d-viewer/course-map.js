import { assetUrl } from "./public-assets.js";
// Orthographic view of the same metre grid as the terrain renderer.
const orange = "#ff541b";
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function surface(canvas) {
  const { clientWidth: w, clientHeight: h } = canvas;
  const dpi = Math.min(2, devicePixelRatio);
  if (canvas.width !== Math.round(w * dpi) || canvas.height !== Math.round(h * dpi)) {
    canvas.width = Math.round(w * dpi);
    canvas.height = Math.round(h * dpi);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return [ctx, w, h];
}

export function distances(points) {
  let total = 0;
  return points.map(([x, y], i) => {
    if (i) total += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]);
    return total;
  });
}

export function courseMap(root, onAdd, { preview = false, atlas = false } = {}) {
  const canvas = root.querySelector(".race-map");
  const chart = root.querySelector(".race-chart");
  const scaleBar = root.querySelector(".race-scale");
  const loading = root.querySelector(".hm-relief .hm-loading");
  const img = new Image();
  let section = null;
  let water = [],
    events = [],
    selected = -1;
  const pointFor = (m) => {
    const index = dist.findIndex((d) => d >= m);
    return index < 0 ? dist.length - 1 : index;
  };
  let closed = false;
  let half = 0,
    origin = null,
    trails = null,
    showTrails = true,
    line = [],
    dist = [],
    places = [],
    via = null,
    marks = [];
  let s = 1,
    minScale = 0.045,
    cx = 0,
    cy = 0,
    drag = null,
    hover = -1,
    frame = 0;
  const project = ([x, y]) => [canvas.clientWidth / 2 + (x - cx) * s, canvas.clientHeight / 2 + (cy - y) * s];
  const draw = () => {
    if (!closed && !frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        map();
        profile();
        // Keep the route usable even when the background image fails.
        if (loading?.isConnected && half && img.complete) loading.remove();
      });
  };
  img.onload = img.onerror = draw;
  img.crossOrigin = "anonymous";
  img.src = assetUrl(atlas ? "assets/atlas.webp" : "assets/relief.webp");
  let lakes;
  async function loadLakes(grid) {
    try {
      const response = await fetch(assetUrl("assets/osm-areas.geojson"));
      const data = await response.json();
      const path = new Path2D();
      for (const { geometry, properties } of data.features) {
        if (properties.kind !== "water" || geometry.type !== "Polygon") continue;
        for (const ring of geometry.coordinates) {
          ring.forEach(([lon, lat], i) => {
            path[i ? "lineTo" : "moveTo"]((lon - grid.lon) * grid.east, (lat - grid.lat) * grid.north);
          });
          path.closePath();
        }
      }
      lakes = path;
      draw();
    } catch {
      // The base relief and the interactive markers remain available offline.
    }
  }
  async function loadTrails(grid) {
    try {
      const response = await fetch(assetUrl("assets/trails.geojson"));
      const data = await response.json();
      const paths = new Path2D();
      for (const f of data.features) {
        if (f.geometry.type !== "LineString") continue;
        f.geometry.coordinates.forEach(([lon, lat], i) => {
          paths[i ? "lineTo" : "moveTo"]((lon - grid.lon) * grid.east, (lat - grid.lat) * grid.north);
        });
      }
      trails = paths;
      draw();
    } catch {
      root.querySelector('[data-map="paths"]').disabled = true;
    }
  }

  function fit() {
    const x = line.map((p) => p[0]),
      y = line.map((p) => p[1]);
    const [l, r, b, t] = line.length
      ? [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]
      : origin
        ? [origin.x - 4300, origin.x + 4300, origin.y - 3500, origin.y + 3500]
        : [-4300, 4300, -3500, 3500];
    cx = (l + r) / 2;
    cy = (b + t) / 2;
    // In a live race the profile is centred on the map area to the right
    // of the gauges. Leave room above and below for the cameras and bib.
    const readings = preview && root.querySelector(".tv-stage > .tv-readings");
    const left = readings ? 2 * chart.offsetLeft + chart.clientWidth - canvas.clientWidth : 0;
    const tactical = preview && root.id === "solo-live" && document.documentElement.dataset.renderMode === "2d";
    const top = readings ? 120 : tactical ? 46 : 0;
    const replay = preview && root.querySelector(".tv-replay");
    const bottom = preview ? chart.clientHeight + (readings || replay ? 108 : 26) : 0;
    const padding = readings || (preview && canvas.clientHeight < 400) ? 72 : 120;
    s = Math.min(
      (canvas.clientWidth - left - (preview ? 110 : 180)) / Math.max(900, r - l),
      Math.max(1, canvas.clientHeight - padding - top - bottom) / Math.max(900, t - b),
    );
    if (s > 0) {
      // Fitting a long course to a phone can already take us below 0.045.
      // The first press of the minus button must still zoom out.
      minScale = Math.min(0.045, s / 2);
      cx -= left / (2 * s);
      cy += (top - bottom) / (2 * s);
    }
    draw();
  }
  function zoom(f, x = 0, y = 0) {
    const n = clamp(s * f, minScale, 2);
    cx += x * (1 / s - 1 / n);
    cy -= y * (1 / s - 1 / n);
    s = n;
    draw();
  }
  function map() {
    const [c, w, h] = surface(canvas);
    if (!w || !h || !half) return;
    s = clamp(s, Math.max(w, h) / (2 * half), 2);
    cx = clamp(cx, -half + w / 2 / s, half - w / 2 / s);
    cy = clamp(cy, -half + h / 2 / s, half - h / 2 / s);
    if (img.naturalWidth) c.drawImage(img, ...project([-half, half]), 2 * half * s, 2 * half * s);
    if (lakes) {
      c.save();
      c.translate(...project([0, 0]));
      c.scale(s, -s);
      c.fillStyle = "#128e99";
      c.strokeStyle = "#f3e7be";
      c.lineWidth = 2 / s;
      c.stroke(lakes);
      c.fill(lakes, "evenodd");
      c.restore();
    }
    if (trails && showTrails) {
      c.save();
      c.translate(...project([0, 0]));
      c.scale(s, -s);
      c.lineWidth = 1.2 / s;
      c.strokeStyle = "rgba(68,53,43,.53)";
      c.setLineDash([3 / s, 3 / s]);
      c.stroke(trails);
      c.restore();
    }
    const metres = [2000, 1000, 500, 250, 100, 50, 25].find((m) => m * s <= 110);
    scaleBar.style.width = metres * s + "px";
    scaleBar.textContent = metres >= 1000 ? metres / 1000 + " km" : metres + " m";
    const path = line.map(project);
    c.lineJoin = c.lineCap = "round";
    c.textAlign = "center";
    c.textBaseline = "middle";
    const occupied = [];
    const reserve = (x, y, a, b) => occupied.push([x, y, a, b]);
    function disc(x, y, r, color, text) {
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = color;
      c.fill();
      c.strokeStyle = "white";
      c.lineWidth = 2.5;
      c.stroke();
      if (text) {
        c.fillStyle = "white";
        c.font = "600 11px Inter, sans-serif";
        c.fillText(text, x, y + 0.5);
      }
      reserve(x, y, r + 5, r + 6);
    }
    if (path.length) {
      c.beginPath();
      path.forEach(([x, y], i) => {
        if (!i) c.moveTo(x, y);
        else c.lineTo(x, y);
      });
      c.shadowColor = "#46250880";
      c.shadowBlur = 5;
      c.strokeStyle = atlas ? "#fff0cd" : "#fffaf4";
      c.lineWidth = 8;
      c.stroke();
      c.shadowBlur = 0;
      c.strokeStyle = atlas ? "#eb481f" : orange;
      c.lineWidth = 4.8;
      if (atlas) c.setLineDash([0.1, 9]);
      c.stroke();
      c.setLineDash([]);
      if (section) {
        const idx = (m) => pointFor((m * dist.at(-1)) / section.length);
        const first = idx(section.start),
          last = idx(section.end);
        c.beginPath();
        for (let i = first; i <= last; i++) c.lineTo(...path[i]);
        c.strokeStyle = "#092a42";
        c.lineWidth = 7;
        c.stroke();
        c.strokeStyle = "#66e5dd";
        c.lineWidth = 3.5;
        c.stroke();
        disc(...path[idx(section.cursor)], 8, "#ff641e");
      }
      let next = 68;
      for (let i = 1; !atlas && i < path.length; i++) {
        if (
          dist[i] > dist.at(-1) * 0.52 &&
          Math.hypot(path[0][0] - path.at(-1)[0], path[0][1] - path.at(-1)[1]) < 2
        )
          break;
        if (dist[i] * s < next) continue;
        const [x, y] = path[i],
          [a, b] = path[i - 1];
        c.save();
        c.translate(x, y);
        c.rotate(Math.atan2(y - b, x - a));
        c.beginPath();
        c.moveTo(-2, -3);
        c.lineTo(1, 0);
        c.lineTo(-2, 3);
        c.strokeStyle = "#fff";
        c.lineWidth = 2;
        c.stroke();
        c.restore();
        next += 100;
      }
    }
    if (path.length || origin) {
      const [x, y] = path[0] || project([origin.x, origin.y]);
      disc(x, y, 7, "#182931");
      c.fillStyle = "#182931";
      c.beginPath();
      c.roundRect(x - 34, y - 39, 68, 24, 6);
      c.fill();
      c.fillStyle = "white";
      c.font = "600 11px Inter, sans-serif";
      c.fillText("DÉPART", x, y - 26);
      reserve(x, y - 20, 45, 22);
      if (path.length && Math.hypot(x - path.at(-1)[0], y - path.at(-1)[1]) > 25)
        disc(...path.at(-1), 8, orange);
    }
    water.forEach(({ pos, label }, i) => {
      const [x, y] = project(pos);
      disc(x, y, 11, "#135e96", label || String(i + 1));
    });
    marks = [];
    for (const p of places) {
      const [x, y] = project([p.x, p.y]);
      const selected = via?.includes(p.id);
      if (x < 12 || x > w - 12 || y < 16 || y > h - 16) continue;
      c.font = "600 12px Inter, sans-serif";
      const a = c.measureText(p.name).width / 2 + 8;
      if (
        !selected &&
        (x < a ||
          x > w - a ||
          occupied.some(([u, v, r, t]) => Math.abs(x - u) < a + r && Math.abs(y - v) < t + 24))
      )
        continue;
      if (selected) disc(x, y, 11, "#c44514", via.indexOf(p.id) + 1);
      else {
        const color =
          { sommet: "#374047", lac: "#236987", refuge: "#964515", col: "#615344" }[p.kind] || "#42433c";
        c.fillStyle = color;
        c.strokeStyle = "#fff";
        c.lineWidth = 2.8;
        c.beginPath();
        if (p.kind === "sommet") {
          c.moveTo(x, y - 6);
          c.lineTo(x - 6, y + 4);
          c.lineTo(x + 6, y + 4);
          c.closePath();
        } else if (p.kind === "refuge") {
          c.moveTo(x - 5, y + 5);
          c.lineTo(x - 5, y - 1);
          c.lineTo(x, y - 6);
          c.lineTo(x + 5, y - 1);
          c.lineTo(x + 5, y + 5);
          c.closePath();
        } else c.arc(x, y, 4, 0, Math.PI * 2);
        c.stroke();
        c.fill();
      }
      c.font = "600 12px Inter, sans-serif";
      c.lineWidth = 3.4;
      c.strokeStyle = "#fffcf0ea";
      c.fillStyle = "#24303a";
      c.strokeText(p.name, x, y + 18);
      c.fillText(p.name, x, y + 18);
      reserve(x, y + 7, a, 19);
      marks.push({ x, y, a, id: p.id });
    }
    if (selected >= 0 && path[events[selected]?.index]) {
      const e = events[selected];
      disc(...path[e.index], 14, "#192534", String(selected + 1));
    }
    for (const e of events) {
      if ((e.bib || e.me) && path[e.index]) disc(...path[e.index], e.me ? 14 : 10, e.color, e.bib ? String(e.bib) : "");
    }
    if (hover >= 0 && path[hover]) disc(...path[hover], 7, "#192534");
  }

  function profile() {
    const [c, w, h] = surface(chart);
    if (!line.length || h < 48) return;
    const heights = line.map((p) => p[2]),
      len = dist.at(-1) || 1;
    const min = Math.min(...heights),
      max = Math.max(...heights);
    const step = Math.max(10, Math.ceil((max - min) / 40) * 10);
    const bottom = Math.floor(min / 10) * 10;
    const top = Math.max(bottom + step * 4, max);
    const x = (i) => 48 + (dist[i] / len) * (w - 70),
      y = (z) => 9 + ((top - z) / (top - bottom)) * (h - 33);
    c.font = "11px Inter, sans-serif";
    c.textBaseline = "middle";
    c.fillStyle = "#9fadb9";
    c.strokeStyle = "#36414b";
    c.lineWidth = 1;
    c.textAlign = "right";
    for (let j = 0; j <= 4; j += h < 125 ? 2 : 1) {
      const z = bottom + j * step;
      c.fillText(Math.round(z) + " m", 43, y(z));
      c.beginPath();
      c.moveTo(49, y(z));
      c.lineTo(w - 22, y(z));
      c.stroke();
    }
    c.textAlign = "center";
    const tick = [0.1, 0.2, 0.5, 1, 2, 5, 10].find((d) => len / 1000 / d < w / 65) || 10;
    for (let i = 0; i < len / 1000; i += tick)
      c.fillText(+i.toFixed(1) + " km", 48 + ((i * 1000) / len) * (w - 70), h - 9);
    c.beginPath();
    heights.forEach((v, i) => c.lineTo(x(i), y(v)));
    c.strokeStyle = "#ff8748";
    c.lineWidth = 2.2;
    c.stroke();
    c.lineTo(w - 22, h - 24);
    c.lineTo(48, h - 24);
    c.closePath();
    const g = c.createLinearGradient(0, 0, 0, h - 24);
    g.addColorStop(0, "#ff793881");
    g.addColorStop(1, "#ff773a0c");
    c.fillStyle = g;
    c.fill();
    for (const [j, e] of events.entries()) {
      const a = x(e.index),
        b = y(heights[e.index]);
      c.beginPath();
      c.arc(a, b, j === selected ? 7 : 4, 0, Math.PI * 2);
      c.fillStyle = e.color;
      c.fill();
      c.strokeStyle = j === selected ? "white" : "#152333";
      c.lineWidth = 2;
      c.stroke();
    }
    if (hover >= 0) {
      const a = x(hover),
        b = y(heights[hover]);
      c.beginPath();
      c.moveTo(a, 0);
      c.lineTo(a, h - 24);
      c.strokeStyle = "white";
      c.lineWidth = 1;
      c.stroke();
      c.beginPath();
      c.arc(a, b, 4, 0, Math.PI * 2);
      c.fillStyle = "white";
      c.fill();
      const label = `${(dist[hover] / 1000).toFixed(2).replace(".", ",")} km · ${Math.round(heights[hover])} m`;
      const width = Math.min(w - 8, Math.ceil(c.measureText(label).width) + 18);
      const left = clamp(a - width / 2, 4, w - width - 4);
      c.fillStyle = "#fff";
      c.beginPath();
      c.roundRect(left, 0, width, 23, 5);
      c.fill();
      c.fillStyle = "#101922";
      c.fillText(label, left + width / 2, 12, width - 8);
    }
  }
  chart.onpointermove = (e) => {
    if (!line.length) return;
    const d = clamp((e.offsetX - 48) / (chart.clientWidth - 70), 0, 1) * dist.at(-1);
    hover = dist.findIndex((n) => n >= d);
    draw();
  };
  chart.onpointerleave = () => {
    hover = -1;
    draw();
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(
      Math.exp(-e.deltaY * 0.0015),
      e.offsetX - canvas.clientWidth / 2,
      e.offsetY - canvas.clientHeight / 2,
    );
  };
  const mark = (e) =>
    via && marks.find((p) => Math.abs(e.offsetX - p.x) < p.a && Math.abs(e.offsetY - p.y - 8) < 18);
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, cx, cy };
  };
  canvas.onpointermove = (e) => {
    canvas.style.cursor = drag ? "grabbing" : mark(e) ? "pointer" : "grab";
    if (!drag) return;
    cx = drag.cx - (e.clientX - drag.x) / s;
    cy = drag.cy + (e.clientY - drag.y) / s;
    draw();
  };
  canvas.onpointerup = (e) => {
    const target = mark(e);
    if (onAdd && target && drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) onAdd(target.id);
    drag = null;
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  const resize = new ResizeObserver(fit);
  resize.observe(canvas);
  resize.observe(chart);
  return {
    section(value) {
      section = value;
      draw();
    },
    events(list, i) {
      events = list.map((e) => ({ ...e, index: pointFor(e.m) }));
      selected = i;
      draw();
    },
    hydration(refills) {
      water = refills;
      draw();
    },
    control(key) {
      if (key === "fit") fit();
      else if (key === "paths") {
        showTrails = !showTrails;
        draw();
        return showTrails;
      } else zoom(key === "in" ? 1.4 : 1 / 1.4);
    },
    set(points, poi, stops, grid, start) {
      origin = start;
      if (!half) {
        half = grid.size / 2;
        if (!preview) loadTrails(grid);
        if (atlas) loadLakes(grid);
      }
      line = points;
      dist = distances(line);
      hover = -1;
      via = stops;
      const priority = (p) => (via?.includes(p.id) ? 10000 : p.kind === "refuge" ? 3600 : p.alt);
      places = [...poi].sort((a, b) => priority(b) - priority(a));
      fit();
    },
    destroy(launched) {
      closed = true;
      img.onload = img.onerror = null;
      resize.disconnect();
      cancelAnimationFrame(frame);
      if (!atlas || !launched || !line.length || matchMedia("(prefers-reduced-motion: reduce)").matches)
        return;

      // Preserve the painted grid's aspect ratio and zoom about the start.
      const [x, y] = project(line[0]);
      const { left, top, width, height } = canvas.getBoundingClientRect();
      if (x < 0 || x > width || y < 0 || y > height) return;
      canvas.className = "atlas-departure";
      canvas.setAttribute("aria-hidden", "true");
      Object.assign(canvas.style, {
        left: left + "px",
        top: top + "px",
        width: width + "px",
        height: height + "px",
        transformOrigin: x + "px " + y + "px",
      });
      canvas.style.setProperty("--dx", innerWidth / 2 - left - x + "px");
      canvas.style.setProperty("--dy", innerHeight / 2 - top - y + "px");
      document.body.append(canvas);
      setTimeout(() => canvas.remove(), 650);
    },
  };
}

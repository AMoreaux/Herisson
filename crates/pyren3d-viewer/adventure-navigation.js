import { setText } from "./adventure-ui.js";

// The notebook and the wrist display share projection-independent layers.
// Tiles are supplied by the simulation. An empty tile is always unknown.
export function drawTerrain(ctx, terrain, at, cell) {
  if (!terrain?.tiles.length) return;
  ctx.save();
  ctx.beginPath();
  const step = terrain.step;
  const heights = new Map(terrain.tiles.map(([x, y, z]) => [x + 100000 * y, z]));
  for (const [x, y, z] of terrain.tiles) {
    const [u, v] = at(x, y);
    const h = Math.min(1, Math.max(0, ((z ?? 1600) - 1000) / 2300));
    // Light from the north-west, with no samples across the fog boundary.
    const delta = (dx, dy) => (heights.get(x + dx * step + 100000 * (y + dy * step)) ?? z) - z;
    const shade = Math.max(-14, Math.min(14, (delta(1, 0) - delta(-1, 0) + delta(0, -1) - delta(0, 1)) * 0.14));
    ctx.fillStyle = "hsl(" + (162 + 48 * h) + " " + (34 - 18 * h) + "% " + (19 + 34 * h + shade) + "%)";
    ctx.fillRect(u - cell / 2, v - cell / 2, cell + 0.5, cell + 0.5);
    ctx.rect(u - cell / 2, v - cell / 2, cell, cell);
  }
  ctx.clip();
  ctx.beginPath();
  for (const [x, y, u, v] of terrain.trails) {
    ctx.moveTo(...at(x, y));
    ctx.lineTo(...at(u, v));
  }
  ctx.strokeStyle = "#ffebbeaa";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function line(ctx, points, at, color) {
  if (!points?.length) return;
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(...at(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();
}

export function drawRoute(ctx, route, partners, at) {
  line(ctx, route, at, "#65caff");
  ctx.fillStyle = "#ff84be";
  for (const xy of partners || []) {
    ctx.beginPath();
    ctx.arc(...at(...xy), 6, 0, Math.PI * 2);
    ctx.fill();
  }
}

const radians = Math.PI / 180;
export function relativePoint([x, y], heading) {
  const sin = Math.sin(heading * radians), cos = Math.cos(heading * radians);
  return (u, v) => [((u - x) * cos - (v - y) * sin) / 4, ((x - u) * sin - (v - y) * cos) / 4];
}

// Render the fixed layers only on a fresh snapshot. Camera rotation and
// player movement then cost one drawImage per HUD refresh.
function snapshot(command, position) {
  const map = command("radar");
  const layer = document.createElement("canvas");
  layer.width = layer.height = 320;
  const ctx = layer.getContext("2d");
  ctx.translate(160, 160);
  const at = relativePoint(position, 0);
  drawTerrain(ctx, map.terrain, at, map.terrain.step / 4);
  line(ctx, map.points, (x, y) => at(x / 10, y / 10), "#ff9753");
  return { layer, position, places: [...map.places, ...map.sources], route: map.route };
}

function dial(ctx, j, target, map) {
  ctx.save();
  ctx.translate(120, 120);
  ctx.clearRect(-120, -120, 240, 240);
  ctx.beginPath();
  ctx.arc(0, 0, 118, 0, Math.PI * 2);
  ctx.fillStyle = "#0b1c2bf2";
  ctx.fill();
  ctx.strokeStyle = "#aec4d57a";
  ctx.lineWidth = 3;
  ctx.stroke();
  if (map) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, 93, 0, Math.PI * 2);
    ctx.clip();
    ctx.rotate(-j.heading * radians);
    const at = relativePoint(j.position, 0);
    const [dx, dy] = at(...map.position);
    ctx.drawImage(map.layer, dx - 160, dy - 160);
    drawRoute(ctx, map.route, j.partners, at);
    for (const p of map.places) {
      const [x, y] = at(...p.xy);
      if (Math.hypot(x, y) > 95) continue;
      ctx.fillStyle = ctx.strokeStyle = ({ sommet: "#ffab55", refuge: "#8cdbff", eau: "#63f8e6" })[p.kind] || "#dabfff";
      ctx.lineWidth = 3;
      if (p.visited) ctx.fillRect(x - 5, y - 5, 10, 10);
      else ctx.strokeRect(x - 5, y - 5, 10, 10);
    }
    ctx.restore();
  }
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.moveTo(0, -14);
  ctx.lineTo(10, 10);
  ctx.lineTo(0, 6);
  ctx.lineTo(-10, 10);
  ctx.fill();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = map ? "bold 22px sans-serif" : "bold 40px sans-serif";
  for (const [i, label] of ["N", "E", "S", "O"].entries()) {
    const angle = (90 * i - j.heading) * radians, r = map ? 104 : 89;
    ctx.fillStyle = i ? "#b3c9d9" : "#fc8b80";
    ctx.fillText(label, Math.sin(angle) * r, -Math.cos(angle) * r);
  }
  if (target) {
    ctx.rotate((target.bearing - j.heading) * radians);
    ctx.translate(0, map ? -90 : -66);
    ctx.fillStyle = "#ffa04d";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(18, 35);
    ctx.lineTo(0, 26);
    ctx.lineTo(-18, 35);
    ctx.fill();
  }
  ctx.restore();
}

export function mapScale(mpp) {
  if (!(mpp > 0) || !Number.isFinite(mpp)) return null;
  const limit = 94 * mpp;
  const unit = 10 ** Math.floor(Math.log10(limit));
  const metres = [5, 2, 1].find(n => n * unit <= limit) * unit;
  return { width: Math.round(metres / mpp), text: metres >= 1000 ? metres / 1000 + " km" : metres + " m" };
}

export function navigation(command, toggleMap) {
  const host = document.createElement("section");
  host.id = "av-compass";
  host.hidden = true;
  host.innerHTML = '<button type="button" class="av-dial" aria-keyshortcuts="M"><canvas width="240" height="240"></canvas><span></span></button><button type="button" class="av-fold"></button><button type="button" class="av-bearing"></button>';
  document.body.append(host);
  const [face, fold, label] = host.querySelectorAll("button");
  host.addEventListener("av-toggle-map", toggleMap);
  face.onclick = event => {
    if (event.shiftKey && face.classList.contains("overview") && !document.body.hasAttribute("data-mobile")) {
      command("map-north");
      return;
    }
    toggleMap(event);
  };
  const caption = face.querySelector("span");
  const tools = document.createElement("div");
  tools.className = "av-map-tools";
  tools.innerHTML = '<button type="button" aria-label="Zoom avant">+</button><button type="button" aria-label="Zoom arrière">−</button><button type="button" class="av-north" aria-label="Orienter au nord" title="Orienter au nord">N</button>';
  const [zoomIn, zoomOut, north] = tools.children;
  zoomIn.onclick = () => command("map-in");
  zoomOut.onclick = () => command("map-out");
  north.onclick = () => command("map-north");
  const scale = document.createElement("span");
  scale.className = "av-scale";
  scale.title = "Échelle approximative au centre de la carte";
  host.append(tools, scale);
  const ctx = face.querySelector("canvas").getContext("2d");
  let partner, local = null, expanded = true, radar, key, lastDial;

  label.onclick = () => { local = null; };
  fold.onclick = () => { expanded = !expanded; };
  function update(s) {
    const j = s?.map2d && s.journal ? { ...s.journal, heading: 0 } : s?.journal;
    host.toggleAttribute("hidden", !s?.adventure || !j?.position || !!j.room || !!j.sight);
    if (host.hidden) {
      radar = lastDial = null;
      if (!s?.adventure) local = null;
      return;
    }
    const overview = s.camera === "map";
    const mobile = document.body.hasAttribute("data-mobile");
    const watch = j.watch && !s.map2d && !(overview && mobile);
    const show = expanded && !!watch;
    host.classList.toggle("expanded", show);
    fold.toggleAttribute("hidden", !watch);
    if (fold.getAttribute("aria-expanded") !== String(show)) {
      fold.textContent = show ? "−" : "+";
      fold.setAttribute("aria-label", show ? "Réduire la mini-carte" : "Afficher la mini-carte");
      fold.setAttribute("aria-expanded", String(show));
    }
    face.classList.toggle("overview", overview);
    setText(caption, overview ? (s.map2d ? "Marche" : "Trail") : "Carte");
    tools.toggleAttribute("hidden", !overview || !mobile);
    const bar = (overview || s.map2d) && mapScale(j.mapScale);
    scale.toggleAttribute("hidden", !bar);
    if (bar) {
      setText(scale, bar.text);
      const width = bar.width + "px";
      if (scale.style.width !== width) scale.style.width = width;
    }
    const target = partner || local || j.objective || j.goal;
    if (partner) {
      const dx = partner.x - j.position[0], dy = partner.y - j.position[1];
      partner.bearing = Math.atan2(dx, dy) / radians;
      partner.distance = Math.hypot(dx, dy);
    } else if (local) {
      const dx = local.xy[0] - j.position[0], dy = local.xy[1] - j.position[1];
      local.bearing = Math.atan2(dx, dy) / radians;
      local.distance = Math.hypot(dx, dy);
      if (local.distance < 10) local = null;
    }
    const bearing = target ? target.name + " · " + Math.round(target.distance) + " m" : "";
    const action = s.map2d ? (overview ? "Revenir à la marche" : "Explorer la carte") : !overview ? "Ouvrir la carte 3D" : mobile
      ? "Revenir à la vue trail"
      : "Revenir à la vue trail · Maj + clic pour orienter au nord";
    if (face.title !== action) face.title = action;
    const title = action + (bearing ? " · " + bearing : "");
    if (face.getAttribute("aria-label") !== title) face.setAttribute("aria-label", title);
    label.toggleAttribute("hidden", !!partner || !target || (!local && (target.id === j.goal?.id || target.id === j.door?.id)));
    label.toggleAttribute("disabled", !local);
    setText(label, bearing + (local ? " ×" : ""));
    const version = [j.rev, s.walkRemaining != null, j.objective?.id].join("/");
    if (!show) radar = null;
    else if (!radar || key !== version || Math.hypot(radar.position[0] - j.position[0], radar.position[1] - j.position[1]) >= 25) {
      key = version;
      // A stale HUD event can arrive just after the watch was put away.
      try {
        radar = snapshot(command, j.position);
      } catch {
        radar = null;
      }
    }
    // Without a map only the two angles affect the pixels. Always repaint
    // the live radar, including partner moves with a stationary player.
    if (!radar && lastDial && lastDial.heading === j.heading && lastDial.bearing === target?.bearing) return;
    dial(ctx, j, target, radar);
    lastDial = radar ? null : { heading: j.heading, bearing: target?.bearing };
  }
  return { host, update, follow(peer) { partner = peer; }, aim(site) { local = site && { ...site }; } };
}

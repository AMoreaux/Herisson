// Fixed view from the pillow. The opening is transparent to the live 3D valley.
const clamp = x => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const rgb = color => "rgb(" + color.map(Math.round).join(",") + ")";

export function tentLight({ sun, cloud, side, fabric, rain }, wall) {
  const dawn = clamp((sun + 12) / 14);
  const gold = dawn * (1 - .63 * cloud);
  const tint = [fabric >> 16, fabric >> 8 & 255, fabric & 255];
  const lit = mix(tint, [255, 202, 119], .46 * gold);
  const level = .37 + .46 * gold - wall * side * gold * .26;
  return {
    fabric: rgb(mix([15, 24, 45], lit, level)),
    rim: rgb(mix([136, 161, 179], [255, 231, 183], dawn)),
    wet: clamp(Math.sqrt(rain / 6)),
    dawn,
  };
}

function gradient(g, colors) {
  colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
  return g;
}

function stroke(ctx, path, color, width, dash = []) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.stroke(path);
  ctx.setLineDash([]);
}

// Repeatable channels in the weave. Drops accelerate down the pitched
// panels, leaving a thinning track and a glint at the lower edge.
function runoff(ctx, wet, t, w, h, seed) {
  if (!wet) return;
  const unit = Math.min(w * 2.7, h) / 720;
  const random = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296);
  ctx.save();
  ctx.lineCap = "round";
  for (let i = 0; i < 220 * wet; ++i) {
    const x = random() * w;
    const phase = t * (.18 + .23 * random()) + random();
    const u = phase - Math.floor(phase);
    const y = i % 4 ? random() * h : (u * (.43 + .57 * u) * 1.36 - .09) * h;
    const size = unit * (.82 + random() ** 2 * 2.4);
    const length = i % 4 ? size : (.06 + .2 * random()) * h;
    const slant = .03 + x / w * .18;
    const center = x + slant * y;
    const path = new Path2D();
    path.moveTo(center, y);
    for (let j = 1; j <= 10; j++) {
      const dy = length * j / 10;
      path.lineTo(center - slant * dy + Math.sin(dy / 16 + i) * unit * 1.6, y - dy);
    }
    const sheen = gradient(ctx.createLinearGradient(0, y, 0, y - length), ["#ffedcd70", "#bfd9f500"]);
    stroke(ctx, path, "#070e242c", size * 1.7);
    stroke(ctx, path, sheen, size * .72);
    ctx.beginPath();
    ctx.ellipse(center, y, size, size * 1.53, -.16, 0, Math.PI * 2);
    ctx.fillStyle = "#0c172e80";
    ctx.fill();
    ctx.fillStyle = "#ffe6bdae";
    ctx.fillRect(center - size * .62, y + size * .4, size * 1.18, size * .66);
  }
  ctx.restore();
}

function wall(ctx, scene, time, side, w, h, weave) {
  const { fabric, rim, wet } = tentLight(scene, side);
  const tarp = scene.tarp;
  const peak = h * (tarp ? .1 : .16);
  const unit = Math.min(w * 1.8, h) / 720;
  ctx.save();
  ctx.scale(side, 1);
  const hem = new Path2D();
  hem.moveTo(-1, peak);
  if (tarp) hem.quadraticCurveTo(w * .47, h * .21, w + 10, h * .57);
  else hem.bezierCurveTo(w * .29, peak, w * .57, h * .67, w * .81, h * .86);
  const panel = new Path2D(hem);
  panel.lineTo(w + 12, h * .88);
  panel.lineTo(w + 12, -1);
  panel.lineTo(-1, -1);
  panel.closePath();
  ctx.save();
  ctx.clip(panel);
  ctx.fillStyle = gradient(ctx.createRadialGradient(w * .47, h * .33, 0, w * .47, h * .33, w * .92),
    [fabric, fabric, "#171928", "#070e19"]);
  ctx.fillRect(-1, 0, w + 1, h);
  ctx.fillStyle = weave;
  ctx.fillRect(-1, 0, w + 1, h);
  // Tension folds radiating from the pegged corners and the top seam.
  for (let i = 0; i < 14; i++) {
    const x = w * (.12 + i * .084), dx = (i % 3 + 1) * .014 * w;
    const y = h * (.38 + .47 * Math.abs(Math.sin(i * 5.41)));
    ctx.fillStyle = gradient(ctx.createLinearGradient(x, 0, x + dx, 0), ["#03081543", "#fceacf12", "#ffffff00"]);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.quadraticCurveTo(x + dx, y * .52, x + w * .13, y);
    ctx.lineTo(x + dx * 1.7, 0);
    ctx.fill();
  }
  const seam = new Path2D();
  seam.moveTo(w * .24, -10);
  seam.quadraticCurveTo(w * .6, h * .16, w * 1.05, h * .61);
  stroke(ctx, seam, "#10132373", unit * 10);
  stroke(ctx, seam, "#ffe8c247", unit, [unit * 3, unit * 3]);
  runoff(ctx, wet, time, w, h, side + 384);
  stroke(ctx, hem, "#070b1740", unit * 82);
  stroke(ctx, hem, "#ffddac4a", unit * 46);
  stroke(ctx, hem, "#1c1529a6", unit * 42);
  stroke(ctx, hem, "#ffe5bf8c", unit * 31, [unit, 4 * unit]);
  ctx.restore();
  stroke(ctx, hem, "#0b111c", unit * (tarp ? 10 : 24));
  if (!tarp) stroke(ctx, hem, "#565562", unit * 6, [unit * 1.6, 2.8 * unit]);
  ctx.translate(-unit * 4, unit * 4);
  stroke(ctx, hem, rim, 1.55 * unit);
  ctx.restore();
}

function bedding(ctx, w, h, light, rise) {
  const unit = Math.min(2*w, h) / 720;
  const floor = new Path2D();
  floor.moveTo(-w, h * .77);
  floor.quadraticCurveTo(0, h * .88, w, h * .78);
  floor.lineTo(w, h);
  floor.lineTo(-w, h);
  ctx.fillStyle = "#0a101d";
  ctx.fill(floor);
  stroke(ctx, floor, "#151b23", 15 * unit);
  stroke(ctx, floor, "#93816b", 1.6 * unit);
  if (rise == null) return;
  const loft = rgb(mix([42, 63, 76], [101, 114, 110], light.dawn));
  for (let i = 0; i < 5; i++) {
    // Push the baffles down and off the knees as the sleeper sits up.
    const y = (.758 + i * .052 + rise * (.09 + .014 * i)) * h;
    ctx.save();
    ctx.translate(w * (.024 * Math.sin(i * 1.8) - .21 * rise), y);
    ctx.rotate(.033 * Math.sin(2.4 * i - .7) - .16 * rise);
    ctx.translate(0, -y);
    const r = Math.min(w * .94, h * (.21 + i * .056));
    const quilt = new Path2D();
    quilt.moveTo(-r, y + h * .17);
    quilt.bezierCurveTo(-r, y - h * .02, -r * .62, y - h * .026, 0, y + h * .009);
    quilt.bezierCurveTo(r * .36, y + h * .034, r * .88, y - h * .075, r, y + h * .17);
    ctx.fillStyle = gradient(ctx.createLinearGradient(0, y - 4 * unit, 0, y + h * .092),
      [light.rim, loft, "#1b2c39", "#0b1520", "#070e17"]);
    ctx.fill(quilt);
    stroke(ctx, quilt, "#0d132197", 1.5 * unit);
    ctx.clip(quilt);
    ctx.fillStyle = gradient(ctx.createLinearGradient(-r, 0, r, 0),
      ["#040b19c0", "#12314b00", "#0f172344", "#20334b00", "#020915dd"]);
    ctx.fillRect(-r, y - .06 * h, 2 * r, .21 * h);
    // Folds tighten towards the side stitching of each baffle.
    for (const dir of [-1, 1]) {
      const crease = new Path2D();
      const p = dir * r * (.63 + .12 * Math.sin(i * 3.8 + dir));
      crease.moveTo(p, y);
      crease.quadraticCurveTo(p * .9, y + h * .02, p * .55, y + h * .048);
      stroke(ctx, crease, "#0c1a293a", 3 * unit);
      stroke(ctx, crease, "#f7e6bf23", .85 * unit);
    }
    ctx.restore();
  }
}

// A stitched ridge and a small hanging zip pull give scale to the doorway.
function zip(ctx, w, h, tarp) {
  const scale = Math.min(2*w, h) / 720;
  ctx.save();
  ctx.translate(0, h * (tarp ? .1 : .16));
  ctx.scale(scale, scale);
  ctx.fillStyle = "#0d1320";
  ctx.fillRect(-8, -h / scale, 16, h / scale + 9);
  ctx.fillStyle = "#81766a";
  ctx.fillRect(-5, -h / scale, 1, h / scale);
  if (!tarp) {
    // The fly is open to the landscape, the inner mesh is still zipped.
    const teeth = new Path2D();
    teeth.moveTo(0, 0);
    teeth.lineTo(0, h * .67 / scale);
    stroke(ctx, teeth, "#0b111c83", 4);
    stroke(ctx, teeth, "#c8ada587", .95, [1.5, 2.5]);
    ctx.rotate(.13);
    ctx.fillStyle = "#59616a";
    ctx.fillRect(-6, -6, 12, 19);
    ctx.fillStyle = "#151825";
    ctx.fillRect(-4, 0, 8, 10);
    const loop = new Path2D("M0 5 Q-11 65 0 56 Q12 60 0 5");
    stroke(ctx, loop, "#19151b", 3);
    stroke(ctx, loop, "#df9357", 1);
    ctx.fillStyle = "#161924";
    ctx.fillRect(-5, 47, 10, 17);
    ctx.fillStyle = "#c0693e";
    ctx.fillRect(-4, 58, 8, 3);
  }
  ctx.restore();
}

export function tentOverlay(parent) {
  const canvas = document.createElement("canvas");
  canvas.className = "tent-view";
  canvas.setAttribute("aria-hidden", "true");
  parent.prepend(canvas);
  const ctx = canvas.getContext("2d");
  const tile = document.createElement("canvas");
  tile.width = tile.height = 16;
  const thread = tile.getContext("2d");
  thread.fillStyle = "#0d172119";
  thread.fillRect(0, 0, 16, 1);
  thread.fillRect(0, 0, 1, 16);
  const weave = ctx.createPattern(tile, "repeat");
  let frame, sampled, state, last;
  function paint(now) {
    if (!state.paused && !state.still && (state.rain > 0 || state.seconds > 0)) frame = requestAnimationFrame(paint);
    if (now - last < 33) return;
    last = now;
    const scale = Math.min(devicePixelRatio, 1720 / Math.max(parent.clientWidth, parent.clientHeight));
    const width = Math.round(parent.clientWidth * scale), h = Math.round(parent.clientHeight * scale);
    if (!width || !h) return;
    if (canvas.width !== width || canvas.height !== h) {
      canvas.width = width;
      canvas.height = h;
    }
    const t = state.still ? 0 : state.seconds + (state.paused ? 0 : Math.min(.25, (now - sampled) / 1000));
    const w = width / 2;
    ctx.setTransform(1, 0, 0, 1, w, 0);
    ctx.clearRect(-w, 0, width, h);
    const light = tentLight(state, 1);
    for (const side of [-1, 1]) wall(ctx, state, t, side, w, h, weave);
    zip(ctx, w, h, state.tarp);
    const rise = clamp((t - 3.8) / 2.65);
    bedding(ctx, w, h, light, state.duvet ? rise * rise * (3 - 2 * rise) : null);
    ctx.fillStyle = gradient(ctx.createRadialGradient(0, h * .5, w * .32, 0, h * .5, Math.hypot(w, h * .5)),
      ["#040b1800", "#040b1820", "#030812bb"]);
    ctx.fillRect(-w, 0, width, h);
  }
  return {
    sync(sample) {
      cancelAnimationFrame(frame);
      state = sample;
      sampled = performance.now();
      paint(sampled);
    },
    stop() {
      cancelAnimationFrame(frame);
      canvas.remove();
    },
  };
}

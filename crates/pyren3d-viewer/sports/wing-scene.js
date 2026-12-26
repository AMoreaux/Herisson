// Chase camera for the practice valley. Coordinates in metres, +Y north,
// +X east, altitude above sea level. The two planes meet at the landing field.
const tau = Math.PI * 2;
const rad = Math.PI / 180;
const slopeEnd = 60 / .38;
const ground = y => Math.max(1740, 1800 - y * .38);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function random(seed) {
  return () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
}

function shape(c, points, fill, stroke, width = 1) {
  c.beginPath();
  for (const [x, y] of points) c.lineTo(x, y);
  if (fill) {
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  }
}
function oval(c, x, y, rx, ry, fill) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, tau);
  c.fillStyle = fill;
  c.fill();
}
function gradient(c, y, end, ...colors) {
  const g = c.createLinearGradient(0, y, 0, end);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}

// Far ridges form a continuous panorama. Build once, including all of the
// smaller snow gullies, then sample at the pilot's bearing.
const skyWidth = 4800, skyHorizon = 495;
const scale = skyWidth / tau;
function mountains() {
  const canvas = document.createElement("canvas");
  canvas.width = skyWidth;
  canvas.height = skyHorizon + 64;
  const c = canvas.getContext("2d");
  const rng = random(987);
  c.fillStyle = gradient(c, 0, skyHorizon, "#3485b5", "#80bfdb", "#ffe4b2");
  c.fillRect(0, 0, skyWidth, canvas.height);
  const sx = skyWidth / 2 + 265, sy = skyHorizon - 204;
  const glow = c.createRadialGradient(sx, sy, 10, sx, sy, 216);
  glow.addColorStop(0, "#fffad8f2");
  glow.addColorStop(1, "#ffeec100");
  oval(c, sx, sy, 216, 216, glow);
  oval(c, sx, sy, 28, 28, "#fffde6");
  for (let i = 0; i < 80; i++) {
    const x = rng() * skyWidth, y = 130 + rng() * 260;
    const r = 30 + rng() * 96;
    for (let j = 0; j < 5; j++) {
      oval(c, x + r * j * .3, y - rng() * 18, rng() * r + 10, rng() * 14, "#fff8de34");
    }
  }

  const ranges = [
    ["#87a4ba", "#c4ccce", "#f7f4df", "#e7ebee"],
    ["#4c7291", "#8ba6b7", "#fff3da", "#c3d6e2"],
    ["#355e75", "#618491"],
    ["#265561", "#407373"],
    ["#2b5f59", "#497a68"],
  ];
  ranges.forEach(([dark, light, sun, ice], layer) => {
    const ridge = [], n = 44 + 8 * layer, step = skyWidth / n;
    for (let i = 0; i < n; i++) {
      const relief = .5 + .5 * Math.abs(Math.sin(i * 3 * tau / n));
      const height = [230, 222, 125, 86, 45][layer] * (1.1 - rng() * .76) * relief
        - [0, 0, 8, 24, 40][layer];
      ridge.push([i * step, skyHorizon - height]);
    }
    const edge = [];
    ridge.forEach(([x, y], i) => {
      const next = ridge[(i + 1) % n][1];
      for (let j = 0; j < 12; j++) {
        edge.push([x + j * step / 12, y + (next - y) * j / 12 + (rng() - .5) * (sun ? 11 : 4)]);
      }
    });
    edge.push([skyWidth, edge[0][1]]);
    shape(c, [[0, canvas.height], ...edge, [skyWidth, canvas.height]], dark);
    for (let i = 1; i < edge.length; i++) {
      const a = edge[i - 1], b = edge[i];
      const j = (i - 1) % 12;
      const left = edge[i - 1 - j], right = edge[i + 11 - j];
      const face = left[1] < right[1];
      const foot = [(face ? left : right)[0] - step * .42, skyHorizon + 43];
      if (face) shape(c, [a, b, foot], light, light, .7);
      if (sun) {
        const snowLine = (p, t) => {
          const d = clamp((skyHorizon - p[1] - 78) * .005, 0, .35) * t;
          return [p[0] + (foot[0] - p[0]) * d, p[1] + (foot[1] - p[1]) * d];
        };
        const t = rng();
        const point = snowLine(a, .64 + 1.14 * t);
        const snow = face ? sun : ice;
        shape(c, [a, b, snowLine(b, .48 + .42 * t), point], snow, snow, .85);
        if (t > .76) shape(c, [a, point, [point[0] - step * .15, point[1] + 39]], "#2c476a48");
      }
      if (!sun) {
        const t = 2 + rng() * 6;
        shape(c, [[a[0] - 2, a[1] + 3], [a[0], a[1] - t], [a[0] + 2, a[1] + 3]], dark);
      }
    }
    c.fillStyle = gradient(c, skyHorizon - 143 + 35 * layer, skyHorizon + 60,
      "#e6f4f000", layer < 2 ? "#dae5e7ee" : "#cfe6d17a");
    c.fillRect(0, 0, skyWidth, canvas.height);
  });
  return canvas;
}

function camera(w, h, flight) {
  const [x, y, z] = flight.position;
  const yaw = flight.headingDeg * rad;
  const east = Math.sin(yaw), north = Math.cos(yaw);
  const focal = .94 * h;
  const behind = Math.max(20.8, 14.5 * focal / w);
  const eyeX = x - behind * east, eyeY = y - behind * north;
  const eyeZ = Math.max(ground(eyeY) + .75, z + behind * .34);
  const pitch = Math.atan((eyeZ - z) / behind) - .17;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const horizon = h / 2 - focal * sp / cp;
  function view(x, y, z) {
    const forward = (x - eyeX) * east + (y - eyeY) * north;
    return [(x - eyeX) * north - (y - eyeY) * east,
      forward * sp + (z - eyeZ) * cp, forward * cp - (z - eyeZ) * sp];
  }
  function project([side, up, depth]) {
    const k = focal / depth;
    return [w / 2 + side * k, h / 2 - up * k, k];
  }
  // Clip against the near plane before division, notably when the pilot
  // passes directly over the target or turns away from the meadow.
  function polygon(vertices) {
    const points = [];
    let a = vertices.at(-1);
    for (const b of vertices) {
      if ((a[2] < .6) !== (b[2] < .6)) {
        const t = (.6 - a[2]) / (b[2] - a[2]);
        points.push(project([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), .6]));
      }
      if (b[2] >= .6) points.push(project(b));
      a = b;
    }
    return points;
  }
  function visible(x, y, radius) {
    const dx = x - eyeX, dy = y - eyeY;
    const forward = dx * east + dy * north;
    return forward > -radius && Math.abs(dx * north - dy * east) < (forward + radius) * .63 * w / focal + radius;
  }
  return { view, project, polygon, visible, w, h, horizon, focal, yaw, east, north };
}

// The tessellated slope and valley floor meet at a common row. Pines and
// stones frame the run-in, leaving the central flight corridor clear.
function valley() {
  const rng = random(1256), patches = [], plants = [];
  const grass = ["#9fbb6b", "#afc679", "#b9cb7b", "#93af6b", "#a9bf70", "#c7cc73"];
  const rows = [-340, -150, -60, -26, 0, 21, 44, 67, 93, 120, 140, slopeEnd];
  for (let i = 1; i <= 28; i++) rows.push(slopeEnd + i * 32);
  let prev;
  for (const y of rows) {
    const row = [];
    for (let i = -15; i <= 15; i++) {
      const yy = y === slopeEnd ? y : y + 13 * (rng() - .5);
      const xx = i * 24 + i ** 3 * .15 + (rng() - .5) * 18;
      row.push([xx, yy, ground(yy)]);
    }
    if (prev) for (let i = 1; i < row.length; i++) {
      const a = prev[i - 1], b = prev[i], d = row[i - 1], e = row[i];
      for (const points of [[a, b, d], [d, b, e]]) {
        const shade = Math.abs(a[0]) > 120 || y > 590;
        patches.push({ points, color: shade ? ["#72965e", "#669566", "#88a563"][rng() * 3 | 0]
          : grass[Math.floor(rng() * grass.length)] });
      }
    }
    prev = row;
  }

  // Winding trail on the sunlit bank and a narrow glacial stream.
  for (const [side, width, color] of [[-1, 2, "#f5d490"], [1, 7, "#71bec1"]]) {
    let edge;
    for (let y = -140; y < 970; y += 12) {
      const x = side * (side < 0 ? 34 + Math.sin(y / 46) * 22 : 110 + Math.sin(y / 57) * 33);
      const half = width * (.72 + .46 * rng());
      const next = [[x - half, y, ground(y)], [x + half, y, ground(y)]];
      if (edge) {
        patches.push({ points: [...edge, next[1], next[0]], color });
        if (side > 0) patches.push({ points: [edge[0], next[0], [x, y, ground(y)]], color: "#b1dfcf" });
      }
      edge = next;
    }
  }

  for (let i = 0; i < 155; i++) {
    const x = (rng() - .5) * 840, y = rng() * 1100 - 120;
    for (let j = 0; j < 14; j++) {
      const X = x + (rng() - .5) * 60, Y = y + (rng() - .5) * 60;
      const rock = rng() < .24;
      if (Math.abs(X) < (Y < slopeEnd ? 20 : 74) && Y < 570) continue;
      const size = rock ? 1 + rng() * 3.2 : 5 + rng() * 11;
      plants.push({ x: X, y: Y, z: ground(Y), rock, size });
    }
  }
  for (const patch of patches) {
    const [x, y] = patch.points[0];
    patch.radius = Math.max(...patch.points.map(([a, b]) => Math.hypot(a - x, b - y)));
  }
  for (let i = 0; i < 470; i++) {
    const x = (rng() - .5) * 114, y = rng() * 620 - 20;
    plants.push({ x, y, z: ground(y), size: .28 + .66 * rng(), grass: true });
  }
  return { patches, plants, sky: mountains(), pine: conifer() };
}

function conifer() {
  const tree = document.createElement("canvas");
  tree.width = 120;
  tree.height = 240;
  const c = tree.getContext("2d");
  c.fillStyle = "#573e32";
  c.fillRect(54, 185, 12, 55);
  for (let i = 0; i < 4; i++) {
    const y = 219 - i * 41, r = 59 - 10 * i, top = 108 - 36 * i;
    shape(c, [[60-r, y], [60, top], [60+r, y], [60, y + 13]], "#164a46");
    shape(c, [[60+.14*r, y], [60, top], [60+r, y], [60, y + 8]], "#3f7660");
    shape(c, [[60+.68*r, y-14], [60, top], [60+r, y]], "#68a269");
  }
  return tree;
}

function backdrop(c, camera, sky) {
  const { w, h, focal, yaw, horizon } = camera;
  const k = focal / scale;
  const span = skyWidth * k;
  const offset = w / 2 - span / 2 - yaw * focal;
  c.fillStyle = "#70966d";
  c.fillRect(0, 0, w, h);
  for (let i = -1; i <= 2; i++) {
    const x = offset + span * i;
    if (x + span <= 0 || x >= w) continue;
    c.drawImage(sky, Math.floor(x), horizon - skyHorizon * k, Math.ceil(span) + 1, sky.height * k);
  }
}

function terrain(c, camera, world, target) {
  const { w, h, focal, horizon, project, view, polygon } = camera;
  for (const { points, color, radius } of world.patches) {
    if (!camera.visible(points[0][0], points[0][1], radius)) continue;
    const face = points.map(p => view(...p));
    if (face.every(v => v[2] < .6) || face.every(v => v[0] * focal > w * .5 * v[2])
      || face.every(v => v[0] * focal < -w * .5 * v[2])) continue;
    shape(c, polygon(face), color, color, 1);
  }
  // Batch the distant tree line. Beyond about 300 m a separate textured
  // spruce and shadow cost more than the detail that survives projection.
  const visible = [];
  c.beginPath();
  for (const p of world.plants) {
    if (!camera.visible(p.x, p.y, p.size)) continue;
    const v = view(p.x, p.y, p.z);
    if (v[2] < 2 || Math.abs(v[0]) - p.size > w / 2 * v[2] / focal) continue;
    if (p.grass && v[2] > 98) continue;
    if ((p.x - target.x) ** 2 + (p.y - target.y) ** 2 < (target.radius + 10) ** 2) continue;
    if (v[2] > 315) {
      if (p.rock) continue;
      const [x, y, k] = project(v), size = p.size * k;
      c.moveTo(x - size * .2, y);
      c.lineTo(x, y - size);
      c.lineTo(x + size * .2, y);
      continue;
    }
    visible.push({ v, p });
  }
  c.fillStyle = "#316457";
  c.fill();
  visible.sort((a, b) => b.v[2] - a.v[2]);
  for (const { v, p } of visible) {
    const [x, y, k] = project(v), size = p.size * k;
    if (y - size > h) continue;
    if (p.grass) {
      shape(c, [[x-size*.6,y], [x-size,y-size], [x,y-size*.19], [x+size*.12,y-size*.8],
        [x+size*.49,y]], "#4d743968");
      continue;
    }
    if (size > 16) oval(c, x - size * .29, y, size * .51, size * .075, "#173d413d");
    if (p.rock) {
      shape(c, [[x-size, y], [x-size*.6, y-size*.7], [x+size*.2, y-size], [x+size, y]], "#656f69");
      shape(c, [[x-size*.6, y-size*.7], [x+size*.2, y-size], [x+size, y], [x+size*.5, y]], "#b9b499");
    } else {
      c.drawImage(world.pine, x - .25 * size, y - size, .5 * size, size);
    }
  }
  c.fillStyle = gradient(c, horizon - h * .03, horizon + h * .18, "#cce1ce00", "#cce1ce63", "#e1ddbb00");
  c.fillRect(0, 0, w, h);
}

function markers(c, camera, state, time) {
  const { view, polygon, project, focal } = camera;
  const { x, y, radius } = state.target;
  const disk = (r, color) => {
    const points = Array.from({ length: 60 }, (_, i) =>
      view(x + r * Math.cos(i * tau / 60), y + r * Math.sin(i * tau / 60), 1740));
    shape(c, polygon(points), color);
  };
  disk(radius, "#fffce8");
  disk(.9 * radius, "#039e99");
  disk(.52 * radius, "#fffce8");
  disk(.38 * radius, "#f97040");
  disk(.15 * radius, "#fff4b1");
  const mast = view(x + radius, y, 1740);
  if (mast[2] > 7) {
    const base = project(mast);
    shape(c, [base, project(view(x + radius, y, 1747))], null, "#27495a", Math.max(1.5, base[2] * .18));
    const from = state.windFrom * rad;
    const sock = (j, sign) => project(view(x + radius - j * Math.sin(from), y - j * Math.cos(from),
      1747 - .31 * j + .17 * Math.sin(4 * time + j) + sign * (.7 - j * .066)));
    for (let i = 0; i < 5; i++) {
      shape(c, [sock(i,-1),sock(i+1,-1),sock(i+1,1),sock(i,1)], i % 2 ? "#fff6e2" : "#f7642c");
    }
  }

  const next = state.gates.find(g => !g.passed && !g.missed);
  for (let n = state.gates.length - 1; n >= 0; n--) {
    const g = state.gates[n];
    const center = view(g.x, g.y, g.z);
    if (center[2] < .6) continue;
    const ring = Array.from({ length: 73 }, (_, i) =>
      view(g.x + 14 * Math.cos(i * tau / 72), g.y, g.z + 14 * Math.sin(i * tau / 72)));
    if (ring.some(p => p[2] < .6)) continue;
    const points = ring.map(project);
    const size = clamp(1.6 * focal / center[2], 2, 22);
    const color = g.passed ? "#5effbc" : g.missed ? "#e78a67" : next === g ? "#ffb727" : "#ffecab";
    shape(c, points, null, "#133b4799", size * 1.65);
    shape(c, points, null, color, size);
    for (let i = 0; i < 72; i += 9) shape(c, points.slice(i, i + 3), null, "#fff9e2", size);
  }
}

// A panelled canopy and pilot share one bank axis. Raise the fabric from
// behind the running pilot before suspending the harness beneath the wing.
function pilot(c, camera, flight, time) {
  const { view, project, east, north, h } = camera;
  const [x, y, z] = flight.position;
  const inflate = flight.inflation, run = flight.phase === "running", flying = flight.phase === "flying";
  const height = Math.sin(inflate * Math.PI / 2);
  const bank = flight.bankDeg * rad;
  const sin = Math.sin(bank), cos = Math.cos(bank);
  const k = project(view(x, y, z))[2];
  const bob = flying ? .055 * Math.sin(time * 3) : run ? .08 * Math.cos(time * 17) : 0;
  function local(right, ahead, up) {
    const side = right * cos + (up - 4.5) * sin;
    const vertical = 4.5 + (up - 4.5) * cos - right * sin;
    return project(view(x + east * ahead + north * side, y + north * ahead - east * side,
      z + vertical + bob));
  }
  // The shadow follows the slope, below and to the left of the wing.
  const shadow = Array.from({ length: 32 }, (_, i) => {
    const a = i * tau / 32;
    const offset = (z - ground(y) + 8) * -.23;
    const X = x + offset + 5.2 * north * Math.cos(a) + 1.6 * east * Math.sin(a);
    const Y = y - 5.2 * east * Math.cos(a) + 1.6 * north * Math.sin(a);
    return view(X, Y, ground(Y));
  });
  shape(c, camera.polygon(shadow), "#113a3d45");

  function cell(t, chord) {
    const tip = Math.abs(t);
    const crest = 9.7 - 1.85 * t ** 2 - 1.1 * tip ** 8;
    const depth = 1 - .6 * tip ** 4;
    const lift = (.4 + .6 * height) * (crest - depth * chord * 1.94);
    return local(5.85 * t,
      (1.3 - 3.2 * chord) * depth - .9 * t ** 2 - (1 - height) * 5,
      lift * height + (1 - height) * (2.65 - chord));
  }
  c.lineCap = "round";
  c.lineJoin = "round";
  const wire = Math.max(.7, h / 965);
  for (const sign of [-1, 1]) {
    const grip = local(.66 * sign, 0, 1.41 + .33 * height - .42 * Math.max(0, sign * sin));
    for (let i = 0; i < 4; i++) {
      const t = (i + .5) / 4 * sign;
      const end = cell(t, .88);
      const knot = [grip[0] * .38 + end[0] * .62, grip[1] * .38 + end[1] * .62];
      shape(c, [cell(t - .105, 1), knot, cell(t + .105, 1)], null, "#212f45ac", wire);
      shape(c, [knot, grip], null, "#122e42d9", wire);
    }
    shape(c, [grip, local(.35 * sign, 0, .74)], null, "#122839", k * .051);
    shape(c, [local(.32 * sign, 0, 1.32), local(.68 * sign, -.1, 1.18), grip], null, "#004b62", k * .25);
    oval(c, grip[0], grip[1], k * .105, k * .14, "#202735");
    const stride = run ? Math.sin(time * 9) * sign : 0;
    const knee = local(.28 * sign, flying ? .49 : .19 + .37 * stride, flying ? .67 : .43 + .12 * stride);
    const boot = local(.34 * sign, flying ? .46 : -.23 + .51 * stride, flying ? .02 : .12 + .11 * stride);
    shape(c, [local(.2 * sign, 0, .76), knee, boot], null, "#192638", k * .31);
    oval(c, boot[0], boot[1], k * .17, k * .12, "#362c36");
  }
  const harness = (dx, dz) => local(dx, -.22, dz);
  shape(c, [harness(-.36, 1.46), harness(-.46, 1.13), harness(-.45, .68), harness(-.33, .45),
    harness(.33, .45), harness(.45, .68), harness(.46, 1.13), harness(.36, 1.46)], "#132538", "#122131", k * .085);
  shape(c, [harness(-.35, 1.39), harness(-.3, .87), harness(.32,.68), harness(.35,1.39)], "#058496");
  shape(c, [harness(-.34,1.29), harness(.32,.96), harness(.34,1.17), harness(-.35,1.39)], "#ffe4ae");
  const [hx, hy] = local(0, 0, 1.72);
  oval(c, hx, hy, .37*k, .37*k, "#202536");
  oval(c, hx, hy-.06*k, .35*k, .31*k, "#ff752e");
  oval(c, hx+.09*k, hy-.17*k, .19*k, .095*k, "#ffdf88");

  const panels = 34;
  for (let i = 0; i < panels; i++) {
    const a = i * 2 / panels - 1, b = (i + 1) * 2 / panels - 1;
    const arch = (a + b) * .5;
    const shade = Math.abs(arch);
    const panel = (u, v, fill) => shape(c, [cell(a,u), cell(arch,u-.027), cell(b,u),
      cell(b,v),cell(arch,v+.027),cell(a,v)], fill, fill, .65);
    panel(0, 1, shade > .87 ? "#ab252c" : "#dc3d23");
    panel(0, .83, shade > .87 ? "#f45334" : "#ff782e");
    panel(0, .37, shade > .87 ? "#ff8e47" : "#ffae49");
    if (shade < .86) {
      const sweep = t => .09 + .65 * t * t;
      const band = t => sweep(t) + .13 + .22 * Math.abs(t);
      shape(c, [cell(a,sweep(a)), cell(b,sweep(b)), cell(b,band(b)), cell(a,band(a))],
        "#fff3c9", "#fff3c9", .7);
    }
    shape(c, [cell(a,.03), cell(a,.99)], null, "#82202d56", wire);
    shape(c, [cell(a,.99),cell(arch,1.026),cell(b,.99)], null, "#6f1c295e", wire);
  }
}

let world;
export function drawFlight(canvas, state, time) {
  const w = canvas.width, h = canvas.height;
  if (!w || !h) return;
  const c = canvas.getContext("2d");
  const cam = camera(w, h, state.flight);
  world ??= valley();
  c.save();
  c.resetTransform();
  backdrop(c, cam, world.sky);
  terrain(c, cam, world, state.target);
  markers(c, cam, state, time);
  pilot(c, cam, state.flight, time);
  c.restore();
}

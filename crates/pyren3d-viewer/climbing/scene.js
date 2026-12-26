import { slippery } from "./grip.js";

// Local wall coordinates in metres. The observer faces the rock along +Y.
// The backdrop and static geometry are cached separately from the articulated pose.
const point = (x, y, z) => ({ x, y, z });
const add = (a, b) => point(a.x + b.x, a.y + b.y, a.z + b.z);
const scale = (a, k) => point(a.x * k, a.y * k, a.z * k);
const sub = (a, b) => add(a, scale(b, -1));
const mix = (a, b, t) => add(a, scale(sub(b, a), t));
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const length = a => Math.sqrt(dot(a, a));
const unit = a => scale(a, 1 / (length(a) || 1));
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const TAU = Math.PI * 2;

function random(seed) {
  return () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
}

function shape(c, points, fill, stroke, width = 1) {
  c.beginPath();
  for (const p of points) c.lineTo(p.x, p.y);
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

function circle(c, p, radius, fill, stroke, width = 1) {
  c.beginPath();
  c.arc(p.x, p.y, radius, 0, TAU);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke();
  }
}

function gradient(c, from, to, colors) {
  const g = c.createLinearGradient(from.x, from.y, to.x, to.y);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}

function mountain(c, w, h, fraction) {
  const rand = random(8653);
  const sky = gradient(c, { x: 0, y: 0 }, { x: 0, y: h * .54 },
    ["#6baabf", "#f7e9c9", "#ffcb91"]);
  c.fillStyle = sky;
  c.fillRect(0, 0, w, h);

  // Successive ridges have less atmospheric scattering towards the viewer.
  const ranges = [
    ["#93a9b5", "#c5c6c1", "#fbf3e3"], ["#69879d", "#9aa9af", "#e7e9e3"],
    ["#53728a", "#748d97"], ["#325869", "#597674"], ["#1d414e", "#315559"],
  ];
  ranges.forEach(([shade, light, snow], layer) => {
    const n = Math.ceil(w / h * 7);
    const base = h * (.35 + layer * .115 + fraction * .12);
    const ridge = [];
    for (let i = 0; i <= n; i++) {
      const x = w * i / n;
      const y = base + (rand() - .56) * h * .31;
      const prev = ridge.at(-1);
      if (prev) for (let j = 1; j < 11; j++) {
        const t = j / 11;
        ridge.push({ x: prev.x + (x - prev.x) * t, y: prev.y + (y - prev.y) * t + (rand() - .5) * h * .033 });
      }
      ridge.push({ x, y });
    }
    shape(c, [{ x: 0, y: h }, ...ridge, { x: w, y: h }], shade);
    for (let i = 1; i < ridge.length; i++) {
      const a = ridge[i - 1], b = ridge[i];
      const tail = { x: b.x - h * (.04 + .14 * rand()), y: b.y + h * (.08 + .27 * rand()) };
      if (layer < 3 && b.y < a.y) shape(c, [a, b, tail], light);
      if (snow && b.y < base - .025 * h) {
        shape(c, [a, b, { x: b.x - h * rand() * .033, y: b.y + h * rand() * .066 }], snow);
      }
    }
    if (layer >= 3) for (const { x, y } of ridge) {
      const size = h * (.03 + .055 * rand());
      for (let i = 0; i < 3; i++) {
        const half = size * (.085 + .043 * i);
        const baseY = y + size * (.34 * i - .45);
        shape(c, [{ x: x - half, y: baseY }, { x, y: baseY - size * .63 },
          { x: x + half, y: baseY }], shade);
        shape(c, [{ x: x - half, y: baseY }, { x, y: baseY - size * .63 },
          { x: x - half * .35, y: baseY }], light);
      }
    }
  });
  const glow = c.createRadialGradient(0, h * .1, 0, 0, h * .1, h * .74);
  glow.addColorStop(0, "#ffecbcaa");
  glow.addColorStop(1, "#ffecbc00");
  c.fillStyle = glow;
  c.fillRect(0, 0, w, h);
}

// An irregular triangulated spur. The central slab stays close to the route's
// contact plane. Side facets recede into the mountain, away from the player.
export function granite() {
  const rand = random(226);
  const facets = [], seams = [];
  let previous;
  for (let i = 0; i <= 23; i++) {
    const row = [];
    const slant = (rand() - .5) * .46;
    const edge = 1.16 + rand() * .16 - .1 * i / 23;
    for (let j = -5; j <= 5; j++) {
      const side = Math.abs(j) === 5;
      const x = j * edge / 4 + (rand() - .5) * (side ? .24 : .185);
      const z = i * .522 - .45 + slant * x + (rand() - .5) * .28;
      row.push(point(x, side ? .38 + .46 * rand() : (rand() - .42) * .115, z));
    }
    if (previous) for (let j = 1; j < row.length; j++) {
      const a = previous[j - 1], b = previous[j], d = row[j - 1], e = row[j];
      for (const v of rand() < .5 ? [[a, b, d], [d, b, e]] : [[a, b, e], [a, e, d]]) {
        const p = sub(v[1], v[0]), q = sub(v[2], v[0]);
        const normal = unit(point(p.y*q.z - p.z*q.y, p.z*q.x - p.x*q.z, p.x*q.y - p.y*q.x));
        const light = clamp(dot(normal, point(-.7, -.5, .47)) * .45 + rand() * .1 + .21 - .14 * a.x, 0, 1);
        const rgb = [61 + 188 * light, 68 + 152 * light, 80 + 110 * light];
        facets.push({ v, color: 'rgb(' + rgb.join(',') + ')' });
      }
      if (rand() < .16) seams.push([a, b, e]);
      else if (rand() < .11) seams.push([a, d, e]);
    }
    previous = row;
  }
  return { facets, seams };
}

function drawRock(c, project, rock, zoom, eye, h) {
  const rand = random(441);
  for (const { v, color } of rock.facets) {
    if (Math.abs(v[0].z - eye) < h / zoom * .6 + 1) shape(c, v.map(project), color, color, 1.3);
  }
  for (const [a, b, d] of rock.seams) {
    const p = [a, mix(a, b, .34), mix(a, b, .6), b, mix(b, d, .72), d].map(project);
    p[1].y += (rand() - .5) * zoom * .055;
    p[2].x += (rand() - .5) * zoom * .066;
    p[4].x += (rand() - .5) * zoom * .045;
    const w = zoom * (.002 + rand() * .009);
    shape(c, p.map(({ x, y }) => ({ x, y: y + w })), null, "#fffad833", w);
    shape(c, p, null, "#171c293b", w);
  }
  // Thin veins and chips follow the same rock coordinates as the large faces.
  for (let i = 0; i < 1700; i++) {
    const x = rand() * 2.3 - 1.15, z = rand() * 11.6 - .2;
    const size = .003 + Math.pow(rand(), 4) * .038;
    const color = rand() < .5 ? "#131e301c" : "#fffbd71f";
    if (Math.abs(eye - z) * zoom > h / 2 + 15) continue;
    const p = [point(x, 0, z), point(x + size * .22, 0, z + size), point(x + size, 0, z + size * .5)];
    shape(c, p.map(project), color);
  }
}

function ground(c, project, w, h, zoom) {
  const rand = random(981);
  const base = project(point(0, 0, -.035)).y;
  if (base > h + zoom * .6) return;
  const points = [];
  for (let i = 0; i <= 50; i++) {
    points.push({ x: i * w / 50, y: base + zoom * (.04 * rand() - Math.abs(i / 50 - .5) * .6) });
  }
  shape(c, [{ x: 0, y: h }, ...points, { x: w, y: h }],
    gradient(c, { x: 0, y: base - .24 * zoom }, { x: 0, y: base + zoom * .2 }, ["#aeb866", "#657842", "#354442"]));
  for (let i = 0; i < 540; i++) {
    const p = points[Math.floor(rand() * 50)];
    const x = p.x + w * rand() / 50, y = p.y + zoom * rand() * .45;
    const size = zoom * (.035 + .075 * rand());
    const top = { x: x + size * (rand() - .5), y: y - size };
    shape(c, [{ x, y }, top, { x: x + size * .12, y }], rand() < .4 ? "#b3b863" : "#536035");
    if (rand() < .055) circle(c, top, .08 * size, "#ffdf74");
  }
}

export function holdGeometry(h, i) {
  const rand = random(5234 + 149 * i);
  const w = ({ bac: .116, plat: .11, reglette: .083, pince: .058 })[h.kind] || .1;
  const height = ({ bac: .064, plat: .04, reglette: .03, pince: .08 })[h.kind] || .05;
  const angle = (rand() - .5) * .56;
  const front = [], back = [];
  for (let k = 0; k < 8; k++) {
    const a = (.162 + k) * TAU / 8;
    const x = w * Math.cos(a) * (.82 + .25 * rand());
    const z = height * Math.sin(a) + angle * x;
    front.push(point(h.x + x, h.y - .064, h.z + z));
    back.push(point(h.x + x * 1.16 + .022, h.y, h.z + z * 1.34 - .044));
  }
  return { front, back };
}

function hold(c, project, h, i, zoom, wet, snow) {
  const { front, back } = holdGeometry(h, i);
  const face = front.map(project);
  shape(c, back.map(project), "#16162690", "#15182e33", zoom * .03);
  const facets = ["#d9aa73", "#ffe4a8", "#fff3c6", "#f3ca89", "#ae7649", "#805034", "#543932", "#774231"];
  for (let k = 0; k < front.length; k++) {
    const next = (k + 1) % front.length;
    shape(c, [face[k], face[next], project(back[next]), project(back[k])], facets[k], facets[k]);
  }
  const center = project(h);
  for (let k = 0; k < face.length; k++) {
    const next = (k + 1) % face.length;
    shape(c, [face[k], face[next], center], facets[k], facets[k]);
  }
  const lip = face.slice(1, 5);
  if (wet) {
    // Keep the warm underside of each hold legible against the blue-grey wall.
    shape(c, [...lip, center], snow ? "#e5f7ffed" : "#3384b782");
    shape(c, lip, null, "#f5ffff", Math.max(1.5, zoom * (snow ? .017 : .009)));
  } else {
    shape(c, lip, null, "#fff3d4", Math.max(1, zoom * .008));
  }
}

// Two-bone inverse kinematics. The pole steers knees away from the torso and
// elbows back from the wall without moving the selected contact.
function joint(a, b, upper, lower, pole) {
  const d = sub(b, a), n = unit(d);
  const reach = clamp(length(d), Math.abs(upper - lower) + .001, upper + lower);
  const along = (upper * upper - lower * lower + reach * reach) / (2 * reach);
  const bend = unit(sub(pole, scale(n, dot(n, pole))));
  return add(mix(a, b, along / reach), scale(bend, Math.sqrt(Math.max(0, upper * upper - along * along))));
}

export const topRopeAnchor = point(.055, -.21, 11.31);
const jacket = ["#9be5e7", "#269ab3", "#17658a", "#143f59"];
const pants = ["#687d8b", "#384d61", "#263447", "#162035"];
const skin = ["#ffd7af", "#e7a572", "#b6704d", "#883f30"];
const shell = ["#ffda80", "#ff9231", "#ef4c20", "#b53422"];
const boot = ["#60686d", "#2f3842", "#182135", "#111728"];

function climber(c, project, pose, zoom, state, time, height) {
  const projectLocal = (origin, x, y, z) => project(add(origin, point(x, y, z)));
  const hip = pose.hip;
  const breathe = .006 * Math.sin(time * 3);
  const neck = add(hip, point(-.055 * state.shift, .076, .535 + breathe));
  const head = add(neck, point(.012, .04, .135));
  const limbs = [];
  for (const [prefix, sign] of [["l", -1], ["r", 1]]) {
    const shoulder = add(neck, point(sign * .184, -.012, -.047));
    const grip = pose[prefix + "h"];
    const step = pose[prefix + "f"];
    const hand = add(grip, point(0, -.085, .012));
    const ankle = add(step, point(-.041 * sign, -.13, .1));
    const thigh = add(hip, point(.098 * sign, 0, -.02));
    const shake = Math.max(0, state.fatigue[prefix + "h"] - .7) * .06 * Math.sin(time * 39 + sign);
    const elbow = joint(shoulder, hand, .319, .388, point(sign, -.74, -.79));
    elbow.x += shake;
    const knee = joint(thigh, ankle, .43, .43, point(sign, .25, .6));
    limbs.push({ sign, hand, shoulder, elbow, thigh, knee, ankle });
  }

  // Cast shadow onto the contact plane, displaced by the distance to the rock.
  const shadow = p => project(point(p.x - p.y * .53, 0, p.z + p.y * .35));
  c.save();
  c.lineCap = c.lineJoin = "round";
  for (const { shoulder, elbow, hand, thigh, knee, ankle } of limbs) {
    shape(c, [shoulder, elbow, hand].map(shadow), null, "#24203249", zoom * .103);
    shape(c, [hip, thigh, knee, ankle].map(shadow), null, "#24203249", zoom * .137);
  }
  shape(c, [hip, neck].map(shadow), null, "#24203252", zoom * .33);
  circle(c, shadow(head), zoom * .129, "#24203252");

  // Dynamic and belayer strands of the top rope.
  const tie = project(hip), anchor = project(topRopeAnchor);
  const ropeEnd = project(point(1.02, -.51, -.7));
  const line = [tie, anchor, { x: ropeEnd.x, y: Math.max(height, ropeEnd.y) }];
  shape(c, line, null, "#572b20", zoom * .021);
  shape(c, line, null, "#ffaf48", zoom * .012);
  circle(c, anchor, zoom * .044, "#333a43", "#d4dde2", zoom * .014);

  // Tapered cross sections around the bones, shaded from the left.
  function segment(a, b, r1, r2, colors) {
    const p = project(a), q = project(b);
    const angle = Math.atan2(q.y - p.y, q.x - p.x);
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    c.save();
    c.translate(p.x, p.y);
    c.rotate(angle);
    const top = { x: 0, y: -r1 * zoom }, bottom = { x: 0, y: r1 * zoom };
    const g = gradient(c, top, bottom, Math.sin(angle) < Math.cos(angle) * .4 ? colors : [...colors].reverse());
    c.beginPath();
    c.arc(0, 0, r1 * zoom, Math.PI * .5, Math.PI * 1.5);
    c.arc(l, 0, r2 * zoom, Math.PI * 1.5, Math.PI * 2.5);
    c.fillStyle = g;
    c.fill();
    c.restore();
  }

  for (const { thigh, knee, ankle, sign } of limbs) {
    const heel = add(ankle, point(0, -.034, -.04));
    const toe = add(ankle, point(.071 * sign, .09, -.049));
    segment(heel, toe, .049, .045, boot);
    segment(add(heel, point(0, 0, -.027)), add(toe, point(0, 0, -.027)), .018, .018, shell);
    segment(knee, ankle, .066, .035, pants);
    segment(thigh, knee, .094, .061, pants);
    segment(mix(thigh, knee, .4), mix(thigh, knee, .47), .081, .079, boot);
  }
  for (const { shoulder, elbow, hand } of limbs) {
    segment(shoulder, elbow, .069, .05, jacket);
    segment(elbow, hand, .045, .031, skin);
    segment(elbow, mix(elbow, hand, .28), .053, .049, jacket);
    segment(mix(elbow, hand, .22), mix(elbow, hand, .26), .052, .052, boot);
    segment(mix(elbow, hand, .93), hand, .036, .044, skin);
    for (let i = -1; i <= 1; i++) {
      const finger = add(hand, point(i * .021, 0, .034));
      segment(finger, add(finger, point(0, .018, .026)), .0115, .01, skin);
    }
  }
  segment(hip, add(hip, point(0, 0, .1)), .168, .139, pants);
  segment(mix(hip, neck, .36), mix(hip, neck, .81), .136, .187, jacket);
  segment(add(neck, point(0, 0, .008)), head, .071, .095, skin);
  const torso = (x, z) => projectLocal(hip, x - state.shift * .09 * z, -.115, z);
  for (const side of [-1, 1]) {
    shape(c, [torso(side * .155, .47), torso(side * .1, .27), torso(side * .119, .11)], null, "#12384788", zoom * .021);
    shape(c, [torso(side * .108, .24), torso(side * .047, .18), torso(side * .14, .2)], "#12384755");
  }
  shape(c, [torso(-.153, .53), torso(0, .568), torso(.16, .53), torso(.077, .425), torso(-.016, .391), torso(-.116, .437)], "#125b79");
  shape(c, [torso(-.153, .53), torso(0, .496), torso(.16, .53), torso(.077, .442), torso(-.016, .414), torso(-.116, .454)], "#50b6ca");
  // Harness, chalk bag and hardware.
  shape(c, [torso(-.147, .117), torso(0, .097), torso(.15, .12)], null, "#162033", zoom * .052);
  shape(c, [torso(-.147, .115), torso(0, .095), torso(.15, .119)], null, "#f7a43c", zoom * .019);
  for (const x of [.093, .119, -.112]) {
    shape(c, [torso(x, .088), torso(x + .012, .016), torso(x + .035, .031), torso(x, .088)], null, "#cadadc", zoom * .01);
  }
  shape(c, [torso(-.078, .097), torso(.04, .097), torso(.026, -.032), torso(-.067, -.032)], "#d76322", "#492f30", zoom * .007);
  shape(c, [torso(-.079, .098), torso(.044, .098)], null, "#fddc8b", zoom * .019);
  // Hair, helmet and vents.
  segment(head, add(head, point(0, 0, -.03)), .097, .082, boot);
  const helmet = add(head, point(0, 0, .036));
  segment(helmet, add(helmet, point(0, 0, -.009)), .117, .109, shell);
  const rim = (x, z) => projectLocal(helmet, x, -.095, z);
  shape(c, [rim(-.11, -.026), rim(-.08, -.071), rim(.071, -.077), rim(.111, -.03)], null, "#be3d26", zoom * .013);
  for (const side of [-1, 1]) {
    shape(c, [rim(side * .036, .066), rim(side * .048, .014)], null, "#842d24", zoom * .016);
  }
  shape(c, [rim(-.02, -.047), rim(.023, -.047)], null, "#fff3c8", zoom * .016);
  c.restore();
}

function precipitation(c, w, h, id, time) {
  const snow = id === "snowfall";
  if (!snow && id !== "rain" && id !== "downpour") return;
  const rand = random(892);
  const count = clamp(w * h / 11000, 32, 90) * (id === "downpour" ? 2 : 1);
  // A single path per frame. Seeded offsets keep the trajectories continuous.
  c.beginPath();
  for (let i = 0; i < count; i++) {
    const depth = .5 + rand() * .7;
    const fall = time * depth * (snow ? 65 : 660);
    const x = (rand() * w + fall * .17) % w;
    const y = (rand() * h + fall) % h;
    c.moveTo(x, y);
    if (snow) c.arc(x, y, depth * 2, 0, TAU);
    else c.lineTo(x + depth * 2, y + depth * 12);
  }
  if (snow) {
    c.fillStyle = "#f4fcffb0";
    c.fill();
  } else {
    c.lineWidth = 1.2;
    c.strokeStyle = "#dcf6ff72";
    c.stroke();
  }
}

function droplet(c, p, size) {
  const x = p.x + size * .72, y = p.y - size * .72;
  const r = clamp(size * .45, 8, 11);
  circle(c, { x, y }, r, "#092b41", "#abebff", 1.25);
  c.beginPath();
  c.moveTo(x, y - .72 * r);
  c.bezierCurveTo(x + .22 * r, y - .35 * r, x + .85 * r, y + .42 * r, x, y + .59 * r);
  c.bezierCurveTo(x - .85 * r, y + .42 * r, x - .22 * r, y - .35 * r, x, y - .72 * r);
  c.fillStyle = "#8aeaff";
  c.fill();
}

function markers(c, project, state, { limb, targets = [], hint, pointer }, zoom, time) {
  const size = clamp(.13 * zoom, 15, 33);
  for (const h of targets) {
    const p = project(h);
    circle(c, p, size, "#ffb63025", "#332216bc", 4);
    circle(c, p, size, null, "#ffcf5b", 2.4);
  }
  if (hint) {
    const p = project(hint);
    circle(c, p, size + 5, null, "#fffde6", 2);
    circle(c, p, size + 7 + 4 * (1 + Math.sin(time * 4)), null, "#fff2af90", 2);
    circle(c, p, 4, "#ffe277", "#4d2e19", 1.5);
  }
  if (state.surface?.severity) {
    for (const h of targets) if (slippery(state.surface, h)) droplet(c, project(h), size);
  }
  const selected = limb === "hip" ? state.hip : state.contacts[limb];
  if (!selected) return;
  const start = project(selected);
  circle(c, start, size, "#fffce522", "#16384e", 4);
  circle(c, start, size, null, "#ffffed", 2);
  if (pointer && limb !== "hip") {
    c.save();
    c.setLineDash([6, 6]);
    shape(c, [start, pointer], null, "#fffde6", 2);
    c.restore();
    circle(c, pointer, size, "#ffcc442e", "#fffde6", 2);
  }
}

export function createScene(canvas, footer) {
  const c = canvas.getContext("2d", { alpha: false });
  const layer = canvas.ownerDocument.createElement("canvas");
  const bg = layer.getContext("2d", { alpha: false });
  const rock = granite();
  const pose = {};
  const released = {};
  let w, h, zoom, eye, session, lastTime, pixelRatio, floor, surface;

  function project(p) {
    const s = zoom * 5 / (5 + p.y);
    return { x: w / 2 + p.x * s, y: h / 2 - (p.z - eye) * s };
  }

  function draw(state, input = {}) {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2600000 / (width * height)));
    const resized = width !== w || height !== h || ratio !== pixelRatio;
    if (resized) {
      w = width;
      h = height;
      pixelRatio = ratio;
      // Space for the highest reachable hand, the low feet and touch controls.
      zoom = Math.min(w / 2.82, h / 3.62, (h - Math.min(196, h * .33)) / 2.84);
      floor = footer ? Math.min(h, footer.getBoundingClientRect().top - canvas.getBoundingClientRect().top) : h;
      canvas.width = layer.width = Math.round(w * ratio);
      canvas.height = layer.height = Math.round(h * ratio);
      c.setTransform(ratio, 0, 0, ratio, 0, 0);
      bg.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    const now = performance.now() / 1000;
    const time = input.reducedMotion ? 0 : now;
    const reset = session !== state || resized;
    const amount = input.reducedMotion || reset ? 1 : 1 - Math.exp(-19 * (now - lastTime));
    lastTime = now;
    session = state;

    // Keep feet and upper reach in frame. Freeze the camera during a drag so
    // that the selected target remains under the player's finger.
    let goal = state.hip.z + .14;
    // Lower the view just enough to expose optional downward steps above
    // the touch controls. Keep the scale and target sizes unchanged.
    const room = floor - h / 2 - clamp(.13 * zoom, 15, 33) - 4;
    for (const p of input.targets ?? []) {
      goal = Math.min(goal, p.z + room * (5 + p.y) / (5 * zoom));
    }
    const newEye = reset || input.reducedMotion || Math.abs(eye - goal) * zoom < 1 ? goal
      : input.pointer ? eye : eye + amount * (goal - eye);
    if (reset || eye !== newEye || surface !== state.surface) {
      eye = newEye;
      surface = state.surface;
      mountain(bg, w, h, eye / 11);
      drawRock(bg, project, rock, zoom, eye, h);
      ground(bg, project, w, h, zoom);
      const wet = surface?.severity;
      const snow = surface?.id === "snow" || surface?.id === "snowfall";
      if (wet) {
        bg.globalAlpha = .38 + .62 * wet;
        bg.fillStyle = gradient(bg, { x: 0, y: 0 }, { x: w, y: h },
          snow ? ["#e2f5ffbf", "#6b94cc7f", "#14314c99"] : ["#7ab7d980", "#132e55a1", "#061a3099"]);
        bg.fillRect(0, 0, w, h);
        bg.globalAlpha = 1;
      }
      state.route.holds.forEach((p, i) => {
        if (Math.abs(p.z - eye) * zoom < h / 2 + 60) hold(bg, project, p, i, zoom, wet, snow);
      });
    }
    c.drawImage(layer, 0, 0, w, h);
    if (!input.reducedMotion) precipitation(c, w, h, surface?.id, time);
    const goals = { ...state.contacts, hip: state.hip };
    // A successful rest relieves one forearm. Let the hand drop, shake it
    // out and replace it. A new move immediately takes priority.
    for (const arm of ["lh", "rh"]) {
      if (reset || input.reducedMotion || state.status !== "playing") released[arm] = null;
      const rest = released[arm];
      if (!rest || rest.moves !== state.moves) continue;
      const t = (now - rest.now) / .72;
      if (t >= 1) continue;
      const side = arm === "lh" ? -1 : 1;
      const loose = add(state.hip, point(side * .38, -.12, .06 + .085 * Math.sin(t * 25)));
      goals[arm] = mix(state.contacts[arm], loose, Math.min(1, t * 5, (1 - t) * 5));
    }
    if (state.status === "fell") {
      // The rope catches the climber without lowering the feet through the ground.
      goals.hip = add(state.hip, point(0, -.2, -Math.min(.36, Math.max(0, state.hip.z - .72))));
      for (const [side, s] of [["l", -1], ["r", 1]]) {
        goals[side + "h"] = add(goals.hip, point(s * .32, .13, .18));
        goals[side + "f"] = add(goals.hip, point(s * .21, .29, -.61));
      }
    }
    for (const [k, p] of Object.entries(goals)) {
      pose[k] = reset ? p : mix(pose[k], p, amount);
    }
    climber(c, project, pose, zoom, state, time, h);
    if (state.status !== "playing") return;
    markers(c, project, state, input, zoom, time);
  }

  function shakeOut(arm, moves) {
    released[arm] = { now: performance.now() / 1000, moves };
  }

  function destroy() {
    layer.width = layer.height = 0;
    session = null;
  }

  return { draw, project, shakeOut, destroy };
}

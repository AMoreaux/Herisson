import { castShadow } from "./lighting.js";
import { ropeSlack } from "./rope.js";

// The rig lives in the same metre frame as the holds. Articulated pieces are
// drawn in local centimetres, with their length foreshortened by projection.
export const topRopeAnchor = { x: .055, y: -.21, z: 11.31 };

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const offset = (p, x, y, z) => ({ x: p.x + x, y: p.y + y, z: p.z + z });
// Only static contours go in the cache. Build them lazily so the Blender
// exporter can import the anchor in Node without a browser canvas.
const contours = new Map();
function paint(c, contour, fill, stroke, width = .5) {
  if (!contours.has(contour)) contours.set(contour, new Path2D(contour));
  const path = contours.get(contour);
  if (fill) {
    c.fillStyle = fill;
    c.fill(path);
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = width;
    c.stroke(path);
  }
}

function shade(c, width, colors, side = 1) {
  const g = c.createLinearGradient(-side * width, 0, side * width, width * .35);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}

const trim = "#101924";
const alloy = "#c7d7db";

// Orthographic Cycles render, 160 x 108 cm at 10 px/cm. Each crop is
// specified relative to its own pivot in tools/cliff-climber.py. The
// simplified outlines keep contact points visible until the image decodes.
let atlas;
function piece(c, x, y, left, top, width, height, fallback, fill) {
  if (!atlas) {
    atlas = new Image();
    atlas.src = "assets/climbing/climber.webp";
  }
  if (!atlas.naturalWidth) {
    paint(c, fallback, fill, "#19263778");
    return;
  }
  c.drawImage(atlas, (x - left) * 10, (y - top) * 10, width * 10, height * 10, -left, -top, width, height);
}

const thigh = [56, 8, 11, 8, 22, 57, "M-8 -4H8L6 45H-6Z", "#30445a"];
const calf = [77, 8, 9, 8, 18, 54, "M-6 -4H6L4 42H-4Z", "#30445a"];
const sleeve = [96, 8, 9, 8, 18, 46, "M-6 -4H6L4 35H-4Z", "#137181"];
const forearm = [112, 8, 7, 8, 14, 42, "M-5 -3H5L3 29H-3Z", "#be805b"];

function bone(c, a, b, length, sign, part) {
  const dx = b.x - a.x, dy = b.y - a.y;
  c.save();
  c.translate(a.x, a.y);
  c.rotate(Math.atan2(-dx, dy));
  c.scale(sign, Math.max(.12, Math.hypot(dx, dy) / length));
  piece(c, ...part);
  c.restore();
}

function shoe(c, p, sign, roll, precision) {
  c.save();
  c.translate(p.x, p.y);
  c.rotate(roll);
  c.scale(sign, 1);
  piece(c, 147, precision ? 101 : 81, 15, 17, 22, 21, "M-11 -13L-4 -14L4 0L-11 2Z", trim);
  c.restore();
}

function hand(c, p, wrist, sign, kind) {
  c.save();
  c.translate(p.x, p.y);
  c.rotate(Math.atan2(p.x - wrist.x, wrist.y - p.y));
  c.scale(sign, 1);
  const y = kind === "pince" ? 30 : kind === "plat" ? 52 : 8;
  piece(c, 145, y, 10, 8, 20, 20, "M-4 -4H4L3 9H-3Z", "#c78964");
  c.restore();
}

function torso(c, p, neck, tilt) {
  c.save();
  c.translate(p.x, p.y);
  c.transform(1, -tilt, (p.x - neck.x) / 54, (p.y - neck.y) / 54, 0, 0);
  piece(c, 22, 58, 22, 58, 44, 71, "M-17 8L-19 -48Q0 -62 19 -48L17 8Z", "#137181");
  c.restore();
}

function harness(c, p, angle) {
  c.save();
  c.translate(p.x, p.y);
  c.rotate(angle);
  piece(c, 23, 89, 23, 16, 46, 31, "M-17 -12Q0 -8 17 -12L17 -5Q0 0 -17 -5Z", trim);
  c.restore();
}

function nape(c, collar, head) {
  c.save();
  c.translate(collar.x, collar.y);
  c.rotate(Math.atan2(head.x - collar.x, collar.y - head.y));
  // The head and the jacket turn independently. Only the skin between
  // the hairline and collar is exposed, shaded by the back of the helmet.
  paint(c, "M-7 3Q-4 -5 -6 -13L6 -13Q4 -5 7 3Z",
    shade(c, 6, ["#bf835e", "#a46345", "#713f30"]));
  const shadeTop = c.createLinearGradient(0,-11,0,1);
  shadeTop.addColorStop(0, "#261725b8");
  shadeTop.addColorStop(1, "#361c1700");
  paint(c, "M-7 3Q-4 -5 -6 -13L6 -13Q4 -5 7 3Z", shadeTop);
  c.restore();
}

let views;
function helmet(c, p, look, lamp) {
  if (!views) {
    views = new Image();
    views.src = "assets/climbing/head.webp";
  }
  c.save();
  c.translate(p.x, p.y);
  c.rotate(look * .115);
  if (views.naturalWidth) {
    // Thirteen Blender views from -0.6 to +0.6 radians, rear view at 6.
    const index = Math.round(6 - 6 * clamp(look, -1, 1));
    c.drawImage(views, 224 * index, 0, 224, 224, -14, -14, 28, 28);
  } else {
    piece(c, 63, 78, 13, 15, 26, 24.3,
      "M-10 2Q-10 -12 0 -12Q11 -12 10 2Q9 6 0 6Q-8 6 -10 2Z", "#ef6e19");
  }
  if (lamp) {
    paint(c, "M-10 0Q0 3 10 0", null, "#121e29", 2);
    paint(c, "M-2 1L2 1", null, "#e5d7af", 1.4);
  }
  c.restore();
}

// Same metre frame for both renderers. The bolt is at the top of the
// dogbone. The lower basket and the front harness loop carry the line.
export const ropePass = a => ({ x: a.x, y: -.07, z: a.z - .16 });
const tieAt = hip => offset(hip, 0, .107, .052);
const span = (a, b) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
export const ropeSteps = 24;

// Invert the catenary by arc length. L² - dz² = (2a sinh(run/2a))².
// Keep the lowest point as a vertex even when it is close to one end.
// An unweighted lead has a little spare line. During a fall its length
// comes from the solver, in the local wall frame rather than world depth.
export function ropeCurve(start, end, { route, rope } = {}, lead = true) {
  const d = span(start, end);
  const spare = !lead ? .014 * Math.min(1, d) : rope ? ropeSlack(route, rope) : .14;
  const slack = spare / (1 + ((rope?.tension ?? 0) / 22) ** 2);
  const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z;
  const length = d + slack;
  const run = Math.max(.00001, Math.hypot(dx, dy));
  const result = [start];
  if (slack < .00025) {
    for (let i = 1; i < ropeSteps; i++) {
      const t = i / ropeSteps;
      result.push(offset(start, t * dx, t * dy, t * dz));
    }
  } else {
    const ratio = Math.sqrt((length - dz) * (length + dz)) / run;
    let lo = 0, hi = 20;
    for (let i = 0; i < 22; i++) {
      const q = (lo + hi) / 2;
      if (Math.sinh(q) > ratio * q) hi = q;
      else lo = q;
    }
    const a = run / (hi + lo), u = Math.atanh(dz / length) - run / (2 * a);
    const origin = a * Math.sinh(u), base = Math.hypot(a, origin);
    const bottom = clamp(-origin, 0, length);
    const left = Math.sqrt(bottom), right = Math.sqrt(length - bottom);
    const split = clamp(Math.round(ropeSteps * left / (left + right)),
      bottom > 0 ? 1 : 0, bottom < length ? ropeSteps - 1 : ropeSteps);
    // For a near vertical bight, separate the two strands by a few mm.
    const bow = Math.min(.013, slack * .14) * clamp(1 - run / .1, 0, 1);
    for (let i = 1; i < ropeSteps; i++) {
      const s = i <= split ? bottom * (1 - (1 - i / split) ** 2)
        : bottom + (length - bottom) * ((i - split) / (ropeSteps - split)) ** 2;
      const t = a * (Math.asinh((origin + s) / a) - u) / run;
      result.push(offset(start, t * dx + bow * Math.sin(s * Math.PI / length),
        t * dy, Math.hypot(a, origin + s) - base));
    }
  }
  result.push(end);
  return result;
}

function strokeRope(c) {
  for (const [width, color] of [[1.63, "#49251d"], [1.18, "#fc842a"], [.44, "#ffe4a1"]]) {
    if (width < 1) c.setLineDash([.86, 1.48]);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  c.setLineDash([]);
}

function rope(c, view, hip, height) {
  const tie = tieAt(hip), anchor = view(topRopeAnchor);
  const end = view({ x: 1.02, y: -.51, z: -.7 });
  c.beginPath();
  for (const p of ropeCurve(tie, topRopeAnchor, undefined, false)) {
    const q = view(p);
    if (p === tie) c.moveTo(q.x, q.y);
    else c.lineTo(q.x, q.y);
  }
  c.lineTo(end.x, Math.max(height, end.y));
  strokeRope(c);
  c.save();
  c.translate(anchor.x, anchor.y);
  paint(c, "M-3 -6L-2 -10L2 -10L3 -6L2 -2L-2 -2Z", trim, alloy);
  paint(c, "M-3 -3A3 3 0 1 1 3 -3A3 3 0 1 1 -3 -3", null, trim, 2);
  paint(c, "M-3 -3A3 3 0 1 1 3 -3A3 3 0 1 1 -3 -3", null, alloy, 1);
  c.restore();
}

const packs = new Map();
function pack(c, p, angle = 0, scale = 1, light = false) {
  if (!packs.has(light)) {
    const img = new Image();
    img.src = light ? "assets/climbing/pack-light.webp" : "assets/climbing/pack.webp";
    packs.set(light, img);
  }
  const image = packs.get(light);
  c.save();
  c.translate(p.x, p.y);
  c.rotate(angle);
  c.scale(scale, scale);
  paint(c, "M-14 -14Q-15 -18 13 -15L21 -11L21 23Q12 30 -9 26Z", "#13182764");
  if (image.naturalWidth) {
    c.drawImage(image, -22, -30, 44, 56);
    c.restore();
    return;
  }
  paint(c, "M-15 -15L-12 -20Q1 -26 13 -20L16 -14L16 18Q15 25 0 24Q-16 25 -16 18Z",
    shade(c, 16, ["#ffb052", "#de5425", "#b43120", "#651f20"]), trim, 1);
  paint(c, "M-16 13Q0 17 16 13L16 20Q13 24 0 24Q-16 24 -16 19ZM-16 -5L-9 -3L-9 13L-16 10ZM16 -5L10 -3L10 13L16 11Z", trim);
  paint(c, "M-12 -9L-4 -1L-10 5L-3 3L-9 11L7 9L10 3L6 -3L5 -12Z", "#fc8a3c78");
  paint(c, "M-16 -18Q-22 -22 -17 -28L16 -28Q22 -28 18 -18Z",
    shade(c, 18, ["#f3db9d", "#d69f4d", "#9d5631"]), trim, .85);
  paint(c, "M-15 -16Q0 -11 15 -16M-10 -28L-9 -7M9 -28L8 -7M-14 3L-9 5M15 5L9 6", null, trim, 2.4);
  paint(c, "M-10 -27L-10 -21M8 -27L8 -21M-11 -9L-7 -9M6 -9L10 -9", null, alloy, 1.15);
  paint(c, "M-4 -5L0 -9L4 -5M1 -8L4 -9L6 -5", null, "#ffedca", 1.1);
  c.restore();
}

let quickdrawImage;
function quickdraw(c, p, basket, clipped) {
  if (!quickdrawImage) {
    quickdrawImage = new Image();
    quickdrawImage.src = "assets/climbing/quickdraw.webp";
  }
  c.save();
  c.translate(p.x, p.y);
  c.transform(1, 0, (basket.x - p.x) / 16, (basket.y - p.y) / 16, 0, 0);
  if (quickdrawImage.naturalWidth) {
    // Same centimetre frame as thread(). Keep the gate in front of the rope.
    c.shadowColor = "#100d0b99";
    c.shadowOffsetX = 2;
    c.shadowOffsetY = 3;
    c.shadowBlur = 3;
    c.drawImage(quickdrawImage, -3.5, -2, 7, 21);
    c.restore();
    if (clipped) {
      c.beginPath();
      c.moveTo(basket.x - .2, basket.y + .4);
      c.lineTo(basket.x + .2, basket.y - .4);
      strokeRope(c);
    }
    return;
  }
  paint(c, "M-4 -3L8 -2L8 16L4 22L-2 19Z", "#100e1380");
  paint(c, "M-5 -3L-2 -5L5 -3L4 4L-2 6L-5 3Z",
    shade(c, 5, ["#fbebc5", "#afc3cf", "#4e6071"]), trim, .9);
  paint(c, "M-2 -1L0 -3L2 -1L1 1L-2 1Z", trim);
  paint(c, "M-2 4Q0 0 2 4L1 10L-2 10Z", "#324051", trim, 1);
  paint(c, "M0 4L0 10", null, "#97a9ad", 1);
  const gate = "M-3 13L-3 11Q-2 7 1 9L5 16Q5 20 -2 19Q-5 18 -3 13Z";
  paint(c, gate, null, trim, 3.2);
  paint(c, gate, null, "#ffbc49", 1.6);
  paint(c, "M2 11L5 16", null, alloy, 1.4);
  c.restore();
}

function ledge(c, support, p, time) {
  c.save();
  c.translate(p.x, p.y);
  // A pair of load-bearing triangles suspends the rigid aluminium frame.
  function straps(w, y, color, width) {
    if (!support) return;
    c.beginPath();
    c.moveTo(-w, y);
    c.lineTo(support.x - p.x, support.y - p.y + 4);
    c.lineTo(w, y);
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  straps(89, -12, trim, 2.6);
  paint(c, "M-87 -13L88 -13L99 4L-99 4Z", "#567387", trim, 1);
  paint(c, "M-98 5L98 5L100 12Q0 23 -100 12Z", "#10182762");
  // Sleeping bag, hood and profile. Respiration changes the chest contour.
  c.save();
  const facing = support && support.x > p.x ? -1 : 1;
  c.scale(facing, 1 + .014 * Math.sin(time * 2));
  paint(c, "M-86 -4Q-95 -29 -77 -32Q-55 -35 -53 -21Q-35 -37 2 -31L37 -32Q45 -33 57 -24L78 -22Q89 -20 81 -5Q60 3 -77 0Z",
    shade(c, 82, ["#245768", "#218991", "#26808d", "#113b58"]), trim, 1.2);
  paint(c, "M-68 -12Q-77 -20 -69 -26L-62 -25L-58 -30L-55 -25L-49 -22L-51 -12Z", "#f0ac73", "#622a20");
  paint(c, "M-64 -22L-61 -21M-55 -22L-53 -22", null, "#562d24", 1.2);
  paint(c, "M-67 -12Q-77 -20 -69 -26M-48 -24Q-38 -19 -44 -4M-24 -30Q-15 -21 -20 -5M2 -30Q9 -22 5 -6M29 -30Q36 -28 32 -6M57 -23L56 -6", null, "#0b324c", 1.6);
  paint(c, "M-40 -25Q-12 -35 7 -26L32 -29M36 -28L47 -26L54 -20", null, "#89d1c5", 1.6);
  c.restore();
  pack(c, { x: facing * 70, y: -8 }, Math.PI / 2, .64);
  paint(c, "M-99 2L99 2", null, trim, 6);
  paint(c, "M-99 1L99 1", null, alloy, 2.3);
  straps(97, 2, trim, 3);
  straps(97, 2, "#f29e43", 1.4);
  c.restore();
}

// Anchors are sorted by elevation. Find the visible strip and one clipped
// neighbour on either side, retaining the line across an empty stretch.
function lead(c, view, hip, height, state, time, tie) {
  const anchors = state.anchors ?? [];
  function firstAbove(y) {
    let lo = 0, hi = anchors.length;
    while (lo < hi) {
      const i = (lo + hi) >> 1;
      if (view(anchors[i]).y > y) lo = i + 1;
      else hi = i;
    }
    return lo;
  }
  const first = firstAbove(height + 30), last = firstAbove(-30);
  const belt = view(hip);
  let from = { x: -.31, y: -.84, z: .02 }, support;
  // Clip before stroking the sheath. A single section can end hundreds
  // of metres below the camera on El Capitan.
  function strand(to, active = false) {
    let p, drawing = false;
    for (const point of ropeCurve(from, to, state, active)) {
      const q = view(point);
      if (p && Math.min(p.y, q.y) < height + 10 && Math.max(p.y, q.y) > -10) {
        const a = clamp(p.y, -10, height + 10), b = clamp(q.y, -10, height + 10);
        const slope = q.y === p.y ? 0 : (q.x - p.x) / (q.y - p.y);
        if (!drawing) c.moveTo(p.x + (a - p.y) * slope, a);
        c.lineTo(q.x + (b - q.y) * slope, b);
        drawing = b === q.y;
      } else drawing = false;
      p = q;
    }
    from = to;
  }
  function thread(i) {
    const a = anchors[i];
    strand(ropePass(a));
    if (state.sleeping && Math.hypot(a.x - hip.x, a.z - hip.z - .26) <= 1.02) support = view(a);
  }
  c.beginPath();
  const ground = view(from);
  if (ground.y < height) {
    const { x, y } = ground;
    c.moveTo(x, y);
    c.bezierCurveTo(x + 51, y + 3, x - 30, y + 9, x, y);
    c.bezierCurveTo(x + 34, y - 5, x + 20, y + 12, x - 2, y + 2);
    c.bezierCurveTo(x - 16, y - 3, x - 13, y + 8, x + 22, y + 7);
  }
  let below = first - 1, above = last;
  while (below >= 0 && !anchors[below].clipped) below--;
  while (above < anchors.length && !anchors[above].clipped) above++;
  if (below >= 0) thread(below);
  for (let i = first; i < last; i++) if (anchors[i].clipped) thread(i);
  if (above < anchors.length) thread(above);
  // A bivouac can also take place on the ground or on a natural ledge.
  let bed;
  if (state.sleeping) {
    const feet = Math.min(state.contacts.lf.z, state.contacts.rf.z);
    const center = view({ x: 0, y: -.10, z: feet < .51 ? .025 : feet });
    bed = { x: clamp(belt.x, 101, center.x * 2 - 101), y: support ? Math.max(belt.y + 16, support.y + 56) : center.y };
    if (support) {
      const p = view(from);
      c.moveTo(p.x, p.y);
      c.lineTo(bed.x, bed.y - 12);
    }
  } else {
    // When several draws are above the viewport, the return strand starts
    // at the highest clipped one, beyond the first visible neighbour.
    if (state.rope) from = state.rope.anchor;
    else if (above < anchors.length) from = ropePass(anchors.findLast(a => a.clipped));
    strand(tie ?? tieAt(hip), true);
  }
  strokeRope(c);
  if (state.bag && !state.sleeping) {
    const p = view(state.bag);
    if (p.y > -35 && p.y < height + 35) {
      if (state.bag.z > .3) {
        c.save();
        c.translate(p.x, p.y);
        paint(c, "M-9 -24L0 -35L7 -27", null, trim, 2);
        paint(c, "M-3 -35Q0 -41 2 -36L1 -32L-2 -32Z", null, alloy, 1.5);
        c.restore();
      }
      pack(c, p, -.08, 1, state.gear.sleep === "none");
    }
  }
  for (let i = first; i < last; i++) {
    const anchor = anchors[i];
    quickdraw(c, view(anchor), view(ropePass(anchor)), anchor.clipped);
  }
  if (bed) ledge(c, support, bed, time);
}

export function climber(c, project, rig, zoom, state, time, height, light) {
  const { pose: {hip}, neck, head, tilt, pelvis, packAngle, look, fold, limbs } = rig;
  const cm = zoom / 100;
  const view = p => {
    const { x, y } = project(p);
    return { x: x / cm, y: y / cm };
  };
  c.save();
  c.scale(cm, cm);
  c.lineCap = c.lineJoin = "round";
  if (state.route.big && state.sleeping) {
    lead(c, view, hip, height / cm, state, time, rig.tieIn);
    c.restore();
    return;
  }
  castShadow(c, view, rig, light, state.bag === null);
  if (state.route.big) lead(c, view, hip, height / cm, state, time, rig.tieIn);
  else rope(c, view, hip, height / cm);
  for (const { s, root, knee, ankle, toe, roll } of limbs) {
    bone(c, view(knee), view(ankle), 42, s, calf);
    shoe(c, view(toe), s, roll, state.gear?.shoes === "precision");
    bone(c, view(root), view(knee), 42, s, thigh);
  }
  for (const { s, shoulder, elbow, hold, grip, pull, lead } of limbs) {
    const palm = view(grip), bend = view(elbow);
    const angle = Math.atan2(bend.x - palm.x + lead * Math.sin(pull), bend.y - palm.y + lead * Math.cos(pull));
    const wrist = { x: palm.x + 7 * Math.sin(angle), y: palm.y + 7 * Math.cos(angle) };
    bone(c, bend, wrist, 28, s, forearm);
    hand(c, palm, wrist, s, hold.kind);
    bone(c, view(shoulder), bend, 32, s, sleeve);
  }
  nape(c, view(neck), view(head));
  torso(c, view(hip), view(neck), tilt);
  if (state.route.big && state.bag === null) {
    const waist = view(hip), collar = view(neck);
    const back = { x: (waist.x + collar.x) / 2, y: (waist.y + collar.y) / 2 + .75 };
    pack(c, back, packAngle, .82 - .05 * fold, state.gear.sleep === "none");
  }
  harness(c, view(hip), pelvis);
  helmet(c, view(head), look, state.gear?.lamp);
  c.restore();
}

// Fixed seeds keep fissures, snow gullies and mineral inclusions in place
// as the camera rises. Only the backdrop and visible strips are rasterised.
const point = (x, y, z) => ({ x, y, z });
const clamp = x => Math.max(0, Math.min(1, x));

function random(seed) {
  return () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
}

function layer(c, width, height) {
  const canvas = c.canvas.ownerDocument.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d");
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

function gradient(c, from, to, colors) {
  const g = c.createLinearGradient(from.x, from.y, to.x, to.y);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}

const rng = random(211);
const values = Float32Array.from({ length: 65536 }, () => rng() - .5);
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  const a = i & 255, b = (i + 1) & 255;
  const u = (j & 255) * 256, v = ((j + 1) & 255) * 256;
  const f = x - i, g = y - j;
  return (values[u + a] * (1 - f) + values[u + b] * f) * (1 - g)
    + (values[v + a] * (1 - f) + values[v + b] * f) * g;
}

// Several ridges overlap in the valley. The snowline descends further on
// shady faces, with streaks tracing the same slope as the rock below.
function panorama(c) {
  const w = 1152, h = 720;
  const bg = layer(c, w, h);
  const image = bg.createImageData(w, h);
  const pixels = image.data;
  const rand = random(289);
  const ranges = [
    [288, 118, 144, 164, 183], [345, 124, 92, 123, 151],
    [409, 102, 62, 100, 124], [473, 90, 33, 75, 88], [561, 87, 18, 54, 60],
  ].map(([base, amplitude, r, g, b], level) => {
    const ridge = new Float32Array(w + 480);
    for (let i = 0; i < ridge.length; i++) {
      let sum = 0;
      for (let s = 128; s > 1; s /= 2) sum += noise(i / s, 33 * level + 9 + s) * s ** .84;
      ridge[i] = base - sum * amplitude / 59 + 50 * Math.sin(i / 171 + level * 2);
    }
    return { ridge, r, g, b };
  });
  for (let x = 0; x < w; x++) {
    let edge = h;
    for (let level = ranges.length - 1; level >= 0; level--) {
      const { ridge, r, g, b } = ranges[level];
      const j = x + 135;
      const trees = level > 2 ? 3 * (level - 2) * (1 + rand() + noise(x / 7, level)) : 0;
      const top = Math.floor(ridge[j] - trees);
      for (let y = top; y < edge; y++) {
        const depth = y - top;
        const texture = .7 * noise(x / 16, y / 10) + .36 * noise(x / 5, y / 4) + .4 * (rand() - .5);
        const warp = noise(x / 58, y / 80) * 39 + noise(x / 12, y / 21) * 10 + texture * 9;
        const k = Math.floor(j + warp + .22 * depth);
        const sun = clamp(.43 + (ridge[k - 12] - ridge[k + 12]) * .019 + (ridge[k - 2] - ridge[k + 2]) * .038 + texture);
        const mist = clamp(depth / 158);
        const snow = level < 2 && y < 321 - depth * .51 + texture * 79 - sun * 50;
        const light = sun * (level < 3 ? 43 : 14) + texture * 21 + mist * 54;
        const i = (w * y + x) * 4;
        pixels[i] = snow ? 189 + light : r + light;
        pixels[i + 1] = snow ? 207 + light * .72 : g + light * .83;
        pixels[i + 2] = snow ? 221 + light * .39 : b + light * .55;
        pixels[i + 3] = 255;
      }
      edge = Math.min(edge, top);
    }
    for (let y = 0; y < edge; y++) {
      const t = clamp(y / 350);
      const clouds = clamp(3 * noise(x / 127, y / 22) + noise(x / 41, y / 12) + .4 * noise(x / 14, y / 5) - .7);
      const light = (1 - t) * (35 * clouds + 72 * (1 - x / w)) + rand() * 2;
      const i = (w * y + x) * 4;
      pixels[i] = 60 + t * 199 + light;
      pixels[i + 1] = 129 + t * 102 + light * .84;
      pixels[i + 2] = 171 + t * 46 + light * .55;
      pixels[i + 3] = 255;
    }
  }
  bg.putImageData(image, 0, 0);
  // A fringe of individual firs breaks up the near ridge.
  for (let n = 0; n < 370; n++) {
    const x = rand() * w;
    const y = ranges.at(-1).ridge[Math.floor(x) + 135] + 14;
    const size = 14 + rand() ** 2 * 51;
    const color = rand() < .5 ? "#193e43e0" : "#244749d9";
    for (let i = 0; i < 13; i++) {
      const row = y - size * (1 - i / 15);
      const width = size * (.017 + i * .009) * (.59 + rand() * .75);
      shape(bg, [{ x, y: row }, { x: x + width, y: row + .14 * size },
        { x, y: row + .12 * size }, { x: x - width, y: row + .16 * size }], color);
    }
  }
  return bg.canvas;
}

// Keep the procedural scenery available while the Cycles renders load, and
// as a fallback if the player only has a partial offline installation.
const skies = new WeakMap();
const plates = {};
export function loadScenery() {
  if (plates.sky) return;
  for (const [name, src] of [["sky", "assets/climbing/valley.webp"], ["wall", "assets/climbing/granite.webp"]]) {
    const image = new Image();
    plates[name] = image;
    image.src = src;
  }
}
export const sceneryVersion = () => (plates.sky?.naturalWidth || 0) + (plates.wall?.naturalWidth || 0);
export function mountain(c, w, h, fraction) {
  const sky = plates.sky?.naturalWidth ? plates.sky : null;
  if (!sky && !skies.has(c)) skies.set(c, panorama(c));
  const width = Math.max(h * 1.6, w);
  c.drawImage(sky ?? skies.get(c), (w - width) / 2, h * (clamp(fraction) * .08 - .09), width, h * 1.1);
}

// The mesh is shared with the Blender exporter. Its outer vertices form
// the silhouette, the central contacts sit close to the Y=0 plane.
export function granite() {
  const rand = random(226);
  const facets = [], left = [], right = [];
  let previous, first;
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
        facets.push({ v });
      }
    }
    first ??= row;
    left.push(row[0]);
    right.push(row.at(-1));
    previous = row;
  }
  const rim = [...first, ...right.slice(1, -1), ...previous.reverse(), ...left.slice(1, -1).reverse()];
  return { facets, rim, strips: new Map() };
}

// Derive a normal from the previous pixel and row of the warped height map.
// Each strip includes the row above it so independent strips shade seamlessly.
const density = 184;
const stripWidth = 3.4, stripHeight = 1;
function rockStrip(c, band) {
  const w = Math.round(stripWidth * density), h = stripHeight * density;
  const bg = layer(c, w, h);
  const image = bg.createImageData(w, h);
  const relief = new Float32Array(w + 1);
  const rand = random(band + 271);
  for (let y = 0; y <= h; y++) {
    const z = y + band * h;
    for (let x = 0; x <= w; x++) {
      const warp = noise(x / 63, z / 53) * 16 + noise(x / 15, z / 22) * 5 + noise(x / 6, z / 7) * 2;
      const u = x + z * .24 + warp, v = z - x * .26 + warp;
      const granite = noise(u / 73, v / 140) + .44 * noise(u / 49, v / 39);
      const split = Math.abs(noise(u / 135, v / 198));
      const groove = Math.abs(noise(u / 118, v / 46));
      const grain = .43 * noise(u / 30, v / 17) + .29 * noise(u / 11, v / 21)
        + .18 * noise(x / 7, z / 6) + .08 * noise(x / 3, z / 2);
      const crack = clamp((.014 - split) * 90);
      const fissure = clamp((.014 - groove) * 72);
      const shade = granite * 78 + grain * 112 - 50 * crack - 26 * fissure + (rand() - .5) * 48;
      const above = relief[x];
      relief[x] = granite * 23 + grain * 8 - crack * 4 - fissure * 2;
      if (!x || !y) continue;
      const normal = (relief[x - 1] - relief[x]) * .52 + (above - relief[x]) * .75;
      const sun = normal / Math.sqrt(1 + normal * normal) * 71;
      const light = shade - sun;
      const i = ((y - 1) * w + x - 1) * 4;
      image.data[i] = 159 + light;
      image.data[i + 1] = 150 + light * .9;
      image.data[i + 2] = 139 + light * .7;
      image.data[i + 3] = 255;
    }
  }
  bg.putImageData(image, 0, 0);
  return bg.canvas;
}

// The long routes only materialise the outline and texture near the camera.
function cliffRim(top, eye, span) {
  const left = [], right = [];
  const start = Math.max(-2, Math.floor((eye - span) * 3) - 2);
  const end = Math.min(top * 3 + 1, Math.ceil((eye + span) * 3) + 2);
  for (let i = start; i <= end; i++) {
    const z = i / 3;
    for (const sign of [-1, 1]) {
      const x = sign * (1.45 + .14 * Math.sin(z * 1.4 + sign) + .09 * Math.sin(i * 5.4 * sign));
      (sign < 0 ? left : right).push(point(x, .12, z));
    }
  }
  return [...left, ...right.reverse()];
}

export function drawRock(c, project, rock, zoom, eye, h, route, scan) {
  const origin = project(point(-stripWidth / 2, 0, 0));
  const width = stripWidth * zoom, height = stripHeight * zoom;
  const first = Math.max(-route.top - 1, Math.floor((-h / (2 * zoom) - eye) / stripHeight));
  if (rock.strips.size > 12) {
    for (const key of rock.strips.keys()) if (Math.abs(key + eye) > 5) rock.strips.delete(key);
  }
  function face(x, w, offset = 0) {
    if (plates.wall?.naturalWidth) {
      const start = origin.y + (offset + route.difficulty * 5) * zoom;
      const period = 12 * zoom;
      for (let y = start % period - period; y < h; y += period) {
        c.drawImage(plates.wall, x, y, w, period + .5);
      }
      return;
    }
    for (let band = first; band < Math.min(1, (h - origin.y) / height); band++) {
      if (!rock.strips.has(band)) rock.strips.set(band, rockStrip(c, band));
      c.drawImage(rock.strips.get(band), x, origin.y + band * height, w, height + 1);
    }
  }
  // The spur opens onto the valley on one side. In the dihedral the
  // opposite face rises on the right, and the high wall fills both sides.
  if (!scan && route.big && origin.x + zoom * .6 > 0) {
    const mid = origin.x + width / 2;
    for (const side of route.id === "neve" ? [-1, 1] : [route.id === "ombree" ? 1 : -1]) {
      c.save();
      c.translate(mid, 0);
      c.scale(side, 1);
      const top = project(point(0, 0, route.top)).y;
      const edge = [{ x: zoom, y: top }];
      for (let i = 1; i <= 20; i++) {
        edge.push({ x: (1 + i * .38) * zoom, y: top + zoom * (.25 * i + noise(i, side) * .54) });
      }
      shape(c, [...edge, { x: mid, y: h }, { x: zoom, y: h }], "#35313a");
      c.clip();
      const start = zoom * .78;
      face(start, Math.max(mid - start, width * (side < 0 ? 1.32 : 1.11)), side * 4);
      const shade = gradient(c, point(zoom * 1.12, 0), point(zoom * 3.92, 0),
        ["#0f1421f7", "#201d28b8", "#35303952", "#0f17276e", "#534a4447", "#222839aa"]);
      c.fillStyle = shade;
      c.fillRect(0, 0, mid, h);
      c.restore();
    }
  }
  c.save();
  if (scan && route.id !== "elcap") {
    // Keep an unlit mineral background behind gaps in the survey. Only
    // the measured foreground contains holds.
    const mid = origin.x + width / 2;
    const { width: metres, height, line } = route.scan;
    c.fillStyle = "#272327";
    c.fillRect(0, 0, 2 * mid, h);
    c.globalAlpha = .3;
    face(0, mid * 2);
    c.globalAlpha = 1;
    c.drawImage(scan, mid - metres * zoom / 2, origin.y - line[0][1] * height * zoom,
      metres * zoom, height * zoom);
    // Let the foot of the surveyed patch disappear into shadow outside
    // the climbable domain. Preserve the actual colours at every contact.
    const bottom = origin.y + (1 - line[0][1]) * height * zoom;
    if (bottom < h + zoom * .6) {
      const shade = c.createLinearGradient(0, origin.y, 0, bottom);
      shade.addColorStop(0, "#1a181500");
      shade.addColorStop(.64, "#1a1815bf");
      shade.addColorStop(1, "#1a1815");
      c.fillStyle = shade;
      c.fillRect(0, origin.y, 2 * mid, h - origin.y);
    }
    c.restore();
    return;
  }
  if (scan) {
    // At arm's length the metre-scale scan gives the shape and shade,
    // while the seamless granite supplies grain below scanner resolution.
    const mid = origin.x + width / 2;
    const top = origin.y - route.top * zoom;
    c.beginPath();
    c.rect(0, top, mid * 2, route.top * zoom);
    c.clip();
    c.drawImage(scan, mid - 12 * zoom, top, 24 * zoom, route.top * zoom);
    c.globalCompositeOperation = "soft-light";
    face(0, mid * 2);
    c.globalCompositeOperation = "source-over";
  } else {
    const rim = route.big ? cliffRim(route.top, eye, h / zoom) : rock.rim;
    shape(c, rim.map(project), "#655e59");
    c.clip();
    face(origin.x, width);
  }
  const light = c.createLinearGradient(origin.x, 0, origin.x + width, 0);
  light.addColorStop(0, "#363739a1");
  light.addColorStop(.13, "#ffda9340");
  light.addColorStop(.26, "#fffecb19");
  light.addColorStop(.63, "#27293919");
  light.addColorStop(.79, "#24273b60");
  light.addColorStop(.86, "#121824cc");
  light.addColorStop(1, "#101829");
  c.fillStyle = light;
  if (!scan) c.fillRect(origin.x, 0, width, h);
  for (const z of route.ledges ?? []) {
    const y = project(point(0, 0, z)).y;
    if (y < -zoom || y > h) continue;
    const brow = [-1.6, -1.1, -.7, .35, 1.4, 1.7].map(x => project(point(x, 0, z + Math.sin(x * 3 + z) * .055)));
    shape(c, brow, null, "#362c26a3", zoom * .10);
    shape(c, brow.map(p => ({x:p.x, y:p.y - zoom * .06})), null, "#ead0a9", zoom * .05);
  }
  c.restore();
}

// The meadow slides out of view during the first moves. Keep its tussocks
// and scree together so that individual stones don't drift on camera motion.
function meadow(c) {
  const bg = layer(c, 1400, 360);
  const rand = random(981);
  const image = bg.createImageData(1400, 360);
  const ground = x => 105 - Math.abs(x - 700) * .087 + noise(x / 39, 2) * 13 + noise(x / 5, 0) * 5;
  for (let x = 0; x < 1400; x++) {
    for (let y = Math.floor(ground(x)); y < 360; y++) {
      const t = clamp((y - 50) / 235);
      const sun = (1 - t) * (1 - .7 * clamp((x - 250 + (100 - y) * 3) / 225));
      const grass = 48 * noise(x / 38, y / 12) + 32 * noise(x / 14, y / 9) + 40 * (rand() - .5);
      const i = (1400 * y + x) * 4;
      image.data[i] = 45 + sun * 126 + grass;
      image.data[i + 1] = 58 + sun * 115 + .81 * grass;
      image.data[i + 2] = 53 + sun * 35 + .47 * grass;
      image.data[i + 3] = 255;
    }
  }
  bg.putImageData(image, 0, 0);
  for (let i = 0; i < 1600; i++) {
    const x = rand() * 1400, y = ground(x) + rand() ** 2 * 196;
    const sun = x < 350 && y < 173;
    if (rand() < .095) {
      const r = 3 + rand() ** 3 * 28;
      const stone = [{ x: x - r, y }, { x: x - .5 * r, y: y - .69 * r },
        { x: x + .32 * r, y: y - .8 * r }, { x: x + r, y: y - .13 * r }, { x: x + .4 * r, y: y + .14 * r }];
      shape(bg, stone, sun ? "#716556" : "#404146");
      shape(bg, stone.slice(0, 3), sun ? "#c1ad8a" : "#817e71");
    } else {
      const size = 6 + rand() ** 2 * 24;
      const color = sun ? "#e5d88699" : "#96985987";
      for (let k = -2; k <= 2; k++) {
        const top = { x: x + size * (.19 * k + rand() * .24), y: y - size * (.53 + rand() * .47) };
        shape(bg, [{ x, y }, top, { x: x + 1.7, y }], rand() < .5 ? color : "#29383188");
      }
    }
  }
  return bg.canvas;
}

const meadows = new WeakMap();
export function ground(c, project, w, h, zoom) {
  const base = project(point(0, 0, -.035)).y;
  const scale = Math.max(zoom / 240, h / 740), top = base - scale * 105;
  if (top > h) return;
  if (!meadows.has(c)) meadows.set(c, meadow(c));
  const width = Math.max(w, 1400 * scale);
  c.drawImage(meadows.get(c), (w - width) / 2, top, width, Math.max(h - top, 360 * scale));
}

export const profiles = {
  bac: [.122, .06, .068], plat: [.119, .052, .044],
  reglette: [.093, .029, .04], pince: [.058, .085, .06],
};
export function holdGeometry(h, i) {
  const rand = random(5234 + 149 * i);
  const [width, height, depth] = profiles[h.kind];
  const front = [], back = [];
  const rounding = h.kind === "plat" ? 1 : .59;
  for (let k = 0; k < 16; k++) {
    const a = k * Math.PI / 8;
    const radius = .88 + .21 * rand();
    const x = width * Math.cos(a) * radius;
    const rise = Math.sin(a);
    const profile = Math.sign(rise) * Math.abs(rise) ** rounding;
    const z = height * profile * radius + h.slope * x;
    front.push(point(h.x + x, h.y - depth, h.z + z));
    back.push(point(h.x + x * 1.18 + .014, h.y, h.z + z * 1.18 - depth * .46));
  }
  return { front, back };
}

// A mineral flake casts a narrow shadow and breaks up into the surrounding
// granite. Its sloping lip passes through the contact, with no outline.
function flake(c, project, p, i, zoom) {
  const rand = random(124 + 931 * i);
  const [radius, rise] = profiles[p.kind];
  const center = project(p);
  const span = radius * (1.45 + rand() * 1.65) * zoom;
  const height = rise * zoom * (.7 + .45 * rand());
  c.save();
  c.translate(center.x, center.y);
  c.rotate(-Math.atan(p.slope));
  const edge = [], pitch = (rand() - .5) * 1.2;
  const fracture = .28 + rand() * .49, fold = 1.7 * (rand() - .5);
  for (let k = -16; k <= 16; k++) {
    const x = k / 16;
    const y = pitch * x + fold * Math.max(0, Math.abs(x) - fracture) + .16 * (rand() - .5);
    edge.push({ x: x * span, y: y * height });
  }
  // Give the crack a narrow core and let its shading follow the grain.
  // Several translucent layers preserve the granite texture on both lips.
  const end = { x: span, y: 0 };
  for (const [scale, colour] of [[1.24, "#1e15132a"], [.55, "#160e1666"], [.2, "#160f1490"],
    [-1.6, "#fff0cb1c"], [-.53, "#ffebbe39"], [-.11, "#ffedd090"]]) {
    const face = edge.map(p => {
      const depth = (1 - (p.x / span) ** 2) * height * scale;
      return { x: p.x + depth * .4, y: p.y + depth * (.8 + .26 * rand()) };
    });
    const shade = gradient(c, { x: -span, y: 0 }, end, ["transparent", colour, "transparent"]);
    shape(c, [...edge, ...face.reverse()], shade);
  }
  c.restore();
}

export function hold(c, project, h, i, zoom, wet, snow, natural = false) {
  if (natural) return flake(c, project, h, i, zoom);
  const { front, back } = holdGeometry(h, i);
  const face = front.map(project), base = back.map(project);
  const [width, height] = profiles[h.kind];
  const center = project(h);
  const rand = random(i + 9);
  c.save();
  c.lineJoin = "round";
  // A soft contact shadow and a recessed underside. The shallow shelf above
  // the lip gets a dusting of chalk, except where precipitation washes it off.
  const shadow = base.map(p => ({ x: p.x + zoom * .027, y: p.y + zoom * .021 }));
  shape(c, shadow, "#14111b69", "#19131e26", zoom * .038);
  shape(c, base, gradient(c, face[7], base[14], ["#a38c77", "#584738", "#28232b"]), "#20191b99", zoom * .009);
  shape(c, face, gradient(c, face[5], face[13],
    wet ? ["#aca29a", "#897569", "#3f3d45"] : ["#ead6ae", "#b39b7c", "#846d58", "#5a534a"]));
  c.clip();
  const edge = face.slice(0, 9);
  const lip = edge.map(p => ({ x: p.x + (center.x - p.x) * .1,
    y: p.y + (.14 + rand() * .28) * height * zoom }));
  shape(c, [...edge, ...lip.reverse()], snow ? "#e5f7ff" : wet ? "#acc9de" : "#f4d8ac");
  shape(c, edge.slice(1, 8), null, wet ? "#f5ffff" : "#fff3d4", Math.max(1, zoom * (snow ? .014 : .007)));
  for (let k = 0; k < 57; k++) {
    const x = center.x + (rand() - .5) * 2 * width * zoom;
    const y = center.y + (rand() - .5) * 2 * height * zoom;
    c.fillStyle = rand() < .5 ? "#2c252167" : "#fff6e663";
    c.fillRect(x, y, zoom * (.002 + rand() * .011), zoom * .005);
  }
  c.restore();
}

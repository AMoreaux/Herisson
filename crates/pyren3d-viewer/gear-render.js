// Warm backlight from the pass, skylight from the right. Blender bakes
// contact shadows into each removable layer. Rotate the normals with the
// model and interpolate the result so only actual seams get a hard edge.
function lightStudio({ paint, normals, ao, lit, portrait, finish }, sn, cs, tilt, up, sr, cr) {
  for (let i=0, j=0; i<lit.length; i+=3, j++) {
    const d = normals[i+2]*cs - normals[i]*sn;
    const u = normals[i]*cs + normals[i+2]*sn;
    const v = normals[i+1]*up - d*tilt;
    let x = u*cr + v*sr, y = v*cr - u*sr;
    let z = d*up + normals[i+1]*tilt;
    // Both sides of a fabric panel are visible looking into an empty bag.
    if (z < 0) { x = -x; y = -y; z = -z; }
    const key = Math.max(0, .51*x + .66*y + .55*z);
    const sky = Math.max(0, -.57*x + .76*y + .31*z);
    const sun = Math.max(0, -.93*x + .35*y - .07*z);
    const gloss = Math.max(0, .32*x + .48*y + .82*z);
    const bounce = .33 + .67*ao[j];
    let light = .43 + .64*key + .24*sky + .13*y;
    const edge = (1-z)**3;
    let rim = (sun**5 * (portrait ? 158 : 249) + sun * 21) * bounce;
    let specular = (gloss**16 * (portrait ? 8 : 21) + edge*18) * bounce;
    // Narrow reflections of the sky and window frame move across polished
    // surfaces. Soft goods retain their broad highlight even at grazing angles.
    const material = finish[j];
    if (material === 2 || material === 3) {
      const metal = material === 2;
      const band = Math.max(0, 1 - Math.abs(2*y*z-.46)*4);
      const window = Math.max(0, 1 - Math.abs(2*x*z+.72)*6);
      if (metal) light = .36 + .64*key + .34*y + .19*sky;
      specular += (gloss**48*165 + edge*46 + (.86*band + window)*(metal ? 136 : 74))*bounce;
      rim *= metal ? 1.26 : .91;
    }
    light *= bounce;
    lit[i] = paint[i]*light + rim + .89*specular;
    lit[i+1] = paint[i+1]*light + .58*rim + specular;
    lit[i+2] = paint[i+2]*(light + .1*sky) + .22*rim + 1.14*specular;
  }
}

// The open window at the left of the workbench grazes exposed edges. Use the
// same depth buffer as the turntable to keep seams and buckles in silhouette.
function windowLight(pixels, depth, width, scale) {
  const reach = Math.max(2, Math.round(width / 190));
  const cutoff = 3 * reach / scale;
  for (let i=reach; i<depth.length; i++) {
    const z = depth[i];
    if (z === -Infinity || z - depth[i-reach] < cutoff) continue;
    const light = z - depth[i-1] > cutoff ? 78 : 24;
    pixels[4*i] += light;
    pixels[4*i+1] += .55*light;
    pixels[4*i+2] += .17*light;
  }
}

// Orthographic turntable for small, occasional previews. A depth buffer keeps
// straps and laces visible where they cross long faces, without a GPU context
// per thumbnail. Coordinates are in metres, Y up, Z towards the viewer.
export function renderMesh(canvas, triangles, yaw, pitch, quality = 1) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width * quality,
    h = canvas.height * quality;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const indexed = triangles.indices;
  const count = indexed ? indexed.length / 3 : triangles.length;
  if (!count) return;
  const sn = Math.sin(yaw),
    cs = Math.cos(yaw),
    tilt = Math.sin(pitch),
    up = Math.cos(pitch),
    sr = Math.sin(triangles.roll || 0),
    cr = Math.cos(triangles.roll || 0);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  function project(x, y, z, out, i) {
    const d = z * cs - x * sn;
    const horizontal = x * cs + z * sn, vertical = d * tilt - y * up;
    const u = horizontal * cr - vertical * sr, v = vertical * cr + horizontal * sr;
    left = Math.min(left, u);
    right = Math.max(right, u);
    top = Math.min(top, v);
    bottom = Math.max(bottom, v);
    out[i] = u;
    out[i + 1] = v;
    out[i + 2] = d * up + y * tilt;
  }
  // The dressed runner can have tens of thousands of faces. Project each
  // shared vertex once, reusing the scratch array throughout a drag.
  const projected = indexed ? triangles.projected : new Float64Array(count * 9);
  if (indexed) {
    const p = triangles.positions;
    for (let i = 0; i < p.length; i += 3) project(p[i], p[i+1], p[i+2], projected, i);
  } else {
    let i = 0;
    for (const face of triangles) {
      for (let j = 0; j < 3; j++, i += 3) project(...face[j], projected, i);
    }
  }
  const { lit, positions, finish } = triangles;
  if (lit) lightStudio(triangles, sn, cs, tilt, up, sr, cr);
  // Keep the first view's magnification as the object turns edge-on. Zoom out
  // only when the new silhouette would otherwise leave the canvas.
  const width = right-left, height = bottom-top;
  let scale = Math.min(w/width, h/height);
  if (triangles.angle) {
    triangles.frame ??= { width, height };
    scale = Math.min(scale, w/triangles.frame.width, h/triangles.frame.height);
  }
  scale *= lit ? .94 : .87;
  if (!Number.isFinite(scale)) return;
  const ox = (w - (left + right) * scale) / 2,
    oy = (h - (top + bottom) * scale) / 2;
  const depth = new Float32Array(w * h).fill(-Infinity);
  const buffer = ctx.createImageData(w, h);
  const pixels = buffer.data;
  for (let face = 0; face < count; face++) {
    const a = indexed ? indexed[face * 3] * 3 : face * 9;
    const b = indexed ? indexed[face * 3 + 1] * 3 : a + 3;
    const c = indexed ? indexed[face * 3 + 2] * 3 : a + 6;
    const ux = projected[b] - projected[a],
      uy = projected[b + 1] - projected[a + 1],
      uz = projected[b + 2] - projected[a + 2];
    const vx = projected[c] - projected[a],
      vy = projected[c + 1] - projected[a + 1],
      vz = projected[c + 2] - projected[a + 2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    if (Math.abs(nz) < 1e-14) continue;
    const surface = lit && w > 300 && !triangles.portrait ? finish[a/3] : 0;
    let r, g, blue;
    if (!lit) {
      const diffuse = (Math.sign(nz) * (-0.44 * nx - 0.72 * ny + 0.53 * nz)) / Math.hypot(nx, ny, nz);
      const light = 0.76 + 0.39 * diffuse;
      const rgb = indexed ? triangles.colors[face] : parseInt(triangles[face][3].slice(1), 16);
      r = (rgb >> 16) * light;
      g = ((rgb >> 8) & 255) * light;
      blue = (rgb & 255) * light;
    }
    const x0 = Math.ceil(ox + scale * Math.min(projected[a], projected[b], projected[c]));
    const x1 = Math.floor(ox + scale * Math.max(projected[a], projected[b], projected[c]));
    const y0 = Math.ceil(oy + scale * Math.min(projected[a + 1], projected[b + 1], projected[c + 1]));
    const y1 = Math.floor(oy + scale * Math.max(projected[a + 1], projected[b + 1], projected[c + 1]));
    const ax = ox + scale * projected[a],
      ay = oy + scale * projected[a + 1];
    const inv = 1 / (nz * scale);
    for (let y = y0; y <= y1; y++) {
      let i = y * w + x0;
      let u = ((x0 - ax) * vy - (y - ay) * vx) * inv;
      let v = ((y - ay) * ux - (x0 - ax) * uy) * inv;
      for (let x = x0; x <= x1; x++, i++, u += vy * inv, v -= uy * inv) {
        if (u < -1e-7 || v < -1e-7 || u + v > 1.0000001) continue;
        const z = projected[a + 2] + u * uz + v * vz;
        if (z <= depth[i]) continue;
        depth[i] = z;
        const p = i * 4;
        if (lit) {
          const t = 1-u-v;
          let weave = 0;
          if (surface === 1 || surface === 4) {
            const px = t*positions[a]+u*positions[b]+v*positions[c];
            const py = t*positions[a+1]+u*positions[b+1]+v*positions[c+1];
            const pz = t*positions[a+2]+u*positions[b+2]+v*positions[c+2];
            const thread = Math.imul(Math.floor(px*933)*7993 ^ Math.floor(py*891)*1399 ^ Math.floor(pz*1013), 0x7feb352d);
            weave = (thread>>27)*.68;
            if (surface === 4) {
              // Staggered ventilation holes on the knitted upper.
              const s = (pz+px*.26)*390, q = (py-px*.71+pz*.25)*520;
              const du = s + .5*(Math.floor(q)&1);
              weave += (du-Math.floor(du)-.5)**2 + (q-Math.floor(q)-.5)**2 < .086 ? -31 : 7;
            } else {
              weave += (Math.floor((px+pz*.8)*1040+py*390) & 1) ? 4 : -4;
            }
          }
          pixels[p] = t*lit[a] + u*lit[b] + v*lit[c] + weave;
          pixels[p+1] = t*lit[a+1] + u*lit[b+1] + v*lit[c+1] + weave;
          pixels[p+2] = t*lit[a+2] + u*lit[b+2] + v*lit[c+2] + weave;
        } else {
          pixels[p] = r;
          pixels[p + 1] = g;
          pixels[p + 2] = blue;
        }
        pixels[p + 3] = 255;
      }
    }
  }
  if (lit && !triangles.portrait && w > 300) windowLight(pixels, depth, w, scale);
  if (quality === 1) ctx.putImageData(buffer, 0, 0);
  else {
    const large = document.createElement("canvas");
    large.width = w;
    large.height = h;
    large.getContext("2d").putImageData(buffer, 0, 0);
    ctx.drawImage(large, 0, 0, canvas.width, canvas.height);
  }
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  ctx.translate(canvas.width / 2, (oy + scale * bottom) / quality);
  ctx.scale((scale * (right - left) * 0.58) / quality, canvas.height * 0.055);
  const fade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  fade.addColorStop(0, "#04101b99");
  fade.addColorStop(1, "#04101b00");
  ctx.fillStyle = fade;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
  // Share the exact framing of this rotation with interactive attachment points.
  return point => {
    const result = [];
    project(...point, result, 0);
    const [x, y] = result;
    return [(ox + scale * x) / w, (oy + scale * y) / h];
  };
}

export function viewAngles(kind) {
  switch (kind) {
    case "shoes":
      return [1.07, 0.43];
    case "crampons":
      return [0.85, 0.62];
    case "bag":
      return [2.62, 0.23];
    case "meal":
      return [0.31, 0.71];
    case "camp":
      return [0.55, 0.35];
    case "binoculars":
      return [0.48, -0.69];
    case "lamp":
      return [0.49, 0.5];
    default:
      return [0.38, 0.19];
  }
}

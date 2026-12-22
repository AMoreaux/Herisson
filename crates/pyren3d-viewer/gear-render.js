// Orthographic turntable for small, occasional previews. A depth buffer keeps
// straps and laces visible where they cross long faces, without a GPU context
// per thumbnail. Coordinates are in metres, Y up, Z towards the viewer.
export function renderMesh(canvas, triangles, yaw, pitch, quality = 1) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width * quality,
    h = canvas.height * quality;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!triangles.length) return;
  const sn = Math.sin(yaw),
    cs = Math.cos(yaw),
    tilt = Math.sin(pitch),
    up = Math.cos(pitch);
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  function project([x, y, z]) {
    const d = z * cs - x * sn;
    const u = x * cs + z * sn,
      v = d * tilt - y * up;
    left = Math.min(left, u);
    right = Math.max(right, u);
    top = Math.min(top, v);
    bottom = Math.max(bottom, v);
    return [u, v, d * up + y * tilt];
  }
  const faces = triangles.map(([a, b, c, color]) => [project(a), project(b), project(c), color]);
  const scale = 0.87 * Math.min(w / (right - left), h / (bottom - top));
  if (!Number.isFinite(scale)) return;
  const ox = (w - (left + right) * scale) / 2,
    oy = (h - (top + bottom) * scale) / 2;
  const depth = new Float32Array(w * h).fill(-Infinity);
  const buffer = ctx.createImageData(w, h);
  const pixels = buffer.data;
  for (const [a, b, c, color] of faces) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2];
    const vx = c[0] - a[0],
      vy = c[1] - a[1],
      vz = c[2] - a[2];
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    if (Math.abs(nz) < 1e-14) continue;
    const diffuse = (Math.sign(nz) * (-0.44 * nx - 0.72 * ny + 0.53 * nz)) / Math.hypot(nx, ny, nz);
    const light = 0.76 + 0.39 * diffuse;
    const rgb = parseInt(color.slice(1), 16);
    const r = (rgb >> 16) * light,
      g = ((rgb >> 8) & 255) * light,
      blue = (rgb & 255) * light;
    const x0 = Math.ceil(ox + scale * Math.min(a[0], b[0], c[0]));
    const x1 = Math.floor(ox + scale * Math.max(a[0], b[0], c[0]));
    const y0 = Math.ceil(oy + scale * Math.min(a[1], b[1], c[1]));
    const y1 = Math.floor(oy + scale * Math.max(a[1], b[1], c[1]));
    const ax = ox + scale * a[0],
      ay = oy + scale * a[1];
    const inv = 1 / (nz * scale);
    for (let y = y0; y <= y1; y++) {
      let i = y * w + x0;
      let u = ((x0 - ax) * vy - (y - ay) * vx) * inv;
      let v = ((y - ay) * ux - (x0 - ax) * uy) * inv;
      for (let x = x0; x <= x1; x++, i++, u += vy * inv, v -= uy * inv) {
        if (u < -1e-7 || v < -1e-7 || u + v > 1.0000001) continue;
        const z = a[2] + u * uz + v * vz;
        if (z <= depth[i]) continue;
        depth[i] = z;
        const p = i * 4;
        pixels[p] = r;
        pixels[p + 1] = g;
        pixels[p + 2] = blue;
        pixels[p + 3] = 255;
      }
    }
  }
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
    const [x, y] = project(point);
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

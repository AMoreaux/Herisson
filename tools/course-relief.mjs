// Render a georeferenced relief from the published Maladeta DEM, in PPM.
// node tools/course-relief.mjs data/tiles/maladeta | magick ppm:- -quality 86 crates/pyren3d-viewer/assets/relief.webp
import { readFileSync } from "node:fs";
// Pass --atlas and pipe to magick ppm:- -resize 2560 -quality 85 assets/atlas.webp.
const base = process.argv[2];
const atlas = process.argv.includes("--atlas");
const layout = JSON.parse(readFileSync(base + "/index.json"));
const size = 4096;
const z = new Float32Array(size * size);
const d = layout.root_size_m / size;
for (const l of [{ level: 4, x_min: 0, x_max: 15, y_min: 0, y_max: 15 }, ...layout.detail.levels]) {
  const scale = 2 ** (6 - l.level);
  for (let y = l.y_min; y <= l.y_max; y++)
    for (let x = l.x_min; x <= l.x_max; x++) {
      const data = readFileSync([base, l.level, x, y + ".u16"].join("/"));
      const h = (i, j) => data.readUInt16LE(2 * (i + 65 * j)) / 10;
      for (let i = 0; i < 64 * scale; i++)
        for (let j = 0; j < 64 * scale; j++) {
          const col = x * 64 * scale + i,
            row = size - (y + 1) * 64 * scale + j;
          const a = i / scale,
            b = j / scale,
            u = Math.floor(a),
            v = Math.floor(b);
          z[row * size + col] =
            (h(u, v) * (1 - a + u) + h(u + 1, v) * (a - u)) * (1 - b + v) +
            (h(u, v + 1) * (1 - a + u) + h(u + 1, v + 1) * (a - u)) * (b - v);
        }
    }
}
const palette = [
  [0, 113, 147, 129],
  [1450, 133, 164, 141],
  [1850, 162, 183, 152],
  [2110, 189, 198, 159],
  [2420, 212, 208, 175],
  [2650, 218, 211, 194],
  [3000, 224, 221, 213],
  [3300, 245, 245, 239],
  [5000, 254, 254, 254],
];
const pixels = Buffer.alloc(3 * z.length);
for (let k = 0; k < z.length; k++) {
  const height = z[k];
  let light = 0,
    slope = 0;
  for (const step of [1, 3, 10, 26]) {
    const x = (z[k + step] - z[k - step]) / (2 * d * step) || 0;
    const y = (z[k + size * step] - z[k - size * step]) / (2 * d * step) || 0;
    const norm = Math.hypot(x, y, 1);
    light += ((0.62 * x + 0.52 * y + 0.58) / norm - 0.48) * 0.24;
    if (step === 1) slope = Math.hypot(x, y);
  }
  if (atlas) {
    // Paper layers every 50 m, with broad ink shadows and cream highlights.
    const band = height / 50;
    const edge = Math.abs(band - Math.round(band)) * 50 / (0.25 + d * slope);
    const relief = Math.min(1, Math.max(0, 0.53 + 0.32 * Math.round(light * 5)));
    const paint = height > 2750 ? [255, 242, 208] :
      height > 2400 || slope > 0.85 ? [242, 207, 159] :
      height > 1900 ? [196, 187, 126] : [124, 157, 130];
    const ink = [29, 61, 81];
    const rim = Math.max(0, 1 - edge / 1.4) * (band < Math.round(band) ? -38 : 32);
    for (let c = 0; c < 3; c++)
      pixels[3 * k + c] = Math.max(0, Math.min(255, ink[c] + (paint[c]-ink[c])*relief + rim));
    continue;
  }
  const contour = Math.abs(height - 25 * Math.round(height / 25)) / (0.1 + d * slope);
  const shade =
    light * 99 -
    (contour < 0.65
      ? (1 - contour / 0.65) * (Math.abs(height - 100 * Math.round(height / 100)) < 8 ? 48 : 24)
      : 0);
  const index = Math.max(
    1,
    palette.findIndex((c) => c[0] > height),
  );
  const a = palette[index - 1],
    b = palette[index],
    t = (height - a[0]) / (b[0] - a[0]);
  for (let c = 0; c < 3; c++)
    pixels[3 * k + c] = Math.max(
      0,
      Math.min(
        255,
        a[c + 1] * (1 - t) +
          b[c + 1] * t +
          shade * (shade < 0 ? [1.38, 1.18, 0.88][c] : [1.19, 1.1, 0.95][c]),
      ),
    );
}
process.stdout.write("P6\n" + size + " " + size + "\n255\n");
process.stdout.write(pixels);

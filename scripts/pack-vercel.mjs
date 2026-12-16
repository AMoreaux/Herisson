// Build Output API v3. Only the tested static tree crosses into the deploy job.
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const dist = process.argv[2] ?? "crates/pyren3d-viewer/dist";
const output = process.argv[3] ?? ".vercel/output";
assert(!existsSync(output), "Use a fresh output directory to avoid publishing stale files");
const html = readFileSync(join(dist, "index.html"), "utf8");
const wasm = readdirSync(dist).filter((file) => file.endsWith("_bg.wasm"));
assert.equal(wasm.length, 1);
assert(html.includes(wasm[0]), "HTML does not reference the current WASM");
for (const file of [
  wasm[0],
  "startup.js",
  "course.js",
  "assets/trails.geojson",
  "assets/relief.webp",
  "assets/atlas.webp",
]) {
  assert(statSync(join(dist, file)).size > 0, file);
}

// MDT05 covers part of the map. Only levels 0 through 4 are full squares.
const tiles = join(dist, "tiles");
const index = JSON.parse(readFileSync(join(tiles, "index.json"), "utf8"));
assert(index.bounds_wgs84.north >= 42.75, "Northern extension missing");
assert.equal(index.max_level, 6);
assert.equal(index.samples, 65);
assert.deepEqual(
  index.detail.levels.map((entry) => entry.level),
  [5, 6],
);
let count = 0;
for (let level = 0; level <= index.max_level; level++) {
  const edge = 2 ** level - 1;
  const bounds = index.detail.levels.find((entry) => entry.level === level) ?? {
    x_min: 0,
    y_min: 0,
    x_max: edge,
    y_max: edge,
  };
  for (let x = bounds.x_min; x <= bounds.x_max; x++) {
    for (let y = bounds.y_min; y <= bounds.y_max; y++) {
      const file = join(tiles, String(level), String(x), y + ".u16");
      assert.equal(statSync(file).size, 2 * index.samples ** 2, file);
      count++;
    }
  }
}
assert(count >= 4501, "Reduced terrain coverage");

const config = JSON.parse(readFileSync("vercel.json", "utf8"));
// Convert the current named path patterns to Build Output regular expressions.
const routes = config.headers.map(({ source, headers }) => {
  const pattern =
    source === "/tiles/index.json" ? "/tiles/index\\.json" : source.replace(/:\w+\(/g, "(");
  assert(!pattern.includes(":"), "Unsupported Vercel route: " + source);
  const src = "^" + pattern + "$";
  new RegExp(src);
  return {
    src,
    headers: Object.fromEntries(headers.map(({ key, value }) => [key, value])),
    continue: true,
  };
});
routes.push({ handle: "filesystem" });
mkdirSync(output, { recursive: true });
cpSync(dist, join(output, "static"), {
  recursive: true,
  filter: (file) => !file.split("/").pop().startsWith("."),
});
writeFileSync(join(output, "config.json"), JSON.stringify({ version: 3, routes }));
console.log("Verified " + wasm[0] + " and " + count + " terrain tiles");

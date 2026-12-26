// node tools/prairie-blender.mjs <new output directory>
// No npm dependencies. Run with Blender on PATH.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { routes } from "../crates/pyren3d-viewer/climbing/engine.js";
import { granite, holdGeometry, topRopeAnchor } from "../crates/pyren3d-viewer/climbing/scene.js";

if (process.argv.length !== 3) throw new Error("Usage: node tools/prairie-blender.mjs <dossier>");
const directory = resolve(process.argv[2]);
const json = join(directory, "prairie.json");
const xyz = ({ x, y, z }) => [x, y, z];

// Adjacent triangles in the viewer share vertex objects.
const vertices = [], indices = new Map();
const faces = granite().facets.map(({ v }) => v.map(p => {
  if (!indices.has(p)) indices.set(p, vertices.push(xyz(p)) - 1);
  return indices.get(p);
}));

function grip(h, i) {
  const { front, back } = holdGeometry(h, i);
  const local = [...front, ...back].map(p => [p.x - h.x, p.y - h.y, p.z - h.z]);
  const dimensions = [0, 1, 2].map(axis => {
    const values = local.map(v => v[axis]);
    return Math.max(...values) - Math.min(...values);
  });
  return { ...h, dimensions, vertices: local };
}

const reference = {
  schema: "herisson.prairie.v1",
  coordinates: { units: "m", x: "right", y: "into wall", z: "up", holdVertices: "relative to contact" },
  anchor: topRopeAnchor,
  wall: { vertices, faces },
  routes: routes.map(route => ({ ...route, holds: route.holds.map(grip) })),
};
mkdirSync(directory, { recursive: true });
writeFileSync(json, JSON.stringify(reference) + "\n", { flag: "wx" });
const script = fileURLToPath(new URL("./prairie-blender.py", import.meta.url));
const result = spawnSync("blender", [
  "--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--", json,
], { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;

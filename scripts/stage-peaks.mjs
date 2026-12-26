// The public entry page needs peak names without the 3D world or its terrain.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { features } = JSON.parse(readFileSync(new URL("../data/peaks.geojson", import.meta.url), "utf8"));
export const names = Object.fromEntries(features.map(({ id, properties: p }) => {
  const fallback = Number.isFinite(p.ele_display) ? "Pointe " + Math.round(p.ele_display) : "Pointe";
  return [id, p.name_es?.trim() || p.name_local?.trim() || fallback];
}));
if (fileURLToPath(import.meta.url) === process.argv[1])
  writeFileSync(join(process.argv[2], "assets/massif-peaks.json"), JSON.stringify(names));

// Fixed-width base tiles, in QuadtreeLayout::all_tiles order. The original
// files remain available for older clients and recovery after a failed fetch.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = process.argv[2];
const tiles = join(dist, "tiles");
const index = JSON.parse(readFileSync(join(tiles, "index.json"), "utf8"));
const levels = index.detail?.min_level ?? index.max_level + 1;
const chunks = [];
for (let level = 0; level < levels; level++) {
  for (let y = 0; y < 2 ** level; y++) {
    for (let x = 0; x < 2 ** level; x++) {
      const file = join(tiles, String(level), String(x), y + ".u16");
      const tile = readFileSync(file);
      if (tile.length !== 2 * index.samples ** 2) throw new Error("Invalid tile size " + file);
      chunks.push(tile);
    }
  }
}
writeFileSync(join(dist, "terrain-v1.bin"), Buffer.concat(chunks));

// Fixed-width base tiles, in QuadtreeLayout::all_tiles order. Each level
// has its own elevations, so predict within a tile and preserve every sample.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = process.argv[2];
const tiles = join(dist, "tiles");
const index = JSON.parse(readFileSync(join(tiles, "index.json"), "utf8"));
const levels = index.detail?.min_level ?? index.max_level + 1;
const width = index.samples;
const count = width ** 2;

function encode(tile) {
  // Difference in both directions, modulo 2^16. Zigzag moves small signed
  // differences into the low bytes. The high byte plane compresses well.
  const out = Buffer.alloc(count * 2);
  const height = (i) => tile.readUInt16LE(i * 2);
  for (let i = 0; i < count; i++) {
    const left = i % width !== 0;
    const above = i >= width;
    const delta = height(i) - (left ? height(i - 1) : 0)
      - (above ? height(i - width) : 0) + (left && above ? height(i - width - 1) : 0);
    const signed = (delta << 16) >> 16;
    const code = (signed << 1) ^ (signed >> 31);
    out[i] = code & 255;
    out[count + i] = code >> 8;
  }
  return out;
}

const chunks = [Buffer.from("PYR2")];
for (let level = 0; level < levels; level++) {
  for (let y = 0; y < 2 ** level; y++) {
    for (let x = 0; x < 2 ** level; x++) {
      const file = join(tiles, String(level), String(x), y + ".u16");
      const tile = readFileSync(file);
      if (tile.length !== 2 * count) throw new Error("Invalid tile size " + file);
      chunks.push(encode(tile));
    }
  }
}
writeFileSync(join(dist, "terrain-v2.bin"), Buffer.concat(chunks));

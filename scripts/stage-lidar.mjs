// Only the public, bounded height residuals may enter the site. Keep raw
// rasters, surveys and other files in data/ out of the web root.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dist, source] = process.argv.slice(2);
const index = join(source, "index.json");
const external = process.env.HERISSON_LIDAR_URL;
let base;
if (process.env.HERISSON_LIDAR === "cloudfront") {
  ({ cdnBase: base } = await import("../server/lidar.mjs"));
} else if (process.env.HERISSON_LIDAR === "release") {
  ({ base } = await import("../server/lidar.mjs"));
} else if (external) {
  // A separately hosted pack lives under an immutable, versioned HTTPS path.
  assert(/^https:\/\/[a-zA-Z0-9.-]+(\/[\w-]+)*\/[a-f0-9]{64}$/.test(external), "Invalid LiDAR pack URL");
  base = external;
} else if (existsSync(index) && process.env.HERISSON_LIDAR !== "1") {
  const { version, tiles } = JSON.parse(readFileSync(index, "utf8"));
  assert.equal(tiles, 75 * 79);
  assert(/^[a-f0-9]{64}$/.test(version));
  base = "lidar/" + version;
  const dir = join(dist, base);
  mkdirSync(dir, { recursive: true });
  const digest = createHash("sha256");
  for (let j = -39; j <= 39; j++) {
    for (let i = -37; i <= 37; i++) {
      for (const ext of ["h", "m"]) {
        const name = `${i * 256}_${j * 256}.${ext}`;
        const path = join(dir, name);
        copyFileSync(join(source, name), path, constants.COPYFILE_FICLONE);
        digest.update(readFileSync(path));
      }
    }
  }
  assert.equal(digest.digest("hex"), version, "Incomplete LiDAR pack");
}
if (base) {
  const page = join(dist, "index.html");
  const html = readFileSync(page, "utf8");
  assert(html.includes("<html "));
  writeFileSync(page, html.replace("<html ", `<html data-lidar="${base}" `));
  console.log("LiDAR pack", base);
}

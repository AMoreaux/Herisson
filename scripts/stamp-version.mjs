// Stamp the loaded document and the small network probe in the same build.
// The offline catalogue has its own revision and can outlive a UI release.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = process.argv[2];
const index = join(dist, "index.html");
const html = readFileSync(index, "utf8");
if (!html.includes("<head>")) throw new Error("Missing viewer <head>");

const hash = createHash("sha256");
function include(dir) {
  for (const name of readdirSync(join(dist, dir)).sort()) {
    const file = join(dir, name);
    if (file === "tiles" || file === "terrain-v2.bin" || file.startsWith(".")) continue;
    const path = join(dist, file);
    if (statSync(path).isDirectory()) include(file);
    else hash.update(file).update("\0").update(readFileSync(path));
  }
}
include("");
const version = hash.digest("hex").slice(0, 24);
writeFileSync(index, html.replace("<head>", `<head><meta name="app-version" content="${version}">`));
writeFileSync(join(dist, "version.json"), JSON.stringify({ version }));

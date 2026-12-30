// Stamp the loaded document and the small network probe in the same build.
// The offline catalogue has its own revision and can outlive a UI release.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assetMap } from "./public-assets.mjs";

const dist = process.argv[2];
const index = join(dist, "index.html");
const html = readFileSync(index, "utf8");
if (!html.includes("<head>")) throw new Error("Missing viewer <head>");

const cdn = assetMap(html);
const hash = createHash("sha256");
const expedition = process.env.HERISSON_EXPEDITIONS === "cloudflare"
  ? '<meta name="aventure-cloud" content="1">' : "";
const analytics = process.env.HERISSON_ANALYTICS === "1"
  ? '<meta name="herisson-analytics" content="1">' : "";
hash.update(expedition).update(analytics);
const assets = [];
const terrain = ["terrain-v2.bin", "tiles/index.json"];
// Only static modules, the public map and the complete coarse terrain.
// The finer tiles are optional detail and never part of offline readiness.
function available(file) {
  return /^(?!race-worker\.js$)[\w.-]+\.(?:js|css)$/.test(file)
    || /^(?:climbing|sports|locales)\/[\w-]+\.js$/.test(file)
    || file === "climbing/three.core.js" || file === "three-license.txt"
    || file === "wing-school_bg.wasm"
    || file === "assets/adventure-studio.bin"
    || /^assets\/runner-(?:base|vest|alpine|tools|gear|(?:top|middle|jacket|shorts|shoes)-[mf])\.webp$/.test(file)
    || file === "assets/athlete-sommet.webp" || file === "assets/athlete-cretes.webp"
    || /^assets\/gear-(?:clothes|alpine|supplies|camp)\.bin$/.test(file)
    || /^pyren3d-viewer(?:-[\da-f]+)?_bg\.wasm$/.test(file)
    || /^assets\/huts\/[\w-]+\.(?:webp|bin)$/.test(file)
    || /^assets\/climbing\/[\w-]+\.webp$/.test(file)
    || /^assets\/(?:[\w-]+\.geojson|waterways\.json|runner\.glb|(?:atlas|relief|adventure-(?:character|skills|techniques|goal|gear)|style-illustre|style-diorama|style-realiste)\.webp|(?:relief-loading|navigation|race-pack|refuge-quests|refuge-services)\.svg|app\/(?:mark\.png|dawn\.svg|logo\.webp)|fonts\/[\w-]+\.woff2|faune\/[\w-]+\.mp3|sons\/massif\.mp3|tampon\.mp3)$/.test(file)
    || /^supabase\/functions\/_shared\/coros\/[\w-]+\.js$/.test(file)
    || file === "donnees/catalogue-equipements.v1.json";
}
function include(dir) {
  for (const name of readdirSync(join(dist, dir)).sort()) {
    const file = join(dir, name);
    // The LiDAR pack digest is already in index.html. It streams separately.
    if (file === "lidar" || file === "tiles" || file === "terrain-v2.bin" || file.startsWith(".")) continue;
    const path = join(dist, file);
    if (statSync(path).isDirectory()) include(file);
    else {
      hash.update(file).update("\0").update(readFileSync(path));
      if (available(file)) assets.push(file);
    }
  }
}
include("");
const complete = terrain.every(file => existsSync(join(dist, file)));
if (complete) for (const file of terrain)
  hash.update(file).update("\0").update(readFileSync(join(dist, file)));
const version = hash.digest("hex").slice(0, 24);
writeFileSync(index, html.replace("<head>", `<head><meta name="app-version" content="${version}">${expedition}${analytics}`));
writeFileSync(join(dist, "version.json"), JSON.stringify({ version }));
if (complete && assets.includes("adventure-sync.js")) {
  const startup = readFileSync(join(dist, "startup.js"), "utf8");
  const files = ["index.html", ...assets, ...terrain].map(file => {
    let path = "/" + file;
    if (terrain.includes(file)) {
      const url = startup.match(new RegExp(file.replaceAll(".", "\\.") + "\\?v=\\d+"))?.[0];
      if (!url) throw new Error("Missing terrain URL for " + file);
      path = "/" + url;
    }
    const sha = createHash("sha256").update(readFileSync(join(dist, file))).digest("hex");
    return cdn?.[file] ? { path, sha, cdn: true } : { path, sha };
  });
  writeFileSync(join(dist, "adventure-cache.json"), JSON.stringify({ version, accountRequired: true, files }));
}

// Only public, inert files can leave the site. Keep the PWA shell, offline
// catalogue, same-origin SVG sprites and executable code on the game origin.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const cdn = "https://d32bwtbv445ml9.cloudfront.net/public/";
const tile = /^tiles\/\d+\/\d+\/\d+\.u16$/;
const media = /^assets\/(?:[\w-]+\.(?:webp|geojson|mp3|glb)|(?:home-routes|ortho-index|race-archive|race-trails|waterways)\.json|fonts\/[\w-]+\.woff2|(?:faune|sons)\/[\w-]+\.mp3|parentheses\/[\w-]+\.(?:webp|svg)|app\/launch-\d+x\d+\.jpg|cinema\/(?:grit|floor|stone)-(?:color|normal|arm)\.jpg|renclusa\/-?\d+_-?\d+\.bin)$/;
const data = ["terrain-v2.bin", "tiles/index.json", "donnees/catalogue-equipements.v1.json"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

export function inventory(dist) {
  const urls = {};
  const tiles = [];
  const group = createHash("sha256");
  for (const file of readdirSync(dist, { recursive: true }).sort()) {
    if (tile.test(file)) {
      // One URL prefix for the entire quadtree instead of 4,501 HTML entries.
      group.update(file).update("\0").update(hash(readFileSync(join(dist, file))));
      tiles.push(file);
    } else if (data.includes(file) || (media.test(file) && file !== "assets/cretes-panorama.webp")) {
      urls[file] = cdn + hash(readFileSync(join(dist, file))) + "/" + file;
    }
  }
  assert(tiles.length >= 4501 && data.every(file => urls[file]), "Missing public terrain or catalogue");
  urls.tiles = cdn + group.digest("hex") + "/";
  return { urls, tiles };
}

export function linkAssets(html, css, urls) {
  const rewrite = (match, start, file) => urls[file] ? start + urls[file] : match;
  const linked = html.replace(/((?:src|href)=")\/?(assets\/[\w./-]+)/g, rewrite);
  const marker = '<script id="public-assets" type="application/json">' + JSON.stringify(urls) + "</script>";
  return {
    html: linked.replace("<head>", "<head>" + marker),
    css: css.replace(/(url\(["']?)\/?(assets\/[\w./-]+)/g, rewrite),
  };
}

export function assetMap(html) {
  const json = html.match(/<script id="public-assets" type="application\/json">([^<]+)<\/script>/)?.[1];
  return json && JSON.parse(json);
}

// Keep old, unversioned paths usable by earlier clients. New pages go
// directly to CloudFront, without an extra round trip through Vercel.
export function stagePublicAssets(dist, html, dir, routes) {
  const { urls, tiles } = inventory(dist);
  assert.deepEqual(assetMap(html), urls, "Assets changed after the viewer was stamped");
  const staged = new Set();
  function stage(file, url) {
    const target = join(dir, url.slice(cdn.length));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(dist, file), target);
    staged.add(file);
  }
  function redirect(src, location) {
    routes.push({ src, status: 307, headers: { Location: location, "Cache-Control": "no-store" } });
  }
  for (const [file, url] of Object.entries(urls)) {
    if (file === "tiles") continue;
    stage(file, url);
    redirect("^/" + file.replaceAll(".", "\\.") + "$", url);
  }
  for (const file of tiles) stage(file, urls.tiles + file);
  redirect("^/(tiles/[0-9]+/[0-9]+/[0-9]+\\.u16)$", urls.tiles + "$1");
  return staged;
}

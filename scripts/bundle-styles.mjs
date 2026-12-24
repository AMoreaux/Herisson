// Bundle only Trunk's flat, same-directory stylesheets. Keep the original
// links if a custom base, media query or intervening style affects ordering.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = process.argv[2];
const index = join(dist, "index.html");
let html = readFileSync(index, "utf8");
const sheets = [...html.matchAll(/<link rel="stylesheet" href="\/?([\w.-]+\.css)"(?: integrity="sha384-[^"]+")?\s*\/?>/g)];
if (sheets.length < 2) process.exit(0);
const first = sheets[0].index;
const last = sheets.at(-1);
const block = html.slice(first, last.index + last[0].length);
const remainder = sheets.reduce((text, [tag]) => text.replace(tag, ""), block);
if (remainder.replace(/<link rel="manifest" [^>]+>/g, "").trim()) process.exit(0);

const parts = sheets.map(([, file]) => readFileSync(join(dist, file), "utf8"));
// A stray token at EOF can become part of the next sheet's first selector.
if (parts.some(part => !part.trimEnd().endsWith("}") || /@(import|charset|namespace)\b/i.test(part))) {
  process.exit(0);
}
let css = parts.join("\n");
if (process.env.HERISSON_ASSETS === "cloudfront") {
  const { inventory, linkAssets } = await import("./public-assets.mjs");
  ({ html, css } = linkAssets(html, css, inventory(dist).urls));
}
const digest = createHash("sha384").update(css).digest();
const file = "viewer-" + digest.toString("hex").slice(0, 16) + ".css";
const link = '<link rel="stylesheet" href="/' + file + '" integrity="sha384-' + digest.toString("base64") + '"/>';
writeFileSync(join(dist, file), css);
writeFileSync(index, html.replace(block, () => link + remainder));

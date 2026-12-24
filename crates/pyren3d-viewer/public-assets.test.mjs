import assert from "node:assert/strict";
import test from "node:test";
import { assetMap, cdn, linkAssets } from "../../scripts/public-assets.mjs";
import { assetUrl } from "./public-assets.js";

const prefix = cdn + "a".repeat(64) + "/";
const urls = { tiles: prefix, "tiles/index.json": prefix + "tiles/index.json",
  "assets/relief.webp": prefix + "assets/relief.webp" };

test("the viewer, its preloads and CSS share immutable public URLs", () => {
  const { html, css } = linkAssets(
    '<head></head><img src="/assets/relief.webp"><use href="assets/navigation.svg#home">',
    "a{background:url('assets/relief.webp')}", urls);
  assert.deepEqual(assetMap(html), urls);
  assert.ok(html.includes('src="' + assetUrl("assets/relief.webp", urls) + '"'));
  assert.ok(html.includes('href="assets/navigation.svg#home"'));
  assert.equal(css, "a{background:url('" + urls["assets/relief.webp"] + "')}");
  assert.equal(assetUrl("/tiles/index.json?v=4275", urls), urls["tiles/index.json"]);
  assert.equal(assetUrl("tiles/6/42/44.u16?v=4275", urls), prefix + "tiles/6/42/44.u16");
});

test("local builds, unrelated origins, APIs and paths outside the tile tree stay unchanged", () => {
  assert.equal(assetUrl("tiles/index.json?v=2", null), "tiles/index.json?v=2");
  for (const path of ["/api/aneto?op=read", "https://example.org/assets/relief.webp",
    "tiles/../server.js", "/tiles/1/1/1.js", "/assets/itineraries.json", "constructor"]) {
    assert.equal(assetUrl(path, urls), path);
  }
});

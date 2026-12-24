// Test the same anonymous, cross-origin downloads as the viewer before packaging.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { base, cdnBase, lookup } from "../server/lidar.mjs";

const html = readFileSync(process.argv[2], "utf8");
assert.equal(html.match(/data-lidar="([^"]+)"/)?.[1], cdnBase);
const origin = "https://pyrenees-3d.vercel.app";
for (const name of ["0_0.h", "0_0.m"]) {
  const tile = lookup("/" + base + "/" + name);
  const response = await fetch(cdnBase + "/" + name, {
    headers: name.endsWith(".h") ? { Origin: origin } : {},
    credentials: "omit", redirect: "error", signal: AbortSignal.timeout(12000),
  });
  assert.equal(response.status, 200, name);
  assert.equal(response.headers.get("access-control-allow-origin"), "*", "Missing public CORS");
  assert.match(response.headers.get("cache-control") ?? "", /\bimmutable\b/);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.length, tile.size);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), tile.sha, name);
  console.log("Verified CloudFront", name, tile.size);
}

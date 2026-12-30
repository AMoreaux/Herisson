// From the repository root with Blender, Node 24, Cargo and ImageMagick 7.
// Build off-tree so a failed bake never publishes half a wardrobe.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gearColors } from "../crates/pyren3d-viewer/gear-models.js";
import { garmentSheets, garmentLayer } from "../crates/pyren3d-viewer/runner-textiles.js";

const { shop } = JSON.parse(execFileSync("cargo", [
  "run", "--quiet", "--locked", "-p", "pyren3d-terrain", "--example", "adventure_mobile",
]));
const articles = shop.shop.filter(({ kind }) => Object.hasOwn(garmentSheets, kind))
  .map(({ kind, id }) => ({ kind, id, color: gearColors(id).color }));
const patterns = Object.values(garmentSheets).flatMap(([, , ids]) => ids);
assert.deepEqual(patterns.sort(), articles.map(item => item.id).sort(), "Catalogue and patterns differ");
for (const item of articles) assert.equal(garmentLayer(item.id, false).kind, item.kind);

const out = mkdtempSync(join(tmpdir(), "herisson-wardrobe-"));
try {
  const catalogue = join(out, "catalogue.json");
  writeFileSync(catalogue, JSON.stringify(articles));
  execFileSync("blender", ["--background", "--factory-startup", "--python-exit-code", "1",
    "--python", "tools/runner_clothes.py", "--", out, catalogue], { stdio: "inherit" });

  const files = [];
  for (const [y, h, ids] of Object.values(garmentSheets)) {
    for (const sex of ["m", "f"]) {
      const { sheet } = garmentLayer(ids[0], sex === "f");
      const file = "runner-" + sheet + ".webp";
      const tiles = ids.map(id => join(out, id + "-" + sex + ".png"));
      const crop = "512x" + h + "+0+" + y;
      const rows = [];
      for (let i = 0; i < tiles.length; i += 2) {
        rows.push("(", ...tiles.slice(i, i + 2), "-crop", crop, "+repage", "+append", ")");
      }
      execFileSync("magick", [...rows, "-background", "none", "-append", "-strip",
        "-define", "webp:method=4", "-quality", "88", join(out, file)]);
      files.push(file);
    }
  }
  for (const file of files) copyFileSync(join(out, file), join("crates/pyren3d-viewer/assets", file));
  console.log(articles.length * 2 + " layers in " + files.length + " sheets");
} finally {
  rmSync(out, { recursive: true, force: true });
}

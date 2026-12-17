import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("release CSS preserves the cascade, manifest and integrity, or keeps separate sheets", (t) => {
  const dist = mkdtempSync(join(tmpdir(), "viewer-css-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("../../scripts/bundle-styles.mjs", import.meta.url));
  const index = join(dist, "index.html");
  const first = '<link rel="stylesheet" href="/z.css" integrity="sha384-abc"/>';
  const last = '<link rel="stylesheet" href="a.css" />';
  const manifest = '<link rel="manifest" href="/race.webmanifest" />';
  const a = "body { color: blue }";
  const z = "body { color: red }";
  writeFileSync(join(dist, "a.css"), a);
  function build(middle, source) {
    writeFileSync(index, first + middle + last);
    writeFileSync(join(dist, "z.css"), source);
    execFileSync(process.execPath, [script, dist]);
    return readFileSync(index, "utf8");
  }
  const css = z + "\n" + a;
  const digest = createHash("sha384").update(css).digest();
  const file = "viewer-" + digest.toString("hex").slice(0, 16) + ".css";
  assert.equal(build(manifest, z),
    '<link rel="stylesheet" href="/' + file + '" integrity="sha384-' + digest.toString("base64") + '"/>' + manifest);
  assert.equal(readFileSync(join(dist, file), "utf8"), css);
  assert.equal(build("", z + "\\n"), first + last);
  assert.equal(build("<style></style>", z), first + "<style></style>" + last);
});

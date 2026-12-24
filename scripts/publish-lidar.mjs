// Run explicitly with an authenticated AWS CLI. Never sync the raw data directory.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { base, lookup, version } from "../server/lidar.mjs";

const source = process.argv[2];
assert(source && process.argv.length === 3, "Usage: node scripts/publish-lidar.mjs data/lidar");
const bucket = "herisson-lidar-29edf1d1-eu-west-1";
const prefix = "lidar/" + version + "/";
const stage = mkdtempSync(join(tmpdir(), "herisson-lidar-"));
try {
  const digest = createHash("sha256");
  for (let z = -39; z <= 39; z++) {
    for (let x = -37; x <= 37; x++) {
      for (const ext of ["h", "m"]) {
        const name = x * 256 + "_" + z * 256 + "." + ext;
        const expected = lookup("/" + base + "/" + name);
        const bytes = readFileSync(join(source, name));
        assert.equal(bytes.length, expected.size, name);
        assert.equal(createHash("sha256").update(bytes).digest("hex"), expected.sha, name);
        digest.update(bytes);
        writeFileSync(join(stage, name), bytes, { flag: "wx" });
      }
    }
  }
  assert.equal(digest.digest("hex"), version);
  console.log("Verified 11850 windows", version);
  execFileSync("aws", [
    "s3", "sync", stage, "s3://" + bucket + "/" + prefix, "--region", "eu-west-1",
    "--no-overwrite", "--no-follow-symlinks", "--checksum-algorithm", "SHA256",
    "--content-type", "application/octet-stream", "--cache-control", "public,max-age=31536000,immutable",
    "--only-show-errors",
  ], { stdio: "inherit" });
} finally {
  rmSync(stage, { recursive: true, force: true });
}

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("refuse another stack before calling Docker or saving any credentials", () => {
  const script = fileURLToPath(new URL("prepare.mjs", import.meta.url));
  for (const API_URL of ["https://other.invalid", "http://127.0.0.1:57421"]) {
    const { status, stderr } = spawnSync(process.execPath, [script], {
      env: { PATH: "" },
      encoding: "utf8",
      input: JSON.stringify({ API_URL, DB_URL: "postgresql://test:private@other.invalid/database" }),
    });
    assert.notEqual(status, 0);
    assert.match(stderr, /Expected sandbox/);
    assert.doesNotMatch(stderr, /private|ENOENT/);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import handle, { base, lookup, readTile } from "./lidar.mjs";

const prefix = "/" + base + "/";

test("every row is contiguous and alternates full and mobile windows", () => {
  let total = 0;
  for (let z = -39; z <= 39; z++) {
    let pos = 0;
    for (let x = -37; x <= 37; x++) {
      for (const ext of ["h", "m"]) {
        const tile = lookup(prefix + x * 256 + "_" + z * 256 + "." + ext);
        assert.equal(tile.start, pos);
        assert.ok(tile.url.endsWith("/row-" + (z + 39) + ".bin"));
        assert.equal(tile.range, pos + "-" + (pos + tile.size - 1));
        pos += tile.size;
        if (x === 37 && ext === "m") assert.equal(pos, tile.total);
      }
    }
    total += pos;
  }
  assert.equal(total, 1_796_753_133);
  assert.deepEqual(lookup("/" + base + "%2F0_0.m"), lookup(prefix + "0_0.m"));
});

test("reject non-canonical coordinates, other versions and additional arguments", async () => {
  for (const name of ["1_0.h", "9728_0.m", "-0_0.m", "00_256.h", "0_0.bin", "0_0.h?x", "0_0.h&url=test", "../0_0.m"])
    assert.equal(lookup(prefix + name), undefined);
  assert.equal(lookup("/api/lidar?tile=old/0_0.m"), undefined);
  for (const [method, url, status] of [["POST", prefix + "0_0.m", 405], ["GET", prefix + "x", 404]]) {
    let code;
    await handle({ method, url }, {
      setHeader: (k, v) => assert.equal(v, "no-store"),
      writeHead: c => { code = c; },
      end: () => assert.equal(code, status),
    });
  }
});

test("only the requested, verified byte range is returned", async () => {
  const tile = { ...lookup(prefix + "0_0.m"), range: "5-7", size: 3, total: 14,
    sha: createHash("sha256").update("abc").digest("hex") };
  function serve({ data = "abc", status = 206, range = "bytes 5-7/14" } = {}) {
    return async (url, init) => {
      assert.equal(url, tile.url);
      assert.equal(init.headers.Range, "bytes=5-7");
      assert.equal(init.credentials, "omit");
      return new Response(data, { status, headers: { "content-range": range, "content-length": data.length } });
    };
  }
  assert.equal((await readTile(tile, serve())).toString(), "abc");
  for (const options of [{ status: 200 }, { range: "bytes 6-8/14" }, { data: "ab" }, { data: "abd" }])
    await assert.rejects(readTile(tile, serve(options)), /terrain/);
});

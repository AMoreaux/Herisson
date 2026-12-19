import test from "node:test";
import assert from "node:assert/strict";
import { disconnectedParty, escapeOptions } from "./adventure-party.js";

test("the 180 seconds are real and a stale receipt grants no visit", () => {
  const ready = { confirmed: true, approved: "peak", receipt: "permit", members: [{ id: "1" }, { id: "2" }] };
  const lost = disconnectedParty(ready, 125, 179125);
  assert.equal(lost.remaining, 1);
  assert.equal(lost.paused, true);
  assert.equal(lost.receipt, null);
  assert.equal(lost.approved, null);
  assert.equal(lost.members.length, 2);
  const expired = disconnectedParty(lost, 125, 180125);
  assert.equal(expired.confirmed, false);
  assert.equal(expired.paused, false);
  assert.equal(expired.members.length, 0);
  assert.equal(expired.expired, true);
});

test("retreat is preferred to rescue until the old track is inaccessible", () => {
  const step = { x: 0, y: 0, gate: { minimum: 3 }, retreat: [-1, 1] };
  assert.deepEqual(escapeOptions(step, false), {});
  assert.deepEqual(escapeOptions(step, true), { retreat: "nord-ouest" });
  assert.deepEqual(escapeOptions({ ...step, stuck: true }, true), { freeRescue: true });
  assert.deepEqual(escapeOptions({ ...step, retreat: null }, true), { freeRescue: true });
  assert.deepEqual(escapeOptions({ ...step, gate: { minimum: 1 } }, true), {});
});

test("server and client use the same local game controls", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const sql = await source("../../supabase/migrations/20261219122000_adventure_party.sql");
  const map = JSON.parse(
    await source("../pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/massif.json"),
  );
  for (const [ring] of Object.values(map.glaciers)) {
    const expected = ring.map(([x, y]) => "(" + x + "," + y + ")").join(",");
    // SQL also accepts trailing decimal zeroes, which JSON discards.
    assert.ok(sql.replace(/\.0([,)])/g, "$1").includes(expected));
  }
  for (const [x, y] of map.summits) assert.ok(sql.includes("point(" + x + "," + y + ")"));
  const peaks = JSON.parse(await source("../../data/peaks.geojson"));
  for (const { id } of peaks.features) assert.ok(sql.includes("(" + id + ","));
});

import test from "node:test";
import assert from "node:assert/strict";
import { raceJournalCache } from "./commentary.mjs";
import { buildFrame, project } from "./race-views.mjs";

test("one live frame serves two competing bibs and a spectator without crossing private data", () => {
  const room = {
    id: "race", start: 0, route: "aneto", eventConfig: { mode: "aventure", seed: 777 },
    players: ["Ana", "Bob"].map((name, i) => ({
      name, owner: "owner-" + name, plan: { flasks: i + 1 }, commands: [],
      ability: { vo2: 52 }, checkpoint: { data: "private" },
      state: { status: "running", m: 20 + i, trace: [0, 20 + i], pace: 60 + i },
    })),
  };
  const frame = buildFrame(room, raceJournalCache(), { phase: "live", version: 5, now: 15000, dirty: true });
  const a = project(frame, "owner-Ana", true);
  const b = project(frame, "owner-Bob", false);
  const guest = project(frame, "spectator", true);

  assert.equal(guest.version, 6);
  assert.equal(guest.stream, "aneto:race");
  assert.equal(guest.me, undefined);
  assert.equal(a.stream, "aneto:race:owner-Ana");
  assert.equal(b.stream, undefined);
  assert.deepEqual([a.me.state.pace, b.me.state.pace], [60, 61]);
  assert.deepEqual(a.rows.map(row => [row.name, row.me]), [["Bob", false], ["Ana", true]]);
  assert.deepEqual(b.rows.map(row => row.me), [true, false]);
  assert.ok(guest.rows.every(row => !row.me));
  assert.doesNotMatch(JSON.stringify(guest), /owner-|flasks|pace|trace/);
  assert.doesNotMatch(JSON.stringify(frame), /checkpoint|ability|seed/);
});

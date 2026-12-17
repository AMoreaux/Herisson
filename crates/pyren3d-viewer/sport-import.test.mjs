import test from "node:test";
import assert from "node:assert/strict";
import {
  athleteSources,
  confirmRealEntry,
  requirement,
  resolveAthlete,
  sportButtons,
} from "./sport-import.js";

test("the activity controls retain their provider and accessible name with local logos", () => {
  const html = sportButtons();
  assert.match(html, /data-provider="strava"><img src="assets\/strava\.svg" alt="Strava">/);
  assert.match(html, /data-provider="coros"><img src="assets\/coros\.png" alt="COROS">/);
});

test("a closed registration or an existing confirmation cannot start another analysis", () => {
  const neverJoin = () => assert.fail("unexpected race entry");
  confirmRealEntry(null, AbortSignal.abort(), neverJoin);
  confirmRealEntry({ querySelector: () => ({}) }, new AbortController().signal, neverJoin);
});
test("eligibility explains missing data without inventing counts", () => {
  assert.match(requirement({ linked: false }), /Athlète/);
  assert.match(requirement({ linked: true, count: 5, scores: { climb: 2, endurance: 5 } }), /descente/);
  assert.match(
    requirement({ linked: true, eligible: true, count: 4, scores: { climb: 2, endurance: 5, descent: 3 } }),
    /Montée 25\/100 · Descente 50\/100 · Endurance 100\/100 · Technique commune 50\/100/,
  );
});

test("verified fractional levels display as whole points", () => {
  const label = requirement({
    linked: true,
    eligible: true,
    count: 5,
    scores: { climb: 3.92, descent: 1.12, endurance: 1 },
  });
  assert.match(label, /Montée 73\/100 · Descente 3\/100 · Endurance 0\/100/);
});

test("only the current connection supplies a synchronization preference", () => {
  const statuses = {
    coros: { link: "first", lastRead: "2026-01-03" },
    strava: { link: "second", lastRead: "2026-01-02" },
  };
  const profile = { strava_sync: { link: "second", fields: ["climb", "descent"] } };
  assert.deepEqual(athleteSources(profile, statuses), ["strava", "coros"]);
  profile.strava_sync.link = "old";
  assert.deepEqual(athleteSources(profile, statuses), ["coros", "strava"]);
  assert.deepEqual(athleteSources(profile, { coros: { link: null } }), []);
  assert.deepEqual(athleteSources(null, { strava: statuses.strava }), ["strava"]);
});

test("try another linked source only when needed and never combine scores", async () => {
  const stop = new AbortController();
  const sources = ["coros", "strava"];
  const calls = [];
  const eligible = { eligible: true, ticket: "t" };
  const partial = { linked: true, eligible: false, count: 4, scores: { climb: 2, descent: 3 } };
  const read = async (s) => {
    calls.push(s);
    return s === "coros" ? partial : eligible;
  };
  assert.equal((await resolveAthlete(sources, stop.signal, read)).source, "strava");
  assert.deepEqual(calls, sources);
  calls.length = 0;
  await resolveAthlete(["strava", "coros"], stop.signal, read);
  assert.deepEqual(calls, ["strava"]);
  const mixed = await resolveAthlete(sources, stop.signal, async (s) =>
    s === "coros" ? partial : { ...partial, scores: { endurance: 3 } },
  );
  assert.equal(mixed.data, undefined);
  assert.match(mixed.message, /COROS.*endurance.*Strava.*descente/);
  const stale = resolveAthlete(sources, stop.signal, read);
  stop.abort();
  await assert.rejects(stale, { name: "AbortError" });
});

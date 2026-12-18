import test from "node:test";
import assert from "node:assert/strict";
import {
  collectDetails,
  summarize,
  trainingSample,
} from "../../supabase/functions/_shared/coros/segments.js";
import { suggestions } from "../../supabase/functions/_shared/coros/data.js";
import { corosHistory, wellnessSummary } from "../../supabase/functions/coros/service.js";
import { readActivities } from "./calibration-panel.js";
import { calibrate, formOfDay } from "./calibration.js";
import { raceReference, predictFinish } from "./chrono.js";

const signal = new AbortController().signal;
const now = 1765000000;
const profile = { hr_rest: 50, hr_max: 190 };

test("advanced sample reserves recent runs, long efforts and both sports without exceeding quotas", async () => {
  const runs = Array.from({ length: 110 }, (_, i) => ({
    minutes: 30 + i,
    discipline: i % 5 ? "road" : "trail",
  }));
  for (const limit of [50, 60]) {
    const sample = trainingSample(runs, limit);
    assert.deepEqual(sample.slice(0, 18), runs.slice(0, 18));
    assert.equal(new Set(sample).size, limit);
    assert.ok(runs.slice(-18).every((r) => sample.includes(r)));
  }
  const load = async (r) => r;
  assert.equal((await collectDetails(runs, load, signal, true)).count, 36);
  const partial = await collectDetails(
    runs,
    async (r) => {
      if (r === runs[1]) throw Object.assign(Error(), { status: 429 });
      return r;
    },
    signal,
    true,
    true,
  );
  assert.equal(partial.skipped, 57);
  assert.equal(partial.outings.length, 2);
  assert.equal((await collectDetails(runs, load, signal, true, true, 50, 0)).skipped, 50);
});

test("detailed stream keeps elapsed motion across missing HR and measures one genuine recovery", () => {
  const pts = Array.from({ length: 1201 }, (_, i) => ({
    t: now + i,
    d: i * 3 - 2 * Math.max(0, Math.min(120, i - 90)),
    z: 800,
    cadence: 85,
    hr: i > 300 && i < 510 ? null : i >= 90 && i <= 210 ? 170 - (i - 90) / 2 : 170,
  }));
  const detail = summarize(pts, false, true);
  assert.deepEqual(detail.recovery, [{ peak: 170, drops: [15, 30, 60] }]);
  assert.equal(detail.segments.at(-1).active, 870);
  assert.equal(detail.segments.at(-1).cadence, 85);
  assert.equal(summarize(pts).recovery, undefined);
  assert.equal(summarize(pts).segments[0].active, undefined);
  pts[125].hr = null;
  assert.deepEqual(summarize(pts, false, true).recovery, []);
});

test("COROS accepts named, recent totals only and distinguishes threshold HR from pace", () => {
  const date = new Date("2025-01-08T10:00Z");
  const nights = Array.from(
    { length: 6 },
    (_, i) =>
      "--- 2025010" + (i + 3) + " ---\nTotal Sleep: " + (i === 5 ? 5 : 8) + "h 00m\nDeep Sleep: 1h 30m",
  ).join("\n");
  assert.deepEqual(wellnessSummary(nights, "Recovery: 42%", date), {
    sleepMin: 300,
    usualMin: 480,
    recovery: 42,
  });
  assert.deepEqual(
    wellnessSummary("20250108 Sleep: 23:00-07:00\nDeep Sleep: 2h 00m", "Recovery: 150%", date),
    {},
  );
  assert.deepEqual(wellnessSummary("20250101 Sleep: 7h 00m", "", date), {});
  const fitness = "Threshold Pace: 4:32 /km\nThreshold HR: 172 bpm";
  assert.equal(suggestions({ fitness }).find((r) => r.key === "threshold").value, 172);
  assert.equal(
    suggestions({ fitness: fitness.split("\n")[0] }).find((r) => r.key === "threshold").value,
    "4:32",
  );
});

test("wellness is separate, never requested from Strava or included in standard analysis", async () => {
  const calls = [];
  const read = async (name) => {
    calls.push(name);
    return "";
  };
  await corosHistory(read, signal, new Date(), true, true, true);
  assert.ok(calls.every((n) => n === "querySportRecords"));
  await corosHistory(read, signal, new Date(), true, true, false, true);
  assert.deepEqual(calls.slice(-2), ["queryDailyHealthData", "queryEvoLab"]);
  const sent = [];
  const call = async (uid, body, stop, service) => {
    if (body.action === "calibrate") sent.push([service, body.training, body.wellnessConsent]);
    return { link: "test", outings: [] };
  };
  await readActivities("uid", "coros", signal, () => {}, call);
  await readActivities("uid", "both", signal, () => {}, call, { training: true, wellness: true });
  assert.deepEqual(sent, [
    ["coros", undefined, undefined],
    ["coros", true, true],
    ["strava", true, undefined],
  ]);
});

function run(start, fall = 0, drop = 30) {
  return {
    start,
    discipline: "trail",
    source: "COROS",
    recovery: Array.from({ length: 2 }, () => ({ peak: 170, drops: [drop / 2, drop, drop * 1.5] })),
    segments: Array.from({ length: 90 }, (_, j) => ({
      t: start + j * 180,
      speed: j >= 30 ? 2 - fall : 2,
      active: j * 180,
      z: 900,
      grade: 0,
      hr: 155,
      map: 1,
      weather: {},
      cadence: 80,
    })),
  };
}
test("readiness uses only observed history, ignores duplicates and keeps fatigue transient", () => {
  assert.equal(formOfDay([run(now + 1)], profile, {}, now), null);
  const r = run(now - 18000);
  const a = formOfDay([r], profile, {}, now);
  assert.deepEqual(formOfDay([r, r], profile, {}, now), a);
  assert.equal(a.expires, (now + 43200) * 1000);
  assert.ok(a.fatigue > 0);
  const b = formOfDay([r], profile, { recovery: 60, sleepMin: 300 }, now);
  assert.ok(b.fatigue > a.fatigue && b.fatigue <= 100);
  assert.equal(formOfDay([], profile, { recovery: 95, sleepMin: 480 }, now).fatigue, 0);
});

test("durability and HR recovery are independent, held-out days affect checks only", () => {
  const replay = (rows) => ({ max: 190, rest: 50, predictions: rows.map(() => [2, 15]) });
  const score = (fall, drop, held = 0) =>
    calibrate(
      Array.from({ length: 10 }, (_, i) =>
        run(now - (10 - i) * 86400, i >= 8 ? held : fall, i >= 8 ? 30 : drop),
      ),
      replay,
    ).ratings;
  const good = score(0, 40),
    poor = score(0.35, 15);
  assert.ok(good.endurance.score > poor.endurance.score);
  assert.ok(good.recovery.score > poor.recovery.score);
  assert.equal(good.endurance.score, score(0, 15, 0.5).endurance.score);
  assert.equal(good.recovery.score, score(0.2, 40).recovery.score);
  assert.equal(good.endurance.checked, 2);
  assert.equal(good.endurance.range.length, 2);
  assert.equal(calibrate([run(now), run(now), run(now)], replay).ratings.recovery.score, undefined);
});

test("an isolated elapsed reference requires a confirmed similar race, without planned long stops", () => {
  const course = { m: 42000, up: 2400, race: true, trail: true };
  const prev = { ...course, elapsed: 18000 };
  const sim = { elapsed: 22000, moving: 21000 };
  const estimate = predictFinish([prev], course, sim);
  assert.ok(estimate.elapsed > prev.elapsed && estimate.elapsed < sim.elapsed);
  assert.equal(estimate.moving, undefined);
  for (const patch of [{ race: false }, { inferred: true }, { m: 38000 }, { up: 1900 }, { moving: 10000 }])
    assert.equal(raceReference([{ ...prev, ...patch }], course, sim.elapsed), null);
  assert.equal(raceReference([prev], { ...course, breaks: true }, sim.elapsed), null);
});

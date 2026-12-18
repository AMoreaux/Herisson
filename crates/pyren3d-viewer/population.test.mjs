import test from "node:test";
import assert from "node:assert/strict";
import { population } from "../../supabase/functions/_shared/coros/population.js";
import {
  contrastSignal,
  verticalSignal,
  rate,
  trainingVolume,
  ratingModel,
} from "../../supabase/functions/_shared/coros/ratings.js";
import { suggestions, records } from "../../supabase/functions/_shared/coros/data.js";
import { skills } from "./calibration.js";
import { qualify } from "../../server/qualification.mjs";
import { skillScore } from "./sport-import.js";
import { activityValues } from "./coros.js";
import { populationPatch } from "./profil.js";

test("independent Pikes Peak and Western States editions preserve the rank and centre of each indicator", () => {
  for (const [k, v] of Object.entries(population.control)) {
    const ref = population.reference[k];
    assert.ok(v.n > 250 && ref.n > 250);
    const signal = (x) =>
      k === "upper" || k === "endurance"
        ? contrastSignal(k === "upper" ? "altitude" : k, x - ref.q[3])
        : verticalSignal(k, x);
    const mapped = v.q.map((x) => 50 + 50 * signal(x));
    assert.ok(Math.abs(mapped[3] - 50) < 7);
    assert.ok(mapped[1] < 32 && mapped[5] > 68);
    assert.ok(mapped.every((x, i) => !i || x > mapped[i - 1]));
    assert.deepEqual(
      ref.q.map((x) => Math.round(50 + 50 * signal(x))),
      [5, 25, 37, 50, 63, 75, 95],
    );
  }
});

test("all nine skills shrink small samples, respect evidence and use consistent precision", () => {
  assert.equal(Object.keys(skills).length, 9);
  for (const key of Object.keys(skills)) {
    assert.equal(rate(key, [1, 1]), null);
    const full = rate(key, Array(12).fill(1));
    assert.ok(full.score > rate(key, [1, 1, 1]).score);
    assert.ok(full.score < 100);
    assert.ok(rate(key, Array(12).fill(1), true).score < full.score);
    assert.equal(rate(key, [0, 0, 0]).score, 50);
    assert.ok(rate(key, [-1, -1, -1]).score < 50);
  }
});

const now = Date.parse("2026-01-31T12:00Z") / 1000;
const run = (days, km = 10) => ({ start: now - days * 86400, km, minutes: 120 });
const runs = Array.from({ length: 12 }, (_, i) => run(i * 7, 26.5));

test("exposure uses calendar weeks and can never turn long outings into a maximum", () => {
  const v = trainingVolume([...runs, run(-1), run(84)], now);
  assert.deepEqual(v, { km: 26.5, active: 12, signal: 0 });
  assert.equal(trainingVolume([run(0), run(1), run(7)], now), null);
  assert.equal(trainingVolume([run(0, 200), run(7, 150), run(14, 150)], now).km, 12.5);
  const peak = trainingVolume(
    Array.from({ length: 84 }, (_, i) => run(i, 30)),
    now,
  );
  assert.equal(rate("endurance", [], true, peak).score, 58);
  assert.ok(rate("endurance", [-1, -1, -1], false, peak).score < 50);
  const quick = (minutes) => suggestions({ runs: runs.map((r) => ({ ...r, minutes })), now })[0].score;
  assert.equal(quick(45), quick(800));
  assert.equal(
    records(
      "1. Trail Run 2026-01-31\n Duration: 2:30:00 | Distance: 20.25 km\n LabelId: 1 | SportType: 102",
    )[0].km,
    20.25,
  );
});

test("import and competition share exact points across providers, each day counts once", () => {
  const laps = runs.slice(0, 4).map((r) => ({ ...r, climb: 720, descent: 1320 }));
  assert.deepEqual(suggestions({ laps: Array(4).fill(laps[0]) }), []);
  const data = { count: 12, rows: suggestions({ runs, laps, now }) };
  for (const service of ["strava", "coros"]) {
    const result = qualify(data, service);
    assert.ok(result.eligible);
    for (const row of activityValues(data, service).rows)
      assert.equal(skillScore(result.scores[row.key]), row.value);
    assert.deepEqual(activityValues({ rows: [{ key: "endurance", score: 100 }] }, service).rows, []);
  }
});

const row = {
  user_id: "u",
  mass_kg: 70,
  vo2max: 52,
  hr_max: 190,
  hr_rest: 52,
  consent_at: "2026-10-10",
  updated_at: "2026-10-10",
  aptitudes: { endurance: 5, climb: 4, descent: 4, heat: 2 },
  coros_sync: { link: "a", fields: ["endurance", "descent", "mass"] },
  strava_sync: { link: "b", fields: ["descent"] },
};
const data = {
  link: "a",
  rows: ["endurance", "climb", "heat", "descent"].map((key) => ({ key, score: 49, ratingModel })),
};
const current = () => "u";
test("upgrade only uniquely linked fields once, leaving manual and conflicting values alone", async () => {
  let calls = 0;
  const read = async (uid, body, signal, provider) => {
    calls++;
    assert.equal(provider, "coros");
    assert.deepEqual(body, { action: "read", link: "a" });
    return data;
  };
  const patch = await populationPatch(row, read, current);
  assert.deepEqual(patch, {
    aptitudes: { ...row.aptitudes, endurance: 2.96 },
    coros_sync: { ...row.coros_sync, population_v2: ["endurance"] },
  });
  assert.deepEqual(await populationPatch({ ...row, ...patch }, read, current), {});
  assert.deepEqual(await populationPatch({ ...row, consent_at: null }, read, current), {});
  assert.deepEqual(await populationPatch({ ...row, coros_sync: null, strava_sync: null }, read, current), {});
  assert.equal(calls, 1);
});
test("no migration on failure, stale response, changed account or broken link", async () => {
  for (const r of [
    { ...data, failed: true },
    { ...data, link: "other" },
    { ...data, rows: [{ key: "endurance", score: 45 }] },
  ])
    assert.deepEqual(await populationPatch(row, async () => r, current), {});
  assert.deepEqual(
    await populationPatch(
      row,
      async () => {
        throw Error("offline");
      },
      current,
    ),
    {},
  );
  let uid = "u";
  assert.deepEqual(
    await populationPatch(
      row,
      async () => {
        uid = "other";
        return data;
      },
      () => uid,
    ),
    {},
  );
});

import test from "node:test";
import assert from "node:assert/strict";
import { calibrate, distinctOutings, downhillDays, terrainIndex, weatherFor } from "./calibration.js";
import { corosHistory } from "../../supabase/functions/coros/service.js";
import { parseResponse } from "../../supabase/functions/_shared/coros/data.js";
import { collectStrava } from "../../supabase/functions/strava/service.js";
import { fitCourse, fitOuting } from "../../supabase/functions/_shared/coros/fit.js";
import { balanced, spread, summarize } from "../../supabase/functions/_shared/coros/segments.js";

const start = Math.floor(Date.now() / 1000) - 86400 * 60;
const signal = new AbortController().signal;
function activityFit(session = [], hr = 151) {
  const b = Buffer.alloc(12 + 18 + 12 * 181 + 2 + session.length);
  b[0] = 12;
  b[1] = 16;
  b.writeUInt32LE(b.length - 14, 4);
  b.write(".FIT", 8);
  b.set([64, 0, 0, 20, 0, 4, 253, 4, 134, 3, 1, 2, 5, 4, 134, 2, 2, 132], 12);
  for (let i = 0; i <= 180; i++) {
    const j = 30 + i * 12;
    b.writeUInt32LE(start - 631065600 + i * 5, j + 1);
    b[j + 5] = hr;
    b.writeUInt32LE(i * 1000, j + 6);
    b.writeUInt16LE(7500 + i * 5, j + 10);
  }
  b.set(session, b.length - 2 - session.length);
  let crc = 0;
  for (const byte of b.subarray(0, -2)) {
    crc ^= byte;
    for (let i = 8; i; i--) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  b.writeUInt16LE(crc, b.length - 2);
  return b;
}

test("COROS binary resources and Strava streams produce matching private summaries", async () => {
  const fit = activityFit();
  const result = {
    content: [
      { type: "text", text: "files" },
      { type: "resource", resource: { blob: fit.toString("base64") } },
    ],
  };
  const history = await corosHistory(async (name, args) => {
    if (name === "querySportRecords")
      return "1. Trail\n Duration: 15:00 | LabelId: 900719925474099314 | SportType: 102";
    assert.equal(name, "downloadActivityFitFiles");
    assert.equal(args.labelId, "900719925474099314");
    return parseResponse(JSON.stringify({ id: 1, result }), 1, true);
  }, signal);
  assert.equal(history.count, 1);
  assert.equal(history.outings[0].segments.length, 5);
  const data = (f) => ({ data: Array.from({ length: 181 }, (_, i) => f(i)) });
  const strava = await collectStrava(
    async (path) => {
      if (path.startsWith("/athlete/"))
        return [{ id: 1, type: "Run", moving_time: 900, start_date: new Date(start * 1000).toISOString() }];
      assert.match(path, /distance,heartrate,latlng/);
      return {
        time: data((i) => 5 * i),
        distance: data((i) => 10 * i),
        altitude: data((i) => 1000 + i),
        heartrate: data(() => 151),
      };
    },
    true,
    signal,
  );
  assert.equal(history.outings[0].discipline, "trail");
  assert.equal(strava.outings[0].discipline, "road");
  assert.deepEqual(strava.outings[0].segments, history.outings[0].segments);
  assert.equal(distinctOutings([...history.outings, ...strava.outings]).length, 1);
  assert.doesNotMatch(JSON.stringify(history), /labelId|900719925474099314|blob/);
  fit[40] ^= 1;
  assert.throws(() => fitOuting(fit));
  assert.throws(() => fitOuting(fit.subarray(0, 40)));
});

test("sampling spans a year with bounded reads, gaps and missing HR are not efforts", () => {
  const sample = spread(Array.from({ length: 300 }, (_, i) => i));
  assert.deepEqual([sample.length, sample[0], sample.at(-1)], [18, 0, 299]);
  const points = Array.from({ length: 600 }, (_, i) => ({ t: start + i, d: i * 2, z: 500, hr: 155 }));
  assert.equal(summarize(points).segments.length, 3);
  assert.equal(summarize(points.filter((_, i) => i % 100 > 25)), null);
  assert.equal(summarize(points.map((p) => ({ ...p, hr: null }))), null);
  assert.equal(summarize(points.map((p) => ({ ...p, moving: false }))), null);
});

test("maps by segment, leaves unknown terrain unknown and sends only a rounded cell to weather", async () => {
  const locate = terrainIndex({
    features: [
      {
        properties: { sac_scale: "alpine_hiking" },
        geometry: {
          type: "LineString",
          coordinates: [
            [0.51, 42.6],
            [0.52, 42.6],
          ],
        },
      },
    ],
  });
  assert.equal(locate([42.60001, 0.516]), 1.5);
  assert.equal(locate([42.602, 0.516]), null);
  const run = { segments: [{ t: start, fix: [42.61234, 0.54321], hr: 170, z: 1500, heading: Math.PI }] };
  await weatherFor(run, signal, async (url, options) => {
    assert.doesNotMatch(url, /61234|54321|hr=/);
    assert.equal(options.credentials, "omit");
    assert.equal(new URL(url).searchParams.get("latitude"), "42.6");
    return Response.json({
      elevation: 500,
      hourly: {
        time: [Math.floor((start + 90) / 3600) * 3600],
        temperature_2m: [25],
        relative_humidity_2m: [70],
        wind_speed_10m: [2],
        wind_direction_10m: [180],
        precipitation: [0],
        shortwave_radiation: [500],
      },
    });
  });
  assert.equal(run.segments[0].weather.temp, 18.5);
  assert.equal(run.segments[0].weather.alignment, 1);
  const missing = { segments: [{ t: start, z: 1000 }] };
  await weatherFor(missing, signal, () => assert.fail("no location"));
  assert.equal(missing.segments[0].weather, undefined);
});

const replay = (windows, scores) => ({
  rest: 50,
  max: 190,
  predictions: windows.map((p) => [p.grade > 0 && scores.climb ? 2.1 : 2, p.weather?.temp ?? null]),
});
const makeRun = (i) => ({
  start: start + i * 86400,
  segments: Array.from({ length: 40 }, (_, j) => ({
    t: start + i * 86400 + j * 180,
    speed: 2.2,
    hr: 155,
    z: 600,
    grade: j % 4 === 0 ? -0.12 : 0.12,
    map: 1,
    weather: { temp: 15 },
  })),
});

test("independent days drive confidence and held-out performances cannot change the fitted scores", () => {
  const runs = Array.from({ length: 15 }, (_, i) => makeRun(i));
  const result = calibrate(runs, replay);
  assert.deepEqual([result.train, result.held], [12, 3]);
  assert.ok(result.validation.after < result.validation.before);
  assert.equal(result.ratings.climb.confidence, "Élevée");
  assert.equal(result.ratings.heat.score, undefined);
  assert.equal(result.ratings.technique.score, undefined);
  assert.equal(result.ratings.altitude.score, undefined);
  assert.equal(result.ratings.digestion.score, undefined);
  for (const r of runs.slice(-3)) for (const p of r.segments) p.speed = 1.6;
  const changed = calibrate(runs, replay);
  assert.equal(changed.ratings.climb.score, result.ratings.climb.score);
  assert.notEqual(changed.ratings.climb.confidence, "Élevée");
  assert.ok(changed.validation.after > changed.validation.before);
  assert.equal(calibrate([makeRun(1), makeRun(1), makeRun(2)], replay).ratings.climb.score, undefined);
});

test("all nine ratings require the right evidence, including self-reports and matched controls", () => {
  const runs = Array.from({ length: 30 }, (_, i) => {
    const r = makeRun(i);
    r.poles = i % 2 ? "yes" : "no";
    r.carbs = 65;
    r.gut = "ok";
    for (const [j, p] of r.segments.entries()) {
      if (j === 0) Object.assign(p, { peak: 161, drop: 26 });
      if (j >= 4 && j < 8) p.map = 1.4;
      if (j >= 8 && j < 12) p.weather.temp = 29;
      if (j >= 12 && j < 16) p.z = 2000;
    }
    return r;
  });
  for (const [key, r] of Object.entries(calibrate(runs, replay).ratings))
    assert.ok(Number.isInteger(r.score) && r.score >= 0 && r.score <= 100, key);
  runs.forEach((r) => {
    r.poles = "yes";
    r.gut = "";
    r.tired = "high";
  });
  for (const r of Object.values(calibrate(runs, replay).ratings)) assert.equal(r.score, undefined);
});

test("extended history preserves the rare discipline, no extra reads by default", async () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ discipline: i < 10 ? "trail" : "road", i }));
  const mixed = balanced(rows, 36);
  assert.equal(new Set(mixed).size, 36);
  assert.equal(mixed.filter((r) => r.discipline === "trail").length, 10);
  assert.equal(mixed.at(-1).i, 59);
  const read = async (name) => {
    if (name === "querySportRecords")
      return rows
        .map(
          ({ i, discipline }) =>
            i +
            1 +
            ". Run\n Duration: 15:00 | LabelId: " +
            (i + 1) +
            " | SportType: " +
            (discipline === "road" ? 100 : 102),
        )
        .join("\n");
    return activityFit();
  };
  assert.equal((await corosHistory(read, signal)).count, 18);
  const full = await corosHistory(read, signal, new Date(), true);
  assert.equal(full.outings.length, 36);
  assert.equal(full.outings.filter((r) => r.discipline === "trail").length, 10);
});

const scaled = (windows) => ({
  rest: 50,
  max: 190,
  predictions: windows.map((p) => [2 * (p.factor ?? 1), null]),
});
function mixedRuns() {
  return Array.from({ length: 20 }, (_, i) => {
    const run = makeRun(i);
    run.discipline = i % 2 ? "trail" : "road";
    for (const p of run.segments) {
      p.map = null;
      p.speed = i % 2 ? 1.4 : 2.2;
    }
    return run;
  });
}
test("fit two independent baselines before skills without learning from holdout or previous fits", () => {
  const runs = mixedRuns();
  const a = calibrate(runs, scaled);
  assert.equal(a.efficiency.road.n, 8);
  assert.equal(a.efficiency.trail.n, 8);
  assert.ok(a.efficiency.road.factor > 1 && a.efficiency.trail.factor < 0.8);
  assert.ok(a.validation.road.adjusted < a.validation.road.before);
  assert.ok(a.validation.trail.after < a.validation.trail.before);
  assert.ok(Math.abs(a.ratings.climb.score - 50) < 6);
  assert.deepEqual(calibrate(runs, scaled), a);
  for (const r of runs.slice(-4)) for (const p of r.segments) p.speed = 3;
  const b = calibrate(runs, scaled);
  assert.deepEqual(b.efficiency, a.efficiency);
  assert.equal(b.ratings.climb.score, a.ratings.climb.score);
  assert.ok(b.validation.trail.after > b.validation.trail.before);
});
test("manual corrections, map, unknown surfaces, fatigue exclusions and independent days", () => {
  const runs = mixedRuns();
  for (const run of runs) for (const p of run.segments) p.map = 1;
  runs[0].surface = runs[1].surface = runs[2].surface = 1.18;
  runs[2].tired = "high";
  assert.deepEqual(calibrate(runs, scaled).efficiency.trail, { n: 2 });
  runs[3].surface = 1.18;
  assert.equal(calibrate(runs, scaled).efficiency.trail.n, 3);
  runs[3].start = runs[0].start;
  assert.deepEqual(calibrate(runs, scaled).efficiency.trail, { n: 2 });
  const unknown = mixedRuns().map((r) => ({ ...r, discipline: null }));
  assert.deepEqual(calibrate(unknown, scaled).efficiency, { road: { n: 0 }, trail: { n: 0 } });
});

test("local FIT session enums distinguish road and trail and reject rides", () => {
  const withSport = (sport, type) => activityFit([65, 0, 0, 18, 0, 2, 5, 1, 0, 6, 1, 0, 1, sport, type]);
  assert.equal(fitOuting(withSport(1, 3)).discipline, "trail");
  assert.equal(fitOuting(withSport(1, 2)).discipline, "road");
  assert.equal(fitOuting(withSport(1, 0)).discipline, undefined);
  assert.throws(() => fitOuting(withSport(2, 7)));
});

test("calibration only reads selected services through a verified account link", async () => {
  const { readActivities } = await import("./calibration-panel.js");
  const calls = [];
  const call = async (uid, body, stop, service) => {
    assert.equal(uid, "runner");
    assert.equal(stop, signal);
    calls.push([service, body]);
    if (service === "strava") return { link: null };
    if (body.action === "status") return { link: "linked" };
    return { link: "linked", outings: [{ start }] };
  };
  const read = (uid, source) => readActivities(uid, source, signal, () => {}, call);
  await assert.rejects(read("", "both"));
  await assert.rejects(read("runner", "files"));
  await assert.rejects(read("runner", "other"));
  assert.equal(calls.length, 0);
  assert.deepEqual(await read("runner", "both"), {
    all: [{ start, source: "COROS" }],
    warnings: ["Strava non connecté."],
  });
  assert.deepEqual(calls, [
    ["coros", { action: "status" }],
    ["coros", { action: "calibrate", link: "linked", consent: true, extended: true, timings: true }],
    ["strava", { action: "status" }],
  ]);
});

test("calibration never mixes accounts or falls back to another source", async () => {
  const { readActivities } = await import("./calibration-panel.js");
  const read = async (uid, body, stop, source) => {
    assert.equal(source, "strava");
    if (body.action === "status") return { link: "before" };
    return { link: "after", outings: [{ start }] };
  };
  const result = await readActivities("runner", "strava", signal, () => {}, read);
  assert.deepEqual(result.all, []);
  assert.equal(result.warnings.length, 1);
  await assert.rejects(readActivities("runner", "both", AbortSignal.abort(), () => {}, read), { name: "AbortError" });
});

test("FIT outcome uses all records, and course geometry is unchanged without heart rate", async () => {
  const session = Buffer.alloc(32);
  session.set([65, 0, 0, 18, 0, 5, 5, 1, 0, 6, 1, 0, 7, 4, 134, 9, 4, 134, 22, 2, 132, 1, 1, 3]);
  session.writeUInt32LE(940000, 24);
  session.writeUInt32LE(180000, 28);
  const fields = Buffer.concat([session, Buffer.from([180, 0])]);
  const fit = activityFit(fields);
  const stats = { m: 1800, up: 180, moving: 900, elapsed: 940 };
  assert.deepEqual(fitCourse(fit), fitCourse(activityFit(fields, 255)));
  assert.deepEqual(fitCourse(fit).finish, stats);
  assert.equal(fitOuting(fit).finish, undefined);
  assert.deepEqual(fitOuting(fit, true).finish, stats);
  const history = await corosHistory(
    async (name) =>
      name === "querySportRecords" ? "1. Trail\n Duration: 15:00 | LabelId: 134 | SportType: 102" : fit,
    signal,
    new Date(),
    true,
    true,
  );
  assert.deepEqual(history.outings[0].finish, stats);
});

test("Strava totals require the timing option and include stopped time", async () => {
  const data = (f) => ({ data: Array.from({ length: 181 }, (_, i) => f(i)) });
  const get = async (path) =>
    path.startsWith("/athlete/")
      ? [
          {
            id: 1,
            type: "Run",
            moving_time: 900,
            workout_type: 1,
            elapsed_time: 980,
            distance: 1800,
            total_elevation_gain: 180,
            start_date: new Date(start * 1000).toISOString(),
          },
        ]
      : {
          time: data((i) => 5 * i),
          distance: data((i) => 10 * i),
          altitude: data((i) => 1000 + i),
          heartrate: data(() => 151),
        };
  const untimed = (await collectStrava(get, true, signal, true)).outings[0];
  assert.equal(untimed.finish, undefined);
  assert.equal(untimed.kind, undefined);
  assert.equal((await collectStrava(get, true, signal, true, true)).outings[0].kind, "race");
  for (const [workout_type, expected] of [
    [2, "training"],
    [3, "training"],
    [0, undefined],
    [11, undefined],
  ]) {
    const read = async (path) =>
      path.startsWith("/athlete/") ? [{ ...(await get(path))[0], workout_type }] : get(path);
    assert.equal((await collectStrava(read, true, signal, true, true)).outings[0].kind, expected);
  }
  assert.deepEqual((await collectStrava(get, true, signal, true, true)).outings[0].finish, {
    m: 1800,
    up: 180,
    moving: 900,
    elapsed: 980,
  });
});

test("deduplication keeps the watch times and Strava tag in either order", () => {
  const coros = {
    source: "COROS",
    start,
    segments: [{ t: start }],
    finish: { m: 10000, moving: 3500, elapsed: 5100 },
  };
  const strava = { ...coros, kind: "race", source: "Strava", finish: { ...coros.finish, moving: 5100 } };
  for (const order of [
    [coros, strava],
    [strava, coros],
  ]) {
    const dist = distinctOutings(order);
    assert.equal(dist.length, 1);
    assert.equal(dist[0].kind, "race");
    assert.equal(dist[0].finish.moving, 3500);
  }
  assert.equal(
    distinctOutings([coros, { ...strava, finish: { ...strava.finish, m: 2000 } }])[0].kind,
    undefined,
  );
  assert.equal(coros.kind, undefined);
});

test("COROS retains a long timer interruption only with explicit timing consent", () => {
  const fields = Buffer.alloc(37);
  fields.set([65, 0, 0, 18, 0, 6, 5, 1, 0, 6, 1, 0, 7, 4, 134, 8, 4, 134, 9, 4, 134, 22, 2, 132, 1, 1, 3]);
  fields.writeUInt32LE(1500000, 27);
  fields.writeUInt32LE(900000, 31);
  const fit = activityFit(Buffer.concat([fields.subarray(0, 35), Buffer.from([32, 191, 2, 0, 180, 0])]));
  assert.equal(fitOuting(fit).finish, undefined);
  assert.equal(fitOuting(fit, true).finish.timerOff, 600);
});

test("downhill history counts observed descent once across providers, with no route or HR", () => {
  const now = 1800000000;
  const t = now - 90000;
  const a = { t, speed: 3, grade: -0.1, hr: 155, fix: [43, 0] };
  const b = { ...a, t: t + 180, grade: -0.05 };
  const recorded = { start: t, segments: [a, a, b] };
  const other = { start: t, segments: [a] };
  assert.deepEqual(downhillDays([other, recorded], now), [[1, 81, 54]]);
  assert.deepEqual(downhillDays([recorded, other], now + 83 * 86400), []);
});

test("downhill history ignores noise, missing windows, climbs and future data", () => {
  const now = 1800000000;
  const rows = [0.2, 0, -0.01, NaN, -0.5, -0.02, -0.2, -0.3].map((grade, i) => ({
    t: now - (7 - i) * 180, grade, speed: i === 5 ? 1 : 2,
  }));
  assert.deepEqual(downhillDays([{ start: rows[0].t, segments: rows }], now), [[0, 72, 72]]);
  assert.deepEqual(downhillDays([], now), []);
});

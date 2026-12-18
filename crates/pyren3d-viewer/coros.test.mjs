import test from "node:test";
import assert from "node:assert/strict";
import {
  records,
  lapSummary,
  observation,
  suggestions,
  collect,
  reader,
  parseResponse,
} from "../../supabase/functions/_shared/coros/data.js";
import { register } from "./coros-client.js";
import { activityValues, importPlan, selectActivityRow } from "./coros.js";

const sport = (id, type = 102, duration = "2:35:10") =>
  "1. Trail Run\n   Duration: " +
  duration +
  " | Distance: 18.00 km\n   LabelId: " +
  id +
  " | SportType: " +
  type +
  "\n";
const lap = { avgHr: 151, maxHr: 177, time: 600, elevGain: 160, totalDescent: 10 };
const lapData = { lapGroups: [{ laps: [lap, { ...lap, elevGain: 5, totalDescent: 210 }] }] };
const id = "90071992547409931234";
const get = (rows, key) => rows.find((r) => r.key === key)?.value;
const rpc = (text) =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }] } });

test("COROS JSON, text and streamed tool replies match the request id", () => {
  assert.equal(parseResponse(rpc(JSON.stringify("Weight: 68.5 kg")), 1), "Weight: 68.5 kg");
  assert.deepEqual(
    parseResponse("event: message\r\ndata: " + rpc(JSON.stringify(lapData)) + "\r\n\r\n", 1),
    lapData,
  );
  assert.throws(() => parseResponse(rpc("invalid"), 2));
  assert.throws(() => parseResponse('{"id":1,"result":{"isError":true}}', 1));
});
test("COROS profile accepts only compatible values and units, ignores missing days", () => {
  const data = {
    user: "Weight: 68.5 kg\nBirthday: 1996-02-01 (Age: 30)",
    fitness: "VO2max: 51\nThreshold Pace: 4:12 /km",
    rest: "2026-10-12: 55 bpm\n2026-10-13: No data\n2026-10-14: 49 bpm\n2026-10-15: 0 bpm",
  };
  const rows = suggestions(data);
  assert.deepEqual(
    rows.map((r) => r.value),
    [68.5, 30, 51, 52, "4:12"],
  );
  assert.deepEqual(
    suggestions({ user: "Weight: 160 lbs", fitness: "VO2max: 99\nThreshold Pace: 4:67 /km" }),
    [],
  );
  assert.deepEqual(suggestions({}), []);
});
test("keep exact COROS ids, skip duplicate, short and non-running activities", () => {
  assert.deepEqual(records(sport(id) + sport(id) + sport("12", 200) + sport("34", 100, "08:00")), [
    { labelId: id, sportType: 102, minutes: 155 + 10 / 60 },
  ]);
});
test("optional skills require repeated evidence and never infer unrelated traits", () => {
  const sample = lapSummary(lapData);
  assert.deepEqual(sample, { peak: 177, climb: 900, descent: 1230 });
  assert.deepEqual(lapSummary({ lapGroups: [{ laps: [{ ...lap, time: 20, maxHr: 245 }] }] }), {
    peak: 0,
    climb: 0,
    descent: 0,
  });
  assert.equal(suggestions({ laps: [sample] }).length, 0);
  const rows = suggestions({
    laps: [sample, sample, { ...sample, peak: 223 }],
    runs: [{ minutes: 200 }, { minutes: 90 }, { minutes: 40 }],
  });
  assert.equal(get(rows, "hrmax"), 177);
  assert.equal(get(rows, "endurance"), 3);
  assert.equal(get(rows, "climb"), 4);
  assert.equal(get(rows, "descent"), 4);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((r) => r.estimate));
});
test("90 day scan prioritizes trail outings and bounds requests even with partial failures", async () => {
  const ids = [];
  const read = async (name, args) => {
    if (name === "querySportRecords") {
      assert.deepEqual([args.startDate, args.endDate], ["20260917", "20261215"]);
      return Array.from({ length: 10 }, (_, i) => sport(String(i), i === 8 ? 102 : 100)).join("");
    }
    if (name === "queryEvoLab") throw Error("offline");
    if (name === "queryActivityLapData") {
      ids.push(args.labelId);
      return lapData;
    }
    return "";
  };
  const result = await collect(read, new AbortController().signal, () => {}, new Date(2026, 11, 15));
  assert.equal(result.failed, 1);
  assert.deepEqual(ids, ["8", "0", "1", "2", "3", "4"]);
  assert.equal(get(result.rows, "climb"), 4);
  await assert.rejects(
    collect(read, AbortSignal.abort(), () => {}),
    { name: "AbortError" },
  );
});
test("refuse unexpected issuers and writes before transmitting any credentials", async (t) => {
  const signal = new AbortController().signal;
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ authorization_servers: ["https://example.org"] }),
  );
  await assert.rejects(register(signal, "https://localhost/coros-return.html"), /non reconnu/);
  assert.throws(() => reader("https://example.org", "test", signal));
  await assert.rejects(
    reader("https://mcpeu.coros.com", "test", signal)("createTrainingPlan"),
    /non autorisée/,
  );
  assert.equal(mock.mock.callCount(), 1);
});

test("COROS imports eight values and keeps observed peaks out of the profile", async () => {
  const sample = lapSummary(lapData);
  const rows = suggestions({
    user: "Weight: 68.5 kg\nBirthday: 1996-02-01 (Age: 30)",
    fitness: "VO2max: 51\nThreshold Pace: 4:12 /km",
    rest: "2026-10-12: 55 bpm",
    laps: [sample, sample, sample],
    runs: [{ minutes: 200 }, { minutes: 90 }, { minutes: 40 }],
  });
  assert.equal(rows.length, 9);
  const result = activityValues({ rows }, "coros");
  assert.equal(result.peak, 177);
  assert.equal(result.rows.length, 8);
  assert.equal(get(result.rows, "hrmax"), undefined);
  assert.equal(get(result.rows, "climb"), 73);
  assert.equal(get(result.rows, "descent"), 65);
  assert.equal(get(result.rows, "endurance"), 46);
  assert.equal(get(activityValues({ rows }, "strava").rows, "hrmax"), 177);
  for (const row of result.rows) {
    for (const old of ["", "3"]) {
      const field = { ...row };
      selectActivityRow(field, old, "coros", null);
      assert.equal(field.selected, true, field.key);
    }
  }
});

test("saved choices, unchecked values and edits take precedence over COROS defaults", async () => {
  for (const fields of [[], ["mass"]]) {
    const row = { key: "hrmax", estimate: true };
    selectActivityRow(row, "183", "coros", fields);
    assert.equal(row.selected, false);
  }
  const row = { key: "climb", estimate: true };
  selectActivityRow(row, "3", "coros", ["climb"]);
  assert.equal(row.selected, true);
  row.selected = false;
  selectActivityRow(row, "3", "coros", null);
  assert.equal(row.selected, false);
  row.selected = true;
  selectActivityRow(row, "4", "coros", null);
  assert.equal(row.selected, false);
  const strava = { key: "climb", estimate: true };
  selectActivityRow(strava, "3", "strava", null);
  assert.equal(strava.selected, false);
});

test("one rounded observation per grade, no location or identifier", () => {
  const l = { ...lap, time: 400, distance: 100000, avgPace: 400, labelId: id, lat: 1 };
  const entry = { lapGroups: [{ laps: [l, l, { ...l, distance: 1000 },
    { ...l, time: 800, avgPace: 800, totalDescent: 156 },
    { ...l, elevGain: 0, totalDescent: 110 }] }] };
  assert.deepEqual(observation(entry), {
    climb: { grade: 0.15, speed: 2.5, hr: 151 },
    descent: { grade: -0.11, speed: 2.5, hr: 151 },
  });
  assert.deepEqual(observation(lapData), {});
});

test("every trail score is reachable without a cliff at the former thresholds", () => {
  const seen = { climb: new Set(), descent: new Set(), endurance: new Set() };
  for (let n = 10; n <= 2000; n++) {
    const rows = suggestions({
      runs: [{ minutes: 10 }, { minutes: n }, { minutes: 2880 }],
      laps: [{ climb: 10, descent: 10 }, { climb: n, descent: n }, { climb: 3000, descent: 3000 }],
    });
    for (const { key, score } of rows) seen[key].add(score);
  }
  for (const values of Object.values(seen))
    assert.deepEqual([...values], Array.from({ length: 101 }, (_, i) => i));
  const climb = (n) => suggestions({ laps: Array(3).fill({ climb: n }) })[0].score;
  assert.deepEqual([799, 800, 810, 820].map(climb), [62, 63, 64, 65]);
});

test("old imports, valid zero and incomplete or invalid evidence stay distinct", () => {
  const rows = [
    { key: "climb", value: 1, score: 0 },
    { key: "descent", value: 4 },
    { key: "endurance", value: 4, score: 101 },
  ];
  for (const service of ["coros", "strava"]) {
    const result = activityValues({ rows }, service);
    assert.deepEqual(result.rows.map((r) => [r.value, r.unit]), [[0, "/100"], [75, "/100"]]);
  }
  assert.deepEqual(suggestions({
    runs: [{ minutes: 45 }, { minutes: 120 }, { minutes: NaN }],
    laps: [{ climb: 700 }, { climb: 900 }, { climb: Infinity }],
  }), []);
});

test("the current COROS tools provide VO2max, threshold and measured resting HR", async (t) => {
  const calls = [];
  const replies = {
    queryUserInfo: "Weight: 68 kg\nBirthday: 1996-02-01 (Age: 30)",
    queryEvoLab: "Fitness Assessment Overview\nVO2max: 51\nThreshold Pace: 4:12 /km",
    queryDailyHealthData: [
      "--- 20261215 ---", "Heart Rate: Avg 83 bpm | Min 41 bpm | Max 153 bpm", "Test RHR: No data",
      "--- 20261214 ---", "Test RHR: 52 bpm",
      "--- 20261213 ---", "Test RHR: 48 bpm",
      "--- 20261213 ---", "Test RHR: 48 bpm",
      "--- 20261212 ---", "Test RHR: 0 bpm",
    ].join("\r\n"),
    querySportRecords: "",
  };
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { id, params } = JSON.parse(init.body);
    calls.push(params);
    const text = replies[params.name];
    return Response.json({ id, result: { isError: text === undefined, content: [{ type: "text", text: JSON.stringify(text) }] } });
  });
  const signal = new AbortController().signal;
  const data = await collect(reader("https://mcpeu.coros.com", "test", signal), signal, () => {});
  assert.equal(data.failed, 0);
  assert.deepEqual(calls.find(p => p.name === "queryEvoLab").arguments, { section: "overview" });
  assert.deepEqual(calls.find(p => p.name === "queryDailyHealthData").arguments, { metrics: "heartRate", days: 14 });
  assert.deepEqual(data.rows.map(row => row.value), [68, 30, 51, 50, "4:12"]);
});

test("COROS never substitutes a daily minimum or average for an absent resting test", () => {
  const rest = "--- 20261217 ---\nHeart Rate: Avg 63 bpm | Min 39 bpm | Max 185 bpm\nTest RHR: No data";
  assert.deepEqual(suggestions({ rest }), []);
});

test("the first import fills blanks, preserves manual values and distinguishes neutral scores", () => {
  const info = { active: "none", draft: {}, sheet: { sources: {} } };
  const climb = { key: "climb", unit: "/100", value: 62 };
  const max = { key: "hrmax", value: 191 };
  assert.equal(importPlan(climb, "50", info), "fill");
  assert.equal(importPlan(climb, "45", info), "review");
  assert.equal(importPlan(max, "", info), "fill");
  assert.equal(importPlan(max, "184", info), "review");
  info.draft.hr_max_estimated = true;
  assert.equal(importPlan(max, "184", info), "fill");
  info.sheet.sources = { climb: "coros", hrmax: "strava" };
  assert.equal(importPlan(climb, "50", info), "review");
  assert.equal(importPlan(max, "184", info), "review");
  info.sheet.sources = {};
  info.active = "server";
  assert.equal(importPlan(climb, "50", info), "review");
  assert.equal(importPlan(max, "184", info), "review");
});

test("compact comparisons distinguish formatting, small gaps and different threshold modes", () => {
  const plan = (key, old, value) => importPlan({ key, value }, old, { active: "server" });
  assert.equal(plan("mass", "68,2", 68.2), "same");
  assert.equal(plan("threshold", "4:02", "4:02"), "same");
  assert.equal(plan("threshold", "3:59", "4:02"), "minor");
  assert.equal(plan("threshold", "3:59", "4:04"), "review");
  assert.equal(plan("threshold", "165", "2:45"), "review");
  assert.equal(plan("threshold", "2:45", 165), "review");
  assert.equal(plan("threshold", "165", 165), "same");
  assert.equal(plan("descent", "77", 73), "minor");
  assert.equal(plan("descent", "77", 72), "review");
  assert.equal(plan("hrrest", "49", 52), "review");
  assert.equal(plan("age", "unknown", 30), "review");
});

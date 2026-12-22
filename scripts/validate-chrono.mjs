// Local, chronological benchmark. No API calls, GPS exports or target HR data.
// See docs/calibration.md for cohort selection and reconstruction assumptions.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fitCourse, fitOuting } from "../supabase/functions/_shared/coros/fit.js";
import { calibrate, terrainIndex } from "../crates/pyren3d-viewer/calibration.js";
import { finishRow, predictFinish } from "../crates/pyren3d-viewer/chrono.js";

const [folder, profilePath, cut, binary = "target/release/examples/chrono"] = process.argv.slice(2);
if (!folder || !profilePath || !Number.isInteger(Number(cut)) || Number(cut) < 5)
  throw Error("Usage: node scripts/validate-chrono.mjs FIT_FOLDER PROFILE_JSON TRAIN_COUNT [BINARY]");
const profile = JSON.parse(readFileSync(profilePath));
const engine = (payload) =>
  JSON.parse(
    execFileSync(binary, {
      input: JSON.stringify(payload) + "\n",
      maxBuffer: 16_000_000,
    }),
  );
const runs = readdirSync(folder)
  .filter((name) => name.toLowerCase().endsWith(".fit"))
  .map((name) => {
    const path = join(folder, name);
    const { day, geometry, discipline, finish } = fitCourse(readFileSync(path));
    return { path, day, geometry, trail: discipline === "trail", finish };
  })
  .sort((a, b) => a.day.localeCompare(b.day));
if (runs.length <= Number(cut) || new Set(runs.map((r) => r.day)).size !== runs.length)
  throw Error("Une sortie par date UTC et au moins un contrôle sont nécessaires.");
const training = runs.slice(0, Number(cut)),
  test = runs.slice(Number(cut));
const locate = terrainIndex(
  JSON.parse(readFileSync(new URL("../crates/pyren3d-viewer/assets/trails.geojson", import.meta.url))),
);
const observations = training
  .map(({ path, trail }) => {
    const r = fitOuting(readFileSync(path), true);
    if (!r) return null;
    for (const p of r.segments) {
      p.map = p.fix ? locate(p.fix) : null;
      delete p.fix;
      delete p.heading;
    }
    return { ...r, source: "FIT", discipline: trail ? "trail" : "road" };
  })
  .filter(Boolean);
const { efficiency, ratings } = calibrate(observations, (windows, scores) =>
  engine([profile, windows, scores]),
);
const fitted = {
  ...profile,
  efficiency: Object.fromEntries(Object.entries(efficiency).map(([k, v]) => [k, v.factor ?? 1])),
  aptitudes: Object.fromEntries(
    Object.entries(ratings)
      .filter(([, v]) => v.score != null)
      .map(([k, v]) => [k, 1 + v.score / 25]),
  ),
};
const history = observations.filter((r) => r.finish).map((r) => finishRow(r, profile));
const comparisons = test.map(({ geometry, trail, finish }) => {
  const baseline = engine({ profile: fitted, trail, points: geometry });
  const { m, up } = finish;
  const predicted = predictFinish(history, { m, up, trail }, baseline);
  return { trail, baseline, forecast: predicted ?? baseline, adjusted: !!predicted, observed: finish };
});
function metrics(rows, key, field) {
  const median = (a) => {
    a.sort((x, y) => x - y);
    return (a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2;
  };
  const errors = rows.map((r) => Math.abs(r[key][field] - r.observed[field]));
  return {
    medianPercent: median(errors.map((x, i) => (100 * x) / rows[i].observed[field])),
    medianSeconds: median(errors),
    meanSeconds: errors.reduce((a, b) => a + b, 0) / rows.length,
  };
}
const report = {};
for (const [group, rows] of Object.entries({
  all: comparisons,
  trail: comparisons.filter((x) => x.trail),
  road: comparisons.filter((x) => !x.trail),
})) {
  if (!rows.length) continue;
  report[group] = { n: rows.length, adjusted: rows.filter((r) => r.adjusted).length };
  for (const field of ["elapsed", "moving"]) {
    report[group][field] = {
      baseline: metrics(rows, "baseline", field),
      forecast: metrics(rows, "forecast", field),
      improved: rows.filter(
        (r) =>
          Math.abs(r.forecast[field] - r.observed[field]) < Math.abs(r.baseline[field] - r.observed[field]),
      ).length,
    };
  }
}
console.log(JSON.stringify({ training: training.length, report, comparisons }, null, 2));

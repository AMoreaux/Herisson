import { readFileSync } from "node:fs";
import { catalogueEntries } from "../crates/pyren3d-viewer/itineraries.js";
import { raceAtlas } from "../crates/pyren3d-viewer/race-routes.js";
import { distances } from "../crates/pyren3d-viewer/course-map.js";
import { courses, MAX_SECTORS } from "../crates/pyren3d-viewer/race-catalog.js";

// Split the frozen elevation profile at the largest changes in grade. Pin the
// summit and ignore small undulations or short fragments near another split.
export function splitCourse(course, elevation) {
  const { m, summit } = course;
  const max = Math.min(MAX_SECTORS, Math.max(1, Math.floor(m / 2500)));
  const boundaries = [0, m];
  if (max > 1 && summit >= 800 && m - summit >= 800) boundaries.splice(1, 0, summit);
  while (boundaries.length <= max) {
    let best = 40;
    let split;
    for (let i = 1; i < boundaries.length; i++) {
      const start = boundaries[i - 1],
        end = boundaries[i];
      const slope = (elevation[end] - elevation[start]) / (end - start);
      for (let j = Math.ceil((start + 800) / 50) * 50; j <= end - 800; j += 50) {
        const deviation = Math.abs(elevation[j] - elevation[start] - (j - start) * slope);
        if (deviation > best) {
          split = j;
          best = deviation;
        }
      }
    }
    if (!split) break;
    boundaries.push(split);
    boundaries.sort((a, b) => a - b);
  }
  return boundaries.slice(1).map((end, i) => {
    const start = boundaries[i];
    const gain = Math.round(elevation[end] - elevation[start]);
    return { start, end, gain, grade: Math.round((gain * 100) / (end - start)) };
  });
}

const asset = (name) =>
  JSON.parse(readFileSync(new URL("../crates/pyren3d-viewer/assets/" + name + ".json", import.meta.url)));
const lookup = raceAtlas(catalogueEntries(asset("itineraries")), asset("home-routes").routes, asset("race-trails"));

// Use the official rounded length for both the metre profile and the map.
// Heights are centimetres and the central grade is in parts per thousand.
function sample({ points, grades, m }, original) {
  const d = distances(points);
  const step = d.at(-1) / m;
  let i = 1;
  const rows = Array.from({ length: m + 1 }, (_, x) => {
    const target = x * step;
    while (i < d.length - 1 && d[i] < target) i++;
    const t = (target - d[i - 1]) / (d[i] - d[i - 1]);
    const h = points[i - 1][2] * (1 - t) + points[i][2] * t;
    const xy = [0, 1].map((k) => Math.round(10 * (points[i - 1][k] * (1 - t) + points[i][k] * t)));
    return [...(original ? original[x] : [Math.round(h * 100), 0, grades[i]]), ...xy];
  });
  if (!original) rows.forEach((row, x) => {
    const a = Math.max(0, x - 13), b = Math.min(m, x + 13);
    row[1] = Math.round(((rows[b][0] - rows[a][0]) * 10) / (b - a));
  });
  return rows;
}

// Only expand selected paths. Bound memory independently of the number of
// competitions and preserve the official heights and grades of both original races.
const cache = new Map();
let cachedMetres = 0;
let archive;
export function raceProfile(id = "aneto") {
  if (cache.has(id)) return cache.get(id);
  const course = lookup(id) ?? lookup(id, archive ??= asset("race-archive"));
  if (!course) return;
  const legacy = Object.hasOwn(courses, course.id);
  const original = legacy
    ? JSON.parse(readFileSync(new URL(course.id + ".json", import.meta.url)))
    : undefined;
  const rows = sample(course, original);
  const difficultyChanges = rows.flatMap((row, m) =>
    m < course.m && row[2] !== rows[m - 1]?.[2] ? [[m, row[2]]] : [],
  );
  const sectors = splitCourse(course, rows.map(([h]) => h / 100)).map((part) => ({
    ...part,
    difficulty: rows.slice(part.start, part.end).reduce((max, row) => Math.max(max, row[2]), 0),
  }));
  const profile = { course, sectors, difficultyChanges, rows };
  // A single ultra can occupy as much space as a dozen short routes.
  while (cache.size && (cache.size >= 12 || cachedMetres + rows.length > 500000)) {
    const oldest = cache.keys().next().value;
    cachedMetres -= cache.get(oldest).rows.length;
    cache.delete(oldest);
  }
  cachedMetres += rows.length;
  cache.set(id, profile);
  return profile;
}

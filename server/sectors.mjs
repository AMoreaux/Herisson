import { readFileSync } from "node:fs";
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

// Only grade transitions are needed to describe a runner's custom interval.
export const difficultyChanges = {};
export const sectors = Object.fromEntries(
  Object.entries(courses).map(([id, course]) => {
    const rows = JSON.parse(readFileSync(new URL(id + ".json", import.meta.url)));
    difficultyChanges[id] = rows.flatMap((row, m) =>
      m < course.m && row[2] !== rows[m - 1]?.[2] ? [[m, row[2]]] : [],
    );
    return [
      id,
      splitCourse(
        course,
        rows.map(([h]) => h / 100),
      ).map((part) => ({
        ...part,
        difficulty: rows.slice(part.start, part.end).reduce((max, row) => Math.max(max, row[2]), 0),
      })),
    ];
  }),
);

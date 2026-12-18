// Previous edition field median as generic reference. The prediction
// sees no current result, only the previous edition and the course.
import { readFileSync } from "node:fs";
import { raceReference } from "../../crates/pyren3d-viewer/chrono.js";
const results = {};
for (const [k, { groups: pairs, baseline: base }] of Object.entries(JSON.parse(readFileSync(0, "utf8")))) {
  const course = k === "pm" ? { m: 42180, up: 2362 } : { m: 161000, up: 5500 };
  const target = { ...course, race: true, trail: true };

  let before = 0,
    after = 0,
    naive = 0,
    covered = 0;
  for (const [prior, actual] of pairs) {
    const estimate = raceReference([{ ...target, elapsed: prior }], target, base);
    covered += Number(!!estimate);
    naive += Math.abs(prior / actual - 1);
    before += Math.abs(base / actual - 1);
    after += Math.abs((estimate?.elapsed ?? base) / actual - 1);
  }
  results[k] = {
    naive: (100 * naive) / pairs.length,
    before: (100 * before) / pairs.length,
    after: (100 * after) / pairs.length,
    covered,
  };
}
console.log(JSON.stringify(results));

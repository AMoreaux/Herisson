import test from "node:test";
import assert from "node:assert/strict";
import {reportRows, reportStats} from "./run-analysis.js";

test("the two report formats preserve measured percentages and optional endurance", () => {
  const values = [60, 53, 78, 4, 9, 2, 8, 1, 0];
  const sample = [1420, 660, 1950, 155, 0.62];
  assert.deepEqual(reportRows([[sample,values,[1,2,3]]])[0], [1420,660,1950,155,62,...values,1,2,3]);
  assert.deepEqual(reportRows([[sample]])[0], [1420,660,1950,155,62]);
});
test("curve summaries use elapsed time, including stops and a partial last interval", () => {
  const rows = [[0,0,110],[15,15,170],[15,20,150]];
  assert.deepEqual(reportStats(rows,2), {low:110,high:170,mean:145});
  assert.equal(reportStats(rows.slice(0,1),2).mean,110);
});

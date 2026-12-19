import test from "node:test";
import assert from "node:assert/strict";
import { finishStats } from "./race-shot.js";

test("the finish uses elapsed seconds and the runner's distance and climb", () => {
  assert.deepEqual(finishStats({ time: 9258, meters: 18425, ascent: 1244.9 }), {
    time: "02:34:18", route: "18,4 km · 1 245 m D+",
  });
  assert.deepEqual(finishStats({ time: 360004, meters: 800, ascent: 0 }), {
    time: "100:00:04", route: "800 m · 0 m D+",
  });
});

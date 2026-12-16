import test from "node:test";
import assert from "node:assert/strict";
import { locate, replayAt } from "./broadcast.js";
import { comparison, sectorLeaders } from "./race-live.js";
test("camera clamps to the route and follows the projected course orientation", () => {
  const at = (m) =>
    locate(
      [
        [0, 1, 100],
        [10, 1, 120],
        [20, 1, 140],
      ],
      [0, 10, 20],
      m,
    );
  assert.equal(at(-1).x, 0);
  assert.deepEqual(at(5351), { x: 10, z: 1, alt: 120, heading: 90 });
  assert.equal(at(10750).alt, 140);
});
test("replay includes stops and the last fractional interval", () => {
  const row = { time: 33, m: 19, trace: [0, 0, 16] };
  assert.deepEqual(replayAt(row, 12), { m: 0, speed: 0 });
  assert.deepEqual(replayAt(row, 32), { m: 18, speed: 3.6 });
  assert.deepEqual(replayAt(row, 34), { m: 19, speed: 0 });
});
test("final split comparison honours ties and excludes non-finishers from descent", () => {
  const rows = [
    { me: true, name: "a", summit: 50, time: 80, status: "finished" },
    { name: "b", summit: 48, time: 85, status: "finished" },
    { name: "c", summit: 51, time: 81, status: "finished" },
    { name: "d", summit: 60, time: 65, status: "out" },
  ];
  assert.deepEqual(comparison(rows), { name: "c", climb: -1, descent: 0 });
  assert.deepEqual(sectorLeaders(rows)[2].names, ["a", "c"]);
  assert.equal(comparison(rows.slice(1)), undefined);
});

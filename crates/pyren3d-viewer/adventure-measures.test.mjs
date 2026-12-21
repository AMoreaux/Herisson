import { test } from "node:test";
import assert from "node:assert/strict";
import { batteryLoss, report } from "./adventure-measures.js";

const samples = [
  { ms: 0, frames: 0, wasmBytes: 100, jsHeapBytes: 5, batteryPct: 90 },
  { ms: 5000, frames: 150, wasmBytes: 150, jsHeapBytes: 50, batteryPct: 89 },
  { ms: 6000, frames: 156, wasmBytes: 150, jsHeapBytes: 10, batteryPct: 88 },
];

test("FPS use real elapsed time including stalls and the last partial interval", () => {
  const result = report(samples, "manual", false);
  assert.equal(result.fps, 26);
  assert.equal(result.peakJsHeapBytes, 50);
  assert.equal(result.peakWasmBytes, 150);
  assert.equal(result.batteryPoints, 2);
  assert.equal(report([samples[0], samples[0]], "manual", false).fps, null);
});

test("missing metrics, interruptions and charging do not imply zero consumption", () => {
  const bare = samples.map(({ ms, frames, wasmBytes }) => ({ ms, frames, wasmBytes }));
  const result = report(bare, "limit", null);
  assert.equal(result.batteryPoints, null);
  assert.equal(result.peakJsHeapBytes, null);
  assert.equal(report(samples, "manual", true).batteryPoints, null);
  assert.equal(report(samples, "hidden", false).batteryPoints, null);
  assert.equal(batteryLoss(50, 50), 0);
  assert.equal(batteryLoss(80.1, 79.9), 0.2);
  for (const [a, b] of [[null, 0], [80, NaN], [70, 71], [101, 80], [32, -1]])
    assert.equal(batteryLoss(a, b), null);
});

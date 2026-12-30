import test from "node:test";
import assert from "node:assert/strict";
import { frameStats, measureFrames, reversalPct } from "./render-measures.js";

test("frame pacing uses elapsed time and reports the slow tail separately", () => {
  assert.equal(frameStats([]), null);
  const intervals = [...Array(18).fill(10), 50, 70];
  assert.deepEqual(frameStats(intervals), {
    elapsedMs: 300, frames: 20, fps: 66.67, p95Ms: 50, above50Ms: 1,
  });
  assert.equal(frameStats(Array(120).fill(1000/60)).fps, 60);
});

test("luminance reversals ignore fades and small changes", () => {
  const values = [42, 42, 42, 42];
  assert.equal(reversalPct(values, values, values), 0);
  assert.equal(reversalPct(values, [31, 54, 30, 60], [42, 42, 45, 80]), 50);
});

test("a 120 Hz screen capped at 30 FPS only counts presented frames", async t => {
  const speed = {}, link = {}, status = {};
  const box = {
    setAttribute(name, value) { this[name] = value; },
    querySelectorAll: () => [speed, {}],
    querySelector: key => key === "a" ? link : status,
  };
  globalThis.window = {};
  globalThis.document = {
    getElementById: () => ({ dataset: { backend: "webgpu" }, width: 800, height: 600 }),
    createElement(tag) { assert.equal(tag, "section"); return box; },
    body: { append() {} },
    querySelector() {},
    addEventListener() {},
  };
  t.after(() => {
    if (link.href) URL.revokeObjectURL(link.href);
    delete globalThis.window;
    delete globalThis.document;
  });
  let tick = 0;
  const frame = measureFrames(() => tick % 4 === 0);
  assert.ok(box.innerHTML.includes(`<h2 id="${box["aria-labelledby"]}">Mesurer le rendu</h2>`));
  speed.onclick();
  for (; tick <= 2400; tick++) frame(tick * 1000 / 120);
  const report = await (await fetch(link.href)).json();
  assert.equal(report.frames, 600);
  assert.equal(report.fps, 30);
  assert.equal(report.p95Ms, 33.33);
  assert.equal(report.above50Ms, 0);
});

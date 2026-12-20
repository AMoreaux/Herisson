import test from "node:test";
import assert from "node:assert/strict";
import { boundedOffset, loadOffsets } from "./hud-layout.js";

test("the HUD keeps its CSS anchor and limits movement at both edges", () => {
  assert.equal(boundedOffset(30, 130, 400, 40), 40);
  assert.equal(boundedOffset(30, 130, 400, -80), -30);
  assert.equal(boundedOffset(30, 130, 400, 300), 270);
});

test("an expanded panel or a smaller window limits the same requested offset", () => {
  assert.equal(boundedOffset(30, 350, 400, 100), 50);
  assert.equal(boundedOffset(30, 130, 160, 100), 30);
  assert.equal(boundedOffset(30, 430, 320, 100), -30);
});

test("restore only valid positions, including negative offsets", () => {
  const saved = { clock: { x: -40, y: 0 }, views: null, tools: { x: "3", y: 2 } };
  const localStorage = { getItem: key => key === "desktop" ? JSON.stringify(saved) : null };
  assert.deepEqual([...loadOffsets("desktop", { localStorage })], [["clock", saved.clock]]);
  assert.equal(loadOffsets("mobile", { localStorage }).size, 0);
});

test("broken or blocked storage leaves the default layout usable", () => {
  assert.equal(loadOffsets("key", { localStorage: { getItem: () => "{" } }).size, 0);
  assert.equal(loadOffsets("key", { get localStorage() { throw new Error("blocked"); } }).size, 0);
});

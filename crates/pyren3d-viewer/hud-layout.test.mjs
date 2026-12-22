import test from "node:test";
import assert from "node:assert/strict";
import { boundedOffset, loadOffsets, trackPanelDrag } from "./hud-layout.js";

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
  const saved = { clock: { x: -40, y: 0 }, dock: { x: 0, y: 0, folded: true }, views: null, tools: { x: "3", y: 2 } };
  const localStorage = { getItem: key => key === "desktop" ? JSON.stringify(saved) : null };
  assert.deepEqual([...loadOffsets("desktop", { localStorage })], [["clock", saved.clock], ["dock", saved.dock]]);
  assert.equal(loadOffsets("mobile", { localStorage }).size, 0);
});

test("broken or blocked storage leaves the default layout usable", () => {
  assert.equal(loadOffsets("key", { localStorage: { getItem: () => "{" } }).size, 0);
  assert.equal(loadOffsets("key", { get localStorage() { throw new Error("blocked"); } }).size, 0);
});

test("direct HUD dragging preserves taps and tracks only the initiating pointer", () => {
  const target = new EventTarget();
  const calls = [];
  const start = () => trackPanelDrag({ pointerId: 1, clientX: 10, clientY: 10 },
    () => calls.push("start"), (x, y) => calls.push([x, y]), () => calls.push("end"), target);
  const send = (type, x, id = 1) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }),
    { pointerId: id, clientX: x, clientY: 10 }));
  start();
  assert.ok(send("pointermove", 15));
  send("pointerup", 15);
  send("pointermove", 30);
  assert.deepEqual(calls, []);

  start();
  send("pointermove", 42, 2);
  send("pointerup", 42, 2);
  assert.equal(send("pointermove", 16), false);
  send("pointermove", 12);
  send("pointercancel", 12);
  send("pointermove", 50);
  assert.deepEqual(calls, ["start", [6, 0], [2, 0], "end"]);
});

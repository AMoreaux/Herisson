import { test } from "node:test";
import assert from "node:assert/strict";
import { dreamLight, peak, lanternOffsets } from "./dream.js";
import { outdoorLevel } from "./story-acoustics.js";
import { stories } from "./parentheses.js";

test("the lake masks the return to camp and shields the score from outdoor sounds", () => {
  assert.equal(stories.find(s => s.id === "songe").minutes, 5);
  for (let frame=0; frame<300*24; frame++) {
    const t=frame/24, light=dreamLight(t);
    assert.ok(Object.values(light).every(x=>x>=0 && x<=1));
    const level=outdoorLevel({story:"songe", storySeconds:t});
    assert.equal(level, 1-light.immersion);
    if (t>=157 && t<=256) assert.equal(level,0);
    if (t<148 || t>=268) assert.equal(level,1);
  }
  assert.equal(dreamLight(32).meteor,1);
  assert.equal(dreamLight(140).surface,1);
  assert.equal(dreamLight(218).islands,1);
  assert.equal(dreamLight(258).ember,1);
  assert.equal(dreamLight(290).ember,0);
  assert.equal(outdoorLevel({story:"lac",storySeconds:218}),1);
});

test("drifting summits have reproducible geometry when seeking through the story", () => {
  const shape=peak(39);
  assert.deepEqual(shape,peak(39));
  assert.notDeepEqual(shape,peak(14));
  assert.ok(shape.vertices.flat().every(Number.isFinite));
  for (const face of shape.faces) {
    assert.equal(new Set(face).size,3);
    assert.ok(face.every(i=>i>=0 && i<shape.vertices.length));
  }
});

test("every story has its own light path and musical interval", async () => {
  const { passages } = await import("./passage.js");
  assert.deepEqual(Object.keys(passages).sort(), stories.map(s => s.id).sort());
  const cues = Object.values(passages);
  assert.equal(new Set(cues.map(c => c[1])).size, stories.length);
  assert.equal(new Set(cues.map(c => c.slice(3).join("/"))).size, stories.length);
  for (const [, , count, from, to] of cues) {
    assert.ok(count > 0 && from > 0 && to > 0);
  }
});

test("Christmas alternates shelters and camps and restores each delivery after seeking", async () => {
  const { delivery } = await import("./christmas.js");
  assert.equal(stories.find(s => s.id === "noel").minutes, 4);
  for (const [index, t] of [42,94,162,216].entries()) {
    assert.deepEqual(delivery(t), { index, camp: index%2 === 1, presence: 1, local: 0 });
    assert.equal(delivery(t+14).presence, 0);
    assert.equal(delivery(t-6).local, -6);
  }
});

test("lanterns travel in uneven groups with clear gaps across the loop", () => {
  assert.equal(lanternOffsets.length, Math.round(64 / 5));
  const gaps = lanternOffsets.map((x,i) => (lanternOffsets[i+1] ?? 1) - x);
  assert.ok(gaps.every(g => g > 0));
  assert.ok(gaps.filter(g => g < .03).length >= 4);
  assert.ok(gaps.filter(g => g > .1).length >= 3);
});

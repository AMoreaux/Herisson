import { test } from "node:test";
import assert from "node:assert/strict";
import { dreamLight, peak } from "./dream.js";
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

test("drifting summits have reproducible geometry across film and interactive seeks", () => {
  const shape=peak(39);
  assert.deepEqual(shape,peak(39));
  assert.notDeepEqual(shape,peak(14));
  assert.ok(shape.vertices.flat().every(Number.isFinite));
  for (const face of shape.faces) {
    assert.equal(new Set(face).size,3);
    assert.ok(face.every(i=>i>=0 && i<shape.vertices.length));
  }
});

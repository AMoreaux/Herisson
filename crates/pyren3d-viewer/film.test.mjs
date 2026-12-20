import { test } from "node:test";
import assert from "node:assert/strict";
import { patchFile, shot } from "./film.js";
import { stories } from "./parentheses.js";

test("the film clock covers every story exactly once at 24 fps", () => {
  for (const { minutes } of stories) {
    const duration = minutes * 60;
    let elapsed = 0;
    for (let frame = 0; frame < duration * 24; frame++) {
      const { time, step, fade } = shot(frame, duration);
      elapsed += step;
      assert.ok(Math.abs(time - elapsed) < 1e-8);
      assert.ok(fade >= 0 && fade <= 1);
      if (time >= 1.5 && time <= duration - 6) assert.equal(fade, 1);
    }
    assert.equal(shot(0, duration).fade, 0);
    assert.ok(shot(duration * 24 - 1, duration).fade < 0.01);
    assert.ok(Math.abs(elapsed + 1/24 - duration) < 1e-8);
  }
});

test("MP4 header patches preserve prior payload and allow more chunks", async () => {
  let file = new Blob();
  for (const [position, bytes] of [[0, [0,0,3]], [3, [4,5]], [0, [1,2]], [5, [6]]])
    file = patchFile(file, { position, data: Uint8Array.from(bytes) });
  assert.equal(file.type, "video/mp4");
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1,2,3,4,5,6]);
  assert.throws(() => patchFile(file, { position: 7, data: new Uint8Array(1) }), RangeError);
});

import test from "node:test";
import assert from "node:assert/strict";
import { floor, viewpoint, stations } from "./refuge-walk.js";

test("the entrance and all nine services are mutually accessible around the tables", () => {
  const points = [[0,-3.15], ...stations.map(s => s[3])];
  assert.equal(new Set(stations.map(s => s[0])).size, 9);
  for (const from of points) {
    for (const to of points) {
      let last = from;
      const path = floor.route(from, to);
      assert.deepEqual(path.at(-1), to);
      for (const next of path) {
        for (let i=0; i<100; i++) {
          assert.ok(floor.free(last.map((n,j) => n+(next[j]-n)*i/100)));
        }
        last = next;
      }
    }
  }
});

test("tapping the floor uses the same camera as the markers, including in portrait", () => {
  for (const [w,h] of [[320,510], [780,240], [1400,800]]) {
    for (const angle of [0,.48,1.66,Math.PI]) {
      const view = viewpoint([.8,-.4],angle,-.35,w,h);
      const touch = [w*.43,h*.77];
      const point = view.ground(...touch);
      const pixel = view.project([...point,0]);
      assert.ok(Math.hypot(pixel[0]-touch[0], pixel[1]-touch[1])<1e-6);
      assert.equal(viewpoint([0,0],angle,0,w,h).ground(w/2,0),null);
    }
  }
});

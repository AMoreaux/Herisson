import test from "node:test";
import assert from "node:assert/strict";
import { floor, stations, layoutFor } from "./refuge-layout.js";
import { viewpoint } from "./refuge-walk.js";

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

for (const name of ["hospice","renclusa","llauset","portillon","venasque","maupas"]) {
  test(name + " connects the entrance to all services, tables and beds on foot", () => {
    const { floor, stations, bedroom, restaurant, height, visible, meal, locker, guide, seat, night } = layoutFor(name);
    const points = [[0,-3.15], ...stations.map(s => s[3]), seat, bedroom.point,
      ...[restaurant,meal,locker,guide].filter(Boolean).map(m => m.point)];
    for (const from of points) for (const to of points) {
      let last = from;
      const path = floor.route(from, to);
      assert.deepEqual(path.at(-1), to);
      for (const next of path) {
        const d = Math.hypot(next[0]-last[0],next[1]-last[1]);
        let z = height(last);
        for (let i=1; i<=100; i++) {
          const at = last.map((n,j) => n+(next[j]-n)*(i/100));
          assert.ok(floor.free(at.map(v=>Math.round(v*1e8)/1e8)));
          // No ledge can be crossed from the side in a single step.
          assert.ok(Math.abs(height(at)-z) <= .67*d/100 + 1e-8);
          z = height(at);
        }
        last = next;
      }
    }
    assert.equal(height([0,-3]),0);
    assert.ok(night(bedroom.point) && !night([0,-3.15]));
    assert.ok(!visible([0,name === "maupas" ? -3.15 : 2.9],bedroom.point));
    if (name === "maupas" || name === "venasque") {
      const door = name === "maupas" ? 1.55 : -1.5;
      assert.ok(floor.free([6,door]));
      assert.ok(!floor.free([6,-door]));
      assert.equal(height(bedroom.point),0);
      assert.equal(floor.free([0,-.7]),name === "maupas");
      assert.ok(!floor.free([8.76,-3.04]));
      return;
    }
    assert.ok(Math.abs(height([3.8,-2.8])-1.45)<1e-6);
    assert.equal(height(bedroom.point),2.9);
    assert.ok(!floor.free([8,1]));
    assert.ok(floor.free([8,-1.5]));
    assert.equal(floor.free([2,-.4]),!["renclusa","llauset"].includes(name));
    assert.equal(floor.free([-7.65,1.15]),name !== "hospice");
  });
}

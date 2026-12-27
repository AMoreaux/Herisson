import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { roomGeometry } from "./refuge-scene.js";

const mesh = name => new Uint8Array(readFileSync(new URL("./assets/huts/"+name+".bin", import.meta.url))).buffer;
const common = mesh("common"), keeper = mesh("keeper");

test("les décors Blender gardent les matériaux et des indices valides", () => {
  const count = new DataView(common).getUint16(0,true);
  const surfaces = new Set(), data = new Uint8Array(common);
  for (let i=0; i<count; i++) surfaces.add(data[2+10*i+9]);
  for (const id of [4,5,6,17,18,19,20,23,24]) assert.ok(surfaces.has(id), "surface "+id);
  for (const name of ["common","hospice","llauset","maupas","portillon","renclusa","venasque"]) {
    const data = mesh(name), size = new DataView(data).getUint16(0,true);
    const indices = new Uint16Array(data,2+size*10);
    assert.ok(indices.length && indices.length%3===0);
    assert.ok(indices.every(i => i<size),name);
  }
});

for (const name of ["hospice", "llauset", "maupas", "portillon", "renclusa", "venasque"]) {
  test(name + " identifies visible furniture from the entrance, counter and night area", () => {
    const { pick, occupants } = roomGeometry(common, mesh(name), name, keeper);
    const tall = ["hospice","renclusa","llauset","portillon"].includes(name);
    const lockers = name === "renclusa" || name === "llauset";
    const from = (x,y) => (a,b,c) => pick([x,y,1.58], [a-x,b-y,c-1.58]);
    const entry = from(0,-3.15);
    assert.equal(entry(-3.1,3.04,1.64), "advice"); // Keeper in front of the chalkboard.
    assert.equal(entry(-4.47,2.27,1.24), "kitchen");
    assert.equal(entry(-1.4,3.67,1.6), "shop");
    assert.equal(entry(.53,3.8,1.55), "board");
    assert.equal(entry(2.43,3.83,1.4), "map");
    assert.equal(entry(4.43,3.55,1.55), lockers ? "locker" : "pack");
    if (tall) assert.equal(from(4,.3)(4.43,3.55,1.55), "pack");
    assert.equal(entry(0,0,0), "floor");
    assert.equal(entry(-3.12,3.68,2.66), null); // Hut name.
    assert.equal(entry(6,0,1.4), null); // Window or stairwell.

    const desk = from(-3.1,1.15);
    assert.equal(desk(-3.35,2.34,1.09), "advice"); // Guest book.
    assert.equal(desk(-3.6,3.84,1.6), "kitchen"); // Chalkboard.
    const night = from(0,2.95);
    assert.equal(night(0,-3.68,1.4), "exit");
    // The short middle table at Vénasque occludes the mat across the hall.
    assert.equal(night(0,-3.12,0), name === "venasque" ? null : "floor");
    assert.equal(from(0,-2.04)(0,-3.12,0), "floor");
    if (tall) {
      assert.equal(entry(-.48,1.825,2.574),"restaurant");
      assert.equal(entry(1.05,1.825,2.574),"bedroom");
      // Only the upstairs bunks select Dormir, never through the wall.
      assert.equal(night(2.9,-3.37,1.85), lockers ? "locker" : null);
      const x = name === "llauset" ? 12 : 10;
      assert.equal(pick([x,.18,4.48],[-.42,-3.07,.1]),"dorm");
      assert.equal(pick([x+1,1,4.48],[.5,2,.12]),"dorm");
      assert.equal(pick([x,.18,4.48],[0,-.8,-1.58]),"floor");
      assert.equal(pick([x,.18,4.48],[-5,0,0]),null);
      const tread = [];
      assert.equal(pick([0,-2.8,1.58],[2.5,0,-.92],tread),"floor");
      assert.ok(tread[0]>2.3 && tread[0]<2.7 && tread[1]===-2.8);
      if (name === "portillon") {
        assert.equal(from(-9,2)(-9,3.66,1.66),"buffet");
        assert.equal(from(-9,2)(-9.15,3.36,.98),"guide");
      } else assert.equal(from(-9,2)(-9,3.42,.84),"buffet");
      if (lockers) assert.equal(entry(1.67,-.32,1.3),"locker");
    } else if (name === "maupas") {
      assert.equal(from(4,1.6)(5.84,1.588,2.655),"bedroom");
      for (const z of [.38,1.55,2.72]) assert.equal(from(9.44,1.24)(8.76,-1.98,z),"dorm");
      assert.equal(from(9.44,1.24)(10.61,-1.79,1.28),"dorm");
      assert.equal(from(3,1)(8.76,-1.98,.38),null);
    } else {
      assert.equal(from(4,-2.18)(5.88,-1.475,2.60),"bedroom");
      assert.equal(from(9.4,.16)(8.77,-2.78,1.64),"dorm");
      assert.equal(from(9.4,.16)(10.85,2.88,1.66),"dorm");
      assert.equal(from(9.4,.16)(6.7,1.76,1.66),"dorm");
      assert.equal(from(4,1.22)(9.805,-2.76,1.64),null);
    }
    assert.equal(from(-1.82,-2.14)(-1.6,-3.84,1.76), null); // Window over the bench.
    assert.equal(night(-2.2,-3.29,.53), "bench");
    assert.equal(from(-2.7,-2.13)(-3.95,-2.84,.6), "bench"); // Stove.

    if (!tall) {
      // The dining table hides the lower rack and the aisle, but not the backpack.
      const table = from(3.89,-2.06);
      assert.equal(table(3.89,2.98,.23), "seat");
      assert.equal(table(3.89,1.67,0), "seat");
      assert.equal(table(3.89,3.6,1.56), "pack");
    }
    // A real visitor can be selected while present. Removing them also
    // removes the hit target without affecting the keeper or Maïa.
    const visitor = () => entry(-3.108,.025,1.2);
    assert.notEqual(visitor(), "people");
    occupants.guests([{look:{style:[0,1,1,2,0,1,1],models:[]}}]);
    assert.equal(visitor(), "people");
    occupants.guests([]);
    assert.notEqual(visitor(), "people");
    for (const t of [0,1.1,4.4,9.5]) {
      occupants.update(t);
      assert.equal(entry(-3.1,3.04,1.64), "advice");
      assert.equal(tall ? from(-6.02,-2.56)(-8.892,-1.26,1.22) : night(3.108,-1.355,1.22), "seat");
    }
  });
}

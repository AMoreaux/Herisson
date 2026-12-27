import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { roomGeometry } from "./refuge-scene.js";

const mesh = name => new Uint8Array(readFileSync(new URL("./assets/huts/"+name+".bin", import.meta.url))).buffer;
const common = mesh("common");

for (const name of ["hospice", "llauset", "maupas", "portillon", "renclusa", "venasque"]) {
  test(name + " identifies visible furniture from the entrance, counter and night area", () => {
    const { pick, occupants } = roomGeometry(common, mesh(name));
    const from = (x,y) => (a,b,c) => pick([x,y,1.58], [a-x,b-y,c-1.58]);
    const entry = from(0,-3.15);
    assert.equal(entry(-3.1,3.04,1.64), "advice"); // Keeper in front of the chalkboard.
    assert.equal(entry(-4.47,2.27,1.24), "kitchen");
    assert.equal(entry(-1.4,3.67,1.6), "shop");
    assert.equal(entry(.53,3.8,1.55), "board");
    assert.equal(entry(2.43,3.83,1.4), "map");
    assert.equal(entry(4.43,3.55,1.55), "pack");
    assert.equal(entry(0,0,0), "floor");
    assert.equal(entry(-3.12,3.68,2.66), null); // Hut name.
    assert.equal(entry(6,0,1.4), null); // Window.

    const desk = from(-3.1,1.15);
    assert.equal(desk(-3.35,2.34,1.09), "advice"); // Guest book.
    assert.equal(desk(-3.6,3.84,1.6), "kitchen"); // Chalkboard.
    const night = from(0,2.95);
    assert.equal(night(0,-3.68,1.4), "exit");
    assert.equal(night(0,-3.12,0), "floor"); // Door mat.
    assert.equal(night(2.9,-3.37,1.85), "dorm");
    assert.equal(night(-2.2,-3.29,.53), "bench");
    assert.equal(from(-2.7,-2.13)(-3.95,-2.84,.6), "bench"); // Stove.

    // The dining table hides the lower rack and the aisle, but not the backpack.
    const table = from(3.89,-2.06);
    assert.equal(table(3.89,2.98,.23), null);
    assert.equal(table(3.89,1.67,0), null);
    assert.equal(table(3.89,3.6,1.56), "pack");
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
      assert.equal(night(3.108,-1.355,1.22), "seat");
    }
  });
}

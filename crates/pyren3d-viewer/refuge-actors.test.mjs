import assert from "node:assert/strict";
import test from "node:test";
import { refugeActors } from "./refuge-actors.js";
import { gearColors } from "./gear-models.js";

const shirt = "kiprun-run-900-pluie-h", shoes = "chaussures-sentier", pack = "salomon-adv-skin-5";
const style = [0,1,1,2,0,1,1];
const { shot, equipment } = refugeActors({
  style, models:[shirt,shoes,null,pack,null,null,null,null,null,"poles"],
});
const colors = faces => new Set(faces.map(face => face[3]));

test("stowed gear stays beside the entrance without inventing items", () => {
  assert.deepEqual(refugeActors({ style,models:[] }).equipment, []);
  const paint = colors(equipment);
  for (const id of [shoes,pack,"poles"]) assert.ok(paint.has(gearColors(id).color));
  for (const [a,b,c] of equipment) {
    for (const [x,y,z] of [a,b,c]) {
      assert.ok(x > -2 && x < -1 && y > -4 && y < -2.48 && z >= 0 && z < 1.3);
    }
  }
  assert.ok(colors(shot("meal",1,390,575).faces).has(gearColors(shirt).color));
});

test("the removable shoe covers the runner's toes and rests on the floor", () => {
  for (const id of [shoes, "bottes-alpines"]) {
    const { equipment } = refugeActors({ style, models:["",id] });
    const points = equipment.flatMap(f => f.slice(0,3));
    const sole = Math.min(...points.map(p => p[2]));
    assert.ok(sole >= 0 && sole < .002);
    assert.ok(Math.max(...points.map(p => p[1])) > -2.783 + .241);
    assert.ok(equipment.length < 3800);
  }
});

test("hinged door opens and closes in each direction without changing the walking camera", () => {
  const door = (kind,t) => shot(kind,t,1050,600).door;
  assert.equal(door("arrival",0),0);
  assert.ok(door("arrival",1.48)>1.4);
  assert.equal(door("arrival",2.88),0);
  assert.equal(door("departure",0),0);
  assert.ok(door("departure",5.92)>1.4);
  assert.equal(door("departure",7.28),0);
});

test("the bed, meal, door and bench poses fit the signed millimetre buffer", () => {
  const cases = {
    arrival:[.42,1.56,3.54,4.14,6.17], departure:[3.15,5.74],
    sleep:[0,.75,2.1], nap:[.12], wake:[1], meal:[0,1.63], cup:[1.72], table:[0],
  };
  for (const [kind,times] of Object.entries(cases)) for (const time of times) {
    const {faces,camera,focal} = shot(kind,time,390,600);
    assert.ok(focal > 0 && camera.every(Number.isFinite));
    assert.ok(faces.length > 0 && faces.length < 10000);
    for (const [a,b,c,color] of faces) {
      assert.match(color,/^#[\da-f]{6}$/i);
      for (const vertex of [a,b,c]) assert.ok(vertex.every(n => Math.abs(n)<32.76));
    }
  }
});

test("waking starts from the settled sleeping pose", () => {
  assert.deepEqual(shot("sleep",60,960,640),shot("wake",0,960,640));
});

test("the trail rig follows the room contacts and releases its meshes when the look changes", t => {
  const calls = [];
  let created = 0, freed = 0;
  const previous = globalThis.wasmBindings;
  t.after(() => { globalThis.wasmBindings = previous; });
  globalThis.wasmBindings = {
    adventureRoomActor(json, asleep) {
      assert.equal(JSON.parse(json).models.length, 14);
      created++;
      return {
        indices: () => new Uint16Array([0,1,2]),
        frame(points) {
          assert.equal(points.length,22);
          assert.ok(points.every(Number.isFinite));
          calls.push({ asleep, points });
          return new Uint8Array(30);
        },
        free() { freed++; },
      };
    },
  };
  const scene = refugeActors({ style, models: [shirt,shoes,"",pack,...Array(10).fill("")] });
  const take = (kind,t) => scene.shot(kind,t,390,720);
  const arrival = take("arrival",.4);
  assert.equal(arrival.bodies.length,1);
  assert.ok(calls[0].points[20]>0);
  assert.equal(take("meal",1.56).bodies.length,2);
  assert.equal(calls.at(-2).points[19],1);
  const cup = take("cup",1.68);
  assert.equal(cup.bodies[0].indices, arrival.bodies[0].indices);
  assert.equal(calls.at(-2).points[18],1);
  assert.ok(calls.at(-2).points[21]>0);
  assert.equal(created,2);
  const night = take("sleep",3);
  assert.equal(night.bodies.length,1);
  assert.ok(calls.at(-1).asleep);
  const { points } = calls.at(-1);
  for (const i of [6,9]) assert.ok(Math.abs(points[i+2] - points[2]) < .01);
  take("wake",0);
  assert.deepEqual(calls.at(-1).points,points);
  assert.equal(freed,1);
  scene.dispose();
  assert.equal(created,freed);
});

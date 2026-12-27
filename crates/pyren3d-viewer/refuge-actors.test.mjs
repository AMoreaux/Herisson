import assert from "node:assert/strict";
import test from "node:test";
import { refugeActors, roomOccupants } from "./refuge-actors.js";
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

function someVertex({vertices}, matches) {
  const paint = new DataView(vertices.buffer);
  for (let i=0; i<vertices.length; i+=5) {
    const rgb = paint.getUint32(2*i+6) >>> 8;
    if (matches(vertices[i],vertices[i+1],vertices[i+2],rgb)) return true;
  }
  return false;
}

test("the keeper waves and Maïa drinks without rebuilding idle poses or changing pick targets", () => {
  const { meshes, update } = roomOccupants();
  const [host, maia] = meshes;
  assert.deepEqual(meshes.map(m => m.key), ["advice","seat","people"]);
  const waving = () => someVertex(host, (x,y,z) => x > -2900 && z > 1650);
  const drinking = () => someVertex(maia, (x,y,z,rgb) => rgb === 0x37919a && z > 1100);
  const revisions = () => meshes.map(m => m.revision);
  const rest = revisions(), initial = meshes.map(m => m.vertices);
  update(0);
  assert.deepEqual(revisions(), rest);
  assert.ok(!waving() && !drinking());
  update(1.25);
  assert.ok(waving());
  const wave = revisions();
  update(1.31);
  assert.deepEqual(revisions(), wave);
  update(4.5);
  assert.ok(!waving() && drinking());
  update(6.5);
  const idle = revisions();
  update(7.5);
  assert.deepEqual(revisions(), idle);
  assert.ok(!waving() && !drinking());
  for (const [i,mesh] of meshes.entries()) assert.equal(mesh.vertices,initial[i]);
});

test("only public guest outfits fill the visitor seats, leaving the player's chair free", () => {
  const { meshes, guests } = roomOccupants();
  const visitors = meshes.find(m => m.key === "people");
  const look = { style, models:[shirt] };
  const paint = parseInt(gearColors(shirt).color.slice(1),16);
  assert.equal(visitors.indices.length,0);
  guests([{}, {look}]);
  assert.ok(someVertex(visitors, (x,y,z,rgb) => x < 0 && rgb === paint));
  const one = visitors.indices.length;
  guests([{look},{look},{look},{look}]);
  assert.equal(visitors.indices.length,3*one);
  assert.equal(visitors.vertices.length,visitors.indices.length*5);
  assert.ok(visitors.indices.every((n,i) => n === i));
  assert.ok(!someVertex(visitors, x => x >= 0));
  guests([]);
  assert.equal(visitors.indices.length,0);
  assert.equal(visitors.vertices.length,0);
});

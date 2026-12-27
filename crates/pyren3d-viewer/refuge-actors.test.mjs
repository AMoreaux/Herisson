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
    sleep:[0,.75,2.1], nap:[.12], wake:[1], meal:[0,1.63], service:[0,.8,2,3.98], cup:[1.72], table:[0],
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

test("seated visitors keep indexed bodies pickable after the pose is released", t => {
  const previous = globalThis.wasmBindings;
  t.after(() => { globalThis.wasmBindings = previous; });
  let active = 0;
  globalThis.wasmBindings = {
    adventureRoomActor() {
      active++;
      return {
        indices: () => new Uint16Array([0,2,1,1,2,3]),
        frame: () => new Uint8Array(40),
        free() { active--; },
      };
    },
  };
  const room = roomOccupants();
  const [,maia,visitors] = room.meshes;
  const topology = maia.indices;
  assert.equal(active,1);
  room.update(4);
  assert.equal(maia.indices,topology);
  const look = { style, models:[shirt] };
  room.guests([{look},{look}]);
  assert.equal(active,1);
  assert.deepEqual([...visitors.indices],[0,2,1,1,2,3,4,6,5,5,6,7]);
  assert.equal(visitors.vertices.byteLength,80);
  room.guests([]);
  assert.equal(visitors.indices.length,0);
  assert.equal(visitors.vertices.length,0);
  room.dispose();
  assert.equal(active,0);
});

test("la caméra traverse le seuil ouvert dans les deux sens et rejoint le banc sans coupe", () => {
  const view = t => shot("arrival",t,960,640);
  const a = view(1.59), b = view(1.89);
  assert.ok(a.eye[1]<-4.12 && b.eye[1]>-3.84);
  assert.ok(a.door>1.3 && b.door>1.3);
  assert.ok(Math.abs(a.eye[0])<.45 && Math.abs(b.eye[0])<.45);
  for (const [t,pose] of [[1.59,a],[1.89,b]]) {
    const reverse = shot("departure",7.28-t,960,640);
    assert.ok(reverse.door>1.3);
    assert.ok(reverse.eye.every((x,i) => Math.abs(x-pose.eye[i])<.001));
  }
  const end = view(2.879), bench = view(2.88);
  for (const key of ["eye","camera"])
    assert.ok(end[key].every((x,i) => Math.abs(x-bench[key][i])<.001));
});

test("le service déplace le couvercle, remplit le bol et se termine au comptoir", () => {
  const at = t => shot("service",t,620,420);
  assert.deepEqual(at(0).lid,[0,0,0]);
  assert.ok(at(.82).lid[2]>.18);
  const bowl = at(3.96);
  assert.equal(bowl.lid[2],0);
  assert.ok(bowl.faces.some(([a,,,c]) => c==="#f7a43a" && a[0]>-3.9 && a[1]<2.35));
  const hut = roomOccupants();
  hut.update(19);
  assert.ok(someVertex(hut.meshes[0],(x,y,z,paint) => paint===0x6ab0b3 && z>1050));
  hut.dispose();
});

test("la visite traverse la salle et dialogue sans inventer de présence en ligne", () => {
  const hut = roomOccupants(), online = hut.meshes[2];
  const seat = hut.scenery.find(m => m.key==="seat");
  hut.update(7);
  assert.ok(seat.indices.length && hut.door>1.3);
  hut.update(14);
  assert.equal(hut.door,0);
  assert.match(hut.dialogue,/^Noé/);
  assert.ok(someVertex(seat,(x,y) => x>3700 && y>-100));
  hut.update(17);
  assert.match(hut.dialogue,/^Maïa/);
  const idle = seat.revision;
  hut.update(17.5);
  assert.equal(seat.revision,idle);
  hut.update(30);
  assert.ok(hut.door>1.3);
  hut.update(32);
  assert.equal(hut.door,0);
  assert.equal(seat.indices.length,0);
  assert.equal(online.indices.length,0);
  hut.dispose();
});

test("le linge sèche à l’heure du jeu et les voisins restent au dortoir jusqu’au réveil", () => {
  const hut = roomOccupants();
  const [line,dorm,walker] = hut.scenery;
  const wet = () => someVertex(line,(x,y,z,rgb) => rgb===0x24667a);
  assert.equal(hut.conditions(100,19,1),true);
  assert.ok(wet());
  assert.equal(hut.conditions(101,19,1),false);
  assert.equal(dorm.indices.length,0);
  hut.conditions(1540,20,1);
  assert.ok(!wet());
  hut.update(0);
  const one = dorm.indices.length;
  assert.ok(one>0);
  hut.conditions(1600,23,0);
  hut.update(14);
  assert.equal(walker.indices.length,0);
  assert.ok(dorm.indices.length>one);
  assert.ok(!someVertex(dorm,(x,y,z) => x<3750 && z<1400));
  hut.beds("sleep",42);
  const night = dorm.revision;
  hut.conditions(10000,8,0);
  hut.beds("wake",0);
  assert.equal(dorm.revision,night);
  hut.beds("wake",2);
  assert.ok(dorm.revision>night && someVertex(dorm,(x,y,z) => x>4100 && y>-2800 && z<1450));
  hut.update(15);
  assert.equal(dorm.indices.length,0);
  hut.dispose();
});

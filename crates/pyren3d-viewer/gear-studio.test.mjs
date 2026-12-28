import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { decodeStudio, studioMesh } from "./gear-studio.js";
import { studioAnchors } from "./adventure-storage.js";
import { renderMesh } from "./gear-render.js";

const bytes = new Uint8Array(await readFile(new URL("./assets/adventure-studio.bin", import.meta.url))).buffer;
const studio = decodeStudio(bytes);
const avatar = { skin:1, style:1 };
const vest = { id:"salomon-adv-skin-5", kind:"bag", slot:"worn", capacityMl:5000 };
const flask = { id:"salomon-soft-flask-500-42", kind:"bottle", slot:"pocket", qty:1 };
const jacket = { id:"kiprun-run-100-vent-h", kind:"jacket", slot:"worn" };

test("les pièces Blender restent indexées et respectent le budget d’un aperçu à la demande", () => {
  assert.ok(bytes.byteLength < 1200*1024);
  assert.throws(() => decodeStudio(bytes.slice(0,-1)));
  for (const [part, data] of studio.parts) {
    assert.ok(data.indices.length > 0 && data.indices.length % 3 === 0, part);
    assert.ok(data.xyz.every(v => Number.isFinite(v) && Math.abs(v) < 2), part);
    assert.ok(data.normals.every(v => Math.abs(v) <= 1), part);
    assert.ok(data.visibility.every(v => v >= 0 && v <= 1), part);
  }
  const dressed = studioMesh(studio,avatar,[vest,jacket,flask]);
  assert.ok(dressed.indices.every(i => 3*i < dressed.positions.length));
  assert.equal(dressed.positions.length,dressed.normals.length);
  assert.ok(dressed.paint.every(Number.isFinite));
});

test("l’équipement porté décide des couches et les mains occupées conservent le squelette animé", () => {
  const hidden = { ...flask, slot:"reserve" };
  const without = studioMesh(studio,avatar,[hidden, { ...vest, qty:0 }]);
  assert.ok(!without.layers.includes("pack") && !without.layers.includes("pocket"));
  const look = { ...avatar, style:2, cap:true, beard:true };
  const items = [vest, jacket, flask, { kind:"lamp", slot:"worn" }];
  const dressed = studioMesh(studio, look, items);
  for (const name of ["hairline","ponytail","beard","lamp","cap","jacket","pack","pocket"])
    assert.ok(dressed.layers.includes(name), name);
  for (const name of ["hair","shirt","bare","flaskright"]) assert.ok(!dressed.layers.includes(name),name);
  assert.equal(studioMesh(studio, avatar, [...items,{kind:"axe",slot:"hand"}]),null);
  assert.equal(studioMesh(studio, avatar, [...items,{kind:"helmet",slot:"worn"}]),null);
});

test("les bâtons repliés suivent le dos du sac sans déplacer le personnage ni changer sa pose", async () => {
  const data = await readFile(new URL("./assets/gear-alpine.bin", import.meta.url));
  const alpine = decodeStudio(new Uint8Array(data).buffer);
  const poles = { id:"kiprun-trail-carbone-110", kind:"poles", slot:"strap", qty:1 };
  const portrait = items => studioMesh(studio, avatar, items, {}, alpine);
  for (const [capacityMl, id] of [[5000,poles.id], [12000,"kiprun-trail-aluminium-130"], [35000,"black-diamond-distance-carbon-z-120"]]) {
    const items = [{...vest, capacityMl}, jacket, flask];
    const alone = portrait(items);
    const pair = { ...poles, id };
    const gear = studioMesh(alpine, null, [pair]);
    const equipped = portrait([...items, pair]);
    assert.deepEqual(equipped.positions.subarray(0, alone.positions.length), alone.positions);
    assert.deepEqual(equipped.paint.subarray(alone.paint.length), gear.paint);
    const extra = equipped.positions.subarray(alone.positions.length);
    assert.equal(extra.length, gear.positions.length);
    assert.ok(extra.every((v,i) => i%3 !== 2 || v < (capacityMl >= 20000 ? -.35 : -.21)));
    const indices = equipped.indices.subarray(alone.indices.length);
    assert.equal(indices.length, gear.indices.length);
    assert.ok(indices.every(i => i*3 >= alone.positions.length && i*3 < equipped.positions.length));
  }
  // If any gear cannot be represented, leave the original trail mesh intact.
  assert.equal(studioMesh(studio, avatar, [vest, poles]), null);
  assert.equal(portrait([vest, {...poles, id:"absent"}]), null);
  assert.equal(portrait([vest, {...poles, slot:"hand"}]), null);
  assert.equal(portrait([vest, poles, {kind:"axe", slot:"strap"}]), null);
  assert.equal(portrait([vest, poles, {...flask, slot:"hand"}]), null);
  assert.equal(portrait([{...vest, capacityMl:2000}, poles]), null);
  assert.equal(portrait([poles]), null);
});

test("les deux bretelles, le tuyau et la ceinture utilisent leurs propres fixations", () => {
  const belt = { ...vest, id:"ceinture-trail-2", capacityMl:2000 };
  assert.deepEqual(studioMesh(studio,null,[belt, flask]).layers, ["belt","beltflask"]);
  assert.deepEqual(studioMesh(studio,null,[vest,{...flask,qty:0}]).layers, ["pack","capacity5"]);
  assert.deepEqual(studioMesh(studio,null,[{...vest, capacityMl:12000}]).layers, ["pack","capacity12"]);
  const items = [vest, { ...flask, slot:"flaskright" }, { slot:"hose" }];
  assert.deepEqual(studioMesh(studio,null,items).layers, ["pack","capacity5","flaskright","hose"]);
  assert.deepEqual(studioMesh(studio,null,[vest,flask]).layers, ["pack","capacity5","pocket"]);
  const heights = [20000,35000,50000].map(capacityMl => {
    const mesh = studioMesh(studio,null,[{...vest,capacityMl}]);
    assert.ok(mesh.layers.includes("load"));
    return mesh.positions.reduce((max,v,i) => i%3 === 1 ? Math.max(v,max) : max,0);
  });
  assert.ok(heights[0] < heights[1] && heights[1] < heights[2]);
});

test("les ouvertures de la veste et du short correspondent aux poches utilisables", async () => {
  const data = await readFile(new URL("./assets/gear-clothes.bin", import.meta.url));
  const clothes = decodeStudio(new Uint8Array(data).buffer);
  for (const [id, kind, expected] of [
    ["kiprun-run-100-vent-h", "jacket", []],
    ["kiprun-coupe-vent-trail-f", "jacket", ["right"]],
    ["arcteryx-beta-sl-jacket-homme", "jacket", ["left","right"]],
    ["short-trail", "shorts", ["thigh"]],
    ["short-thermique", "shorts", ["back"]],
    ["short-double", "shorts", ["thigh","back"]],
  ]) {
    const item = { id, kind };
    const mesh = studioMesh(clothes, null, [item]);
    assert.deepEqual(mesh.layers.filter(l => ["left","right","thigh","back"].includes(l)), expected, id);
    const pins = studioAnchors(item);
    if (kind === "jacket") assert.ok(pins.jacket[1] > pins.coatleft[1]);
    else assert.ok(pins.shortback[2] < 0 && pins.shortright[2] > 0);
  }
});

test("le rendu éclairé tourne avec les ancrages, sans modifier la géométrie source", () => {
  const ctx = {
    createImageData: (w,h) => ({data:new Uint8ClampedArray(w*h*4)}),
    putImageData: img => { ctx.pixels = img.data; },
    createRadialGradient: () => ({addColorStop(){}}),
    clearRect(){}, save(){}, restore(){}, translate(){}, scale(){}, fillRect(){},
  };
  const canvas = { width:360, height:280, getContext:()=>ctx };
  const model = studioMesh(studio,null,[vest,flask]);
  const before = model.positions.slice();
  const anchors = studioAnchors(vest);
  const front = renderMesh(canvas,model,0,.1);
  const pixels = ctx.pixels;
  assert.ok(pixels.filter((v,i) => i%4===3 && v).length > 16000);
  assert.ok(front(anchors.pocket)[0] > front(anchors.flaskright)[0]);
  const back = renderMesh(canvas,model,Math.PI,.1);
  assert.ok(back(anchors.pocket)[0] < back(anchors.flaskright)[0]);
  assert.ok(model.lit.every(Number.isFinite));
  assert.notDeepEqual(pixels,ctx.pixels);
  assert.deepEqual(before,model.positions);
});

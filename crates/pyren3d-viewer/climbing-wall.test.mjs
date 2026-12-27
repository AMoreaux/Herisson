import { test } from "node:test";
import assert from "node:assert/strict";
import { cliffs } from "./climbing/cliffs.js";
import { shift } from "./climbing/engine.js";
import { defaultGear, gearWeight, validGear } from "./climbing/gear.js";
import { ascent, bivouac, clip, descend, descentToBag, equipment, handleBag, placeLimb, putAnchor,
  resumeAscent, saveAscent, strain, suggestion } from "./climbing/wall-engine.js";

function climb(s, count) {
  for (let i = 0; i < count; i++) {
    const { limb, target } = suggestion(s);
    assert.equal(placeLimb(s, limb, target.id), undefined);
  }
}

test("the selected kit sets the carried weight and invalid choices are rejected", () => {
  const light = { shoes: "precision", rack: 6, sleep: "none", lamp: false };
  assert.ok(validGear(light));
  assert.equal(gearWeight(light), 5.5);
  assert.equal(gearWeight(defaultGear), 11.1);
  assert.equal(gearWeight({ ...defaultGear, rack: 24 }), 12.3);
  assert.equal(gearWeight({ ...defaultGear, sleep: "bag" }), 7.5);
  const s = ascent(cliffs[0], light);
  light.rack = 24;
  assert.equal(equipment(s).weight, 5.5);
  assert.equal(handleBag(s), undefined);
  assert.equal(equipment(s).weight, 4.5);
  for (const gear of [null, {}, { ...light, shoes: "boots" }, { ...light, rack: "6" },
    { ...light, sleep: "tent" }, { ...light, lamp: 1 }]) {
    assert.equal(validGear(gear), false);
    assert.throws(() => ascent(cliffs[0], gear), TypeError);
  }
});

test("weight and compatible footholds affect both arms on the same move", () => {
  function effort(kind, gear, drop = false) {
    const s = ascent(cliffs[0], gear);
    if (drop) handleBag(s);
    for (const foot of ["lf", "rf"]) s.contacts[foot] = { ...s.contacts[foot], kind };
    climb(s, 1);
    return s.fatigue;
  }
  const light = { ...defaultGear, sleep: "none" };
  const precise = { ...defaultGear, shoes: "precision" };
  for (const arm of ["lh", "rh"]) {
    assert.ok(effort("bac", light)[arm] < effort("bac", defaultGear)[arm]);
    assert.ok(effort("bac", defaultGear)[arm] < effort("bac", precise)[arm]);
    for (const kind of ["reglette", "pince"]) {
      assert.ok(effort(kind, precise)[arm] < effort(kind, defaultGear)[arm]);
    }
    assert.equal(effort("bac", light, true)[arm], effort("bac", defaultGear, true)[arm]);
  }
});

test("clipping consumes one quickdraw until unclipped or recovered on descent", () => {
  const s = ascent(cliffs[0], { ...defaultGear, rack: 6 });
  for (let i = 0; i < 7; i++) {
    climb(s, 4);
    assert.equal(putAnchor(s, { x: s.hip.x, z: s.hip.z + .4 }), undefined);
    if (i < 6) assert.equal(clip(s, s.anchors.at(-1)), undefined);
  }
  assert.equal(equipment(s).remaining, 0);
  const hour = s.hour;
  assert.match(clip(s, s.anchors[6]), /dégaines/);
  assert.equal(s.hour, hour);
  assert.equal(s.anchors[6].clipped, false);
  assert.equal(clip(s, s.anchors[5]), undefined);
  assert.equal(equipment(s).remaining, 1);
  assert.equal(clip(s, s.anchors[6]), undefined);
  assert.equal(equipment(s).remaining, 0);
  assert.ok(descend(s));
  assert.equal(equipment(s).remaining, 1);
  while (descend(s)) {}
  assert.equal(equipment(s).remaining, 6);
});

test("the sleeping bag alone works only on the ground or on a ledge", () => {
  const bare = ascent(cliffs[0], { ...defaultGear, sleep: "none" });
  assert.equal(equipment(bare).canSleep, false);
  assert.match(bivouac(bare, 8), /sans couchage/);
  assert.equal(bare.hour, 7);
  const s = ascent(cliffs[0], { ...defaultGear, sleep: "bag" });
  assert.ok(equipment(s).canSleep);
  climb(s, 10);
  putAnchor(s, { x: s.hip.x, z: s.hip.z + .4 });
  assert.equal(clip(s, s.anchors[0]), undefined);
  assert.equal(equipment(s).canSleep, false);
  assert.match(bivouac(s, 8), /vire/);
  climb(s, 22);
  assert.ok(equipment(s).canSleep);
  assert.equal(bivouac(s, 8), undefined);
});

test("a point needs a separate rope action to hold a fall", () => {
  const s = ascent(cliffs[0]);
  climb(s, 8);
  assert.ok(putAnchor(s, { x: 0, z: 8 }));
  assert.ok(putAnchor(s, { x: 2, z: s.hip.z }));
  const point = { x: s.hip.x + .46, z: s.hip.z + .5 };
  assert.equal(putAnchor(s, point), undefined);
  assert.ok(putAnchor(s, point));
  assert.equal(equipment(s).clipped, undefined);
  assert.match(strain(s, 1e5), /pied/);
  assert.equal(s.trail.length, 0);
  assert.equal(strain(s, 1e5), undefined);
  assert.equal(s.falls, 1);
  assert.ok(clip(s, s.anchors[0]));
  climb(s, 8);
  assert.equal(clip(s, s.anchors[0]), undefined);
  const position = { ...s.contacts };
  climb(s, 12);
  assert.match(strain(s, 1e5), /retenu/);
  assert.deepEqual(s.contacts, position);
  assert.equal(s.falls, 2);
  // The checkpoint is history only. Downclimbing cannot detach the
  // loaded quickdraw or change the launch position during a fall.
  assert.ok(s.rope.hip.z > s.anchors[0].z);
  assert.equal(descend(s), false);
  assert.ok(s.anchors[0].clipped);
  assert.equal(s.trail.length, 8);
});

test("the return trip finds the pack even after a detour on the second ascent", () => {
  const s = ascent(cliffs[0]);
  climb(s, 20);
  assert.equal(s.hour, 8);
  climb(s, 12);
  assert.equal(handleBag(s), undefined);
  while (descend(s)) {}
  assert.equal(descentToBag(s), null);
  for (let i = 0; i < 6; i++) {
    assert.equal(placeLimb(s, "lh", "p6"), undefined);
    assert.equal(placeLimb(s, "lh", "p4"), undefined);
  }
  climb(s, 42);
  const index = descentToBag(s);
  assert.ok(index > 32);
  assert.equal(s.trail.length, 54);
  while (s.trail.length > index) assert.ok(descend(s));
  assert.equal(handleBag(s), undefined);
  assert.equal(s.bag, null);
});

test("a lighter climber must come back for the pack before sleeping", () => {
  const s = ascent(cliffs[0]), loaded = ascent(cliffs[0]);
  shift(s, -1, .2);
  shift(loaded, -1, .2);
  const hip = { ...s.hip };
  assert.equal(handleBag(s), undefined);
  assert.ok(equipment(s).hasBag);
  climb(s, 12);
  climb(loaded, 12);
  assert.ok(s.fatigue.lh < loaded.fatigue.lh);
  assert.ok(handleBag(s));
  assert.match(bivouac(s, 8), /duvet/);
  while (s.trail.length) assert.ok(descend(s));
  assert.deepEqual(s.hip, hip);
  assert.equal(handleBag(s), undefined);
  assert.equal(s.bag, null);
  s.hour = 22;
  assert.equal(bivouac(s, 8), undefined);
  assert.equal(s.hour, 6);
  assert.equal(s.day, 2);
  assert.ok(s.sleeping);
  assert.deepEqual(s.fatigue, { lh: 0, rh: 0 });
  assert.ok(placeLimb(s, "lh", "p6"));
  assert.equal(descend(s), false);
});

test("a suspended bivouac requires both a nearby clipped point and a sleeping bag", () => {
  const s = ascent(cliffs[1]);
  climb(s, 10);
  assert.ok(bivouac(s, 8));
  assert.ok(handleBag(s));
  assert.equal(putAnchor(s, {x:s.hip.x, z:s.hip.z+.62}), undefined);
  assert.ok(bivouac(s, 8));
  assert.equal(clip(s, s.anchors[0]), undefined);
  assert.equal(handleBag(s), undefined);
  assert.ok(equipment(s).canSleep);
  s.fatigue.lh = .85;
  assert.equal(bivouac(s, 4), undefined);
  assert.equal(s.fatigue.lh, .35);
});

test("saved equipment, contacts and the way back are isolated by route and account", t => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const values = new Map();
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) },
  });
  const s = ascent(cliffs[2], { shoes: "precision", rack: 24, sleep: "bag", lamp: false });
  handleBag(s);
  climb(s, 14);
  putAnchor(s, {x:s.hip.x, z:s.hip.z+.55});
  clip(s, s.anchors[0]);
  assert.ok(saveAscent(s, "a"));
  assert.equal(resumeAscent(cliffs[2], "b").moves, 0);
  assert.equal(resumeAscent(cliffs[0], "a").moves, 0);
  const copy = resumeAscent(cliffs[2], "a");
  assert.deepEqual(copy, s);
  while (descend(copy)) {}
  assert.ok(equipment(copy).hasBag);
  const [key, json] = [...values][0];
  const legacy = JSON.parse(json);
  delete legacy.gear;
  values.set(key, JSON.stringify(legacy));
  assert.deepEqual(resumeAscent(cliffs[2], "a"), { ...s, gear: defaultGear });
  for (const gear of [null, { ...s.gear, rack: 100 }]) {
    values.set(key, JSON.stringify({ ...legacy, gear }));
    assert.deepEqual(resumeAscent(cliffs[2], "a"), ascent(cliffs[2]));
  }
  const corrupt = JSON.parse(json);
  corrupt.trail.at(-1)[1] = s.route.holds.at(-1).id;
  values.set(key, JSON.stringify(corrupt));
  assert.equal(resumeAscent(cliffs[2], "a").moves, 0);
  values.set([...values.keys()][0], "{");
  assert.deepEqual(resumeAscent(cliffs[2], "a"), ascent(cliffs[2]));
});

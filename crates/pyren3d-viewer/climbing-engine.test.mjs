import { test } from "node:test";
import assert from "node:assert/strict";
import { footing, hint, move, options, probe, rest, routes, shift, start, syncArmFatigue, tick } from "./climbing/engine.js";

function takeHint(s) {
  const { limb, holdId } = hint(s);
  assert.ok(options(s, limb).some(p => p.id === holdId));
  assert.equal(move(s, limb, holdId), undefined);
  assert.equal(s.contacts[limb].id, holdId);
}

function checkReach(s) {
  assert.equal(new Set(Object.values(s.contacts).map(p => p.id)).size, 4);
  for (const [limb, p] of Object.entries(s.contacts)) {
    const hand = limb[1] === "h";
    const x = s.hip.x + (limb[0] === "l" ? -1 : 1) * (hand ? 0.2 : 0.12);
    const z = s.hip.z + (hand ? 0.5 : 0);
    const reach = Math.hypot(p.x - x, p.y - s.hip.y, p.z - z);
    assert.ok(reach <= (hand ? 0.84 : 0.99) + 1e-8, limb + " too far");
  }
}

test("testing the rock, missing the cone and pulling too hard never commit a move", () => {
  const s = start(routes[0], .35), before = structuredClone(s);
  const pull = { x: .15, y: 1 };
  const contact = probe(s, "lh", "p6", pull);
  assert.ok(contact.precise);
  assert.ok(contact.stance.hip.z > s.hip.z);
  assert.equal(contact.stance.contacts.lh.id, "p6");
  assert.match(move(s, "lh", "p6", { x: 0, y: -1 }), /glisse/);
  assert.match(move(s, "lh", "p6", { x: 0, y: 2 }), /force/);
  assert.ok(move(s, "lh", "p6", { x: NaN, y: 1 }));
  assert.ok(move(s, "lh", "p6", pull, "p33"));
  assert.ok(move(s, "lh", "p6", undefined, "p2"));
  assert.deepEqual(s, before);
});

test("a single stroke moves hand then foot, with two charges and a possible fall between them", () => {
  const linked = start(routes[0]), separate = start(routes[0]);
  const pull = { x: 0, y: 1 };
  assert.equal(move(separate, "lh", "p6", pull), undefined);
  const fall = start(routes[0]);
  fall.fatigue.rh = 1 - separate.fatigue.rh / 2;
  move(fall, "lh", "p6", pull, "p2");
  assert.equal(fall.status, "fell");
  assert.equal(fall.moves, 1);
  assert.equal(fall.contacts.lf.id, "p0");
  assert.equal(move(separate, "lf", "p2"), undefined);
  assert.equal(move(linked, "lh", "p6", pull, "p2"), undefined);
  assert.equal(linked.moves, 2);
  assert.equal(linked.precise, 1);
  assert.deepEqual(linked, separate);
  checkReach(linked);
});

test("the same traction can seat on a jug, strain a pinch, or skid in the rain", () => {
  const s = start(routes[0]), wet = start(routes[0], 0, { precipMmH: 5 });
  const pull = { x: Math.sin(.4), y: Math.cos(.4) };
  assert.ok(probe(s, "lh", "p6", pull).precise);
  const pinch = probe(s, "lh", "p7", pull);
  assert.ok(!pinch.precise && !pinch.slip);
  assert.ok(probe(wet, "lh", "p7", pull).slip);
  const tapped = start(routes[0]);
  move(tapped, "lh", "p6");
  move(s, "lh", "p6", pull);
  assert.ok(s.fatigue.lh < tapped.fatigue.lh && s.fatigue.rh < tapped.fatigue.rh);
  assert.equal(s.bearings.lh, Math.atan2(pull.x, pull.y));
  shift(s, 0, -1);
  const low = footing(s);
  shift(s, 0, 1);
  assert.ok(footing(s) > low);
  assert.equal(s.bearings.lh, Math.atan2(pull.x, pull.y));
});

test("each route allows deliberate contact at every suggested hold, even under load", () => {
  for (const route of routes) {
    const s = start(route);
    while (s.status === "playing" && s.moves < 80) {
      const { limb, holdId } = hint(s);
      let contact = probe(s, limb, holdId), pull;
      for (let i = 0; i < 4; i++) {
        pull = { x: Math.sin(contact.axis), y: Math.cos(contact.axis) };
        contact = probe(s, limb, holdId, pull);
      }
      assert.ok(contact.precise);
      assert.equal(move(s, limb, holdId, pull), undefined);
      assert.deepEqual(s.hip, contact.stance.hip);
      checkReach(s);
      tick(s, 3);
    }
    assert.equal(s.precise, s.moves);
    assert.equal(s.status, "won", route.name);
  }
});

for (const route of routes) {
  test(route.name + " can be climbed in full with both hands finishing at 11 m", () => {
    assert.equal(new Set(route.holds.map(p => p.id)).size, 40);
    const s = start(route);
    checkReach(s);
    while (s.status === "playing" && s.moves < 80) {
      takeHint(s);
      for (const side of [-1, 1, 0]) {
        shift(s, side);
        checkReach(s);
      }
      tick(s, 3);
      if (s.status !== "playing") break;
      for (const arm of ["lh", "rh"]) {
        if (s.fatigue[arm] >= 0.65) assert.equal(rest(s, arm), undefined);
      }
      assert.ok(s.contacts.lh.z !== 11 || s.contacts.rh.z !== 11);
    }
    assert.equal(s.status, "won");
    assert.equal(s.contacts.lh.z, 11);
    assert.equal(s.contacts.rh.z, 11);
    assert.equal(hint(s), null);
    assert.deepEqual(options(s, "lh"), []);
    const won = structuredClone(s);
    tick(s, 10);
    assert.ok(move(s, "lh", "p32"));
    assert.deepEqual(s, won);
  });
}

test("a hint adapts to a different first move without auto-playing or modifying the wall", () => {
  const s = start(routes[0]), initial = structuredClone(s);
  const suggested = hint(s);
  assert.deepEqual(s, initial);
  const other = options(s, suggested.limb).find(p => p.id !== suggested.holdId && p.z > s.height);
  assert.equal(move(s, suggested.limb, other.id), undefined);
  while (s.moves < 80 && s.status === "playing") takeHint(s);
  assert.equal(s.status, "won");
  assert.deepEqual(start(routes[0]), initial);
});

test("occupied, unreachable, and invalid targets cost no energy or time", () => {
  const s = start(routes[0]), initial = structuredClone(s);
  assert.ok(move(s, "lh", s.contacts.lf.id));
  assert.ok(move(s, "rh", "p34"));
  assert.ok(move(s, "rf", "missing"));
  assert.ok(move(s, "head", "p6"));
  assert.ok(rest(s, "lf"));
  shift(s, NaN);
  tick(s, 900);
  assert.deepEqual(s, initial);
});

test("weight transfer and shaking out an arm redistribute the effort", () => {
  const left = start(routes[0]), right = start(routes[0]);
  for (const s of [left, right]) {
    takeHint(s);
    shift(s, s === left ? -1 : 1);
    tick(s, 45);
  }
  assert.ok(left.hip.x < right.hip.x);
  assert.ok(left.fatigue.lh > right.fatigue.lh);
  assert.ok(left.fatigue.rh < right.fatigue.rh);
  const before = { ...left.fatigue };
  assert.equal(rest(left, "lh"), undefined);
  assert.ok(left.fatigue.lh < before.lh);
  assert.ok(left.fatigue.rh > before.rh);
  left.fatigue.rh = 0.99;
  left.fatigue.lh = 0.8;
  assert.ok(rest(left, "lh"));
  assert.deepEqual(left.fatigue, { lh: 0.8, rh: 0.99 });
});

test("expedition fatigue is a shared minimum, not a second charge for the same move", () => {
  const s = start(routes[0], 0.35);
  assert.deepEqual(s.fatigue, { lh: 0.35, rh: 0.35 });
  assert.ok(rest(s, "lh"));
  assert.deepEqual(s.fatigue, { lh: 0.35, rh: 0.35 });
  takeHint(s);
  tick(s, 50);
  const after = { ...s.fatigue };
  syncArmFatigue(s, 0.36);
  assert.deepEqual(s.fatigue, after);
  syncArmFatigue(s, 0.5);
  assert.deepEqual(s.fatigue, { lh: 0.5, rh: 0.5 });
  for (const value of [0.5, undefined, null, NaN, Infinity, -1, 2]) syncArmFatigue(s, value);
  assert.deepEqual(s.fatigue, { lh: 0.5, rh: 0.5 });
  assert.equal(s.expeditionFatigue, 0.5);
  assert.equal(s.status, "playing");
});

test("shaking out only transfers the extra strain, shared recovery preserves the difference", () => {
  const s = start(routes[0], 0.4);
  takeHint(s);
  shift(s, 1);
  tick(s, 30);
  const before = { ...s.fatigue };
  assert.equal(rest(s, "lh"), undefined);
  assert.equal(s.fatigue.lh, 0.4);
  assert.ok(s.fatigue.rh > before.rh && s.fatigue.rh - before.rh < before.lh - 0.4);
  const right = s.fatigue.rh;
  assert.ok(rest(s, "lh"));
  assert.equal(s.fatigue.rh, right);
  syncArmFatigue(s, 0.3);
  assert.equal(s.fatigue.lh, 0.3);
  assert.ok(Math.abs(s.fatigue.rh - (right - 0.1)) < 1e-10);
  assert.deepEqual(start(routes[0]).fatigue, { lh: 0, rh: 0 });
});

test("the same line with tired arms requires managing the extra strain", () => {
  function climb(initial, shakeOut) {
    const s = start(routes[0], initial);
    while (s.status === "playing" && s.moves < 80) {
      const { limb, holdId } = hint(s);
      assert.equal(move(s, limb, holdId), undefined);
      tick(s, 3);
      if (shakeOut && s.status === "playing") {
        for (const arm of ["lh", "rh"]) {
          if (s.fatigue[arm] >= 0.9) assert.equal(rest(s, arm), undefined);
          assert.ok(s.fatigue[arm] >= initial);
        }
      }
    }
    return s.status;
  }
  assert.equal(climb(0.35, false), "won");
  assert.equal(climb(0.75, false), "fell");
  assert.equal(climb(0.75, true), "won");
});

test("exhaustion can end a pitch, late HUD samples cannot rewrite a result", () => {
  const s = start(routes[0], 0.99);
  assert.equal(s.status, "playing");
  takeHint(s);
  syncArmFatigue(s, 1);
  assert.equal(s.status, "fell");
  const fallen = structuredClone(s);
  syncArmFatigue(s, 0);
  assert.deepEqual(s, fallen);
  const fresh = start(routes[0]);
  while (fresh.status === "playing" && fresh.moves < 80) takeHint(fresh);
  assert.equal(fresh.status, "won");
  const won = structuredClone(fresh);
  syncArmFatigue(fresh, 1);
  assert.deepEqual(fresh, won);
});

test("a fall freezes play until a new try, whether caused by hanging or movement", () => {
  for (const cause of ["time", "movement"]) {
    const s = start(routes[0]);
    takeHint(s);
    assert.equal(s.status, "playing");
    if (cause === "time") tick(s, 3600);
    else {
      s.fatigue.rh = 0.99999;
      const { limb, holdId } = hint(s);
      move(s, limb, holdId);
    }
    assert.equal(s.status, "fell");
    assert.equal(Math.max(s.fatigue.lh, s.fatigue.rh), 1);
    const fallen = structuredClone(s);
    assert.ok(rest(s, "lh"));
    assert.ok(move(s, "lf", "p2"));
    assert.equal(hint(s), null);
    shift(s, -1);
    tick(s, 30);
    assert.deepEqual(s, fallen);
    assert.deepEqual(start(s.route).fatigue, { lh: 0, rh: 0 });
  }
});

test("practice saves a personal best only for a completed route on this account", async t => {
  const { notebook } = await import("./climbing/game.js");
  const values = new Map();
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) },
  });
  const result = { status: "won", moves: 58 };
  assert.equal(notebook("alice", routes[0], { status: "fell", moves: 3 }), null);
  assert.equal(notebook(null, routes[0], result), null);
  assert.equal(notebook("alice", routes[0], result), 58);
  assert.equal(notebook("alice", routes[0], { ...result, moves: 59 }), 58);
  assert.equal(notebook("alice", routes[0], { ...result, moves: 56 }), 56);
  assert.equal(notebook("alice", routes[1]), null);
  assert.equal(notebook("bob", routes[0]), null);
  assert.equal(values.size, 1);
});

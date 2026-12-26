import { test } from "node:test";
import assert from "node:assert/strict";
import { guidance, record } from "./sports/wing.js";

function approach() {
  return {
    flight: { phase: "flying", headingDeg: 0, airspeedMps: 10, position: [0, 170, 1750], clearanceM: 10 },
    gates: [{ passed: true }, { missed: true }, { x: 0, y: 300 }],
    target: { x: 0, y: 440 }, windFrom: 0, windSpeed: 2,
  };
}

test("the school follows the next gate, correcting for actual drift even across north", () => {
  const s = approach();
  assert.match(guidance(s), /Anneau 3 à 130 m · Tout droit/);
  s.flight.headingDeg = 359;
  s.windFrom = 270;
  assert.match(guidance(s), /gauche/);
  s.windFrom = 90;
  assert.match(guidance(s), /droite/);
  s.gates[2].passed = true;
  assert.match(guidance(s), /Cible à 270 m/);
});

test("brake instructions are only given on final approach", () => {
  const s = approach();
  s.flight.clearanceM = 0.8;
  s.flight.phase = "inflating";
  assert.match(guidance(s), /Gonflage/);
  s.flight.phase = "running";
  assert.match(guidance(s), /Course/);
  s.flight.phase = "flying";
  assert.match(guidance(s), /Anneau/);
  s.gates[2].missed = true;
  assert.match(guidance(s), /Freine maintenant/);
  s.flight.clearanceM = 4;
  assert.match(guidance(s), /Freine à 1,5 m/);
});

test("only a soft landing can improve a pilot’s local score on that course", t => {
  const saved = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value),
  } });
  const result = { status: "landed", score: 820 };
  assert.equal(record(null, 0, result), 0);
  assert.equal(record("sam", 0, { status: "hard", score: 450 }), 0);
  assert.equal(record("sam", 0, result), 820);
  assert.equal(record("sam", 0, { status: "landed", score: 420 }), 820);
  assert.equal(record("jade", 0, { status: "active" }), 0);
  assert.equal(record("sam", 1, { status: "active" }), 0);
  assert.equal(saved.size, 1);
  assert.ok([...saved.keys()][0].startsWith("herisson.parapente.v1."));
  Object.defineProperty(globalThis, "localStorage", { get() { throw Error("blocked"); } });
  assert.equal(record("sam", 0, result), 0);
});

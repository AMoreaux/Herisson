import test from "node:test";
import assert from "node:assert/strict";
import { bearing, flightInputs, relativeWind } from "./adventure-paraglider.js";

test("the wind comes from the displayed bearing and rotates with the launch axis", () => {
  assert.equal(bearing(359.7), "N 0°");
  assert.equal(bearing(-90), "O 270°");
  const wind = heading => relativeWind({ heading, from: 270, wind: 14 });
  assert.equal(wind(270), "Face 14 km/h");
  assert.equal(wind(90), "Arrière 14 km/h");
  assert.equal(wind(0), "De gauche 14 km/h");
  assert.equal(wind(180), "De droite 14 km/h");
  assert.equal(wind(225), "Face 10 km/h · De droite 10 km/h");
});

test("releasing one pointer keeps the other brake and keyboard input", () => {
  const held = new Map([[1, "ArrowLeft"], [2, "ArrowDown"], ["ArrowRight", "ArrowRight"]]);
  assert.deepEqual(flightInputs(held), { turn: 0, brake: 1 });
  held.delete(1);
  assert.deepEqual(flightInputs(held), { turn: 1, brake: 1 });
  held.clear();
  assert.deepEqual(flightInputs(held), { turn: 0, brake: 0 });
});

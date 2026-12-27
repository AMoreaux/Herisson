import test from "node:test";
import assert from "node:assert/strict";
import { approach, mountNavigation } from "./sports/wing-nav.js";

const meadow = { x: 0, y: 1200, altitude: 1900, name: "Pré" };
const flight = {
  position: [0, 0, 2150], headingDeg: 0, phase: "flying", distanceM: 350,
  clearanceM: 120, sinkMps: 1, airspeedMps: 10, groundspeedMps: 8,
  flow: { windDirDeg: 0, windMps: 2 },
};

test("the approach compares the bearing to the ground track, including drift across north", () => {
  const hint = (headingDeg, windDirDeg) =>
    approach({ ...flight, headingDeg, flow: { windDirDeg, windMps: 2 } }, meadow);
  assert.match(hint(359, 0), /alignée/);
  assert.match(hint(359, 270), /10° à gauche/);
  assert.match(hint(359, 90), /12° à droite/);
  assert.match(hint(12, 90), /alignée/);
  assert.match(hint(180, 0), /derrière/);
  assert.match(approach({ ...flight, groundspeedMps: 0 }, meadow), /nulle/);
  assert.match(approach({ ...flight, position: [1, 1200, 2100] }, meadow), /Au-dessus/);
});

test("ground proximity takes priority without prompting a flare on launch or during an incident", () => {
  const low = { ...flight, clearanceM: 1.5 };
  assert.match(approach(low, meadow), /arrondi/);
  assert.match(approach({ ...low, clearanceM: 6 }, meadow), /Sol proche/);
  for (const change of [{ phase: "inflating" }, { phase: "running" }, { distanceM: 15 },
    { sinkMps: -.2 }, { reserve: true }, { stalled: true }, { stallRisk: .6 }, { collapse: -.4 }]) {
    assert.doesNotMatch(approach({ ...low, ...change }, meadow), /Freine/);
  }
});

test("the dial distinguishes heading, track and incoming wind, and forgets the previous flight", () => {
  const elements = new Map();
  const element = key => {
    if (!elements.has(key)) elements.set(key, {
      style: {},
      setAttribute(k, v) { this[k] = v; },
      removeAttribute(k) { delete this[k]; },
    });
    return elements.get(key);
  };
  const nav = mountNavigation({ querySelector: element, querySelectorAll: () => [..."NESO"].map(element) });
  nav.update({ ...flight, headingDeg: 90 }, meadow);
  assert.equal(element("[data-wind-from]").transform, "rotate(-90)");
  assert.equal(element("[data-meadow]").transform, "rotate(-90)");
  assert.equal(element("N").x, -46);
  assert.equal(element("svg")["aria-label"], "Cap 90°, route 101°, vent du 0°, Pré à 1,2 km au 0°");
  nav.update({ ...flight, position: [20, 0, 2130] }, null);
  assert.equal(element("[data-range]").style.display, "none");
  assert.equal(element("[data-meadow]").style.display, "none");
  assert.match(element("[data-trace]").points, /-10,0/);
  nav.reset();
  assert.equal(element("[data-trace]").points, undefined);
  nav.update(flight, null);
  assert.equal(element("[data-trace]").points, "0,0 0,0");
});

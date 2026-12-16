import test from "node:test";
import assert from "node:assert/strict";
import { eligibilityMarkup, requirement } from "./sport-import.js";
test("no numeric athletic fields or one-off import in a race entry", () => {
  const html = eligibilityMarkup(true);
  assert.doesNotMatch(html, /type="number"|data-provider|data-import/);
  assert.match(html, /name="consent" required disabled/);
  assert.match(eligibilityMarkup(false), /hidden disabled/);
});
test("eligibility explains missing data without inventing counts", () => {
  assert.match(requirement({ linked: false }), /Athlète/);
  assert.match(requirement({ linked: true, count: 5, scores: { climb: 2, endurance: 5 } }), /descente/);
  assert.match(
    requirement({ linked: true, eligible: true, count: 4, scores: { climb: 2, endurance: 5, descent: 3 } }),
    /Montée 25\/100 · Descente 50\/100 · Endurance 100\/100 · Technique commune 50\/100/,
  );
});

test("verified fractional levels display as whole points", () => {
  const label = requirement({ linked: true, eligible: true, count: 5, scores: { climb: 3.92, descent: 1.12, endurance: 1 } });
  assert.match(label, /Montée 73\/100 · Descente 3\/100 · Endurance 0\/100/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { moveStart, zoneRows } from "./heart-zones.js";
import { sheet } from "./athlete.js";

const starts = [94, 113, 140, 150, 169];

test("a boundary belongs to the zone starting there, with no gaps or duplicate bpm", () => {
  assert.deepEqual(zoneRows(starts, 188), [
    [94, 112], [113, 139], [140, 149], [150, 168], [169, 188],
  ]);
  assert.deepEqual(zoneRows(moveStart(starts, 2, 137, 188), 188).slice(1, 3), [[113, 136], [137, 149]]);
  assert.equal(starts[2], 140);
});

test("heart zone edits never cross other handles or the maximum", () => {
  for (const [i, min, max] of [[0, 30, 112], [1, 95, 139], [2, 114, 149], [3, 141, 168], [4, 151, 188]]) {
    assert.equal(moveStart(starts, i, 0, 188)[i], min);
    assert.equal(moveStart(starts, i, 300, 188)[i], max);
    assert.equal(moveStart(starts, i, min + 0.6, 188)[i], min + 1);
  }
});

const skills = [["climb", "Endurance en montée", "En côte", 78]];
test("the athlete sheet separates physiology from itinerary and gear", () => {
  const profile = { age: 31, mass_kg: 62.5, vo2max: 54, vo2max_estimated: true,
    hr_max: 188, hr_rest: 48, threshold_pace_s_per_km: 245 };
  const html = sheet({ profile, skills });
  for (const label of ["Estimée", "62,5", "4′05", "Zones cardiaques", "Données importées", 'value="78"']) {
    assert.ok(html.includes(label));
  }
  assert.doesNotMatch(html, /équipement|itinéraire|sac|sortie|#course|Camille/i);
});

test("no profile means no invented measurements, while imports and creation remain available", () => {
  const html = sheet({ profile: null, skills });
  assert.match(html, /Créer ma fiche/);
  assert.match(html, /data-provider="coros"/);
  assert.match(html, /data-provider="strava"/);
  assert.doesNotMatch(html, /VO₂max|FC max|Zones cardiaques|undefined/);
});

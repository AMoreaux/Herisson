import test from "node:test";
import assert from "node:assert/strict";
import { planComparison } from "./race-comparison.js";

const planned = { seconds: 3600, stoppedS: 90, unlitS: 0, energyPct: 60, chargePct: 20,
  spares: 1, carbsG: 55, portions: 2, drunkMl: 400 };

test("the comparison gives signed actual minus plan differences with explicit units", () => {
  const actual = { ...planned, seconds: 3665, stoppedS: 30, unlitS: 15, energyPct: 52,
    chargePct: 95, spares: 0, portions: 1, drunkMl: 500 };
  const html = planComparison({ planned, actual });
  assert.match(html, /1 min 05 s de plus que prévu/);
  assert.match(html, /Prévu.*Réalisé.*Écart/s);
  assert.match(html, /1:00:00.*1:01:05.*\+1:05/s);
  assert.match(html, /−1:00/);
  assert.match(html, /−8 pts/);
  assert.match(html, /\+75 pts/);
  assert.match(html, /\+100 ml/);
  assert.match(html, /\+0:15/);
  assert.doesNotMatch(html, /NaN|undefined|−0 pts/);
});

test("missing and partial comparisons do not invent a finish or battery data", () => {
  assert.equal(planComparison(null), "");
  assert.equal(planComparison({ planned }), "");
  assert.equal(planComparison({ planned, actual: { seconds: 0 } }), "");
  const equal = planComparison({ planned, actual: { seconds: 3600, energyPct: 60 } });
  assert.match(equal, /[Mm]ême chrono/);
  assert.doesNotMatch(equal, /[Ff]rontale|[Rr]echange|NaN/);
});

test("an earlier finish shows time saved and counts zero gels without guessing missing measurements", () => {
  const html = planComparison({
    planned: { ...planned, gels: 1 },
    actual: { seconds: 3564, gels: 0, carbsG: -1, chargePct: NaN },
  });
  assert.match(html, /36 s de moins que prévu/);
  assert.match(html, /−0:36/);
  assert.match(html, /Dont gels du sac.*<td>1<\/td><td>0<\/td>.*−1<\/td>/);
  assert.doesNotMatch(html, /Glucides ingérés|Charge de la frontale/);
});

const reference = { seconds: 600, splits: [{ m: 1250, at: 300 }, { m: 2045, at: 600 }] };

test("sector times distinguish a gain on a leg from the delay still remaining at its end", () => {
  const actual = { seconds: 610, splits: [{ m: 1250, at: 330 }, { m: 2045, at: 610 }] };
  const html = planComparison({ planned: reference, actual });
  assert.match(html, /Temps par secteur/);
  assert.match(html, /0 à 1,25 km.*5:00.*5:30.*\+0:30/s);
  assert.match(html, /1,25 à 2,045 km.*5:00.*4:40.*−0:20.*Cumul \+0:10/s);
});

test("incomplete or misaligned splits keep the overall result without comparing different sectors", () => {
  for (const splits of [undefined, [], [null, null], [{ m: 2045, at: 600 }],
    [{ m: 1251, at: 300 }, { m: 2045, at: 600 }],
    [{ m: 1250, at: 300 }, { m: 2045, at: 598 }],
    [{ m: 1250, at: 601 }, { m: 2045, at: 600 }]]) {
    const html = planComparison({ planned: reference, actual: { seconds: 600, splits } });
    assert.match(html, /Même chrono/);
    assert.doesNotMatch(html, /Temps par secteur|NaN/);
  }
});

test("the journal anchors use actual passage seconds, not the forecast or rounded distance", () => {
  const actual = { seconds: 610, splits: [{ m: 1250, at: 330 }, { m: 2045, at: 610 }] };
  const html = planComparison({ planned: reference, actual });
  assert.deepEqual([...html.matchAll(/data-passage-s="(\d+)"/g)].map(m => Number(m[1])), [330, 610]);
});

test("long comparisons show all sector times directly", () => {
  const splits = Array.from({ length: 10 }, (_, i) => ({ m: (i + 1) * 1000, at: (i + 1) * 60 }));
  const actual = { seconds: 600, splits };
  const html = planComparison({ planned: actual, actual });
  assert.match(html, /Temps par secteur \(10\).*9 à 10 km/s);
  assert.doesNotMatch(html, /<details|<summary/);
});

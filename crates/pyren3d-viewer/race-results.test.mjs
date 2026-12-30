import test from "node:test";
import assert from "node:assert/strict";
import {
  personalRecord,
  soloRecordKey,
  measuredSectors,
  soloRetryAdvice,
  soloSummary,
  soloProfile,
  thermalRecap,
  stageControls,
  personalImpact,
} from "./race-results.js";

const report = {
  completed: true,
  seconds: 512,
  distance: 2000,
  ascent: 200,
  descent: 186,
  pace: 251,
  moving: 502,
  averageHr: 153,
  drunk: 400,
  eaten: 20,
  initial: 65,
  mean: [70, 75],
  actual: {
    stoppedS: 10,
    energyPct: 90,
    splits: [
      { m: 1000, at: 300 },
      { m: 2000, at: 512 },
    ],
  },
  replay: {
    m: 2000,
    points: [
      [0, 0],
      [1000, 0],
      [0, 0],
    ],
  },
};

test("les conseils de reprise dépendent du motif d’arrêt fourni par la simulation", () => {
  const advice = reason => soloRetryAdvice({ completed: false, reason });
  assert.match(advice("déficit hydrique persistant"), /eau/);
  assert.match(advice("réserves et apports insuffisants"), /ravitaillements/);
  assert.match(advice("troubles digestifs persistants"), /fractionne/i);
  assert.match(advice("épuisement prolongé"), /effort/);
  assert.match(advice("hypothermie sévère"), /chaud/);
  assert.match(advice("Glacier 14° · Pas de crampons dans le sac"), /Mon sac/);
  assert.match(advice("Pente 34° · Piolet en main · usage « pente raide » manquant"), /Mon sac/);
  assert.match(advice("piolet requis (glacier 34°)"), /Mon sac/);
  assert.equal(soloRetryAdvice({ completed: true, reason: "épuisement prolongé" }), "");
  for (const reason of [null, undefined, "arrêt volontaire", "inconnu"]) assert.equal(advice(reason), "");
});

test("only completed solo routes set a personal best for that account and route", (t) => {
  const key = soloRecordKey(report, "one");
  assert.ok(key);
  assert.notEqual(key, soloRecordKey(report, "two"));
  assert.notEqual(
    key,
    soloRecordKey(
      {
        ...report,
        replay: {
          ...report.replay,
          points: [
            [0, 0],
            [0, 1000],
            [0, 0],
          ],
        },
      },
      "one",
    ),
  );
  assert.equal(soloRecordKey({ ...report, completed: false }, "one"), null);
  assert.equal(soloRecordKey(report, null), null);
  const items = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      setItem: (k, v) => items.set(k, String(v)),
      getItem: (k) => items.get(k),
    },
  });
  t.after(() =>
    previous ? Object.defineProperty(globalThis, "localStorage", previous) : delete globalThis.localStorage,
  );
  assert.match(personalRecord(key, 512, String), /Record personnel/);
  assert.doesNotMatch(personalRecord(key, 600, String), /Record personnel/);
  assert.equal(items.get(key), "512");
  assert.match(personalRecord(key, 510, String), /510/);
  assert.equal(personalRecord(null, 14, String), "");
});

test("solo sectors show measured times when the forecast was unavailable", () => {
  const html = measuredSectors(report, String);
  assert.match(html, /data-passage-s="512"/);
  assert.match(html, /<td>212<\/td><td>512<\/td>/);
  assert.doesNotMatch(html, /Prévu|Écart|<details|<summary/);
  assert.equal(measuredSectors({ ...report, completed: false }, String), "");
  assert.equal(measuredSectors({ ...report, comparison: { planned: report.actual } }, String), "");
});

test("live and replay share one desktop camera selector and a separate muted switch", () => {
  for (const duration of [0, report.seconds]) {
    const html = stageControls(false, duration);
    assert.equal(html.match(/<select data-camera/g)?.length, 1);
    assert.deepEqual([...html.matchAll(/<option value="([a-z]+)">/g)].map(m => m[1]), ["auto", "chase", "drone", "map"]);
    assert.doesNotMatch(stageControls(true, duration), /data-camera/);
    for (const controls of [html, stageControls(true, duration)])
      assert.match(controls, /role="switch" aria-checked="false" aria-label="Sons de course"/);
  }
});

test("finish controls and personal measurements are independent of standings", () => {
  const html = stageControls(false, report.seconds) + soloSummary(report, String) + personalImpact(null);
  assert.doesNotMatch(html, /Classement|Podium|Dossard|duel|data-pane="rank"|NaN|undefined/);
  assert.match(html, /data-scrub/);
  assert.match(html, /D\+.*200 m.*D−.*186 m/s);
  assert.match(html, /4:11 \/km/);
  assert.doesNotMatch(html, /Thermique|glucides|demandés|Bilan personnel/);
  assert.doesNotMatch(stageControls(false, 0), /data-replay/);
});

test("solo saves and private race results show only recorded thermal exposure and fatigue", () => {
  const thermalHistory = { heatS: 62, coldS: 120, heatPeak: 0.62, coldPeak: 0.711 };
  const thermalSectors = [{ m: 1250, heat: 420, cold: 14 }, { m: 2000, heat: 620, cold: 711 }];
  const vitals = { thermalHistory, thermalSectors };
  const race = personalImpact({ vitals });
  assert.match(race, /Chaleur.*0:01:02.*62 %/s);
  assert.match(race, /Froid.*0:02:00.*71,1 %/s);
  assert.match(race, /Pics par secteur.*1,25 km.*1,4 %.*42 %.*2 km.*71,1 %.*62 %/s);
  assert.doesNotMatch(race, /<details|<summary/);
  assert.equal(thermalRecap(thermalHistory, thermalSectors), race);
  assert.doesNotMatch(thermalRecap(thermalHistory), /Pics par secteur/);
  assert.doesNotMatch(soloSummary(report, String), /Thermique/);
  assert.doesNotMatch(personalImpact({ vitals: {} }), /Thermique/);
  assert.doesNotMatch(personalImpact({ vitals: { thermalHistory: { heatS: null } } }), /undefined|NaN|Thermique/);
});

test("finish summary compares only complete runs and hides empty figures", () => {
  const comparison = { planned: { seconds: 600 }, actual: { seconds: 512 } };
  assert.match(soloSummary({ ...report, comparison }, String), /1 min 28 s de moins que prévu/);
  const partial = soloSummary({ ...report, completed: false, comparison, actual: { stoppedS: 0 },
    averageHr: null, pace: null, descent: null }, String);
  assert.doesNotMatch(partial, /que prévu|À l’arrêt|FC moyenne|Allure|D−|null|NaN/);
});

test("profile follows travelled distance and copes with flat or absent samples", () => {
  assert.equal(soloProfile([]), "");
  assert.equal(soloProfile([[0, 0, 100], [0, 30, 101]]), "");
  const flat = soloProfile([[0, 0, 100], [20, 10, 100]]);
  assert.match(flat, /Profil altimétrique/);
  assert.doesNotMatch(flat, /NaN|Infinity|undefined/);
});

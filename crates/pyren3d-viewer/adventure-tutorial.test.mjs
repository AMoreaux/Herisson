import test from "node:test";
import assert from "node:assert/strict";
import { advance, lesson, readProgress } from "./adventure-tutorial.js";
import { advice, cues, fieldGuide, tipText } from "./adventure-guide.js";
import { renderBook } from "./adventure-carnet.js";

const state = () => ({
  journal: { lifetime: [0, 0], heading: 150, goal: { name: "Hospice de France" } },
  intensity: 65, camera: "drone", daylightS: 300,
});

test("Du parking au journal, les gestes font progresser les dix étapes", () => {
  const s = state();
  const p = { mode: "welcome" };
  function expect(step, event) {
    advance(p, s, event);
    assert.equal(p.step, step);
  }
  expect(1, "start");
  assert.match(lesson(p, s, "", true)[1], /Pince/);
  assert.match(lesson(p, s, "", false)[1], /molette/);
  s.journal.heading++;
  expect(1);
  s.journal.heading += 12;
  expect(2);
  s.journal.lifetime[0] = 4;
  expect(3);
  s.walkName = "À vue";
  s.walkRemaining = 60;
  expect(3);
  assert.equal(lesson(p, s, "")[2], "#av-goal");
  s.walkName = "Col";
  assert.match(lesson(p, s, "")[1], /Arrêter le trajet/);
  s.walkName = "Hospice de France";
  expect(4);
  s.journal.door = { ready: true };
  expect(4);
  s.journal.room = "refuge:way/63820853";
  expect(5);
  expect(5, "fill");
  expect(5, "drink");
  assert.match(lesson(p, s, "pack")[1], /Remplir/);
  expect(6, "fill");
  assert.match(lesson(p, s, "")[3], /Boucle de l’Hospice/);
  expect(6, "board");
  expect(7, "loop");
  s.journal.room = null;
  expect(7);
  s.intensity--;
  expect(8);
  expect(9, "book");
  expect(9, "feats");
  s.journal.lifetime[0] = 1000;
  expect(10, "feats");
  expect(10, "outings");
  assert.equal(p.mode, "playing");
  s.journal.room = "refuge:way/63820853";
  expect(10, "outings");
  assert.equal(p.mode, "choice");
});

test("la préparation de la boucle permet de comparer les repos sans en déclencher un", () => {
  const s = state();
  const p = { mode: "playing", step: 6 };
  const detail = { querySelector: () => ({ dataset: { av: "bench" } }) };
  assert.match(lesson(p, s, "board", false, detail)[1], /sieste gratuite.*dortoir/);
  for (const page of ["bench", "dorm"]) {
    assert.equal(lesson(p, s, page, true)[2], '[data-av="back"]');
    assert.equal(advance(p, s, page), false);
  }
});

test("l’enregistrement en pause peut reprendre ou se terminer au refuge", () => {
  const s = state();
  const p = { mode: "playing", step: 9 };
  assert.equal(lesson(p, s, "")[2], '[data-action="start"]');
  s.journal.recording = { paused: false };
  assert.match(lesson(p, s, "")[1], /point orange/);
  s.journal.recording.paused = true;
  assert.equal(lesson(p, s, "")[2], '[data-action="resume"]');
  assert.doesNotMatch(lesson(p, s, "")[1], /point orange/);
  assert.equal(lesson(p, s, "book")[2], '[data-av="close"]');
  s.journal.lifetime[0] = 1000;
  advance(p, s, "feats");
  s.journal.room = "refuge:way/63820853";
  for (const paused of [true, false]) {
    s.journal.recording.paused = paused;
    advance(p, s, "outings");
    assert.equal(p.mode, "playing");
    assert.equal(lesson(p, s, "outings")[2], '[data-av="finish-outing"]');
  }
  s.journal.recording = null;
  advance(p, s, "outings");
  assert.equal(p.mode, "choice");
});

test("Reprise, ancienne partie et stockage refusé", () => {
  const s = state();
  const saved = { mode: "paused", step: 5, drank: true, tips: true, seen: ["rain"] };
  const storage = { getItem: key => key === "a" ? JSON.stringify(saved) : null };
  const p = readProgress(storage, "a");
  assert.equal(advance(p, s, "fill"), false);
  assert.deepEqual(p, saved);
  advance(p, s, "start");
  advance(p, s, "fill");
  assert.equal(p.step, 6);
  s.journal.lifetime[0] = 1500;
  s.journal.room = "refuge:way/63820853";
  assert.match(lesson(p, s, "")[3], /Boucle des prairies/);
  assert.equal(readProgress(storage, "b").mode, "off");
  for (const getItem of [() => "{", () => { throw Error("indisponible"); }, () => '{"mode":"playing","step":34}'])
    assert.equal(readProgress({ getItem }, "a").mode, "off");
});

test("Passer les étapes ne simule ni arrivée, ni récompense", () => {
  const s = state();
  const p = {};
  advance(p, s, "start");
  for (let i = 0; i < 10; i++) advance(p, s, "skip");
  assert.equal(p.mode, "finished");
  assert.deepEqual(s, state());
  advance(p, s, "start");
  assert.equal(p.step, 1);
});

test("Les onze conseils ont un déclencheur et restent consultables dans le guide", () => {
  const s = state();
  assert.deepEqual(cues(s), []);
  Object.assign(s.journal, { camp: {}, partners: [[0, 1]], rock: {} });
  Object.assign(s, { velocity: 2, slope: 0.14, vitals: { hunger: { level: 1 } }, ridge: "sommet",
    quick: { fill: { allowed: true }, glacier: true }, weather: { label: "Pluie" }, daylightS: 0 });
  assert.deepEqual(cues(s).sort(), Object.keys(advice).filter(id => id !== "incident").sort());
  const tutorial = { mode: "paused", step: 4, tips: true };
  const html = renderBook("guide", { tutorial });
  assert.match(html, /aria-current="page"[^>]*>Guide/);
  assert.match(html, /Reprendre · 4\/10/);
  assert.doesNotMatch(html, /<details|<summary/);
  assert.match(html, /data-reader aria-label="Sujet du guide"/);
  assert.equal(html.match(/<option value=/g).length, 15);
  assert.equal(html.match(/<section hidden>/g).length, 14);
  for (const [title, body] of Object.values(advice)) {
    assert.ok(html.includes(title));
    assert.ok(html.includes(body));
  }
  assert.doesNotMatch(html, /data-av="advice"/);
  assert.match(fieldGuide(tutorial, true), /data-av="advice"/);
});

test("Une flasque remplie pendant la suspension valide le plein à la reprise", () => {
  for (const event of ["start", "restore"]) {
    const s = { ...state(), water: 0.5, capacity: 0.5 };
    const mode = event === "start" ? "paused" : "playing";
    const p = { mode, step: 5, drank: true };
    assert.equal(advance(p, s, event), true);
    assert.equal(p.step, 6);
    for (const conditions of [
      { water: 0.35 }, { water: 0, capacity: 0 }, { water: undefined }, { capacity: undefined },
    ]) {
      const partial = { mode, step: 5, drank: true };
      advance(partial, { ...s, ...conditions }, event);
      assert.equal(partial.step, 5);
    }
    const untouched = { mode, step: 5, drank: false };
    advance(untouched, s, event);
    assert.equal(untouched.step, 5);
  }
});

test("La première gorgée ne valide pas le plein sur la mesure précédente", () => {
  const s = { ...state(), water: 0.5, capacity: 0.5 };
  const p = { mode: "playing", step: 5 };
  advance(p, s, "drink");
  advance(p, s, "pack");
  assert.equal(p.step, 5);
  assert.equal(p.drank, true);
});

test("Le conseil d’imprévu reste dans le panneau de décision", () => {
  const status = { incident: { title: "Chute", reason: "Glissade", choices: [] } };
  const panel = tips => renderBook("incident", { status, tutorial: { tips } });
  assert.ok(panel(true).includes(advice.incident[1]));
  assert.ok(!panel(false).includes(advice.incident[1]));
  status.incident = null;
  assert.ok(!panel(true).includes(advice.incident[1]));
});

test("Les conseils suivent les gestes du joueur sans objectifs chiffrés", () => {
  const s = state();
  s.quick = { equipment: { light: 0, items: [{ kind: "lamp", chargePct: 90 }] } };
  for (const [id, entry] of Object.entries(advice)) {
    assert.doesNotMatch(entry.join(" ") + tipText(id, s), /\d/);
  }
  assert.match(tipText("night", s), /Allume/);
  s.quick.equipment.light = 2;
  assert.match(tipText("night", s), /batterie/);
  s.velocity = 0.11;
  assert.match(tipText("slope", s), /pas courts/);
  s.vitals = { digestingG: 15 };
  assert.match(tipText("hunger", s), /Digestion/);
  s.journal.size = 2;
  assert.match(tipText("people", s), /distancer/);
});

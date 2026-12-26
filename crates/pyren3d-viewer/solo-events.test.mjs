import test from "node:test";
import assert from "node:assert/strict";
import { soloLight, nextIncident, soloDecisions } from "./solo-events.js";

test("the solo kit uses the mass and compatible cells of the chosen catalogue model", () => {
  assert.deepEqual(soloLight("frontale-compacte",1,2,true), {hours:[12,4,1], grams:126, spares:1, mode:2, auto:true});
  assert.equal(soloLight("frontale-endurance",2,1,false).grams,235);
  assert.equal(soloLight("",0,0,false),null);
});

test("solo notifies once per pending episode and clears resolved prompts", () => {
  const e = {id:3,kind:"fall",injury:{deadline:124}};
  const state = {raceEvents:[e]};
  assert.equal(nextIncident(state).id,3);
  e.injury.decision = {choice:"rest"};
  assert.equal(nextIncident(state),undefined);
  state.raceEvents.push({id:4,kind:"headlamp",headlamp:{}});
  assert.equal(nextIncident(state).id,4);
  state.raceEvents.at(-1).headlamp.swapAt=39;
  assert.equal(nextIncident(state),undefined);
});

test("solo decisions explain the simulated deadline while the dialog holds the clock", () => {
  const event = { id: 2, kind: "cramp", start: { m: 1500, at: 90 }, cramp: { deadline: 210, fallback: "slow" } };
  const state = { raceEvents: [event] };
  for (const asking of [false, true]) {
    const html = soloDecisions(state, asking);
    assert.match(html, /Sans réponse.*consigne.*2 minutes simulées/);
    assert.match(html, /décompte reprend avec la course/);
    assert.match(html, /data-deadline="210"/);
    assert.equal(html.includes("Me demander"), asking);
  }
  event.cramp.decision = { choice: "walk" };
  assert.doesNotMatch(soloDecisions(state, false), /Sans réponse/);
  assert.equal(soloDecisions({ raceEvents: [{ id: 3, headlamp: {} }] }, false), "");
});

test("a cramp prompts only until answered, even during recovery", () => {
  const event = { id: 2, kind: "cramp", cramp: { deadline: 1500 } };
  const state = { raceEvents: [event] };
  assert.equal(nextIncident(state), event);
  event.cramp.decision = { choice: "walk", until: 1490 };
  assert.equal(nextIncident(state), undefined);
});

test("the solo notification follows the same deadline order as the available buttons", () => {
  const lamp = { id: 1, headlamp: {} };
  const late = { id: 2, cramp: { deadline: 230 } };
  const soon = { id: 3, weather: { deadline: 205 } };
  const state = { raceEvents: [lamp, late, soon] };
  assert.equal(nextIncident(state), soon);
  soon.weather.decision = { choice: "slow" };
  assert.equal(nextIncident(state), late);
  late.end = { at: 220 };
  assert.equal(nextIncident(state), lamp);
  assert.deepEqual(state.raceEvents.map(e => e.id), [1, 2, 3]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { soloLight, nextIncident } from "./solo-events.js";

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

test("a cramp prompts only until answered, even during recovery", () => {
  const event = { id: 2, kind: "cramp", cramp: { deadline: 1500 } };
  const state = { raceEvents: [event] };
  assert.equal(nextIncident(state), event);
  event.cramp.decision = { choice: "walk", until: 1490 };
  assert.equal(nextIncident(state), undefined);
});

import test from "node:test";
import assert from "node:assert/strict";
import { refugeLife } from "./refuge-life.js";
import { npcLook } from "./adventure-avatar.js";

test("le banc et la table suivent la tenue du sac et libèrent chaque vue une seule fois", async t => {
  const controller = new AbortController();
  const ui = new EventTarget();
  ui.querySelector = () => ui;
  ui.hasAttribute = () => false;
  ui.contains = () => false;
  ui.dataset = {};
  ui.matches = false;
  const before = {};
  for (const [key, value] of Object.entries({
    document: ui, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
  })) {
    before[key] = globalThis[key];
    globalThis[key] = value;
  }
  t.after(() => Object.assign(globalThis, before));
  const look = npcLook([0,1,0,1,0,1,0], "kiprun-run-900-pluie-h");
  const rebuilt = [], released = [], shots = [];
  function actors({models}) {
    const id = models[0];
    rebuilt.push(id);
    return { equipment:id, dispose() { released.push(id); } };
  }
  const life = refugeLife(ui, controller.signal, ui, () => look, actors,
    (view, kind) => shots.push([view.equipment,kind]), () => {});
  const tick = async (rev, busy) => {
    life.update({ journal:{ rev, busy }, paused:false });
    await Promise.resolve();
  };
  await tick(1,0);
  await tick(2,1);
  assert.equal(rebuilt.length,1);
  look.models[0] = "quechua-mh100-zip-h";
  await tick(2,0);
  assert.equal(life.equipment,look.models[0]);
  assert.equal(released.length,1);
  look.models[0] = "kiprun-run-100-t-shirt-h";
  assert.ok(life.play("meal"));
  assert.deepEqual(shots, [[look.models[0],"meal"]]);
  await tick(3,0);
  assert.equal(rebuilt.length,3);
  assert.equal(released.length,2);
  controller.abort();
  assert.deepEqual(released,rebuilt);
});

test("le réveil conserve le dortoir sans vue de marche intermédiaire et respecte le mouvement réduit", t => {
  const ui = new EventTarget(), controller = new AbortController();
  ui.querySelector = () => ui;
  ui.hasAttribute = ui.contains = () => false;
  ui.dataset = {};
  ui.matches = false;
  const before = {};
  for (const [key,value] of Object.entries({
    document:ui, requestAnimationFrame:() => 1, cancelAnimationFrame:() => {},
  })) {
    before[key] = globalThis[key];
    globalThis[key] = value;
  }
  t.after(() => Object.assign(globalThis,before));
  const look = npcLook([0,1,0,1,0,1,0],"kiprun-run-900-pluie-h");
  const frames = [];
  const life = refugeLife(ui,controller.signal,ui,() => look,() => ({}),
    (_,kind) => frames.push(kind),() => frames.push("walk"));
  const rest = sleeping => life.update({ journal:{rest:sleeping ? {kind:"sleep"} : null} });
  rest(true);
  rest(false);
  assert.deepEqual(frames,["sleep","wake"]);
  life.stop();
  ui.matches = true;
  rest(true);
  rest(false);
  assert.deepEqual(frames.slice(-2),["sleep","walk"]);
  assert.equal(life.play("meal"),false);
  controller.abort();
});

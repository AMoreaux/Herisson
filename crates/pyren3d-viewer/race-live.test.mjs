import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { equipment, foods } from "./race-catalog.js";
import { lampControls, updateLamp } from "./race-light.js";
import { finish, bagActions, bindPace, gearState, raceSignals } from "./race-live.js";

test("the immediate running constraint leads without losing other actionable conditions", () => {
  const running = { status: "running", dark: true, lamp: false };
  assert.deepEqual(raceSignals(running, true), ["Nuit · Marche sans éclairage", "Pluie · Veste dans le sac"]);
  assert.deepEqual(raceSignals({ ...running, lamp: true }, false), []);
  assert.deepEqual(raceSignals({ ...running, standing: true, recoveryS: 15 }, false),
    ["Récupération · 15 s", "Nuit · Marche sans éclairage"]);
  assert.deepEqual(raceSignals({ ...running, status: "finished" }, true), []);
});

test("the action grid has one illustrated tile per bag command, including catalogue portions", () => {
  const sprite = readFileSync(new URL("./assets/race-pack.svg", import.meta.url), "utf8");
  for (const lighting of [false, true]) {
    const html = bagActions(lighting);
    const commands = ["drink", ...Object.keys(foods), ...Object.keys(equipment)];
    const keys = Array.from(html.matchAll(/<button[^>]*?data-(?:gear|race-act)="([^"]+)"/g), (m) => m[1]);
    assert.equal(html.includes('data-race-act="lamp"'), !lighting);
    assert.equal(html.includes('aria-controls="tv-lamp"'), lighting);
    assert.doesNotMatch(html, /lampMode|swapBattery/);
    assert.deepEqual(keys.sort(), commands.sort());
    const icons = Array.from(html.matchAll(/race-pack\.svg#([^"]+)"/g), (m) => m[1]);
    assert.equal(icons.length, commands.length);
    for (const id of new Set(icons)) assert.ok(sprite.includes('<symbol id="' + id + '"'), id);
  }
});

test("equipment tiles distinguish the current state from the next action", () => {
  assert.deepEqual(gearState("jacket", { wearing: true }, true), {
    name: "Coupe-vent", on: true, status: "Porté", action: "Retirer le coupe-vent",
  });
  assert.equal(gearState("jacket", { wearing: false }).status, "Dans le sac");
  assert.equal(gearState("gloves", { gloves: true }).status, "Portés");
  assert.equal(gearState("fleece", { fleece: true }).status, "Portée");
  assert.equal(gearState("poles", { poles: true }).status, "En main");
  assert.equal(gearState("poles", { poles: false, plannedPoles: true }).action, "Annuler la sortie des bâtons");
  assert.equal(gearState("lamp", { lamp: false }).action, "Allumer la frontale");
  const lamp = (percent) => gearState("lamp", { lamp: true, headlamp: { mode: 0, percent } });
  assert.equal(lamp(90).status, "Éco");
  assert.equal(lamp(18).status, "Éco · 18 %");
  assert.equal(lamp(0).status, "Déchargée");
});

test("race and solo lighting panels keep all controls even when the battery runs out", () => {
  for (const dialog of [false, true]) {
    const html = lampControls({ dialog });
    assert.equal(html.includes("<dialog"), dialog);
    assert.match(html, /data-race-act="lamp"/);
    assert.match(html, /data-race-act="swapBattery"/);
    assert.equal(html.match(/data-race-act="lampMode"/g).length, 3);
  }
  const panel = { classList: { toggle() {} }, querySelectorAll: () => [] };
  const nodes = { ".tv-light": panel };
  const q = key => nodes[key] ??= { classList: panel.classList };
  const render = (percent, spares, swappingS = 0) =>
    updateLamp(q, { headlamp: { percent, spares, swappingS, remainingS: 0 } });
  render(21, 1);
  assert.equal(q("[data-race-act=swapBattery]").hidden, true);
  render(0, 1);
  assert.equal(q("[data-race-act=lamp]").disabled, true);
  assert.equal(q("[data-race-act=swapBattery]").hidden, false);
  render(0, 0, 12);
  assert.equal(q("[data-race-act=swapBattery]").hidden, true);
  assert.match(q("[data-charge]").textContent, /12 s/);
});

function effort(send) {
  const me = { state: { status: "running", pace: 62 }, revision: 1 };
  const sent = [], output = {}, controller = new AbortController();
  const slider = Object.assign(new EventTarget(), {
    min: "30", max: "95", style: { setProperty() {} },
    setAttribute(key, value) { this[key] = value; }, removeAttribute(key) { delete this[key]; },
  });
  Object.defineProperty(slider, "valueAsNumber", { get: () => Number(slider.value) });
  const q = (selector) => selector === "[data-pace-slider]" ? slider : output;
  const sync = bindPace(q, () => me, (op, fields) => {
    sent.push({ op, ...fields });
    return send?.();
  }, controller.signal);
  sync();
  const fire = (type, fields) => slider.dispatchEvent(Object.assign(new Event(type), fields));
  function change(value) {
    slider.value = String(value);
    fire("input");
    fire("change");
  }
  return { slider, output, me, sync, sent, fire, change, controller };
}

test("the last released pace waits for confirmation, then uses the new revision and real second", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(performance, "now", () => 1000);
  const replies = [];
  const { change, sent, me, sync, output, slider } = effort(() => new Promise(resolve => replies.push(resolve)));
  change(72);
  change(65);
  me.state.pace = 72;
  me.revision++;
  sync();
  assert.equal(output.textContent, "65 %");
  assert.equal(slider["aria-busy"], "true");
  replies.shift()({ start: 10000, now: 14500, timeScale: 60 });
  await Promise.resolve();
  t.mock.timers.tick(499);
  await Promise.resolve();
  assert.equal(sent.length, 1);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.deepEqual(sent, [
    { op: "act", action: "pace", value: 72, revision: 1 },
    { op: "act", action: "pace", value: 65, revision: 2 },
  ]);
  me.state.pace = 65;
  me.revision++;
  replies.shift()({ start: 10000, now: 15000 });
  await Promise.resolve();
  assert.equal(output.textContent, "65 %");
  assert.equal(slider["aria-busy"], undefined);
});

test("a later touch can restore the original target and supersede intermediate edits", async () => {
  const first = Promise.withResolvers();
  const { change, sent, me, slider, fire, output } = effort(() => first.promise);
  change(72);
  change(80);
  slider.value = "62";
  fire("input");
  fire("touchend");
  me.state.pace = 72;
  me.revision++;
  first.resolve();
  await Promise.resolve();
  assert.deepEqual(sent.map(s => s.value), [72, 62]);
  assert.equal(output.textContent, "62 %");
});

test("the second pace can be refused, restoring the first confirmed target", async () => {
  const first = Promise.withResolvers();
  const { change, sent, me, slider, output } = effort(() => sent.length === 1 ? first.promise : false);
  change(72);
  change(65);
  me.state.pace = 72;
  me.revision++;
  first.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(sent.map(s => s.value), [72, 65]);
  assert.equal(output.textContent, "72 %");
  assert.equal(slider["aria-busy"], undefined);
});

test("a rejected, aborted or finished race never replays a queued pace", async () => {
  for (const reason of ["rejected", "aborted", "finished"]) {
    const first = Promise.withResolvers();
    const { change, sent, me, controller, output } = effort(() => first.promise);
    change(72);
    change(65);
    if (reason === "aborted") controller.abort();
    if (reason === "finished") me.state.status = "finished";
    me.revision++;
    first.resolve(reason !== "rejected");
    await Promise.resolve();
    assert.equal(sent.length, 1, reason);
    if (reason === "rejected") assert.equal(output.textContent, "62 %");
  }
});

test("a WebKit track tap commits once on touchend even without change", async () => {
  const { slider, output, me, sync, sent, fire } = effort();
  slider.value = "79";
  fire("input");
  fire("pointercancel", { pointerType: "touch" });
  me.revision++;
  sync();
  assert.equal(output.textContent, "79 %");
  assert.equal(sent.length, 0);
  fire("touchend");
  assert.deepEqual(sent, [{ op: "act", action: "pace", revision: 2, value: 79 }]);
  me.state.pace = 79;
  await Promise.resolve();
  fire("change");
  assert.equal(sent.length, 1);
  assert.equal(output.textContent, "79 %");
});

test("cancelled touches and unconfirmed keyboard edits restore the server value", async () => {
  const { slider, output, sent, fire } = effort();
  slider.value = "40";
  fire("input");
  fire("touchcancel");
  assert.equal(output.textContent, "62 %");
  for (const value of ["63", "64"]) {
    fire("keydown", { key: "ArrowRight" });
    slider.value = value;
    fire("input");
    fire("change");
  }
  assert.equal(sent.length, 0);
  fire("keyup", { key: "ArrowRight" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].value, 64);
  await Promise.resolve();
  assert.equal(output.textContent, "62 %");
});

test("the competition recap keeps the outcome and leaves full comparisons to analysis", () => {
  const state = { comparison: { planned: { seconds: 900 }, actual: { seconds: 880 } }, measurements: [{}] };
  const runner = { name: "Sam", rank: 1, me: true, m: 2000, time: 880, status: "finished" };
  const race = { rows: [runner], me: { state } };
  const render = () => finish(race, String, true, { m: 2000 });
  assert.match(render(), /Arrivée.*880.*1er.*20 s de moins que prévu.*Analyse.*Podium/s);
  assert.doesNotMatch(render(), /<table|Stratégies|Meilleurs secteurs/);
  runner.summit = 460;
  runner.aid = 330;
  assert.match(render(), /Meilleur temps · ravito/);
  assert.match(finish(race, String, true, { m: 2000, summit: 1000 }), /Meilleur temps sur 3 secteurs/);
  state.measurements = [];
  assert.match(render(), /<table/);
  runner.status = "out";
  runner.rank = null;
  assert.doesNotMatch(render(), /HT \/ 1|de moins que prévu/);
  assert.match(render(), /Course écourtée/);
});

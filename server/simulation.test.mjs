import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { races, RaceError } from "./races.mjs";
import { simulationFor } from "./simulation.mjs";

const start = 36_000_000;
const plan = { flasks: 2, gels: 6, climb: 65, descent: 64, poles: false, jacket: true, refill: true };
const create = { op: "create", start, mode: "strategie", weather: "storm", route: "aneto", name: "Ana", plan };
// This plan reaches the same station at different times. Never
// advance the historical orders to the newer worker's arrival time.
const aid140 = 6496, aid166 = 6494, aid171 = 6743, aid180 = 6742, aidRecovery = 6740;
const skip = { at: aid140 - 2, action: "refill", value: 0 };
const pace = { at: skip.at + 10, action: "pace", value: 58 };

// Captured with cdf1d1d (#140). The same plan reaches the aid station two
// seconds earlier with #166. The journal never persisted a live runner.
const prediction140 = {
  cappedS: 0, carbsG: 0, chargePct: null, drunkMl: 0, energyPct: 15, gels: 0, portions: 0,
  seconds: 15349, spares: null, stoppedS: 605, unlitS: 0,
  splits: [{ at: 3970, m: 1700 }, { at: 10540, m: 5078 }, { at: 13425, m: 7850 }, { at: 15349, m: 10702 }],
};

// The #171 binary retains the pre-171 rules. Protect that path against
// drift independently of the forecasts for newly created competitions.
const prediction166 = {
  ...prediction140, energyPct: 18, seconds: 15433,
  splits: [{ at: 3947, m: 1700 }, { at: 10561, m: 5078 }, { at: 13457, m: 7850 }, { at: 15433, m: 10702 }],
};

// Captured before changing the thermal model, with the original 171 binary.
const prediction171 = {
  ...prediction140, energyPct: 13, seconds: 16419,
  splits: [{ at: 4137, m: 1700 }, { at: 11329, m: 5078 }, { at: 14365, m: 7850 }, { at: 16419, m: 10702 }],
};

async function setup(t) {
  let row, now = 0, store;
  const journal = {
    load: () => structuredClone(row),
    save(room, version, frame) {
      if (version !== (row?.version ?? 0)) return false;
      row = structuredClone({ room, version: version + 1, frame });
      return true;
    },
  };
  const restart = () => {
    store?.close();
    store = races(null, () => now, journal);
  };
  restart();
  t.after(() => store.close());
  const { id } = await store.request({ ...create, simulation: { engine: 140 } }, "1");
  const send = (op, fields = {}, uid = "1") => store.request({ id, op, ...fields }, uid);
  await send("join", { name: "Bob", plan }, "2");
  return {
    id, send, restart, journal, row: () => row,
    at(seconds) { now = start + seconds * 1000; },
    pin171() {
      row.room.simulation = simulationFor("aneto", 171);
      for (const p of row.room.players) p.prediction = structuredClone(prediction171);
    },
    legacy() {
      delete row.room.simulation;
      delete row.room.activeWalking;
      delete row.room.timeScale;
      delete row.room.limitHours;
      for (const p of row.room.players) p.prediction = structuredClone(prediction140);
    },
  };
}

test("changes to embedded simulation data require a compatibility review", () => {
  // The profile sent by Node does not include e.g. the ground type sampled
  // inside Rust. Check those inputs in CI without shipping a second copy.
  // Climbing and alpine accessories only affect Adventure. Race kit and room pin
  // are unchanged, even though the full embedded catalogue has a new hash.
  assert.equal(simulationFor("aneto").catalogue, "c03bd556c588e0c6fd26f327d649a49c17ffca117c6cae70ba196423bbd53a76");
  const hash = createHash("sha256").update(readFileSync(new URL("./race-ground.bin", import.meta.url)));
  for (const path of [
    "pyren3d-terrain/src/physio/modele-physio.v1.json",
    "pyren3d-terrain/src/weather/meteo.v1.json",
    "pyren3d-terrain/src/weather/scenarios-meteo.v2.json",
    "pyren3d-viewer/donnees/catalogue-equipements.v1.json",
  ]) {
    const data = readFileSync(new URL("../crates/" + path, import.meta.url));
    hash.update(JSON.stringify(JSON.parse(data)));
  }
  assert.deepEqual({ engine: simulationFor("aneto").engine, inputs: hash.digest("hex") }, {
    engine: 180, inputs: "8fd12d3990555d307ab65c45af01b3c13f02c32af6f7e4c679dda4af467f1e4f",
  }, "Check replay compatibility before accepting new embedded data");
});

test("the server pins the simulation privately, independent of client input and journal revisions", async t => {
  const r = await setup(t);
  const pin = structuredClone(r.row().room.simulation);
  assert.equal(pin?.engine, 180);
  assert.equal(pin.rules, 6);
  for (const k of ["rules", "catalogue", "profile"]) assert.ok(pin[k]);
  await r.send("prepare", { revision: 0, plan, simulation: { engine: 140 } });
  r.at(8200);
  const view = await r.send("act", { revision: 0, action: "pace", value: 58 });
  assert.equal(view.me.state.aid, aidRecovery);
  assert.deepEqual(r.row().room.simulation, pin);
  assert.equal(view.version, 4);
  for (const data of [view, r.row().frame, await r.send("read", {}, "guest")])
    assert.doesNotMatch(JSON.stringify(data), /workerVersion|simulation|errorIndex/);
  r.restart();
  r.at(8210);
  assert.equal((await r.send("read")).me.state.pace, 58);
});

for (const commands of [[skip], [skip, pace]]) {
  test("resume #140 with the accepted refill decision and " + (commands.length - 1) + " later command", async t => {
    const r = await setup(t);
    r.legacy();
    r.row().room.players[0].commands = structuredClone(commands);
    r.at(8200);
    const view = await r.send("read");
    assert.equal(view.me.state.refill, false);
    assert.equal(view.me.state.pace, commands.length === 2 ? 58 : 65);
    assert.deepEqual(view.rows.map(p => p.aid), [aid140, aid140]);
    assert.equal(r.row().room.simulation.engine, 140);
    assert.deepEqual(r.row().room.players[0].commands, commands);
    r.restart();
    delete r.row().frame;
    assert.deepEqual((await r.send("read")).me, view.me);
    await assert.rejects(r.send("act", { revision: commands.length, action: "refill", value: 1 }),
      e => e instanceof RaceError && /déjà passé/.test(e.message));
    assert.deepEqual(r.row().room.players[0].commands, commands);
  });
}

test("a persisted failure on a pinned engine stops at the first command and preserves the journal", async t => {
  const r = await setup(t);
  r.at(8200);
  r.row().room.players[1].commands = [
    { ...skip, at: aidRecovery },
    { ...pace, at: aidRecovery + 10 },
  ];
  const snapshot = structuredClone(r.row());
  for (const op of ["read", "act"]) {
    await assert.rejects(r.send(op, { revision: 0, action: "pace", value: 53 }),
      e => !(e instanceof RaceError) && e.bib === 2 && e.errorIndex === 0);
    assert.deepEqual(r.row(), snapshot);
  }
});

test("incompatible active rooms reject cached reads and writes, terminal results need no worker", async t => {
  const r = await setup(t);
  r.at(20);
  await r.send("act", { revision: 0, action: "pace", value: 58 });
  const pin = structuredClone(r.row().room.simulation);
  for (const key of ["engine", "profile", "catalogue", "rules"]) {
    r.row().room.simulation = { ...pin, [key]: "unknown" };
    const snapshot = structuredClone(r.row());
    for (const op of ["read", "act"])
      await assert.rejects(r.send(op, { revision: 1, action: "pace", value: 52 }), { name: "SimulationUnavailable" });
    assert.deepEqual(r.row(), snapshot);
  }
  r.row().room.simulation = pin;
  r.at(43200);
  const end = await r.send("read");
  assert.equal(end.phase, "finished");
  r.row().room.simulation.engine = 999;
  r.restart();
  assert.deepEqual((await r.send("read")).rows, end.rows);
});

test("the first successful read pins an unmarked modern room once, even with a warm frame", async t => {
  const r = await setup(t);
  r.pin171();
  r.at(10);
  await r.send("act", { revision: 0, action: "pace", value: 55 });
  const { version, room } = r.row();
  delete room.simulation;
  const read = await r.send("read");
  assert.equal(read.version, version + 1);
  assert.equal(r.row().room.simulation.engine, 171);
  assert.equal((await r.send("read")).version, read.version);
});

test("a pre-171 room replays its saved forecast with the original walking and refuelling rules", async t => {
  const r = await setup(t);
  const { room } = r.row();
  delete room.simulation;
  delete room.activeWalking;
  for (const p of room.players) p.prediction = structuredClone(prediction166);
  r.at(8200);
  assert.equal((await r.send("read")).me.state.aid, aid166);
  assert.equal(r.row().room.simulation.rules, 1);
  r.restart();
  r.row().room.activeWalking = true;
  await assert.rejects(r.send("read"), { name: "SimulationUnavailable" });
});

test("a race with a speed cannot adopt an engine predating speed support or ignore a forecast mismatch", async t => {
  const r = await setup(t);
  r.at(8200);
  delete r.row().room.simulation;
  for (const p of r.row().room.players) p.prediction = structuredClone(prediction140);
  const snapshot = structuredClone(r.row());
  await assert.rejects(r.send("read"), { name: "SimulationUnavailable" });
  assert.deepEqual(r.row(), snapshot);
});

test("replay cannot use a different route from the pinned race profile", async t => {
  const r = await setup(t);
  r.at(100);
  r.row().room.players[0].route = "paderna";
  const snapshot = structuredClone(r.row());
  await assert.rejects(r.send("read"), { name: "SimulationUnavailable" });
  assert.deepEqual(r.row(), snapshot);
});

test("a finished strategy bib can identify the engine without its original live prediction", async t => {
  const r = await setup(t);
  r.legacy();
  const [runner, done] = r.row().room.players;
  delete runner.prediction;
  delete done.prediction;
  done.state = { status: "finished", time: 15349, m: 10702, trace: [0], comparison: { planned: prediction140 } };
  runner.commands = [skip];
  r.at(15400);
  await r.send("read");
  assert.equal(r.row().room.simulation.engine, 140);
  assert.deepEqual(r.row().room.players[1].state, done.state);
});

test("pre-sector predictions can match but inconsistent evidence never rewrites an active race", async t => {
  const r = await setup(t);
  r.legacy();
  r.at(8200);
  const players = r.row().room.players;
  for (const p of players) delete p.prediction.splits;
  players[1].prediction.seconds++;
  const snapshot = structuredClone(r.row());
  await assert.rejects(r.send("read"), { name: "SimulationUnavailable" });
  assert.deepEqual(r.row(), snapshot);
  players[1].prediction.seconds--;
  assert.equal((await r.send("read")).me.state.aid, aid140);
});

test("a conflicting adoption reloads the winning version instead of publishing the speculative result", async t => {
  const r = await setup(t);
  const modern = structuredClone(r.row().room);
  r.legacy();
  r.at(8200);
  r.journal.save = () => {
    r.row().room = structuredClone(modern);
    r.row().version++;
    return false;
  };
  assert.equal((await r.send("read")).me.state.aid, aidRecovery);
  assert.deepEqual(r.row().room, modern);
});

test("the 166 passage time is still before the aid station under 171 walking rules", async t => {
  const r = await setup(t);
  r.pin171();
  r.at(aid166);
  const view = await r.send("act", { ...skip, revision: 0 });
  assert.equal(view.me.state.refill, false);
  r.restart();
  r.at(8200);
  const replay = await r.send("read");
  assert.equal(replay.me.state.aid, aid171);
  assert.equal(replay.me.state.refill, false);
});

test("a pinned 171 runner can still skip the stop one second before its original arrival", async t => {
  const r = await setup(t);
  r.pin171();
  r.at(aid180);
  await r.send("act", { ...skip, revision: 0 });
  r.restart();
  r.at(8200);
  const state = (await r.send("read")).me.state;
  assert.equal(state.aid, aid171);
  assert.equal(state.refill, false);
});

test("a new late decision cannot select a different engine or change the journal", async t => {
  const r = await setup(t);
  r.at(aidRecovery);
  const snapshot = structuredClone(r.row());
  await assert.rejects(r.send("act", { ...skip, revision: 0, simulation: { engine: 140 } }),
    e => e instanceof RaceError && /déjà passé/.test(e.message));
  assert.deepEqual(r.row(), snapshot);
});

test("a room pinned to rules 2 stays on pre-recovery rules after restart", async t => {
  const r = await setup(t);
  r.row().room.simulation.rules = 2;
  r.restart();
  r.at(8200);
  const view = await r.send("act", { revision: 0, action: "pace", value: 58 });
  assert.equal(view.me.state.aid, aid180);
  assert.equal(r.row().room.simulation.rules, 2);
});

test("pre-leg rooms still replay with the original drift recovery and acute gauge", async t => {
  const r = await setup(t);
  r.row().room.simulation.rules = 3;
  r.restart();
  r.at(8200);
  const view = await r.send("act", { revision: 0, action: "pace", value: 58 });
  assert.equal(view.me.state.aid, aidRecovery);
  assert.equal(view.me.state.vitals.legLoads, undefined);
  assert.equal(r.row().room.simulation.rules, 3);
});

test("existing rules 4 rooms keep leg recovery and their original arm gauge", async t => {
  const r = await setup(t);
  r.row().room.simulation.rules = 4;
  r.restart();
  r.at(8200);
  const view = await r.send("act", { revision: 0, action: "pace", value: 58 });
  assert.equal(view.me.state.aid, aidRecovery);
  assert.equal(view.me.state.vitals.armLoads, undefined);
  assert.ok(view.me.state.vitals.legLoads);
  assert.equal(r.row().room.simulation.rules, 4);
});

test("existing rules 5 rooms retain the previous pole model after restart", async t => {
  const r = await setup(t);
  r.row().room.simulation.rules = 5;
  r.restart();
  r.at(8200);
  const view = await r.send("act", { revision: 0, action: "pace", value: 58 });
  assert.ok(view.me.state.vitals.armLoads);
  assert.equal(r.row().room.simulation.rules, 5);
});

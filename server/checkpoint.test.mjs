import test from "node:test";
import assert from "node:assert/strict";
import { competitionWorker } from "./competition-worker.mjs";
import { races } from "./races.mjs";
import { simulationFor } from "./simulation.mjs";

const start = 36_000_000;
const plan = { flasks: 2, gels: 6, climb: 65, descent: 64, poles: false, jacket: true, refill: true };
const pace = { revision: 0, action: "pace", value: 58 };

async function setup(t, overrides = {}) {
  let row, store, now = 0;
  const resumed = [];
  function workerFactory(engine, options) {
    const worker = competitionWorker(engine, options);
    return {
      close: worker.close,
      async run(request, rows) {
        const result = await worker.run(request, rows);
        if (result.resumedAt) resumed.push(result.resumedAt);
        return result;
      },
    };
  }
  const journal = {
    load: () => structuredClone(row),
    save(room, version, frame) {
      if (version !== (row?.version ?? 0)) return false;
      row = JSON.parse(JSON.stringify({ room, version: version + 1, frame }));
      return true;
    },
  };
  function restart(snapshot = row) {
    store?.close();
    row = structuredClone(snapshot);
    resumed.length = 0;
    store = races(null, () => now, journal, () => 2, { workerFactory });
  }
  restart();
  t.after(() => store.close());
  const { id } = await store.request({
    op: "create", start, route: "aneto", mode: "strategie", weather: "storm", eventMode: "realiste", name: "Ana", plan, ...overrides,
  }, "1");
  const send = (op, fields = {}, uid = "1") => store.request({ op, id, ...fields }, uid);
  await send("join", { name: "Bob", plan }, "2");
  return {
    send, restart, journal, resumed, row: () => row, tick: () => store.tick(),
    at(seconds) { now = start + seconds * 1000; },
  };
}

test("only the private journal keeps periodic checkpoints, until the race ends", async t => {
  const r = await setup(t);
  r.at(20);
  const initial = await r.send("act", pace);
  r.at(299);
  await r.send("read");
  assert.equal(r.row().version, initial.version);
  assert.ok(r.row().room.players.every(p => !p.checkpoint));

  r.at(300);
  const view = await r.send("read");
  assert.equal(view.version, initial.version + 1);
  const { room, frame } = r.row();
  assert.deepEqual(room.players.map(p => p.checkpoint?.revision), [1, 0]);
  for (const p of room.players) {
    assert.equal(p.checkpoint.version, 2);
    assert.equal(p.checkpoint.at, 300);
    assert.ok(p.checkpoint.data);
    assert.equal(p.state, undefined);
  }
  const guest = await r.send("read", {}, "guest");
  for (const output of [view, guest, frame]) assert.doesNotMatch(JSON.stringify(output), /"checkpoint":\{|"resumedAt":|"needsCheckpoint":/);

  r.at(599);
  await r.send("read");
  assert.equal(r.row().version, view.version);
  r.restart();
  r.at(43200);
  const finish = await r.send("read");
  assert.equal(finish.phase, "finished");
  for (const output of [finish, r.row()]) assert.doesNotMatch(JSON.stringify(output), /"checkpoint":\{|"resumedAt":|"needsCheckpoint":/);
});

test("cold resume and invalid checkpoints agree with a full replay of the actual commands", async t => {
  const r = await setup(t);
  r.at(300);
  await r.send("act", pace);
  r.at(350);
  await r.send("act", { revision: 1, action: "drink" });
  const saved = r.row();
  assert.equal(saved.room.players[0].checkpoint?.revision, 1);
  r.at(620);
  async function replay({ full, corrupt, changed } = {}) {
    r.restart(saved);
    const players = r.row().room.players;
    if (full) for (const p of players) delete p.checkpoint;
    if (corrupt) players[0].checkpoint.data = "broken";
    if (changed) players[0].commands[0].value = 78;
    return r.send("read");
  }
  const reference = await replay({ full: true });
  assert.equal(reference.me.revision, 2);
  assert.deepEqual(await replay(), reference);
  assert.deepEqual(r.resumed, [300, 300]);
  assert.deepEqual(await replay({ corrupt: true }), reference);
  assert.deepEqual(r.resumed, [300]);
  const changed = await replay({ full: true, changed: true });
  assert.equal(changed.me.state.pace, 78);
  assert.deepEqual(await replay({ changed: true }), changed);
  assert.deepEqual(r.resumed, [300]);
});

for (const [engine, version] of [[171, 1], [180, 2]]) {
  test(`engine ${engine} restores the private gauges during digestion`, async t => {
    const r = await setup(t, { weather: "heat", eventMode: "off" });
    r.row().room.simulation = simulationFor("aneto", engine);
    r.at(240);
    await r.send("act", { revision: 0, action: "eat" });
    r.at(300);
    await r.send("read");
    const saved = r.row();
    assert.equal(saved.room.players[0].checkpoint.version, version);
    r.at(620);
    r.restart(saved);
    const resumed = await r.send("read");
    assert.deepEqual(r.resumed, [300, 300]);
    const v = resumed.me.state.vitals;
    assert.ok(v.digestingG > 0);
    assert.equal(!!v.current.thermal, engine === 180);
    r.restart(saved);
    for (const p of r.row().room.players) delete p.checkpoint;
    assert.deepEqual(await r.send("read"), resumed);
    assert.deepEqual(r.resumed, []);
  });
}

test("a delayed tick cannot overwrite a checkpoint saved with a newer decision", async t => {
  const r = await setup(t);
  const stale = r.journal.load();
  r.at(300);
  await r.send("act", pace);
  const winner = structuredClone(r.row());
  assert.equal(winner.room.players[0].checkpoint?.revision, 1);
  r.journal.claim = () => [stale];
  r.journal.publish = () => assert.fail("published an uncommitted frame");
  r.at(320);
  await r.tick();
  assert.deepEqual(r.row(), winner);
  r.restart();
  assert.equal((await r.send("read")).me.state.pace, pace.value);
});

test("an earlier read never overwrites a newer durable point, even on a different host", async t => {
  const r = await setup(t);
  r.at(600);
  await r.send("read");
  const latest = r.row();
  assert.equal(latest.room.players[0].checkpoint.at, 600);
  r.restart();
  r.at(599);
  assert.equal((await r.send("read")).me.state.time, 599);
  assert.equal(r.row().version, latest.version);
  assert.equal(r.row().room.players[0].checkpoint.at, 600);
});

test("at ×60 the scheduler does not save points on every tick", async t => {
  const r = await setup(t, { timeScale: 60 });
  r.at(30);
  const first = await r.send("read");
  assert.equal(r.row().room.players[0].checkpoint.at, 1800);
  r.at(36);
  assert.equal((await r.send("read")).version, first.version);
  r.at(60);
  assert.equal((await r.send("read")).version, first.version + 1);
});

test("a pending cramp, a later decision, final traces and private metrics survive cold resume", async t => {
  const r = await setup(t, {
    eventMode: "aventure", weather: "cold",
    plan: { ...plan, climb: 62, descent: 68, fuel: 50, manualDecisions: true },
  });
  r.at(14120);
  const start = await r.send("read");
  const event = start.me.state.raceEvents.find(e => e.cramp);
  assert.ok(event && !event.end && !event.cramp.decision);
  const saved = r.row();
  async function finish(usePoint) {
    r.restart(saved);
    if (!usePoint) for (const p of r.row().room.players) delete p.checkpoint;
    r.at(14121);
    const action = await r.send("act", { revision: 0, action: "cramp", episode: event.id, choice: "slow" });
    assert.equal(action.me.state.paceCap, 45);
    assert.equal(r.resumed.length > 0, usePoint);
    r.at(43200);
    const finish = await r.send("read");
    assert.equal(finish.phase, "finished");
    assert.ok(finish.me.state.measurements.length > 100);
    return { action, finish };
  }
  assert.deepEqual(await finish(true), await finish(false));
});

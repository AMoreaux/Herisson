import test from "node:test";
import assert from "node:assert/strict";
import { competitionWorker } from "./competition-worker.mjs";
import { byProfile, liveReadCache } from "./live-reads.mjs";
import { BibDenied, RaceGone, races } from "./races.mjs";

const start = 200000;
const plan = { flasks: 2, gels: 6, climb: 60, descent: 64, poles: false, jacket: true, refill: true };

async function setup(t, { seed = 2, eventMode = "off" } = {}) {
  let now = 0, row, calls = 0, reads = 0;
  const journal = {
    realtime: true,
    load() { reads++; return structuredClone(row); },
    save(room, version, frame) {
      if (version !== (row?.version ?? 0)) return false;
      row = structuredClone({ room, version: version + 1, frame });
      return true;
    },
    claim: () => [structuredClone(row)],
    publish([frame]) { if (frame) row.frame = frame; },
    remove() { row = undefined; return true; },
  };
  function host() {
    const store = races(null, () => now, journal, () => seed, {
      workerFactory(engine, options) {
        const worker = competitionWorker(engine, options);
        return {
          close: worker.close,
          run(request, rows) {
            if (!request.forecast && !request.briefing) calls++;
            return worker.run(request, rows);
          },
        };
      },
    });
    t.after(() => store.close());
    return store;
  }
  const store = host();
  const { id } = await store.request({
    op: "create", start, route: "aneto", timeScale: 60, eventMode, mode: "strategie", name: "Ana", plan,
  }, "ana");
  await store.request({ op: "join", id, name: "Bob", plan: { ...plan, climb: 80 } }, "bob");
  reads = 0;
  return {
    id, host, store, journal, at(ms) { now = start + ms; },
    read: uid => store.request({ op: "read", id }, uid),
    row: () => row, calls: () => calls, reads: () => reads,
  };
}

test("×60 reads share one simulation but keep each bib, spectator and private channel separate", async t => {
  const r = await setup(t);
  r.at(2000);
  const [ana, bob, guest] = await Promise.all(["ana", "bob", "guest"].map(r.read));
  assert.equal(r.calls(), 2);
  assert.equal(r.reads(), 3);
  assert.equal(ana.me.state.pace, 60);
  assert.equal(bob.me.state.pace, 80);
  assert.equal(guest.me, undefined);
  assert.equal(guest.stream, "aneto:" + r.id);
  assert.notEqual(ana.stream, bob.stream);
  assert.deepEqual(bob.rows.filter(p => p.me).map(p => p.bib), [2]);
  assert.ok(guest.rows.every(p => !p.me));
  assert.doesNotMatch(JSON.stringify(guest), /profileKey|retainedProfiles|ability|bpm|water/);
  r.at(2249);
  const close = await r.read("bob");
  assert.equal(close.now, ana.now);
  assert.equal(close.serverNow, start + 2249);
  assert.equal(r.calls(), 2);
  r.at(2250);
  assert.equal((await r.read("bob")).me.state.time, 135);
  assert.equal(r.calls(), 4);
  r.at(2100);
  assert.equal((await r.read("ana")).me.state.time, 126);
  assert.equal(r.calls(), 6);
});

test("rain that already triggered a decision does not prevent sharing the next read", async t => {
  const r = await setup(t, { seed: 1, eventMode: "realiste" });
  r.at(20000);
  const ana = await r.read("ana");
  assert.ok(ana.me.state.raceEvents.some(e => !e.end && e.weather?.decision));
  r.at(20020);
  assert.equal((await r.read("bob")).now, ana.now);
  assert.equal(r.calls(), 2);
});

test("another host's decision, newer scheduled frame and deletion supersede a local read", async t => {
  const r = await setup(t);
  const other = r.host();
  r.at(2000);
  await r.read("ana");
  r.at(2050);
  await other.tick();
  assert.equal((await r.read("bob")).me.state.time, 123);
  r.at(2100);
  const action = await other.request({ op: "act", id: r.id, revision: 0, action: "pace", value: 73 }, "ana");
  assert.equal(action.me.state.time, 126);
  assert.equal((await r.read("ana")).me.state.pace, 73);
  await other.remove(r.id);
  await assert.rejects(r.read("ana"), RaceGone);
});

test("mobile access is checked again for each shared read, including remote unpairing", async t => {
  const r = await setup(t);
  const other = r.host();
  const pair = await r.store.request({ op: "pair", id: r.id }, "ana");
  const phone = await r.store.forPhone({ op: "scan", id: r.id }, pair.credential.token);
  const read = () => r.store.forPhone({ op: "read", id: r.id }, phone.credential.token);
  r.at(2000);
  await r.read("bob");
  const own = await read();
  assert.equal(own.me.state.pace, 60);
  assert.equal(own.stream, undefined);
  assert.equal(r.calls(), 2);
  await other.request({ op: "unpair", id: r.id }, "ana");
  await assert.rejects(read(), BibDenied);
});

test("a phone expiring during journal load cannot use a shared read or receive an alert", async t => {
  const r = await setup(t);
  const pair = await r.store.request({ op: "pair", id: r.id }, "ana");
  const phone = await r.store.forPhone({ op: "scan", id: r.id }, pair.credential.token);
  const player = r.row().room.players[0];
  player.phone.until = start + 2101;
  r.at(2000);
  await r.read("bob");
  const load = r.journal.load;
  r.journal.load = () => { r.at(2101); return load(); };
  r.at(2100);
  await assert.rejects(r.store.forPhone({ op: "read", id: r.id }, phone.credential.token), BibDenied);
  r.at(2100);
  await assert.rejects(r.store.readForOwner(r.id, "phone:" + player.phone.hash), BibDenied);
});

test("ad hoc read sharing never delays a scheduled tick or an exact checkpoint second", async t => {
  const r = await setup(t);
  r.at(2000);
  await r.read("bob");
  r.at(2100);
  await r.store.tick();
  assert.equal(r.row().frame.shared.now, start + 2100);
  r.at(30000);
  await r.read("ana");
  assert.equal(r.row().frame.exactSecond, true);
  r.at(30020);
  assert.equal((await r.read("bob")).me.state.time, 1801);
});

test("leased batches group repeated profiles without moving a room back by more than two places", () => {
  const batch = [..."abaababac"].map((profile, id) => ({ room: { id, simulation: { profile } } }));
  const order = Array.from(byProfile(batch), row => row.room.id);
  assert.deepEqual(order, [0, 2, 3, 1, 4, 6, 5, 7, 8]);
  assert.ok(order.every((id, i) => i <= id + 2));
});

test("only accelerated live reads share a bounded cache and pending decisions expire on time", () => {
  const reads = liveReadCache(1);
  const a = { id: "a", start, timeScale: 60 };
  const b = { ...a, id: "b" };
  const frame = (room, raceEvents) => ({
    shared: { ...room, phase: "live", now: start + 2000, version: 3 },
    personal: { key: { me: { state: { raceEvents } } } },
  });
  const read = (room, delta) => reads.read(room, 3, undefined, start + 2000 + delta);
  reads.remember(frame({ ...a, timeScale: 1 }));
  assert.equal(read(a, 0), undefined);
  const incident = frame(a, [{ cramp: { deadline: 121 } }]);
  reads.remember(incident);
  assert.equal(read(a, 16), incident);
  assert.equal(read(a, 17), undefined);
  assert.equal(reads.read(a, 3, incident, start + 2017), undefined);
  const open = frame(a, [
    { weather: { deadline: 121, decision: { at: 120 } } },
    { digestion: { deadline: 130 } },
  ]);
  reads.remember(open);
  assert.equal(read(a, 166), open);
  assert.equal(read(a, 167), undefined);
  reads.remember(frame(b));
  assert.equal(read(a, 0), undefined);
  assert.ok(read(b, 17));
  reads.clear();
  assert.equal(read(b, 0), undefined);
});

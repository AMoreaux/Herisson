import test from "node:test";
import assert from "node:assert/strict";
import { simulationFor } from "./simulation.mjs";
import { raceProfile } from "./sectors.mjs";
import {
  courses,
  products,
  kitFields,
  kitIssue,
  suppliesOf,
  waterCapacity,
  inventory,
} from "../crates/pyren3d-viewer/race-catalog.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as pathJoin } from "node:path";
import { races } from "./races.mjs";

const plan = {
  flasks: 2,
  gels: 6,
  climb: 62,
  descent: 68,
  poles: false,
  jacket: true,
  fuel: 50,
  refill: true,
};
const ability = { vo2: 63, climb: 4, descent: 4, technique: 3, endurance: 5, consent: true };
const start = 200000;
async function race(t, mode = "strategie", path = ":memory:", route = "aneto", eventMode, weather, seed = 1, timeScale) {
  let now = 0;
  // Pin random incidents independently of the server clock and request order.
  let store = races(path, () => now, undefined, () => seed);
  t.after(() => store.close());
  const result = await store.request(
    {
      op: "create",
      name: "Ana",
      timeScale,
      route,
      mode,
      eventMode,
      weather,
      plan,
      consent: true,
      start,
    },
    "account-1",
    ability,
  );
  const send = (op, i, extras = {}, verified) =>
    store.request({ id: result.id, op, ...extras }, "account-" + (i ?? 999), verified);
  const join = (i) => send("join", i, { name: "Trailer " + i, plan, consent: true }, { ...ability, vo2: 42 });
  return {
    send,
    join,
    tick: () => store.tick(),
    at: (s) => {
      now = start + 1000 * s;
    },
    restart() {
      store.close();
      store = races(path, () => now);
    },
  };
}

test("a removed race stays gone across local restarts and stale simulation ticks", async (t) => {
  const folder = mkdtempSync(pathJoin(tmpdir(), "aneto-delete-"));
  const path = pathJoin(folder, "races.sqlite");
  let store = races(path, () => 0);
  t.after(() => {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const { id } = await store.request({ op: "create", name: "Ana", mode: "strategie", start, plan }, "one");
  await assert.rejects(store.request({ op: "delete", id }, "one"));
  store.close();
  store = races(path, () => start + 1000);
  const tick = store.tick();
  await store.remove(id);
  await tick;
  store.close();
  store = races(path, () => start + 2000);
  assert.deepEqual((await store.request({ op: "list" }, "one")).races, []);
  await assert.rejects(store.request({ op: "read", id }, "one"), /supprimée/);
});

test("any member can discover a race, join it and replay the result until expiry", async (t) => {
  const { send, join, at } = await race(t);
  const list = async () => (await send("list", 99)).races;
  const [raceInfo] = await list();
  const entry = {
    id: raceInfo.id, start, timeScale: 1, route: "aneto", mode: "strategie",
    entrants: 1, phase: "waiting", replay: false,
  };
  assert.deepEqual(raceInfo, entry);
  await join(99);
  assert.deepEqual(await list(), [{ ...entry, entrants: 2, registered: true }]);
  assert.deepEqual((await send("list", 88, { uid: "account-99", registered: true })).races, [{ ...entry, entrants: 2 }]);
  at(1);
  const live = { ...entry, phase: "live", entrants: 2 };
  assert.deepEqual(await list(), [{ ...live, canResume: true }]);
  assert.deepEqual((await send("list", 88, { uid: "account-99", canResume: true })).races, [live]);
  at(24 * 3600);
  const result = await send("read", 1);
  assert.equal(result.phase, "finished");
  assert.deepEqual(await list(), [{ ...entry, entrants: 2, phase: "finished", replay: true }]);
  const spectator = await send("read", 88);
  assert.equal(spectator.me, undefined);
  assert.ok(spectator.rows.every((row) => row.trace?.length));
  at(30 * 86400);
  assert.deepEqual(await list(), []);
});

test("only the runner still on the course can resume after a restart", async t => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "race-resume-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { send, at, restart } = await race(t, "strategie", pathJoin(dir, "db"));
  await send("join", 2, { name: "Lou", plan: { ...plan, climb: 30, descent: 30 } });
  at(0);
  assert.equal((await send("list", 1)).races[0].canResume, true);
  let first;
  for (let seconds = 7200; seconds < 43200; seconds += 900) {
    at(seconds);
    first = await send("read", 1);
    if (first.me.state.status !== "running") break;
  }
  assert.equal(first.phase, "live");
  assert.equal(first.me.state.status, "finished");
  restart();
  assert.equal((await send("list", 1)).races[0].canResume, undefined);
  assert.equal((await send("list", 2)).races[0].canResume, true);
  assert.equal((await send("read", 2)).me.state.status, "running");
});

test("the directory excludes phone sessions and distinguishes cancelled races", async (t) => {
  let now = 0;
  const store = races(":memory:", () => now);
  t.after(() => store.close());
  await assert.rejects(store.request({ op: "list" }, null), /Compte requis/);
  await assert.rejects(store.forPhone({ op: "list" }, "f".repeat(64)));
  const { id } = await store.request({ op: "create", start, mode: "realiste", route: "aneto", weather: "storm" }, "host");
  now = start;
  assert.deepEqual((await store.request({ op: "list" }, "other")).races, [
    { id, start, timeScale: 1, mode: "realiste", route: "aneto", entrants: 0, phase: "cancelled", replay: false },
  ]);
});

test("only a catalogue avatar is shared on a bib, including after a restart", async (t) => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "race-avatar-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { send, at, restart } = await race(t, "strategie", pathJoin(dir, "db"));
  await send("join", 2, { name: "Lou", badge: "renard", plan, appearance: { sex: "male" } });
  await send("join", 3, { name: "Sam", badge: "https://example.org/pixel", plan });
  await send("prepare", 2, { name: "Autre", badge: "ours", plan, revision: 0 });
  restart();
  at(60);
  const { rows } = await send("read", 1);
  assert.equal(rows.find(p => p.name === "Lou").badge, "renard");
  assert.equal(rows.find(p => p.name === "Sam").badge, "sommet");
  assert.equal(rows.find(p => p.name === "Ana").badge, "sommet");
  assert.ok(!JSON.stringify(rows).includes("appearance"));
});

test("official clock, private bib, unique nicknames and exactly ten places under concurrent joins", async (t) => {
  const { send, join, at } = await race(t);
  await assert.rejects(send("join", 11, { name: "Ana", plan }), /pris/);
  await assert.rejects(send("join", 11, { name: "<script>", plan }));
  await assert.rejects(send("act", 1, { revision: 0, action: "drink" }), /inactive/);
  const a = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => join(i + 2)));
  assert.equal(a.filter((x) => x.status === "fulfilled").length, 9);
  await assert.rejects(send("prepare", 1, { revision: 0, plan: { ...plan, gels: -1 } }));
  await send("prepare", 1, { revision: 0, plan: { ...plan, gels: 9 } });
  await assert.rejects(send("prepare", 1, { revision: 0, plan }), /autre appareil/);
  at(0);
  await assert.rejects(join(32), /closes/);
  await assert.rejects(send("prepare", 1, { revision: 1, plan }), /figée/);
  const state = await send("read", 1);
  assert.equal(state.rows.length, 10);
  assert.equal(state.me.state.food, 9);
  assert.equal(state.me.state.time, 0);
  assert.equal(state.phase, "live");
  at(60);
  const publicView = await send("read", undefined, { elapsed: 100000, time: 100000 });
  assert.equal(publicView.rows[0].time, 60);
  assert.doesNotMatch(JSON.stringify(publicView), /water|ability|ticket|owner|plan|consent|keys|vo2/);
  await assert.rejects(send("act", 42, { action: "drink", revision: 0 }), /Dossard/);
});
test("private vitals track one minute of simulated time across reloads and restarts", async (t) => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "race-vitals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { send, join, at, restart } = await race(t, "strategie", pathJoin(dir, "db"));
  await join(2);
  at(59);
  const early = (await send("read", 1)).me.state.vitals;
  assert.equal(early.previous, null);
  at(119);
  const { me, rows } = await send("read", 1);
  const { vitals } = me.state;
  assert.deepEqual(vitals.previous, early.current);
  assert.ok(vitals.balanceMl < 0 && vitals.current.water < 0);
  assert.ok(vitals.current.carbs < early.current.carbs);
  assert.ok(vitals.current.cardio < 1000 && vitals.current.legs < 1000);
  assert.ok(["chaud", "froid", "confort"].includes(vitals.current.comfort));
  assert.doesNotMatch(JSON.stringify(rows), /vitals|drift|balanceMl/);
  const sip = (await send("act", 1, { revision: 0, action: "drink" })).me.state;
  assert.equal(sip.water, me.state.water - 150);
  assert.equal(me.state.sips, 8);
  assert.equal(sip.sips, 7);
  assert.doesNotMatch(JSON.stringify(rows), /"sips"/);
  assert.equal(sip.vitals.absorbingMl, 150);
  assert.equal(sip.vitals.balanceMl, vitals.balanceMl);
  at(121);
  const gel = (await send("act", 1, { revision: 1, action: "eat" })).me.state;
  assert.ok(gel.vitals.digestingG > 0);
  at(900);
  const later = (await send("read", 1)).me.state.vitals;
  assert.ok(later.drift > 0);
  assert.ok(later.absorbingMl < sip.vitals.absorbingMl);
  restart();
  assert.deepEqual((await send("read", 1)).me.state.vitals, later);
  for (const second of [900, 43200]) {
    at(second);
    assert.doesNotMatch(JSON.stringify(await send("read", 3)), /vitals|balanceMl|digestingG|drift/);
  }
});

test("excess fluid is visible even with empty flasks and no incident mode", async (t) => {
  const { send, join, at } = await race(t, "strategie", ":memory:", "aneto", "off", "cold");
  await join(2);
  await send("prepare", 1, {
    revision: 0, plan: { ...plan, climb: 30, manualDecisions: true, refill: false },
  });
  for (let revision = 0; revision < 8; revision++) {
    at(revision + 1);
    await send("act", 1, { revision, action: "drink" });
  }
  at(900);
  const { water, vitals } = (await send("read", 1)).me.state;
  assert.equal(water, 0);
  assert.ok(vitals.absorbingMl > 0);
  assert.equal(vitals.digestion, "bloating");
  at(1800);
  const later = (await send("read", 1)).me.state.vitals;
  assert.ok(later.current.water > 0 && later.balanceMl > 0);
  assert.ok(later.dilution > 0);
});

test("one runner cancels and credentials in the body never grant control", async (t) => {
  const { at, send } = await race(t);
  assert.equal((await send("read", 2, { uid: "account-1", ticket: "account-1" })).me, undefined);
  await assert.rejects(send("claim", 2, { code: "account-1" }));
  at(180);
  assert.equal((await send("read", 2)).phase, "cancelled");
  await assert.rejects(send("act", 1, { action: "drink", revision: 0 }));
});
test("strategy is equal even for different profiles, tie preserved after finish", async (t) => {
  const { join, send, at } = await race(t);
  await join(2);
  at(300);
  const { rows } = await send("read", 1);
  assert.equal(rows[0].m, rows[1].m);
  assert.ok(rows[0].m > 0);
  at(43200);
  const last = await send("read", 2);
  assert.equal(last.phase, "finished");
  assert.equal(last.me.state.m, 10702);
  assert.ok(last.me.state.aid < last.me.state.summit);
  assert.equal(last.me.state.stop, 0); // Full flasks need no refill.
  assert.equal(last.me.state.pace, plan.descent);
  assert.equal(last.rows[0].time, last.rows[1].time);
  assert.equal(last.rows[1].rank, 1);
  await assert.rejects(send("act", 2, { revision: 0, action: "drink" }), /terminée/);
  at(50000);
  assert.deepEqual((await send("read", 2)).rows, last.rows);
});
test("realistic profiles are opt-in, private and affect the finish", async (t) => {
  const { join, send, at } = await race(t, "realiste");
  await assert.rejects(send("join", 3, { name: "No", plan, ability: { ...ability, consent: false } }));
  await assert.rejects(
    send("join", 3, { name: "Fake", plan, consent: true, ability, verified: ability }),
    /verrouillé/,
  );
  await assert.rejects(send("join", 3, { name: "Fake", plan, consent: false }, ability), /verrouillé/);
  const other = await join(2);
  assert.doesNotMatch(JSON.stringify(other), /vo2|ability/);
  at(43200);
  const { rows } = await send("read", 1);
  assert.equal(rows[0].name, "Ana");
  assert.ok(rows[0].time < rows[1].time);
  assert.equal(rows[1].status, "finished");
});
test("verified ratings one point apart affect the race with identical tactics", async (t) => {
  const { send, at } = await race(t, "realiste");
  const join = (i, climb) =>
    send("join", i, { name: "Runner " + i, plan, consent: true }, { ...ability, climb });
  await assert.rejects(join(2, 4.01), /invalides/);
  await join(2, 4.04);
  at(43200);
  const { rows } = await send("read", 1);
  assert.equal(rows[0].name, "Runner 2");
  assert.ok(rows[0].time < rows[1].time);
});
test("decisions are timestamped, bounded, and replayed after restarts even with no clients", async (t) => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "race-"));
  const { send, join, at, restart } = await race(t, "strategie", pathJoin(dir, "db"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await join(2);
  at(90);
  const act = (action, revision, value) => send("act", 1, { action, revision, value });
  await assert.rejects(act("pace", 0, 200));
  const paced = await act("pace", 0, 76);
  assert.equal(paced.me.state.pace, 76);
  await assert.rejects(act("eat", 0));
  at(91);
  assert.equal((await act("eat", 1)).me.state.food, 5);
  at(92);
  assert.ok((await act("drink", 2)).me.state.water < 1000);
  at(93);
  await act("refill", 3, 0);
  at(94);
  await act("jacket", 4);
  at(1200);
  const view = await send("read", 1);
  assert.notEqual(view.rows[0].m, view.rows[1].m);
  const actions = (state) => state.feed.filter((e) => ["drink", "eat", "equipment"].includes(e.kind));
  const history = actions(view.me.state);
  assert.deepEqual(history.map((e) => [e.kind, e.at, e.bib]), [
    ["equipment", 94, 1], ["drink", 92, 1], ["eat", 91, 1],
  ]);
  assert.equal(history[0].on, true);
  assert.equal(history[1].ml, 150);
  assert.ok(history[2].name && history[2].carbsG > 0);
  assert.deepEqual(actions((await send("read", 2)).me.state), []);
  const spectator = await send("read", 3);
  assert.deepEqual(spectator.feed, view.feed);
  assert.doesNotMatch(JSON.stringify(spectator), /carbsG|equipment|drink|previousRank|gapS/);
  restart();
  assert.deepEqual(await send("read", 1), view);
  // Check the position, not an assumed pace across the glacier.
  at(7500);
  for (let second=7800; !(await send("read",1)).me.state.aid && second<43200; second+=300) at(second);
  assert.ok((await send("read",1)).me.state.aid);
  await assert.rejects(act("refill", 5, 1), /déjà passé/);
  assert.equal((await send("read", 1)).me.revision, 5);
  restart();
  at(43200);
  const final = await send("read", 1);
  assert.deepEqual(final.me.state.feed.filter((e) => e.at <= 1200), view.me.state.feed);
  assert.deepEqual(final.feed.filter((e) => e.at <= 1200), view.feed);
  assert.equal(final.me.state.stop, 0);
  assert.equal(final.me.state.status, "finished");
  assert.notEqual(final.rows[0].time, final.rows[1].time);
  restart();
  assert.deepEqual(await send("read", 1), final);
});
test("two devices share one runner, keep private choices and handle conflicting edits", async (t) => {
  const { send, join, at } = await race(t);
  await send("prepare", 1, { plan: { ...plan, gels: 0, poles: true, jacket: false }, revision: 0 });
  assert.equal((await send("read", 1)).me.plan.gels, 0);
  await join(2);
  at(70);
  await assert.rejects(send("act", 1, { action: "eat", revision: 0 }));
  await assert.rejects(send("act", 1, { action: "jacket", revision: 0 }));
  await send("act", 1, { action: "pace", value: 73, revision: 0 });
  at(75);
  const a = await send("read", 1);
  assert.equal(a.me.state.pace, 73);
  assert.equal((await send("read", 2)).me.state.pace, plan.climb);
  assert.deepEqual(await send("read", 1), a);
  await assert.rejects(send("act", 1, { action: "drink", revision: 0 }), /Décision/);
  at(30 * 86400);
  await assert.rejects(send("read", 2), /expirée/);
});
test("supporters can cheer without a bib but cannot drive or see live tactics", async (t) => {
  const { at, join, send } = await race(t);
  await join(2);
  await assert.rejects(send("cheer", 3, { bib: 1 }));
  at(580);
  await assert.rejects(send("cheer", 1, { bib: 1 }));
  const publicView = await send("cheer", 3, { bib: 1 });
  assert.equal(publicView.feed[0].from, "Un supporter");
  assert.equal(publicView.rows[0].cheers, 1);
  assert.doesNotMatch(JSON.stringify(publicView), /sender|owner|tactics|trace|bpm|reserve/);
  await assert.rejects(send("cheer", 3, { bib: 2 }), /30 s/);
  at(4620);
  const view = await send("read", 1);
  assert.ok(view.me.state.weather.rain);
  assert.ok(view.me.state.bpm > 0);
  at(44000);
  const recap = await send("read", 3);
  assert.equal(view.me.state.measurements, undefined);
  assert.doesNotMatch(JSON.stringify(recap), /measurements/);
  const own = await send("read", 1);
  const points = own.me.state.measurements;
  assert.ok(points.length > 1 && points.length <= 500);
  assert.equal(points.at(-1)[0][1], own.me.state.time);
  assert.ok(points.every(([[, , , bpm], curves], i) =>
    bpm > 0 && curves.length === 9 && (!i || points[i][0][1] > points[i - 1][0][1])));
  assert.ok(recap.rows.every((p) => p.trace.length > 100 && p.trace[0] === 0 && p.tactics.climb === 62));
  assert.doesNotMatch(JSON.stringify(recap), /owner|sender|ability|bpm|reserve|vo2/);
  await assert.rejects(send("cheer", 3, { bib: 2 }));
});

test("the scheduler advances empty screens, shares a frame and resumes from SQLite", async (t) => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "aneto-tick-"));
  const file = pathJoin(dir, "race.db");
  let time = 0;
  let store = races(file, () => time);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { id } = await store.request({ op: "create", name: "Ana", mode: "strategie", plan, start }, "a");
  await store.request({ op: "join", name: "Max", plan, id }, "b");
  await store.tick();
  store.close();
  store = races(file, () => time);
  time = start + 6000;
  await Promise.all([store.tick(), store.tick()]);
  time += 2000;
  const read = (uid) => store.request({ op: "read", id }, uid);
  const a = await read("a"),
    b = await read("b");
  assert.equal(a.now, start + 6000);
  assert.equal(a.now, b.now);
  assert.equal(a.serverNow, time);
  assert.equal(a.rows.find((p) => p.me).bib, 1);
  assert.equal(b.rows.find((p) => p.me).bib, 2);
  assert.doesNotMatch(JSON.stringify(await read("c")), /plan|bpm|ability|water|commands/);
  const changed = await store.request({ op: "act", revision: 0, action: "pace", value: 82, id }, "a");
  assert.equal(changed.me.state.time, 8);
  assert.equal((await read("a")).me.state.pace, 82);
  assert.equal((await read("b")).me.state.pace, plan.climb);
  time += 9000;
  assert.equal((await read("b")).me.state.time, 17);
  await store.request({ op: "act", revision: 1, action: "drink", id }, "a");
  time += 9000;
  await store.tick();
  const { feed, me } = await read("a");
  const sip = me.state.feed.find((e) => e.kind === "drink");
  assert.equal(sip.at, 17);
  assert.deepEqual((await read("c")).feed, feed);
  assert.ok(!feed.some((e) => e.kind === "drink"));
  assert.ok(!(await read("b")).me.state.feed.some((e) => e.kind === "drink"));
  time = start + 43200000;
  await store.tick();
  store.close();
  store = races(file, () => time);
  const end = await read("b");
  assert.equal(end.phase, "finished");
  assert.deepEqual((await read("a")).me.state.feed.find((e) => e.kind === "drink"), sip);
  assert.ok(end.me.state.feed.some((e) => e.kind === "gap" && e.checkpoint === "finish"));
  await store.tick();
  assert.equal((await read("b")).version, end.version);
});

test("organizing fixes the common course and weather but reserves no bib, including in real mode", async (t) => {
  let now = 0;
  const store = races(":memory:", () => now);
  t.after(() => store.close());
  const config = { op: "create", start, route: "paderna", weather: "heat", mode: "realiste" };
  await assert.rejects(store.request({ ...config, route: "__proto__" }, "host"), /Itinéraire/);
  await assert.rejects(store.request({ ...config, weather: "unknown" }, "host"), /Météo/);
  const event = await store.request(config, "host");
  assert.deepEqual(event.rows, []);
  assert.equal(event.me, undefined);
  const id = event.id;
  const join = {
    id,
    op: "join",
    plan,
    consent: true,
    name: "Ana",
    route: "aneto",
    weather: "cold",
    mode: "strategie",
  };
  await assert.rejects(store.request(join, "host"), /verrouillé/);
  const guest = await store.request(join, "guest", ability);
  assert.equal(guest.rows[0].bib, 1);
  assert.equal(guest.mode, "realiste");
  assert.equal(guest.route, "paderna");
  assert.equal(guest.weather, "heat");
  const host = await store.request({ ...join, name: "Lou" }, "host", ability);
  assert.equal(host.rows.find((p) => p.me).bib, 2);
  assert.equal(host.me.plan.gels, 6);
  now = start + 10000;
  const read = () => store.request({ id, op: "read" }, "host");
  const live = await read();
  assert.ok(live.me.state.weather.temp > 15);
  now += 43200000;
  const done = await read();
  assert.equal(done.phase, "finished");
  const { m, aid, summit, time } = done.me.state;
  assert.equal(m, 11611);
  assert.ok(summit > 0 && summit < aid && aid < time);
  assert.equal(done.rows[0].time, done.rows[1].time);
});

test("zero bibs cancel cleanly on a scheduled tick and on direct read", async (t) => {
  let now = 0;
  const store = races(":memory:", () => now);
  t.after(() => store.close());
  const { id } = await store.request(
    { op: "create", mode: "strategie", route: "aneto", weather: "cold", start },
    "host",
  );
  now = start;
  await store.tick();
  const result = await store.request({ id, op: "read" }, "host");
  assert.equal(result.phase, "cancelled");
  assert.deepEqual(result.rows, []);
  await assert.rejects(store.request({ id, op: "join", name: "Ana", plan }, "host"), /closes/);
});

test("the pre-race briefing agrees with the frozen metre profiles and map", () => {
  const { routes } = JSON.parse(
    readFileSync(new URL("../crates/pyren3d-viewer/assets/home-routes.json", import.meta.url)),
  );
  for (const [id, course] of Object.entries(courses)) {
    const { name, m, up } = routes.find((r) => r.id === id);
    const rows = JSON.parse(readFileSync(new URL(id + ".json", import.meta.url)));
    assert.deepEqual({ name, m, up }, { name: course.name, m: course.m, up: course.up });
    assert.equal(rows.length - 2, course.m);
    assert.equal(Math.max(...rows.map(([h]) => h)), rows[course.summit][0]);
    assert.equal(Math.round(rows[course.summit][0] / 100), course.peakAlt);
    assert.equal(Math.round(rows[course.aid][0] / 100), course.aidAlt);
  }
});

const pick = (id, qty = 1) => ({ id, qty });
const flask = pick("salomon-soft-flask-250-28");
test("all catalogue variants are packable, with full water, exact mass and carbohydrate values", () => {
  assert.equal(products.length, 69);
  for (const a of products) {
    const kit = [pick(a.id)];
    assert.equal(kitIssue(kit), "", a.id);
    const bag = kitFields(kit);
    const water = a.hydratation?.volume_ml ?? 0;
    assert.equal(waterCapacity(bag), water);
    assert.deepEqual(
      suppliesOf(bag),
      { grams: a.masse_g + water, carbs: a.alimentation?.glucides_g ?? 0 },
      a.id,
    );
  }
  const bag = kitFields([flask, pick("salomon-soft-flask-500-42")]);
  const events = [1, 2, 3, 4, 5, 6].map((m) => ({ m, kind: "drink" }));
  assert.deepEqual(inventory(events.slice(0, 2), bag, courses.aneto).water, [250, 0]);
  assert.deepEqual(inventory(events, bag, courses.aneto).water, [750, 0]);
  assert.deepEqual(inventory(events.slice(0, 2), bag, courses.aneto, 200).water, [200, 0]);
});

test("race bags reject invalid IDs, duplicates, incompatible layers, excess quantities and missing stock", async (t) => {
  const { send } = await race(t);
  const save = (kit) => send("prepare", 1, { revision: 0, plan: { ...plan, kit } });
  for (const kit of [
    null,
    [flask, null],
    [flask, flask],
    [flask, pick("__proto__")],
    [flask, pick("maurten-gel-100", 0.5)],
    [flask, pick("maurten-gel-100", 15)],
    [flask, pick("kiprun-trail-carbone-120", 2)],
    [flask, pick("salomon-soft-flask-500-42", 4)],
    [flask, pick("patagonia-houdini-homme"), pick("kiprun-run-900-pluie-h")],
  ])
    await assert.rejects(save(kit));
  const view = await save([{ ...flask, masse_g: 1, volume_ml: 999 }]);
  assert.deepEqual(view.me.plan.kit, [flask]);
  assert.equal(view.me.plan.flasks, 1);
  assert.equal(view.me.plan.gels, 0);
  assert.equal(view.me.plan.jacket, false);
});
test("starting empty needs no container and still allows drinking at the aid station", async (t) => {
  // On Aneto, ice stops a runner without crampons before the aid station.
  const route = "paderna";
  const { send, at } = await race(t, "strategie", ":memory:", route);
  const efforts = [
    { m: 0, pace: 65 },
    { m: 2500, pace: 70 },
  ];
  const empty = { ...plan, kit: [], timeline: { route, efforts, events: [] }, cup: true };
  const joined = await send("join", 2, { name: "Sam", plan: empty });
  assert.deepEqual(joined.me.plan.kit, []);
  assert.equal(joined.me.plan.refill, false);
  assert.equal(joined.me.plan.flasks, 0);
  assert.deepEqual(suppliesOf(joined.me.plan), { grams: 0, carbs: 0 });
  await assert.rejects(
    send("prepare", 2, {
      revision: 0,
      plan: { ...empty, timeline: { route, efforts, events: [{ m: 0, kind: "drink" }] } },
    }),
    /Eau/,
  );
  const legacy = { ...plan, flasks: 0, gels: 0, jacket: false };
  await send("prepare", 1, { revision: 0, plan: legacy });
  at(0);
  for (const i of [1, 2]) {
    const { state } = (await send("read", i)).me;
    assert.equal(state.water, 0);
    assert.equal(state.food, 0);
  }
  at(60);
  await assert.rejects(send("act", 2, { action: "refill", revision: 0, value: 1 }), /contenant/);
  assert.ok((await send("read", 2)).me.state.m > 0);
  at(43200);
  const final = (await send("read", 2)).me.state;
  assert.equal(final.drunk, 200);
  assert.equal(final.water, 0);
  assert.equal(final.stop, 10);
});

test("private stock by reference survives timed instructions, live decisions and a cold replay", async (t) => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "race-kit-"));
  const { send, at, restart } = await race(t, "realiste", pathJoin(dir, "db"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const kit = [
    pick("maurten-gel-160"),
    flask,
    pick("maurten-gel-100", 2),
    pick("salomon-soft-flask-500-42"),
    pick("patagonia-nano-puff-jacket-homme"),
    pick("patagonia-r1-air-crew-homme"),
    pick("kiprun-run-900-pluie-h"),
  ];
  const efforts = raceProfile("aneto").sectors.map(({ start }) => ({ m: start, pace: 65 }));
  const save = (events) =>
    send("prepare", 1, {
      revision: 0,
      plan: { ...plan, kit, gloves: true, timeline: { efforts, events } },
    });
  const gel = { m: 0, kind: "food-maurten-gel-160" };
  for (const kind of ["eat", "food-clif-bar-chocolate-chip", "portion", gel.kind])
    await assert.rejects(save([gel, { m: 1, kind }]));
  await save([gel, { m: 0, kind: "drink" }, { m: 0, kind: "insulatedOn" }, { m: 1, kind: "drink" }]);
  await send("join", 2, { name: "Morgan", plan: { ...plan, kit: [flask] }, consent: true }, ability);
  at(0);
  const start = (await send("read", 1)).me.state;
  assert.deepEqual(start.portions, [0, 2]);
  assert.equal(start.water, 600);
  assert.equal(start.eaten, 40);
  assert.deepEqual((await send("read", 2)).me.state.portions, []);
  at(90);
  const act = (action) => send("act", 1, { action, revision: 0 });
  for (const action of ["eat", "portion", "food-clif-bar-chocolate-chip", "food-maurten-gel-160"])
    await assert.rejects(act(action));
  const live = await act("food-maurten-gel-100");
  assert.equal(live.me.state.water, 500);
  assert.ok(live.me.state.insulated);
  assert.equal(live.me.state.eaten, 65);
  assert.deepEqual(live.me.state.portions, [0, 1]);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /maurten|salomon|portions/);
  restart();
  assert.deepEqual(await send("read", 1), live);
});

test("catalogue races lock the route for both bibs and finish at the selected distance", async (t) => {
  let now = 0;
  const store = races(":memory:", () => now);
  t.after(() => store.close());
  const create = { op: "create", start, mode: "strategie", weather: "heat" };
  const retired = "refuge-way-701745128--sommet-1250035066--aller-simple";
  assert.equal(raceProfile(retired).course.m, 2548);
  await assert.rejects(store.request({ ...create, route: retired }, "host"), /Itinéraire/);
  const path = "parking-way-1530149422--sommet-988137858--aller-simple";
  await assert.rejects(store.request({ ...create, route: path + "-fake" }, "host"), /Itinéraire/);
  const removed = path.replace("simple", "retour");
  assert.ok(raceProfile(removed).course.m >= 5000);
  await assert.rejects(store.request({ ...create, route: removed }, "host"), /Itinéraire/);
  const runs = [];
  for (const route of [path, "villamuerta", "venasque", retired.replace("simple", "retour")]) {
    const { course, rows } = raceProfile(route);
    const race = await store.request({ ...create, route, profile: [[1, 0, 0]], m: 1 }, "host");
    assert.equal(race.route, route);
    assert.equal(race.sectors.at(-1).end, course.m);
    assert.equal(rows.length, course.m + 1);
    assert.ok(race.difficultyChanges.length);
    const timeline = { route, events: [], efforts: [{ m: 0, pace: 65 }] };
    const join = {
      op: "join", id: race.id, route: "aneto", name: "Alex", plan: { ...plan, timeline },
    };
    await assert.rejects(store.request({
      ...join, plan: { ...plan, timeline: { ...timeline, route: "aneto" } },
    }, "guest"), /Parcours différent/);
    await store.request(join, "guest");
    const joined = await store.request({ ...join, name: "Jo" }, "host");
    assert.equal(joined.route, route);
    assert.equal(joined.me.plan.timeline.route, route);
    runs.push({ id: race.id, course });
  }
  now = start;
  for (const { id, course } of runs) {
    const live = await store.request({ op: "read", id }, "guest");
    assert.equal(live.me.state.alt, Math.round(course.points[0][2]));
  }
  now += 43200000;
  for (const { id, course } of runs) {
    const done = await store.request({ op: "read", id }, "host");
    assert.equal(done.phase, "finished");
    assert.equal(done.rows.length, 2);
    assert.ok(done.rows.every((row) => row.m === course.m && row.status === "finished"), course.id);
    assert.equal(done.rows[0].time, done.rows[1].time);
    assert.ok(done.me.state.aid > 0);
    assert.equal(done.me.state.alt, Math.round(course.points.at(-1)[2]));
  }
});

test("the official Aneto briefing and worker enforce the same crossing after restart", async (t) => {
  let now = 0;
  const dir = mkdtempSync(pathJoin(tmpdir(), "aneto-ice-"));
  const file = pathJoin(dir, "db");
  let store = races(file, () => now);
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const result = await store.request({ op: "create", start, mode: "strategie", route: "aneto", weather: "cold" }, "host");
  assert.deepEqual(result.requirements, { crampons: true, piolet: true });
  const enter = (name, ids) => store.request({
    op: "join", id: result.id, name,
    plan: { ...plan, heightCm: 176, kit: [flask, ...ids.map((id) => pick(id))] },
  }, name);
  await enter("Alex", []);
  await enter("Dom", ["petzl-irvis-leverlock-fil", "petzl-gully-45-panne"]);
  await enter("Cam", ["simond-makalu-12-semi-auto", "petzl-gully-45-panne"]);
  await enter("Lou", ["simond-makalu-12-auto", "petzl-gully-45-panne"]);
  await enter("Sam", ["simond-makalu-12-auto", "simond-ocelot-hyperlight-60"]);
  now = start + 43200000;
  const read = () => store.request({ op: "read", id: result.id }, "Alex");
  const frame = await read();
  assert.equal(frame.me.state.status, "out");
  assert.match(frame.me.state.blocked, /crampons/);
  assert.equal(frame.me.state.comparison, undefined);
  assert.ok(frame.me.state.m > 0 && frame.me.state.m < courses.aneto.summit);
  assert.equal(frame.rows.filter((r) => r.status === "finished").length, 3);
  const mismatch = await store.request({ op: "read", id: result.id }, "Sam");
  assert.match(mismatch.me.state.blocked, /Piolet.*pente raide/);
  assert.equal(JSON.stringify(frame.rows).includes("heightCm"), false);
  store.close();
  store = races(file, () => now);
  assert.deepEqual((await read()).rows, frame.rows);
});

test("preparing a powder records the actual dilution separately from drinking", async (t) => {
  const { send, join, at } = await race(t);
  const powder = "decathlon-iso-plus-orange";
  const kit = [pick("salomon-soft-flask-500-42"), pick(powder)];
  await send("prepare", 1, { revision: 0, plan: { ...plan, kit } });
  await join(2);
  at(10);
  const { me } = await send("act", 1, { action: "food-" + powder, revision: 0 });
  assert.equal(me.state.feed.length, 1);
  const [mix] = me.state.feed;
  assert.deepEqual([mix.kind, mix.at, mix.ml], ["mix", 10, 500]);
  assert.ok(mix.name && mix.id);
});

test("dilution cannot create water or consume a second dose prematurely", () => {
  const powder = "decathlon-iso-plus-orange";
  const bag = kitFields([pick("salomon-soft-flask-500-42"), pick(powder, 2)]);
  const dose = { kind: "food-" + powder, m: 10 };
  assert.match(inventory([dose], bag, courses.aneto, 499).issue, /500 ml/);
  assert.match(inventory([dose, { ...dose, m: 11 }], bag, courses.aneto).issue, /Termine/);
  assert.equal(inventory([dose], bag, courses.aneto).issue, "");
});

test("race events are opt-in, validated independently of athlete mode and fixed at creation", async (t) => {
  const store = races(":memory:", () => 0);
  t.after(() => store.close());
  const create = { op: "create", mode: "realiste", start, route: "aneto", weather: "cold" };
  for (const eventMode of ["unknown", null, 1, ["realiste"]])
    await assert.rejects(store.request({ ...create, eventMode }, "host"), /imprévus/);
  const room = await store.request({ ...create, eventMode: "aventure", seed: 1 }, "host");
  assert.equal(room.eventMode, "aventure");
  const guest = await store.request({ op: "read", id: room.id, eventMode: "off" }, "guest");
  assert.equal(guest.eventMode, "aventure");
  assert.doesNotMatch(JSON.stringify(guest), /seed/i);
});

test("race event journal follows simulation time, survives cold replay and remains private", async (t) => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "events-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { send, join, at, restart, tick } = await race(t, "strategie", pathJoin(dir, "db"), "aneto", "realiste");
  await join(2);
  at(0);
  assert.deepEqual((await send("read", 1)).me.state.raceEvents, []);
  at(120);
  await send("act", 1, { revision: 0, action: "pace", value: 76 });
  at(4620);
  await tick();
  const live = await send("read", 1);
  assert.equal(live.eventMode, "realiste");
  assert.equal(live.me.state.raceEvents.length, 1);
  const [rain] = live.me.state.raceEvents;
  assert.equal(rain.kind, "precipitation");
  assert.ok(rain.start.at > 0 && rain.start.at <= 4620);
  assert.ok(rain.start.m > 0);
  assert.equal(rain.end, undefined);
  const other = await send("read", 2);
  assert.equal(other.me.state.raceEvents[0].start.at, rain.start.at);
  assert.notEqual(other.me.state.raceEvents[0].start.m, rain.start.m);
  assert.doesNotMatch(JSON.stringify(live), /seed/i);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /seed|raceEvents|precipitation/i);
  restart();
  const replay = await send("read", 1);
  assert.deepEqual(replay.me.state, live.me.state);
  assert.deepEqual(replay.rows, live.rows);
  at(43200);
  const final = await send("read", 1);
  const [episode] = final.me.state.raceEvents;
  assert.deepEqual(episode.start, rain.start);
  assert.equal(episode.id, rain.id);
  assert.ok(Number.isInteger(episode.id));
  assert.ok(episode.end.at > 4620 && episode.end.at <= final.me.state.time);
  restart();
  assert.deepEqual(await send("read", 1), final);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /seed|raceEvents|precipitation/i);
});

// Simulate loading a room created before slow walking counted as effort.
// The room is saved before registration so forecasts use the same rules.
async function walkingRoom(t, legacy, eventMode, weather = "storm", strategy = plan) {
  let now = 0, saved;
  const journal = {
    load: () => structuredClone(saved),
    save(room, version) {
      saved = { room: structuredClone(room), version: version + 1 };
      return true;
    },
    close() {},
  };
  const store = races(null, () => now, journal, () => 1);
  t.after(() => store.close());
  const { id } = await store.request({
    op: "create", start, route: "aneto", weather, mode: "strategie", eventMode,
  }, "host");
  if (legacy) {
    delete saved.room.simulation;
    delete saved.room.activeWalking;
  }
  for (const name of ["Ana", "Max"]) {
    await store.request({ op: "join", id, name, plan: strategy }, name);
  }
  return (seconds, name = "Ana") => {
    now = start + 1000 * seconds;
    return store.request({ op: "read", id }, name);
  };
}

test("slow walking costs effort in new rooms and preserves earlier races", async t => {
  const slow = { ...plan, climb: 30, descent: 30 };
  const current = await walkingRoom(t, false, "off", "cold", slow);
  const legacy = await walkingRoom(t, true, "off", "cold", slow);
  const previous = (await legacy(1740)).me.state;
  const active = (await current(1740)).me.state;
  assert.equal(previous.standing, false);
  assert.equal(active.standing, false);
  assert.ok(active.bpm > previous.bpm + 30, JSON.stringify([previous.bpm, active.bpm]));
});

test("event observation preserves the complete legacy simulation, including explicit off", async (t) => {
  const states = [];
  for (const mode of [undefined, "off", "aventure"]) {
    const read = await walkingRoom(t, true, mode);
    const { me, rows } = await read(43200);
    const { raceEvents, ...state } = me.state;
    if (mode === "aventure") {
      for (const events of [raceEvents, (await read(43200, "Max")).me.state.raceEvents]) {
        assert.ok(events?.length);
        assert.ok(events.every(e => ["precipitation", "storm"].includes(e.kind)));
      }
    } else assert.equal(raceEvents, undefined);
    states.push({ rows, state });
  }
  assert.deepEqual(states[0], states[1]);
  assert.deepEqual(states[0], states[2]);
});

// A deliberately overloaded virtual stomach triggers the real nutrition model.
const loadedPlan = {
  ...plan, gels: 11,
  timeline: {
    efforts: [{ m: 0, pace: 85 }, { m: 600, pace: 71 }],
    events: [
      ...Array.from({ length: 10 }, (_, m) => ({ m, kind: "eat" })),
      { m: 650, kind: "eat" }, { m: 650, kind: "drink" },
    ],
  },
};

async function digestiveRace(t, digestPolicy, mode = "realiste") {
  const dir = mkdtempSync(pathJoin(tmpdir(), "digestion-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await race(t, "strategie", pathJoin(dir, "db"), "aneto", mode);
  await r.join(2);
  const prepare = (policy) => r.send("prepare", 1, {
    revision: 0, plan: { ...loadedPlan, digestPolicy: policy },
  });
  if (mode !== "off") await assert.rejects(prepare("other"), /digestive/);
  await prepare(digestPolicy);
  r.at(250);
  return r;
}

test("digestive choices are private, tied to the open episode and replayed once", async (t) => {
  const { send, at, restart } = await digestiveRace(t, "slow");
  const live = await send("read", 1);
  const [event] = live.me.state.raceEvents;
  assert.ok(live.me.state.vitals.digestingG > 0);
  assert.ok(live.me.state.vitals.current.gut > 0);
  assert.notEqual(live.me.state.vitals.digestion, "comfortable");
  assert.equal(event.kind, "digestion");
  assert.equal(event.digestion.deadline, event.start.at + 120);
  assert.equal(event.digestion.fallback, "slow");
  const act = (episode, choice, revision = 0) =>
    send("act", 1, { revision, action: "digestion", episode, choice });
  await assert.rejects(act(event.id, "invalid"), /digestive/);
  await assert.rejects(act(99, "rest"), /expirée/);
  await assert.rejects(send("act", 2, { revision: 0, action: "digestion", episode: event.id, choice: "slow" }), /expirée/);
  const reply = await act(event.id, "hold");
  assert.deepEqual(reply.me.state.raceEvents[0].digestion.decision, { choice: "hold", at: 250, automatic: false });
  at(251);
  await assert.rejects(act(event.id, "rest", 1), /déjà prise/);
  at(1600);
  const held = await send("read", 1);
  assert.equal(held.me.state.raceEvents[0].digestion.skipped, 1);
  assert.equal(held.me.state.food, 1);
  const skipped = held.me.state.feed.filter(e => e.kind === "skipped");
  assert.equal(skipped.length, 1);
  assert.ok(skipped[0].at > 250 && skipped[0].m > event.start.m);
  assert.ok(held.me.state.drunk > 0);
  assert.equal(held.me.revision, 1);
  restart();
  assert.deepEqual((await send("read", 1)).me, held.me);
  at(43200);
  const result = await send("read", 1);
  assert.equal(result.me.state.food, 1);
  assert.ok(result.me.state.raceEvents[0].end);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /raceEvents|digestPolicy|digestion|vomit|fallback|"decision"|skipped/i);
});

test("automatic pause uses the server deadline even without clients and keeps metabolism running", async (t) => {
  const { send, at, restart } = await digestiveRace(t, "rest", "aventure");
  const [event] = (await send("read", 1)).me.state.raceEvents;
  const deadline = event.digestion.deadline;
  at(deadline);
  await assert.rejects(send("act", 1, { revision: 0, action: "digestion", episode: event.id, choice: "slow" }), /expirée/);
  const paused = (await send("read", 1)).me.state;
  assert.equal(paused.standing, true);
  assert.deepEqual(paused.raceEvents[0].digestion.decision, { at: deadline, choice: "rest", automatic: true });
  restart();
  at(deadline + 299);
  const still = (await send("read", 1)).me.state;
  assert.equal(still.m, paused.m);
  assert.equal(still.impact.stoppedS - paused.impact.stoppedS, 299);
  assert.equal(still.impact.episodes[event.id].stoppedS, 299);
  assert.notEqual(still.bpm, paused.bpm);
  at(deadline + 310);
  const moving = (await send("read", 1)).me.state;
  assert.ok(moving.m > paused.m);
  assert.equal(moving.impact.episodes[event.id].stoppedS, 300);
  assert.ok(moving.feed.some(e => e.kind === "halt" && e.seconds === 300));
});

test("slowing limits the effective pace temporarily while sector targets keep advancing", async (t) => {
  const { send, at } = await digestiveRace(t, "slow");
  at(1600);
  const s = (await send("read", 1)).me.state;
  assert.equal(s.pace, 71);
  assert.equal(s.paceCap, 55);
  assert.equal(s.raceEvents[0].digestion.decision.automatic, true);
  at(43200);
  assert.equal((await send("read", 1)).me.state.paceCap, undefined);
});

test("continuing follows the unchanged simulation and off races reject digestive actions", async (t) => {
  const off = await digestiveRace(t, "continue", "off");
  await assert.rejects(off.send("act", 1, { revision: 0, action: "digestion", episode: 1, choice: "rest" }));
  const on = await digestiveRace(t, "continue");
  for (const r of [off, on]) r.at(1000);
  const { raceEvents, ...other } = (await on.send("read", 1)).me.state;
  assert.equal(raceEvents[0].digestion.decision.choice, "continue");
  assert.deepEqual(other, (await off.send("read", 1)).me.state);
});

for (const legacy of [false, true]) {
  test(`${legacy ? "legacy" : "new"} race keeps its private thermal model for forecasts and replays`, async t => {
    const start = Date.UTC(2026, 6, 8, 7);
    let now = start - 60000, saved;
    const journal = {
      load: () => structuredClone(saved),
      save(room, version) {
        saved = { room: structuredClone(room), version: version + 1 };
        return true;
      },
    };
    let store = races(null, () => now, journal);
    t.after(() => store.close());
    const created = await store.request({
      op: "create", start, route: "paderna", weather: "heat", mode: "strategie",
      simulation: { engine: 171 },
    }, "host");
    assert.equal(saved.room.simulation.engine, 180);
    assert.doesNotMatch(JSON.stringify(created), /workerVersion|simulation/);
    if (legacy) saved.room.simulation = simulationFor("paderna", 171);
    const spoof = { simulation: { engine: legacy ? 180 : 171 } };
    const request = (op, name = "Ana") => store.request({
      op, id: created.id, name, plan: { ...plan, ...spoof }, ...spoof,
    }, name);
    const forecast = await request("forecast");
    assert.doesNotMatch(JSON.stringify(forecast), /workerVersion|simulation/);
    for (const name of ["Ana", "Max"]) {
      const joined = await request("join", name);
      assert.doesNotMatch(JSON.stringify(joined), /workerVersion|simulation/);
    }
    assert.equal(saved.room.simulation.engine, legacy ? 171 : 180);
    now = start + 3600000;
    const first = (await request("read")).me.state;
    assert.equal(!!first.vitals.current.thermal, !legacy);
    store.close();
    store = races(null, () => now, journal);
    assert.deepEqual((await request("read")).me.state, first);
    now = start + 43200000;
    const finish = (await request("read")).me.state;
    assert.equal(finish.time, forecast.seconds);
    // Frozen results of the pre-upgrade worker on the same daylight run.
    if (legacy) {
      assert.equal(first.m, 3048);
      assert.equal(forecast.seconds, 9572);
    }
  });
}

test("an observation-only race from before decisions retains its original replay", async (t) => {
  let now = 0, saved;
  const store = races(null, () => now, {
    load: () => structuredClone(saved),
    save(room, version) {
      saved = { room: structuredClone(room), version: version + 1 };
      return true;
    },
    close() {},
  });
  t.after(() => store.close());
  const { id } = await store.request({
    op: "create", mode: "strategie", route: "aneto", weather: "storm", start, eventMode: "realiste",
  }, "host");
  delete saved.room.eventConfig.decisions;
  delete saved.room.eventConfig.weatherDecisions;
  delete saved.room.eventConfig.injuryDecisions;
  delete saved.room.simulation;
  delete saved.room.activeWalking;
  delete saved.room.eventConfig.injuryRules;
  delete saved.room.eventConfig.crampDecisions;
  for (const name of ["Ana", "Max"]) {
    const entry = await store.request({ op: "join", id, name, plan: { ...loadedPlan, digestPolicy: "rest" } }, name);
    assert.equal(entry.me.plan.digestPolicy, undefined);
    assert.equal(entry.me.plan.injuryPolicy, undefined);
  }
  now = start + 4620000;
  const race = await store.request({ op: "read", id }, "Ana");
  assert.deepEqual(race.me.state.raceEvents.map((e) => e.kind), ["precipitation"]);
  assert.equal(race.digestDecisions, false);
  assert.equal(race.me.state.raceEvents[0].weather, undefined);
});

const compact = pick("frontale-compacte"), endurance = pick("frontale-endurance");
const cells = pick("piles-aaa"), battery = pick("batterie-endurance");

test("competition lighting counts one loaded lamp and only matching, bounded spare sets", async (t) => {
  for (const kit of [[cells], [compact, battery], [endurance, cells], [compact, endurance],
    [compact, pick("piles-aaa", 4)]]) assert.ok(kitIssue(kit));
  const kit = [compact, pick("piles-aaa", 2)];
  assert.equal(kitIssue(kit), "");
  assert.equal(suppliesOf(kitFields(kit)).grams, 162);
  const old = await race(t);
  await assert.rejects(old.send("prepare", 1, { revision: 0, plan: { ...plan, kit } }));
  const { send } = await race(t, "strategie", ":memory:", "aneto", "aventure");
  const save = (extra) => send("prepare", 1, { revision: 0, plan: { ...plan, kit, ...extra } });
  await assert.rejects(save({ lampMode: 3 }));
  await assert.rejects(save({ autoSwap: "yes" }));
  const r = await save({ light: { hours: [999], spares: 99 }, lamp: false });
  assert.equal(r.lighting, true);
  assert.equal(r.me.plan.lamp, true);
  assert.equal(r.me.plan.light.spares, 2);
  assert.equal(r.me.plan.light.grams, 162);
  assert.deepEqual(r.me.plan.light.hours, [12, 4, 1]);
});

async function night(t, kit, autoSwap = false) {
  const dir = mkdtempSync(pathJoin(tmpdir(), "headlamp-"));
  const r = await race(t, "strategie", pathJoin(dir, "race.db"), "aneto", "realiste");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const efforts = raceProfile("aneto").sectors.map(({ start }) => ({ m: start, pace: 55 }));
  // Keep the runner on course long enough to exhaust two full sets.
  kit = [...kit, pick("petzl-irvis-leverlock-fil"), pick("petzl-gully-45-panne")];
  const timeline = { efforts, events: [{ m: 0, kind: "lampOn" }] };
  await r.send("prepare", 1, { revision: 0, plan: { ...plan, kit, timeline, lampMode: 2, autoSwap } });
  await r.join(2);
  const read = async (second) => {
    r.at(second);
    return (await r.send("read", 1)).me.state;
  };
  const act = async (second, revision, action, value) => {
    r.at(second);
    return (await r.send("act", 1, { revision, action, value })).me.state;
  };
  return { ...r, read, act };
}

test("distance markers control the beam, manual changes last until the next marker", async t => {
  const r = await race(t, "strategie", ":memory:", "aneto", "realiste");
  const timeline = {
    efforts: [{ m: 0, pace: 60 }],
    events: [
      { m: 0, kind: "lampEcoOn" },
      { m: 80, kind: "lampPowerOn" },
      { m: 125, kind: "lampStandardOn" },
      { m: 180, kind: "lampOff" },
    ],
  };
  const entry = await r.send("prepare", 1, { revision: 0, plan: { ...plan, kit: [compact, cells], timeline } });
  assert.equal(entry.me.plan.light.auto, false);
  await r.send("join", 2, { name: "Sac vide", plan: { ...plan, kit: [], timeline: { ...timeline, events: [] } } });
  r.at(1);
  assert.equal((await r.send("read", 1)).me.state.headlamp.mode, 0);
  assert.equal((await r.send("act", 1, { revision: 0, action: "lampMode", value: 1 })).me.state.headlamp.mode, 1);
  r.at(300);
  const state = (await r.send("read", 1)).me.state;
  assert.ok(state.m > 180);
  assert.equal(state.lamp, false);
  assert.equal(state.headlamp.mode, 1);
  assert.deepEqual(state.feed.filter(e => e.kind === "lampMode").map(e => e.value), [1, 2, 1, 0]);
  assert.ok((await r.send("read", 2)).me.state.m > 0);
});

test("headlamp consumption follows lit seconds, mode changes and cold replay", async (t) => {
  const { read, act, restart, send } = await night(t, [endurance, battery]);
  assert.equal((await read(0)).headlamp.remainingS, 7200);
  await assert.rejects(act(2, 0, "lampMode", 9));
  await assert.rejects(act(3, 0, "swapBattery"));
  assert.equal((await act(600, 0, "lamp")).lamp, false);
  assert.equal((await read(900)).headlamp.remainingS, 6600);
  assert.equal((await act(901, 1, "lampMode", 1)).headlamp.remainingS, 26400);
  await act(902, 2, "lamp");
  const eco = await act(1002, 3, "lampMode", 0);
  assert.equal(eco.headlamp.remainingS, 78900);
  assert.deepEqual(eco.feed.filter(e => e.kind === "lampMode").map(e => [e.at, e.value]), [[1002, 0], [901, 1]]);
  assert.ok(eco.impact.unlitS > 0);
  restart();
  assert.deepEqual(await read(1002), eco);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /headlamp|spares|frontale|lampMode|autoSwap/);
  await assert.rejects(send("act", 2, { revision: 0, action: "lampMode", value: 0 }));
});

const lampEvents = (state) => state.raceEvents.filter((e) => e.kind === "headlamp");

test("one low charge episode per cell set, empty lamp, timed swap and no infinite spares", async (t) => {
  const { read, act, restart } = await night(t, [compact, cells]);
  assert.equal(lampEvents(await read(2879)).length, 0);
  const low = await read(2880);
  assert.equal(low.headlamp.percent, 20);
  assert.equal(lampEvents(low)[0].kind, "headlamp");
  const flat = await read(3600);
  assert.equal(flat.lamp, false);
  assert.equal(flat.headlamp.remainingS, 0);
  assert.equal(lampEvents(flat)[0].headlamp.emptyAt, 3600);
  await assert.rejects(act(3601, 0, "lamp"));
  const swap = await act(3602, 0, "swapBattery");
  assert.equal(swap.standing, true);
  assert.equal(swap.headlamp.spares, 0);
  assert.equal(swap.headlamp.swappingS, 30);
  restart();
  assert.equal((await read(3631)).m, swap.m);
  const full = await read(3632);
  assert.equal(full.lamp, true);
  assert.equal(full.headlamp.remainingS, 3600);
  assert.equal(lampEvents(full).length, 1);
  assert.equal(lampEvents(full)[0].end.at, 3632);
  assert.equal(lampEvents(full)[0].headlamp.automatic, false);
  assert.equal(lampEvents(full)[0].headlamp.swapM, swap.m);
  assert.equal(lampEvents(full)[0].headlamp.emptyM, flat.m);
  const effect = full.impact.episodes[lampEvents(full)[0].id];
  assert.equal(effect.stoppedS, 30);
  assert.equal(effect.unlitS, 2);
  assert.equal(full.impact.unlitS, 2);
  const empty = await read(7232);
  assert.equal(lampEvents(empty).length, 2);
  await assert.rejects(act(7233, 1, "swapBattery"));
  assert.equal((await read(7240)).lamp, false);
});

test("automatic replacement works without a connected client and consumes one spare", async (t) => {
  const { read, restart } = await night(t, [compact, cells], true);
  const s = await read(3700);
  assert.equal(s.headlamp.spares, 0);
  assert.equal(s.headlamp.remainingS, 3530);
  assert.equal(lampEvents(s)[0].headlamp.automatic, true);
  assert.equal(lampEvents(s)[0].end.at, 3630);
  assert.equal(s.impact.episodes[lampEvents(s)[0].id].stoppedS, 30);
  restart();
  assert.deepEqual(await read(3700), s);
});

test("the three beams change speed only at night and still consume energy in daylight", async (t) => {
  async function distances(start, eventMode) {
    let now = 0;
    const store = races(":memory:", () => now);
    t.after(() => store.close());
    const { id } = await store.request({
      op: "create", start, mode: "strategie", eventMode, route: "paderna", weather: "cold",
    }, "owner");
    const timeline = {
      route: "paderna", efforts: [{ m: 0, pace: 90 }, { m: 600, pace: 90 }],
      events: [{ m: 0, kind: "lampOn" }],
    };
    for (const lampMode of [0, 1, 2]) {
      const bag = eventMode === "off" ? { ...plan, lamp: true } : { kit: [endurance] };
      await store.request({
        op: "join", id, name: "Run " + lampMode, plan: { ...bag, refill: false, lampMode, timeline },
      }, String(lampMode));
    }
    now = start + 350000;
    const { rows, me } = await store.request({ op: "read", id }, "2");
    assert.equal(me.state.headlamp?.remainingS, eventMode === "off" ? undefined : 6850);
    return rows.sort((a, b) => a.bib - b.bib).map((p) => p.m);
  }
  const [eco, standard, high] = await distances(20000, "aventure");
  assert.ok(eco < standard && standard < high);
  assert.deepEqual(await distances(36000000, "aventure"), [high, high, high]);
  assert.equal(new Set(await distances(20000, "off")).size, 1);
});

test("a preventive swap avoids an outage and retains its mode and episode at the finish", async (t) => {
  const { read, act, restart } = await night(t, [compact, cells]);
  await act(2880, 0, "swapBattery");
  await assert.rejects(act(2881, 1, "swapBattery"));
  const changed = await read(2910);
  assert.equal(changed.headlamp.mode, 2);
  assert.equal(changed.headlamp.percent, 100);
  assert.equal(lampEvents(changed)[0].headlamp.emptyAt, undefined);
  const end = await read(43200);
  assert.equal(end.status, "finished");
  assert.equal(lampEvents(end).at(-1).end.at, end.time);
  restart();
  assert.deepEqual(await read(43200), end);
});

async function weatherRace(t, weather = "storm", mode = "realiste", timeScale) {
  const dir = mkdtempSync(pathJoin(tmpdir(), "aneto-weather-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await race(t, "strategie", pathJoin(dir, "db"), "aneto", mode, weather, 1, timeScale);
  await r.join(2);
  return {
    ...r,
    save: (policy, extra = {}) => r.send("prepare", 1, {
      revision: 0, plan: { ...plan, ...extra, weatherPolicy: policy },
    }),
    read: async (time, bib = 1) => {
      r.at(time);
      return (await r.send("read", bib)).me.state;
    },
    answer: (episode, choice, revision = 0) =>
      r.send("act", 1, { revision, action: "weather", episode, choice }),
  };
}

test("rain choices respect the real jacket, replay once and remain private", async (t) => {
  const { read, save, answer, send, restart } = await weatherRace(t);
  await assert.rejects(save({ rain: "rest" }));
  await assert.rejects(save({ gust: "jacket" }));
  await assert.rejects(save({ rain: "jacket" }, { kit: [] }), /veste/i);
  await save({ rain: "slow" });
  const first = await read(1020);
  const [rain] = first.raceEvents;
  assert.equal(rain.weather.deadline, rain.start.at + 120);
  assert.equal(rain.weather.fallback, "slow");
  await assert.rejects(send("act", 1, { revision: 0, action: "digestion", episode: rain.id, choice: "slow" }));
  await assert.rejects(answer(rain.id, "rest"));
  await assert.rejects(answer(rain.id, "unknown"));
  await assert.rejects(answer(rain.id + 1, "jacket"));
  const changed = (await answer(rain.id, "jacket")).me.state;
  assert.ok(changed.wearing && changed.standing);
  assert.deepEqual(changed.raceEvents[0].weather.decision, { choice: "jacket", at: 1020, automatic: false });
  await read(1021);
  await assert.rejects(answer(rain.id, "slow", 1));
  assert.equal((await read(1090, 2)).raceEvents[0].weather.decision, undefined);
  const resumed = await read(1300);
  assert.ok(resumed.wearing && !resumed.standing);
  assert.equal(resumed.impact.episodes[rain.id].stoppedS, 30);
  restart();
  assert.deepEqual(await read(1300), resumed);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /weatherPolicy|fallback|deadline|raceEvents|seed/);
});

test("manual competition plans wait for a live choice even after a worker restart", async t => {
  const { read, save, answer, restart } = await weatherRace(t);
  const entry = await save({ rain: "jacket" }, {
    manualDecisions: true, digestPolicy: "rest", injuryPolicy: "steady", blisterPolicy: "slow",
  });
  assert.equal(entry.me.plan.manualDecisions, true);
  assert.ok(!Object.keys(entry.me.plan).some(k => k.endsWith("Policy")));
  const rain = (await read(1020)).raceEvents[0];
  assert.equal(rain.kind, "precipitation");
  assert.deepEqual(rain.weather, {});
  restart();
  const waiting = await read(1250);
  assert.equal(waiting.wearing, false);
  assert.deepEqual(waiting.raceEvents[0].weather, {});
  const changed = (await answer(rain.id, "jacket")).me.state;
  assert.equal(changed.wearing, true);
  assert.deepEqual(changed.raceEvents[0].weather.decision, { choice: "jacket", at: 1250, automatic: false });
  await assert.rejects(answer(rain.id, "slow", 1));
});

test("an automatic jacket choice respects an earlier scheduled change", async (t) => {
  const { read, save } = await weatherRace(t);
  const efforts = raceProfile("aneto").sectors.map(({ start }) => ({ m: start, pace: 65 }));
  await save({ rain: "jacket" }, { timeline: { efforts, events: [{ m: 0, kind: "jacketOn" }] } });
  const first = await read(1020);
  assert.ok(first.wearing);
  const state = await read(first.raceEvents[0].weather.deadline + 1);
  assert.ok(state.wearing && !state.standing);
  assert.equal(state.raceEvents[0].weather.decision.choice, "jacket");
});

test("wet and windy periods apply distinct caps without losing the target pace", async (t) => {
  const { read, save, answer, send, restart } = await weatherRace(t);
  await save({ rain: "slow", gust: "slow" });
  const [rain] = (await read(1020)).raceEvents;
  const deadline = rain.weather.deadline;
  assert.equal((await read(deadline)).paceCap, 60);
  await assert.rejects(answer(rain.id, "continue"));
  const peak = await read(6500);
  const wind = peak.raceEvents.find((e) => e.kind === "storm");
  assert.ok(wind.weather.peakGustKmh >= 30);
  assert.equal(wind.weather.decision.at, wind.start.at + 120);
  assert.equal(peak.paceCap, 50);
  await send("act", 1, { action: "pace", value: 79, revision: 0 });
  assert.equal((await read(6501)).pace, 79);
  restart();
  const calm = await read(11500);
  assert.equal(calm.paceCap, 60);
  const clear = await read(12000);
  assert.equal(clear.paceCap, undefined);
  assert.equal(clear.raceEvents.filter((e) => e.kind === "storm").length, 1);
  const end = await read(43200);
  restart();
  assert.deepEqual(await read(43200), end);
});

test("a shared variable shower follows the physical weather and the offline plan", async (t) => {
  const { save, read, restart } = await weatherRace(t, "variable", "aventure");
  await save({ rain: "jacket", gust: "rest" });
  const live = await read(3300);
  assert.ok(live.wearing && live.weather.rain);
  const [rain] = live.raceEvents;
  assert.ok(rain.start.at >= 995 && rain.start.at <= 2795);
  assert.equal(rain.weather.decision.at, rain.start.at + 120);
  assert.equal(rain.weather.decision.automatic, true);
  assert.equal((await read(3300, 2)).raceEvents[0].start.at, rain.start.at);
  restart();
  assert.deepEqual(await read(3300), live);
  const wind = (await read(8400)).raceEvents.find((e) => e.kind === "storm");
  const stop = wind.weather.decision.at;
  restart();
  const paused = await read(stop);
  assert.ok(paused.standing);
  assert.equal((await read(stop + 119)).m, paused.m);
  // A separate equipment stop can begin on the first step after the pause.
  assert.equal((await read(stop + 120)).standing, false);
  assert.ok((await read(stop + 300)).m > paused.m);
});

test("missing jackets, disabled events and fixed dry forecasts cannot be bypassed", async (t) => {
  const wet = await weatherRace(t);
  await wet.save({ rain: "continue" }, { jacket: false });
  await wet.read(1020);
  await assert.rejects(wet.answer(1, "jacket"), /veste/i);
  for (const [weather, mode] of [["storm", "off"], ["cold", "realiste"], ["heat", "aventure"]]) {
    const { read, answer } = await weatherRace(t, weather, mode);
    const s = await read(7200);
    assert.ok(!s.raceEvents?.some((e) => e.weather));
    await assert.rejects(answer(1, "slow"));
  }
});

test("only new races with incidents accept a validated injury policy", async (t) => {
  const active = await race(t, "strategie", ":memory:", "aneto", "aventure");
  const save = injuryPolicy => active.send("prepare", 1, { revision: 0, plan: { ...plan, injuryPolicy } });
  assert.equal((await active.send("read", 1)).me.plan.injuryPolicy, "slow");
  await assert.rejects(save("hold"), /blessure/);
  await assert.rejects(save(null), /blessure/);
  assert.equal((await save("steady")).me.plan.injuryPolicy, "steady");
  const legacy = await race(t);
  const old = await legacy.send("prepare", 1, { revision: 0, plan: { ...plan, injuryPolicy: "rest" } });
  assert.equal(old.me.plan.injuryPolicy, undefined);
  await legacy.join(2);
  legacy.at(301);
  await assert.rejects(legacy.send("act", 1, { revision: 0, action: "injury", episode: 1, choice: "rest" }));
});

async function injuryRace(t, seed, injuryPolicy, blisterPolicy) {
  const dir = mkdtempSync(pathJoin(tmpdir(), "aneto-injury-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await race(t, "strategie", pathJoin(dir, "db"), "aneto", "aventure", "storm", seed);
  await r.join(2);
  await r.send("prepare", 1, {
    revision: 0, plan: { ...plan, injuryPolicy, blisterPolicy, weatherPolicy: { gust: "slow" } },
  });
  return {
    ...r,
    read: async (time) => {
      r.at(time);
      return (await r.send("read", 1)).me.state;
    },
    answer: (episode, choice, revision = 0, action = "injury") =>
      r.send("act", 1, { revision, action, episode, choice }),
  };
}

test("a fall has one private response and recovery restores the latest effort", async (t) => {
  const { read, send, answer, restart } = await injuryRace(t, 64, "rest");
  const live = await read(11440);
  const event = live.raceEvents.find(e => e.injury);
  assert.equal(event.kind, "fall");
  assert.equal(event.injury.options.restSeconds, 50);
  assert.equal(event.injury.deadline, event.start.at + 120);
  assert.equal(live.paceCap, 50); // A gust is already limiting effort.
  assert.equal(live.paceCapEpisode, live.raceEvents.find(e => e.kind === "storm" && !e.end).id);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /"injury"|injuryPolicy|injuryChoice|fall|blister|raceEvents|seed/i);
  await assert.rejects(answer(event.id, "hold"));
  await assert.rejects(answer(event.id, "slow", 0, "weather"));
  await assert.rejects(answer(1, "slow"));
  const state = (await answer(event.id, "slow")).me.state;
  const decision = state.raceEvents.find(e => e.injury).injury.decision;
  assert.deepEqual(decision, { at: 11440, choice: "slow", automatic: false, until: 11800 });
  assert.equal(state.paceCap, 42);
  assert.equal(state.paceCapEpisode, event.id);
  await read(11441);
  await assert.rejects(answer(event.id, "rest", 1));
  await send("act", 1, { action: "pace", value: 72, revision: 1 });
  const recovering = await read(11799);
  assert.equal(recovering.paceCap, 42);
  restart();
  assert.deepEqual(await read(11799), recovering);
  const recovered = await read(11800);
  assert.equal(recovered.paceCap, undefined);
  assert.equal(recovered.pace, 72);
  assert.equal(recovered.paceCapEpisode, undefined);
  assert.ok(recovered.feed.some(e => e.kind === "pace" && e.at === 11441 && e.value === 72));
  assert.ok(recovered.impact.episodes[event.id].cappedS > 0);
  assert.equal(recovered.impact.cappedS, Object.values(recovered.impact.episodes)
    .reduce((sum, e) => sum + e.cappedS + e.pendingS, 0));
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /impact|stoppedS|cappedS|unlitS|lampMode|pendingS/);
  assert.equal(recovered.raceEvents.find(e => e.injury).end.at, 11800);
  const final = await read(43200);
  assert.equal(final.raceEvents.filter(e => e.injury).length, 1);
  restart();
  assert.deepEqual(await read(43200), final);
});

test("a blister can trigger an offline stop and a late choice cannot replace it", async (t) => {
  const { read, answer, restart } = await injuryRace(t, 4, "slow", "rest");
  const live = await read(12580);
  const event = live.raceEvents.find(e => e.injury);
  assert.equal(event.kind, "blister");
  assert.equal(event.injury.options.restSeconds, 30);
  assert.equal(event.injury.fallback, "rest");
  assert.ok(event.start.m >= 3000);
  const at = event.injury.deadline;
  restart();
  const stopped = await read(at);
  assert.ok(stopped.standing);
  assert.deepEqual(stopped.raceEvents.find(e => e.injury).injury.decision,
    { at, until: at + 30, automatic: true, choice: "rest" });
  await assert.rejects(answer(event.id, "steady"));
  assert.equal((await read(at + 29)).m, stopped.m);
  assert.equal((await read(at + 30)).standing, false);
  assert.ok((await read(at + 50)).m > stopped.m);
});

test("steady limits effort for 18 minutes and leaves a lower live target intact", async (t) => {
  const { read, answer, send } = await injuryRace(t, 64, "slow");
  const live = await read(11440);
  await answer(live.raceEvents.find(e => e.injury).id, "steady");
  await read(11560);
  await send("act", 1, { revision: 1, action: "pace", value: 40 });
  const slow = await read(12519);
  assert.equal(slow.paceCap, 52);
  assert.equal(slow.pace, 40);
  const resumed = await read(12520);
  assert.equal(resumed.paceCap, undefined);
  assert.equal(resumed.pace, 40);
  assert.equal(resumed.impact.cappedS, slow.impact.cappedS);
  const injury = resumed.raceEvents.find(e => e.injury);
  assert.ok(resumed.impact.episodes[injury.id].cappedS <= 120);
});

test("the server pins injury settings and validates the two offline policies independently", async (t) => {
  const { send, join, at } = await race(t, "strategie", ":memory:", "aneto", "aventure");
  const save = (blisterPolicy) => send("prepare", 1, {
    revision: 0,
    plan: { ...plan, injuryPolicy: "steady", blisterPolicy, injuryRules: { adventure: 99 } },
  });
  await assert.rejects(save("hold"), /blessure/);
  const saved = await save("rest");
  assert.equal(saved.me.plan.injuryPolicy, "steady");
  assert.equal(saved.me.plan.blisterPolicy, "rest");
  assert.equal(saved.me.plan.injuryRules, undefined);
  assert.equal(saved.injuryRules.adventure, 3);
  assert.notDeepEqual(saved.injuryRules.blister, saved.injuryRules.fall);
  await join(2);
  at(100);
  const viewer = await send("read", 3);
  assert.doesNotMatch(JSON.stringify(viewer), /injuryPolicy|blisterPolicy|raceEvents|seed/i);
});

test("pre-balance rooms keep their original injury risk and duration after a restart", async (t) => {
  let now = 0, saved;
  const journal = {
    load: () => structuredClone(saved),
    save(room, version) {
      saved = { room: structuredClone(room), version: version + 1 };
      return true;
    },
    close() {},
  };
  let store = races(null, () => now, journal, () => 3);
  t.after(() => store.close());
  const { id } = await store.request({
    op: "create", start, route: "aneto", weather: "storm", mode: "strategie", eventMode: "aventure",
  }, "host");
  delete saved.room.simulation;
  delete saved.room.activeWalking;
  delete saved.room.eventConfig.injuryRules;
  delete saved.room.eventConfig.crampDecisions;
  for (const name of ["Ana", "Max"]) {
    const { me } = await store.request({
      op: "join", id, name, plan: { ...plan, injuryPolicy: "rest", blisterPolicy: "slow", crampPolicy: "rest", weatherPolicy: { gust: "slow" } },
    }, name);
    assert.equal(me.plan.blisterPolicy, undefined);
    assert.equal(me.plan.crampPolicy, undefined);
  }
  now = start + 11250000;
  const read = async () => (await store.request({ op: "read", id }, "Ana")).me.state;
  const episode = (await read()).raceEvents.find(e => e.injury);
  assert.equal(episode.start.at, 11225);
  assert.equal(episode.injury.options, undefined);
  await store.request({ op: "act", id, revision: 0, action: "injury", episode: episode.id, choice: "slow" }, "Ana");
  store.close();
  store = races(null, () => now, journal);
  const resumed = await read();
  assert.equal(resumed.paceCap, 45);
  assert.equal(resumed.raceEvents.find(e => e.injury).injury.decision.until, 11730);
});

test("a windbreaker stays available as gear but cannot be the rain response", async t => {
  const { read, save, answer, send } = await weatherRace(t);
  const kit = [pick("patagonia-houdini-homme")];
  await assert.rejects(save({ rain: "jacket" }, { kit }), /imperméable/);
  await assert.rejects(save({ clearing: "slow" }), /éclaircie/);
  await save({ rain: "continue" }, { kit });
  const [shower] = (await read(1020)).raceEvents;
  await assert.rejects(answer(shower.id, "jacket"), /imperméable/);
  await send("act", 1, { revision: 0, action: "jacket" });
  assert.equal((await read(1080)).wearing, true);
});

test("clearing prompts once for the worn shell, remove is private and replayable", async t => {
  const { read, save, answer, restart, send } = await weatherRace(t);
  await save({ rain: "jacket" });
  const wet = await read(1020);
  await assert.rejects(answer(wet.raceEvents[0].id, "remove"));
  const dry = await read(11650);
  const event = dry.raceEvents.find(e => e.kind === "clearing");
  assert.ok(dry.wearing && event && !event.end);
  assert.equal(event.weather.fallback, "continue");
  assert.equal(event.start.at, dry.raceEvents[0].end.at);
  await assert.rejects(answer(event.id, "slow"));
  await answer(event.id, "remove");
  const after = await read(11700);
  assert.equal(after.wearing, false);
  assert.equal(after.impact.episodes[event.id].stoppedS, 30);
  assert.equal(after.raceEvents.filter(e => e.kind === "clearing").length, 1);
  assert.deepEqual(after.raceEvents[event.id - 1].weather.decision,
    { at:11650, automatic:false, choice:"remove" });
  restart();
  assert.deepEqual(await read(11700), after);
  assert.doesNotMatch(JSON.stringify(await send("read", 3)), /clearing|raceEvents|weatherPolicy/);
});

test("the clearing fallback waits for the deadline and does not repeat on dry ticks", async t => {
  const { read, save } = await weatherRace(t);
  await save({ rain: "jacket", clearing: "remove" });
  const e = (await read(11650)).raceEvents.find(e => e.kind === "clearing");
  assert.ok(e);
  assert.ok((await read(e.weather.deadline - 1)).wearing);
  const dry = await read(12000);
  assert.equal(dry.wearing, false);
  assert.equal(dry.raceEvents.filter(e => e.kind === "clearing").length, 1);
  assert.equal(dry.raceEvents[e.id - 1].weather.decision.automatic, true);
});

const forecastPlan = {
  ...plan,
  kit: [compact, pick("petzl-vasak-leverlock-fil"), pick("petzl-gully-45-panne"),
    pick("salomon-soft-flask-500-42", 2), pick("maurten-gel-100", 6), pick("kiprun-run-900-pluie-h")],
  timeline: { efforts: [{ m: 0, pace: 75 }], events: [{ m: 0, kind: "lampOn" }] },
};

test("forecast runs a private draft without registering, editing or advancing the race", async t => {
  const r = await race(t, "strategie", ":memory:", "aneto", "realiste", "storm", 2);
  const initial = await r.send("read", 1);
  const run = draft => r.send("forecast", 2, { plan: draft });
  const result = await run(forecastPlan);
  assert.deepEqual(Object.keys(result).sort(), ["dayLit","night","personal","seconds","status","unplanned"]);
  assert.equal(result.status, "finished");
  assert.ok(result.seconds > 14400);
  assert.equal(result.night, result.seconds);
  assert.equal(result.personal, false);
  assert.equal(result.unplanned, 0);
  assert.equal(result.dayLit, 0);
  assert.ok((await run({ ...forecastPlan, rest: true })).seconds > result.seconds);
  await assert.rejects(run({ ...forecastPlan, kit: [compact, battery] }));
  assert.deepEqual(await r.send("read", 1), initial);
  await r.send("join", 2, { name: "Ben", plan: forecastPlan });
  const own = await r.send("read", 2);
  await run({ ...forecastPlan, lampMode: 0 });
  assert.deepEqual(await r.send("read", 2), own);
  r.at(0);
  await assert.rejects(run(forecastPlan), /Départ/);
  r.at(43200);
  const { me } = await r.send("read", 2);
  assert.equal(me.state.time, result.seconds);
  assert.ok(me.state.impact.unlitS > 0);
});

test("forecast only uses the connected bib's verified ability and ignores the private weather seed", async t => {
  const run = async seed => {
    const r = await race(t, "realiste", ":memory:", "aneto", "aventure", "variable", seed);
    const draft = { plan: forecastPlan, ability, seed: 777, weather: "cold", commands: [] };
    const reference = await r.send("forecast", 2, draft);
    const personal = await r.send("forecast", 1, draft);
    assert.equal(reference.personal, false);
    assert.equal(personal.personal, true);
    assert.notEqual(personal.seconds, reference.seconds);
    assert.deepEqual(await r.send("forecast", 2, { plan: forecastPlan }), reference);
    return { personal, reference };
  };
  assert.deepEqual(await run(1), await run(5000));
});

test("forecast uses actual lamp markers and reports an interrupted route without a finish", async t => {
  const r = await race(t, "strategie", ":memory:", "aneto", "realiste", "cold");
  const run = draft => r.send("forecast", 1, { plan: draft });
  const missing = await run({ ...forecastPlan, kit: [compact] });
  assert.deepEqual(missing, { status: "blocked", personal: false });
  const timeline = { ...forecastPlan.timeline, events: [{ m: 1000, kind: "lampOn" }, { m: 3000, kind: "lampOff" }] };
  const partial = await run({ ...forecastPlan, timeline });
  assert.equal(partial.status, "finished");
  assert.ok(partial.unplanned > 0 && partial.unplanned < partial.night);
});

test("forecast counts actual Paris daylight use before and after the night boundary", async t => {
  for (const [hour, expectedNight] of [[6, 1800], [19, null]]) {
    const start = Date.UTC(2026, 11, 17, hour - 1, 30);
    const store = races(":memory:", () => start - 60000);
    t.after(() => store.close());
    const { id } = await store.request({
      op: "create", start, route: "aneto", mode: "strategie", weather: "cold", eventMode: "realiste",
    }, "Ana");
    const result = await store.request({ op: "forecast", id, plan: forecastPlan }, "Ana");
    assert.equal(result.status, "finished");
    assert.equal(result.night, expectedNight ?? result.seconds - 1800);
    assert.equal(result.dayLit, result.seconds - result.night);
    assert.equal(result.unplanned, 0);
  }
});

test("a forecast beyond the race limit does not present 12 hours as a finish", async t => {
  const route = "parking-way-710998555--lac-way-333536057--boucle";
  let now = 0;
  const store = races(":memory:", () => now, undefined, () => 1);
  t.after(() => store.close());
  const { id } = await store.request({
    op: "create", start, route, mode: "strategie", weather: "storm", eventMode: "realiste",
  }, "Ana");
  const timeline = { efforts: [{ m: 0, pace: 30 }], events: [] };
  const draft = { ...forecastPlan, timeline };
  const predict = plan => store.request({ op: "forecast", id, plan }, "Ana");
  assert.deepEqual(await predict(draft),
    { status: "withdrawn", personal: false, withdrawal: "déficit hydrique persistant" });
  const kit = [...draft.kit, pick("forclaz-mt500-3l")];
  const events = Array.from({ length: 20 }, (_, i) => ({ m: 600 * (i + 1), kind: "drink" }));
  const supplied = { ...draft, kit, timeline: { ...timeline, events } };
  assert.deepEqual(await predict(supplied), { status: "limit", personal: false });
  await store.request({ op: "join", id, name: "Ana", plan: draft }, "Ana");
  await store.request({ op: "join", id, name: "Ben", plan: supplied }, "Ben");
  now = start + 43200 * 1000;
  const read = who => store.request({ op: "read", id }, who);
  const own = (await read("Ana")).me.state;
  assert.equal(own.withdrawal, "déficit hydrique persistant");
  assert.ok(own.time < 43200);
  const other = await read("Ben");
  const row = other.rows.find(p => p.name === "Ana");
  assert.equal(row.withdrawn, true);
  assert.equal(row.rank, null);
  assert.equal(row.status, "out");
  assert.ok(!JSON.stringify(other).includes(own.withdrawal));
});

test("the private finish compares the last saved preparation, ignoring drafts and later commands", async t => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "race-plan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await race(t, "strategie", pathJoin(dir, "db"), "aneto", "realiste", "storm", 2);
  await r.join(2);
  const efforts = [0, 1000, 5100].map(m => ({ m, pace: 75 }));
  const saved = { ...forecastPlan, timeline: { ...forecastPlan.timeline, efforts } };
  const expected = await r.send("forecast", 2, { plan: saved });
  await r.send("prepare", 2, { plan: saved, revision: 0, prediction: { seconds: 1 } });
  await r.send("forecast", 2, { plan: { ...forecastPlan, rest: true } });
  r.restart();
  r.at(600);
  const live = await r.send("act", 2, { action: "pace", value: 55, revision: 0 });
  assert.equal(live.me.state.comparison, undefined);
  r.at(601);
  await r.send("act", 2, { action: "food-maurten-gel-100", revision: 1 });
  r.at(43200);
  const { me, rows } = await r.send("read", 2);
  const { planned, actual } = me.state.comparison;
  assert.equal(planned.seconds, expected.seconds);
  for (const result of [planned, actual])
    assert.deepEqual(result.splits.map(s => s.m), [1000, 5100, courses.aneto.m]);
  assert.notEqual(planned.seconds, actual.seconds);
  assert.equal(actual.seconds, me.state.time);
  assert.equal(actual.unlitS, me.state.impact.unlitS);
  assert.equal(actual.stoppedS, me.state.impact.stoppedS);
  assert.equal(actual.chargePct, me.state.headlamp.percent);
  assert.equal(planned.gels, 0);
  assert.equal(actual.gels, 1);
  assert.equal(actual.energyPct, me.state.energy);
  assert.equal(actual.drunkMl, me.state.drunk);
  assert.equal(actual.carbsG, Math.round(me.state.eaten));
  assert.doesNotMatch(JSON.stringify(rows), /comparison|prediction|chargePct/);
  assert.doesNotMatch(JSON.stringify(await r.send("read")), /comparison|prediction|chargePct/);
  r.restart();
  assert.deepEqual((await r.send("read", 2)).me.state.comparison, me.state.comparison);
});

test("an unchanged plan uses the registered athlete, not the pre-entry reference", async t => {
  const r = await race(t, "realiste", ":memory:", "aneto", "realiste", "cold", 2);
  const draft = await r.send("forecast", 2, { plan: forecastPlan });
  await r.send("join", 2, { name: "Ben", plan: forecastPlan, consent: true }, { ...ability, vo2: 42 });
  const own = await r.send("forecast", 2, { plan: forecastPlan });
  assert.notEqual(own.seconds, draft.seconds);
  r.at(43200);
  const { planned, actual } = (await r.send("read", 2)).me.state.comparison;
  assert.equal(planned.seconds, own.seconds);
  assert.deepEqual(planned, actual);
});

test("legacy plans use course sectors and record the actual summit second privately", async t => {
  const r = await race(t);
  await r.join(2);
  r.at(600);
  await r.send("act", 2, { action: "pace", value: 42, revision: 0 });
  r.at(43200);
  const { me, sectors } = await r.send("read", 2);
  const { planned, actual } = me.state.comparison;
  for (const result of [planned, actual]) {
    assert.deepEqual(result.splits.map(s => s.m), sectors.map(s => s.end));
    assert.equal(result.splits.at(-1).at, result.seconds);
  }
  assert.equal(actual.splits.find(s => s.m === courses.aneto.summit).at, me.state.summit);
  assert.notDeepEqual(actual.splits, planned.splits);
  assert.doesNotMatch(JSON.stringify(await r.send("read")), /"splits"/);
});

test("cramp instructions are validated, private and excluded from forecasts", async t => {
  const r = await race(t, "strategie", ":memory:", "aneto", "aventure", "cold", 10);
  const save = crampPolicy => r.send("prepare", 1, { revision: 0, plan: { ...plan, crampPolicy } });
  await assert.rejects(save("steady"), /crampe/);
  const saved = await save("walk");
  assert.equal(saved.me.plan.crampPolicy, "walk");
  assert.equal(saved.crampDecisions, true);
  assert.doesNotMatch(JSON.stringify(await r.send("read")), /crampPolicy|seed/);
  const predict = crampPolicy => r.send("forecast", 1, { plan: { ...plan, crampPolicy } });
  assert.deepEqual(await predict("walk"), await predict("rest"));
  const off = await race(t);
  const old = await off.send("prepare", 1, { revision: 0, plan: { ...plan, crampPolicy: "walk" } });
  assert.equal(old.me.plan.crampPolicy, undefined);
  assert.equal(old.crampDecisions, undefined);
});

test("a cramp is private, replayable and respects decisions and changing targets", async t => {
  const dir = mkdtempSync(pathJoin(tmpdir(), "aneto-cramp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await race(t, "strategie", pathJoin(dir, "db"), "aneto", "aventure", "cold", 2);
  await r.join(2);
  const read = async time => {
    r.at(time);
    return (await r.send("read", 1)).me.state;
  };
  const act = (episode, choice, revision = 0) => r.send("act", 1, { revision, action: "cramp", episode, choice });
  assert.equal((await read(13991)).raceEvents.length, 0);
  const live = await read(13992);
  const event = live.raceEvents.find(e => e.cramp);
  assert.equal(event.cramp.deadline, 14112);
  assert.equal(live.paceCap, 40);
  assert.doesNotMatch(JSON.stringify(await r.send("read")), /"cramp"|crampPolicy|crampChoice|raceEvents|seed/i);
  await assert.rejects(act(event.id, "steady"), /crampe/);
  await assert.rejects(act(event.id + 1, "walk"), /crampe/);
  r.at(14000);
  const next = (await act(event.id, "walk")).me.state;
  assert.equal(next.paceCap, 20);
  assert.equal(next.raceEvents[0].cramp.decision.automatic, false);
  r.at(14001);
  await assert.rejects(act(event.id, "rest", 1), /crampe/);
  await r.send("act", 1, { revision: 1, action: "pace", value: 77 });
  const walking = await read(14040);
  assert.ok(walking.speed <= 7.2);
  r.restart();
  assert.deepEqual((await read(14040)).raceEvents, walking.raceEvents);
  const recovered = await read(14090);
  assert.equal(recovered.pace, 77);
  assert.equal(recovered.paceCap, undefined);
  assert.equal(recovered.raceEvents[0].end.at, 14090);
  assert.equal(recovered.impact.episodes[event.id].cappedS, 90);
  assert.equal(recovered.impact.episodes[event.id].pendingS, 8);
});

test("offline cramp rest takes 45 seconds exactly once and cannot be changed late", async t => {
  const r = await race(t, "strategie", ":memory:", "aneto", "aventure", "cold", 2);
  await r.join(2);
  await r.send("prepare", 1, { revision: 0, plan: { ...plan, crampPolicy: "rest" } });
  r.at(14112);
  const start = (await r.send("read", 1)).me.state;
  assert.equal(start.raceEvents[0].cramp.decision.automatic, true);
  assert.equal(start.stopEpisode, 1);
  await assert.rejects(r.send("act", 1, { revision: 0, action: "cramp", episode: 1, choice: "slow" }), /crampe/);
  r.at(14157);
  const end = (await r.send("read", 1)).me.state;
  assert.equal(end.m, start.m);
  assert.equal(end.impact.episodes[1].stoppedS, 45);
  assert.equal(end.raceEvents[0].end.at, 14157);
  assert.equal(end.stopEpisode, undefined);
});

test("live competition leaves a cramp open without choosing for the runner", async t => {
  const r = await race(t, "strategie", ":memory:", "aneto", "aventure", "cold", 2);
  await r.join(2);
  const saved = await r.send("prepare", 1, {
    revision: 0, plan: { ...plan, manualDecisions: true, crampPolicy: "rest" },
  });
  assert.equal(saved.me.plan.crampPolicy, undefined);
  r.at(14120);
  const { me } = await r.send("read", 1);
  const event = me.state.raceEvents.find(e => e.cramp);
  assert.deepEqual(event.cramp, { relapse: false, rules: saved.crampRules });
  assert.equal(me.state.paceCap, 40);
  const result = await r.send("act", 1, { revision: 0, action: "cramp", episode: event.id, choice: "slow" });
  assert.equal(result.me.state.paceCap, 45);
  assert.equal(result.me.state.raceEvents[0].cramp.decision.automatic, false);
});

test("an unanswered cramp closes on the replay clock, without a fabricated answer", async t => {
  const r = await race(t, "strategie", ":memory:", "aneto", "aventure", "cold", 2);
  await r.join(2);
  await r.send("prepare", 1, {
    revision: 0, plan: { ...plan, manualDecisions: true, crampRules: { pendingCap: 99 } },
  });
  r.at(14291);
  assert.equal((await r.send("read", 1)).me.state.paceCap, 40);
  r.at(14292);
  const state = (await r.send("read", 1)).me.state;
  const e = state.raceEvents[0];
  assert.equal(e.end.at, 14292);
  assert.equal(e.cramp.decision, undefined);
  assert.equal(state.paceCap, undefined);
  await assert.rejects(r.send("act", 1, { revision: 0, action: "cramp", episode: e.id, choice: "walk" }), /crampe/);
});

test("the organizer sets one immutable race clock without moving the real start", async t => {
  for (const mode of ["strategie", "realiste"]) {
    let reference;
    for (const scale of [1, 3, 6, 12, 60]) {
      const r = await race(t, mode, ":memory:", "aneto", "off", "storm", 1, scale);
      await r.join(2);
      r.at(-1);
      const waiting = await r.send("read", 1);
      assert.equal(waiting.phase, "waiting");
      assert.equal(waiting.start, start);
      assert.equal((await r.send("list", 3)).races[0].timeScale, scale);
      r.at(600 / scale);
      const state = await r.send("read", 2, { timeScale: 99 });
      const [card] = (await r.send("list", 2)).races;
      assert.equal(card.timeScale, scale);
      assert.equal(card.canResume, true);
      assert.equal(state.timeScale, scale);
      assert.equal(state.me.state.time, 600);
      assert.deepEqual(state.rows, reference ??= state.rows);
      r.at(43200 / scale);
      const end = await r.send("read", 3);
      assert.equal(end.phase, "finished");
      assert.ok(end.rows.every(row => row.trace?.length && row.time <= 43200));
    }
  }
});

test("race speed rejects unsupported values without coercion", async t => {
  const store = races(":memory:", () => 0);
  t.after(() => store.close());
  for (const timeScale of [0, -1, 2, 1.5, 61, "3", null, true, [6]]) {
    await assert.rejects(store.request({ op: "create", start, mode: "strategie", timeScale }, "a"), /Vitesse/);
  }
  assert.deepEqual((await store.request({ op: "list" }, "a")).races, []);
});

test("a manual weather response at ×60 survives restart in simulation seconds", async t => {
  const r = await weatherRace(t, "storm", "realiste", 60);
  await r.save({}, { manualDecisions: true });
  const rain = (await r.read(17)).raceEvents[0];
  assert.equal(rain.kind, "precipitation");
  r.restart();
  assert.deepEqual((await r.read(21.5)).raceEvents[0].weather, {});
  const changed = await r.answer(rain.id, "jacket");
  assert.deepEqual(changed.me.state.raceEvents[0].weather.decision,
    { at: 1290, choice: "jacket", automatic: false });
  r.restart();
  assert.equal((await r.read(22)).wearing, true);
});

test("multi-day circuits continue past the old deadlines with the initial pack replenished", async t => {
  const route = "parking-way-34983460--tour-pyrenees-330--boucle";
  const { course } = raceProfile(route);
  const { join, at, send } = await race(t, "strategie", ":memory:", route);
  await join(2);
  at(86401);
  const during = (await send("read", 1)).me.state;
  assert.equal(during.status, "running");
  assert.equal(during.time, 86401);
  assert.ok(during.drunk > 1000 && during.eaten > plan.gels * 25);
  at(150 * 3600);
  const final = await send("read", 1);
  assert.equal(final.phase, "finished");
  assert.equal(final.me.state.status, "finished");
  assert.equal(final.me.state.m, course.m);
  assert.equal(final.rows[0].time, final.rows[1].time);
});

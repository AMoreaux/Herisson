import test from "node:test";
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { raceJournal, raceJournalCache } from "./commentary.mjs";

const course = { aid: 100, summit: 240, m: 300 };
const runner = (trace, extra = {}) => ({
  owner: "private", commands: [{ action: "drink" }],
  state: {
    status: "running", m: trace.at(-1), time: (trace.length - 1) * 15, trace,
    bpm: 160, raceEvents: [{ kind: "digestion" }], ...extra,
  },
});

test("no start before the simulation, one collective start even at second zero", () => {
  assert.deepEqual(raceJournal([{}, {}]).feed, []);
  const { feed, personal } = raceJournal([runner([0]), runner([0])]);
  assert.deepEqual(feed.map(({ kind, at, m, bib }) => ({ kind, at, m, bib })), [
    { kind: "start", at: 0, m: 0, bib: 0 },
  ]);
  assert.deepEqual(personal, [[], []]);
});

test("the public stand event confirms a refill independently of other stops and keeps their details private", () => {
  const states = [
    { stop: 10, refill: true, cup: true, aidRefilled: false },
    { stop: 120, refill: true, rest: true, aidRefilled: false },
    { stop: 30, refill: true, cup: true, aidRefilled: true },
    { stop: 0, refill: true, aidRefilled: false },
    // Historical snapshots have no receipt. Preserve only unambiguous fills.
    { stop: 20, refill: true },
    { stop: 30, refill: true, banana: true },
    { stop: 10, refill: true, cup: true },
    { stop: 120, refill: true, rest: true },
    { stop: 10 },
  ];
  const players = states.map(s => runner([0, 100], { aid: 15, ...s }));
  const { feed } = raceJournal(players, [], course);
  const events = feed.filter(e => ["skip", "stop", "refill"].includes(e.kind));
  assert.deepEqual(events.map(e => e.kind), [
    "stop", "stop", "refill", "skip", "refill", "stop", "stop", "stop", "stop",
  ]);
  assert.ok(events.every(e => e.at === 15 && e.m === course.aid));
  assert.doesNotMatch(JSON.stringify(feed), /cup|rest|banana|aidRefilled/);
});

test("rank ties, pass direction, and the original leader survive reconstruction", () => {
  const traces = [[0, 40, 65, 90], [0, 34, 65, 100], [0, 30, 50, 80]];
  const journal = (n) => raceJournal(traces.map((t) => runner(t.slice(0, n))));
  const { feed, personal } = journal(4);
  assert.deepEqual(feed.filter((e) => e.kind === "leader").map((e) => [e.bib, e.other, e.at]), [
    [2, 1, 45], [1, undefined, 15],
  ]);
  assert.deepEqual(feed.filter((e) => e.kind === "pass").map((e) => [e.bib, e.other, e.at, e.m]), [
    [2, 1, 45, 100],
  ]);
  const ranks = (i) => personal[i].map((e) => [e.at, e.rank, e.previousRank]);
  assert.deepEqual(ranks(0), [[45, 2, 1], [15, 1, undefined]]);
  assert.deepEqual(ranks(1), [[30, 1, 2], [15, 2, undefined]]);
  assert.deepEqual(ranks(2), [[15, 3, undefined]]);
  const earlier = journal(3);
  assert.deepEqual(feed.filter((e) => e.at <= 30), earlier.feed);
  assert.deepEqual(personal.map((list) => list.filter((e) => e.at <= 30)), earlier.personal);
});

test("official gaps only appear once both runners crossed, with opposite signs and no private data", () => {
  const players = [
    runner([0, 90, 200], { aid: 16, stop: 30, refill: false, summit: 36, status: "finished", time: 44, m: 300 }),
    runner([0, 80, 175, 280], { aid: 19, stop: 0, summit: 40, status: "finished", time: 48, m: 300 }),
    runner([0, 55], { status: "out", time: 18, m: 66, blocked: "private" }),
  ];
  const cheers = Array.from({ length: 42 }, () => ({ at: 10, bib: 1, from: "Ana", sender: "private" }));
  const { feed, personal } = raceJournal(players, cheers, course);
  assert.equal(feed.filter((e) => e.kind === "cheer").length, 42);
  assert.equal(feed.at(-1).kind, "start");
  assert.deepEqual(feed.filter((e) => ["stop", "skip", "out", "summit", "finished"].includes(e.kind))
    .map((e) => [e.kind, e.at, e.m]), [
    ["finished", 48, 300], ["finished", 44, 300], ["summit", 40, 240],
    ["summit", 36, 240], ["skip", 19, 100], ["out", 18, 66], ["stop", 16, 100],
  ]);
  const gaps = (i) => personal[i].filter((e) => e.kind === "gap")
    .map((e) => [e.checkpoint, e.at, e.gapS, e.other]);
  assert.deepEqual(gaps(0), [["finish", 48, -4, 2], ["summit", 40, -4, 2], ["aid", 19, -3, 2]]);
  assert.deepEqual(gaps(1), [["finish", 48, 4, 1], ["summit", 40, 4, 1], ["aid", 19, 3, 1]]);
  assert.deepEqual(gaps(2), []);
  const all = [...feed, ...personal.flat()];
  assert.ok(all.every((e) => typeof e.id === "string" && e.id));
  assert.equal(new Set(all.map((e) => e.id)).size, all.length);
  assert.doesNotMatch(JSON.stringify(feed), /private|trace|digestion|bpm|sender|commands|gapS|previousRank/);
  personal.forEach((list, i) => assert.ok(list.every((e) => e.bib === i + 1)));
});

test("no pass against an eliminated bib and no fabricated winner at a tied finish", () => {
  const { feed, personal } = raceJournal([
    runner([0, 90], { status: "out", time: 18, m: 105 }),
    runner([0, 75, 135], { status: "finished", time: 41, m: 300 }),
    runner([0, 55, 120], { status: "finished", time: 41, m: 300 }),
  ], [], course);
  assert.ok(!feed.some((e) => e.kind === "pass"));
  assert.deepEqual(feed.filter((e) => e.kind === "leader").map((e) => e.bib), [2, 1]);
  assert.equal(personal[2].find((e) => e.kind === "rank").rank, 1);
  assert.equal(personal[2].find((e) => e.kind === "gap").gapS, 0);
});

test("the first finisher between samples takes the lead immediately", () => {
  const { feed, personal } = raceJournal([
    runner([0, 289], { status: "running", time: 22, m: 296 }),
    runner([0, 285], { status: "finished", time: 19, m: 300 }),
  ], [], course);
  assert.deepEqual(feed.filter((e) => e.kind === "leader").map((e) => [e.at, e.bib]), [[19, 2], [15, 1]]);
  assert.equal(personal[1][0].rank, 1);
  assert.ok(!personal[1].some((e) => e.kind === "gap"));
});

function observeIntervals(t) {
  const events = [];
  const record = value => events.push(value);
  const diagnostics = channel("aneto.journal");
  diagnostics.subscribe(record);
  t.after(() => diagnostics.unsubscribe(record));
  return events;
}

function compare(cache, players, { id = "a", version = 1, cheers = [] } = {}) {
  const result = cache.read({ id, players, cheers }, version, course);
  assert.deepEqual(result, raceJournal(players, cheers, course));
  return result;
}

test("warm reads process only new splits, with fresh actions, gaps and cheers", t => {
  const events = observeIntervals(t);
  const cache = raceJournalCache();
  const players = [runner([0, 40]), runner([0, 34])];
  const first = compare(cache, players);
  first.feed[0].bib = 99;
  first.personal[0][0].rank = 99;
  players[0].state.feed = [{ id: "water", kind: "drink", at: 15 }];
  const cheers = [{ at: 15, bib: 1, from: "Ana", sender: "secret" }];
  const current = compare(cache, players, { version: 2, cheers });
  assert.doesNotMatch(JSON.stringify([current.feed, current.personal[1]]), /secret|drink/);
  compare(cache, [runner([0, 40, 65]), runner([0, 34, 65])], { version: 2 });
  const result = compare(cache, [
    runner([0, 40, 65, 90], { aid: 46 }), runner([0, 34, 65, 100], { aid: 45 }),
  ], { version: 3 });
  assert.ok(result.feed.some(e => e.kind === "pass" && e.bib === 2));
  assert.deepEqual(events, [
    { reusedIntervals: 0, computedIntervals: 1 },
    { reusedIntervals: 1, computedIntervals: 0 },
    { reusedIntervals: 1, computedIntervals: 1 },
    { reusedIntervals: 2, computedIntervals: 1 },
  ]);
});

test("finish corrections, ties, withdrawals and incomplete traces match a full replay", () => {
  const cache = raceJournalCache();
  const one = runner([0, 90, 200], { status: "finished", time: 37, m: 300 });
  const two = runner([0, 95, 220]);
  const out = runner([0, 80], { status: "out", time: 18 });
  compare(cache, [one, two, out]);
  // The earlier unique winner now shares first place. A provisional leader
  // or final rank must never be used as the next sample's starting point.
  const tie = runner([0, 95, 220], { status: "finished", time: 37, m: 300 });
  compare(cache, [one, tie, out], { version: 2 });
  compare(cache, [one, runner([0, 95, 220, 279]), out], { version: 2 });
  compare(cache, [one, runner([0, 95, 220, 279], { status: "out", time: 45 }), out], { version: 2 });
  compare(cache, [one, two, runner([0, 80, 250])], { version: 3 });
  compare(cache, [one, runner([0, 95, 220, 279]), runner([0, 80, 250])], { version: 4 });
  compare(cache, [one, runner([0, 95, 220, 279]), runner([0, 80, 250, 299])], { version: 5 });
});

test("a conflicting command, an older tick or a clock rewind cannot reuse a divergent prefix", t => {
  const events = observeIntervals(t);
  const cache = raceJournalCache();
  const players = [runner([0, 50, 80]), runner([0, 45, 98])];
  compare(cache, players, { version: 4 });
  players[0].state.trace[1] = 39;
  compare(cache, players, { version: 4 });
  assert.equal(events.at(-1).reusedIntervals, 0);
  compare(cache, [runner([0, 10]), runner([0, 24])], { version: 3 });
  compare(cache, players, { version: 5 });
  assert.equal(events.at(-1).reusedIntervals, 2);
  compare(cache, [runner([0, 50]), runner([0, 45])], { version: 5 });
  compare(cache, [runner([0, 50]), runner([0, 45]), runner([0, 55])], { version: 6 });
  compare(cache, [{}, {}], { version: 6 });
});

test("room count, total trace samples and position events bound local reuse", t => {
  const events = observeIntervals(t);
  const players = [runner([0, 40]), runner([0, 34])];
  for (const limits of [{ maxRooms: 2 }, { maxSamples: 8 }, { maxEvents: 6 }]) {
    const cache = raceJournalCache(limits);
    for (const id of ["a", "b", "a", "c", "a", "b"]) compare(cache, players, { id });
    assert.deepEqual(events.slice(-6).map(e => e.reusedIntervals), [0, 0, 1, 0, 1, 0]);
    cache.forget("b");
    compare(cache, players, { id: "b" });
    assert.equal(events.at(-1).reusedIntervals, 0);
    cache.clear();
    compare(cache, players, { id: "b" });
    assert.equal(events.at(-1).reusedIntervals, 0);
  }
  const tiny = raceJournalCache({ maxEvents: 2 });
  compare(tiny, players);
  compare(tiny, players);
  assert.equal(events.at(-1).reusedIntervals, 0);
});

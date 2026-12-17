import test from "node:test";
import assert from "node:assert/strict";
import { raceJournal } from "./commentary.mjs";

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

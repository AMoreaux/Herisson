// Run from the repository root after cargo build --release --bin aneto.
// Compare identical seeds and replay each choice one second after the incident.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { races } from "../../server/races.mjs";
import { raceProfile } from "../../server/sectors.mjs";

const store = races(":memory:", () => 0);
const { injuryRules } = await store.request({
  op: "create", route: "aneto", weather: "storm", start: 200000, mode: "strategie", eventMode: "aventure",
}, "host").finally(() => store.close());
assert.ok(injuryRules);

function simulate(requests, profile) {
  if (!requests.length) return [];
  const input = requests.map((r, i) => JSON.stringify(i ? r : { ...r, profile })).join("\n") + "\n";
  const output = execFileSync("target/release/aneto", [], { input, encoding: "utf8", maxBuffer: 32e6 });
  const results = output.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(results.length, requests.length);
  assert.ok(results.every(s => s.status === "finished" && !s.error));
  return results;
}

function sample({ route, weather, night, mode, climb, descent }, rules) {
  const { course, rows } = raceProfile(route);
  const evolving = weather === "storm";
  const plan = {
    flasks: 2, gels: 6, poles: false, jacket: true, refill: true, climb, descent,
    injuryPolicy: "slow", digestPolicy: "slow",
    weatherPolicy: evolving ? { rain: "continue", gust: "continue" } : undefined,
  };
  const races = Array.from({ length: 120 }, (_, i) => ({
    entry: {
      id: String(i), route, weather, evolving, aid: course.aid, summit: course.summit,
      dark: night ? [[0, 22000]] : [], plan,
      eventConfig: { mode, bib: 1, seed: i + 1, injuryRules: rules },
    },
    elapsed: 43200, commands: [],
  }));
  const cases = new Map();
  simulate(races, rows).forEach((state, i) => {
    const event = state.raceEvents.find(e => e.injury);
    if (!event) return;
    const key = [i, event.kind, event.start.at, event.start.m].join("/");
    cases.set(key, { event, request: races[i] });
  });
  return cases;
}

function compare(cases, route) {
  const choices = ["slow", "steady", "rest"];
  const requests = [];
  for (const { event, request } of cases.values()) {
    for (const injuryChoice of choices) {
      const command = { action: "injury", episode: event.id, at: event.start.at + 1, injuryChoice, value: 0 };
      requests.push({ ...request, commands: [command] });
    }
  }
  const results = simulate(requests, raceProfile(route).rows);
  const winners = new Map();
  let i = 0;
  for (const [key, { event }] of cases) {
    const times = choices.map(choice => {
      const state = results[i++];
      const actual = state.raceEvents.find(e => e.injury);
      assert.equal(actual.kind, event.kind);
      assert.deepEqual(actual.start, event.start);
      assert.equal(actual.injury.decision.choice, choice);
      assert.equal(actual.injury.decision.automatic, false);
      return state.time;
    });
    const first = choices.filter((_, n) => times[n] === Math.min(...times));
    winners.set(key, first.length === 1 ? first[0] : "tie");
  }
  return winners;
}

function counts(winners, filter) {
  const total = { slow: 0, steady: 0, rest: 0, tie: 0 };
  for (const [key, choice] of winners) if (!filter || filter.has(key)) total[choice]++;
  return total;
}

// Keep the injury comparison above unchanged, including its legacy seeds.
// Use the manual competition rules for the four paired cramp responses.
function compareCramps(mode) {
  const { course, rows } = raceProfile("aneto");
  const plan = {
    flasks: 2, gels: 6, climb: 62, descent: 68, poles: false, jacket: true, refill: true, fuel: 50,
    manualDecisions: true, injuryPolicy: "slow", digestPolicy: "slow", crampPolicy: "slow",
  };
  const races = Array.from({ length: 120 }, (_, i) => ({
    entry: {
      id: String(i), route: "aneto", weather: "cold", aid: course.aid, summit: course.summit, dark: [], plan,
      eventConfig: { mode, bib: 1, seed: i + 1, injuryRules },
    },
    elapsed: 43200, commands: [],
  }));
  const cases = simulate(races, rows).flatMap((state, i) => {
    const event = state.raceEvents.find(e => e.cramp);
    return event ? [{ event, request: races[i] }] : [];
  });
  assert.ok(cases.length > 0);
  const choices = ["slow", "walk", "rest", "continue"];
  const replay = cases.flatMap(({ request, event }) => choices.map(crampChoice => ({
    ...request, commands: [{ action: "cramp", at: event.start.at + 1, episode: event.id, crampChoice, value: 0 }],
  })));
  const relapses = { slow: 0, walk: 0, rest: 0, continue: 0 };
  simulate(replay, rows).forEach((state, i) => {
    const choice = choices[i % choices.length];
    const { event } = cases[Math.floor(i / choices.length)];
    const incidents = state.raceEvents.filter(e => e.cramp);
    const [first, second] = incidents;
    assert.deepEqual(first.start, event.start);
    assert.equal(first.cramp.decision.choice, choice);
    assert.equal(first.cramp.decision.automatic, false);
    assert.ok(incidents.length <= 2);
    if (second) {
      assert.ok(second.cramp.relapse && second.start.at >= first.end.at + 600);
      relapses[choice]++;
    }
  });
  console.log({ mode, races: races.length, cramps: cases.length, replays: replay.length, relapses });
}

if (process.argv.includes("--cramps")) {
  for (const mode of ["realiste", "aventure"]) compareCramps(mode);
  process.exit(0);
}

for (const [climb, descent] of [[55, 55], [62, 68], [75, 85]]) {
  const config = { route: "aneto", weather: "storm", night: true, mode: "aventure", climb, descent };
  const old = compare(sample(config), config.route);
  const current = compare(sample(config, injuryRules), config.route);
  console.log({ climb, descent, legacy: counts(old), current: counts(current),
    pairedLegacy: counts(old, current), pairedCurrent: counts(current, old) });
}

for (const [route, weather, night] of [["aneto", "storm", true], ["aneto", "storm", false], ["paderna", "cold", false]]) {
  for (const mode of ["realiste", "aventure"]) {
    const config = { route, weather, night, mode, climb: 62, descent: 68 };
    const legacy = sample(config);
    const current = sample(config, injuryRules);
    console.log({ route, weather, night, mode, legacy: legacy.size, current: current.size });
  }
}

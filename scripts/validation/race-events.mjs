// Run from the repository root after cargo build --release --bin aneto.
// Compare identical seeds and replay each choice one second after the incident.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { races } from "../../server/races.mjs";
import { raceProfile } from "../../server/sectors.mjs";

const store = races(":memory:", () => 0);
const { injuryRules, crampRules } = await store.request({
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
function compareCramps(mode, route, climb, descent) {
  const { course, rows } = raceProfile(route);
  const plan = {
    flasks: 2, gels: 6, climb, descent, poles: false, jacket: true, refill: true, fuel: 50,
    manualDecisions: true, injuryPolicy: "slow", digestPolicy: "slow", crampPolicy: "slow",
  };
  const races = Array.from({ length: 120 }, (_, i) => ({
    entry: {
      id: String(i), route, weather: "cold", aid: course.aid, summit: course.summit, dark: [], plan,
      eventConfig: { mode, bib: 1, seed: i + 1, injuryRules, crampRules },
    },
    elapsed: 43200, commands: [],
  }));
  const cases = simulate(races, rows).flatMap((state, i) => {
    const event = state.raceEvents.find(e => e.cramp);
    if (!event) return [];
    assert.deepEqual(event.cramp.rules, crampRules);
    assert.ok(!event.cramp.decision);
    return [{ event, request: races[i], unanswered: state.time }];
  });
  assert.ok(cases.length > 0);
  const choices = ["slow", "walk", "rest", "continue"];
  const respond = (request, event, crampChoice) => ({
    ...request, commands: [...request.commands, {
      action: "cramp", at: event.start.at + 1, episode: event.id, crampChoice, value: 0,
    }],
  });
  const replay = cases.flatMap(({ request, event }) => choices.map(c => respond(request, event, c)));
  const results = simulate(replay, rows);
  const relapses = { slow: 0, walk: 0, rest: 0, continue: 0 };
  const repeat = [];
  results.forEach((state, i) => {
    const choice = choices[i % choices.length];
    const { event } = cases[Math.floor(i / choices.length)];
    const incidents = state.raceEvents.filter(e => e.cramp);
    const [first, second] = incidents;
    assert.deepEqual(first.start, event.start);
    assert.equal(first.cramp.decision.choice, choice);
    assert.equal(first.cramp.decision.automatic, false);
    assert.ok(incidents.length <= 2);
    if (!second) return;
    assert.ok(second.cramp.relapse && second.start.at >= first.end.at + 600);
    relapses[choice]++;
    if (second.start.at + 1 < state.time) repeat.push({ i, request: respond(replay[i], second, choice) });
  });
  // Repeat the same choice at relapse. A player who answers once should
  // not be compared to one who ignores the next prompt.
  simulate(repeat.map(r => r.request), rows).forEach((state, n) => {
    const { i } = repeat[n];
    const second = state.raceEvents.filter(e => e.cramp)[1];
    assert.equal(second.cramp.decision.choice, choices[i % choices.length]);
    results[i] = state;
  });
  const best = { slow: 0, walk: 0, rest: 0, continue: 0, tie: 0 };
  let unansweredBest = 0;
  cases.forEach(({ unanswered }, i) => {
    const times = choices.map((_, j) => results[i * choices.length + j].time);
    const fastest = Math.min(...times);
    const winners = choices.filter((_, j) => times[j] === fastest);
    best[winners.length === 1 ? winners[0] : "tie"]++;
    if (unanswered <= fastest) unansweredBest++;
  });
  console.log(JSON.stringify({ route, climb, descent, mode, races: races.length, cramps: cases.length, relapses, best, unansweredBest }));
}

if (process.argv.includes("--cramps")) {
  assert.ok(crampRules);
  for (const [route, climb, descent] of [["aneto", 55, 55], ["aneto", 62, 68], ["aneto", 75, 85], ["paderna", 62, 68]]) {
    for (const mode of ["realiste", "aventure"]) compareCramps(mode, route, climb, descent);
  }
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

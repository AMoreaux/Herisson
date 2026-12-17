// Run after cargo build --locked --release --bin aneto. Compare identical
// packs in each pair. A change in the finishing time includes the stop.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { kitFields, kitIssue, products, rainShell } from "../../crates/pyren3d-viewer/race-catalog.js";
import { raceProfile } from "../../server/sectors.mjs";
import { races } from "../../server/races.mjs";

const store = races(":memory:", () => 0);
const { injuryRules } = await store.request({
  op: "create", route: "aneto", weather: "storm", start: 200000, mode: "strategie", eventMode: "realiste",
}, "host").finally(() => store.close());
assert.ok(injuryRules);

function compare(route, item, weather) {
  const { course, rows } = raceProfile(route);
  const kit = [{ id: "maurten-gel-100", qty: 6 }, { id: "salomon-soft-flask-500-42", qty: 2 },
    { id: item.id, qty: 1 }];
  if (route === "aneto" || weather === "cold") kit.push({ id: "petzl-vasak-leverlock-fil", qty: 1 }, { id: "petzl-gully-45-panne", qty: 1 });
  assert.ok(!kitIssue(kit));
  const pack = kitFields(kit);
  const wet = weather === "storm";
  const shell = rainShell(pack, true);
  // Dry weather has no rain prompt. Windbreakers remain manual in all weathers.
  const cases = wet && shell ? ["packed", "legacy", "keep", "remove", "gusts"] : ["packed", "manual"];
  const requests = cases.map((name, i) => {
    // The fixed storm reaches the gust threshold at 5888 s. The last
    // strategy waits until that response deadline to put the shell on.
    const gusts = name === "gusts";
    const policy = { rain: shell && name !== "packed" && !gusts ? "jacket" : "continue", gust: "continue" };
    if (name !== "legacy") policy.clearing = name === "remove" || gusts ? "remove" : "continue";
    const plan = { ...pack, refill: true, climb: 62, descent: 68, injuryPolicy: "slow", digestPolicy: "slow",
      weatherPolicy: wet ? policy : undefined };
    const entry = { id: name, route, weather, evolving: wet, aid: course.aid, summit: course.summit, dark: [], plan,
      eventConfig: { mode: "realiste", bib: 1, seed: 2, injuryRules } };
    const at = gusts ? 6008 : wet ? 1115 : 1;
    const commands = name === "manual" || gusts ? [{ at, action: "jacket", value: 0 }] : [];
    return { entry, commands, elapsed: 43200, profile: i === 0 ? rows : undefined };
  });
  const input = requests.map(r => JSON.stringify(r)).join("\n") + "\n";
  const output = execFileSync("target/release/aneto", [], { input, encoding: "utf8", maxBuffer: 8e6 });
  const results = output.trim().split("\n").map(line => JSON.parse(line));
  assert.equal(results.length, cases.length);
  const summary = { route, weather, item: item.id };
  results.forEach((s, i) => {
    const name = cases[i];
    assert.equal(s.error, null);
    assert.equal(s.status, "finished", [route, weather, item.id, name, s.blocked].join(" "));
    assert.ok(!s.raceEvents.some(e => e.injury || e.digestion), "Confounding incident");
    if (wet) assert.ok(s.raceEvents.some(e => e.kind === "storm"), "Expected strong gusts");
    const clearing = s.raceEvents.find(e => e.kind === "clearing");
    if (name === "legacy" || name === "packed" || name === "manual") assert.ok(!clearing);
    if (name === "gusts") assert.equal(s.raceEvents.find(e => e.kind === "storm").weather.deadline, 6008);
    if (name === "remove" || name === "keep" || name === "gusts") {
      const expected = s.raceEvents.some(e => e.kind === "precipitation" && e.end && !e.truncated);
      assert.equal(!!clearing, expected);
      if (clearing) assert.equal(clearing.weather.decision.choice, name === "keep" ? "continue" : "remove");
    }
    summary[name] = i ? s.time - results[0].time : s.time;
  });
  return summary;
}

for (const weather of ["cold", "heat", "storm"]) {
  const garments = products.filter(p => p.vetement?.couche === "externe");
  console.table(["aneto", "paderna"].flatMap(route => garments.map(item => compare(route, item, weather))));
}

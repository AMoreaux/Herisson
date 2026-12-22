import { weatherRecap } from "./race-weather.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lampRecap, lampStatus } from "./race-light.js";
import { buildPlan } from "./competition.js";
import { decisionTarget } from "./race-alerts.js";
import { decisionMarkup, digestiveRecap, injuryRecap, remaining, updateDeadline } from "./race-decisions.js";

const event = {
  id: 3, start: { at: 240, m: 1250 },
  digestion: { fallback: "hold", deadline: 360, skipped: 0 },
};

test("decision links target just one episode, with no action from an alert", () => {
  assert.equal(decisionTarget("decision3"), '[data-decision="3"]');
  assert.equal(decisionTarget("decision3]"), undefined);
  assert.equal(decisionMarkup([]), "");
  const html = decisionMarkup([event]);
  assert.match(html, /Nausées/);
  assert.match(html, /data-decision="3"/);
  assert.equal(html.match(/data-choice=/g).length, 4);
  assert.equal(remaining(360, 295), "1 min 05 s");
  assert.equal(remaining(360, 361), "0 s");
  assert.equal(decisionMarkup([{ ...event, end: { at: 290 } }]), "");
});

test("a confirmed choice replaces the prompt and the private recap includes missed food", () => {
  const resolved = { ...event, digestion: {
    ...event.digestion, decision: { at: 360, choice: "hold", automatic: true }, skipped: 2, vomited: true,
  }};
  const html = decisionMarkup([resolved]);
  assert.doesNotMatch(html, /data-choice=/);
  assert.match(html, /automatique/i);
  assert.match(html, /2 prises ignorées/);
  const recap = digestiveRecap([resolved]);
  assert.match(recap, /1,25 km/);
  assert.match(recap, /vomissement/i);
  assert.match(recap, /2 prises ignorées/);
  assert.equal(digestiveRecap([{ kind: "precipitation" }]), "");
});

test("lamp warnings lead to the private controls and the recap distinguishes swaps from outages", () => {
  assert.equal(decisionTarget("lamp4"), "[data-light]");
  assert.equal(decisionTarget("lamp4]"), undefined);
  assert.equal(lampRecap([event]), "");
  const start = { at: 2880, m: 1250 };
  const full = { start, headlamp: { swapAt: 2881, automatic: false }, end: { at: 2911 } };
  assert.match(lampRecap([full]), /manuel/);
  assert.doesNotMatch(lampRecap([full]), /Panne/);
  assert.match(lampRecap([{ start, headlamp: { emptyAt: 3600 } }]), /Panne/);
  assert.match(lampStatus({ percent: 10, remainingS: 360, spares: 2 }), /6 min/);
  assert.match(lampStatus({ swappingS: 16 }), /16 s/);
});

const rain = {
  id: 7, kind: "precipitation", start: { at: 995, m: 625 },
  weather: { deadline: 1115, fallback: "continue" },
};
const wind = {
  id: 8, kind: "storm", start: { at: 5888, m: 3200 },
  weather: { deadline: 6008, fallback: "slow", peakGustKmh: 31 },
};

test("weather responses reflect the actual pack and do not replace a digestive prompt", () => {
  const html = decisionMarkup([event, rain], { jacket: true });
  assert.match(html, /data-decision="3"/);
  assert.match(html, /data-decision="7"/);
  assert.match(html, /data-race-act="weather".*data-choice="jacket"/);
  assert.doesNotMatch(decisionMarkup([rain], { jacket: false }), /data-choice="jacket"/);
  assert.doesNotMatch(decisionMarkup([rain], { jacket: true, wearing: true }), /data-choice="jacket"/);
  assert.match(decisionMarkup([wind]), /Rafales/);
  assert.match(decisionMarkup([wind]), /data-choice="rest"/);
  assert.doesNotMatch(decisionMarkup([wind]), /data-choice="jacket"/);
  assert.equal(decisionMarkup([{ ...rain, end: { at: 1010 } }]), "");
});

test("weather recap keeps earlier automatic responses", () => {
  const answer = { choice: "slow", at: 6008, automatic: true };
  const answered = { ...wind, weather: { ...wind.weather, decision: answer } };
  assert.doesNotMatch(decisionMarkup([answered]), /data-choice/);
  assert.match(weatherRecap([answered]), /50 %/);
  assert.match(weatherRecap([answered]), /automatique/);
  assert.equal(weatherRecap([event]), "");
});

test("a private injury can be answered alongside another pending decision", () => {
  const injury = { id: 9, kind: "fall", start: { at: 4000, m: 3445 },
    injury: { deadline: 4120, fallback: "slow" } };
  const markup = decisionMarkup([rain, event, injury]);
  assert.match(markup, /Chute/);
  assert.match(markup, /data-race-act="injury" data-episode="9" data-choice="rest"/);
  assert.equal(markup.match(/data-deadline=/g).length, 3);
  injury.injury.decision = { at: 4010, choice: "slow", automatic: false, until: 4490 };
  assert.doesNotMatch(decisionMarkup([injury]), /data-choice/);
  assert.match(decisionMarkup([injury]), /45 %/);
  injury.end = { at: 4490, m: 3700 };
  assert.equal(decisionMarkup([injury]), "");
});

test("the pending panel shows the effective cap during a gust", () => {
  const event = { id: 3, kind: "fall", start: { at: 4000, m: 3121 },
    injury: { deadline: 4120, fallback: "steady" } };
  assert.match(decisionMarkup([event], { paceCap: 50 }), /Effort limité à 50 % en attendant/);
});

test("injury choices reflect the race settings and preserve legacy labels", () => {
  const injury = { deadline: 4200, fallback: "rest" };
  const event = { id: 8, kind: "blister", start: { at: 4080, m: 4800 }, injury };
  assert.match(decisionMarkup([event]), /S’arrêter 2 min/);
  injury.options = { slow: { cap: 44, seconds: 240 }, steady: { cap: 52, seconds: 720 }, restSeconds: 35 };
  const html = decisionMarkup([event]);
  assert.match(html, /44 % pendant 4 min/);
  assert.match(html, /52 % pendant 12 min/);
  assert.match(html, /35 s/);
  assert.doesNotMatch(html, /25 min|S’arrêter 2 min/);
});

test("the recap uses the original injury settings", () => {
  const rules = {
    fall: { slow: { cap: 42, seconds: 360 }, steady: { cap: 52, seconds: 1080 }, restSeconds: 50 },
    blister: { slow: { cap: 45, seconds: 240 }, steady: { cap: 51, seconds: 720 }, restSeconds: 30 },
  };
  const event = { kind: "fall", start: { m: 5140 }, injury: {
    options: rules.fall, decision: { choice: "rest", automatic: true },
  } };
  assert.match(injuryRecap([event]), /automatique.*50 s/);
  assert.match(decisionMarkup([event]), /automatique.*50 s/);
  assert.match(decisionMarkup([{ ...event, injury: { options: rules.blister, fallback: "rest" }, kind: "blister" }]), /chaussure/);
});

test("clearing offers keep or remove during the race", () => {
  const e = { kind:"clearing", id:3, start:{at:11800,m:7200}, weather:{deadline:11920,fallback:"remove"} };
  const markup = decisionMarkup([e], { wearing:true });
  assert.match(markup,/Éclaircie/);
  assert.match(markup,/data-choice="remove"/);
  assert.doesNotMatch(markup,/data-choice="(jacket|slow)"/);
});

test("competition plans omit incident presets and live choices have no automatic countdown", () => {
  const values = new Map([
    ["digestPolicy", "rest"], ["injuryPolicy", "slow"], ["blisterPolicy", "steady"],
    ["rainPolicy", "jacket"], ["gustPolicy", "rest"], ["clearingPolicy", "remove"],
  ]);
  const plan = buildPlan(values);
  assert.equal(plan.manualDecisions, true);
  assert.deepEqual(plan, buildPlan(new Map()));
  assert.ok(!Object.keys(plan).some(k => k.endsWith("Policy")));
  const html = decisionMarkup([
    { ...event, digestion: {} }, { ...rain, weather: {} },
    { id: 8, start: event.start, kind: "blister", injury: {} },
  ]);
  for (const action of ["digestion", "weather", "injury"])
    assert.ok(html.includes('data-race-act="' + action + '"'));
  assert.doesNotMatch(html, /automatique|data-deadline|undefined/);
});

test("cramps offer four decisions and show recovery only after a response", () => {
  const cramp = { deadline: 4120, fallback: "walk" };
  const entry = { id: 9, kind: "cramp", start: { at: 4000, m: 3480 }, cramp };
  const html = decisionMarkup([entry]);
  assert.match(html, /Crampe musculaire/);
  assert.equal(html.match(/data-race-act="cramp" data-episode="9"/g)?.length, 4);
  assert.match(html, /Marcher.*1 min 30 s/);
  assert.equal(buildPlan(new Map([["crampPolicy", "walk"]])).crampPolicy, undefined);
  assert.doesNotMatch(decisionMarkup([{ ...entry, cramp: {} }]), /data-deadline|automatique/);
  cramp.decision = { at: 4020, choice: "rest", automatic: false, until: 4080 };
  assert.match(decisionMarkup([entry]), /Ton choix.*arrêter.*data-recovery="4080"/s);
  assert.doesNotMatch(decisionMarkup([entry]), /data-choice/);
  entry.end = { at: 4080 };
  assert.equal(decisionMarkup([entry]), "");
});

test("a cramp uses its saved limits and shows natural recovery only for manual plans", () => {
  const rules = { pendingCap: 40, recoverySeconds: 300, slowSeconds: 150, restSeconds: 45, continueCap: 50, continueSeconds: 300 };
  const entry = { id: 8, kind: "cramp", start: { at: 4000, m: 3480 }, cramp: { rules } };
  const markup = decisionMarkup([entry]);
  assert.match(markup, /40 %/);
  assert.match(markup, /data-recovery="4300"/);
  assert.match(markup, /Ralentir pendant 2 min 30 s/);
  assert.match(markup, /S’arrêter 45 s/);
  assert.match(markup, /Continuer pendant 5 min.*50 %/s);
  entry.cramp.deadline = 4120;
  entry.cramp.fallback = "rest";
  assert.doesNotMatch(decisionMarkup([entry]), /data-recovery/);
  entry.cramp.decision = { at: 4010, until: 4055, automatic: false, choice: "rest" };
  assert.match(decisionMarkup([entry]), /Ton choix · S’arrêter 45 s/);
});

test("simultaneous incidents name the controlling episode and link only outstanding choices", () => {
  const fall = { id: 21, kind: "fall", start: { at: 4000, m: 3300 },
    injury: { decision: { at: 4001, choice: "slow", until: 4481 } } };
  const lamp = { id: 22, kind: "headlamp", headlamp: { emptyAt: 4020 } };
  const cramp = { id: 23, kind: "cramp", start: { at: 4011, m: 3320 }, cramp: {} };
  const events = [fall, cramp, lamp, event];
  const state = { paceCapEpisode: 21, paceCap: 45 };
  const html = decisionMarkup(events, state);
  assert.match(html, /Chute légère · effort limité à 45 %/);
  assert.match(html, /2 décisions en attente/);
  assert.match(html, /data-jump-incident="light">Frontale déchargée/);
  assert.match(html, /data-jump-incident="23"/);
  assert.doesNotMatch(html, /data-jump-incident="21"/);
  assert.ok(html.indexOf('data-decision="3"') < html.indexOf('data-decision="23"'));
  assert.ok(html.indexOf('data-decision="23"') < html.indexOf('data-recovery="4481"'));
  const stopped = decisionMarkup(events, { ...state, stopEpisode: 23 });
  assert.match(stopped, /Crampe musculaire · arrêt en cours/);
  assert.doesNotMatch(stopped, /effort limité à 45 % en attendant/i);
  lamp.headlamp.swapAt = 4030;
  assert.doesNotMatch(decisionMarkup(events, state), /data-jump-incident="light"/);
});

test("the lamp is still reachable when the only other incident is recovering", () => {
  const fall = { id: 2, kind: "fall", start: { at: 4000, m: 3300 },
    injury: { decision: { at: 4001, choice: "slow", until: 4481 } } };
  const lamp = { id: 3, kind: "headlamp", headlamp: {} };
  const state = { paceCapEpisode: 2, paceCap: 45 };
  const html = decisionMarkup([lamp, fall], state);
  assert.match(html, /data-jump-incident="light">Charge faible/);
  assert.doesNotMatch(html, /décision en attente/);
});

test("accelerated countdowns show real seconds and close at the simulated deadline", () => {
  const choice = {};
  const timer = { dataset: { deadline: 120 }, closest: () => ({ querySelectorAll: () => [choice] }) };
  const rest = { dataset: { recovery: 240 } };
  const root = { querySelectorAll: selector => selector === "[data-recovery]" ? [rest] : [timer] };
  updateDeadline(root, 61, 60);
  assert.equal(timer.textContent, "1 s (réel)");
  assert.equal(rest.textContent, "3 s (réel)");
  assert.equal(choice.disabled, false);
  updateDeadline(root, 120, 60);
  assert.equal(choice.disabled, true);
});

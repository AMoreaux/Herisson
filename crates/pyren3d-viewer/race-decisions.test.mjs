import { weatherRecap, weatherPolicyMarkup } from "./race-weather.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lampRecap, lampStatus } from "./race-light.js";
import { buildPlan } from "./competition.js";
import { decisionTarget } from "./race-alerts.js";
import { decisionMarkup, digestiveRecap, injuryPolicyMarkup, injuryRecap, policyMarkup, remaining } from "./race-decisions.js";

const event = {
  id: 3, start: { at: 240, m: 1250 },
  digestion: { fallback: "hold", deadline: 360, skipped: 0 },
};

test("preparation saves only an explicit digestive policy and offers all four responses", () => {
  assert.equal(buildPlan(new Map()).digestPolicy, undefined);
  assert.equal(buildPlan(new Map([["digestPolicy", "rest"]])).digestPolicy, "rest");
  assert.match(policyMarkup("rest"), /value="rest" selected/);
  assert.match(policyMarkup(), /value="slow" selected/);
  assert.equal(policyMarkup("rest").match(/<option/g).length, 4);
});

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

test("weather plans and recap keep rain, gusts and their separate responses", () => {
  const policy = { rain: "jacket", gust: "rest" };
  assert.deepEqual(buildPlan(new Map([["rainPolicy", "jacket"], ["gustPolicy", "rest"]])).weatherPolicy, policy);
  assert.equal(buildPlan(new Map()).weatherPolicy, undefined);
  const html = weatherPolicyMarkup(policy, true);
  assert.match(html, /value="jacket" selected/);
  assert.match(html, /value="rest" selected/);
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
  assert.equal(buildPlan(new Map([["injuryPolicy", "steady"]])).injuryPolicy, "steady");
  assert.equal(buildPlan(new Map()).injuryPolicy, undefined);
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
  const plan = buildPlan(new Map([["injuryPolicy", "slow"], ["blisterPolicy", "rest"]]));
  assert.equal(plan.injuryPolicy, "slow");
  assert.equal(plan.blisterPolicy, "rest");
});

test("preparation separates automatic responses and the recap uses the original settings", () => {
  const rules = {
    fall: { slow: { cap: 42, seconds: 360 }, steady: { cap: 52, seconds: 1080 }, restSeconds: 50 },
    blister: { slow: { cap: 45, seconds: 240 }, steady: { cap: 51, seconds: 720 }, restSeconds: 30 },
  };
  const form = injuryPolicyMarkup("steady", rules, "rest");
  assert.match(form, /value="steady" selected>Limiter l’effort à 52 % pendant 18 min/);
  assert.match(form, /value="rest" selected>S’arrêter 30 s/);
  assert.doesNotMatch(injuryPolicyMarkup(), /blisterPolicy/);
  const event = { kind: "fall", start: { m: 5140 }, injury: {
    options: rules.fall, decision: { choice: "rest", automatic: true },
  } };
  assert.match(injuryRecap([event]), /automatique.*50 s/);
  assert.match(decisionMarkup([event]), /automatique.*50 s/);
  assert.match(decisionMarkup([{ ...event, injury: { options: rules.blister, fallback: "rest" }, kind: "blister" }]), /chaussure/);
});

test("clearing offers keep or remove and preserves the chosen fallback", () => {
  const e = { kind:"clearing", id:3, start:{at:11800,m:7200}, weather:{deadline:11920,fallback:"remove"} };
  const markup = decisionMarkup([e], { wearing:true });
  assert.match(markup,/Éclaircie/);
  assert.match(markup,/data-choice="remove"/);
  assert.doesNotMatch(markup,/data-choice="(jacket|slow)"/);
  assert.equal(buildPlan(new Map([["rainPolicy","jacket"],["gustPolicy","slow"],
    ["clearingPolicy","remove"]])).weatherPolicy.clearing, "remove");
  assert.match(weatherPolicyMarkup({clearing:"remove"}, true, true), /value="remove" selected/);
  assert.doesNotMatch(weatherPolicyMarkup({}, true), /clearingPolicy/);
  assert.match(weatherPolicyMarkup({}, false, true), /name="clearingPolicy" disabled/);
});

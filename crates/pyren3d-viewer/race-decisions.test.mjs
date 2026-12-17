import { test } from "node:test";
import assert from "node:assert/strict";
import { lampRecap, lampStatus } from "./race-light.js";
import { buildPlan } from "./competition.js";
import { decisionTarget } from "./race-alerts.js";
import { decisionMarkup, digestiveRecap, policyMarkup, remaining } from "./race-decisions.js";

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

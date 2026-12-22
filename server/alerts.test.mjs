import test from "node:test";
import assert from "node:assert/strict";
import { alerts, alertsDue, validSubscription } from "./alerts.mjs";
const subscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/testing",
  keys: { auth: "b".repeat(22), p256dh: "c".repeat(87) },
};
const race = () => ({
  id: "a".repeat(32),
  start: Date.now(),
  phase: "live",
  rows: [{ me: true, bib: 1 }],
  me: {
    state: {
      status: "running",
      m: 3200,
      speed: 6,
      energy: 17,
      reserve: 35,
      weather: { rain: 1 },
      time: 3600,
    },
  },
  feed: [],
});
test("private alerts are opt-in, deduplicated and stop after disabling", async (t) => {
  const r = race(),
    sent = [];
  const service = alerts(
    ":memory:",
    { request: async () => r, readForOwner: async () => r },
    async (_, payload) => sent.push(JSON.parse(payload)),
  );
  t.after(() => service.close());
  const handle = (level) => service.handle({ id: r.id, op: "alerts", level, subscription }, "account");
  await service.tick();
  assert.equal(sent.length, 0);
  await handle("key");
  await service.tick();
  await handle("key");
  await service.tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Ravito/);
  assert.deepEqual(Object.keys(sent[0]), ["id", "text", "key", "mobile"]);
  assert.equal(sent[0].mobile, false);
  await handle("off");
  r.me.state.status = "finished";
  await service.tick();
  assert.equal(sent.length, 1);
  r.me = undefined;
  await assert.rejects(handle("key"), /Dossard/);
});
test("only supported push endpoints and keys are accepted", () => {
  assert.ok(validSubscription(subscription));
  for (const endpoint of [
    "http://web.push.apple.com/test",
    "https://127.0.0.1/test",
    "https://fcm.googleapis.com.example.org/test",
  ])
    assert.equal(validSubscription({ ...subscription, endpoint }), false);
  assert.equal(validSubscription({ ...subscription, keys: {} }), false);
});
test("fatigue, weather and overtakes require detailed alerts", () => {
  const r = race();
  r.feed = [{ at: 3570, kind: "pass", other: 1 }];
  assert.deepEqual(
    alertsDue(r, "key").map(([k]) => k),
    ["aid"],
  );
  assert.deepEqual(
    alertsDue(r, "all").map(([k]) => k),
    ["aid", "rain", "tired", "pass11"],
  );
});

test("silent never sends, and the summit is only announced during the transition", () => {
  const r = race();
  assert.deepEqual(alertsDue(r, "off"), []);
  Object.assign(r.me.state, { m: 5100, summit: 3550 });
  assert.deepEqual(
    alertsDue(r, "key").map(([k]) => k),
    ["summit"],
  );
  r.me.state.time += 120;
  assert.deepEqual(alertsDue(r, "key"), []);
  r.me.state.m = 9800;
  assert.deepEqual(
    alertsDue(r, "key").map(([k]) => k),
    ["last"],
  );
});

test("Paderna sends aid and final kilometre alerts at its own checkpoints", () => {
  const r = { ...race(), route: "paderna" };
  const keys = (m) => {
    r.me.state.m = m;
    return alertsDue(r, "key").map(([key]) => key);
  };
  assert.deepEqual(keys(3200), []);
  assert.deepEqual(keys(6200), ["aid"]);
  assert.deepEqual(keys(9702), []);
  assert.deepEqual(keys(10611), ["last"]);
});

test("the pending decision takes priority, stays discreet and expires", () => {
  const r = race();
  const d = { deadline: 3610 };
  const event = { id: 8, kind: "digestion", digestion: d };
  r.me.state.raceEvents = [event];
  for (const level of ["key", "all"]) {
    const [key, text] = alertsDue(r, level)[0];
    assert.equal(key, "decision8");
    assert.doesNotMatch(text, /digest|nausée|vomi/i);
  }
  assert.deepEqual(alertsDue(r, "off"), []);
  d.decision = { choice: "slow" };
  assert.equal(alertsDue(r, "key")[0][0], "aid");
  delete d.decision;
  event.end = { at: 3599 };
  assert.equal(alertsDue(r, "key")[0][0], "aid");
  delete event.end;
  r.me.state.time = d.deadline;
  assert.equal(alertsDue(r, "key")[0][0], "aid");
});

test("an open manual incident can notify without a fallback deadline", () => {
  const r = race();
  const event = { id: 8, weather: {} };
  r.me.state.raceEvents = [event];
  const [key, , ttl] = alertsDue(r, "key")[0];
  assert.equal(key, "decision8");
  assert.equal(ttl, 120);
  event.end = { at: 3599 };
  assert.ok(!alertsDue(r, "key").some(([name]) => name === key));
});

test("a cached frame cannot send an expired prompt and push TTL respects the remaining time", async (t) => {
  const r = race();
  r.now = r.start + 3600000;
  r.me.state.raceEvents = [{ id: 2, digestion: { deadline: 3606 } }];
  r.serverNow = r.now + 6000;
  assert.equal(alertsDue(r, "key")[0][0], "aid");
  r.serverNow = r.now + 2000;
  const sent = [];
  const service = alerts(":memory:", {
    request: async () => r, readForOwner: async () => r,
  }, async (_, payload, options) => sent.push([JSON.parse(payload).key, options.TTL]));
  t.after(() => service.close());
  await service.handle({ id: r.id, op: "alerts", level: "key", subscription }, "account");
  await service.tick();
  await service.tick();
  assert.deepEqual(sent, [["decision2", 4], ["aid", 90]]);
});

test("a private charge warning is keyed by episode and stops when the swap starts", () => {
  const r = race();
  r.me.state.raceEvents = [{ id: 4, headlamp: {} }];
  const warning = () => alertsDue(r, "key").find(([key]) => key === "lamp4");
  assert.ok(warning());
  assert.doesNotMatch(warning()[1], /piles|frontale|batterie|%/i);
  r.me.state.raceEvents[0].headlamp.swapAt = 3600;
  assert.equal(warning(), undefined);
});

test("weather and digestion have independent private alerts without duplicate rain pushes", () => {
  const r = race();
  r.weatherDecisions = true;
  const rain = { id: 4, weather: { deadline: 3650 } };
  r.me.state.raceEvents = [rain, { id: 5, digestion: { deadline: 3670 } }];
  const due = alertsDue(r, "all");
  assert.deepEqual(due.slice(0, 2).map(([key,, ttl]) => [key, ttl]), [["decision4", 50], ["decision5", 70]]);
  assert.ok(!due.some(([key]) => key === "rain"));
  rain.weather.decision = { choice: "jacket" };
  assert.equal(alertsDue(r, "key")[0][0], "decision5");
  r.serverNow = r.start + 3670000;
  assert.ok(!alertsDue(r, "all").some(([key]) => key.startsWith("decision")));
});

test("injury notifications hide the incident and expire with its prompt", () => {
  const r = race();
  const injury = { deadline: 3675, fallback: "slow" };
  r.me.state.raceEvents = [{ id: 6, kind: "blister", injury }];
  const active = () => alertsDue(r, "key").find(([key]) => key === "decision6");
  assert.equal(active()[2], 75);
  assert.doesNotMatch(active()[1], /ampoule|blessure|chute|slow|blister/i);
  injury.decision = { choice: "rest" };
  assert.equal(active(), undefined);
});

test("a cramp notification reveals neither the incident nor the offline response", () => {
  const r = race();
  const cramp = { deadline: 3650, fallback: "walk" };
  r.me.state.raceEvents = [{ id: 8, kind: "cramp", cramp }];
  const active = () => alertsDue(r, "key").find(([key]) => key === "decision8");
  assert.equal(active()[2], 50);
  assert.doesNotMatch(active()[1], /cramp|march|walk/i);
  cramp.decision = { choice: "walk" };
  assert.equal(active(), undefined);
});

test("accelerated alerts use wall-clock lead time, expiry and a shared race clock", () => {
  const r = { ...race(), timeScale: 60, phase: "waiting" };
  r.now = r.start - 601000;
  assert.deepEqual(alertsDue(r, "key"), []);
  r.now += 1000;
  assert.equal(alertsDue(r, "key")[0][0], "soon");
  r.phase = "live";
  r.serverNow = r.start + 61000;
  r.me.state.m = 1400;
  r.me.state.raceEvents = [{ id: 8, weather: { deadline: 3780 } }];
  const [decision, aid] = alertsDue(r, "key");
  assert.equal(decision[0], "decision8");
  assert.equal(decision[2], 2);
  assert.match(aid[1], /×60.*ravito/);
  assert.equal(aid[2], 20);
  r.serverNow += 2000;
  assert.equal(alertsDue(r, "key")[0][0], "aid");
  r.serverNow += 18000;
  assert.deepEqual(alertsDue(r, "key"), []);
});

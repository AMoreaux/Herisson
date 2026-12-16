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

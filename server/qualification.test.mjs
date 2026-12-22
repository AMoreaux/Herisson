import test from "node:test";
import assert from "node:assert/strict";
import { qualifications, qualify } from "./qualification.mjs";
import { races } from "./races.mjs";
const rows = Object.entries({ climb: 4, descent: 3, endurance: 5, vo2max: 61, technique: 5 }).map(
  ([key, value]) => ({ key, value }),
);
test("at least three recent activities and all three supported indicators are required", () => {
  for (const count of [2, -1, null, NaN, 41]) assert.equal(qualify({ count, rows }, "coros").eligible, false);
  for (const key of ["climb", "descent", "endurance"]) {
    for (const value of [0, null, 1.5, 6, "3"])
      assert.equal(
        qualify({ count: 5, rows: rows.map((r) => (r.key === key ? { key, value } : r)) }, "coros").eligible,
        false,
      );
  }
  assert.deepEqual(qualify({ count: 4, rows }, "strava").scores, { climb: 4, descent: 3, endurance: 5 });
});
test("a ticket belongs to one account and linked source, expires and cannot be replayed", async () => {
  let link = "first",
    now = 0;
  const q = qualifications({
    clock: () => now,
    request: async (url, { headers, body }) => {
      assert.match(url, /\/functions\/v1\/coros$/);
      assert.equal(headers.Authorization, "Bearer a");
      return Response.json(
        JSON.parse(body).action === "status" ? { link } : { link, count: 4, rows, observations: [1] },
      );
    },
  });
  const get = () => q.check("a", "Bearer a", "coros");
  const { ticket, ttl, ...summary } = await get();
  assert.equal(summary.eligible, true);
  assert.ok(!summary.observations);
  await assert.rejects(q.verify("b", "Bearer a", ticket));
  assert.deepEqual(await q.verify("a", "Bearer a", ticket), { climb: 4, descent: 3, endurance: 5, vo2: 61 });
  await assert.rejects(q.verify("a", "Bearer a", ticket));
  const old = await get();
  now += ttl;
  await assert.rejects(q.verify("a", "Bearer a", old.ticket));
  const gone = await get();
  link = null;
  await assert.rejects(q.verify("a", "Bearer a", gone.ticket));
  assert.deepEqual(await get(), { linked: false });
});
test("missing link, provider failures and forged data all fail closed", async (t) => {
  const store = races(":memory:", () => 0);
  t.after(() => store.close());
  const gate = qualifications({
    request: async () => {
      throw new Error("offline");
    },
  });
  await assert.rejects(gate.check("a", "Bearer a", "coros"), /indisponible/);
  await assert.rejects(gate.check("a", "Bearer a", "other"), /service/);
  const plan = {
    flasks: 1,
    gels: 2,
    climb: 60,
    descent: 64,
    poles: true,
    jacket: true,
    fuel: 50,
    refill: true,
  };
  const body = {
    op: "create",
    name: "A",
    mode: "realiste",
    start: 20000,
    consent: true,
    plan,
    ticket: "fake",
    ability: { vo2: 67, consent: true, technique: 5, climb: 5, endurance: 5, descent: 5 },
  };
  await assert.rejects(store.request(body, "a"), /verrouillé/);
  const race = await store.request(body, "a", qualify({ count: 4, rows }, "strava").scores);
  assert.doesNotMatch(JSON.stringify(race), /ticket|vo2|ability/);
});

test("fine scores survive qualification, invalid scores cannot fall back to a coarser level", () => {
  const qualifyScore = (score) => qualify({
    count: 3,
    rows: rows.map((r) => r.key === "climb" ? { ...r, score } : r),
  }, "strava");
  for (let score = 0; score <= 100; score++) {
    const { eligible, scores } = qualifyScore(score);
    assert.equal(eligible, true);
    assert.equal(Math.round((scores.climb - 1) * 25), score);
  }
  for (const bad of [null, 50.1, 101, -1, "60"]) assert.equal(qualifyScore(bad).eligible, false);
});

test("competition access checks either persistent link without reading activities", async () => {
  let linked, down;
  const actions = [];
  const gate = qualifications({ request: async (url, init) => {
    actions.push(JSON.parse(init.body).action);
    const service = url.split("/").at(-1);
    if (service === down) throw Error("offline");
    return Response.json({ link: service === linked ? "linked" : null });
  } });
  assert.equal(await gate.connected("auth"), false);
  linked = "strava";
  assert.equal(await gate.connected("auth"), true);
  linked = "coros";
  down = "strava";
  assert.equal(await gate.connected("auth"), true);
  linked = null;
  await assert.rejects(gate.connected("auth"));
  down = null;
  assert.equal(await gate.connected("auth"), false);
  assert.ok(actions.every(action => action === "status"));
});

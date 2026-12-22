import { test } from "node:test";
import assert from "node:assert/strict";
import { activityValues } from "./coros.js";
import { stravaAuthorization } from "./coros-client.js";
import { collectStrava, handler, vertical } from "../../supabase/functions/strava/service.js";

const origin = "https://app.example";
const user = crypto.randomUUID();
const day = 86400000;
function run(id, overrides = {}) {
  return {
    id,
    sport_type: id === 1 ? "Run" : "TrailRun",
    moving_time: 7200,
    start_date: new Date(Date.now() - (1 + ((id - 1) % 12) * 7) * day).toISOString(),
    distance: 15000,
    total_elevation_gain: 500,
    has_heartrate: true,
    max_heartrate: 180 + id,
    name: "private-name",
    ...overrides,
  };
}

const hill = {
  time: { data: Array.from({ length: 21 }, (_, i) => i * 30) },
  altitude: { data: Array.from({ length: 21 }, (_, i) => (i <= 10 ? i * 7 : 70 - (i - 10) * 10)) },
};

test("Strava requests read-only access and returns to a dedicated callback", () => {
  const url = new URL(stravaAuthorization("123", origin, "nonce"));
  assert.equal(url.origin + url.pathname, "https://www.strava.com/oauth/authorize");
  assert.equal(url.searchParams.get("state"), "nonce");
  assert.equal(url.searchParams.get("scope"), "activity:read");
  assert.equal(url.searchParams.get("redirect_uri"), origin + "/strava-return.html");
  assert.throws(() => stravaAuthorization(null, origin, "nonce"));
});

test("vertical speed requires continuous plausible five-minute efforts", () => {
  assert.deepEqual(vertical(hill), { climb: 840, descent: 1200 });
  const slow = { time: hill.time, altitude: { data: hill.time.data.map((t) => t / 10) } };
  assert.deepEqual(vertical(slow), { climb: 360, descent: 0 });
  for (const data of [[0, 300], [0, 30], [], [0, null, 300]]) {
    assert.deepEqual(
      vertical({ time: { data }, altitude: { data: data.map((_, i) => i * 100) } }),
      { climb: 0, descent: 0 },
    );
  }
});

test("only qualifying runs contribute once, with a robust HR peak and no raw data returned", async () => {
  const list = [
    run(1),
    run(2),
    run(2),
    run(3, { max_heartrate: 223 }),
    run(4, { private: true }),
    run(5, { sport_type: "Ride" }),
    run(6, { manual: true }),
    run(7, { start_date: new Date(Date.now() - 92 * day).toISOString() }),
    run(8, { trainer: true }),
    run(9, { moving_time: 540 }),
  ];
  const result = await collectStrava(async (path) => {
    if (path.startsWith("/athlete/activities?")) return list;
    assert.match(path, /^\/activities\/[123]\/streams\?keys=time,altitude&key_by_type=true$/);
    return hill;
  });
  assert.equal(result.count, 3);
  assert.equal(result.failed, false);
  assert.deepEqual(Object.fromEntries(result.rows.map((r) => [r.key, r.value])), {
    hrmax: 182,
    endurance: 3,
    climb: 4,
    descent: 3,
  });
  assert.deepEqual(Object.fromEntries(activityValues(result, "strava").rows.map((r) => [r.key, r.value])), {
    hrmax: 182,
    endurance: 49,
    climb: 65,
    descent: 59,
  });
  assert.ok(result.rows.every((r) => r.estimate));
  assert.doesNotMatch(JSON.stringify(result), /private-name|start_date|latitude|polyline/);
});

test("partial streams never invent mountain scores or permit silent refresh", async () => {
  const result = await collectStrava(async (path) => {
    if (path.startsWith("/athlete/")) return [run(1), run(2), run(3)];
    if (path.includes("/2/")) throw Error("offline");
    return hill;
  });
  assert.ok(result.failed);
  assert.deepEqual(
    result.rows.map((r) => r.key),
    ["hrmax", "endurance"],
  );
  const empty = await collectStrava(async () => []);
  assert.deepEqual(empty.rows, []);
});

test("paginated history stops after 40 runs and six vertical profiles", async () => {
  let profiles = 0;
  const result = await collectStrava(async (path) => {
    if (path.endsWith("page=1"))
      return Array.from({ length: 100 }, (_, i) => run(i + 1, { sport_type: "Ride" }));
    if (path.endsWith("page=2")) return Array.from({ length: 50 }, (_, i) => run(101 + i));
    profiles++;
    return hill;
  });
  assert.equal(result.count, 40);
  assert.equal(profiles, 6);
});

test("Strava protects grants, rotates on expiry, retains them on quota errors and revokes before unlink", async (t) => {
  const service = handler({
    url: "https://project.example",
    origins: origin,
    client: "123",
    secret: "private-key",
    key: btoa("x".repeat(32)),
    serviceKey: "internal",
  });
  const call = async (body, site = origin) => {
    const res = await service(
      new Request(origin, {
        method: "POST",
        headers: { origin: site, authorization: "Bearer login" },
        body: JSON.stringify(body),
      }),
    );
    if (res.status === 403) return 403;
    const text = await res.text();
    assert.doesNotMatch(text, /private-|internal|sealed|access_token|refresh_token/);
    return JSON.parse(text);
  };
  let row,
    limited = true,
    revoked = false;
  const grants = [];
  t.mock.method(globalThis, "fetch", async (address, init) => {
    const url = new URL(address);
    if (url.pathname === "/auth/v1/user") return Response.json({ id: user });
    if (url.pathname === "/rest/v1/strava_connections") {
      if (init.method !== "POST") assert.equal(url.searchParams.get("user_id"), "eq." + user);
      if (init.method === "DELETE" || init.method === "PATCH")
        assert.equal(url.searchParams.get("revision"), "eq." + row.revision);
      const old = row;
      if (init.method === "POST") row = { ...JSON.parse(init.body), revision: crypto.randomUUID() };
      if (init.method === "PATCH") Object.assign(row, JSON.parse(init.body));
      if (init.method === "DELETE") row = null;
      return Response.json(row || old ? [row || old] : []);
    }
    assert.equal(url.origin, "https://www.strava.com");
    if (url.pathname === "/oauth/token") {
      grants.push(Object.fromEntries(init.body));
      const n = grants.length;
      return Response.json({
        access_token: "private-access" + n,
        refresh_token: "private-refresh" + n,
        expires_at: Math.floor(Date.now() / 1000) + (n === 1 ? 60 : 3600),
      });
    }
    if (url.pathname === "/oauth/revoke") {
      assert.equal(init.headers.Authorization, "Basic " + btoa("123:private-key"));
      assert.equal(init.body.get("token"), "private-refresh2");
      revoked = true;
      return new Response(null, { status: 200 });
    }
    assert.equal(url.pathname, "/api/v3/athlete/activities");
    assert.equal(init.headers.Authorization, "Bearer private-access2");
    return limited ? new Response(null, { status: 429 }) : Response.json([]);
  });
  const linkRequest = {
    action: "link",
    code: "one-use",
    scope: "read,activity:read",
    consent: true,
  };
  assert.equal(await call(linkRequest, "https://other.example"), 403);
  assert.equal((await call({ action: "status" })).client, "123");
  assert.equal((await call({ ...linkRequest, scope: "read" })).error, "scope");
  assert.equal((await call({ ...linkRequest, consent: false })).error, "invalid_request");
  assert.equal(grants.length, 0);
  const { link } = await call(linkRequest);
  assert.ok(link);
  assert.equal(grants[0].client_secret, "private-key");
  assert.doesNotMatch(JSON.stringify(row), /private-|one-use/);
  assert.equal((await call({ action: "read", link })).error, "rate_limit");
  assert.equal(grants[1].refresh_token, "private-refresh1");
  limited = false;
  assert.equal((await call({action:"calibrate",link})).error, "invalid_request");
  assert.deepEqual((await call({action:"calibrate",link,consent:true})).outings, []);
  assert.equal((await call({ action: "read", link })).count, 0);
  assert.equal(grants.length, 2);
  assert.equal((await call({ action: "disconnect", link: "other" })).error, "busy");
  const detached = await call({ action: "disconnect", link });
  assert.equal(detached.link, null);
  assert.equal(detached.client, "123");
  assert.ok(revoked);
  assert.equal(row, null);
});

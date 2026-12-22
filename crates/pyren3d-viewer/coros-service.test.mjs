import test from "node:test";
import assert from "node:assert/strict";
import { handler } from "../../supabase/functions/coros/service.js";
import { accountCall } from "./coros.js";
import { useClientForTests } from "./auth.js";
import { profil, useClientForTests as useProfile } from "./profil.js";

const origin = "https://app.example";
const issuer = "https://mcpeu.coros.com";
const uid = crypto.randomUUID();
const other = crypto.randomUUID();
const linkRequest = {
  action: "link",
  issuer,
  client: "test",
  verifier: "x".repeat(43),
  code: "once",
  consent: true,
};

function setup(t) {
  const db = new Map();
  const oauth = [];
  const run = handler({
    origins: origin,
    key: btoa("x".repeat(32)),
    url: "https://project.example",
    serviceKey: "internal",
  });
  const call = async (body, user = uid, site = origin) => {
    const response = await run(
      new Request("https://project.example/functions/v1/coros", {
        method: "POST",
        headers: { origin: site, Authorization: "Bearer " + user },
        body: JSON.stringify(body),
      }),
    );
    if (response.status === 403) return 403;
    assert.equal(response.headers.get("cache-control"), "no-store");
    const result = await response.text();
    assert.doesNotMatch(result, /secret-|sealed|access_token|refresh_token|internal|private-record/);
    return JSON.parse(result);
  };
  const mock = { db, call, oauth, ttl: 3600, revoke: false, down: false, early: false };
  t.mock.method(globalThis, "fetch", async (address, init) => {
    const url = new URL(address);
    if (url.pathname === "/auth/v1/user") {
      const id = init.headers.Authorization.slice(7);
      return Response.json({ id }, { status: [uid, other].includes(id) ? 200 : 401 });
    }
    if (url.pathname === "/rest/v1/coros_connections") {
      assert.equal(init.headers.Authorization, "Bearer internal");
      const body = init.body && JSON.parse(init.body);
      const id = url.searchParams.get("user_id")?.slice(3) || body.user_id;
      const revision = url.searchParams.get("revision")?.slice(3);
      const row = db.get(id);
      if (revision && revision !== row?.revision) return Response.json([]);
      if (init.method === "DELETE") {
        db.delete(id);
        return Response.json(row ? [row] : []);
      }
      if (init.method === "POST") db.set(id, { ...body, revision: crypto.randomUUID() });
      if (init.method === "PATCH") Object.assign(row, body);
      return Response.json(db.has(id) ? [db.get(id)] : []);
    }
    assert.equal(url.origin, issuer);
    if (url.pathname === "/oauth2/token") {
      const params = Object.fromEntries(init.body);
      oauth.push(params);
      if (mock.down) return Response.json({ error: "unavailable" }, { status: 503 });
      if (mock.revoke) return Response.json({ error: "invalid_grant" }, { status: 400 });
      return Response.json({
        access_token: "secret-access-" + oauth.length,
        refresh_token: "secret-refresh-" + oauth.length,
        expires_in: mock.ttl,
      });
    }
    assert.equal(url.pathname, "/mcp");
    if (mock.early && init.headers.Authorization === "Bearer secret-access-1")
      return new Response(null, { status: 401 });
    const { id, params } = JSON.parse(init.body);
    if (mock.onRead) await mock.onRead();
    const text = {
      queryUserInfo: "Weight: 70 kg\nprivate-record",
      queryEvoLab: "VO2max: 51\nThreshold Pace: 4:12 /km",
      queryDailyHealthData: "--- 20261216 ---\nHeart Rate: Avg 80 bpm | Min 44 bpm | Max 168 bpm\nTest RHR: 52 bpm",
    }[params.name] ?? "";
    return Response.json({ id, result: { content: [{ type: "text", text }] } });
  });
  return mock;
}

test("COROS account requires a verified session, a trusted origin, an allowed issuer and consent", async (t) => {
  const { call, db, oauth } = setup(t);
  assert.equal(await call(linkRequest, uid, "https://other.example"), 403);
  assert.equal((await call(linkRequest, "invalid")).error, "login");
  assert.equal(
    (await call({ ...linkRequest, issuer: "https://other.example" })).error,
    "invalid_request",
  );
  assert.equal((await call({ ...linkRequest, consent: false })).error, "invalid_request");
  assert.equal(db.size + oauth.length, 0);
});
test("the server keeps tokens encrypted, binds them to the owner, and returns derived fields only", async (t) => {
  const { call, db, oauth } = setup(t);
  const { link } = await call({ ...linkRequest, user_id: other });
  assert.ok(link);
  assert.equal(oauth[0].redirect_uri, origin + "/coros-return.html");
  assert.doesNotMatch(JSON.stringify(db.get(uid)), /secret-|verifier|access_token|refresh_token/);
  assert.equal((await call({ action: "status", user_id: uid }, other)).link, null);
  assert.equal((await call({ action: "read", link }, other)).error, "reconnect");
  db.set(other, { ...db.get(uid), user_id: other });
  assert.equal((await call({ action: "read", link }, other)).error, "unavailable");
  const data = await call({ action: "read", link });
  assert.deepEqual(data.rows.map(({ key, value }) => [key, value]), [
    ["mass", 70], ["vo2max", 51], ["hrrest", 52], ["threshold", "4:12"],
  ]);
  assert.doesNotMatch(JSON.stringify(data), /private-record|Test RHR|Heart Rate:/);
  assert.ok(data.lastRead);
  assert.equal(oauth.length, 1);
  await call({ action: "disconnect", link, user_id: other });
  assert.ok(!db.has(uid) && db.has(other));
});
test("rotating refresh tokens are saved before reads, outages preserve the link, invalid grants detach", async (t) => {
  const m = setup(t);
  m.ttl = 10;
  const { link } = await m.call(linkRequest);
  const read = () => m.call({ action: "read", link });
  const initial = m.db.get(uid).sealed;
  await read();
  assert.notEqual(m.db.get(uid).sealed, initial);
  assert.equal(m.oauth[1].refresh_token, "secret-refresh-1");
  m.down = true;
  assert.equal((await read()).error, "oauth_failed");
  assert.equal(m.oauth[2].refresh_token, "secret-refresh-2");
  assert.ok(m.db.has(uid));
  m.down = false;
  m.revoke = true;
  assert.equal((await read()).error, "reconnect");
  assert.ok(!m.db.has(uid));
});
test("early access expiry retries once and concurrent disconnect cannot resurrect the link", async (t) => {
  const m = setup(t);
  m.early = true;
  const { link } = await m.call(linkRequest);
  const read = () => m.call({ action: "read", link });
  const data = await read();
  assert.equal(data.rows[0].value, 70);
  assert.equal(m.oauth.length, 2);
  let concurrent;
  m.onRead = async () => {
    m.onRead = null;
    concurrent = await read();
    await m.call({ action: "disconnect", link });
  };
  assert.equal((await read()).error, "busy");
  assert.equal(concurrent.error, "busy");
  assert.equal(m.db.size, 0);
});
test("the browser checks the current session before sending a code or requesting an update", async () => {
  let called = false;
  useClientForTests({
    auth: { getSession: async () => ({ data: { session: { user: { id: other } } } }) },
    functions: {
      invoke: () => {
        called = true;
      },
    },
  });
  await assert.rejects(accountCall(uid, linkRequest, new AbortController().signal), /Reconnectez/);
  assert.equal(called, false);
});
test("one-click refresh cannot overwrite a newer profile or recreate a deleted one", async () => {
  const filters = [];
  const q = {
    update() {
      return q;
    },
    eq(k, v) {
      filters.push([k, v]);
      return q;
    },
    select() {
      return q;
    },
    maybeSingle: async () => ({ data: null }),
  };
  useProfile({ from: () => q });
  const result = JSON.parse(
    await profil.save(JSON.stringify({ user_id: uid, consent_at: "before" }), "stamp"),
  );
  assert.equal(result.code, "stale_profile");
  assert.deepEqual(filters, [
    ["user_id", uid],
    ["updated_at", "stamp"],
  ]);
});

test("detailed history requires a distinct consent and the current link", async t => {
  const { call }=setup(t);
  const { link }=await call(linkRequest);
  assert.equal((await call({action:"calibrate",link})).error,"invalid_request");
  assert.equal((await call({action:"calibrate",link,consent:"true"})).error,"invalid_request");
  assert.equal((await call({action:"calibrate",link:"other",consent:true})).error,"reconnect");
  assert.deepEqual((await call({action:"calibrate",link,consent:true})).outings,[]);
  assert.equal((await call({action:"read",link})).outings,undefined);
});

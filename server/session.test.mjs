import { test } from "node:test";
import assert from "node:assert/strict";
import { LoginRequired, verifier } from "./session.mjs";
import { races } from "./races.mjs";

const header = "Bearer test." + Buffer.from(JSON.stringify({ exp: 20 })).toString("base64url") + ".signature";
const user = { id: "user", identities: [{ user_id: "user", provider: "custom:strava", id: "42" }] };
test("race actions always need a verified account, including reads", async (t) => {
  const store = races(":memory:");
  t.after(() => store.close());
  for (const op of ["read", "act", "create", "join", "prepare"])
    await assert.rejects(store.request({ op, uid: "forged", ticket: "1".repeat(64) }), /Compte requis/);
});
test("the API refuses missing, invalid, unconfirmed and anonymous sessions", async () => {
  const reject = verifier(
    async () => ({ ok: false, status: 401 }),
    () => 0,
  );
  for (const input of [undefined, "", "Bearer invalid", header])
    await assert.rejects(reject(input), LoginRequired);
  for (const invalid of [{}, { id: "existing" }, { id: "user", email_confirmed_at: "2026-12-01" }, { ...user, is_anonymous: true }]) {
    const verify = verifier(
      async () => Response.json(invalid),
      () => 0,
    );
    await assert.rejects(verify(header), LoginRequired);
  }
});
test("only verified tokens are cached, for at most 15 seconds and never past expiry", async () => {
  let now = 0,
    calls = 0;
  const verify = verifier(
    async (url, init) => {
      assert.match(url, /\/auth\/v1\/user$/);
      assert.equal(init.headers.Authorization, header);
      calls++;
      return Response.json(user);
    },
    () => now,
  );
  assert.equal((await verify(header)).uid, user.id);
  now = 14000;
  assert.equal((await verify(header)).uid, user.id);
  assert.equal(calls, 1);
  now = 15000;
  assert.equal((await verify(header)).uid, user.id);
  assert.equal(calls, 2);
  now = 20000;
  await assert.rejects(verify(header), LoginRequired);
});

test("race sessions accept verified sports identities without relying on editable metadata", async () => {
  for (const provider of ["custom:coros", "custom:strava"]) {
    const identities = [{ user_id: "player", provider, id: "external-id" }];
    const check = (profile) => verifier(async () => Response.json({ id: "player", ...profile }), () => 0)(header);
    assert.equal((await check({ identities })).uid, "player");
    await assert.rejects(check({ user_metadata: { identities } }), LoginRequired);
    await assert.rejects(check({ identities, is_anonymous: true }), LoginRequired);
  }
});

test("registration looks up the current reserved name even after a cached read", async () => {
  let name = "Maël";
  const verify = verifier(async () => Response.json({
    ...user, user_metadata: { pyrenees3d_bib: { name } },
  }), () => 0);
  assert.equal((await verify(header)).uid, user.id);
  name = "Lynx 1002";
  assert.deepEqual(await verify(header, true), { uid: user.id, name });
});

test("confirmed email accounts can race without sports services", async () => {
  const account = {
    id: "player", email: "player@example.org", email_confirmed_at: "2026-12-01",
    identities: [{ provider: "email", id: "identity", user_id: "player" }],
  };
  const check = changes => verifier(async () => Response.json({ ...account, ...changes }), () => 0)(header);
  assert.equal((await check({})).uid, account.id);
  for (const changes of [{ email_confirmed_at: null }, { is_anonymous: true }, { identities: [] },
    { identities: [{ provider: "email", id: "identity", user_id: "other" }] }])
    await assert.rejects(check(changes), LoginRequired);
});

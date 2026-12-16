// Run with: node --test crates/pyren3d-viewer/profil.test.mjs
// No network: supabase-js is replaced by a fake client that records calls.
import test from "node:test";
import assert from "node:assert/strict";
import { profil, useClientForTests, resetForTests, TABLE } from "./profil.js";

function fakeClient(answer = { data: null, error: null, status: 200 }) {
  const calls = [];
  const chain = (table) => {
    const q = {
      select: (...a) => (calls.push(["select", table, ...a]), q),
      eq: (...a) => (calls.push(["eq", ...a]), q),
      upsert: (row, opts) => (calls.push(["upsert", table, row, opts]), q),
      delete: () => (calls.push(["delete", table]), q),
      maybeSingle: async () => answer,
      single: async () => answer,
      then: (resolve) => resolve(answer),
    };
    return q;
  };
  return { calls, from: (table) => chain(table) };
}

const row = {
  user_id: "u1",
  mass_kg: 68,
  vo2max: 52,
  hr_max: 186,
  hr_rest: 50,
  carb_availability: "normal",
  source: "manuel",
  consent_at: "2026-12-05T14:03:00.000Z",
  params_version: 1,
  updated_at: "2026-12-05T14:03:01.000Z",
};

test("a visitor (no account) never calls the network", async () => {
  resetForTests();
  const fake = fakeClient();
  useClientForTests(fake);
  for (const reply of [
    await profil.load(""),
    await profil.load(null),
    await profil.save(JSON.stringify({ ...row, user_id: "" })),
    await profil.remove(undefined),
  ]) {
    const r = JSON.parse(reply);
    assert.equal(r.ok, false);
    assert.equal(r.code, "no_account");
  }
  assert.deepEqual(fake.calls, []);
});

test("no row is sent without consent_at", async () => {
  resetForTests();
  const fake = fakeClient();
  useClientForTests(fake);
  const { consent_at, ...noConsent } = row;
  const r = JSON.parse(await profil.save(JSON.stringify(noConsent)));
  assert.equal(r.ok, false);
  assert.equal(r.code, "consent_required");
  const empty = JSON.parse(await profil.save(JSON.stringify({ ...row, consent_at: null })));
  assert.equal(empty.code, "consent_required");
  assert.deepEqual(fake.calls, []);
});

test("with consent_at the row is upserted on user_id", async () => {
  resetForTests();
  const fake = fakeClient({ data: row, error: null, status: 201 });
  useClientForTests(fake);
  const r = JSON.parse(await profil.save(JSON.stringify(row)));
  assert.equal(r.ok, true);
  assert.equal(fake.calls[0][0], "upsert");
  assert.equal(fake.calls[0][1], TABLE);
  assert.equal(fake.calls[0][2].consent_at, row.consent_at);
  assert.deepEqual(fake.calls[0][3], { onConflict: "user_id" });
});

test("revoking deletes the account's row", async () => {
  resetForTests();
  const fake = fakeClient({ data: null, error: null, status: 204 });
  useClientForTests(fake);
  const r = JSON.parse(await profil.remove("u1"));
  assert.equal(r.ok, true);
  assert.deepEqual(fake.calls, [
    ["delete", TABLE],
    ["eq", "user_id", "u1"],
  ]);
});

test("load reads one row by user_id; errors come back as failures", async () => {
  resetForTests();
  const fake = fakeClient({ data: row, error: null, status: 200 });
  useClientForTests(fake);
  const r = JSON.parse(await profil.load("u1"));
  assert.equal(r.data.vo2max, 52);
  assert.deepEqual(fake.calls[1], ["eq", "user_id", "u1"]);
  useClientForTests(fakeClient({ data: null, error: { status: 401, message: "JWT expired" }, status: 401 }));
  const bad = JSON.parse(await profil.load("u1"));
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);
  useClientForTests({ from: () => { throw new TypeError("Failed to fetch"); } });
  const down = JSON.parse(await profil.load("u1"));
  assert.equal(down.network, true);
});

test("dev store (?profil=dev-compte) keeps rows in memory, never the client", async () => {
  resetForTests();
  const fake = fakeClient();
  useClientForTests(fake);
  profil.configure("dev");
  assert.equal(JSON.parse(await profil.load("dev-compte")).data, null);
  assert.equal(JSON.parse(await profil.save(JSON.stringify({ ...row, user_id: "dev-compte" }))).ok, true);
  assert.equal(JSON.parse(await profil.load("dev-compte")).data.mass_kg, 68);
  assert.equal(JSON.parse(await profil.save(JSON.stringify({ ...row, user_id: "dev-compte", consent_at: "" }))).code, "consent_required");
  await profil.remove("dev-compte");
  assert.equal(JSON.parse(await profil.load("dev-compte")).data, null);
  assert.deepEqual(fake.calls, []);
  resetForTests();
});

test("a private appearance patch preserves physiology and cannot recreate a revoked profile", async () => {
  resetForTests();
  profil.configure("dev");
  const { data } = JSON.parse(await profil.save(JSON.stringify(row)));
  const appearance = { sex: "female", portrait: "male", runner: null };
  const patch = JSON.stringify({ user_id: row.user_id, consent_at: row.consent_at, appearance });
  const result = JSON.parse(await profil.save(patch, data.updated_at));
  assert.deepEqual(result.data.appearance, appearance);
  assert.equal(result.data.mass_kg, row.mass_kg);
  assert.equal(result.data.source, row.source);
  await profil.remove(row.user_id);
  assert.equal(JSON.parse(await profil.save(patch, result.data.updated_at)).code, "stale_profile");
  assert.equal(JSON.parse(await profil.load(row.user_id)).data, null);
  resetForTests();
});

test("an empty or unrelated reply never confirms profile synchronization", async () => {
  resetForTests();
  for (const data of [null, {}, { ...row, mass_kg: null }, { ...row, user_id: "other" }, { ...row, consent_at: null },
    { ...row, consent_at: "2026-11-11T12:00:00Z" }, { ...row, updated_at: undefined }]) {
    useClientForTests(fakeClient({ data, error: null, status: 201 }));
    const answer = JSON.parse(await profil.save(JSON.stringify(row)));
    assert.equal(answer.code, "unconfirmed_save");
  }
  useClientForTests(fakeClient({ data: { ...row, consent_at: "2026-12-05T14:03:00+00:00" }, error: null }));
  assert.equal(JSON.parse(await profil.save(JSON.stringify(row))).ok, true);
});

test("only a confirmed row for the active account can restore consent", async () => {
  resetForTests();
  for (const data of [{ ...row, user_id: "other" }, { ...row, consent_at: "" }, { ...row, updated_at: null }]) {
    useClientForTests(fakeClient({ data, error: null, status: 200 }));
    assert.equal(JSON.parse(await profil.load(row.user_id)).code, "invalid_profile");
  }
  useClientForTests(fakeClient());
  assert.equal(JSON.parse(await profil.load(row.user_id)).data, null);
});

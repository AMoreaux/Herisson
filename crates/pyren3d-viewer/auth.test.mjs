// Run with: node --test crates/pyren3d-viewer/auth.test.mjs
// No network: supabase-js is replaced by a fake client.
import test from "node:test";
import assert from "node:assert/strict";
import { backend, normalizeError, forgetStoredSession, useClientForTests } from "./auth.js";

test("a failed fetch is a network error, not an HTTP status", () => {
  const e = normalizeError(new TypeError("Failed to fetch"));
  assert.equal(e.network, true);
  assert.equal(e.status, null);
  const retry = normalizeError({ name: "AuthRetryableFetchError", message: "x", status: 0 });
  assert.equal(retry.network, true);
});

test("an HTTP error keeps its status and code", () => {
  const e = normalizeError({ status: 429, code: "over_email_send_rate_limit", message: "email rate limit exceeded" });
  assert.deepEqual(e, {
    ok: false,
    status: 429,
    code: "over_email_send_rate_limit",
    message: "email rate limit exceeded",
    network: false,
  });
});

test("the bridge rejects legacy email payloads and never creates an email session", async () => {
  assert.equal(backend.requestOtp, undefined);
  const calls = [];
  useClientForTests({ auth: {
    verifyOtp: () => calls.push("email"),
    setSession: () => calls.push("session"),
    exchangeCodeForSession: () => calls.push("pkce"),
  } });
  for (const payload of [{ token_hash: "h", type: "email" }, { access_token: "a", refresh_token: "r" }]) {
    assert.equal(JSON.parse(await backend.completeLink(JSON.stringify(payload))).ok, false);
  }
  assert.deepEqual(calls, []);
});

test("a rejected OAuth code returns a failure without a session", async () => {
  useClientForTests({ auth: {
    exchangeCodeForSession: async () => ({ error: { status: 400, code: "invalid_grant" } }),
  } });
  const result = JSON.parse(await backend.completeLink('{"code":"expired"}'));
  assert.equal(result.ok, false);
  assert.equal(result.code, "invalid_grant");
});

test("sign-out removes the stored session even when the API fails", async () => {
  const store = { "sb-ref-auth-token": "{}", "pyren3d.lastSync": "1" };
  forgetStoredSession(new Proxy(store, {
    ownKeys: () => Reflect.ownKeys(store),
    get: (t, k) => (k === "removeItem" ? (key) => delete t[key] : t[k]),
    getOwnPropertyDescriptor: (t, k) => Reflect.getOwnPropertyDescriptor(t, k),
  }));
  assert.deepEqual(Object.keys(store), ["pyren3d.lastSync"]);
  useClientForTests({ auth: { signOut: async () => ({ error: { message: "Failed to fetch" } }) } });
  assert.equal(JSON.parse(await backend.signOut()).ok, true);
});

test("an upsert refused for an unknown column keeps PGRST204 and the message", async () => {
  // What PostgREST answers before 20261201020000_track_point_times.sql is
  // applied; Rust (`is_missing_point_times_column`) then retries without it.
  const sent = [];
  useClientForTests({
    from: (table) => ({
      upsert: (row) => {
        sent.push({ table, row });
        return {
          select: () => ({
            single: async () => ({
              data: null,
              status: 400,
              error: {
                code: "PGRST204",
                message: "Could not find the 'point_times' column of 'tracks' in the schema cache",
              },
            }),
          }),
        };
      },
    }),
  });
  const reply = JSON.parse(await backend.upsert("tracks", JSON.stringify({ id: "t1", point_times: [[1, null]] })));
  assert.equal(reply.ok, false);
  assert.equal(reply.code, "PGRST204");
  assert.equal(reply.status, 400);
  assert.equal(reply.network, false);
  assert.match(reply.message, /point_times/);
  assert.deepEqual(sent[0].row.point_times, [[1, null]]);
});
test("password signup redirects confirmation to the viewer and accepts a pending session", async (t) => {
  const previous = globalThis.location;
  globalThis.location = { origin: "https://viewer.example" };
  t.after(() => {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
  });
  let options;
  let session = null;
  useClientForTests({ auth: { signUp(input) {
    options = input;
    return { data: { session } };
  } } });
  const result = await backend.passwordAuth("a@example.org", " pass phrase ", true);
  assert.deepEqual(options, {
    email: "a@example.org", password: " pass phrase ",
    options: { emailRedirectTo: "https://viewer.example/" },
  });
  assert.deepEqual(JSON.parse(result), { ok: true, data: null });
  session = { user: { id: "123", email: options.email } };
  const immediate = await backend.passwordAuth(options.email, " pass phrase ", true);
  assert.equal(JSON.parse(immediate).data.uid, "123");
});

test("password login returns only session metadata and propagates errors", async () => {
  useClientForTests({ auth: { signInWithPassword({ email, password }) {
    if (password !== "correct") return { error: { code: "invalid_credentials", status: 400 } };
    return { data: { session: { user: { id: "123", email }, access_token: "private" } } };
  } } });
  const login = async password => JSON.parse(await backend.passwordAuth("a@example.org", password, false));
  assert.deepEqual((await login("correct")).data, { uid: "123", email: "a@example.org", expires_at: null });
  assert.equal((await login("wrong")).code, "invalid_credentials");
});

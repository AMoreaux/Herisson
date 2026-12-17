import test from "node:test";
import assert from "node:assert/strict";
import { accessMarkup, accountReturn, linkPayload, sportRedirect, verifiedUser } from "./access.js";
import { SUPABASE_URL } from "./project.js";
import { backend, useClientForTests } from "./auth.js";
import { identity } from "../../supabase/functions/strava-identity/service.js";

const origin = "https://game.example";
const providers = ["custom:strava", "custom:coros"];

test("both logo buttons start OAuth without requesting activity scopes", async () => {
  const page = accessMarkup();
  for (const name of ["Strava", "COROS"]) {
    assert.match(page, new RegExp(`<button type="button" disabled data-sport="custom:${name.toLowerCase()}" aria-label="${name}">\\s*<img [^>]+alt="">\\s*</button>`));
  }
  for (const provider of providers) {
    const url = SUPABASE_URL + "/auth/v1/authorize?provider=" + encodeURIComponent(provider);
    const external = provider === "custom:strava"
      ? SUPABASE_URL + "/functions/v1/sport-login/authorize"
      : "https://mcpeu.coros.com/oauth2/authorize";
    const expected = { provider, options: { redirectTo: origin + "/", skipBrowserRedirect: true } };
    const auth = {
      signInWithOAuth: async (args) => {
        assert.deepEqual(args, expected);
        return { data: { url } };
      },
      linkIdentity: async (args) => {
        assert.deepEqual(args, expected);
        return { data: { url: external } };
      },
    };
    const check = async (target, options) => {
      assert.equal(target.href, url);
      assert.equal(options.redirect, "manual");
      assert.equal(options.credentials, "omit");
      return { type: "opaqueredirect" };
    };
    assert.equal(await sportRedirect(auth, provider, origin, false, check), url);
    assert.equal(await sportRedirect(auth, provider, origin, true), external);
    await assert.rejects(sportRedirect(auth, provider, origin, false, async () => Response.json({ error: "disabled" })));
  }
});

test("unknown services and unsafe OAuth destinations fail closed", async () => {
  await assert.rejects(sportRedirect({}, "custom:other", origin, false), /provider/);
  const auth = {
    signInWithOAuth: async () => ({ data: { url: "https://other.invalid/auth/v1/authorize" } }),
    linkIdentity: async () => ({ data: { url: "javascript:alert(1)" } }),
  };
  for (const link of [false, true]) await assert.rejects(sportRedirect(auth, providers[0], origin, link), /redirect/);
});

test("PKCE callbacks exchange only unambiguous codes, without exposing provider credentials", async () => {
  assert.equal(accountReturn("?code=once", ""), true);
  for (const query of ["?code=", "?code=a&code=b", "?code=a&error=denied", "?code=a&token_hash=b"]) {
    assert.equal(linkPayload(query, ""), null);
  }
  assert.equal(linkPayload("?code=a", "#access_token=a&refresh_token=b"), null);
  const payload = linkPayload("?code=once", "");
  assert.deepEqual(payload, { code: "once" });
  useClientForTests({ auth: {
    exchangeCodeForSession: async (code) => {
      assert.equal(code, "once");
      return { data: { session: { user: { id: "player" }, provider_token: "private" } } };
    },
  } });
  assert.deepEqual(JSON.parse(await backend.completeLink(JSON.stringify(payload))), {
    ok: true, data: { uid: "player", email: "", expires_at: null },
  });
});

test("only the user returned by Auth can prove an email-less sports identity", async () => {
  const id = "player";
  const getSession = async () => ({ data: { session: { user: { id }, access_token: "opaque" } } });
  const verify = (user) => verifiedUser({ getSession, getUser: async () => ({ data: { user } }) });
  for (const provider of providers) {
    const identity = { provider, user_id: id, id: "athlete" };
    const user = { id, identities: [identity] };
    assert.equal(await verify(user), user);
    for (const invalid of [
      { id, user_metadata: user },
      { id, identities: [{ ...identity, provider: "custom:other" }] },
      { id, identities: [{ ...identity, user_id: "other" }] },
      { id, identities: [{ ...identity, id: "" }] },
      { ...user, is_anonymous: true },
    ]) assert.equal(await verify(invalid), null);
  }
});

test("Strava UserInfo uses the bearer at the fixed athlete endpoint and returns only sub", async () => {
  const make = (headers) => new Request("https://example.test/?id=123", { headers });
  const req = make({ Authorization: "Bearer token" });
  const response = await identity(req, async (url, init) => {
    assert.equal(url, "https://www.strava.com/api/v3/athlete");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer token");
    return Response.json({ id: 45, email: "private", firstname: "private" });
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { sub: "45" });
  assert.equal((await identity(make(), async () => Response.json({ id: 5 }))).status, 401);
  for (const bad of [Response.json({ id: "45" }), Response.json({ id: 0 }), new Response("private", { status: 401 })]) {
    const result = await identity(req, async () => bad);
    assert.equal(result.ok, false);
    assert.equal(await result.text(), "");
  }
});

test("the COROS grant is single-use, account-bound and never persisted with the session", async () => {
  const { gameStorage, hasCorosGrant, takeCorosGrant } = await import("./auth.js");
  const user = { id: "player", app_metadata: { provider: "custom:coros" },
    identities: [{ provider: "custom:coros", user_id: "player" }] };
  const session = { user, access_token: "game", provider_token: "one-off", provider_refresh_token: "private" };
  const store = new Map();
  const storage = gameStorage({ setItem: (key, value) => store.set(key, value) });
  storage.setItem("sb-test-auth-token", JSON.stringify(session));
  storage.setItem("sb-test-auth-token-code-verifier", "verifier");
  assert.deepEqual(JSON.parse(store.get("sb-test-auth-token")), { user, access_token: "game" });
  assert.equal(store.get("sb-test-auth-token-code-verifier"), "verifier");
  useClientForTests({ auth: { exchangeCodeForSession: async () => ({ data: { session } }) } });
  const payload = JSON.stringify({ code: "code" });
  await backend.completeLink(payload, "custom:strava");
  assert.equal(hasCorosGrant("player"), false);
  await backend.completeLink(payload, "custom:coros");
  assert.equal(takeCorosGrant("another"), null);
  assert.equal(takeCorosGrant("player"), "one-off");
  assert.equal(takeCorosGrant("player"), null);
});

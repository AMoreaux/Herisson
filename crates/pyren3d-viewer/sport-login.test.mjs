import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { login } from "../../supabase/functions/sport-login/service.js";
import { SUPABASE_URL } from "./project.js";

const config = {
  callback: SUPABASE_URL + "/auth/v1/callback",
  strava: { id: "123", secret: "server-only", key: "a".repeat(64) },
  coros: { id: "registered", key: "b".repeat(64) },
};
const base = "https://example.test/sport-login/";
const stravaReturn = "https://pyrenees-3d.vercel.app/strava-login.html";

test("the Strava round trip keeps the state, challenge and fixed callback destinations", async () => {
  const params = new URLSearchParams({
    state: "opaque", code_challenge_method: "S256", code_challenge: "challenge", response_type: "code",
    redirect_uri: config.callback, client_id: "pyrenees-strava", scope: "activity:read_all",
  });
  const result = await login(new Request(base + "authorize?" + params), config);
  const target = new URL(result.headers.get("location"));
  assert.equal(target.origin, "https://www.strava.com");
  assert.equal(target.searchParams.get("redirect_uri"), stravaReturn);
  assert.equal(target.searchParams.get("state"), "opaque");
  assert.equal(target.searchParams.get("scope"), "read");
  assert.equal(target.searchParams.get("code_challenge"), "challenge");
  assert.equal(target.searchParams.has("client_secret"), false);
  params.set("redirect_uri", "https://other.invalid");
  assert.equal((await login(new Request(base + "authorize?" + params), config)).status, 400);

  const page = readFileSync(new URL("./strava-login.html", import.meta.url), "utf8");
  function callback(search) {
    let dest;
    runInNewContext(page.match(/<script>([\s\S]+)<\/script>/)[1], {
      location: { search, replace: (url) => dest = url }, history: { replaceState() {} }, URL, URLSearchParams,
    });
    return dest;
  }
  assert.equal(callback("?state=opaque&code=ok&redirect_to=https://other.invalid"), config.callback + "?state=opaque&code=ok");
  assert.equal(callback("?state=s&error=access_denied&code=ok"), config.callback + "?state=s&error=access_denied");
  for (const search of ["?state=s", "?code=ok", "?state=s&code=a&code=b"]) assert.equal(callback(search), undefined);
});

for (const name of ["strava", "coros"]) {
  test(name + " exchanges only authorized PKCE codes and never returns the refresh token", async () => {
    const strava = name === "strava";
    const id = strava ? "pyrenees-strava" : config.coros.id;
    const request = (key, overrides) => new Request(base + name, {
      method: "POST",
      headers: strava ? { authorization: "Basic " + btoa(id + ":" + key) } : {},
      body: new URLSearchParams({
        grant_type: "authorization_code", code: "code", redirect_uri: config.callback, code_verifier: "v".repeat(43),
        ...(strava ? {} : { client_id: id, client_secret: key }), ...overrides,
      }),
    });
    let calls = 0;
    const send = async (url, init) => {
      calls++;
      assert.equal(init.redirect, "error");
      assert.equal(url, strava ? "https://www.strava.com/oauth/token" : "https://mcpeu.coros.com/oauth2/token");
      assert.equal(init.body.get("client_secret"), strava ? config.strava.secret : null);
      assert.equal(init.body.get("client_id"), config[name].id);
      assert.equal(init.body.get("redirect_uri"), strava ? stravaReturn : config.callback);
      assert.equal(init.body.get("code_verifier"), "v".repeat(43));
      if (!strava) assert.equal(init.body.get("resource"), "https://mcpeu.coros.com/mcp");
      return Response.json({ access_token: "ok", refresh_token: "secret", athlete: { id: 5 } });
    };
    const key = config[name].key;
    assert.equal((await login(request("c".repeat(64)), config, send)).status, 401);
    for (const bad of [{ code_verifier: "" }, { grant_type: "refresh_token" }, { redirect_uri: "https://other.invalid" }])
      assert.equal((await login(request(key, bad), config, send)).status, 400);
    assert.equal(calls, 0);
    const response = await login(request(key), config, send);
    assert.deepEqual(await response.json(), { access_token: "ok", token_type: "Bearer" });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(calls, 1);
  });
}

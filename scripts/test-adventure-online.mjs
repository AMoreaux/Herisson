// Run the actual HTTP adapter, authorizer, RPC and native simulator with
// disposable credentials and localhost-only services. No project requests.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { withStack } from "./bench-adventure-stack.mjs";
import { SUPABASE_URL } from "../crates/pyren3d-viewer/project.js";

await withStack(async ({ ports, sql, key }) => {
  const http = globalThis.fetch;
  const secret = randomBytes(32).toString("hex");
  const old = process.env.AVENTURE_SECRET;
  process.env.AVENTURE_SECRET = secret;
  const user = {
    email: "chronos-" + randomUUID() + "@example.test",
    password: randomBytes(20).toString("hex"),
  };
  const request = async (url, params, token) => {
    assert.equal(new URL(url).hostname, "127.0.0.1");
    const response = await http(url, {
      method: "POST",
      redirect: "error",
      headers: {
        apikey: key,
        "content-type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(params),
    });
    assert(response.ok, "Local service returned " + response.status);
    return response.json();
  };
  await request(ports.auth + "/signup", user);
  sql(`insert into auth.identities(user_id, provider_id, provider, identity_data, created_at, updated_at)
        select id, id::text, 'custom:coros', jsonb_build_object('sub', id::text), now(), now()
        from auth.users;
        insert into adventure_private.config(digest) values(encode(sha256(convert_to('${secret}','UTF8')),'hex'));`);
  const credentials = await request(ports.auth + "/token?grant_type=password", user);
  const owner = credentials.user.id,
    avatar = randomUUID(),
    lineage = randomUUID();
  const token = credentials.access_token;
  const seed = await request(
    ports.rest + "/rpc/adventure_sync",
    {
      p_owner: owner,
      p_adventure: lineage,
      p_write: randomUUID(),
      p_revision: 0,
      p_payload: JSON.stringify({
        avatar: { id: avatar, name: "Joueuse locale" },
        simulation: {},
        runner: {},
        journey: { drops: 99999 },
      }),
    },
    token,
  );
  assert.equal(seed.id, lineage);
  assert.notEqual(seed.id, avatar);
  const denied = await http(ports.rest + "/rpc/adventure_verified", {
    method: "POST",
    redirect: "error",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ p_owner: owner, p_avatar: avatar, p_write: null }),
  });
  assert.equal(denied.status, 403);
  globalThis.fetch = async (url, options) => {
    const u = new URL(url);
    if (u.hostname === "api.open-meteo.com") throw Error("Offline test");
    assert.equal(u.origin, SUPABASE_URL);
    const [, name, path] = /^\/(auth|rest)\/v1(\/.*)$/.exec(u.pathname);
    return http(ports[name] + path, {
      ...options,
      redirect: "error",
      headers: { ...options.headers, apikey: key },
    });
  };
  const { api } = await import("../server/api.mjs");
  const listener = createServer(api({}));
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const url = "http://127.0.0.1:" + listener.address().port + "/api/aneto";
  async function send(body, status = 200, session = token) {
    const r = await http(url, {
      method: "POST",
      headers: { authorization: "Bearer " + session, "x-aventure": "1", "content-type": "application/json" },
      body: JSON.stringify({ owner, avatar, ...body }),
    });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  }
  try {
    await send({ op: "read" }, 401, "invalid");
    await send({ op: "read", owner: randomUUID() }, 400);
    const line = "start:besurta-sentier";
    const fresh = await send({ op: "begin", nonce: randomUUID(), line, revision: 0 });
    assert.equal(fresh.display.drops, 0);
    const [x, y] = fresh.display.position;
    const inputs = [{ aim: [x + 1, y], effort: 65, boost: false }];
    await wait(340);
    const batch = { op: "walk", revision: 1, nonce: randomUUID(), inputs };
    const walked = await send(batch);
    assert.equal(walked.display.seconds, 1);
    assert.deepEqual(await send(batch), walked);
    assert.equal(walked.revision, 2);
    assert(walked.display.distance > 0 && walked.display.distance <= 1.01);
    await send({ ...batch, nonce: randomUUID() }, 400);
    await send({ ...batch, nonce: randomUUID(), revision: 2, proofs: [] }, 400);
    assert.equal((await send({ op: "read" })).revision, 2);
    console.log("HTTP, GoTrue, six migrations, PostgREST et simulation native validés.");
  } finally {
    listener.close();
    globalThis.fetch = http;
    if (old === undefined) delete process.env.AVENTURE_SECRET;
    else process.env.AVENTURE_SECRET = old;
  }
});

import { collect, issuers, reader } from "../_shared/coros/data.js";

class Failure extends Error {
  constructor(code, status = 503) {
    super(code);
    this.status = status;
  }
}
const text = new TextEncoder();
const encode = (bytes) => btoa(String.fromCharCode(...bytes));
const decode = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
const valid = (str) => typeof str === "string" && str.length > 0 && str.length <= 8192;

// Bind the ciphertext to both its owner and the specific consent. A copied
// row or a grant from a previous connection cannot be used for another link.
async function vault(key, uid, link) {
  const aes = await crypto.subtle.importKey("raw", decode(key), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const params = (iv) => ({
    name: "AES-GCM",
    iv,
    additionalData: text.encode("coros:v1:" + uid + ":" + link),
  });
  return {
    async seal(value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cipher = await crypto.subtle.encrypt(params(iv), aes, text.encode(JSON.stringify(value)));
      return encode(iv) + "." + encode(new Uint8Array(cipher));
    },
    async open(sealed) {
      const [iv, cipher] = sealed.split(".");
      const data = await crypto.subtle.decrypt(params(decode(iv)), aes, decode(cipher));
      return JSON.parse(new TextDecoder().decode(data));
    },
  };
}

async function exchange(issuer, client, fields) {
  if (!issuers.has(issuer) || !valid(client)) throw new Failure("invalid_request", 400);
  const response = await fetch(issuer + "/oauth2/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ client_id: client, ...fields }),
  });
  const result = await response.json();
  if (result.error === "invalid_grant" || result.error === "invalid_client")
    throw new Failure("reconnect", 409);
  if (
    !response.ok ||
    !valid(result.access_token) ||
    !valid(result.refresh_token) ||
    !(Number(result.expires_in) > 0)
  )
    throw new Failure("oauth_failed");
  return {
    issuer,
    client,
    access: result.access_token,
    refresh: result.refresh_token,
    expires: Date.now() + Number(result.expires_in) * 1000,
  };
}

// Validate the bearer with Auth before using the server key. No user id,
// database URL or table filter comes from the request body.
async function account(config, bearer) {
  if (!/^Bearer [^\s]+$/i.test(bearer || "")) throw new Failure("login", 401);
  const auth = await fetch(config.url + "/auth/v1/user", {
    headers: { apikey: config.serviceKey, Authorization: bearer },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!auth.ok) throw new Failure("login", 401);
  const { id: uid, is_anonymous } = await auth.json();
  if (is_anonymous || !/^[0-9a-f-]{36}$/i.test(uid)) throw new Failure("login", 401);
  async function db(method = "GET", body, revision) {
    const url = new URL(config.url + "/rest/v1/coros_connections");
    if (method !== "POST") url.searchParams.set("user_id", "eq." + uid);
    if (revision) url.searchParams.set("revision", "eq." + revision);
    const res = await fetch(url, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        apikey: config.serviceKey,
        Authorization: "Bearer " + config.serviceKey,
        Prefer: "return=representation",
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
    });
    if (res.status === 409) throw new Failure("busy", 409);
    if (!res.ok) throw new Failure("storage");
    const [row] = await res.json();
    if (!row && (revision || method === "POST")) throw new Failure("busy", 409);
    return row;
  }
  return { uid, db };
}

const status = (row) => ({ link: row?.link_id || null, lastRead: row?.last_read_at || null });

async function dispatch({ uid, db }, key, origin, input) {
  const { action } = input;
  if (action === "disconnect") {
    const current = await db();
    if (current) {
      if (current.link_id !== input.link) throw new Failure("busy", 409);
      await db("DELETE", undefined, current.revision);
    }
    return status(null);
  }
  if (!key || decode(key).length !== 32) throw new Failure("configuration");
  const row = await db();
  if (action === "status") return status(row);
  if (action === "link") {
    const { issuer, client, code, verifier } = input;
    if (
      !valid(code) ||
      !valid(verifier) ||
      !/^[a-zA-Z0-9_-]{43}$/.test(verifier) ||
      input.consent !== true
    )
      throw new Failure("invalid_request", 400);
    if (row) throw new Failure("busy", 409);
    const tokens = await exchange(issuer, client, {
      grant_type: "authorization_code",
      code,
      redirect_uri: origin + "/coros-return.html",
      code_verifier: verifier,
    });
    const link_id = crypto.randomUUID();
    const sealed = await (await vault(key, uid, link_id)).seal(tokens);
    return status(await db("POST", { user_id: uid, link_id, sealed }));
  }
  if (action !== "read") throw new Failure("invalid_request", 400);
  if (!row || row.link_id !== input.link) throw new Failure("reconnect", 409);
  if (Date.parse(row.busy_until) > Date.now()) throw new Failure("busy", 409);

  // Acquire a short lease by compare-and-swap before using rotating refresh
  // tokens. A concurrent disconnect or relink invalidates all later writes.
  let revision = crypto.randomUUID();
  await db(
    "PATCH",
    { revision, busy_until: new Date(Date.now() + 150000).toISOString() },
    row.revision,
  );
  async function patch(values) {
    const next = crypto.randomUUID();
    const saved = await db("PATCH", { ...values, revision: next }, revision);
    revision = next;
    return saved;
  }
  const release = { busy_until: new Date(0).toISOString() };
  try {
    const box = await vault(key, uid, row.link_id);
    let grant = await box.open(row.sealed);
    const renew = async () => {
      grant = await exchange(grant.issuer, grant.client, {
        grant_type: "refresh_token",
        refresh_token: grant.refresh,
      });
      // Persist the rotated pair immediately, even if a subsequent read fails.
      await patch({ sealed: await box.seal(grant) });
    };
    const expired = grant.expires <= Date.now() + 120000;
    if (expired) await renew();
    const signal = AbortSignal.timeout(65000);
    const read = () => collect(reader(grant.issuer, grant.access, signal), signal, () => {});
    let data;
    try {
      data = await read();
    } catch (e) {
      if (e.status !== 401 || expired) throw e;
      await renew();
      data = await read();
    }
    const saved = await patch({ ...release, last_read_at: new Date().toISOString() });
    return { ...status(saved), ...data };
  } catch (e) {
    if ((e instanceof Failure && e.message === "reconnect") || e.status === 401) {
      await db("DELETE", undefined, revision);
      throw new Failure("reconnect", 409);
    }
    await patch(release);
    throw e;
  }
}

export function handler(config) {
  const origins = config.origins
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return async (request) => {
    const origin = request.headers.get("Origin");
    if (!origin || !origins.includes(origin)) return new Response(null, { status: 403 });
    const headers = {
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
      "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Cache-Control": "no-store",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return new Response(null, { status: 405, headers });
    try {
      const user = await account(config, request.headers.get("Authorization"));
      const input = await request.json();
      const result = await dispatch(user, config.key, origin, input);
      return Response.json(result, { headers });
    } catch (e) {
      // Never forward Auth, database, OAuth or health payloads in errors or logs.
      const error = e instanceof Failure ? e : new Failure("unavailable");
      return Response.json({ error: error.message }, { status: error.status, headers });
    }
  };
}

import { timingSafeEqual } from "node:crypto";

const stravaReturn = "https://pyrenees-3d.vercel.app/strava-login.html";
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const fail = (status, error) => Response.json({ error }, { status, headers });

function credentials(req, form) {
  const auth = req.headers.get("authorization");
  if (!auth) return [form.get("client_id"), form.get("client_secret")];
  if (!auth.startsWith("Basic ")) return [];
  try {
    return atob(auth.slice(6)).split(":").map(decodeURIComponent);
  } catch {
    return [];
  }
}

function authorized(secret, key) {
  if (!/^[a-f0-9]{64}$/.test(key) || !/^[a-f0-9]{64}$/.test(secret)) return false;
  const bytes = new TextEncoder();
  return timingSafeEqual(bytes.encode(secret), bytes.encode(key));
}

// Strava accepts callbacks on the game's domain. Only the destination is
// translated. Supabase still generates and verifies the state and PKCE pair.
function authorize(params, config) {
  if (!/^\d+$/.test(config.strava.id) || !config.strava.secret) return fail(503, "unavailable");
  if (params.get("redirect_uri") !== config.callback || !params.get("state") ||
      params.get("client_id") !== "pyrenees-strava" || params.get("response_type") !== "code" ||
      params.get("code_challenge_method") !== "S256" || !params.get("code_challenge"))
    return fail(400, "invalid_request");
  const url = new URL("https://www.strava.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: config.strava.id,
    redirect_uri: stravaReturn,
    response_type: "code",
    scope: "read",
    state: params.get("state"),
    code_challenge_method: "S256",
    code_challenge: params.get("code_challenge"),
  });
  return new Response(null, { status: 302, headers: { ...headers, Location: url.href } });
}

export async function login(req, config, send = fetch) {
  const { pathname, searchParams } = new URL(req.url);
  if (pathname === "/sport-login/authorize" && req.method === "GET") return authorize(searchParams, config);
  const strava = pathname === "/sport-login/strava";
  if (!strava && pathname !== "/sport-login/coros") return fail(404, "not_found");
  if (req.method !== "POST") return fail(405, "invalid_request");
  if (!req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
    return fail(400, "invalid_request");
  const form = new URLSearchParams(await req.text());
  const [id, secret] = credentials(req, form);
  const client = strava ? config.strava : config.coros;
  if (!client.id || id !== (strava ? "pyrenees-strava" : client.id) || !authorized(secret, client.key))
    return fail(401, "invalid_client");
  const verifier = form.get("code_verifier");
  if (form.get("grant_type") !== "authorization_code" || form.get("redirect_uri") !== config.callback ||
      !form.get("code") || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return fail(400, "invalid_request");

  // Authenticate Supabase locally. COROS issues a public PKCE client and
  // Strava's own secret never leaves this function except to its token endpoint.
  const body = new URLSearchParams({
    client_id: client.id,
    code: form.get("code"),
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: strava ? stravaReturn : config.callback,
  });
  if (strava) {
    if (!client.secret) return fail(503, "unavailable");
    body.set("client_secret", client.secret);
  } else {
    body.set("resource", "https://mcpeu.coros.com/mcp");
  }
  try {
    const response = await send(strava ? "https://www.strava.com/oauth/token" : "https://mcpeu.coros.com/oauth2/token", {
      method: "POST", body, redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return fail(400, "invalid_grant");
    const { access_token } = await response.json();
    if (typeof access_token !== "string" || !access_token) return fail(502, "invalid_response");
    return Response.json({ access_token, token_type: "Bearer" }, { headers });
  } catch {
    return fail(502, "unavailable");
  }
}

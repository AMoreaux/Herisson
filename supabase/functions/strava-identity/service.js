// UserInfo for Supabase Auth's custom:strava provider. No Supabase credentials
// or import grants here. Only Strava's own response can identify the athlete.
export async function identity(request, send = fetch) {
  const headers = { "Cache-Control": "no-store" };
  const reject = (status) => new Response(null, { status, headers });
  if (request.method !== "GET") return reject(405);
  const authorization = request.headers.get("authorization");
  if (!/^Bearer [^\s,]{1,2048}$/i.test(authorization || "")) return reject(401);
  try {
    const response = await send("https://www.strava.com/api/v3/athlete", {
      headers: { Authorization: authorization },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return reject(response.status === 401 ? 401 : 502);
    const { id } = await response.json();
    if (!Number.isSafeInteger(id) || id <= 0) return reject(502);
    return Response.json({ sub: String(id) }, { headers });
  } catch {
    return reject(502);
  }
}

import { handler } from "./service.js";

Deno.serve(
  handler({
    url: Deno.env.get("SUPABASE_URL"),
    serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    client: Deno.env.get("STRAVA_CLIENT_ID"),
    secret: Deno.env.get("STRAVA_CLIENT_SECRET"),
    key: Deno.env.get("STRAVA_TOKEN_KEY"),
    origins: Deno.env.get("STRAVA_ORIGINS") || "https://pyrenees-3d.vercel.app",
  }),
);

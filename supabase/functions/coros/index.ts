import { handler } from "./service.js";

Deno.serve(
  handler({
    url: Deno.env.get("SUPABASE_URL"),
    serviceKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    key: Deno.env.get("COROS_TOKEN_KEY"),
    origins: Deno.env.get("COROS_ORIGINS") || "https://pyrenees-3d.vercel.app",
  }),
);

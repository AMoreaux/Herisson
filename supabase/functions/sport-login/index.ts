import { login } from "./service.js";

const env = Deno.env;
const config = {
  callback: env.get("SUPABASE_URL") + "/auth/v1/callback",
  strava: {
    id: env.get("STRAVA_CLIENT_ID"),
    secret: env.get("STRAVA_CLIENT_SECRET"),
    key: env.get("STRAVA_LOGIN_KEY"),
  },
  coros: { id: env.get("COROS_LOGIN_ID"), key: env.get("COROS_LOGIN_KEY") },
};
Deno.serve((request) => login(request, config));

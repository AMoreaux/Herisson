import { stat } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { cdn } from "./public-assets.mjs";

const dist = resolve(process.argv[2] || "crates/pyren3d-viewer/dist");
await stat(resolve(dist, "terrain-v2.bin"));
export const origin = "https://game.test";
export const userId = "e08e1e9d-ef44-4db4-b632-ac3181596225";
const auth = `export function createClient() {
  const id = "${userId}";
  const user = { id, identities: [{ id, user_id: id, provider: "custom:strava" }], user_metadata: {}, app_metadata: {}, email: "" };
  return {
    auth: {
      getSession: async () => ({data: {session: {user, access_token: "test"}}}),
      getUser: async () => ({data: {user}}),
      onAuthStateChange: () => ({data: {subscription: {unsubscribe() {}}}})
    },
    rpc: async () => ({data: null})
  };
}`;
export async function routes(route) {
  const url = new URL(route.request().url());
  if (url.hostname === "esm.sh" && url.pathname.startsWith("/@supabase/")) {
    return route.fulfill({ contentType: "text/javascript", body: auth, headers: { "Access-Control-Allow-Origin": "*" } });
  }
  // CI builds the same content-addressed asset URLs as production. Serve
  // their files from this local release, without contacting the CDN.
  const asset = url.href.startsWith(cdn) && url.pathname.match(/^\/public\/[a-f0-9]{64}(\/.*)$/);
  if (asset) url.pathname = asset[1];
  else if (url.origin !== origin) return route.abort();
  const file = resolve(dist, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1)));
  if (!file.startsWith(dist + sep) || !(await stat(file).catch(() => null))?.isFile()) {
    return route.fulfill({ status: 404, body: "" });
  }
  return route.fulfill({ path: file, headers: { "Access-Control-Allow-Origin": "*" } });
}

import { readFileSync } from "node:fs";
import { exchange } from "../../server/cloud.mjs";

// A remote sandbox must be forwarded to the same loopback port. Never
// accept a project URL from credentials or use the deployed origin/key.
export function sandbox() {
  const { secret, key, users } = JSON.parse(readFileSync(new URL("../../target/aneto-load.json", import.meta.url)));
  const rpc = exchange(secret, (url, options) => {
    const path = new URL(url).pathname;
    return fetch("http://127.0.0.1:57421" + path, { ...options, headers: { ...options.headers, apikey: key } });
  });
  return { secret, key, users, rpc };
}

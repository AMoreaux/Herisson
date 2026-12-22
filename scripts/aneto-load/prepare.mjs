// Feed only the status JSON of a fresh local Supabase CLI project on the
// sandbox ports. Never install a scheduler or contact a deployed service.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const { ANON_KEY, API_URL, JWT_SECRET, DB_URL } = JSON.parse(readFileSync(0, "utf8"));
assert.ok(API_URL === "http://127.0.0.1:57421", "Expected sandbox API");
assert.ok(DB_URL === "postgresql://postgres:postgres@127.0.0.1:57422/postgres", "Expected sandbox database");
assert.ok(ANON_KEY && JWT_SECRET);

const file = new URL("../../target/aneto-load.json", import.meta.url);
mkdirSync(new URL(".", file), { recursive: true });
assert.ok(!existsSync(file), "A fixture already exists in target/aneto-load.json");
const secret = randomBytes(32).toString("hex");
const digest = createHash("sha256").update(secret).digest("hex");
const migration = (name, stop) => {
  const sql = readFileSync(new URL("../../supabase/migrations/" + name + ".sql", import.meta.url), "utf8");
  const part = stop ? sql.slice(0, sql.indexOf(stop)) : sql;
  assert.ok(!stop || sql.includes(stop));
  assert.doesNotMatch(part, /https?:|cron\.|net\.http/i);
  return part.replace(/^begin;|^commit;/gm, "");
};

// Test identities exist only in this fixture. Supabase Realtime evaluates
// the actual topic policies against these short-lived local JWTs.
function account() {
  const uid = randomUUID();
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const claims = { sub: uid, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 };
  const data = encode({ alg: "HS256", typ: "JWT" }) + "." + encode(claims);
  const token = data + "." + createHmac("sha256", JWT_SECRET).update(data).digest("base64url");
  return { uid, token };
}

const input = [
  "begin;",
  // CREATE SCHEMA refuses an existing Aneto installation, including a previous run.
  migration("20261216150000_aneto", "-- No background HTTP calls"),
  migration("20261216180000_aneto_realtime", "create function aneto_private.simulate()"),
  migration("20261218090000_aneto_directory"),
  migration("20261218120000_aneto_speed"),
  migration("20261218130000_aneto_active_bibs"),
  migration("20261218170000_aneto_delete"),
  "insert into aneto_private.config(digest,tick) values ('" + digest + "',repeat('0',64));",
  "notify pgrst, 'reload schema';",
  "commit;",
].join("\n");
execFileSync("docker", ["exec", "-i", "supabase_db_cretes-load", "psql", "-Xq", "-U", "postgres",
  "-v", "ON_ERROR_STOP=1"], { input, stdio: ["pipe", "ignore", "inherit"] });
writeFileSync(file, JSON.stringify({
  secret, key: ANON_KEY, users: Array.from({ length: 11 }, account),
}), { flag: "wx", mode: 0o600 });

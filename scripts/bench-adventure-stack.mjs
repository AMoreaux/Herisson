// Disposable Supabase services for the network benchmark. Use only a local
// socket, a fresh Docker config, ephemeral secrets and random loopback ports.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

export const images = {
  postgres: "postgres:18.4-bookworm",
  auth: "supabase/gotrue:v2.189.0",
  rest: "postgrest/postgrest:v13.0.7",
  realtime: "supabase/realtime:v2.68.0",
};

const secret = (size = 32) => randomBytes(size).toString("hex");
function token(key) {
  const part = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const payload =
    part({ alg: "HS256", typ: "JWT" }) +
    "." +
    part({ role: "anon", iss: "supabase", exp: Math.floor(Date.now() / 1000) + 7200 });
  return payload + "." + createHmac("sha256", key).update(payload).digest("base64url");
}

export async function withStack(run) {
  const socket = ["/var/run/docker.sock", join(process.env.HOME, ".docker/run/docker.sock")].find(existsSync);
  assert(socket, "Start the local Docker engine");
  const config = mkdtempSync(join(tmpdir(), "aventure-local-"));
  function docker(args, input, check = true) {
    const result = spawnSync("docker", args, {
      env: { PATH: process.env.PATH, HOME: config, DOCKER_HOST: "unix://" + socket, DOCKER_CONFIG: config },
      input,
      encoding: "utf8",
      timeout: 30000,
    });
    if (check && result.status !== 0)
      throw Error("docker " + args[0] + " failed: " + (result.stderr || result.error));
    return (result.stdout || "").trim();
  }
  const network = "aventure-" + secret(8);
  const names = new Map();
  const ports = {};
  const jwt = secret(),
    password = secret();
  const uri = "postgres://postgres:" + password + "@db:5432/postgres";
  function clean() {
    const failures = [];
    for (const id of [...names.values()].reverse()) {
      if (!docker(["rm", "-fv", id], "", false)) failures.push(id);
    }
    names.clear();
    if (created && !docker(["network", "rm", network], "", false)) failures.push(network);
    rmSync(config, { force: true, recursive: true });
    if (failures.length) throw Error("Docker cleanup failed for " + failures.join(", "));
  }
  const stop = () => {
    clean();
    process.exit(130);
  };
  let created = false;
  function start(name, port, vars, extra = [], command = []) {
    const id = docker([
      "run",
      "--pull=never",
      "-d",
      "--network",
      network,
      "--name",
      network + "-" + name,
      ...(port ? ["-p", "127.0.0.1::" + port] : []),
      ...Object.entries(vars).flatMap(([k, v]) => ["-e", k + "=" + v]),
      ...extra,
      images[name],
      ...command,
    ]);
    names.set(name, id);
    if (port) {
      const binding = docker(["port", id, String(port)]);
      assert.match(binding, /^127\.0\.0\.1:\d+$/);
      ports[name] = "http://" + binding;
    }
  }
  function sql(statement) {
    return docker(
      [
        "exec",
        "-i",
        names.get("postgres"),
        "psql",
        "-XAtq",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "postgres",
      ],
      statement,
    );
  }
  async function ready(name, test) {
    let last;
    for (let i = 0; i < 80; ++i) {
      try {
        if (await test()) return;
      } catch (e) {
        last = e;
      }
      await wait(300);
    }
    const logs = docker(["logs", "--tail", "18", names.get(name)], "", false);
    throw Error(name + " failed to start. " + (last?.message || "") + "\n" + logs.slice(-1800));
  }
  const probe = (name, path) =>
    ready(name, async () => (await fetch(ports[name] + path, { signal: AbortSignal.timeout(800) })).ok);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    docker(["network", "create", network]);
    created = true;
    start(
      "postgres",
      null,
      { POSTGRES_PASSWORD: password },
      ["--network-alias", "db", "--tmpfs", "/var/lib/postgresql:rw"],
      ["-c", "wal_level=logical"],
    );
    await ready("postgres", () =>
      docker(["exec", names.get("postgres"), "pg_isready", "-h", "127.0.0.1"], "", false).includes(
        "accepting connections",
      ),
    );
    sql(`
      create role anon;
      create role authenticated;
      create role service_role;
      create role supabase_realtime_admin;
      create role supabase_admin;
      create role authenticator login noinherit password '${password}';
      grant anon, authenticated to authenticator;
      create schema auth;
      create schema _realtime;
      create schema realtime;
      create schema extensions;
      create extension if not exists pgcrypto with schema extensions;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid
      $$;
      grant usage on schema auth to authenticated,anon;
    `);
    start("auth", 9999, {
      GOTRUE_API_HOST: "0.0.0.0",
      GOTRUE_API_PORT: "9999",
      API_EXTERNAL_URL: "http://127.0.0.1:9999",
      GOTRUE_SITE_URL: "http://127.0.0.1",
      GOTRUE_DB_DRIVER: "postgres",
      GOTRUE_DB_DATABASE_URL: uri + "?search_path=auth&sslmode=disable",
      GOTRUE_JWT_SECRET: jwt,
      GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
      GOTRUE_JWT_EXP: "7200",
      GOTRUE_EXTERNAL_EMAIL_ENABLED: "true",
      GOTRUE_MAILER_AUTOCONFIRM: "true",
      GOTRUE_RATE_LIMIT_EMAIL_SENT: "1000",
    });
    start("realtime", 4000, {
      DB_HOST: "db",
      DB_NAME: "postgres",
      DB_PORT: "5432",
      DB_USER: "postgres",
      DB_PASSWORD: password,
      DB_ENC_KEY: secret(8),
      DB_AFTER_CONNECT_QUERY: "SET search_path TO _realtime",
      API_JWT_SECRET: jwt,
      SECRET_KEY_BASE: secret(64),
      RLIMIT_NOFILE: "4096",
      PORT: "4000",
      APP_NAME: "realtime",
      ERL_AFLAGS: "-proto_dist inet_tcp +S 2:2",
      SEED_SELF_HOST: "true",
      DNS_NODES: "",
      RUN_JANITOR: "true",
    });
    await probe("auth", "/health");
    await ready("realtime", () => sql("select to_regclass('realtime.messages') is not null;") === "t");
    sql(`alter table realtime.messages enable row level security;
        grant usage on schema realtime to authenticated;
        grant select,insert on realtime.messages to authenticated;`);
    for (const file of [
      "20261219120000_adventure_saves",
      "20261219121000_adventure_presence",
      "20261219122000_adventure_party",
      "20261219123000_adventure_records",
      "20261219125500_adventure_passages",
      "20261219130000_adventure_verified",
      "20261219140000_adventure_equipment",
      "20261221123000_adventure_calendar",
      "20261222120000_adventure_sessions",
      "20261222130000_adventure_expeditions",
      "20261223110000_adventure_belay",
    ]) {
      sql(readFileSync(new URL("../supabase/migrations/" + file + ".sql", import.meta.url), "utf8"));
    }
    start("rest", 3000, {
      PGRST_DB_URI: uri.replace("//postgres:", "//authenticator:"),
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: jwt,
      PGRST_LOG_LEVEL: "warn",
      PGRST_DB_POOL: 15,
    });
    await probe("rest", "/");
    await ready(
      "realtime",
      async () =>
        (
          await fetch(ports.realtime + "/api/tenants/realtime-dev/health", {
            headers: { Authorization: "Bearer " + token(jwt) },
            signal: AbortSignal.timeout(1500),
          })
        ).ok,
    );
    console.log("Disposable local services ready");
    return await run({ ports, key: token(jwt), sql });
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    clean();
  }
}

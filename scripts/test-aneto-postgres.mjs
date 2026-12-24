// Run only against a fresh, isolated container. Supabase-specific functions
// record HTTP and broadcast requests locally. No network or account required.
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { production } from "../server/cloud.mjs";
import { simulationFor } from "../server/simulation.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash, createHmac } from "node:crypto";

const image = "postgres:18.4-bookworm";
const container = execFileSync(
  "docker",
  ["run", "--pull=never", "--network", "none", "--rm", "-d", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", image],
  { encoding: "utf8" },
).trim();
const migration = (name) =>
  readFileSync(new URL("../supabase/migrations/" + name + ".sql", import.meta.url), "utf8");
try {
  for (let n = 0; ; n++) {
    try {
      execFileSync("docker", ["exec", container, "pg_isready", "-U", "postgres", "-h", "127.0.0.1"], {
        stdio: "ignore",
      });
      break;
    } catch (e) {
      if (n >= 80) throw e;
      await wait(250);
    }
  }
  const sql = (input) =>
    execFileSync(
      "docker",
      ["exec", "-i", container, "psql", "-qAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1"],
      { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    ).trim();

  sql(`
create role anon; create role authenticated;
create schema net; create schema cron;
create table cron.job(jobid bigserial primary key, jobname text, command text,
  username text default current_user, active boolean default true, schedule text);
create table cron.job_run_details(jobid bigint, username text default current_user, end_time timestamptz);
create function cron.schedule(text,text,text) returns bigint language sql as $$
  insert into cron.job(jobname,schedule,command) values ($1,$2,$3) returning jobid;
$$;
create function cron.alter_job(job_id bigint, schedule text default null, command text default null,
  database text default null, username text default null, active boolean default null)
returns void language sql as $$
  update cron.job j set schedule=coalesce($2,j.schedule),command=coalesce($3,j.command),
    active=coalesce($6,j.active) where jobid=$1 and j.username=current_user;
$$;
create table public.calls(headers jsonb);
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as 'insert into public.calls values ($2); select 1::bigint';
create schema auth;
create function auth.uid() returns uuid language sql as $$select current_setting('fake.uid',true)::uuid$$;
create function auth.jwt() returns jsonb language sql as $$select '{}'::jsonb$$;
create schema realtime;
create function realtime.topic() returns text language sql as $$select current_setting('fake.topic',true)$$;
create table realtime.messages(payload jsonb,event text,topic text, private boolean, extension text default 'broadcast',seq bigint generated always as identity);
alter table realtime.messages enable row level security;
grant usage on schema realtime,auth to anon,authenticated;
grant select,insert on realtime.messages to anon,authenticated;
create function realtime.send(jsonb,text,text,boolean) returns void language sql as $$insert into realtime.messages values($1,$2,$3,$4)$$;
`);
  const uid = (i) => "12345678-2222-4444-8444-00000000000" + i;
  const name = (id) => sql(`select raw_user_meta_data #>> '{pyrenees3d_bib,name}' from auth.users where id='${id}'`);
  const rename = (id, value) => sql(`update auth.users set raw_user_meta_data =
    jsonb_set(raw_user_meta_data,'{pyrenees3d_bib,name}',to_jsonb('${value}'::text)) where id='${id}'`);
  sql(`
    create table auth.users(id uuid primary key, raw_user_meta_data jsonb, deleted_at timestamptz);
    insert into auth.users values ('${uid(1)}','{"pyrenees3d_bib":{"name":"Ana"}}'), ('${uid(2)}',null);
  `);
  sql(migration("20261218150000_unique_bib_names"));
  assert.equal(name(uid(1)), "Ana");
  assert.ok(name(uid(2)));
  assert.throws(() => rename(uid(2), " ANA "), /duplicate key/);
  rename(uid(2), "Maël Trail");
  assert.throws(() => rename(uid(1), "mae\u0308l  trail"), /duplicate key/);
  assert.equal(name(uid(1)), "Ana");
  assert.equal(sql(`set role authenticated; set fake.uid='${uid(1)}';
    select public.bib_name_taken('ANA'), public.bib_name_taken('MAËL TRAIL')`), "f|t");
  assert.throws(() => sql("set role anon; select public.bib_name_taken('Ana')"), /permission denied/);
  assert.throws(() => sql("set role authenticated; select * from bib_private.names"), /permission denied/);
  rename(uid(2), "Tao");
  const auto = sql(`select bib_private.default_name('${uid(3)}',0)`);
  sql(`insert into auth.users values ('${uid(4)}','{"pyrenees3d_bib":{"name":"${auto}"}}'), ('${uid(3)}',null)`);
  assert.notEqual(name(uid(3)), auto);
  sql(`delete from auth.users where id='${uid(4)}'`);
  rename(uid(3), "");
  assert.equal(name(uid(3)), auto);
  sql(`update auth.users set deleted_at=now() where id='${uid(3)}'`);
  assert.equal(sql("select count(*) from bib_private.names"), "2");
  sql(migration("20261216150000_aneto").replace(/^create extension.+$/gm, ""));
  sql(migration("20261216180000_aneto_realtime"));
  sql(migration("20261216181000_aneto_scheduler_history"));
  sql(migration("20261218090000_aneto_directory"));
  sql(migration("20261218120000_aneto_speed"));
  sql(migration("20261218130000_aneto_active_bibs"));
  sql(migration("20261218170000_aneto_delete"));
  const schedule = (live, alerts) => {
    assert.equal(sql("select active,schedule from cron.job where jobname='aneto-simulation'"),
      (live ? "t" : "f") + "|6 seconds");
    assert.equal(sql("select active,schedule from cron.job where jobname='aneto-maintenance'"),
      alerts ? "t|30 seconds" : "t|0 * * * *");
  };
  // Install during an existing race, then exercise expiry and cascading deletes.
  const future = (id) => `insert into aneto_private.rooms values
    ('${id}',1,now()+interval '2 days',jsonb_build_object('start',
      floor(extract(epoch from now()+interval '1 day')*1000),'players','[]'::jsonb));`;
  sql(`${future("scheduled")}
    insert into aneto_private.follows(id,endpoint,owner,data,level,due,expires)
      values('scheduled','device','runner','{}','all',now(),now()-interval '1 minute');`);
  sql(migration("20261224140000_aneto_idle_scheduler"));
  schedule(true, true);
  sql("select aneto_private.maintain(); select aneto_private.simulate()");
  assert.equal(sql("select count(*) from public.calls"), "0", "future race and expired alert");
  schedule(true, false);
  sql(`${future("second")} delete from aneto_private.rooms where id='scheduled';`);
  schedule(true, false);
  // A final notification can outlive the simulation. Keep its own timer alive.
  sql(`insert into aneto_private.follows(id,endpoint,owner,data,level,due,expires)
      values('second','device','runner','{}','all',now()+interval '1 minute',now()+interval '2 hours');
    delete from aneto_private.live where id='second';`);
  schedule(false, true);
  sql("delete from aneto_private.rooms where id='second'");
  schedule(false, false);
  sql(`begin; ${future("rollback")} rollback;`);
  schedule(false, false);
  sql(`
    insert into cron.job_run_details(jobid,end_time)
      select jobid,now()-interval '8 days' from cron.job;
    insert into cron.job_run_details(jobid,end_time)
      select jobid,now() from cron.job where jobname='aneto-simulation';
    insert into cron.job_run_details(jobid,username,end_time)
      select jobid,'other',now()-interval '8 days' from cron.job where jobname='aneto-maintenance';
  `);
  sql(sql("select command from cron.job where jobname='aneto-simulation-history'"));
  assert.equal(sql("select count(*) from cron.job_run_details"), "3");
  assert.equal(sql(`select count(*) from cron.job_run_details join cron.job using(jobid)
    where jobname in ('aneto-simulation','aneto-maintenance') and job_run_details.username=current_user
      and end_time<now()-interval '7 days'`), "0");
  const secret = "a".repeat(64),
    tickKey = createHmac("sha256", secret).update("schedule").digest("hex");
  sql(
    "insert into aneto_private.config(digest,tick) values(encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),'" +
      tickKey +
      "')",
  );
  const literal = (text) => "'" + text.replaceAll("'", "''") + "'";
  const rpc = (op, p = {}) =>
    JSON.parse(
      sql(`
    set role anon;
    set request.headers='{"x-aneto-secret":"${secret}"}';
    select public.${op === "delete" ? "aneto_delete(" + literal(p.id) + ")::text"
      : op === "directory" ? "aneto_directory()"
      : (op.startsWith("live_") ? "aneto_live" : "aneto_exchange") +
        "(" + literal(op) + "," + literal(JSON.stringify(p)) + "::jsonb)"};
  `) || "null",
    );
  assert.throws(() => sql("set role anon;select public.aneto_live('live_claim','{}')"), /Access denied/);
  const start = Date.now() - 400000;
  let now = start - 20000;
  const notifications = [];
  const service = production({ secret, vapid: { privateKey: "unused", publicKey: "unused" } }, rpc, {
    clock: () => now,
    send: async (_, data) => notifications.push(JSON.parse(data)),
    sport: async () => Response.json({ link: "fixture" }),
    identify: async (id, registering) => ({ uid: id, name: registering && name(id) }),
    deletionDigest: createHash("sha256").update(uid(3)).digest("hex"),
  });
  const http = createServer(service.handle).listen(0, "127.0.0.1");
  await once(http, "listening");
  const url = "http://127.0.0.1:" + http.address().port + "/api/aneto";
  const call = async (i, p, status = 200) => {
    const r = await fetch(url, {
      method: "POST",
      headers: { authorization: uid(i), "content-type": "application/json" },
      body: JSON.stringify(p),
    });
    const result = await r.json();
    assert.equal(r.status, status, JSON.stringify(result));
    return result;
  };
  const tick = async () => {
    const r = await fetch(url, {
      method: "POST",
      headers: { "x-aneto-tick": tickKey, "x-aneto-simulation": "1" },
    });
    assert.equal(r.status, 204);
  };
  const plan = {
    flasks: 2,
    gels: 6,
    climb: 62,
    descent: 68,
    poles: false,
    jacket: true,
    refill: true,
    fuel: 50,
  };
  try {
    const { id, stream } = await call(1, { op: "create", name: "Ana", mode: "strategie", plan, start });
    schedule(true, false);
    const two = await call(2, { op: "join", id, plan, name: "Tao" });
    const visible = (user, topic) =>
      JSON.parse(
        sql(
          "set role authenticated;set fake.uid='" +
            uid(user) +
            "';set fake.topic='" +
            topic +
            "';select coalesce(jsonb_agg(payload order by seq),'[]') from realtime.messages",
        ),
      );
    assert.equal(visible(1, two.stream).length, 0);
    assert.equal(visible(2, stream).length, 0);
    assert.equal(visible(1, stream).at(-1).bib, 1);
    assert.equal(visible(2, two.stream).at(-1).bib, 2);
    assert.throws(
      () => sql("set role authenticated;insert into realtime.messages(topic) values('" + stream + "')"),
      /row-level security/,
    );
    assert.equal(sql("select aneto_private.simulate(); select count(*) from public.calls"), "1");
    now = start + 6000;
    await tick();
    assert.equal(sql("select bool_and(private) from realtime.messages"), "t");
    const publicView = visible(3, "aneto:" + id).at(-1);
    assert.equal(publicView.phase, "live");
    assert.doesNotMatch(JSON.stringify(publicView), /ability|owner|water|plan|commands|bpm/);
    const first = rpc("live_claim");
    assert.equal(first.length, 1);
    assert.equal(rpc("live_claim").length, 0);
    const { room, frame: before } = rpc("live_load", { id, read: true });
    assert.deepEqual(room.simulation, simulationFor("aneto"));
    assert.doesNotMatch(JSON.stringify(before), /workerVersion|simulation|errorIndex/);
    now += 2000;
    const read = await call(2, { id, op: "read" });
    assert.equal(read.me.state.time, 6);
    assert.equal(read.serverNow, now);
    await call(1, { id, op: "act", action: "pace", value: 82, revision: 0 });
    assert.equal(visible(1, stream).at(-1).me.state.pace, 82);
    assert.equal(visible(2, two.stream).at(-1).me.state.pace, 62);
    before.shared.now = now + 1000;
    rpc("live_publish", { frames: [before] });
    const saved = rpc("live_load", { id, read: true });
    assert.equal(saved.frame.shared.version, 3);
    assert.deepEqual(saved.room.simulation, room.simulation);
    const code = (await call(1, { id, op: "pair" })).credential.token;
    const onPhone = async (token, op, fields = {}) =>
      fetch(url, {
        method: "POST",
        headers: { authorization: "Dossard " + token, "content-type": "application/json" },
        body: JSON.stringify({ id, op, ...fields }),
      });
    const paired = await onPhone(code, "scan");
    assert.equal(paired.status, 200);
    const device = (await paired.json()).credential.token;
    assert.equal((await onPhone(code, "scan")).status, 401);
    const view = await (await onPhone(device, "read")).json();
    assert.equal(view.me.state.pace, 82);
    assert.equal(view.stream, undefined);
    assert.equal(visible(1, stream).at(-1).me.phoneUntil, start + 43200000);
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/testing",
      keys: { auth: "a".repeat(22), p256dh: "b".repeat(87) },
    };
    const subscribe = (level) => onPhone(device, "alerts", { level, subscription });
    const dispatch = async () => {
      const result = await fetch(url, { method: "POST", headers: { "x-aneto-tick": tickKey } });
      assert.equal(result.status, 204);
    };
    assert.equal((await onPhone(code, "push-key")).status, 401);
    assert.equal((await onPhone(device, "push-key")).status, 200);
    assert.equal((await onPhone(device, "delete")).status, 401);
    assert.equal((await onPhone(device, "alerts", { level: "invalid", subscription })).status, 400);
    const test = await onPhone(device, "test-alert", { subscription });
    assert.equal(test.status, 200);
    const cookie = test.headers.get("set-cookie");
    assert.match(cookie, /Secure; HttpOnly; SameSite=Strict/);
    const resume = (room) =>
      fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Dossard appareil",
          cookie: cookie.split(";")[0],
        },
        body: JSON.stringify({ id: room, op: "read" }),
      });
    assert.equal((await resume(id)).status, 200);
    assert.equal((await resume("e".repeat(32))).status, 401);
    assert.equal((await onPhone(device, "test-alert", { subscription })).status, 400);
    assert.equal(sql("select count(*) from aneto_private.follows"), "0");
    assert.equal((await subscribe("key")).status, 200);
    schedule(true, true);
    sql("select aneto_private.maintain()");
    const alertTick = sql(`delete from public.calls where not headers ? 'x-aneto-simulation'
      returning headers->>'x-aneto-tick'`);
    assert.equal(alertTick, tickKey);
    await dispatch();
    assert.deepEqual(
      notifications.map((n) => n.key),
      ["test", "go"],
    );
    assert.ok(notifications.every((n) => n.id === id && n.mobile));
    assert.equal((await subscribe("off")).status, 200);
    schedule(true, false);
    assert.equal(sql("select count(*) from aneto_private.follows"), "0");
    assert.equal((await subscribe("all")).status, 200);
    const sent = sql("select payload from realtime.messages");
    const privateData =
      sql("select row_to_json(f) from aneto_private.follows f") + JSON.stringify(notifications);
    const journal = JSON.stringify(rpc("live_load", { id, read: true }));
    for (const token of [code, device]) {
      assert.ok(!sent.includes(token));
      assert.ok(!privateData.includes(token));
      assert.ok(!journal.includes(token));
    }
    await call(1, { id, op: "unpair" });
    assert.equal((await onPhone(device, "read")).status, 401);
    assert.equal((await resume(id)).status, 401);
    assert.equal((await subscribe("all")).status, 401);
    await dispatch();
    assert.equal(notifications.length, 2);
    assert.equal(sql("select count(*) from aneto_private.follows"), "0");
    schedule(true, false);
    now = start + 300000;
    const updated = await call(1, { id, op: "read" });
    const durable = rpc("live_load", { id, read: true });
    assert.equal(durable.room.players[0].checkpoint.at, 300);
    assert.equal(durable.room.players[0].checkpoint.revision, updated.me.revision);
    for (const payload of [updated, durable.frame, visible(1, stream), visible(3, "aneto:" + id)])
      assert.doesNotMatch(JSON.stringify(payload), /"checkpoint":\{|"resumedAt":|"needsCheckpoint":/);
    now += 43200000;
    await tick();
    schedule(false, false);
    const terminal = rpc("live_load", { id, read: true });
    assert.ok(terminal.room.players.every(p => !p.checkpoint));
    assert.equal(visible(1, stream).at(-1).refresh, true);
    assert.equal(sql("select count(*) from aneto_private.live"), "0");
    assert.equal((await call(1, { op: "read", id })).phase, "finished");
    assert.equal(sql("select aneto_private.simulate(); select count(*) from public.calls"), "1");
    assert.equal((await call(1, { op: "list" })).canDelete, undefined);
    assert.equal((await call(3, { op: "list" })).canDelete, true);
    await call(1, { op: "delete", id, uid: uid(3), canDelete: true }, 403);
    await call(3, { op: "delete", id: [id] }, 400);
    assert.throws(() => sql("set role anon; select public.aneto_delete('" + id + "')"), /Access denied/);
    assert.throws(() => sql("set role authenticated; select public.aneto_delete('" + id + "')"), /permission denied/);
    assert.equal((await call(1, { op: "list" })).races[0].id, id);

    const other = await call(2, { op: "create", name: "Tao", mode: "strategie", plan, start: now + 30000 });
    await call(1, { op: "join", id: other.id, name: "Ana", plan });
    now += 35000;
    assert.equal((await call(1, { op: "read", id: other.id })).phase, "live");
    const stale = rpc("live_load", { id: other.id, read: true });
    assert.ok(rpc("follow", { id: other.id, endpoint: "test", owner: "test", level: "all", start: now + 30000 }));
    assert.equal(sql("select count(*) from aneto_private.follows"), "1");
    schedule(true, true);
    assert.equal((await call(3, { op: "delete", id: other.id })).deleted, true);
    schedule(false, false);
    assert.equal(visible(2, other.stream).at(-1).refresh, true);
    assert.equal(visible(1, "aneto:" + other.id).at(-1).refresh, true);
    assert.equal(rpc("live_save", stale), false);
    rpc("live_publish", { frames: [stale.frame] });
    assert.equal((await call(2, { op: "read", id: other.id }, 400)).gone, true);
    assert.equal((await call(3, { op: "delete", id: other.id }, 400)).gone, true);
    assert.deepEqual((await call(2, { op: "list" })).races.map(r => r.id), [id]);
    await call(3, { op: "delete", id });
    for (const table of ["rooms", "live", "directory", "follows"])
      assert.equal(sql("select count(*) from aneto_private." + table), "0");
    console.log("PASS HTTP + actual Postgres, scheduler / RLS / stale batch / mobile bib / replay / deletion");
  } finally {
    service.close();
    http.close();
  }
} finally {
  execFileSync("docker", ["stop", "-t", "2", container], { stdio: "ignore" });
}

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { competitionJournal } from "../server/competition-cloud.mjs";
import { production } from "../server/cloud.mjs";

const config = {
  endpoint: "https://competition.fixture.workers.dev", secret: randomBytes(32).toString("hex"),
  vapid: { privateKey: "unused", publicKey: "unused" },
};
const empty = { races: [], tickets: [], alerts: [] };
const plan = { flasks: 2, gels: 6, fuel: 50, poles: false, jacket: true, refill: true, climb: 62, descent: 68 };

async function fixture(t, { failFirst = false } = {}) {
  let now = Date.now() - 60000;
  const ticks = [], notifications = [];
  const server = createServer((req, res) => {
    if (req.headers["x-competition-tick"]) {
      ticks.push(req.headers["x-competition-simulation"]);
      if (failFirst && ticks.length === 1) {
        res.writeHead(503).end();
        return;
      }
      now = Date.now();
    }
    return service.handle(req, res);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: [{ type: "ESModule", path: "competition.mjs" }],
    compatibilityDate: "2026-04-01",
    durableObjects: { COMPETITION: { className: "Competition", useSQLite: true } },
    bindings: { ORIGIN: origin, COMPETITION_SECRET: config.secret },
  }));
  const request = (url, opts) => mf.dispatchFetch(url, opts);
  const service = production(config, undefined, {
    request, clock: () => now,
    identify: async uid => ({ uid, name: uid }),
    sport: async () => Response.json({ link: "fixture" }),
    send: async (_, data) => notifications.push(JSON.parse(data)),
    deletionDigest: createHash("sha256").update("Ana").digest("hex"),
  });
  t.after(async () => {
    await mf.dispose();
    service.close();
    server.close();
  });
  const call = async (authorization, op, fields) => {
    const response = await fetch(origin + "/api/competition", {
      method: "POST", headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify({ op, ...fields }),
    });
    const data = await response.json();
    assert.equal(response.status, 200, JSON.stringify(data));
    return data;
  };
  const connect = (ticket, site = origin) => request(config.endpoint + "/live", {
    headers: { Upgrade: "websocket", Origin: site, "Sec-WebSocket-Protocol": "competition.v1, " + ticket },
  });
  const listen = async ticket => {
    const res = await connect(ticket);
    assert.equal(res.status, 101);
    const messages = [];
    res.webSocket.addEventListener("message", e => messages.push(JSON.parse(e.data)));
    res.webSocket.accept();
    t.after(() => res.webSocket.close());
    return messages;
  };
  return { request, call, listen, connect, ticks, notifications, rpc: competitionJournal(config, request).call };
}

test("import is one-shot, preserves large replays, scoped tickets and subscriptions", async t => {
  const { rpc, request } = await fixture(t);
  assert.equal((await request(config.endpoint + "/journal", { method: "POST", body: "{}" })).status, 403);
  const expires = Date.now() + 3600000;
  const id = "a".repeat(32);
  const room = { id, start: Date.now() - 1000, players: [], trace: "🏔".repeat(550000) };
  const seed = {
    races: [{ room, version: 5, due: null, expires }],
    tickets: [{ ticket: "one", entry: { uid: "Ana", until: expires }, expires }],
    alerts: [{ id, owner: "Ana", endpoint: "fixture", data: {}, level: "all", sent: ["go"], due: expires, expires }],
  };
  assert.equal(await rpc("seed", seed), true);
  assert.equal(await rpc("seed", empty), false);
  assert.equal((await rpc("live_load", { id })).room.trace.length, room.trace.length);
  assert.equal(await rpc("take", { ticket: "one", uid: "other" }), null);
  assert.equal((await rpc("take", { ticket: "one", uid: "Ana" })).uid, "Ana");
  assert.equal(await rpc("take", { ticket: "one", uid: "Ana" }), null);
  assert.equal(await rpc("live_save", { room, version: 4 }), false);
  assert.equal(await rpc("delete", { id }), true);
  assert.equal(await rpc("seed", seed), true);
  assert.equal(await rpc("live_load", { id }), null);
  assert.equal(await rpc("live_save", { room, version: 5 }), false);
  assert.deepEqual(await rpc("directory"), []);
});

test("a real alarm advances the Rust engine, isolates bibs and sends the start alert", async t => {
  const { rpc, call, listen, connect, ticks, notifications } = await fixture(t);
  await rpc("seed", empty);
  const start = Date.now() + 3500;
  const race = await call("Ana", "create", { name: "Ana", mode: "strategie", start, plan });
  const { id } = race;
  await call("Tao", "join", { id, name: "Tao", plan });
  const spectator = await call("Vic", "read", { id });
  assert.equal((await connect(race.stream.ticket, "https://other.invalid")).status, 403);
  assert.equal((await connect(race.stream.ticket.replace(/\.[a-f0-9]{64}\./, ".public."))).status, 403);
  const personal = await listen(race.stream.ticket);
  const shared = await listen(spectator.stream.ticket);
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/testing",
    keys: { auth: "a".repeat(22), p256dh: "b".repeat(87) },
  };
  await call("Ana", "alerts", { id, subscription, level: "all" });
  for (let i = 0; i < 160 && !personal.some(m => m.phase === "live"); i++) await wait(100);
  assert.ok(ticks.includes("1"));
  assert.equal(personal.at(-1)?.me?.plan.climb, 62);
  assert.equal(shared.at(-1)?.phase, "live");
  assert.ok(shared.every(m => !m.me && !m.personal && !m.bib));
  assert.equal((await call("Ana", "read", { id })).phase, "live");
  for (let i = 0; i < 50 && !notifications.some(n => n.key === "go"); i++) await wait(100);
  assert.equal(notifications.filter(n => n.key === "go").length, 1);
  await call("Ana", "delete", { id });
  assert.deepEqual(await rpc("directory"), []);
  assert.deepEqual(await rpc("due"), []);
  assert.deepEqual(await rpc("live_claim"), []);
  assert.equal(shared.at(-1)?.refresh, true);
});

test("an interrupted callback retries and an empty journal stays idle", async t => {
  const { rpc, ticks } = await fixture(t, { failFirst: true });
  const id = "b".repeat(32);
  const start = Date.now() + 200;
  await rpc("seed", {
    ...empty,
    races: [{ room: { id, start, players: [] }, version: 1, due: null, expires: start + 60000 }],
    alerts: [{ id, owner: "fixture", endpoint: "fixture", data: {}, level: "all",
      sent: ["go"], due: start, expires: start + 60000 }],
  });
  for (let i = 0; i < 350 && ticks.length < 2; i++) await wait(100);
  assert.deepEqual(ticks, ["0", "0"]);
  await rpc("delete", { id });
  await wait(1200);
  assert.equal(ticks.length, 2);
});

import { modules } from "./fixture.mjs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { basename } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { chromium, webkit } from "playwright";

const secret = randomBytes(32);
const origin = "http://127.0.0.1:8007";
const room = "a".repeat(64);
const config = JSON.parse(readFileSync(new URL("./wrangler.jsonc", import.meta.url)));

function ticket(seat, group = null, until = Date.now() + (group ? 3000 : 30000)) {
  const data = Buffer.from(JSON.stringify({ id: "p-" + seat, seat, key: String(seat).repeat(64), room: group, until }));
  return data.toString("hex") + "." + createHmac("sha256", secret).update(data).digest("hex");
}

async function start(t, site = origin) {
  const mf = new Miniflare(convertV4MiniflareOptions({
    modulesRoot: "..", modules, compatibilityDate: config.compatibility_date,
    durableObjects: { MASSIF: { className: "Massif", useSQLite: true } },
    bindings: { ORIGIN: site, RELAY_SECRET: secret.toString("hex") },
  }));
  t.after(() => mf.dispose());
  await mf.ready;
  return mf;
}

const handshake = (mf, proof, source = origin) => mf.dispatchFetch("https://massif.fixture.workers.dev/v1", {
  headers: { Upgrade: "websocket", Origin: source, "Sec-WebSocket-Protocol": "herisson.v1, " + proof },
});

async function join(mf, proof) {
  const response = await handshake(mf, proof);
  assert.equal(response.status, 101);
  const ws = response.webSocket, messages = [];
  ws.addEventListener("message", event => messages.push(JSON.parse(event.data)));
  ws.accept();
  return {
    ws, messages,
    send: data => ws.send(JSON.stringify(data)),
    positions: () => messages.filter(m => m.type === "position"),
    roster: () => messages.filter(m => m.type === "roster").at(-1)?.members,
  };
}

async function until(predicate) {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await wait(10);
  }
  assert.fail("Timed out waiting for relay");
}

test("seats, private rooms, replay, targeted invites, revocation and expiry in workerd", async t => {
  const mf = await start(t);
  const proof = ticket(0);
  for (const [credential, site] of [[proof, "https://other.invalid"], [proof + "00"], [ticket(1, room)], [ticket(2, null, 1)]])
    assert.equal((await handshake(mf, credential, site)).status, 403);
  const a = await join(mf, proof);
  assert.equal((await handshake(mf, proof)).status, 403);
  const b = await join(mf, ticket(1)), c = await join(mf, ticket(2));
  await until(() => a.roster()?.length === 3);
  const epoch = a.roster().find(p => p.seat === 0).epoch;
  const packet = { from: "p-0", v: 1, epoch, seq: 1, kind: "invite", to: ["p-1"], nonce: "invite" };
  for (const value of [{ ...packet, from: "p-1" }, packet, packet]) a.send({ type: "public", packet: value });
  await until(() => b.messages.some(m => m.type === "public"));
  a.send({ type: "party", ticket: ticket(0, room) });
  b.send({ type: "party", ticket: ticket(1, room) });
  c.send({ type: "party", ticket: ticket(2, "c".repeat(64)) });
  const point = { type: "position", x: 120, y: 712, from: "p-2", receipt: "forged" };
  await wait(50);
  a.send({ ...point, x: 999999 });
  a.send(point);
  await until(() => b.positions().length);
  assert.deepEqual(b.positions(), [{ type: "position", x: 120, y: 712, from: "p-0" }]);
  assert.equal(c.positions().length, 0);
  assert.equal(c.messages.filter(m => m.type === "public").length, 0);
  assert.equal(b.messages.filter(m => m.type === "public").length, 1);
  // Independent sockets have no cross-sender ordering. A public marker on
  // the same socket follows the synchronous revoke or position handler.
  async function marker(sender, recipient, seat, seq) {
    const { id, epoch } = sender.roster().find(p => p.seat === seat);
    sender.send({ type: "public", packet: { from: id, v: 1, epoch, seq, kind: "board" } });
    await until(() => recipient.messages.some(m => m.type === "public" && m.packet.from === id && m.packet.seq === seq));
  }
  b.send({ type: "party", ticket: null });
  await marker(b, a, 1, 1);
  a.send({ ...point, x: 121 });
  await marker(a, b, 0, 2);
  assert.deepEqual(b.positions().map(p => p.x), [120], "revoked");

  const expiry = Date.now() + 500;
  b.send({ type: "party", ticket: ticket(1, room, expiry) });
  // Verify that the short-lived grant took effect before testing expiry.
  for (let i = 0; i < 6 && !a.positions().length; i++) {
    b.send({ ...point, x: 122 });
    await wait(25);
  }
  assert.equal(a.positions()[0]?.x, 122, "temporary grant active");
  a.send({ ...point, x: 122 });
  await until(() => b.positions().some(p => p.x === 122));
  await wait(Math.max(0, expiry - Date.now()) + 10);
  a.send({ ...point, x: 123 });
  await marker(a, b, 0, 3);
  assert.deepEqual(b.positions().map(p => p.x), [120, 122], "expired");
  c.send({ type: "party", ticket: ticket(0, room) });
  await until(() => a.roster()?.length === 2);
  const reconnected = await join(mf, ticket(1));
  await until(() => reconnected.roster()?.length === 2);
  a.send(point);
  await wait(50);
  assert.equal(reconnected.positions().length, 0);
  a.ws.close();
  reconnected.ws.close();
});

test("ten active sockets isolate two groups of four and one pair", async t => {
  const mf = await start(t);
  const clients = await Promise.all(Array.from({ length: 10 }, (_, i) => join(mf, ticket(i))));
  await until(() => clients.every(c => c.roster()?.length === 10));
  const group = i => ["a", "b", "c"][Math.floor(i / 4)].repeat(64);
  for (const [i, client] of clients.entries())
    client.send({ type: "party", ticket: ticket(i, group(i)) });
  await wait(100);
  for (let frame = 0; frame < 5; frame++) {
    for (const [i, client] of clients.entries()) client.send({ type: "position", x: i, y: frame });
    await wait(240);
  }
  for (const [i, client] of clients.entries()) {
    const expected = clients.flatMap((_, j) => i !== j && group(i) === group(j) ? ["p-" + j] : []);
    const points = client.positions();
    assert.equal(points.length, expected.length * 5);
    assert.deepEqual([...new Set(points.map(p => p.from))].sort(), expected);
  }
  for (const client of clients) client.ws.close();
});

// Only the repository's temporary, socket-only Postgres cluster. The test
// bridge replaces PostgREST and the local avatar, not the RPCs or WebSockets.
function sql(input, variables = {}) {
  const socket = process.env.HERISSON_TEST_SOCKET;
  assert(socket?.startsWith("/") && /^advsql\.[A-Za-z0-9]+$/.test(basename(socket)));
  const args = Object.entries(variables).flatMap(([key, value]) => ["-v", key + "=" + value]);
  return execFileSync("psql", ["-XqAt", "-h", socket, "-U", "test_admin", "-v", "ON_ERROR_STOP=1", ...args, "postgres"],
    { input, encoding: "utf8" }).trim();
}

async function browserSeat(t, engine, seat, endpoint, site) {
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage(seat === 1 ? { viewport: { width: 1440, height: 900 } } :
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const owner = sql("select avatar(" + seat + ")");
  const calls = [];
  await page.exposeFunction("rpc", (name, args) => {
    assert(["adventure_massif", "adventure_seat", "adventure_party_live"].includes(name));
    const query = name === "adventure_party_live"
      ? "select public.adventure_party_live(:'session', :'owner', :'step', :'action')"
      : "select public." + name + "(:'owner', :'owner', :'session', :'leave')";
    const data = JSON.parse(sql("set role authenticated; set request.jwt.claim.sub=:'owner'; " + query + ";", {
      owner, session: args.p_session, leave: args.p_leave || false,
      step: JSON.stringify(args.p_step || {}), action: JSON.stringify(args.p_action || {}),
    }));
    if (name === "adventure_party_live") calls.push(data);
    return { data };
  });
  await page.goto(site);
  await page.evaluate(async ({ owner, seat, endpoint }) => {
    window.owner = document.body.dataset.account = owner;
    window.events = { frames: [], parties: [], private: 0, renewed: 0 };
    window.WebSocket = class extends WebSocket {
      constructor(url, protocols) {
        if (url !== "wss://massif.fixture.workers.dev/v1") throw Error("Unexpected origin");
        super(endpoint, protocols);
        window.socket = this;
        this.addEventListener("message", e => {
          const { type } = JSON.parse(e.data);
          if (type === "position") window.events.private++;
          if (type === "renewed") window.events.renewed++;
        });
      }
    };
    const user = { id: owner, identities: [{ provider: "custom:coros", user_id: owner, id: "local" }] };
    window.api = {
      auth: { getSession: async () => ({ data: { session: { user } } }) },
      rpc(name, args) {
        const promise = window.rpc(name, args);
        promise.abortSignal = () => promise;
        return promise;
      },
    };
    const { connectPeople, people } = await import("/adventure-presence.js");
    const { installParty, updateParty } = await import("/adventure-party.js");
    const point = () => ({ id: owner, name: "Test" + seat, x: 3300 + seat + performance.now() / 1000, y: -3205, heading: 90,
      look: { style: Array(7).fill(1), models: Array(14).fill("") } });
    window.pyren3dCourse = raw => {
      const arg = JSON.parse(raw);
      if (arg.event === "move" && arg.peers.length) window.events.frames.push(arg.peers[0].x);
      return JSON.stringify(arg.event === "self" ? point() : {});
    };
    window.life = new AbortController();
    window.online = () => people().online;
    installParty((op, input) => {
      if (op === "party-now") return {
        ...point(), speed: 1, relay: window.anchor, gate: { minimum: 1 }, harness: true, rope: 1, seq: 0,
      };
      if (op === "party") window.events.parties.push(input.state);
    });
    updateParty({ journal: {} });
    connectPeople(owner, window.life.signal, () => true);
  }, { owner, seat, endpoint });
  return { page, errors, calls };
}

test("Chromium desktop and mobile WebKit share PostgreSQL-authorized positions and pause after disconnection", async t => {
  const mocks = {
    "/auth.js": "export const currentClient = () => window.api;",
    "/access.js": "export const accountId = () => window.owner;",
    "/adventure-sync.js": "export const partySync = null, partyChanged = null;",
  };
  const server = createServer((req, res) => {
    const path = req.url;
    if (path === "/") {
      res.setHeader("Content-Type", "text/html");
      return res.end("<body data-adventure></body>");
    }
    res.setHeader("Content-Type", "text/javascript");
    if (Object.hasOwn(mocks, path)) return res.end(mocks[path]);
    // The party view resolves food names and portions from the same
    // local catalogue as the pack. Keep all resources on this test server.
    if (path === "/donnees/catalogue-equipements.v1.json") {
      res.setHeader("Content-Type", "application/json");
      return res.end(readFileSync("../crates/pyren3d-viewer" + path));
    }
    if (/^\/(adventure-(relay|presence|party|cloud|alerts)|course-ui|live-panel|language|locales\/gestures|project|race-catalog|public-assets|itineraries)\.js$/.test(path))
      return res.end(readFileSync("../crates/pyren3d-viewer" + path));
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const site = "http://127.0.0.1:" + server.address().port;
  const mf = await start(t, site);
  const endpoint = "ws://127.0.0.1:" + (await mf.ready).port + "/v1";
  sql(`insert into adventure_private.relay(endpoint,secret) values ('wss://massif.fixture.workers.dev/v1', :'secret');
    do $$ declare invitation uuid:=gen_random_uuid(); begin
      perform step(1,'invite',2,invitation);
      perform step(2,'accept',null,invitation);
      perform step(1,'tie'); perform step(2,'tie');
    end $$;
    delete from public.adventure_seats;`, { secret: secret.toString("hex") });
  const players = await Promise.all([browserSeat(t, chromium, 1, endpoint, site), browserSeat(t, webkit, 2, endpoint, site)]);
  const [desktop, mobile] = players;
  try {
    await Promise.all(players.map(({ page }) => page.waitForFunction(() => window.events.private >= 8 &&
      window.events.frames.length >= 5 && window.events.parties.some(s => s.confirmed), null, { timeout: 15000 })));
    for (const { page, errors, calls } of players) {
      const events = await page.evaluate(() => window.events);
      assert.deepEqual(errors, []);
      assert(events.parties.every(s => !("ticket" in s)));
      assert(events.frames.length > calls.length);
      assert(events.private > calls.length);
      assert(calls.some(r => r.ticket));
      console.log("SQL", calls.length, "private positions", events.private, "render updates", events.frames.length);
    }
    // A technical relay must recover the full SQL cadence without waiting for a heartbeat.
    const before = desktop.calls.length;
    await desktop.page.evaluate(() => { window.anchor = "ecole:1"; });
    await until(() => desktop.calls.length >= before + 3);
    await desktop.page.evaluate(() => { window.anchor = null; });
    await mobile.page.evaluate(() => window.socket.close());
    await desktop.page.waitForFunction(() => window.events.parties.at(-1)?.paused, null, { timeout: 7000 });
    assert.equal(await mobile.page.evaluate(() => window.online()), false);
    const previous = await desktop.page.evaluate(() => window.events.private);
    await desktop.page.waitForFunction(count => window.events.renewed && window.events.private > count &&
      window.events.parties.at(-1)?.confirmed, previous, { timeout: 18000 });
    assert.equal(await mobile.page.evaluate(() => window.online()), true);
    for (const { page, errors } of players) {
      assert.deepEqual(errors, []);
      await page.evaluate(() => window.life.abort());
    }
  } catch (error) {
    for (const { page, errors, calls } of players) console.log({ errors, calls: calls.length },
      await page.evaluate(() => [window.online(), window.events.private, window.events.frames.length]));
    throw error;
  }
});

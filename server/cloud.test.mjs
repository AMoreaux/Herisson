import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { simulationFor } from "./simulation.mjs";
import { competitionSettings, exchange, production } from "./cloud.mjs";

test("the journal receives a dedicated capability and no account token", async () => {
  const rpc = exchange("example", async (url, options) => {
    assert.match(url, /\/rest\/v1\/rpc\/aneto_exchange$/);
    assert.equal(options.headers["x-aneto-secret"], "example");
    assert.equal(options.headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(options.body), { op: "load", payload: { id: "room" } });
    return Response.json({ version: 4 });
  });
  assert.deepEqual(await rpc("load", { id: "room" }), { version: 4 });
});

test("deletion sends only the race id to the protected RPC", async () => {
  const id = "a".repeat(32);
  const rpc = exchange("sample", async (url, options) => {
    assert.match(url, /\/rest\/v1\/rpc\/aneto_delete$/);
    assert.equal(options.headers["x-aneto-secret"], "sample");
    assert.deepEqual(JSON.parse(options.body), { race_id: id });
    return Response.json(true);
  });
  assert.equal(await rpc("delete", { id, owner: "spoof" }), true);
});

test("listing uses only the protected directory RPC", async () => {
  const rpc = exchange("sample", async (url, options) => {
    assert.match(url, /\/rest\/v1\/rpc\/aneto_directory$/);
    assert.equal(options.headers["x-aneto-secret"], "sample");
    assert.deepEqual(JSON.parse(options.body), {});
    return Response.json([]);
  });
  assert.deepEqual(await rpc("directory"), []);
});

test("separate instances share tickets and reject stale decisions and anonymous reads", async (t) => {
  let now = 0;
  const rooms = new Map(),
    tickets = new Map();
  let collide = false;
  const rpc = async (op, p) => {
    if (op === "directory")
      return [...rooms.values()].map(({ room }) => ({ ...room, entrants: room.players.length, activeOwners: room.players.map(p => p.owner) }));
    if (op === "issue") return tickets.set(p.ticket, p.entry);
    if (op === "take") {
      const entry = tickets.get(p.ticket);
      if (entry?.uid !== p.uid) return null;
      tickets.delete(p.ticket);
      return entry;
    }
    if (op === "live_load") return structuredClone(rooms.get(p.id));
    assert.equal(op, "live_save");
    const { room, version } = p;
    const current = rooms.get(room.id);
    if (collide) {
      collide = false;
      current.version++;
      current.room.players[0].commands.push({ at: 30, action: "pace", value: 77 });
    }
    if ((current?.version ?? 0) !== version) return false;
    rooms.set(room.id, { room: structuredClone(room), version: version + 1 });
    return true;
  };
  const config = { secret: "a".repeat(64), vapid: { privateKey: "unused", publicKey: "unused" } };
  const services = [0, 1].map(() =>
    production(config, rpc, {
      clock: () => now,
      identify: async (auth) => ({ uid: auth, name: auth === "one" ? "Runner" : "Someone" }),
      sport: async (_, init) => init.headers.Authorization === "unlinked" ? Response.json({ link: null }) :
        Response.json({
          link: "test",
          ...(JSON.parse(init.body).action === "read"
            ? { count: 5, rows: ["climb", "descent", "endurance"].map((key) => ({ key, value: 3 })) }
            : {}),
        }),
    }),
  );
  const servers = services.map((s) => createServer(s.handle).listen(0, "127.0.0.1"));
  t.after(() => {
    servers.forEach((s) => s.close());
    services.forEach((s) => s.close());
  });
  await Promise.all(servers.map((s) => once(s, "listening")));
  const call = async (i, user, body) => {
    const response = await fetch("http://127.0.0.1:" + servers[i].address().port + "/api/aneto", {
      method: "POST",
      headers: { "content-type": "application/json", ...(user ? { authorization: user } : {}) },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (user === "unlinked" && body.op !== "sport-access") {
      assert.equal(response.status, 403);
      assert.equal(result.sportRequired, true);
    }
    if (!response.ok) throw Error(result.error);
    return result;
  };
  const plan = {
    flasks: 2,
    gels: 6,
    fuel: 50,
    poles: false,
    jacket: true,
    refill: true,
    climb: 62,
    descent: 68,
  };
  const check = (uid) => call(0, uid, { op: "qualify", provider: "coros", consent: true });
  const { ticket } = await check("one");
  const create = {
    op: "create",
    name: "Runner",
    mode: "realiste",
    start: 20000,
    plan,
    consent: true,
    ticket,
  };
  // A bad start must leave the single-use grant usable on another instance.
  for (const start of [14999, 30 * 86400000 + 1, null]) {
    const response = await fetch("http://127.0.0.1:" + servers[0].address().port, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "one" },
      body: JSON.stringify({ ...create, start }),
    });
    assert.equal(response.status, 400);
    const error = await response.json();
    assert.equal(error.field, "start");
    assert.equal(error.ticketUnused, true);
    assert.ok(tickets.has(ticket));
  }
  assert.deepEqual(await call(0, "unlinked", { op: "sport-access" }), { linked: false });
  assert.deepEqual(await call(1, "one", { op: "sport-access" }), { linked: true });
  for (const op of ["list", "read", "join", "create", "pair", "qualify"]) {
    await assert.rejects(call(0, "unlinked", { op, linked: true, provider: "coros" }), /Strava ou COROS/);
  }
  const { id } = await call(1, "one", create);
  await assert.rejects(call(0, null, { op: "list" }), /Connecte-toi/);
  assert.deepEqual(await call(0, "other", { op: "list" }), {
    now, races: [{ id, route: "aneto", mode: "realiste", start: create.start, timeScale: 1, entrants: 1, phase: "waiting", replay: false }],
  });
  await assert.rejects(call(0, "one", create), /expirée/);
  await assert.rejects(call(1, null, { op: "read", id }), /Connecte-toi/);
  await call(1, "two", {
    op: "join",
    id,
    plan,
    name: "Someone",
    consent: true,
    ticket: (await check("two")).ticket,
  });
  assert.equal((await call(0, "one", { op: "list" })).races[0].registered, true);
  now = 60000;
  const live = { id, start: create.start, timeScale: 1, mode: "realiste", route: "aneto", entrants: 2, phase: "live", replay: false };
  assert.deepEqual((await call(0, "one", { op: "list" })).races, [{ ...live, canResume: true }]);
  assert.deepEqual((await call(1, "other", { op: "list", uid: "one" })).races, [live]);
  collide = true;
  await assert.rejects(call(0, "one", { op: "act", id, revision: 0, action: "pace", value: 50 }), /Décision/);
  const view = await call(1, "one", { op: "read", id });
  assert.equal(view.me.state.pace, 77);
  assert.equal(view.me.revision, 1);
});

test("only the signed simulation callback may claim a batch and publish one frame per room", async (t) => {
  const { createHmac, createHash } = await import("node:crypto");
  const secret = "e".repeat(64),
    id = "a".repeat(32);
  const key = createHmac("sha256", secret).update("schedule").digest("hex");
  const plan = {
    flasks: 2,
    gels: 6,
    fuel: 50,
    poles: false,
    jacket: true,
    refill: true,
    climb: 62,
    descent: 68,
  };
  const players = ["Ana", "Max"].map((name) => ({
    name,
    id: name,
    plan,
    commands: [],
    owner: createHash("sha256")
      .update(id + ":" + name)
      .digest("hex"),
  }));
  const row = { room: { id, players, start: 20000, mode: "strategie", activeWalking: true, simulation: simulationFor("aneto") }, version: 2 };
  let claims = 0, alertChecks = 0;
  const published = [];
  const service = production(
    { secret, vapid: { privateKey: "unused", publicKey: "unused" } },
    (op, data) => {
      if (op === "due") {
        alertChecks++;
        return [];
      }
      if (op === "live_claim") {
        claims++;
        return [structuredClone(row)];
      }
      if (op === "live_publish") {
        published.push(...data.frames);
        return true;
      }
      throw Error(op);
    },
    { sport: async () => Response.json({ link: "fixture" }), clock: () => 26000, identify: async () => ({ uid: "Ana" }) },
  );
  const server = createServer(service.handle).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    service.close();
  });
  await once(server, "listening");
  const tick = (token) =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/aneto", {
      method: "POST",
      headers: { "x-aneto-tick": token, "x-aneto-simulation": "1", "content-type": "application/json" },
      body: '{"op":"live_claim"}',
    });
  assert.equal((await tick("b".repeat(64))).status, 400);
  assert.equal(claims, 0);
  assert.equal((await tick(key)).status, 204);
  assert.equal(claims, 1);
  assert.equal(published.length, 1);
  const { shared, personal } = published[0];
  assert.equal(shared.version, 2);
  assert.equal(shared.rows.length, 2);
  assert.doesNotMatch(JSON.stringify(shared), /water|ability|commands|plan|bpm|owner/);
  assert.deepEqual(
    Object.keys(personal),
    players.map((p) => p.owner),
  );
  assert.equal(personal[players[1].owner].me.state.time, 6);
  assert.equal(personal[players[0].owner].bib, 1);
  assert.equal(alertChecks, 0);
  row.room.timeScale = 60;
  assert.equal((await tick(key)).status, 204);
  assert.equal(published[1].shared.timeScale, 60);
  assert.equal(published[1].personal[players[0].owner].me.state.time, 360);
  assert.equal(alertChecks, 1);
});

test("competition cutover reuses only VAPID from the protected production configuration", () => {
  const prior = { secret: "original", vapid: { privateKey: "keep", publicKey: "stable" } };
  const env = { ANETO_CONFIG: JSON.stringify(prior) };
  assert.deepEqual(competitionSettings(env), prior);
  env.COMPETITION_CONFIG = "{}";
  assert.throws(() => competitionSettings(env), /Cloudflare/);
  const next = { endpoint: "https://competition.fixture.workers.dev", secret: "new" };
  env.COMPETITION_CONFIG = JSON.stringify(next);
  assert.deepEqual(competitionSettings(env), { ...next, vapid: prior.vapid });
});

import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { exchange, production } from "./cloud.mjs";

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

test("separate instances share tickets and reject stale decisions and anonymous reads", async (t) => {
  let now = 0;
  const rooms = new Map(),
    tickets = new Map();
  let collide = false;
  const rpc = async (op, p) => {
    if (op === "issue") return tickets.set(p.ticket, p.entry);
    if (op === "take") {
      const entry = tickets.get(p.ticket);
      if (entry?.uid !== p.uid) return null;
      tickets.delete(p.ticket);
      return entry;
    }
    if (op === "load") return structuredClone(rooms.get(p.id));
    assert.equal(op, "save");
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
      identify: async (auth) => auth,
      sport: async (_, init) =>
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
  const { id } = await call(1, "one", create);
  await assert.rejects(call(0, "one", create), /expirée/);
  await assert.rejects(call(1, null, { op: "read", id }), /Compte/);
  await call(1, "two", {
    op: "join",
    id,
    plan,
    name: "Someone",
    consent: true,
    ticket: (await check("two")).ticket,
  });
  now = 60000;
  collide = true;
  await assert.rejects(call(0, "one", { op: "act", id, revision: 0, action: "pace", value: 50 }), /Décision/);
  const view = await call(1, "one", { op: "read", id });
  assert.equal(view.me.state.pace, 77);
  assert.equal(view.me.revision, 1);
});

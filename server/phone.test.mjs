import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { api } from "./api.mjs";
import { races, BibDenied } from "./races.mjs";
import { LoginRequired } from "./session.mjs";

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
const creation = { op: "create", name: "Ana", start: 20000, mode: "strategie", plan };

test("a single-use code grants only its own bib and can be revoked while a frame is cached", async (t) => {
  let now = 0;
  const store = races(":memory:", () => now);
  const server = createServer(
    api({
      store,
      gate: { connected: async () => true },
      identify: async (header) => {
        if (!["Bearer a", "Bearer b"].includes(header)) throw new LoginRequired();
        return { uid: header.slice(7), name: header === "Bearer a" ? "Ana" : "Tao" };
      },
    }),
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    store.close();
  });
  const call = async (authorization, body, status = 200) => {
    const res = await fetch("http://127.0.0.1:" + server.address().port + "/api/aneto", {
      method: "POST",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await res.json();
    assert.equal(res.status, status, result.error);
    return result;
  };
  await call("Bearer a", { ...creation, name: "Tao" }, 400);
  const { id } = await call("Bearer a", creation);
  await call("Bearer b", { op: "join", id, plan, name: "Lou" }, 400);
  const other = await call("Bearer a", creation);
  await call("Bearer b", { op: "pair", id }, 400);
  await call("Bearer b", { op: "join", id, plan, name: "Tao" });
  const pair = await call("Bearer a", { op: "pair", id });
  assert.equal(pair.credential.until, 120000);
  const qr = "Dossard " + pair.credential.token;
  await call(qr, { id, op: "read" }, 401);
  await call("Bearer a", { id, op: "scan" }, 400);
  const scan = await call(qr, { id, op: "scan" });
  assert.notEqual(scan.credential.token, pair.credential.token);
  const phone = "Dossard " + scan.credential.token;
  await call(qr, { id, op: "scan" }, 401);
  await call(phone, { id: other.id, op: "read" }, 401);
  await call(qr, { id, op: "forecast", plan }, 401);
  await call(phone, { id: other.id, op: "forecast", plan }, 401);
  const draft = { id, op: "forecast", plan };
  assert.deepEqual(await call(phone, draft), await call("Bearer a", draft));
  for (const op of ["qualify", "pair", "scan", "create", "join", "alerts", "push-key", "live_claim"])
    await call(phone, { op, id }, 401);
  await call("Bearer a", { op: "pair", id }, 400);
  const ready = await call(phone, { id, op: "prepare", revision: 0, plan: { ...plan, gels: 4 } });
  assert.equal(ready.me.plan.gels, 4);
  assert.equal(ready.rows.find((p) => p.me).bib, 1);
  assert.equal((await call("Bearer b", { id, op: "read" })).me.plan.gels, 6);
  now = 40000;
  await store.tick();
  const live = await call(phone, { id, op: "act", revision: 0, action: "pace", value: 78 });
  assert.equal(live.me.state.pace, 78);
  assert.equal((await call("Bearer a", { id, op: "read" })).me.state.pace, 78);
  assert.equal((await call("Bearer b", { id, op: "read" })).me.state.pace, 62);
  await call("Bearer a", { op: "unpair", id });
  await call(phone, { id, op: "read" }, 401);
  await call(phone, draft, 401);
  await call(phone, { id, op: "act", revision: 1, action: "eat" }, 401);
  assert.equal((await call("Bearer a", { id, op: "read" })).me.phoneUntil, undefined);
});

test("separate servers consume one code atomically, never broadcast it and expire a device", async (t) => {
  let now = 0,
    row;
  const journal = {
    realtime: true,
    load: () => structuredClone(row),
    save(room, version, frame) {
      if (version !== (row?.version ?? 0)) return false;
      row = structuredClone({ room, frame, version: version + 1 });
      return true;
    },
  };
  const a = races(null, () => now, journal),
    b = races(null, () => now, journal);
  t.after(() => {
    a.close();
    b.close();
  });
  const { id } = await a.request({ ...creation, start: 2 * 86400000 }, "account");
  const pair = async () => (await a.request({ id, op: "pair" }, "account")).credential.token;
  const first = await pair(),
    second = await pair();
  const scan = (token, store = a) => store.forPhone({ id, op: "scan" }, token);
  await assert.rejects(scan(first), BibDenied);
  now = 120000;
  await assert.rejects(scan(second), BibDenied);
  const code = await pair();
  const results = await Promise.allSettled([scan(code), scan(code, b)]);
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.ok(results.find((x) => x.status === "rejected").reason instanceof BibDenied);
  const device = results.find((x) => x.status === "fulfilled").value;
  const { token, until } = device.credential;
  assert.equal(device.stream, undefined);
  assert.equal(until, now + 86400000);
  assert.ok(!JSON.stringify(row).includes(token));
  assert.ok(!JSON.stringify(row).includes(code));
  assert.doesNotMatch(JSON.stringify(row.frame), /credential|hash|pending/);
  const own = await a.request({ id, op: "read" }, "account");
  assert.ok(own.stream);
  assert.equal(own.me.phoneUntil, until);
  // The phone expires during the second journal read, just before delivery.
  now = until - 2;
  journal.load = async () => {
    now++;
    return structuredClone(row);
  };
  await assert.rejects(b.forPhone({ id, op: "forecast", plan }, token), BibDenied);
  assert.equal(now, until);
  await assert.rejects(b.forPhone({ id, op: "read" }, token), BibDenied);
});

test("a notification read rechecks the original pairing after losing a checkpoint write", async t => {
  let now = 0, row, revoke;
  const journal = {
    load: () => structuredClone(row),
    async save(room, version, frame) {
      if (revoke) {
        const unpair = revoke;
        revoke = undefined;
        await unpair();
      }
      if (version !== (row?.version ?? 0)) return false;
      row = structuredClone({ room, frame, version: version + 1 });
      return true;
    },
  };
  const alerts = races(null, () => now, journal);
  const account = races(null, () => now, journal);
  t.after(() => {
    alerts.close();
    account.close();
  });
  const { id } = await account.request(creation, "ana");
  await account.request({ id, op: "join", name: "Bob", plan }, "bob");
  const { credential } = await account.request({ id, op: "pair" }, "ana");
  await account.forPhone({ id, op: "scan" }, credential.token);
  const owner = "phone:" + row.room.players[0].phone.hash;
  assert.ok((await alerts.readForOwner(id, owner)).me);

  now = creation.start + 300_000;
  revoke = () => account.request({ id, op: "unpair" }, "ana");
  await assert.rejects(alerts.readForOwner(id, owner), BibDenied);
  assert.equal(row.room.players[0].phone, undefined);
});

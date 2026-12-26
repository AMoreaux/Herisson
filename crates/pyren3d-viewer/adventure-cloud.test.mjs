import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Journal } from "../../multiplayer/session.mjs";
import { Expedition } from "./adventure-cloud.js";

const uuid = () => crypto.randomUUID();

// Keep the real client, server dispatch and storage. Only the socket pair and
// Durable Object bindings are local stand-ins.
function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const sockets = [];
  const journal = new Journal({
    getWebSockets: (tag) => sockets.filter((s) => !tag || s.peer.hash === tag),
    storage: {
      sql: {
        exec: (q, ...args) => {
          const rows = db.prepare(q).all(...args);
          return { toArray: () => rows };
        },
      },
      transactionSync: (run) => run(),
    },
  });
  const owner = uuid(), avatar = { id: uuid(), name: "Izard" }, adventure = uuid();
  const device = (user = owner) => {
    const expires = Date.now() + 3600000, hash = uuid();
    const grant = { endpoint: "https://test.herisson.workers.dev", owner: user, token: uuid() + uuid(), expires };
    journal.put("auth:" + hash, { owner: user, expires });
    if (!journal.get("save:" + user)) journal.put("save:" + user, { revision: 0 });
    const client = new Expedition(grant, class {
      constructor() {
        this.readyState = 1;
        this.server = {
          peer: { owner: user, hash, expires, control: true, count: 0, start: 0 },
          readyState: 1,
          deserializeAttachment() { return structuredClone(this.peer); },
          serializeAttachment(peer) { this.peer = structuredClone(peer); },
          send: (data) => queueMicrotask(() => this.onmessage({ data })),
        };
        sockets.push(this.server);
        queueMicrotask(() => this.onopen());
      }
      send(data) { void journal.message(this.server, data); }
      close() {
        this.readyState = this.server.readyState = 3;
        this.onclose();
      }
    });
    client.session = uuid();
    client.sync = (p_action, fields = {}) => client.call("sync", { p_session: client.session, p_action, ...fields });
    return client;
  };
  const write = (p_revision, x) => ({
    p_adventure: adventure, p_revision, p_write: uuid(),
    p_payload: JSON.stringify({ avatar, runner: { x }, pack: {} }),
  });
  return { phone: device(), desktop: device(), device, write };
}

test("compact uploads acknowledge exact bytes and still return the full save on conflict", async (t) => {
  const { phone, write } = setup(t);
  await phone.sync("claim");
  const fields = { ...write(0, 7), p_compact: true };
  fields.p_payload = fields.p_payload.replace('"x":7', '"x":7,"seed":18446744073709551615');
  const ack = await phone.sync("sync", fields);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fields.p_payload));
  assert.equal(ack.payloadSha256, Buffer.from(hash).toString("hex"));
  assert.equal(ack.payload, undefined);
  assert.deepEqual(await phone.sync("sync", fields), ack);
  const stale = await phone.sync("sync", { ...write(0, 8), p_compact: true });
  assert.equal(stale.conflict, true);
  assert.equal(stale.payload, fields.p_payload);
});

test("the account holder uploads its last steps before releasing the session", async (t) => {
  const { phone, desktop, device, write } = setup(t);
  const other = device(uuid());
  await other.sync("claim");
  other.onHandoff = t.mock.fn();
  await phone.sync("claim");
  await phone.sync("sync", write(0, 10));
  const final = write(1, 25);
  let transferred = false;
  phone.onHandoff = async () => (await phone.sync("sync", final)).revision === 2;
  phone.onTransferred = () => { transferred = true; };
  assert.equal((await desktop.call("handoff")).ready, false);
  assert.equal((await desktop.sync("claim")).busy, true);
  assert.equal((await desktop.call("handoff")).ready, true);
  assert.equal((await desktop.sync("claim")).payload, final.p_payload);
  assert.equal(transferred, true);
  assert.equal(other.onHandoff.mock.callCount(), 0);
  assert.equal((await phone.sync("renew")).busy, true);
});

test("the wrong nonce and an abandoned request cannot release the holder", async (t) => {
  const { phone, desktop } = setup(t);
  const started = Promise.withResolvers(), complete = Promise.withResolvers();
  phone.onHandoff = () => {
    started.resolve();
    return complete.promise;
  };
  phone.onTransferred = t.mock.fn();
  await phone.sync("claim");
  assert.equal((await desktop.sync("claim")).busy, true);
  const controller = new AbortController();
  const request = desktop.call("handoff", {}, controller.signal);
  await started.promise;
  const wrong = await phone.call("handoffAck", { nonce: uuid(), ready: true });
  assert.equal(wrong.ready, false);
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  complete.resolve(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(phone.onTransferred.mock.callCount(), 0);
  assert.equal((await phone.sync("renew")).busy, undefined);
});

test("failure to save or a disconnected holder never releases the lease", async (t) => {
  const { phone, desktop } = setup(t);
  await phone.sync("claim");
  phone.onHandoff = async () => { throw Error("offline"); };
  assert.equal((await desktop.sync("claim")).busy, true);
  assert.equal((await desktop.call("handoff")).ready, false);
  assert.equal((await desktop.sync("claim")).busy, true);
  phone.close();
  assert.equal((await desktop.call("handoff")).ready, false);
  assert.equal((await desktop.sync("claim")).busy, true);
});

test("a late acknowledgement cannot release an expired request or a different lease", async (t) => {
  const { phone, desktop, device } = setup(t);
  await phone.sync("claim");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const takeover of [false, true]) {
    const invoked = Promise.withResolvers(), complete = Promise.withResolvers();
    let transferred = false;
    phone.onTransferred = () => { transferred = true; };
    phone.onHandoff = () => {
      invoked.resolve();
      return complete.promise;
    };
    assert.equal((await desktop.sync("claim")).busy, true);
    const result = desktop.call("handoff");
    await invoked.promise;
    const active = takeover ? device() : phone;
    if (takeover) await active.sync("takeover");
    else t.mock.timers.tick(3100);
    complete.resolve(true);
    assert.equal((await result).ready, false);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(transferred, false);
    assert.equal((await active.sync("renew")).busy, undefined);
  }
});

test("choosing local progress always archives the discarded server version exactly once", async (t) => {
  const { phone, write } = setup(t);
  await phone.sync("claim");
  await phone.sync("sync", write(0, 1));
  const remote = write(1, 2), local = write(2, 3);
  await phone.sync("sync", remote);
  assert.equal((await phone.sync("resolve", write(1, 0))).conflict, true);
  assert.equal((await phone.sync("resolve", local)).revision, 3);
  assert.equal((await phone.sync("resolve", local)).revision, 3);
  assert.equal((await phone.sync("history", { p_index: 0 })).payload, remote.p_payload);
  assert.equal(JSON.parse((await phone.sync("history", { p_index: 1 })).payload).runner.x, 1);
});

test("arriving at a shelter or finishing an expedition archives the new save once", async (t) => {
  const { phone, write } = setup(t);
  await phone.sync("claim");
  const checkpoint = async (revision, shelter, success) => {
    const data = write(revision, revision * 5);
    data.p_payload = JSON.stringify({
      ...JSON.parse(data.p_payload), book: { shelter }, journey: { last_success: [success, "objectif"] },
    });
    await phone.sync("sync", data);
    return data.p_payload;
  };
  await checkpoint(0, null, 0);
  const first = await checkpoint(1, "refuge", 0);
  await checkpoint(2, "refuge", 0);
  const second = await checkpoint(3, "hospice", 0);
  const last = await checkpoint(4, "hospice", 1);
  await checkpoint(5, "hospice", 1);
  const history = (p_index) => phone.sync("history", { p_index }).then((s) => s.payload);
  assert.deepEqual(await Promise.all([0, 1, 2, 3].map(history)), [last, second, first, undefined]);
});

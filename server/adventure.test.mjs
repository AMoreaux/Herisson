import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { verification, adventure } from "./adventure.mjs";

const owner = randomUUID(),
  avatar = randomUUID();
function server(jitter = false) {
  let now = 10000;
  let deferredMs = 0;
  let live = { revision: 0, team: 1, roster: "solo" };
  let commits = 0;
  const exchange = async (auth, { p_write }) => {
    if (!p_write) return { ...live, now };
    assert.equal(auth, "valid");
    commits++;
    live = { ...p_write, revision: live.revision + 1 };
    return live;
  };
  const received = [];
  const send = verification({
    identify: async (token) => ({ uid: token === "valid" ? owner : null }),
    exchange,
    weather: () => null,
    sleep: async (ms) => {
      if (jitter) now += ms;
    },
    worker: async (batch) => {
      received.push(batch);
      return {
        saved: "authentic state",
        deferredMs,
        duration: batch.inputs.length * 1000,
        display: { seconds: batch.inputs.length },
        proofs: [],
      };
    },
  });
  const body = {
    op: "begin",
    owner,
    avatar,
    line: "start:besurta-sentier",
    nonce: randomUUID(),
    revision: 0,
  };
  return {
    body,
    send,
    received,
    defer: (ms) => (deferredMs = ms),
    advance: (v) => (now += v),
    count: () => commits,
  };
}
test("le suivi vérifie le compte, refuse le journal proposé et préserve le point serveur", async () => {
  const f = server(),
    input = { ...f.body };
  await assert.rejects(f.send("other", input));
  for (const extra of [
    { user: "x" },
    { owner: randomUUID() },
    { proof: {} },
    { previous: "false" },
    { team: 2 },
    { weather: {} },
    { now: 0 },
    { trace: [] },
  ]) {
    await assert.rejects(f.send("valid", { ...input, ...extra }));
  }
  assert.equal(f.received.length, 0);
  const response = await f.send("valid", input);
  assert.deepEqual(await f.send("valid", input), response);
  assert.equal(f.count(), 1);
  assert.deepEqual(Object.keys(response).sort(), ["accepted", "display", "revision"]);
  assert.equal(f.received[0].previous, null);
});
test("horloge vérifiée et interruption sans crédit illimité", async () => {
  const f = server();
  await f.send("valid", f.body);
  const body = { op: "walk", owner, avatar, nonce: randomUUID(), revision: 1, inputs: [{}] };
  await assert.rejects(f.send("valid", body), /temps/);
  f.advance(600000);
  await assert.rejects(f.send("valid", { ...body, inputs: Array(16).fill({}) }), /temps/);
  await f.send("valid", body);
  assert.equal(f.received.at(-1).previous, "authentic state");
  assert.equal(f.received.at(-1).team, 1);
  await assert.rejects(f.send("valid", { ...body, nonce: randomUUID() }), /autre session/);
  await assert.rejects(
    f.send("valid", { ...body, revision: 2, nonce: randomUUID(), inputs: [{}, {}] }),
    /temps/,
  );
});
test("la route refuse une autre origine avant de lancer le worker", async () => {
  const req = {
    method: "POST",
    headers: { origin: "https://other.invalid", host: "local", "content-type": "application/json" },
  };
  const res = {
    setHeader() {},
    end(s) {
      this.payload = JSON.parse(s);
    },
  };
  await adventure(req, res, () => assert.fail());
  assert.equal(res.statusCode, 400);
});

test("un premier lot en avance attend le temps restant sans créer de crédit", async () => {
  const f = server(true);
  await f.send("valid", f.body);
  f.advance(750);
  const r = await f.send("valid", {
    op: "walk",
    owner,
    avatar,
    nonce: randomUUID(),
    revision: 1,
    inputs: [{}],
  });
  assert.equal(r.revision, 2);
  assert.equal(f.count(), 2);
  assert.equal(f.received.at(-1).now, 11000);
});

test("un lot interrompu réserve seulement le temps des pas non joués", async () => {
  const f = server();
  await f.send("valid", f.body);
  const walk = (n, revision) =>
    f.send("valid", { op: "walk", owner, avatar, revision, nonce: randomUUID(), inputs: Array(n).fill({}) });
  f.advance(4000);
  f.defer(2500.5);
  await walk(4, 1);
  f.defer(0);
  await assert.rejects(walk(3, 2), /temps du serveur/);
  await walk(2, 2);
  f.advance(499);
  await assert.rejects(walk(1, 3), /temps du serveur/);
  f.advance(1);
  await walk(1, 3);
});

test("une ancienne question est relue sans exposer la graine ni écrire de pas", async () => {
  const { deflateRawSync } = await import("node:zlib");
  const incident = { episode: "trip-600-Cold", kind: "cold" };
  const send = verification({
    identify: async () => ({ uid: owner }),
    exchange: async (_, { p_write }) => {
      assert.equal(p_write, null);
      return {
        revision: 3,
        previous: deflateRawSync("private").toString("base64"),
        display: { seconds: 600, incident: { kind: "cold", choices: [{ id: "123-600-rest" }] } },
      };
    },
    worker: async ({ previous, inputs }) => {
      assert.equal(previous, "private");
      assert.deepEqual(inputs, []);
      return { display: { incident } };
    },
  });
  assert.deepEqual(await send("valid", { owner, avatar, op: "read" }), {
    revision: 3,
    display: { seconds: 600, incident },
    accepted: 0,
  });
});

import assert from "node:assert/strict";
import test from "node:test";
import { handoffChannel } from "./adventure-handoff.js";

function device(onRequest, state = "SUBSCRIBED") {
  const lifetime = new AbortController();
  const messages = [];
  const listeners = {};
  const channel = {
    on(type, { event }, fn) {
      assert.equal(type, "broadcast");
      listeners[event] = fn;
    },
    subscribe(fn) {
      channel.join = fn;
      if (state) fn(state);
    },
    async send(message) {
      messages.push(message);
      return "ok";
    },
  };
  const client = {
    channel(topic, { config }) {
      assert.equal(topic, "aventure-reprise:alice");
      assert.equal(config.private, true);
      assert.equal(config.broadcast.self, false);
      return channel;
    },
    async removeChannel(c) {
      assert.equal(c, channel);
      channel.closed = true;
    },
  };
  const request = handoffChannel(client, "alice", lifetime.signal, onRequest);
  return { request, messages, channel, lifetime, receive: (message) => listeners[message.event](message) };
}

test("seuls la demande et son accusé de réception circulent après la sauvegarde", async () => {
  const saved = Promise.withResolvers();
  const phone = device(() => saved.promise);
  const laptop = device(undefined, null);
  const result = laptop.request();
  assert.equal(laptop.messages.length, 0);
  laptop.channel.join("SUBSCRIBED");
  assert.equal(laptop.messages.length, 1);
  const [request] = laptop.messages;
  assert.deepEqual(Object.keys(request.payload), ["id"]);
  const saving = phone.receive(request);
  assert.equal(phone.messages.length, 0);
  saved.resolve(true);
  await saving;
  const { id } = request.payload;
  assert.deepEqual(phone.messages, [{ type: "broadcast", event: "ready", payload: { id } }]);
  laptop.receive(phone.messages[0]);
  assert.equal(await result, true);
});

test("une sauvegarde tardive ne confirme ni la première demande ni la suivante", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const saved = Promise.withResolvers();
  const phone = device(() => saved.promise);
  const laptop = device();
  const first = laptop.request();
  const saving = phone.receive(laptop.messages[0]);
  t.mock.timers.tick(3000);
  assert.equal(await first, false);
  saved.resolve(true);
  await saving;
  assert.equal(phone.messages.length, 0);
  const second = laptop.request();
  laptop.receive({ event: "ready", payload: { id: laptop.messages[0].payload.id } });
  t.mock.timers.tick(3000);
  assert.equal(await second, false);
});

test("échec de sauvegarde, départ et canal indisponible ne confirment jamais le transfert", async () => {
  const phone = device(async () => { throw Error("offline"); });
  const laptop = device();
  const pending = laptop.request();
  await phone.receive(laptop.messages[0]);
  assert.equal(phone.messages.length, 0);
  laptop.lifetime.abort();
  assert.ok(laptop.channel.closed);
  assert.equal(await pending, false);
  assert.equal(await laptop.request(), false);
  const denied = device(undefined, "CHANNEL_ERROR");
  assert.equal(await denied.request(), false);
  assert.ok(denied.channel.closed);
  assert.equal(await handoffChannel(null, "alice", phone.lifetime.signal)(), false);
});

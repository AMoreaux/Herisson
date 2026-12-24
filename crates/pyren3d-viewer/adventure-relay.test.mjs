import { test } from "node:test";
import assert from "node:assert/strict";
import { MassifRelay } from "./adventure-relay.js";

const endpoint = "wss://massif.fixture.workers.dev/v1";

function connect(t) {
  let socket, failed = 0;
  const sent = [], received = [];
  class Transport {
    constructor(url, protocols) {
      assert.equal(url, endpoint);
      assert.deepEqual(protocols, ["herisson.v1", "seat"]);
      this.readyState = 1;
      this.bufferedAmount = 0;
      socket = this;
    }
    send(text) { sent.push(JSON.parse(text)); }
    close() { this.readyState = 3; }
  }
  const link = new MassifRelay({ endpoint, ticket: "seat" }, {
    roster() {}, receive: packet => received.push(packet), render() {}, failed: () => failed++,
  }, Transport);
  t.after(() => link.close());
  const message = frame => socket.onmessage({ data: JSON.stringify(frame) });
  message({ type: "roster", members: [] });
  return { link, socket, sent, received, message, failures: () => failed };
}

test("les mouvements privés expirent et ne traversent ni un changement de groupe ni une fermeture", t => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { link, sent, message, failures, received } = connect(t);
  const point = { type: "position", from: "bob", x: 2, y: 1 };
  link.move(point);
  message(point);
  assert.equal(link.position("bob"), undefined);
  link.authorize("grant", "pair");
  link.move({ ...point, room: "private", receipt: "hidden" });
  link.move(point);
  assert.deepEqual(sent, [{ type: "party", ticket: "grant" }, { type: "position", x: 2, y: 1 }]);
  message(point);
  assert.equal(link.position("bob").x, 2);
  now = 1500;
  assert.equal(link.position("bob"), undefined);
  message(point);
  link.authorize("changed", "trio");
  assert.equal(link.position("bob"), undefined);
  link.authorize(null);
  message(point);
  assert.equal(link.position("bob"), undefined);
  link.close();
  message({ type: "public", packet: {} });
  assert.deepEqual(received, []);
  assert.equal(failures(), 0);
});

test("une liaison saturée ou sans confirmation déclenche une seule reconnexion", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = connect(t);
  slow.link.renew("ticket");
  slow.message({ type: "roster", members: [] });
  t.mock.timers.tick(8100);
  assert.equal(slow.failures(), 1);
  const blocked = connect(t);
  blocked.socket.bufferedAmount = 65536;
  assert.equal(blocked.link.broadcast({}), false);
  blocked.socket.onclose();
  assert.equal(blocked.failures(), 1);
  assert.deepEqual(blocked.sent, []);
});

test("une adresse de relais non autorisée est refusée avant la connexion", () => {
  assert.throws(() => new MassifRelay({ endpoint: endpoint + "?token=1", ticket: "token" }, {}, class {}));
});

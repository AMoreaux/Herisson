// Ten actual loopback TCP connections, one process, one monotonic clock.
// The relay deliberately has no game authority. It replays the fan-out of a
// common channel and three private groups, not Supabase's billing model.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection, createServer } from "node:net";
import { Massif } from "../crates/pyren3d-viewer/adventure-presence.js";

const duration = Number(process.argv[2] || 60);
assert.ok(Number.isInteger(duration) && duration >= 48 && duration <= 3600, "48 to 3600 seconds");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const groups = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [8, 9],
];
const group = (index) => groups.find((ids) => ids.includes(index));
const id = (index) => "test-" + index;
const serverSide = new Map(),
  transit = [],
  intervals = [],
  activity = new Map();
let positions = 0,
  deliveries = 0,
  privateDeliveries = 0,
  invitations = 0;
const start = performance.now();

function send(socket, record) {
  socket.write(JSON.stringify(record) + "\n");
}
function read(socket, receive) {
  socket.setNoDelay(true);
  socket.setEncoding("utf8");
  let partial = "";
  socket.on("data", (chunk) => {
    const lines = (partial + chunk).split("\n");
    partial = lines.pop();
    for (const line of lines) receive(JSON.parse(line));
  });
}
function roster() {
  const members = Object.fromEntries(
    [...serverSide].map(([seat, { epoch }]) => [id(seat), [{ id: id(seat), seat, epoch }]]),
  );
  for (const { socket } of serverSide.values()) send(socket, { members });
}
const server = createServer((socket) => {
  let index;
  read(socket, (record) => {
    if (record.join) {
      index = record.index;
      assert.ok(!serverSide.has(index));
      serverSide.set(index, { socket, epoch: record.epoch });
      roster();
      return;
    }
    const second = Math.floor((performance.now() - start) / 1000);
    if (record.packet?.kind === "move") {
      positions++;
      activity.set(second, (activity.get(second) || 0) + serverSide.size);
    }
    for (const [other, target] of serverSide) {
      if (other !== index && (!record.private || group(index).includes(other))) send(target.socket, record);
    }
  });
  socket.on("close", () => {
    serverSide.delete(index);
    roster();
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const port = server.address().port;
const clients = Array.from({ length: 10 }, (_, index) => ({
  index,
  world: new Massif(id(index), index),
  generation: 0,
  seen: new Set(),
  previous: new Map(),
  invited: false,
  nextPrivate: 0,
  sent: 0,
  received: 0,
  invites: new Set(),
}));
async function connect(client) {
  const { index } = client;
  const socket = createConnection({ port, host: "127.0.0.1" });
  client.socket = socket;
  read(socket, (record) => {
    if (record.members) return client.world.roster(record.members);
    const now = performance.now();
    transit.push(now - record.at);
    if (record.private) {
      assert.ok(group(index).includes(record.index) && record.index !== index);
      privateDeliveries++;
      const last = client.previous.get(record.index);
      if (last !== undefined && last.generation === record.generation) intervals.push(now - last.at);
      client.previous.set(record.index, { generation: record.generation, at: now });
      return;
    }
    const action = client.world.receive(record.packet, now);
    if (record.packet.kind === "move") {
      client.received++;
      deliveries++;
    }
    if (action?.kind === "invite") {
      assert.ok(!client.invites.has(action.nonce));
      client.invites.add(action.nonce);
      invitations++;
    }
  });
  await once(socket, "connect");
  send(socket, { join: true, index, epoch: "socket-" + index + "-" + ++client.generation });
}
function leave(client) {
  client.socket.end();
  client.socket = null;
  client.previous.clear();
  client.world.roster({});
}
function position(index, t) {
  // Approach over the middle third. Keep walking around the same shelter
  // until the final four seconds, then stop completely.
  const approach = Math.min(1, Math.max(0, 2 - (3 * t) / duration));
  const motion = Math.min(t, duration - 4);
  return {
    id: id(index),
    name: "Test " + index,
    x: index * 51 * approach + Math.sin(motion + index) * 5,
    y: Math.cos(motion) * 4,
    heading: Math.floor(motion * 10) % 360,
    look: { style: [0, 1, index % 5, 0, 0, 2, 0], models: Array(14).fill(""), light: 0, zoom: 0, harness: false },
  };
}

try {
  await Promise.all(clients.slice(0, 8).map(connect));
  await Promise.all(clients.slice(8).map(connect));
  const ready = performance.now();
  let disconnected = false,
    returned = false;
  while ((performance.now() - ready) / 1000 < duration) {
    const t = (performance.now() - ready) / 1000;
    if (t >= duration / 3 && !disconnected) {
      disconnected = true;
      leave(clients[9]);
    }
    if (t >= duration / 3 + 2 && !returned) {
      await connect(clients[9]);
      returned = true;
    }
    for (const client of clients) {
      const { world, index, socket, generation } = client;
      if (!socket) continue;
      const at = performance.now();
      const me = position(index, t);
      const packet = world.move(me, Date.now());
      if (packet) {
        send(socket, { packet, at });
        client.sent++;
      }
      for (const met of world.meetings(at)) client.seen.add(met);
      if (t > (duration * 2) / 3 + 3) {
        const ids = group(index);
        if (!client.invited && index === ids[0]) {
          client.invited = true;
          send(socket, {
            at,
            packet: world.packet("invite", { to: ids.slice(1).map(id), nonce: "request-" + index }),
          });
        }
        if (at >= client.nextPrivate) {
          client.nextPrivate = (client.nextPrivate || at) + 400;
          send(socket, { at, index, generation, private: true, x: me.x, y: me.y });
        }
      }
    }
    await wait(20);
  }
  await wait(100);
  const p95 = (values) => +values.sort((a, b) => a - b)[Math.floor(values.length * 0.95)].toFixed(2);
  const counts = clients.map((c) => ({
    sent: c.sent,
    received: c.received,
    near: c.seen.size,
    peers: c.world.peers.size,
  }));
  console.log(
    JSON.stringify(
      {
        duration,
        positions,
        deliveries,
        peakMovement: Math.max(...activity.values()),
        invitations,
        privateDeliveries,
        p95TransitMs: p95(transit),
        p95PrivateIntervalMs: p95(intervals),
        counts,
      },
      null,
      2,
    ),
  );
  assert.ok(counts.every((c) => c.sent > 0 && c.received > 0 && c.peers === 9 && c.near === 9));
  assert.equal(invitations, 7);
  assert.ok(returned && privateDeliveries > 0);
} finally {
  for (const client of clients) if (client.socket) leave(client);
  server.close();
}

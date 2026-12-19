import test from "node:test";
import assert from "node:assert/strict";
import { Massif, translate } from "./adventure-presence.js";

function sample(i, x = 0) {
  return {
    id: "p-" + i,
    name: "Player " + i,
    x,
    y: 0,
    heading: 1,
    look: { style: [0, 1, 1, 0, 0, 2, 0], models: Array(14).fill(""), light: 0, zoom: 0, harness: false },
    profile: { rank: 3, summits: 4, private: "never" },
    physiology: "never",
    inventory: "never",
    trace: "never",
  };
}
const state = (n) =>
  Object.fromEntries(
    Array.from({ length: n }, (_, i) => ["p-" + i, [{ id: "p-" + i, epoch: "socket-" + i, seat: i }]]),
  );
function group(n) {
  const members = state(n);
  return Object.values(members).map(([m]) => {
    const world = new Massif(m.id, m.seat);
    world.roster(members);
    return world;
  });
}
function motion(i, seq, x = 1) {
  return { v: 1, kind: "move", point: sample(i, x), from: "p-" + i, epoch: "socket-" + i, seq, sees: ["p-0"] };
}

test("ten active seats move, cross, then stop together for 30 simulated minutes", () => {
  const players = group(10),
    stamps = players.map(() => []);
  let total = 0,
    last = 0;
  for (let second = 0; second < 1800; second++) {
    let rate = 0;
    for (let ms = 0; ms < 1000; ms += 200) {
      for (const [i, world] of players.entries()) {
        const at = second * 1000 + ms;
        const x = second < 600 ? i * 100 + second : second < 1200 ? (second - 900) * (i % 2 === 0 ? 1 : -1) : 0;
        const packet = world.move(sample(i, x), at);
        if (!packet) continue;
        stamps[i].push(at);
        for (const target of players) if (target !== world) target.receive(packet, at + 45);
        rate += 10;
        total += 10;
      }
    }
    assert.ok(rate <= 50);
    if (second > 1210) last += rate;
  }
  for (const [i, world] of players.entries()) {
    assert.equal(world.peers.size, 9);
    assert.ok(world.sent >= 600);
    assert.equal(world.received, total / 10 - world.sent);
    assert.equal(stamps[i][0], i * 200);
    assert.ok(stamps[i].slice(1, 600).every((at, j) => at - stamps[i][j] === 2000));
  }
  assert.equal(last, 0);
});

test("a meeting needs reciprocal visibility continuously for ten seconds and is never duplicated", () => {
  const [a] = group(2);
  a.move(sample(0), 100);
  a.receive({ ...motion(1, 1), sees: [] }, 0);
  assert.deepEqual(a.meetings(10000), []);
  a.receive(motion(1, 2), 10000);
  assert.deepEqual(a.meetings(10000), []);
  assert.deepEqual(a.meetings(19000), []);
  a.receive(motion(1, 3, 30), 19000);
  assert.deepEqual(a.meetings(20000), []);
  a.receive(motion(1, 4, 29.9), 20000);
  a.meetings(20000);
  assert.deepEqual(a.meetings(30000), ["p-1"]);
  assert.deepEqual(a.meetings(45000), []);
  a.muted.add("p-1");
  assert.deepEqual(a.meetings(50000), []);
});

test("public packets exclude private data, public statistics are opt-in", () => {
  const [a] = group(2);
  const first = a.move(sample(0), 0);
  assert.doesNotMatch(JSON.stringify(first), /never|profile|inventory|trace/);
  const shown = a.move(sample(0), 2000, true);
  assert.deepEqual(shown.point.profile, { rank: 3, summits: 4 });
  assert.doesNotMatch(JSON.stringify(shown), /never/);
});

test("localization, muted players, unknown IDs, replay and reconnect are handled before delivery", () => {
  const [a] = group(2);
  a.move(sample(0), 0);
  a.receive(motion(1, 1), 1);
  const message = { ...motion(1, 2), kind: "gesture", to: ["p-0"], gesture: "help" };
  assert.equal(translate("help", "fr-FR"), "J’ai besoin d’aide");
  assert.equal(translate("help", "en-US"), "I need help");
  assert.equal(translate("__proto__", "en"), null);
  for (const junk of [{ gesture: "pay" }, { from: "unknown" }, { to: ["p-8"] }, { epoch: "old" }])
    assert.equal(a.receive({ ...message, ...junk }, 2200), undefined);
  assert.deepEqual(a.receive(message, 2200), { id: "p-1", kind: "gesture", gesture: "help" });
  assert.equal(a.receive({ ...message, seq: 3 }, 2300), undefined);
  assert.equal(a.receive(message, 5000), undefined);
  a.muted.add("p-1");
  assert.equal(a.receive({ ...message, seq: 4 }, 6000), undefined);
  a.muted.clear();
  const next = state(2);
  next["p-1"][0].epoch = "new";
  a.roster(next);
  assert.equal(a.peers.size, 0);
  assert.equal(a.receive({ ...message, seq: 5 }, 7000), undefined);
  a.receive({ ...motion(1, 1), epoch: "new" }, 8000);
  assert.equal(a.peers.size, 1);
});

test("subscribers count duplicate listeners and the traffic allowance adapts", () => {
  const [a] = group(10);
  const duplicate = state(10);
  for (let i = 0; i < 10; i++) duplicate["p-" + i].push({ id: "old-" + i });
  a.roster(duplicate);
  assert.equal(a.subscribers, 20);
  a.move(sample(0), 0);
  assert.ok(a.next >= 2625);
});

test("recruitment carries only four choices, no position, and withdrawal clears the board", () => {
  const [a, b] = group(2);
  b.move(sample(1), 200);
  a.move(sample(0), 0);
  b.receive(a.move(sample(0, 7), 2000), 2000);
  const fields = { destination: "peak", place: "hut", departure: "15", spaces: 2 };
  const entry = a.post(fields);
  assert.deepEqual(Object.keys(entry).sort(), ["epoch", "from", "kind", "listing", "seq", "v"]);
  assert.deepEqual(entry.listing, fields);
  b.receive(entry, 2010);
  assert.deepEqual(b.peers.get(a.id).listing, fields);
  assert.equal(a.post(fields), undefined);
  b.receive(a.post(null), 2011);
  assert.equal(b.peers.get(a.id).listing, null);
});

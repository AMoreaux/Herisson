import test from "node:test";
import assert from "node:assert/strict";
import { Massif, translate, guests, scheduledDeparture, departuresFor, departureLabel } from "./adventure-presence.js";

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
  const fields = { destination: "peak", place: "hut", departure: "15", at: Date.now() + 900000, spaces: 2 };
  const entry = a.post(fields);
  assert.deepEqual(Object.keys(entry).sort(), ["epoch", "from", "kind", "listing", "seq", "v"]);
  assert.deepEqual(entry.listing, fields);
  b.receive(entry, 2010);
  assert.deepEqual(b.peers.get(a.id).listing, fields);
  assert.equal(a.post(fields), undefined);
  b.receive(a.post(null), 2011);
  assert.equal(b.peers.get(a.id).listing, null);
});

test("dix places au refuge, uniquement les tenues publiques des joueurs entrés dans la même salle", () => {
  const [a] = group(10);
  const room = "refuge:way/220270171";
  a.move({ ...sample(0), room }, 0);
  for (let i = 1; i < 10; i++) {
    const packet = motion(i, 1);
    packet.point.room = room;
    a.receive(packet, 20);
  }
  assert.equal(guests(a, room).length, 9);
  assert.deepEqual(Object.keys(guests(a, room)[0]), ["id", "name", "look"]);
  a.muted.add("p-1");
  a.receive(motion(2, 2), 500);
  const other = motion(3, 2);
  other.point.room = "refuge:way/326817179";
  a.receive(other, 500);
  const invalid = motion(4, 2);
  invalid.point.room = "<script>";
  a.receive(invalid, 500);
  assert.deepEqual(guests(a, room).map(p => p.id), ["p-5", "p-6", "p-7", "p-8", "p-9"]);
  assert.deepEqual(guests(a, "<script>"), []);
});

test("une porte sépare les rencontres de la salle et celles du sentier", () => {
  const [a] = group(2);
  const room = "refuge:way/220270171";
  a.move(sample(0), 0);
  const packet = motion(1, 1);
  packet.point.room = room;
  a.receive(packet, 10);
  assert.deepEqual(guests(a, room), []);
  a.meetings(100);
  assert.deepEqual(a.meetings(11000), []);
  a.move({ ...sample(0), room }, 12000);
  assert.equal(guests(a, room).length, 1);
  a.meetings(13000);
  assert.deepEqual(a.meetings(23000), ["p-1"]);
});

test("Rencontres distingue une place déjà réservée, réessaie et suit le retour en ligne", async (t) => {
  const { registerHooks } = await import("node:module");
  const source = new URL("./adventure-presence.js?reconnect", import.meta.url).href;
  const url = "data:text/javascript," + encodeURIComponent(`
    export const api = {}, currentClient = () => api, accountId = () => "alice";
  `);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === source && ["./access.js", "./auth.js"].includes(name))
        return { url, shortCircuit: true };
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { api } = await import(url);
  const { connectPeople, openPeople, people } = await import(source);
  const lifetime = new AbortController();
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem() {} } });
  t.after(() => storage ? Object.defineProperty(globalThis, "localStorage", storage) : delete globalThis.localStorage);
  const element = () => ({
    children: [], append(node) { this.children.push(node); },
    addEventListener() {}, setAttribute() {}, querySelectorAll: () => [],
    showModal() { this.open = true; },
    remove() { this.open = false; },
  });
  const body = element();
  const dialog = () => body.children.find(node => node.open);
  const message = () => dialog().children[1].textContent;
  const click = label => dialog().children.find(node => node.textContent === label).onclick();
  globalThis.window = Object.assign(new EventTarget(), { pyren3dCourse: () => JSON.stringify(sample(0)) });
  globalThis.document = Object.assign(new EventTarget(), {
    body, createElement: element, createElementNS: element,
    getElementById: id => id === "av-social" ? dialog() : null,
  });
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  t.after(() => {
    lifetime.abort();
    delete navigator.onLine;
    delete globalThis.window;
    delete globalThis.document;
  });
  let now = 0, tick, attempts = 0, mine = true;
  t.mock.method(performance, "now", () => now);
  t.mock.method(globalThis, "setInterval", fn => { tick = fn; });
  const user = { id: "alice", identities: [{ provider: "custom:coros", user_id: "alice", id: "id" }] };
  api.auth = { getSession: async () => ({ data: { session: { user } } }) };
  const last = Promise.withResolvers();
  let probes = 0;
  api.rpc = async (name, args) => {
    if (name === "adventure_massif") {
      probes++;
      return { error: { code: "PGRST202" } };
    }
    if (name === "adventure_admitted") return { data: mine };
    assert.equal(name, "adventure_seat");
    if (args.p_leave) return { data: -1 };
    return ++attempts < 3 ? { data: -1 } : last.promise;
  };
  api.realtime = { setAuth: async () => {} };
  api.channel = () => ({ on() {}, subscribe: fn => fn("SUBSCRIBED"), track: async () => "ok" });
  api.removeChannel = async () => {};
  connectPeople("alice", lifetime.signal, () => true);
  openPeople();
  await new Promise(setImmediate);
  assert.match(message(), /autre onglet/);
  assert.doesNotMatch(message(), /complet/);
  mine = false;
  click("Réessayer");
  await new Promise(setImmediate);
  assert.equal(attempts, 2);
  assert.match(message(), /place disponible/);
  now += 8000;
  tick();
  await new Promise(setImmediate);
  tick();
  assert.equal(attempts, 3);
  last.resolve({ data: 0 });
  await new Promise(setImmediate);
  assert.equal(people().online, true);
  assert.match(message(), /1 \/ 10/);
  click("Rester invisible");
  now += 8000;
  tick();
  await new Promise(setImmediate);
  assert.equal(attempts, 3);
  assert.equal(probes, 1, "une base sans migration conserve les réservations historiques");
  assert.match(message(), /invisible/);
});

test("status sharing follows profile opt-in and only accepts known titles", () => {
  const [a] = group(2);
  const player = sample(0);
  player.profile.title = "Montagnard";
  assert.equal(a.move(player, 0).point.profile, undefined);
  assert.equal(a.move(player, 2000, true).point.profile.title, "Montagnard");
  player.profile.title = "private";
  assert.equal(a.move(player, 4000, true).point.profile.title, undefined);
});

test("the departure clock is shared, filtered and expires even without a new packet", () => {
  const [a, b] = group(2);
  const now = Date.now();
  b.move(sample(1), 200);
  a.move(sample(0), 0);
  b.receive(a.move(sample(0, 7), 2000), 2000);
  const at = scheduledDeparture("15", now);
  const offer = { place: "hut", destination: "peak", spaces: 2, departure: "15", at };
  b.receive(a.post(offer), 2010);
  assert.equal(departuresFor(b, new Set(), now)[0].listing.at, at);
  assert.match(departureLabel(at, now + 600000), /dans 5 min/);
  assert.equal(departuresFor(b, new Set([a.id]), now).length, 0);
  assert.equal(departuresFor(b, new Set(), at + 300000).length, 0);
  b.receive(a.post({ ...offer, at: now + 7200000 }), 2020);
  assert.equal(b.peers.get(a.id).listing, null);
});

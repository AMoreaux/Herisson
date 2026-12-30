import test from "node:test";
import assert from "node:assert/strict";
import { DepartureMeeting, helpRequests, confirmedPass, waterChoices, belayNeighbors, exchangeChoices, groupRow, partnerInfo, sharedObjective, departureImpact, departureWarnings, partnerGap, departureAllowed, disconnectedParty, encounters, escapeOptions, tripSummary } from "./adventure-party.js";

test("the 180 seconds are real and a stale receipt grants no visit", () => {
  const ready = { confirmed: true, approved: "peak", receipt: "permit", members: [{ id: "1" }, { id: "2" }] };
  const lost = disconnectedParty(ready, 125, 179125);
  assert.equal(lost.remaining, 1);
  assert.equal(lost.paused, true);
  assert.equal(lost.receipt, null);
  assert.equal(lost.approved, null);
  assert.equal(lost.members.length, 2);
  const expired = disconnectedParty(lost, 125, 180125);
  assert.equal(expired.confirmed, false);
  assert.equal(expired.paused, false);
  assert.equal(expired.members.length, 0);
  assert.equal(expired.expired, true);
});

test("retreat is preferred to rescue until the old track is inaccessible", () => {
  const step = { x: 0, y: 0, gate: { minimum: 3 }, retreat: [-1, 1] };
  assert.deepEqual(escapeOptions(step, false), {});
  assert.deepEqual(escapeOptions(step, true), { retreat: "nord-ouest" });
  assert.deepEqual(escapeOptions({ ...step, stuck: true }, true), { freeRescue: true });
  assert.deepEqual(escapeOptions({ ...step, retreat: null }, true), { freeRescue: true });
  assert.deepEqual(escapeOptions({ ...step, gate: { minimum: 1 } }, true), {});
});

test("server and client use the same local game controls", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const sql =
    (await source("../../supabase/migrations/20261219122000_adventure_party.sql")) +
    (await source("../../supabase/migrations/20261219125500_adventure_passages.sql"));
  const map = JSON.parse(
    await source("../pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/massif.json"),
  );
  for (const [ring] of Object.values(map.glaciers)) {
    const expected = ring.map(([x, y]) => "(" + x + "," + y + ")").join(",");
    // SQL also accepts trailing decimal zeroes, which JSON discards.
    assert.ok(sql.replace(/\.0([,)])/g, "$1").includes(expected));
  }
  for (const [x, y] of map.summits) assert.ok(sql.includes("point(" + x + "," + y + ")"));
  const peaks = JSON.parse(await source("../../data/peaks.geojson"));
  for (const { id } of peaks.features) assert.ok(sql.includes("(" + id + ","));
});

// Exercise the browser's real subscription, polling and disconnect callbacks
// without asking for a Supabase session. Keep the module doubles local to
// this import so only the transport and timer are synthetic.
test("retry the first failed lookup and ignore late replies across a reconnection", async (t) => {
  const { registerHooks } = await import("node:module");
  const source = new URL("./adventure-party.js?test-recovery", import.meta.url).href;
  const url =
    "data:text/javascript," +
    encodeURIComponent(`
    export const state = {online:true, self:"alice", session:"test", peers:[]};
    export const people = () => state, partyRelay = () => state.relay;
    export const api = {}, gestures = {}, sendInvite = () => {}, sendMeeting = () => false;
    export { groupCanInvite, meetingDelays, meetingFields } from ${JSON.stringify(new URL("./adventure-presence.js", import.meta.url).href)};
    export const currentClient = () => api;
  `);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (context.parentURL === source && ["./adventure-presence.js", "./auth.js"].includes(name))
        return { url, shortCircuit: true };
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { state, api } = await import(url);
  const { installParty, updateParty, partyPeriodMs, assure, partyRequestPending } = await import(source);
  const root = new EventTarget();
  globalThis.window = root;
  const dataset = { account: "test-owner", adventure: "" };
  const storage = new Map();
  globalThis.document = { hidden: false, body: { dataset }, getElementById: () => null };
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.localStorage;
  });
  let now = 100,
    poll,
    attempts = 0;
  t.mock.method(performance, "now", () => now);
  t.mock.method(Date, "now", () => 1700000000000 + now);
  t.mock.method(globalThis, "setInterval", (fn, delay) => {
    assert.equal(delay, partyPeriodMs);
    assert(delay <= 250);
    poll = fn;
    return 1;
  });
  const snapshots = [];
  const group = { confirmed: true, party: "party", assuring: null, self: state.self, members: [{ id: "alice" }, { id: "bob" }] };
  let roster = group;
  const last = Promise.withResolvers();
  const steps = [];
  api.rpc = (_, { p_step }) => ({
    abortSignal: () => {
      steps.push(p_step);
      attempts++;
      if (attempts === 1) return { error: { code: "PGRST000" } };
      if (attempts === 3) return last.promise;
      return { data: roster };
    },
  });
  let step = { id: state.self, relay: "ecole:1", gate: { minimum: 1 } };
  installParty((op, input) => {
    if (op === "party-now") return { ...step, id: state.self };
    if (op === "party") snapshots.push(input.state);
  });
  updateParty({ journal: {} });
  await new Promise(setImmediate);
  await poll();
  assert.equal(attempts, 1, "observe backoff");
  now += 1300;
  await poll();
  assert.equal(attempts, 2);
  assert.equal(snapshots.at(-1).confirmed, true);
  assure("bob", "ecole:1");
  const reply = poll();
  assert.equal(partyRequestPending(), true);
  await poll();
  assert.equal(attempts, 3, "no overlapping requests");
  state.online = false;
  root.dispatchEvent(new CustomEvent("adventure-online", { detail: { online: false } }));
  assert.equal(snapshots.at(-1).paused, true);
  // The replacement socket may be ready before the previous HTTP
  // response reaches us. The old request still belongs to the lost link.
  state.online = true;
  root.dispatchEvent(new CustomEvent("adventure-online", { detail: { online: true } }));
  last.resolve({ data: { ...group, approved: "summit", receipt: "too-late" } });
  await reply;
  assert.equal(partyRequestPending(), false);
  assert.equal(snapshots.at(-1).paused, true);
  assert.equal(snapshots.at(-1).receipt, null);
  await poll();
  assert.equal(attempts, 4);
  assert.equal(steps[2].assure, "bob");
  assert.equal(steps[3].assure, undefined, "a late response cannot restore an offer");
  assure("bob", "ecole:1");
  roster = { ...group, assuring: "bob" };
  await poll();
  assert.equal(steps.at(-1).assure, "bob");
  assert.equal(steps.at(-1).renewBelay, undefined);
  await poll();
  assert.equal(steps.at(-1).renewBelay, true);
  assure(null);
  roster = group;
  await poll();
  assert.equal(steps.at(-1).assure, undefined);
  assert.equal(snapshots.at(-1).paused, false);
  step = { x: 1, y: 1, speed: 0, gate: { minimum: 1 } };
  const initial = attempts;
  for (let i = 0; i < 10; i++) {
    now += partyPeriodMs;
    await poll();
  }
  assert.equal(attempts - initial, 2, "stationary group renews every 1.2 seconds");
  step.x++;
  await poll();
  step.speed = 1;
  await poll();
  await poll();
  assert.equal(attempts - initial, 5, "movement always reaches SQL without a relay");
  const key = "pyren3d.aventure.party.test-owner.alice";
  assert.deepEqual([...storage], [[key, String(Date.now() + 180000)]]);
  updateParty(null);
  state.online = false;
  const count = snapshots.length;
  dataset.account = "other-owner";
  updateParty({ journal: {} });
  assert.equal(snapshots.length, count, "do not block another account");
  updateParty(null);
  dataset.account = "test-owner";
  state.self = "another-avatar";
  updateParty({ journal: {} });
  assert.equal(snapshots.length, count, "do not block a replacement avatar");
  updateParty(null);
  state.self = "alice";
  now += 179000;
  updateParty({ journal: {} });
  assert.equal(snapshots.at(-1).paused, true);
  assert.equal(snapshots.at(-1).remaining, 1, "offline reload must not restart the countdown");
  assert.deepEqual(snapshots.at(-1).members, [], "no cached partner or access grant");
  now += 1000;
  await poll();
  assert.equal(snapshots.at(-1).paused, false);
  assert.equal(snapshots.at(-1).confirmed, false);
  assert.equal(storage.size, 0, "solo terrain no longer requires a marker");
  updateParty(null);
  state.self = "another-avatar";
  updateParty({ journal: {} });
  storage.set(key, String(Date.now() + 12000));
  state.self = "alice";
  root.dispatchEvent(new Event("adventure-checkpoint"));
  await new Promise(setImmediate);
  assert.equal(snapshots.at(-1).remaining, 12, "character replacement without a HUD transition");
  roster = { members: [] };
  state.online = true;
  await poll();
  assert.equal(snapshots.at(-1).paused, false, "server confirmation releases a former partner");
  assert.equal(storage.size, 0);
  const soloAttempts = attempts;
  await poll();
  assert.equal(attempts, soloAttempts, "solo players do not poll");
  updateParty(null);
  step.flying = true;
  updateParty({ journal: {} });
  await new Promise(setImmediate);
  await poll();
  assert.equal(attempts, soloAttempts, "reconnecting in flight never sends the launch point to the party");
  step.flying = false;
  await poll();
  assert.equal(attempts, soloAttempts + 1, "resume the private lookup after landing");
  updateParty(null);
  roster = group;
  globalThis.localStorage.setItem = () => {
    throw Error("quota exceeded");
  };
  updateParty({ journal: {} });
  await new Promise(setImmediate);
  assert.equal(snapshots.at(-1).confirmed, false, "a failed durable lock must not grant passage");
  assert.equal(snapshots.at(-1).paused, true);
  updateParty(null);
});

test("encounters keep guidance beyond invitation range until visibility is lost", () => {
  const solo = { members: [], ids: [] };
  const peer = { id: "b", name: "Vic", nearby: true, outdoors: true };
  const [row] = encounters([peer], solo);
  assert.ok(row.propose && row.guide && !row.watching);
  assert.deepEqual(encounters([peer], solo, null, { id: "b" }), []);
  const far = { ...peer, nearby: false };
  assert.deepEqual(encounters([far], solo), []);
  const [tracked] = encounters([far], solo, "b");
  assert.ok(tracked.watching && tracked.guide && !tracked.propose);
  assert.deepEqual(encounters([{ ...far, outdoors: false }], solo, "b"), []);
  assert.deepEqual(encounters([{ ...peer, altitude: 2240 }], solo, "b"), []);
  assert.deepEqual(encounters([], solo, "b"), []);
});

test("only the leader can invite outside the group, with a free place", () => {
  const group = { self: "a", leader: "a", ids: ["a", "b"], members: [{}, {}] };
  const peers = ["b", "c"].map((id) => ({ id, nearby: true, outdoors: true }));
  const rows = encounters(peers, group);
  assert.deepEqual(rows.map((r) => r.propose), [false, true]);
  assert.ok(rows.every((r) => r.guide));
  assert.ok(encounters(peers, { ...group, leader: "b" }).every((r) => !r.propose));
  assert.ok(encounters(peers, { ...group, members: [{}, {}, {}, {}] }).every((r) => !r.propose));
});

test("group departure requires personal consent and the original refuge on receipt", () => {
  const members = [{ id: "alice" }, { id: "bob" }];
  const expedition = { phase: "preparing", origin: "hut", states: { alice: "ready", bob: "packing" } };
  const party = { members, ids: members.map(m => m.id), self: "alice", leader: "alice", expedition };
  const step = { room: "hut", quest: "" };
  assert.equal(tripSummary(party), "1/2 prêt");
  assert.equal(departureAllowed(party, step), false);
  const ready = { ...expedition, states: { alice: "ready", bob: "ready" } };
  assert.equal(tripSummary({ ...party, expedition: ready }), "2 accords sur 2");
  expedition.phase = "live";
  assert.equal(departureAllowed({ ...party, self: "bob" }, step), false);
  assert.equal(departureAllowed({ ...party, paused: true }, step), false);
  assert.equal(departureAllowed(party, { room: null }), false);
  assert.equal(departureAllowed(party, { room: "other" }), false);
  assert.equal(departureAllowed(party, { ...step, quest: "personal" }), false);
  assert.equal(departureAllowed(party, step), true);
  expedition.states.alice = "walking";
  assert.equal(departureAllowed(party, step), false);
  assert.deepEqual(encounters([{ id: "third", nearby: true }], party), []);
  expedition.states.alice = "arrived";
  assert.equal(tripSummary(party), "1/2 arrivé");
  expedition.phase = "done";
  assert.equal(tripSummary(party), "Expédition réussie");
  expedition.phase = "interrupted";
  assert.equal(tripSummary(party), "Poursuite en solo");
});

test("l’heure de départ dépend du groupe privé, du chef et du refuge, indépendamment du sac", () => {
  const room = "refuge:way/123";
  const members = ["a", "b", "c"].map(id => ({ id }));
  const states = { a: "ready", b: "packing", c: "packing" };
  const expedition = { id: "trip", origin: room, phase: "preparing", states };
  const party = { party: "team", self: "b", leader: "a", members, expedition };
  const world = { online: true, self: "b", room, peers: ["a", "c", "d"].map(id => ({ id, nearby: true })) };
  const now = Date.parse("2026-01-03T11:00:30Z");
  const at = Date.parse("2026-01-03T11:05:00Z");
  const proposal = { id: "a", reply: "propose", nonce: crypto.randomUUID(), at };
  const meeting = new DepartureMeeting();
  meeting.sync(party, room, world, now);
  assert.equal(meeting.send("propose", at, () => assert.fail("pas le chef"), now), false);
  for (const id of ["b", "c", "d"]) assert.equal(meeting.apply({ ...proposal, id }, now), false);
  assert.ok(meeting.apply(proposal, now));
  assert.equal(meeting.send("accept", at, () => false, now), false);
  assert.deepEqual(meeting.proposal.accepted, ["a"], "un échec réseau ne vaut pas accord");
  const vote = { ...proposal, id: "c", reply: "accept" };
  for (const invalid of [{ id: "a" }, { id: "b" }, { id: "d" }, { nonce: crypto.randomUUID() }, { at: at + 60000 }])
    assert.equal(meeting.apply({ ...vote, ...invalid }, now), false);
  assert.ok(meeting.apply(vote, now));
  assert.equal(meeting.apply({ ...vote, reply: "decline" }, now), false);
  meeting.sync({ ...party, expedition: { ...expedition, states: { ...states, b: "ready" } } }, room, world, now);
  assert.deepEqual(meeting.proposal.accepted, ["a", "c"]);
  for (const [group, place, presence] of [
    [{ ...party, paused: true }, room, world],
    [party, null, world],
    [party, room, { ...world, room: undefined }],
    [party, room, { ...world, online: false }],
    [party, room, { ...world, peers: [{ id: "a", nearby: true }, { id: "c", nearby: false }] }],
    [{ ...party, members: [{ id: "a", absent: true }, ...members.slice(1)] }, room, world],
    [{ ...party, expedition: { ...expedition, states: { ...states, c: "away" } } }, room, world],
    [{ ...party, expedition: { ...expedition, phase: "live" } }, room, world],
  ]) {
    meeting.sync(group, place, presence, now);
    assert.equal(meeting.proposal, null);
    assert.equal(meeting.apply({ ...proposal, nonce: crypto.randomUUID() }, now), false);
    meeting.sync(party, room, world, now);
    assert.equal(meeting.apply(proposal, now), false, "une ancienne proposition ne ressuscite pas");
    assert.ok(meeting.apply({ ...proposal, nonce: crypto.randomUUID() }, now));
  }
  for (const change of [{ leader: "c" }, { party: "new" }, { expedition: { ...expedition, id: "new" } },
    { members: members.slice(0, 2) }]) {
    meeting.sync({ ...party, ...change }, room, world, now);
    assert.equal(meeting.proposal, null);
    meeting.sync(party, room, world, now);
    assert.ok(meeting.apply({ ...proposal, nonce: crypto.randomUUID() }, now));
  }
});

test("la fiche compte uniquement les participants de mon objectif commun en cours", () => {
  const party = { members: ["a","b","c","d"].map(id => ({ id })), self: "a",
    expedition: { phase: "live", goal: "pic", states: { a: "walking", b: "arrived", c: "hut" } } };
  assert.equal(sharedObjective("pic", party), "Objectif commun · 3 participants");
  assert.equal(sharedObjective("lac", party), "");
  party.expedition.states.c = "withdrawn";
  assert.equal(sharedObjective("pic", party), "Objectif commun · 2 participants");
  assert.equal(sharedObjective("pic", { ...party, self: "c" }), "");
  party.expedition.phase = "preparing";
  assert.equal(sharedObjective("pic", party), "");
  assert.equal(sharedObjective("pic", { ...party, expedition: null }), "");
});

test("Quitter ou se désencorder prévient de la perte du classement uniquement en traversée de cordée", () => {
  const party = { members: ["a", "b"].map(id => ({ id, tied: true })), self: "a" };
  for (const op of ["leave", "untie"]) {
    assert.deepEqual(departureWarnings(party, op, 0), []);
    assert.deepEqual(departureWarnings(party, op, 1), []);
    assert.match(departureWarnings(party, op, 2)[0], /perdra le classement.*réencordez.*titre personnel/);
  }
  party.expedition = { phase: "live", states: { a: "walking", b: "walking" } };
  assert.equal(departureWarnings(party, "untie", 2).length, 1);
  assert.match(departureWarnings(party, "leave", 2)[1], /tentative à deux prendra fin/);
  party.members[0].tied = false;
  assert.deepEqual(departureWarnings(party, "leave", 2), [departureImpact(party)]);
});

test("abandonner à trois conserve la tentative des deux partenaires", () => {
  const party = { members: ["a","b","c"].map(id => ({ id })), self: "a",
    expedition: { phase: "live", states: { a: "walking", b: "walking", c: "walking" } } };
  assert.match(departureImpact(party), /2 autres pourront continuer/);
  party.expedition.states.c = "withdrawn";
  assert.match(departureImpact(party), /tentative à deux prendra fin/);
  party.expedition.states.b = "arrived";
  assert.equal(tripSummary(party), "1/2 arrivé");
  party.self = "c";
  assert.equal(departureImpact(party), "");
  assert.equal(tripSummary(party), "Objectif abandonné");
});

test("l’écart reste neutre sans axe de marche fiable", () => {
  assert.equal(partnerGap(10, 0, 90), "10 m devant");
  assert.equal(partnerGap(0, -4, 0), "4 m derrière");
  assert.equal(partnerGap(3, 0, 0), "3 m d’écart");
  assert.equal(partnerGap(0, 5), "5 m d’écart");
  assert.equal(partnerGap(0, 1), "À tes côtés");
});

test("le volet donne accès au groupe avant, pendant et après une expédition", () => {
  const members = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const s = { self: "a", members };
  const row = () => groupRow(s, "Groupe · 3", false);
  assert.deepEqual(row(), { label: "Voir le groupe", status: "3 joueurs" });
  s.expedition = { phase: "live", goal: "pic", states: { a: "walking", b: "walking", c: "walking" } };
  assert.equal(row().status, "3 joueurs");
  assert.equal(groupRow(s, "Proposition", true).status, "Proposition");
  s.expedition.states.c = "withdrawn";
  assert.equal(row().status, "3 joueurs");
  s.expedition.states.b = "arrived";
  assert.equal(row().status, "1/2 arrivé");
  s.expedition.phase = "interrupted";
  assert.equal(row().status, "Poursuite en solo");
  assert.equal(groupRow({ members: [] }, "Invitation · Léa", true).label, "Invitation · Léa");
});

test("les écarts de chaque partenaire cèdent la place aux états du groupe", () => {
  const members = [{ id: "a", x: 0, y: 1 }, { id: "b", x: 0, y: 13 }, { id: "c", x: 0, y: -3 }];
  const states = { a: "walking", b: "walking", c: "walking" };
  const s = { self: "a", members, expedition: { states } };
  assert.deepEqual(members.map(m => partnerInfo(s, m, 0).gap), ["", "12 m devant", "4 m derrière"]);
  assert.match(partnerInfo(s, members[1], 0, true).exchange, /Rapprochez/);
  assert.match(partnerInfo(s, members[2], 0, true).exchange, /Arrêt requis pour accepter/);
  members[2].y = -4;
  assert.match(partnerInfo(s, members[2], 0, false).exchange, /À portée/);
  states.b = "hut";
  members[2].absent = true;
  assert.deepEqual(members.map(m => partnerInfo(s, m, 0).gap), ["", "", ""]);
  states.b = "walking";
  s.paused = true;
  assert.equal(partnerInfo(s, members[1], 0).gap, "");
});

test("la fiche du partenaire propose uniquement les dons disponibles dans le sac", () => {
  const bottle = { id: "flasque", kind: "bottle", qty: 1, waterMl: 150, name: "Flasque" };
  const food = { id: "barre", kind: "food", qty: 1, name: "Barre" };
  const choices = exchangeChoices([
    bottle, { ...bottle, untreated: true }, { ...bottle, waterMl: 149 }, { ...bottle, qty: 0 },
    food, { ...food, qty: 0 }, { id: "corde-30", qty: 1 }, { id: "baudrier", qty: 1 },
  ]);
  assert.deepEqual(choices.map(({ op, item }) => [op, item]), [
    ["water", "flasque"], ["food", "barre"], ["rope", "corde-30"],
  ]);
  assert.equal(choices[0].detail, "Flasque");
  assert.equal(choices[1].detail, "Barre");
  assert.deepEqual(exchangeChoices([]), []);
});

test("seuls les voisins de corde présents peuvent être assurés au relais", () => {
  const group = { self:"b", confirmed:true, members:["a","b","c","d"].map(id => ({id})) };
  assert.deepEqual(belayNeighbors(group), []); // old RPC
  group.assuring = null;
  assert.deepEqual(belayNeighbors(group).map(m => m.id), ["a","c"]);
  assert.deepEqual(belayNeighbors({ ...group, paused:true }), []);
  assert.deepEqual(belayNeighbors({ ...group, confirmed:false }), []);
  assert.deepEqual(belayNeighbors({ ...group, self:"x" }), []);
  group.members[0].absent = true;
  assert.deepEqual(belayNeighbors(group).map(m => m.id), ["c"]);
  const lost = disconnectedParty({...group, assuring:"c", belay:"dalles:1"}, 0, 1000);
  assert.equal(lost.assuring,null);
  assert.equal(lost.belay,null);
});

test("une demande privée disparaît sur retrait, pause ou reconnexion sans renouveler son délai", () => {
  const request = { id: "b", gesture: "tired", gestured: "2026-12-27T10:00:00Z" };
  const party = { party: "party", members: [{ id: "a" }, request] };
  const first = helpRequests(new Map(), party, 1000);
  assert.equal(first.get("b").until, 61000);
  const stale = helpRequests(first, { ...party, members: [{ id: "a" }, { ...request, gesture: null }] }, 4500);
  assert.equal(stale.get("b").gesture, "tired");
  assert.equal(helpRequests(stale, party, 98000).get("b").until, 61000);
  assert.equal(helpRequests(first, party, 1100, true).get("b").until, 0);
  assert.equal(helpRequests(first, { ...party, paused: true }, 1250).size, 0);
  assert.equal(helpRequests(first, { ...party, members: [{ id: "a" }] }, 1250).size, 0);
  for (const gesture of ["thanks", "give", "take", "hello"]) {
    const withdrawn = { ...party, members: [{ id: "a" }, { ...request, gesture, gestured: 2000 }] };
    assert.equal(helpRequests(first, withdrawn, 2500).get("b").until, 0);
  }
});

test("une remise visible exige la proposition locale ou l’accord associé au reçu", () => {
  const receipts = [{ kind: "food", nonce: "bar" }];
  const sent = new Map([["bar", { kind: "food" }]]);
  const ping = { op: "ping" };
  assert.deepEqual(confirmedPass(ping, receipts, sent), { receiving: false });
  assert.equal(confirmedPass(ping, receipts, new Map()), undefined);
  assert.equal(confirmedPass(ping, [{ kind: "water", nonce: "bar" }], sent), undefined);
  assert.equal(confirmedPass(ping, [{ ...receipts[0], returned: true }], sent), undefined);
  const accept = nonce => confirmedPass({ op: "accept", nonce }, receipts, new Map());
  assert.deepEqual(accept("bar"), { receiving: true });
  assert.equal(accept("old"), undefined);
});

test("barres, traitements et mélanges sont distingués à la proposition comme à la réception", () => {
  const bar = { id: "clif-bar-chocolate-chip", kind: "food", name: "Clif Bar", qty: 1 };
  assert.equal(exchangeChoices([bar])[0].title, "Proposer une barre");
  const flask = { kind: "bottle", qty: 1, capacityMl: 500, waterMl: 350 };
  for (const receive of [true, false]) {
    assert.deepEqual(waterChoices([flask], receive), [flask]);
    for (const invalid of [{ untreated: true }, { pendingTablet: true }, { qty: 0 }, { drinkName: "Iso" }])
      assert.deepEqual(waterChoices([{ ...flask, ...invalid }], receive), []);
    assert.deepEqual(waterChoices([flask, { drinkCarbsG: 12 }], receive), []);
  }
  assert.deepEqual(waterChoices([{ ...flask, waterMl: 351 }], true), []);
});

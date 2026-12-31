import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { randomUUID } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { checkReply } from "./adventure-protocol.mjs";
import { verification, adventure, checkpointJournal } from "./adventure.mjs";

const owner = randomUUID(),
  avatar = randomUUID();

const version = {
  schema: 1,
  engine: 1,
  rules: 1,
  terrain: "maladeta-4",
  catalogue: "2026-12-17",
  terrainCrc: 42,
  catalogueCrc: 123,
};
const incident = {
  episode: "trip-600-Cold",
  kind: "cold",
  title: "Froid",
  reason: "Vent",
  choices: [{ id: "trip-600-Cold-rest", label: "Pause", item: null, duration: 60, cap: 0 }],
};
function replyFor(batch) {
  assert.equal(batch.protocol, 1);
  const n = batch.inputs.length,
    position = [0, 0],
    inventory = batch.inventory ?? { stock: {} };
  const state = {
    simulation: version,
    trip: batch.trip,
    at: position,
    book: { records: {}, shelter: null },
    journey: { drops: 0, events: {}, rest: null, achievements: [] },
    pack: inventory,
    roster: batch.roster,
    snapshot: { version: 2, clock_s: n, state: {}, session: { distance_m: 0 } },
    slope: {},
    departure: 0,
    changed_at: 0,
  };
  return {
    protocol: batch.protocol,
    saved: JSON.stringify(state),
    inventory,
    positions: batch.team > 1 ? batch.inputs.map(() => [batch.now, 0, 0]) : [],
    proofs: [],
    duration: n * 1000,
    deferredMs: 0,
    display: {
      position,
      seconds: n,
      consumed: n,
      distance: 0,
      team: batch.team,
      drops: 0,
      achievements: [],
      rest: null,
      incident: null,
      at: null,
      equipment: { harness: false, rope: 0 },
      live: false,
    },
  };
}

function server(jitter = false, corrupt = () => {}) {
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
      const result = replyFor(batch);
      if (deferredMs) {
        result.deferredMs = deferredMs;
        result.display.consumed = 1;
        result.display.incident = incident;
      }
      corrupt(result, batch);
      return result;
    },
  });
  const body = {
    op: "begin",
    owner,
    avatar,
    line: "start:hospice-france",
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
    { protocol: 1 },
    { simulation: version },
    { previous: "false" },
    { previousSha256: "a".repeat(64) },
    { p_known: "a".repeat(64) },
    { team: 2 },
    { belay: { anchor: "dalles:1", since: 0 } },
    { weather: {} },
    { now: 0 },
    { batchStart: 0 },
    { previousAt: 0 },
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
test("seul le départ de l’Hospice est ouvert aux nouvelles parties vérifiées", async () => {
  const f = server();
  await assert.rejects(f.send("valid", { ...f.body, line: "start:rencluse-virage" }));
  await f.send("valid", { ...f.body, line: "start:hospice-france" });
  assert.equal(f.received.length, 1);
  assert.equal(f.received[0].line, "start:hospice-france");
  assert.deepEqual(f.received[0].inputs, []);
});
test("la reprise en cordée conserve le début vérifié du premier pas", async () => {
  for (const [gap, roster, anchored] of [
    [20000, "pair", true], [1500, "pair", false], [180001, "pair", false], [20000, "former", false],
  ]) {
    const body = { op: "walk", owner, avatar, nonce: randomUUID(), revision: 3, inputs: [{}] };
    const previous = deflateRawSync(JSON.stringify({ roster, at: [3, 5] })).toString("base64");
    const send = verification({
      identify: async () => ({ uid: owner }),
      exchange: async (_, { p_write }) => {
        if (!p_write) return {
          revision: 3, now: 221000, at: 220693 - gap, credit: 0,
          previous, display: { traverseTeam: 2, position: [3, 5] }, roster: "pair", team: 2,
        };
        const end = [221000, 0, 0];
        assert.deepEqual(p_write.positions, anchored ? [[220693, 3, 5], end] : [end]);
        return { revision: 4, display: p_write.display };
      },
      worker: async (batch) => {
        const result = replyFor(batch);
        result.duration = 307;
        result.display.traverseTeam = 2;
        return result;
      },
    });
    assert.equal((await send("valid", body)).revision, 4);
  }
});
test("une présence tardive ne produit jamais de rejeu solo ni de double écriture", async () => {
  for (const phase of ["read", "commit", "offline"]) {
    let reads = 0, writes = 0, sleeps = 0;
    const body = { op: "walk", owner, avatar, nonce: randomUUID(), revision: 3, inputs: [{}] };
    const send = verification({
      identify: async () => ({ uid: owner }),
      sleep: async () => { sleeps++; },
      exchange: async (_, { p_write }) => {
        if (!p_write) {
          reads++;
          const late = phase === "offline" || (phase === "read" && reads === 1);
          return {
            revision: 3, now: 3000 + reads, at: 1000, credit: 0,
            previous: deflateRawSync("{}").toString("base64"),
            display: { traverseTeam: 2 }, roster: late ? "solo" : "pair",
            team: late ? 1 : 2, ropeWait: late,
          };
        }
        if (phase === "commit" && reads === 1) return { error: "rope_wait" };
        assert.equal(p_write.nonce, body.nonce);
        assert.equal(p_write.at, 3002);
        assert.equal(p_write.batchStart, 2002);
        writes++;
        return { revision: 4, display: p_write.display };
      },
      worker: async (batch) => {
        assert.equal(batch.team, 2);
        assert.equal(batch.roster, "pair");
        return replyFor(batch);
      },
    });
    if (phase === "offline") await assert.rejects(send("valid", body), /présence de la cordée/);
    else assert.equal((await send("valid", body)).revision, 4);
    assert.equal(sleeps, 1);
    assert.equal(reads, 2);
    assert.equal(writes, phase === "offline" ? 0 : 1);
  }
});
test("horloge vérifiée et interruption sans crédit illimité", async () => {
  const f = server();
  await f.send("valid", f.body);
  const body = { op: "walk", owner, avatar, nonce: randomUUID(), revision: 1, inputs: [{}] };
  await assert.rejects(f.send("valid", body), /temps/);
  f.advance(600000);
  await assert.rejects(f.send("valid", { ...body, inputs: Array(16).fill({}) }), /temps/);
  await f.send("valid", body);
  assert.deepEqual(JSON.parse(f.received.at(-1).previous).simulation, version);
  assert.equal(f.received[0].previousAt, null);
  assert.equal(f.received.at(-1).previousAt, 10000);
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
  const previous = JSON.stringify({ trip: "private" });

  const send = verification({
    identify: async () => ({ uid: owner }),
    exchange: async (_, { p_write }) => {
      assert.equal(p_write, null);
      return {
        revision: 3,
        team: 1,
        roster: "solo",
        now: 10000,
        previous: deflateRawSync(previous).toString("base64"),
        display: { seconds: 600, incident: { kind: "cold", choices: [{ id: "123-600-rest" }] } },
      };
    },
    worker: async (batch) => {
      assert.equal(batch.previous, previous);
      assert.deepEqual(batch.inputs, []);
      const result = replyFor(batch);
      result.display.incident = incident;
      return result;
    },
  });
  assert.deepEqual(await send("valid", { owner, avatar, op: "read" }), {
    revision: 3,
    display: { seconds: 600, incident, achievements: [] },
    accepted: 0,
  });
});

// Simulate an inventory transfer between a successful calculation and its
// conditional commit. The movement revision stays put until a write wins.
function concurrentBatch({ clocks = [2000], errors = [], onRead } = {}) {
  const body = { op: "walk", owner, avatar, nonce: randomUUID(), revision: 4, inputs: [{}] };
  const writes = [],
    runs = [],
    waits = [];
  let reads = 0;
  const send = verification({
    identify: async () => ({ uid: owner }),
    weather: () => null,
    sleep: async (ms) => waits.push(ms),
    exchange: async (_, { p_write }) => {
      if (p_write) {
        writes.push(p_write);
        const error = errors.shift();
        return error ? { error } : { revision: 5, display: p_write.display };
      }
      const ticket = writes.length;
      const row = {
        revision: 4,
        now: clocks[reads] ?? clocks.at(-1),
        at: 1000,
        credit: 0,
        team: 2,
        roster: "pair",
        ticket,
        previous: deflateRawSync(JSON.stringify({ simulation: version })).toString("base64"),
        inventory: { stock: {}, gels: 2 - ticket },
        award: ticket ? { receipt: "summit" } : null,
      };
      reads++;
      onRead?.(row, reads, body);
      return row;
    },
    worker: async (batch) => {
      runs.push(batch);
      return replyFor(batch);
    },
  });
  return { send: () => send("valid", body), writes, runs, waits, body };
}

test("un décalage et un transfert peuvent se succéder dans les deux ordres", async () => {
  for (const clocks of [
    [1850, 2000, 2025],
    [2000, 1850, 2025],
  ]) {
    const f = concurrentBatch({ clocks, errors: ["ticket"] });
    assert.equal((await f.send()).revision, 5);
    assert.deepEqual(f.waits, [150]);
    assert.deepEqual(
      f.runs.map((r) => r.now),
      clocks,
    );
    assert.equal(new Set(f.runs.map((r) => r.trip)).size, 1);
    assert.deepEqual(f.runs.at(-1).award, { receipt: "summit" });
    assert.deepEqual(
      f.writes.map((w) => w.ticket),
      [0, 1],
    );
    assert.deepEqual(
      f.writes.map((w) => w.inventory.gels),
      [2, 1],
    );
    for (const write of f.writes) {
      assert.equal(write.revision, f.body.revision);
      assert.equal(write.nonce, f.body.nonce);
    }
    assert.equal(f.writes.at(-1).credit, 25);
  }
});

test("une seule attente et un seul renouvellement, sans forcer une écriture en conflit", async () => {
  const repeated = concurrentBatch({ clocks: [1850, 2000, 2000], errors: ["ticket", "ticket"] });
  await assert.rejects(repeated.send(), /inventaire/);
  assert.deepEqual(repeated.waits, [150]);
  assert.equal(repeated.writes.length, 2);
  assert.equal(repeated.runs.length, 3);

  const early = concurrentBatch({ clocks: [2000, 1850, 1950], errors: ["ticket"] });
  await assert.rejects(early.send(), /temps du serveur/);
  assert.deepEqual(early.waits, [150]);
  assert.equal(early.writes.length, 1);

  const conflict = concurrentBatch({ errors: ["conflict"] });
  await assert.rejects(conflict.send(), /cordée/);
  assert.equal(conflict.runs.length, 1);
});

test("une révision concurrente arrête le recalcul, une commande déjà acceptée retrouve son résultat", async () => {
  for (const duplicate of [false, true]) {
    const f = concurrentBatch({
      clocks: [1850, 2000, 2010],
      errors: ["ticket"],
      onRead(row, n, body) {
        if (n === 3)
          Object.assign(row, {
            revision: 5,
            nonce: duplicate ? body.nonce : randomUUID(),
            display: { seconds: 42 },
            accepted: 1,
          });
      },
    });
    if (duplicate) assert.deepEqual(await f.send(), { revision: 5, display: { seconds: 42 }, accepted: 1 });
    else await assert.rejects(f.send(), /autre session/);
    assert.equal(f.runs.length, 2);
    assert.equal(f.writes.length, 1);
  }
});

test("un nouveau départ ne peut pas écraser un transfert survenu pendant sa création", async () => {
  const f = concurrentBatch({ errors: ["ticket"] });
  delete f.body.inputs;
  Object.assign(f.body, { op: "begin", line: "start:hospice-france" });
  await assert.rejects(f.send(), /inventaire/);
  assert.equal(f.writes.length, 1);
});

test("le suivi conserve la raison facultative des chutes et blessures", async () => {
  for (const kind of ["fall", "injury"]) {
    for (const extra of [{}, { fallReason: null }, { fallReason: "Pente mouillée à 99 %." }]) {
      const question = { ...incident, kind, ...extra };
      const f = server(false, (r) => { r.display.incident = question; });
      const result = await f.send("valid", f.body);
      assert.deepEqual(result.display.incident, question);
      assert.equal(f.count(), 1);
    }
  }
});

test("une réponse incomplète ou incompatible ne peut pas remplacer la sauvegarde", async () => {
  for (const corrupt of [
    (r) => delete r.protocol,
    (r) => (r.protocol = 999),
    (r) => delete r.inventory,
    (r) => (r.inventory.stock.gel = 3),
    (r) => (r.display.incident = { ...incident, seed: 42 }),
    (r) => (r.display.incident = { ...incident, fallReason: "Pente mouillée" }),
    (r) => (r.display.incident = { ...incident, kind: "fall", fallReason: 42 }),
    (r) => (r.display.incident = { ...incident, kind: "injury", fallReason: null, seed: 42 }),
    (r) => (r.display.incident = { ...incident, choices: [] }),
    (r) => (r.deferredMs = 10),
    (r) => (r.duration = NaN),
    (r) => (r.display.achievements = ["Premier col"]),
    (r) => delete r.display.position,
    (r) => (r.display.consumed = 7),
    (r) => (r.saved = "{}"),
    (r) => (r.saved = "illisible"),
    (r) => (r.saved = JSON.stringify({ ...JSON.parse(r.saved), simulation: null })),
    (r) => (r.positions = [[0, 0]]),
    (r) => (r.proofs = [{ rules: 99 }]),
    (r) => (r.display.previous = "private"),
  ]) {
    const f = server(false, corrupt);
    await assert.rejects(f.send("valid", f.body), /simulation/i);
    assert.equal(f.count(), 0);
  }
});

test("une reprise ne peut pas substituer un autre terrain à celui du départ", async () => {
  const f = server(false, (r, b) => {
    if (!b.previous) return;
    const state = JSON.parse(r.saved);
    state.simulation.terrainCrc++;
    r.saved = JSON.stringify(state);
  });
  await f.send("valid", f.body);
  f.advance(1000);
  await assert.rejects(
    f.send("valid", { op: "walk", owner, avatar, nonce: randomUUID(), revision: 1, inputs: [{}] }),
    /simulation/,
  );
  assert.equal(f.count(), 1);
});

test("un état tronqué renvoie une indisponibilité sans révéler le contenu du moteur", async () => {
  const f = server(false, (reply) => {
    const state = JSON.parse(reply.saved);
    delete state.snapshot.state;
    reply.saved = JSON.stringify(state);
  });
  const req = Object.assign(Readable.from([JSON.stringify(f.body)]), {
    method: "POST",
    headers: { authorization: "valid", "content-type": "application/json" },
  });
  const res = {
    setHeader() {},
    end(text) {
      this.payload = JSON.parse(text);
    },
  };
  await adventure(req, res, f.send);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.payload, { error: "Vérification indisponible. Le carnet personnel reste actif." });
  assert.equal(f.count(), 0);
});

test("un tampon devant la porte ne donne pas encore accès aux services", () => {
  const batch = { protocol: 1, inputs: [], team: 1, trip: "test", roster: "" };
  const reply = replyFor(batch);
  const state = JSON.parse(reply.saved);
  state.book.shelter = "refuge:way/63820853";
  state.book.indoors = false;
  reply.saved = JSON.stringify(state);
  checkReply(batch, reply);
  reply.display.at = "refuge:way/220270171";
  assert.throws(() => checkReply(batch, reply));
  state.book.indoors = true;
  reply.saved = JSON.stringify(state);
  reply.display.at = null;
  assert.throws(() => checkReply(batch, reply));
  reply.display.at = state.book.shelter;
  checkReply(batch, reply);
});

test("une ancienne sauvegarde restitue uniquement ses succès privés sans rejouer un pas", async () => {
  const previous = deflateRawSync(JSON.stringify({
    journey: { achievements: ["Premier refuge"], seed: 777 },
  })).toString("base64");
  const read = verification({
    identify: async () => ({ uid: owner }),
    exchange: async (_, { p_write }) => {
      assert.equal(p_write, null);
      return { revision: 3, previous, display: { seconds: 600 } };
    },
    worker: () => assert.fail("Aucun rejeu attendu"),
  });
  assert.deepEqual(await read("valid", { owner, avatar, op: "read" }), {
    revision: 3, display: { seconds: 600, achievements: ["Premier refuge"] }, accepted: 0,
  });
});

test("la demi-pension reste privée et le minuteur de repos doit correspondre", () => {
  const batch = { protocol: 1, inputs: [], team: 1, trip: "test", roster: "" };
  const reply = replyFor(batch);
  const state = JSON.parse(reply.saved);
  reply.display.rest = { kind: "sleep", remaining: 60 };
  const verify = (extra) => {
    state.journey.rest = { ...reply.display.rest, ...extra };
    reply.saved = JSON.stringify(state);
    checkReply(batch, reply);
  };
  verify({});
  verify({ breakfast: false });
  verify({ breakfast: true });
  verify({ breakfast: true, hours: 4 });
  for (const hours of [3, 5.5, 9]) assert.throws(() => verify({ breakfast: false, hours }));
  reply.display.rest.remaining = 61;
  assert.throws(() => verify({ breakfast: false, hours: 4 }));
  reply.display.rest.remaining = 60;
  assert.throws(() => verify({ breakfast: 1 }));
  assert.throws(() => verify({ breakfast: true, remaining: 61 }));
  reply.display.rest.remaining = 4 * 3600 / 3.25;
  verify({ breakfast: true, clock: true, hours: 4 });
  assert.throws(() => verify({ breakfast: true, clock: false, hours: 4 }));
  const camp = { kit: {}, observed: {} };
  verify({ breakfast: false, clock: true, camp });
  assert.throws(() => verify({ breakfast: true, clock: true, camp }));
  assert.throws(() => verify({ breakfast: false, clock: true, camp, hours: 4 }));
  reply.display.rest.remaining++;
  assert.throws(() => verify({ breakfast: false, clock: true, hours: 4 }));
  reply.display.rest.kind = "nap";
  reply.display.rest.remaining = 1200 / 3.25;
  verify({ breakfast: false, clock: true });
  assert.throws(() => verify({ breakfast: false }));
  reply.display.rest.remaining = 30;
  assert.throws(() => verify({ breakfast: false, hours: 4 }));
  assert.throws(() => verify({ breakfast: true }));
});

test("un retrait d’assurage pendant le calcul impose un nouveau rejeu sans bonus", async () => {
  const grant = { anchor: "pilier:1", since: 1600 };
  const f = concurrentBatch({
    errors: ["ticket"],
    onRead(row, n) { row.belay = n === 1 ? grant : null; },
  });
  const result = await f.send();
  assert.equal(result.revision, 5);
  assert.deepEqual(f.runs.map(r => r.belay), [grant, null]);
  assert.deepEqual(f.writes.map(w => w.belay), [grant, null]);
  assert.equal(result.belay, undefined);
});

test("le suivi accepte l’indice zéro au pied d’une voie et refuse les indices mal formés", async () => {
  for (const relay of ["ecole:0", "ecole:1", "ecole:2", "ecole:00", "ecole:-1", "ecole:01"]) {
    const f = server(false, result => { result.display.relay = relay; });
    const advance = f.send("valid", f.body);
    if (["ecole:0", "ecole:1", "ecole:2"].includes(relay)) assert.equal((await advance).display.relay, relay);
    else await assert.rejects(advance);
  }
});

test("chaque reprise attend la validation du journal, même pendant une écriture concurrente", async () => {
  const read = { p_owner: owner, p_avatar: avatar, p_write: null };
  let release, calls = 0;
  const journal = checkpointJournal(async (token, args) => {
    calls++;
    if (token !== "authorized") throw Error("denied");
    if (args.p_write) return { revision: 2 };
    if (args.p_avatar !== avatar || args.p_owner !== owner) {
      assert.equal(args.p_known, undefined);
      return { error: "avatar" };
    }
    if (!args.p_known) return { previous: "first" };
    return new Promise(resolve => {
      release = () => resolve({ previousSha256: args.p_known, now: 22, inventory: { food: 0 }, ticket: "new" });
    });
  });
  assert.equal((await journal("authorized", read)).previous, "first");
  const pending = journal("authorized", read);
  await journal("authorized", { ...read, p_write: { previous: "next" } });
  assert.equal((await journal("authorized", { ...read, p_owner: randomUUID() })).error, "avatar");
  assert.equal((await journal("authorized", { ...read, p_avatar: randomUUID() })).error, "avatar");
  await assert.rejects(journal("expired", read), /denied/);
  release();
  const response = await pending;
  assert.equal(response.previous, "first");
  assert.equal(response.now, 22);
  assert.deepEqual(response.inventory, { food: 0 });
  assert.equal(response.ticket, "new");
  assert.equal(calls, 6);
});

test("une empreinte différente ne permet jamais de réutiliser un état privé", async () => {
  const read = { p_owner: owner, p_avatar: avatar, p_write: null };
  const journal = checkpointJournal(async (_, args) =>
    args.p_known ? { previousSha256: "wrong" } : { previous: "original" });
  await journal("valid", read);
  await assert.rejects(journal("valid", read));
});

test("le rejeu vérifie les quatre totaux privés et refuse les gains impossibles", () => {
  const batch = { protocol: 1, inputs: [{ aim: [1, 2] }], team: 1, trip: "test", roster: "" };
  const reply = replyFor(batch);
  const state = JSON.parse(reply.saved);
  const xp = { trail: 1, trek: 0, climbing: 0, alpinism: 0 };
  state.journey.disciplines = xp;
  reply.saved = JSON.stringify(state);
  assert.throws(() => checkReply(batch, reply));
  reply.display.disciplines = xp;
  checkReply(batch, reply);
  assert.throws(() => checkReply({ ...batch, inputs: [{ rest: 1 }] }, reply));
  batch.previous = reply.saved;
  for (const invalid of [{ trail: 0 }, { trek: 33 }, { climbing: -1 }, { level: 50 }, { alpinism: 0.1 }]) {
    state.journey.disciplines = reply.display.disciplines = { ...xp, ...invalid };
    reply.saved = JSON.stringify(state);
    assert.throws(() => checkReply(batch, reply));
  }
  const empty = { ...batch, inputs: [] };
  const resumed = replyFor(empty);
  state.journey.disciplines = resumed.display.disciplines = { ...xp, trek: 1 };
  const restored = JSON.parse(resumed.saved);
  restored.journey = state.journey;
  resumed.saved = JSON.stringify(restored);
  assert.throws(() => checkReply(empty, resumed));
});

test("le rattrapage utilise les anciens compteurs privés une seule fois", () => {
  const batch = { protocol: 1, inputs: [], team: 1, trip: "test", roster: "" };
  const reply = replyFor(batch);
  const state = JSON.parse(reply.saved);
  Object.assign(state.journey, {
    distance_m: 12500, ascent_m: 1250, descent_m: 1250, practice: [400, 250, 300, 500],
    disciplines: { trail: 30, trek: 10, climbing: 20, alpinism: 105 },
  });
  batch.previous = JSON.stringify(state);
  state.journey.historical_xp = { trail: 147, trek: 147, climbing: 280, alpinism: 0 };
  state.journey.disciplines = reply.display.disciplines = { trail: 177, trek: 157, climbing: 300, alpinism: 105 };
  reply.saved = JSON.stringify(state);
  checkReply(batch, reply);
  const migrated = reply.saved;
  state.journey.historical_xp.trail++;
  state.journey.disciplines.trail++;
  reply.saved = JSON.stringify(state);
  assert.throws(() => checkReply(batch, reply));
  batch.previous = migrated;
  assert.throws(() => checkReply(batch, reply));
  state.journey.historical_xp.trail--;
  reply.saved = JSON.stringify(state);
  assert.throws(() => checkReply(batch, reply));
});

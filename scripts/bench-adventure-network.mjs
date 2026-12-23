// End-to-end G/H exercise against a private, disposable Supabase stack.
// No user credentials, project URL, permanent data or deployment.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Massif } from "../crates/pyren3d-viewer/adventure-presence.js";
import { partyPeriodMs } from "../crates/pyren3d-viewer/adventure-party.js";
import { member } from "../crates/pyren3d-viewer/project.js";
import { images, withStack } from "./bench-adventure-stack.mjs";

const sdk = createRequire(resolve(process.argv[2] || ".", "package.json"));
const { createClient } = sdk("@supabase/supabase-js");
const WebSocket = sdk("ws");
const seconds = Number(process.argv[3] || 1800);
assert(Number.isInteger(seconds) && seconds >= 60 && seconds <= 1800, "60 to 1800 real seconds");
const period = Number(process.argv[4] || partyPeriodMs);
assert(period >= 200 && period <= 400 && Number.isInteger(period));
// OSM way/220270171 at [0.650797, 42.669332] in the Maladeta projection.
// During stage 3 every position must stay inside the 30 m refuge zone.
const hut = { x: 2935.905, y: 3258.367 };
const groups = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [8, 9],
];
const now = () => performance.now();
const stats = (values) => {
  const sorted = values.slice().sort((a, b) => a - b);
  const p = (q) => Number(sorted[Math.ceil(sorted.length * q) - 1]?.toFixed(2));
  return { count: values.length, p50: p(0.5), p95: p(0.95), max: p(1) };
};
const unwrap = ({ data, error }) => {
  if (error) throw Error(error.code + " " + error.message);
  return data;
};
async function until(test, why, timeout = 10000) {
  const end = now() + timeout;
  while (!test()) {
    if (now() > end) throw Error("Timeout: " + why);
    await wait(40);
  }
}

await withStack(async ({ ports, key, sql }) => {
  const clients = [],
    ids = new Map(),
    sent = new Map();
  const packetTimes = [],
    intervals = [],
    partyTimes = [],
    memberTimes = [],
    memberIntervals = [];
  const traffic = new Map();
  let errors = [],
    sentCount = 0,
    delivered = 0,
    invites = 0,
    closures = 0;
  let stage = 0,
    steady = false;
  function account(client, kind, n) {
    assert(Number.isFinite(n));
    client.bytes += n;
    if (kind === "rpc") client.rpcBytes += n;
    const second = Math.floor(now() / 1000);
    const counts = traffic.get(second) || { ws: 0, rpc: 0 };
    counts[kind]++;
    traffic.set(second, counts);
  }
  function create(i) {
    const group = groups.find((g) => g.includes(i)) || [i];
    const c = {
      i,
      group,
      id: randomUUID(),
      session: randomUUID(),
      bytes: 0,
      rpcBytes: 0,
      sockets: new Set(),
      login: { email: "walker" + i + "@example.test", password: randomBytes(22).toString("hex") },
      sent: [0, 0, 0],
      received: [new Set(), new Set(), new Set()],
      previous: new Map(),
      welcomed: new Set(),
      poses: new Map(),
      privateLast: new Map(),
      actions: new Set(),
      expectedClose: false,
      point: { x: hut.x + i, y: hut.y },
      style: 0,
    };
    ids.set(c.id, c);
    class Transport extends WebSocket {
      constructor(url) {
        const ws = new URL(url);
        assert.equal(ws.host, new URL(ports.realtime).host);
        ws.pathname = "/socket/websocket";
        super(ws, { headers: { Host: "realtime-dev.localhost" }, perMessageDeflate: false });
        c.sockets.add(this);
        this.on("message", (data) => account(c, "ws", Buffer.byteLength(data)));
        this.on("close", () => {
          c.sockets.delete(this);
          if (!c.expectedClose) closures++;
        });
      }
      send(data, ...args) {
        account(c, "ws", Buffer.byteLength(data));
        return super.send(data, ...args);
      }
    }
    const localFetch = async (input, init) => {
      const url = new URL(input);
      const route = /^\/(auth|rest)\/v1(\/.*)$/.exec(url.pathname);
      assert(route && url.host === new URL(ports.realtime).host, "Unexpected service");
      const target = ports[route[1]] + route[2] + url.search;
      const response = await fetch(target, { ...init, redirect: "error", signal: AbortSignal.timeout(3000) });
      if (route[1] === "rest") {
        const size = (await response.clone().arrayBuffer()).byteLength;
        account(c, "rpc", Buffer.byteLength(init.body || "") + size);
      }
      return response;
    };
    c.client = createClient(ports.realtime, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: localFetch },
      realtime: { transport: Transport },
    });
    c.rpc = async (method, body) => unwrap(await c.client.rpc("adventure_" + method, body));
    c.admit = (session = c.session, leave = false) =>
      c.rpc("seat", {
        p_owner: c.owner,
        p_avatar: c.id,
        p_session: session,
        p_leave: leave,
      });
    return c;
  }
  async function login(c) {
    const { session, user } = unwrap(await c.client.auth.signInWithPassword(c.login));
    assert(member(user) && user.id === c.owner);
    await c.client.realtime.setAuth(session.access_token);
  }
  async function seed(c) {
    await login(c);
    const stock = { baudrier: { slot: "worn", carried: 1, total: 1 } };
    if (c.group[0] === c.i) stock["corde-30"] = { slot: "bag", carried: 1, total: 1 };
    const save = await c.rpc("sync", {
      p_owner: c.owner,
      p_revision: 0,
      p_adventure: randomUUID(),
      p_write: randomUUID(),
      p_payload: JSON.stringify({
        avatar: { id: c.id },
        simulation: { private: "probe" },
        runner: {},
        journey: { padding: "z".repeat(65536) },
        pack: { light: 0, busy: 0, stock },
      }),
    });
    assert.equal(save.revision, 1);
  }
  async function enter(c) {
    c.expectedClose = false;
    const world = (c.world = new Massif(c.id, c.seat));
    c.epoch = randomUUID();
    const ch = (c.channel = c.client.channel("aventure-maladeta", {
      config: { private: true, broadcast: { self: false, ack: false }, presence: { key: c.id } },
    }));
    ch.on("presence", { event: "sync" }, () => world.roster(ch.presenceState()));
    ch.on("broadcast", { event: "adventure" }, ({ payload }) => {
      try {
        const t = now();
        const action = world.receive(payload, t);
        if (action?.kind === "invite") {
          assert(!c.actions.has(action.nonce));
          c.actions.add(action.nonce);
          invites++;
        }
        if (payload.kind !== "move" || world.latest.get(payload.from) !== payload.seq) return;
        const key = payload.epoch + "." + payload.seq;
        const record = sent.get(key);
        assert(record && !record.seen.has(c.i), "Missing or duplicate position");
        record.seen.add(c.i);
        c.received[record.stage].add(payload.from);
        packetTimes.push(t - record.at);
        if (record.steady && steady) {
          const last = c.previous.get(payload.epoch);
          if (last != null) intervals.push(t - last);
          c.previous.set(payload.epoch, t);
        }
        delivered++;
      } catch (e) {
        errors.push(e);
      }
    });
    await new Promise((ok, fail) =>
      ch.subscribe((status, error) => {
        if (status === "SUBSCRIBED") ok();
        else if (!c.expectedClose) fail(Error("Join " + status + " " + error?.message));
      }, 5000),
    );
    assert.equal(await ch.track({ id: c.id, seat: c.seat, epoch: c.epoch }), "ok");
  }
  async function disconnect(c, cut = false) {
    c.expectedClose = true;
    if (cut) for (const ws of c.sockets) ws.terminate();
    await c.client.removeAllChannels();
    await c.client.realtime.disconnect();
    c.channel = null;
  }
  const active = () => clients.slice(0, 10);
  async function setup() {
    clients.push(...Array.from({ length: 11 }, (_, i) => create(i)));
    await Promise.all(
      clients.map(async (c) => {
        const { user } = unwrap(await c.client.auth.signUp(c.login));
        assert(member(user));
        c.owner = user.id;
      }),
    );
    // Exercise both sides of the confirmed-email migration on this local stack.
    sql("update auth.users set email_confirmed_at=null;");
    for (const c of clients) {
      const { error } = await c.client.rpc("adventure_sync", { p_owner: c.owner });
      assert.equal(error?.code, "42501", "An unconfirmed email cannot grant access");
    }
    sql("update auth.users set email_confirmed_at=now();");
    await Promise.all(clients.map(seed));
    const admit = async (c) => {
      c.seat = await c.admit();
    };
    await Promise.all(clients.slice(0, 8).map(admit));
    await Promise.all(clients.slice(8, 10).map(admit));
    assert.deepEqual(
      active()
        .map((c) => c.seat)
        .sort(),
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    );
    assert.equal(await clients[10].admit(), -1);
    assert.equal(await clients[0].admit(randomUUID()), -1);
    // Even possession of a peer's public avatar and synthetic session ID
    // must not let one owner control that other player's party.
    const { error } = await clients[0].client.rpc("adventure_party", {
      p_session: clients[1].session,
      p_avatar: clients[1].id,
      p_step: { x: 0, y: 0 },
      p_action: { op: "ping" },
    });
    assert.equal(error?.code, "42501");
    const excluded = clients[10];
    await assert.rejects(enter(excluded), (e) => {
      console.log("Session without a seat:", e.message);
      return e.message.includes("Join CHANNEL_ERROR Unauthorized");
    });
    await disconnect(excluded);
    await Promise.all(active().map(enter));
    await until(() => active().every((c) => c.world.members.size === 10), "ten private presences");
    console.log("10 authenticated private channels, duplicate tab and eleventh player refused");
  }
  async function send(c, packet) {
    if (!packet) return;
    if (packet.kind === "move") {
      const record = { at: now(), stage, steady, seen: new Set() };
      sent.set(packet.epoch + "." + packet.seq, record);
      sentCount++;
      c.sent[stage]++;
    }
    const delivered = await c.channel.send({ type: "broadcast", event: "adventure", payload: packet });
    assert.equal(delivered, "ok");
  }
  function position(c) {
    const look = { style: [0, 0, 0, 0, 0, 0, c.style], models: Array(14).fill(""), harness: true, light: 0 };
    return { ...c.point, name: "Walker " + c.i, id: c.id, heading: 10, look };
  }
  function movement(c) {
    return send(c, c.world.move(position(c), Date.now()));
  }
  const keyOf = (p) => p.x + "," + p.y;
  async function party(c, action = { op: "ping" }) {
    const at = now();
    const p = c.point;
    c.poses.set(keyOf(p), at);
    const response = await c.rpc("party", {
      p_session: c.session,
      p_avatar: c.id,
      p_step: {
        ...p,
        speed: 2.5,
        harness: true,
        rope: Number(c.i === c.group[0]),
        gate: { minimum: 1, reason: null },
        summit: null,
      },
      p_action: action,
    });
    const t = now();
    assert(!JSON.stringify(response).includes("probe"));
    if (action.op !== "ping" && action.op !== "gesture") return response;
    partyTimes.push(t - at);
    assert.deepEqual(
      response.members.map((x) => ids.get(x.id).i),
      c.group,
    );
    if (response.paused) c.sawPause = true;
    if (steady) assert(response.confirmed && !response.paused, "Unconfirmed group " + c.i);
    c.confirmed = response.confirmed;
    for (const m of response.members) {
      if (m.id === c.id) continue;
      const sender = ids.get(m.id);
      if (m.gesture) {
        assert.equal(sender.i, c.group[0]);
        c.welcomed.add(m.gestured);
      }
      if (!steady || m.absent) continue;
      // Match the exact position echoed by PostgreSQL to its sender's
      // monotonic clock. Repeated snapshots are not fresh positions.
      const at = sender.poses.get(keyOf(m));
      assert(at != null, "Unknown partner coordinates");
      const prev = c.privateLast.get(m.id);
      if (prev?.at === at) continue;
      if (prev) memberIntervals.push(t - prev.received);
      memberTimes.push(t - at);
      c.privateLast.set(m.id, { at, received: t });
    }
    return response;
  }
  async function formation() {
    // Drop one presence and release its seat like the invisible switch.
    const hidden = clients[8];
    await disconnect(hidden);
    await hidden.admit(hidden.session, true);
    await until(() => active().every((c) => c === hidden || c.world.members.size === 9), "invisibility");
    assert.equal(await hidden.admit(), hidden.seat);
    await enter(hidden);
    await until(() => active().every((c) => c.world.members.size === 10), "visibility");
    const start = now();
    while (!active().every((c) => c.world.peers.size === 9)) {
      assert(now() - start < 9000, "Initial positions not received");
      await Promise.all(active().map(movement));
      await wait(50);
    }
    // Keep at least the 1800 ms between two gestures by a given leader.
    for (let rank = 1; rank < 4; rank++) {
      if (rank > 1) await wait(1800);
      for (const group of groups) {
        if (rank >= group.length) continue;
        const lead = clients[group[0]];
        const c = clients[group[rank]],
          nonce = randomUUID();
        await party(lead, { op: "invite", target: c.id, nonce });
        await send(lead, lead.world.packet("invite", { to: [c.id], nonce }));
        await until(() => c.actions.has(nonce), "invitation " + c.i);
        await party(c, { op: "accept", nonce });
      }
    }
    await Promise.all(active().map((c) => party(c, { op: "tie" })));
    for (const c of active()) {
      const reply = await party(c);
      assert(reply.confirmed && !reply.paused && reply.self === c.id);
    }
    assert.equal(invites, 7);
    console.log("Visibility restored, 7 invitations accepted, parties 4/4/2 confirmed");
  }
  function point(c, elapsed) {
    const duration = seconds / 3;
    const t = elapsed / duration;
    const phase = (c.group[0] * Math.PI) / 6;
    const radius = Math.min(700, duration * 1.5);
    const d = t < 1 ? radius * t : t < 2 ? radius * Math.cos((t - 1) * Math.PI * 1.5) : 0;
    return {
      x: Number((hut.x + c.i + d * Math.cos(phase) + 2.2 * Math.sin(elapsed)).toFixed(5)),
      y: Number((hut.y + d * Math.sin(phase) + 2.2 * Math.cos(elapsed)).toFixed(5)),
    };
  }
  async function exercise() {
    sent.clear();
    sentCount = delivered = 0;
    packetTimes.length = partyTimes.length = 0;
    traffic.clear();
    const start = now(),
      limits = [seconds / 3, (seconds * 2) / 3];
    let last = -1,
      renew = 8,
      cut = false,
      restored = false,
      nextLog = 60;
    const interrupted = [clients[0], clients[5]];
    const gap = limits[1] + Math.min(15, seconds / 15);
    const pending = new Set();
    function task(p) {
      pending.add(p);
      p.catch((e) => errors.push(e)).finally(() => pending.delete(p));
    }
    for (const c of active()) {
      c.bytes = c.rpcBytes = 0;
      c.sent.fill(0);
      c.received.forEach((s) => s.clear());
      // Reproduce unrelated browser timer phases with a deterministic offset.
      c.nextPoll = Math.round(c.i * 0.618 * period) % period;
    }
    while ((now() - start) / 1000 < seconds) {
      const t = (now() - start) / 1000;
      if (errors.length) throw errors[0];
      stage = Number(t >= limits[0]) + Number(t >= limits[1]);
      if (stage !== last) {
        console.log("Stage " + (stage + 1) + " at " + Math.floor(t) + " s");
        last = stage;
      }
      if (t >= nextLog) {
        console.log(
          JSON.stringify({
            seconds: Math.floor(t),
            sentCount,
            delivered,
            rpc: partyTimes.length,
            transitP95: stats(memberTimes).p95,
            intervalP95: stats(memberIntervals).p95,
          }),
        );
        nextLog += 60;
      }
      // Exclude the initial roster and the deliberate reconnect from
      // steady-state intervals. Every public frame still counts toward I/O.
      const stable = t > 2 && (t < gap - 1 || t > gap + 9);
      if (steady !== stable) {
        steady = stable;
        active().forEach((c) => {
          c.previous.clear();
          c.privateLast.clear();
        });
      }
      if (!cut && t >= gap) {
        cut = true;
        await Promise.all(interrupted.map((c) => disconnect(c, true)));
        console.log("Two broken WebSockets, private polling suspended for 6 s");
      }
      if (cut && !restored && t >= gap + 6) {
        for (const c of [clients[2], clients[7]]) assert(c.sawPause, "No server party pause");
        await Promise.all(
          interrupted.map(async (c) => {
            await login(c);
            assert.equal(await c.admit(), c.seat);
            await enter(c);
          }),
        );
        restored = true;
        console.log("Both players signed in again and recovered the original seats");
      }
      if (t >= renew) {
        renew += 12;
        task(
          Promise.all(
            active()
              .filter((c) => c.channel)
              .map(async (c) => assert.equal(await c.admit(), c.seat)),
          ),
        );
      }
      for (const c of active()) {
        if (!c.channel) continue;
        const frozen = [0, 4].includes(c.group[0]) ? Math.min(6, Math.max(0, t - gap)) : 0;
        c.point = point(c, t - frozen);
        if (stage === 2) assert(Math.hypot(c.point.x - hut.x, c.point.y - hut.y) < 30);
        if (t > limits[0] + 1 && c.i === 3) c.style = 1;
        task(movement(c));
        if (t * 1000 >= c.nextPoll && !c.polling) {
          c.nextPoll += period;
          if (c.nextPoll <= t * 1000) c.nextPoll = t * 1000 + period;
          c.polling = true;
          let action;
          if (t > limits[0] + 3 && c.i === c.group[0] && !c.greeted) {
            action = { op: "gesture", gesture: "thanks" };
            c.greeted = true;
          }
          task(
            party(c, action).finally(() => {
              c.polling = false;
            }),
          );
        }
      }
      await wait(30);
    }
    await Promise.allSettled([...pending]);
    await wait(500);
    if (errors.length) throw errors[0];
    const peak = (kind) => Math.max(...[...traffic.values()].map((s) => s[kind]));
    const all = active();
    const lost = [...sent.values()].filter((r) => r.steady).reduce((n, r) => n + 9 - r.seen.size, 0);
    const summary = {
      seconds,
      period,
      images,
      positions: sentCount,
      deliveries: delivered,
      lostStable: lost,
      unplannedClosures: closures,
      invites,
      wsFramesPeak: peak("ws"),
      rpcPeak: peak("rpc"),
      payloadBytesPerSecond: all.map((c) => Math.round(c.bytes / seconds)),
      rpcBytesPerSecond: all.map((c) => Math.round(c.rpcBytes / seconds)),
      sentPerPlayer: all.map((c) => c.sent),
      peersPerStage: all.map((c) => c.received.map((x) => x.size)),
      publicTransitMs: stats(packetTimes),
      publicIntervalMs: stats(intervals),
      privateRoundtripMs: stats(partyTimes),
      privateTransitMs: stats(memberTimes),
      privateIntervalMs: stats(memberIntervals),
      privateP95WithinBudget: stats(memberTimes).p95 <= 250 && stats(memberIntervals).p95 <= 500,
    };
    console.log(JSON.stringify(summary, null, 2));
    assert.equal(closures, 0);
    assert.equal(lost, 0);
    for (const c of all) {
      assert(c.confirmed && c.sent.every((n) => n > 0) && c.received.every((s) => s.size === 9));
      assert.equal(c.welcomed.size, c.i === c.group[0] ? 0 : 1);
      assert.equal(c.world.members.size, 10);
      assert.equal(c.world.peers.size, 9);
      if (c.i !== 3) assert.equal(c.world.peers.get(clients[3].id).look.style[6], 1);
    }
    assert.equal(invites, 7);
    assert(memberTimes.length > 0 && memberIntervals.length > 0);
    console.log("All ten players exchanged positions and recovered");
    if (period <= partyPeriodMs) assert(summary.privateP95WithinBudget, "Partner latency target missed");
  }
  async function checkBelay() {
    // Separate from the timed walk. Place a synthetic party at a real game relay.
    const catalogue = JSON.parse(readFileSync(new URL("../crates/pyren3d-terrain/voies.v1.json", import.meta.url)));
    const route = catalogue.walls.find(w => w.id === "eperon");
    const [x, y] = route.anchors[2];
    const relay = route.id + ":2";
    const [a, b, c, d] = active();
    sql(`update public.adventure_party_members set x=${x}, y=${y}
      where party=(select party from public.adventure_party_members where avatar='${a.id}');`);
    const ping = (player, target, renewBelay = false) => player.rpc("party", {
      p_session: player.session, p_avatar: player.id, p_action: { op: "ping" },
      p_step: { x, y, speed: 0, harness: true, rope: Number(player === a), relay, assure: target?.id, renewBelay },
    });
    for (const player of [a, b, c, d]) await ping(player);
    assert.equal((await ping(a, d)).assuring, null, "Non-neighbor");
    const candidates = [a, c];
    const offers = await Promise.all(candidates.map(player => ping(player, b)));
    const winners = candidates.filter((_, i) => offers[i].assuring === b.id);
    assert.equal(winners.length, 1, "Only one adjacent belayer");
    assert.equal((await ping(b)).belay, relay);
    const other = candidates.find(player => player !== winners[0]);
    assert.equal((await ping(winners[0])).assuring, null);
    assert.equal((await ping(b)).belay, null);
    assert.equal((await ping(other, b)).assuring, b.id);
    assert.equal((await ping(b)).belay, relay);

    await disconnect(other, true);
    const connected = [a, b, c, d].filter(player => player !== other);
    const start = now();
    while (now() - start < 3200) {
      await Promise.all(connected.map(player => ping(player)));
      await wait(partyPeriodMs);
    }
    const paused = await ping(b);
    assert(paused.paused && !paused.belay);
    await login(other);
    assert.equal(await other.admit(), other.seat);
    await enter(other);
    for (const player of [a, b, c, d]) await ping(player);
    const back = await ping(b);
    assert(back.confirmed && !back.paused && !back.belay);
    assert.equal((await ping(other, b, true)).assuring, null, "A heartbeat cannot restart protection");
    assert.equal((await ping(other, b)).assuring, b.id);
    assert.equal((await ping(b)).belay, relay);
    console.log("Belay: concurrent offers, handover, disconnection and fresh confirmation OK");
  }
  try {
    await setup();
    await formation();
    await exercise();
    await checkBelay();
  } finally {
    await Promise.allSettled(clients.map((c) => disconnect(c)));
  }
});

import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { sandbox } from "./sandbox.mjs";
import { levels, samples, verifyClaims } from "./metrics.mjs";
import { subscribe } from "./audience.mjs";

const { secret, key, users, rpc } = sandbox();
const tick = createHmac("sha256", secret).update("schedule").digest("hex");
const plan = { flasks: 2, gels: 6, climb: 60, descent: 64, poles: false, jacket: true, refill: true };
const rounds = Number(process.argv[3] ?? 4);
const bibs = Number(process.argv[4] ?? 10);
assert.ok(Number.isInteger(rounds) && rounds >= 2 && rounds <= 30);
assert.ok(Number.isInteger(bibs) && bibs >= 2 && bibs <= 10);

// Wait for sibling requests before cleaning up, even on a failed assertion.
async function all(tasks) {
  const results = await Promise.allSettled(tasks);
  const failure = results.find(r => r.status === "rejected");
  if (failure) throw failure.reason;
  return results.map(r => r.value);
}

async function launch(clock = 0) {
  const child = fork(new URL("./instance.mjs", import.meta.url), [String(clock)]);
  const close = async () => {
    if (!child.connected) return;
    const exited = once(child, "exit");
    child.disconnect();
    await exited;
  };
  try {
    const [{ port }] = await once(child, "message", { signal: AbortSignal.timeout(15000) });
    async function post(body, user = users[0]) {
      const headers = body ? { authorization: "Bearer " + user.token }
        : { "x-aneto-tick": tick, "x-aneto-simulation": "1" };
      const response = await fetch("http://127.0.0.1:" + port + "/api/aneto", {
        method: "POST", headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(25000),
      });
      if (!response.ok) throw Error((body?.op ?? "tick") + " HTTP " + response.status);
      if (body) return response.json();
    }
    return { child, post, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function stage(count) {
  const rooms = new Map(), hosts = [], views = [];
  const commands = [], batches = [], ages = [];
  const start = Date.now() - 31000;
  // Registration uses a separate pre-start clock. Actual measurements
  // use the wall clock, including network transit to the database.
  const setup = await launch(start - 30000);
  try {
    for (let i = 0; i < count; i++) {
      const route = i % 2 ? "paderna" : "aneto";
      const { id } = await setup.post({ op: "create", start, route, timeScale: 60, mode: "strategie",
        eventMode: "realiste", name: "Runner0", plan });
      const room = { id, revision: 0 };
      rooms.set(id, room);
      for (let j = 1; j < bibs; j++)
        await setup.post({ op: "join", id, name: "Runner" + j, plan }, users[j]);
      for (const index of [0, 10]) {
        const race = await setup.post({ op: "read", id }, users[index]);
        views.push({ room, screen: await subscribe(key, users[index], race, index === 0 ? 1 : undefined) });
      }
    }
    await setup.close();
    for (let i = 0; i < 2; i++) hosts.push(await launch());
    for (let round = 0; round < rounds; round++) {
      if (round === Math.floor(rounds / 2)) {
        // Both replicas lose their worker and all in-memory state.
        await all(hosts.map(host => host.close()));
        for (let i = 0; i < hosts.length; i++) hosts[i] = await launch();
      }
      const since = Date.now();
      const leases = [];
      await all(hosts.map(async (host, i) => {
        const claim = once(host.child, "message", { signal: AbortSignal.timeout(15000) });
        const begin = performance.now();
        const tickTime = host.post().then(() => performance.now() - begin);
        // Start competing writes only after the claim. An earlier command
        // would postpone the lease. Leave half the rooms to the tick alone.
        const actions = claim.then(async ([{ ids }]) => {
          leases.push(ids);
          for (const id of ids.filter((_, n) => n % 2 === 0)) {
            const room = rooms.get(id);
            const value = 60 + room.revision;
            const start = performance.now();
            const result = await hosts[1 - i].post({ op: "act", id, revision: room.revision, action: "pace", value });
            commands.push(performance.now() - start);
            assert.equal(result.me.revision, ++room.revision);
            assert.equal(result.me.state.pace, value);
          }
          return ids.length;
        });
        const [duration, size] = await all([tickTime, actions]);
        if (size) batches.push(duration);
      }));
      verifyClaims([...rooms.keys()], leases);
      // Observe the stored winner without triggering a fallback simulation
      // or a checkpoint write that could mask a missed publication.
      const deadline = Date.now() + 5000;
      await all([...rooms.values()].map(async room => {
        const { frame, version } = await rpc("live_load", { id: room.id, read: true });
        assert.ok(frame.shared.now >= since && frame.shared.version === version, "Stale publication");
        room.version = version;
        room.published = frame.shared.now;
      }));
      ages.push(...await all(views.map(({ room, screen }) =>
        screen.age(room.published, room.version, room.revision, deadline))));
      if (round + 1 < rounds) await wait(Math.max(0, since + 6000 - Date.now()));
    }
    const commandMs = samples(commands, 500);
    const batchMs = samples(batches, 3000);
    console.log(JSON.stringify({ rooms: count, bibs, rounds, subscribers: views.length,
      commandMs, batchMs, frameAgeMs: samples(ages) }));
    if (!commandMs.pass || !batchMs.pass) process.exitCode = 1;
  } finally {
    try {
      await all([setup.close(), ...views.map(v => v.screen.close()), ...hosts.map(host => host.close())]);
    } finally {
      await all([...rooms.keys()].map(async id => assert.equal(await rpc("delete", { id }), true)));
    }
  }
}

for (const count of levels(process.argv[2] ?? "2,8,17")) {
  assert.equal((await rpc("directory")).length, 0, "The sandbox must be empty");
  await stage(count);
}
assert.equal((await rpc("directory")).length, 0, "Incomplete cleanup");

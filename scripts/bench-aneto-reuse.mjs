// Fixed local workload, no network. Assert deterministic work and freshness,
// report wall time separately so a busy CI runner cannot fail on speed alone.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { competitionWorker } from "../server/competition-worker.mjs";
import { raceJournal, raceJournalCache } from "../server/commentary.mjs";
import { races } from "../server/races.mjs";
import { raceProfile } from "../server/sectors.mjs";
import { simulationFor } from "../server/simulation.mjs";

const plan = { flasks: 2, gels: 6, climb: 60, descent: 64, poles: false, jacket: true, refill: true };
const ultra = "parking-way-34983460--tour-pyrenees-330--boucle";
const round = value => Math.round(value * 10) / 10;

async function terrain() {
  const routes = ["aneto", "paderna", ultra];
  const profiles = routes.map(route => {
    const { course, rows, sectors } = raceProfile(route);
    const entry = {
      id: route, route, plan, aid: course.aid, summit: course.summit, sectorEnds: sectors.map(s => s.end),
    };
    const request = { entry, profileKey: simulationFor(route).profile, commands: [], elapsed: 0 };
    return { request, rows, bytes: Buffer.byteLength(JSON.stringify(rows)) };
  });
  let transfers = 0, bytes = 0;
  const worker = competitionWorker(simulationFor("aneto").engine, {
    spawn(...args) {
      const proc = spawn(...args);
      const write = proc.stdin.write.bind(proc.stdin);
      proc.stdin.write = (line, ...rest) => {
        if (line.includes('"profile":[')) {
          transfers++;
          bytes += selected.bytes;
        }
        return write(line, ...rest);
      };
      return proc;
    },
  });
  const sequence = [0, 1, 0, 1, 0, 1, 2, 0, 2, 1];
  const results = [];
  let selected;
  const start = performance.now();
  try {
    for (const index of sequence) {
      selected = profiles[index];
      const result = await worker.run(selected.request, selected.rows);
      assert.equal(result.status, "running");
      assert.ok(!("retainedProfiles" in result));
      if (results[index]) assert.deepEqual(result, results[index]);
      results[index] = result;
    }
  } finally {
    worker.close();
  }
  assert.equal(transfers, profiles.length);
  return { requests: sequence.length, transfers, bytes, ms: round(performance.now() - start) };
}

function journal() {
  const { course } = raceProfile(ultra);
  const players = Array.from({ length: 10 }, () => ({ state: { status: "running", trace: [] } }));
  const room = { id: "ultra", players };
  const cache = raceJournalCache();
  let computed = 0, reused = 0, fullMs = 0, cachedMs = 0;
  function record({ computedIntervals, reusedIntervals }) {
    computed += computedIntervals;
    reused += reusedIntervals;
  }
  const progress = channel("aneto.journal");
  progress.subscribe(record);
  const reads = 20;
  try {
    for (let t = 2880; t < 2880 + reads; t++) {
      for (const [i, { state }] of players.entries()) {
        for (let s = state.trace.length; s <= t; s++)
          state.trace.push(s === 0 ? 0 : Math.round(24 * s + 7 * i + 12 * Math.sin(s / 80 + i)));
        state.time = t * 15;
        state.m = state.trace.at(-1);
      }
      const start = performance.now();
      const reference = raceJournal(players, [], course);
      const middle = performance.now();
      const result = cache.read(room, 1, course);
      fullMs += middle - start;
      cachedMs += performance.now() - middle;
      assert.deepEqual(result, reference);
    }
  } finally {
    progress.unsubscribe(record);
  }
  assert.equal(computed, 2880 + reads - 1);
  assert.equal(reused, (reads - 1) * (2880 + reads / 2 - 1));
  return { reads, computed, reused, fullMs: round(fullMs), cachedMs: round(cachedMs) };
}

async function accelerated() {
  const start = 200000;
  let row, now = 0, loads = 0, simulations = 0, maxAgeMs = 0, maxAgeS = 0;
  const journal = {
    load() { loads++; return structuredClone(row); },
    save(room, version, frame) {
      row = structuredClone({ room, version: version + 1, frame });
      return true;
    },
  };
  const store = races(null, () => now, journal, () => 2);
  const completed = channel("aneto.simulation");
  function count({ kind }) {
    if (kind === "live") simulations++;
  }
  completed.subscribe(count);
  const names = Array.from({ length: 10 }, (_, i) => "Runner" + (i + 1));
  try {
    const { id } = await store.request({
      op: "create", start, route: "aneto", timeScale: 60, mode: "strategie", name: names[0], plan,
    }, names[0]);
    for (const name of names.slice(1)) await store.request({ op: "join", id, name, plan }, name);
    loads = 0;
    const begin = performance.now();
    for (const wave of [2000, 4000, 6000]) {
      for (const [i, name] of names.entries()) {
        now = start + wave + i * 10;
        const result = await store.request({ op: "read", id }, name);
        assert.equal(result.rows.find(r => r.me).bib, i + 1);
        assert.equal(result.serverNow ?? result.now, now);
        maxAgeMs = Math.max(maxAgeMs, now - result.now);
        maxAgeS = Math.max(maxAgeS, Math.floor((now - start) * 60 / 1000) - result.me.state.time);
      }
    }
    assert.equal(loads, 30);
    assert.equal(simulations, 30);
    assert.ok(maxAgeMs < 250 && maxAgeS < 15);
    return { loads, simulations, maxAgeMs, maxAgeS, ms: round(performance.now() - begin) };
  } finally {
    completed.unsubscribe(count);
    store.close();
  }
}

console.log("Terrain", await terrain());
console.log("Journal", journal());
console.log("x60", await accelerated());

import test from "node:test";
import assert from "node:assert/strict";
import { competitionWorker } from "./competition-worker.mjs";
import { BibDenied, races } from "./races.mjs";
import { SimulationUnavailable } from "./simulation.mjs";

const plan = { flasks: 2, gels: 6, climb: 60, descent: 64, poles: false, jacket: true, fuel: 50, refill: true };
const create = { op: "create", start: 200000, route: "aneto", mode: "strategie", weather: "storm", name: "Ana", plan };

// Hold one real preview at the process boundary, without relying on CPU speed.
async function setup(t) {
  let now = 0;
  let hold = false;
  const started = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const previews = [];
  const store = races(":memory:", () => now, undefined, () => 2, {
    workerFactory(engine, options) {
      const process = competitionWorker(engine, options);
      return {
        close: process.close,
        async run(request, rows) {
          if (hold && request.forecast) {
            previews.push(request.entry.plan.climb);
            started.resolve();
            await resume.promise;
          }
          return process.run(request, rows);
        },
      };
    },
  });
  t.after(() => {
    resume.resolve();
    store.close();
  });
  const { id } = await store.request(create, "ana");
  await store.request({ op: "join", id, name: "Bob", plan }, "bob");
  hold = true;
  const send = (op, args = {}) => store.request({ op, id, ...args }, "ana");
  return { send, id, store, previews, started: started.promise, resume: resume.resolve, start: () => { now = 400000; } };
}

test("a pending draft releases its room for newer drafts and shares identical work", async t => {
  const r = await setup(t);
  const draft = climb => r.send("forecast", { plan: { ...plan, climb } });
  const first = assert.rejects(draft(61), SimulationUnavailable);
  const second = assert.rejects(draft(62), SimulationUnavailable);
  const latest = Promise.all([draft(64), draft(64)]);
  const frame = await r.send("read");
  assert.equal(frame.me.revision, 0);
  r.resume();
  await Promise.all([first, second]);
  const [a, b] = await latest;
  assert.deepEqual(a, b);
  assert.deepEqual(r.previews, [61, 64]);
});

test("race start and competing decisions do not wait for a pre-start draft", async t => {
  const r = await setup(t);
  const old = assert.rejects(r.send("forecast", { plan }), /Départ donné/);
  await r.started;
  r.start();
  await r.store.tick();
  const pace = value => r.send("act", { revision: 0, action: "pace", value });
  const [first, second] = await Promise.allSettled([pace(72), pace(81)]);
  assert.equal(first.value.me.revision, 1);
  assert.equal(first.value.me.state.pace, 72);
  assert.match(second.reason.message, /Décision déjà traitée/);
  r.resume();
  await old;
});

test("revoking a mobile bib while a forecast runs prevents delivery", async t => {
  const r = await setup(t);
  const { credential } = await r.send("pair");
  const phone = await r.store.forPhone({ op: "scan", id: r.id }, credential.token);
  const old = assert.rejects(r.store.forPhone({ op: "forecast", id: r.id, plan }, phone.credential.token), BibDenied);
  await r.started;
  await r.send("unpair");
  r.resume();
  await old;
});

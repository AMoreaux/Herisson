import test from "node:test";
import assert from "node:assert/strict";
import { leaderboard, totals } from "./adventure-records.js";

function result(runner, minutes, changes = {}) {
  return {
    id: runner + minutes,
    runner,
    name: runner,
    kind: "summit",
    from: "hut",
    to: "peak",
    via: [],
    route: [],
    catalogue: "A",
    at: Date.UTC(2026, 6, 1) / 1000,
    seconds: minutes * 60,
    metres: 2500,
    ascent: 800,
    conditions: { weather: 1, light: 1, team: 1, snowM: 0, unknownM: 0 },
    ...changes,
  };
}

test("filters precede selecting a personal best and recalculating ranks", () => {
  const dry = result("lou", 40);
  const wet = result("lou", 45, { conditions: { ...dry.conditions, weather: 3, light: 2, snowM: 1500 } });
  const other = result("sam", 43, { conditions: { ...wet.conditions } });
  const missing = result("mia", 38, { conditions: { ...dry.conditions, unknownM: 1500, weather: 0 } });
  const data = [dry, wet, other, missing];
  const initial = leaderboard(data, dry);
  assert.deepEqual(
    initial.leaders.map((r) => r.seconds),
    [2280, 2400, 2580],
  );
  assert.equal(initial.eligible.length, 4);
  const subset = leaderboard(data, dry, {
    season: "Été",
    year: "2026",
    month: "7",
    week: "2026 S27",
    weather: "2",
    light: "2",
    snow: "half",
  });
  assert.deepEqual(
    subset.leaders.map((r) => [r.runner, r.seconds, r.rank]),
    [
      ["sam", 2580, 1],
      ["lou", 2700, 2],
    ],
  );
  assert.equal(leaderboard(data, dry, { snow: "none" }).leaders.length, 1);
  assert.deepEqual(leaderboard(data, dry), initial);
});

test("segmentation respects starts, direction, ordered controls and unchanged groups", () => {
  const first = result("lou", 40, { kind: "segment", via: ["a", "b"] });
  const data = [
    first,
    { ...first, from: "parking" },
    { ...first, from: first.to, to: first.from },
    { ...first, via: ["b", "a"] },
    { ...first, via: ["a"] },
    { ...first, conditions: { ...first.conditions, team: 2 } },
    { ...first, conditions: { ...first.conditions, changed: true } },
  ];
  assert.deepEqual(leaderboard(data, first).eligible, [first]);
  assert.equal(leaderboard(data, data[5], { team: "2" }).eligible.length, 1);
  assert.equal(leaderboard(data, data[5], { team: "3" }).eligible.length, 0);
});

test("rankings use verified matches of one catalogue version", () => {
  const r = result("lou", 40, { passportPct: 42 });
  const rows = [
    r,
    { ...r, to: "other" },
    { ...r, id: "revisit" },
    { ...r, to: "third", catalogue: "B" },
    { ...r, kind: "endurance", metres: 9000, ascent: 2500 },
  ];
  assert.equal(totals(rows, "count", "A", "peak")[0].score, 2);
  assert.equal(totals(rows, "peaks", "A")[0].score, 2);
  assert.equal(totals(rows, "passport", "A")[0].score, 42);
  assert.equal(totals(rows, "metres", "A")[0].score, 9000);
  assert.equal(totals(rows, "ascent", "A")[0].score, 2500);
});

test("the local reference sends only the selected start and intensity and leaves actual movement to the GPS", async (t) => {
  const { records } = await import("./adventure-records.js");
  const old = Object.fromEntries(["document", "location", "fetch"].map((k) => [k, globalThis[k]]));
  t.after(() => Object.assign(globalThis, old));
  const root = {
    isConnected: true,
    querySelector: () => ({}),
    closest: () => ({
      close: () => {
        root.closed = true;
      },
    }),
  };
  globalThis.document = { createElement: () => root };
  globalThis.location = { hostname: "127.0.0.1", protocol: "http:" };
  const calls = [];
  const from = "start:besurta-sentier",
    to = "refuge:way/220270171";
  const result = {
    id: "ref",
    from,
    to,
    trace: [
      [10, 20, 0],
      [20, 30, 10],
    ],
    seconds: 10,
    metres: 12,
    ascent: 0,
  };
  globalThis.fetch = async (url, options) => {
    assert.equal(url, "http://127.0.0.1:4897/replay");
    assert.equal(options.credentials, "omit");
    assert.deepEqual(JSON.parse(options.body), { from, intensity: 65 });
    return { ok: true, json: async () => result };
  };
  const open = () =>
    records(
      { replaceChildren() {} },
      { origin: from, attempts: [], longest: 0, highest: 0 },
      (op, args) => calls.push([op, args]),
      assert.fail,
    );
  open();
  const click = (ar) => root.onclick({ target: { closest: () => ({ dataset: { ar } }) } });
  const pending = click("simulate");
  root.onchange({ target: { dataset: { filter: "intensity" }, value: "80" } });
  await pending;
  assert.doesNotMatch(root.innerHTML, /Courir avec ce fantôme/);
  open();
  await click("simulate");
  assert.match(root.innerHTML, /Courir avec ce fantôme/);
  assert.deepEqual(calls, []);
  await click("race");
  assert.deepEqual(calls, [
    ["ghost", { id: "ref", public: result }],
    ["gps", { id: to }],
  ]);
  assert.equal(root.closed, true);
  globalThis.location.hostname = "example.org";
  open();
  assert.doesNotMatch(root.innerHTML, /Calculer un fantôme/);
});

// Exercise the real panel callbacks with controllable server and clock.
async function panel(t) {
  const { records } = await import("./adventure-records.js");
  const old = Object.fromEntries(
    ["document", "location", "setInterval", "clearInterval"].map((k) => [k, globalThis[k]]),
  );
  t.after(() => Object.assign(globalThis, old));
  const root = {
    isConnected: true,
    open: true,
    closest() {
      return this;
    },
  };
  globalThis.document = { createElement: () => root };
  globalThis.location = { hostname: "example.org", protocol: "https:" };
  const timers = new Set();
  globalThis.setInterval = (fn) => {
    timers.add(fn);
    return fn;
  };
  globalThis.clearInterval = (fn) => timers.delete(fn);
  const a = result("Lou", 45, { ghost: true, revision: 1 });
  const b = result("Max", 46, { ghost: true, revision: 1 });
  const server = {
    list: () => ({ board: [a, b], mine: [a] }),
    check: () => ({ available: false }),
    trace: () => ({
      trace: [
        [0, 0, 0],
        [1, 1, 1],
      ],
    }),
  };
  const state = { attempts: [], longest: 0, highest: 0, selected: null };
  let active = null;
  const command = (op, data) => {
    if (op === "ghost") active = data.id || null;
    else if (op === "info") return { records: { selected: active } };
    else assert.fail("Unrecognized command");
  };
  const rpc = (_, body) => server[body.p_action || "list"](body);
  records({ replaceChildren() {} }, state, command, (text) => assert.match(text, /Fantôme/), { owner: "Lou", rpc });
  const click = (ar, key) => root.onclick({ target: { closest: () => ({ dataset: { ar, key } }) } });
  t.after(() => click("off", ""));
  return {
    root,
    server,
    timers,
    a,
    b,
    active: () => active,
    choose: (r) => click("public", r.id),
    poll: [...timers][0],
  };
}

test("a late failed check cannot cancel the timer of the next shared ghost", async (t) => {
  const { server, timers, choose, a, b, active, poll } = await panel(t);
  const blocked = Promise.withResolvers();
  server.check = ({ p_id }) => (p_id === a.id ? blocked.promise : { available: false });
  await choose(a);
  const checking = [...timers].find((fn) => fn !== poll)();
  await choose(b);
  blocked.reject(new Error("network down"));
  await checking;
  assert.equal(active(), b.id);
  assert.equal(timers.size, 2);
  await [...timers].find((fn) => fn !== poll)();
  assert.equal(active(), null);
  assert.equal(timers.size, 1);
});

test("a late board cannot revoke a newly selected ghost, an external withdrawal refreshes an open panel", async (t) => {
  const { root, server, timers, choose, a, b, active, poll } = await panel(t);
  assert.match(root.innerHTML, /#2 Max/);
  await choose(a);
  const blocked = Promise.withResolvers();
  server.list = () => blocked.promise;
  const reading = poll();
  await choose(b);
  blocked.resolve({ board: [], mine: [{ ...a, ghost: false }] });
  await reading;
  assert.equal(active(), b.id);
  assert.equal(timers.size, 2);
  server.list = () => ({ board: [b], mine: [] });
  await poll();
  assert.match(root.innerHTML, /#1 Max/);
  assert.match(root.innerHTML, /Masquer le fantôme/);
  server.list = () => ({ board: [], mine: [] });
  await poll();
  assert.equal(active(), null);
  assert.doesNotMatch(root.innerHTML, /Max|Masquer le fantôme/);
  root.open = false;
  await poll();
  assert.equal(timers.size, 0);
});

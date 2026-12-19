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

test("the private trial sends only live commands and follows its server result at the matching start", async (t) => {
  const { privateTrial } = await import("./adventure-records.js");
  const { setInterval, clearInterval } = globalThis;
  t.after(() => Object.assign(globalThis, { setInterval, clearInterval }));
  let poll;
  globalThis.setInterval = (fn) => {
    poll = fn;
    return fn;
  };
  globalThis.clearInterval = () => {
    poll = null;
  };
  const origin = "start:besurta-sentier",
    other = "parking:way/1530149422";
  const starts = { [origin]: "Sentier", [other]: "La Besurta" };
  const route = [
    [10, 20],
    [40, 50],
  ];
  const finish = {
    id: "trial-01",
    from: origin,
    to: "refuge:way/220270171",
    seconds: 240,
    trace: [
      [10, 20, 0],
      [40, 50, 240],
    ],
    metres: 18,
    ascent: 4,
  };
  let paused = 0,
    finished = false,
    live = true,
    blocked = null;
  const calls = [];
  const request = async (data) => {
    calls.push(data);
    if (data.op === "start")
      return {
        key: "key",
        elapsed: 0,
        intensity: data.intensity,
        done: false,
        route,
        distance: 18,
        xy: route[0],
        metres: 0,
      };
    if (data.op === "quit") return {};
    if (data.op === "read" && blocked) return blocked.promise;
    if (finished) return { done: true, ghost: { ...finish, from: calls.findLast((c) => c.op === "start").from } };
    return { elapsed: 30, intensity: data.intensity ?? 70, xy: [15, 25], done: false, metres: 3 };
  };
  const desk = privateTrial({
    origin,
    starts,
    visible: () => live,
    paint() {},
    notice: assert.fail,
    pauseGame: () => paused++,
    request,
  });
  await desk.act("start");
  assert.equal(paused, 1);
  assert.match(desk.html(), /Temps simulé/);
  assert.equal(await desk.act("race"), null);
  await desk.act("raise");
  blocked = Promise.withResolvers();
  const delayed = poll();
  await desk.act("stop");
  blocked.resolve({ elapsed: 29, intensity: 70, done: false, metres: 2, xy: [14, 24] });
  await delayed;
  assert.match(desk.html(), /Repartir à 70/);
  blocked = null;
  await desk.act("resume");
  assert.deepEqual(calls, [
    { op: "start", from: origin, intensity: 65 },
    { op: "pace", key: "key", intensity: 70 },
    { op: "read", key: "key" },
    { op: "pace", key: "key", intensity: 0 },
    { op: "pace", key: "key", intensity: 70 },
  ]);
  assert.doesNotMatch(desk.html(), /Arrivée vérifiée/);
  finished = true;
  await poll();
  assert.equal(poll, null);
  assert.match(desk.html(), /Arrivée vérifiée en local/);
  assert.deepEqual(await desk.act("race"), finish);
  assert.deepEqual(calls.at(-1), { op: "quit", key: "key" });
  await desk.act("reset");
  desk.change("trial-origin", other);
  await desk.act("start");
  await poll();
  assert.doesNotMatch(desk.html(), /Suivre ce fantôme/);
  assert.equal(await desk.act("race"), null);
  await desk.act("reset");
  await desk.act("start");
  live = false;
  await poll();
  assert.equal(poll, null);
  assert.deepEqual(calls.at(-1), { op: "quit", key: "key" });
  assert.doesNotMatch(desk.html(), /Arrivée vérifiée/);
});

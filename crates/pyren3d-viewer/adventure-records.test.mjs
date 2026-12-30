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
  assert.doesNotMatch(root.innerHTML, /<details|<summary/);
  assert.match(root.innerHTML, /Essais locaux.*Rejeu local du serveur.*Contre-la-montre privé/s);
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
      from: "hut",
      to: "peak",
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

test("the public board offers a reset only for active filters and keeps the selected route", async (t) => {
  const { root } = await panel(t);
  const route = () => root.innerHTML.match(/<select data-filter="event".*?<\/select>/)?.[0];
  const initial = route();
  assert.ok(initial);
  assert.doesNotMatch(initial, /rh-compact/);
  assert.doesNotMatch(root.innerHTML, /<details|<summary/);
  assert.match(root.innerHTML, /<h4[^>]*>Filtres<\/h4>/);
  assert.match(root.innerHTML, /data-ar="facts" data-source="rank" data-key="Lou45" aria-haspopup="dialog"/);
  assert.doesNotMatch(root.innerHTML, /<dt>Neige et névé<\/dt>/);
  assert.doesNotMatch(root.innerHTML, /data-ar="clear"/);
  assert.equal(root.innerHTML.match(/<div class="ar-filters">(.*?)<\/div>/)?.[1].match(/class="rh-compact"/g)?.length, 7);
  root.onchange({ target: { dataset: { filter: "weather" }, value: "2" } });
  assert.match(root.innerHTML, /Filtres · 1/);
  assert.match(root.innerHTML, /Effacer les filtres/);
  assert.match(root.innerHTML, /0 tentative · 0 concurrent/);
  const visit = (key) => root.onclick({ target: { closest: () => ({ dataset: { ar: "section", key } }) } });
  await visit("sharing");
  assert.match(root.innerHTML, /<section data-ar-section="sharing">/);
  assert.match(root.innerHTML, /<section data-ar-section="times" hidden>/);
  await visit("stats");
  assert.match(root.innerHTML, /<section data-ar-section="stats">/);
  root.onchange({ target: { dataset: { filter: "metric" }, value: "peaks" } });
  await visit("times");
  assert.match(root.innerHTML, /<section data-ar-section="times">/);
  assert.match(root.innerHTML, /<option value="peaks" selected>/);
  assert.match(root.innerHTML, /<option value="2" selected>Pluie/);
  assert.match(root.innerHTML, /Filtres · 1/);
  await root.onclick({ target: { closest: () => ({ dataset: { ar: "clear" } }) } });
  assert.doesNotMatch(root.innerHTML, /data-ar="clear"/);
  assert.match(root.innerHTML, /2 tentatives · 2 concurrents/);
  assert.equal(route(), initial);
});

test("background and failed board polls spare the database without delaying recovery", async (t) => {
  const { server, poll } = await panel(t);
  let now = 0, calls = 0;
  t.mock.method(performance, "now", () => now);
  server.list = () => {
    if (++calls === 1) throw Error("offline");
    return { board: [], mine: [] };
  };
  document.hidden = true;
  await poll();
  assert.equal(calls, 0);
  document.hidden = false;
  await poll();
  now += 12000;
  await poll();
  assert.equal(calls, 1);
  now += 12000;
  await poll();
  now += 12000;
  await poll();
  assert.equal(calls, 3);
});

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
  assert.match(desk.html(), /Temps écoulé/);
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

test("the guestbook counts revisits once, separates solo and team ranks, and opens an empty known summit", async () => {
  const { boards } = await import("./adventure-records-board.js");
  const solo = result("Lou", 40, { startName: "La Besurta", finishName: "Aneto", mine: true });
  const party = result("Duo", 6.5, {
    startName: "La Besurta",
    finishName: "Aneto",
    conditions: { ...solo.conditions, team: 2 },
  });
  const board = [
    solo,
    party,
    { ...solo, id: "repeat", seconds: 2950 },
    solo,
    { ...solo, id: "hut", from: "different", startName: "La Rencluse", seconds: 300 },
  ];
  const state = {
    attempts: [{ ...solo, id: "off", seconds: 100, ghost: true }],
    peaks: [
      { id: "peak", name: "Aneto" },
      { id: "empty", name: "Pic de test" },
    ],
    total: 600,
    visited: 2,
    longest: 0,
    highest: 0,
  };
  const online = {
    ready: true,
    board,
    mine: [{ ...party, published: false, consent: true, approvalCount: 1 }],
    counts: { peak: 2 },
  };
  const view = { filters: {} };
  const first = boards(state, online, view);
  assert.match(first, /4 ascensions publiques · 2 aventuriers distincts/);
  assert.match(first, /2 tentatives · 1 concurrent/);
  assert.match(first, /Record personnel · dernière tentative privée/);
  assert.doesNotMatch(first, /Record personnel (amélioré|égalé)/);
  const withPast = (...history) => boards({ ...state, attempts: [...history, ...state.attempts] }, online, view);
  assert.match(withPast({ ...solo, seconds: 145 }, { ...solo, seconds: 130 }), /Record personnel amélioré de 00:30.*02:10/);
  assert.match(withPast({ ...solo, seconds: 100 }), /Record personnel égalé/);
  assert.doesNotMatch(withPast(party, { ...solo, seconds: 90 }, { ...solo, seconds: 110 }), /Record personnel (amélioré|égalé)/);
  assert.doesNotMatch(withPast({ ...solo, conditions: { ...solo.conditions, changed: true } }), /Record personnel amélioré/);
  assert.match(first, /Record général du jeu<\/strong><b>40:00/);
  assert.match(first, /Mon rang général 1 sur 1/);
  assert.match(first, /Accord de tous requis · 1 sur 2/);
  assert.doesNotMatch(first, /Partager le fantôme|Montrer le poids/);
  view.event = JSON.stringify(["summit", "hut", "peak", true]);
  const group = boards(state, online, view);
  assert.match(group, /Chrono collectif du départ du premier à l’arrivée du dernier/);
  assert.match(group, /1 tentative · 1 cordée/);
  assert.match(group, /Record général du jeu<\/strong><b>06:30/);
  view.venue = "empty";
  view.picked = true;
  const empty = boards(state, online, view);
  assert.match(empty, /0 ascension publique · 0 aventurier distinct/);
  assert.match(empty, /Aucun chrono disponible pour ce sommet/);
  assert.doesNotMatch(empty, /Record général du jeu/);
  assert.doesNotMatch(boards(state, { ready: false, mine: [], board: [] }, view), /0 ascension publique/);
});

test("incomplete observations only prevent their dependent filters, with ISO weeks in Madrid", async () => {
  const { facts } = await import("./adventure-records-board.js");
  const r = result("Éloïse", 40, { at: Date.UTC(2025, 11, 31, 23, 30) / 1000, startName: "Hut", finishName: "Aneto" });
  const mixed = {
    ...r,
    conditions: { ...r.conditions, weather: 3, light: 3, snowM: 20, temperature: [-3, 7], wind: [2, 16] },
  };
  assert.equal(
    leaderboard([mixed], r, { week: "2026 S01", month: "1", year: "2026", season: "Hiver", light: "3", weather: "2" })
      .eligible.length,
    1,
  );
  assert.match(facts(mixed), /Conditions variables/);
  assert.match(facts(mixed), /0,8 %/);
  assert.match(facts(mixed), /-3 à 7 °C/);
  assert.match(facts(mixed), /2 à 16 km\/h/);
  assert.doesNotMatch(facts(mixed), /Charge au départ/);
  const sparse = { ...r, at: null, conditions: { team: 1, weather: 2, unknownM: 0, partial: true } };
  assert.equal(leaderboard([sparse], r, { weather: "2" }).eligible.length, 1);
  for (const filter of [{ season: "Hiver" }, { light: "3" }, { snow: "half" }, { snow: "none" }, { snow: "some" }])
    assert.equal(leaderboard([sparse], r, filter).eligible.length, 0);
  assert.doesNotMatch(facts(sparse), /NaN|undefined|1970/);
  assert.match(facts(sparse), /Part inconnue/);
});

test("duplicate attempts, ties, endurance and individual summit totals keep the relevant catalogue", () => {
  const a = result("Alex", 42);
  const b = result("Max", 42);
  const c = result("Cam", 53);
  const rows = [a, a, b, c, { ...a, id: "bad", published: false, seconds: 10 }];
  assert.deepEqual(
    leaderboard(rows, a).leaders.map((r) => r.rank),
    [1, 1, 3],
  );
  const outing = { ...a, id: "run", kind: "endurance", ascent: 0, metres: 4523 };
  const data = [
    ...rows,
    outing,
    { ...outing, id: "rescue", metres: 9000, assisted: true },
    { ...outing, id: "other", catalogue: "B", metres: 11000 },
  ];
  assert.equal(totals(data, "metres", "A")[0].score, 4523);
  assert.equal(totals(data, "ascent", "A")[0].score, 0);
  assert.equal(leaderboard(data, outing).leaders.length, 0);
  const explorers = [
    { runner: 1, name: "Alex", catalogue: "A", summit: "peak", count: 2, mine: true },
    { runner: 2, name: "Max", catalogue: "A", summit: "peak", count: 2 },
    { runner: 1, name: "Alex", catalogue: "A", summit: "second", count: 1 },
    { runner: 2, name: "Max", catalogue: "B", summit: "third", count: 1 },
  ];
  assert.deepEqual(
    totals(data, "peaks", "A", null, explorers).map((r) => r.score),
    [2, 1],
  );
  assert.deepEqual(
    totals(data, "count", "A", "peak", explorers).map((r) => r.rank),
    [1, 1],
  );
  assert.deepEqual(totals(data, "peaks", "A", null, []), []);
});

test("verified UI stays mounted while revisions change and is disposed when the dialog closes", async (t) => {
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
    addEventListener(event, cb) {
      assert.equal(event, "close");
      this.close = cb;
    },
  };
  const host = {};
  let timer,
    installed = 0,
    disposed = 0,
    externalRefresh;
  globalThis.document = { createElement: () => [root, host][installed++] };
  globalThis.location = { hostname: "example.org", protocol: "https:" };
  globalThis.setInterval = (fn) => {
    timer = fn;
    return fn;
  };
  globalThis.clearInterval = () => {
    timer = null;
  };
  const first = result("Lou", 40, { id: "r", mine: true, revision: 1, consent: false, published: false, packG: 2300 });
  let row = first;
  const changes = [],
    notices = [];
  const rpc = async (uid, body) => {
    assert.equal(uid, "Lou");
    if (body.p_action) {
      changes.push(body);
      row = { ...row, consent: true, published: true, revision: row.revision + 1 };
    }
    return { board: row.published ? [{ ...row, packG: undefined }] : [], mine: [row] };
  };
  const loadVerified = async () => ({
    installVerified: (node, { owner, refresh, visible }) => {
      assert.equal(owner, "Lou");
      assert.equal(node, host);
      assert.ok(visible());
      externalRefresh = refresh;
      host.content = "En cours";
      return () => {
        disposed++;
      };
    },
  });
  records(
    {
      replaceChildren(...nodes) {
        assert.deepEqual(nodes, [host, root]);
      },
    },
    { attempts: [], longest: 0, highest: 0 },
    () => ({ records: {} }),
    (msg) => notices.push(msg),
    { owner: "Lou", rpc, loadVerified },
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(root.innerHTML, /Publier le chrono/);
  const click = (ar, revision) =>
    root.onclick({ target: { closest: () => ({ dataset: { ar, key: "r", revision } }) } });
  await click("publish", "1");
  assert.deepEqual(changes, [{ p_action: "publish", p_id: "r", p_revision: 1 }]);
  assert.match(root.innerHTML, /Retirer le chrono/);
  assert.match(root.innerHTML, /Partager le fantôme/);
  row = { ...first, revision: 3 };
  await externalRefresh();
  await click("publish", "1");
  assert.equal(changes.length, 1);
  assert.match(notices[0], /changé/);
  assert.equal(host.content, "En cours");
  assert.doesNotMatch(root.innerHTML, /Retirer le chrono/);
  assert.equal(installed, 2);
  root.open = false;
  root.close();
  assert.equal(disposed, 1);
  assert.equal(timer, null);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dailyRotation, localDay, pickRoute, season } from "./daily-route.js";

const { routes, grid } = JSON.parse(readFileSync(new URL("./assets/home-routes.json", import.meta.url)));
const day = "2026-07-02";
const calm = { code: 1, max: 12, precipitation: 0, snow: 0, gust: 18 };

test("Paris midnight follows the winter and summer UTC offsets", () => {
  assert.equal(localDay(new Date("2026-02-28T22:59:59Z")), "2026-02-28");
  assert.equal(localDay(new Date("2026-02-28T23:00:00Z")), "2026-03-01");
  assert.equal(localDay(new Date("2026-08-31T21:59:59Z")), "2026-08-31");
  assert.equal(localDay(new Date("2026-08-31T22:00:00Z")), "2026-09-01");
  assert.deepEqual(["01", "03", "06", "09", "12"].map(m => season(`2026-${m}-01`)),
    ["Hiver", "Printemps", "Été", "Automne", "Hiver"]);
});

test("seasonal rotation visits every preferred loop before repeating", () => {
  const lower = ["villamuerta", "venasque"];
  for (const [month, ids] of [
    ["01", lower], ["04", [...lower, "paderna"]],
    ["07", routes.map(r => r.id)], ["10", [...lower, "paderna"]],
  ]) {
    const seen = [];
    for (let d = 1; d <= ids.length; d++) {
      const pick = pickRoute(routes, `2026-${month}-0${d}`, null, seen.at(-1));
      seen.push(pick.route.id);
    }
    assert.deepEqual(new Set(seen), new Set(ids));
  }
});

test("peak conditions change the choice and rain or heat favor shorter loops", () => {
  const clear = routes.map(() => calm);
  assert.equal(pickRoute(routes, day, clear).route.id, "aneto");
  for (const conditions of [{ code: 95 }, { gust: 60 }, { snow: 1 }, { max: 0 }]) {
    const weather = clear.map((w, i) => i === 0 ? { ...w, ...conditions } : w);
    const pick = pickRoute(routes, day, weather);
    assert.notEqual(pick.route.id, "aneto");
    assert.deepEqual(pick.weather, calm);
  }
  for (const conditions of [{ precipitation: 5 }, { max: 25 }]) {
    const weather = clear.map(w => ({ ...w, ...conditions }));
    assert.equal(pickRoute(routes, day, weather).route.id, "villamuerta");
    assert.equal(pickRoute(routes, day, weather, "villamuerta").route.id, "paderna");
  }
  assert.equal(pickRoute(routes, day, clear, "aneto").route.id, "villamuerta");
  assert.equal(pickRoute([routes[0]], day, [calm], "aneto").route.id, "aneto");
});

function storage(t, initial) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const store = {
    getItem: () => initial,
    setItem: (_, value) => { initial = value; },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: store });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
  return store;
}

function forecast(date) {
  return routes.map(() => ({ daily: {
    time: [date], weather_code: [1], temperature_2m_max: [12], precipitation_sum: [0],
    snowfall_sum: [0], wind_gusts_10m_max: [18],
  } }));
}

test("one forecast covers all peaks, concurrent renders and same-day reloads", async t => {
  storage(t, "invalid json");
  let date = day;
  const request = t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: () => forecast(date) }));
  const choose = dailyRotation(routes, grid);
  const [first, second] = await Promise.all([choose(day), choose(day)]);
  assert.deepEqual(first.weather, calm);
  assert.deepEqual(second, first);
  assert.deepEqual(await dailyRotation(routes, grid)(day), first);
  assert.equal(request.mock.callCount(), 1);
  const [url, options] = request.mock.calls[0].arguments;
  const params = new URL(url).searchParams;
  assert.equal(options.credentials, "omit");
  assert.equal(params.get("timezone"), "Europe/Paris");
  assert.equal(params.get("latitude"), "42.6311,42.6668,42.6635,42.6983");
  assert.equal(params.get("longitude"), "0.6567,0.6555,0.6285,0.6321");
  assert.equal(params.get("elevation"), "3402,2282,2628,2420");
  date = "2026-07-03";
  const next = await choose(date);
  assert.notEqual(next.route.id, first.route.id);
  assert.equal(request.mock.callCount(), 2);
});

test("with missing, incomplete or stale forecasts the whole selection falls back to the season", async t => {
  const store = storage(t);
  const partial = forecast(day);
  partial[2].daily.snowfall_sum[0] = null;
  let response;
  t.mock.method(globalThis, "fetch", async () => response);
  for (const data of [partial, forecast("2026-07-01"), forecast(day).slice(1), null]) {
    store.setItem("", null);
    response = { ok: true, json: () => data };
    assert.deepEqual(await dailyRotation(routes, grid)(day), pickRoute(routes, day, null));
  }
});

test("offline with storage disabled keeps a stable in-memory choice", async t => {
  const deny = () => { throw new Error("blocked"); };
  const store = storage(t);
  store.getItem = store.setItem = deny;
  const request = t.mock.method(globalThis, "fetch", deny);
  const choose = dailyRotation(routes, grid);
  const first = await choose(day);
  assert.deepEqual(first, pickRoute(routes, day, null));
  assert.deepEqual(await choose(day), first);
  assert.equal(request.mock.callCount(), 1);
});

test("the seasonal preview is immediate and becomes the weather choice without another request", async t => {
  storage(t);
  let resolve;
  const response = new Promise(done => { resolve = done; });
  const request = t.mock.method(globalThis, "fetch", () => response);
  const daily = dailyRotation(routes, grid);
  assert.deepEqual(daily.preview(day), { ...pickRoute(routes, day, null), pending: true });
  const pending = daily(day);
  resolve({ ok: true, json: () => forecast(day) });
  const selection = await pending;
  assert.deepEqual(daily.preview(day), selection);
  assert.deepEqual(dailyRotation(routes, grid).preview(day), selection);
  assert.equal(request.mock.callCount(), 1);
});

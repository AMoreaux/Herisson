// Alternate Aneto pace commands alone and during a 330 km forecast in another room.
// One Node instance, in-memory SQLite, real release workers, no network or accounts.
import assert from "node:assert/strict";
import { channel } from "node:diagnostics_channel";
import { setTimeout as delay } from "node:timers/promises";
import { races } from "../server/races.mjs";

let now = 0;
const store = races(":memory:", () => now, undefined, () => 2);
const plan = { flasks: 2, gels: 6, climb: 60, descent: 64, poles: false, jacket: true, fuel: 50, refill: true };
const config = { op: "create", mode: "strategie", weather: "storm", eventMode: "realiste" };

async function measure(body, uid) {
  const start = performance.now();
  const result = await store.request(body, uid);
  const end = performance.now();
  return { start, end, ms: Math.round((end - start) * 10) / 10, result };
}

const diagnostics = channel("aneto.simulation");
let liveWaitMs;
function record({ kind, outcome, waitMs }) {
  if (kind === "live" && outcome === "completed") liveWaitMs = (liveWaitMs ?? 0) + waitMs;
}
try {
  const { id } = await store.request({ ...config, start: 200000, route: "aneto", name: "Ana", plan }, "1");
  await store.request({ op: "join", id, name: "Bob", plan }, "2");
  const ultra = await store.request({
    ...config, start: 3600000, route: "parking-way-34983460--tour-pyrenees-330--boucle",
  }, "3");
  now = 400000;
  await store.request({ op: "read", id }, "1"); // Warm up both live bibs.
  diagnostics.subscribe(record);
  const timings = [];
  for (let revision = 0; revision < 8; revision++) {
    liveWaitMs = undefined;
    now += 2000;
    const value = 60 + revision;
    const command = () => measure({ op: "act", id, revision, action: "pace", value }, "1");
    const [action, forecast] = revision % 2
      ? await Promise.all([
          delay(50).then(command),
          measure({ op: "forecast", id: ultra.id, plan: { ...plan, climb: value } }, "3"),
        ])
      : [await command(), null];
    assert.equal(action.result.me.revision, revision + 1);
    assert.equal(action.result.me.state.pace, value);
    if (forecast) assert.ok(action.start < forecast.end, "Forecast already complete when the command started");
    timings.push({
      revision: revision + 1,
      commandMs: action.ms,
      liveWaitMs: liveWaitMs == null ? null : Number(liveWaitMs.toFixed(3)),
      forecastMs: forecast?.ms ?? null,
      commandFirst: forecast ? action.end < forecast.end : null,
    });
  }
  console.table(timings);
} finally {
  diagnostics.unsubscribe(record);
  store.close();
}

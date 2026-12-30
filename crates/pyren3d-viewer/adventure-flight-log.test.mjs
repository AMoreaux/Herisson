import test from "node:test";
import assert from "node:assert/strict";
import { flightGpx, renderFlightLog } from "./adventure-flight-log.js";
import { renderBook } from "./adventure-carnet.js";

const flight = {
  startedS: 1700000000, track: [[0, 0, 1600, 0], [0, 100, 1600, 0]],
  gps: [[0.61234567, 42.6], [0.61234567, 42.601]], distanceM: 100, elapsedS: 0.4,
  maxAltitudeM: 1600, peakClimbMps: 1.2, bestThermalMps: 2.8,
  hikeAscentM: 301, thermalGainM: 0, earned: ["landing"],
};

test("a first visit explains walking progress and all four challenges", () => {
  const page = renderBook("flights", { hikeAscent: 299.8 });
  assert.match(page, /299 m D\+/);
  assert.match(page, /0 \/ 4/);
  assert.match(page, /premier vol/);
  assert.doesNotMatch(page, /<details|NaN|undefined/);
});

test("even short flat tracks have valid plots, outcomes and altitude records", () => {
  const log = { count: 25, badges: ["landing"], recent: [flight, { ...flight, hard: true, reserve: true, severity: 0.7 }] };
  const page = renderFlightLog({ flightLog: log });
  assert.match(page, /Trace GPS/);
  assert.match(page, /2,8 m\/s/);
  assert.match(page, /data-reader aria-label="Vol à consulter"/);
  assert.match(page, /<option value="25">Vol 25/);
  assert.match(page, /<option value="24">Vol 24/);
  assert.equal(page.match(/<section hidden>/g).length, 1);
  assert.doesNotMatch(page, /<details|<summary/);
  assert.match(page, /Premier posé/);
  assert.match(page, /Choc grave · Secours déployé/);
  assert.doesNotMatch(page, /NaN|Infinity|undefined/);
});

test("simulated GPX preserves WGS84 axis order, height and UTC", () => {
  const text = flightGpx(flight);
  assert.match(text, /Vol simulé/);
  assert.match(text, /lat="42.600000" lon="0.612346"><ele>1600<\/ele><time>2023-11-14T22:13:20/);
  assert.match(text, /22:13:20.400Z/);
  const close = flightGpx({ ...flight, elapsedS: 15.4,
    track: [[0, 0, 1600, 0], [1, 0, 1600, 15], [2, 0, 1600, 15]],
    gps: [...flight.gps, [0.61, 42.603]] });
  const times = [...close.matchAll(/<time>(.*?)<\/time>/g)].map(m => Date.parse(m[1]));
  assert.equal(times[2] - times[1], 400);
  assert.equal(flightGpx({ ...flight, gps: [] }), "");
});

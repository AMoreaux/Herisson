import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { raceProfile } from "../../server/sectors.mjs";
import { catalogueEntries } from "./itineraries.js";
import { raceAtlas } from "./race-routes.js";
import { raceDeparture } from "./competition.js";
import { departureWeather, weatherTitle } from "./course.js";

const json = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const entries = catalogueEntries(json("./assets/itineraries.json"));
const route = raceAtlas(entries, json("./assets/home-routes.json").routes, json("./assets/race-trails.json"));
const { scenarios } = json("../pyren3d-terrain/src/weather/scenarios-meteo.v2.json");
const { lapse_rate_c_per_km: lapse } = json("../pyren3d-terrain/src/weather/meteo.v1.json");
const format = (n) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

test("competition briefings match the weather archive at every catalogue start", () => {
  for (const entry of entries) {
    const path = route(entry.id);
    // Only the two original races override the atlas altitude with a
    // separate metre profile. Avoid expanding all the ultra routes.
    const altitude = ["aneto", "paderna"].includes(path.id)
      ? raceProfile(entry.id).rows[0][0] / 100
      : path.points[0][2];
    for (const [key, id, hour] of [
      ["cold", "beau-froid", 13], ["heat", "chaud", 12], ["storm", "averse-orageuse", 11.25],
    ]) {
      const { elevation_m, rows } = scenarios.find((s) => s.id === id);
      const h = Math.floor(hour);
      const value = (i) => rows[h][i] + (hour - h) * (rows[h + 1][i] - rows[h][i]);
      const temp = value(0) - lapse * (altitude - elevation_m) / 1000;
      const text = raceDeparture(key, path);
      assert.ok(text.includes(" · " + format(temp) + " °C"), path.name + " " + text);
      assert.ok(text.includes("Vent " + format(value(6)) + " km/h"));
      if (key !== "storm") assert.match(text, /Météo fixe à toute heure.*altitude/);
    }
  }
});

test("storm departure follows altitude and keeps the variable start a range", () => {
  assert.match(raceDeparture("storm", route("venasque")), /24,7 °C.*2,3 km\/h/);
  assert.match(raceDeparture("variable", route("venasque")), /24,3 à 24,7 °C.*2,3 à 3,2 km\/h/);
  assert.match(raceDeparture("heat", route("aneto")), /24,9 °C/);
});

test("solo weather uses the simulation hour, including wind and rain, not the archive title", () => {
  const values = {
    temp: 16.768, alt: 2138, label: "Ciel clair", wind: 2.2, precip: 0, top: 8.55,
    startHour: "7 h", day: "23 août 2023",
  };
  const html = departureWeather(values, 3403, "sun", "23 août 2023, 13 h");
  assert.match(html, /16,8 °C/);
  assert.match(html, /7 h.*2,2 km\/h.*0 mm\/h/);
  assert.match(html, /23 août 2023/);
  assert.doesNotMatch(html, /13 h|24,9 °C/);
  const live = departureWeather({ ...values, day: null, precip: 1.4 }, 3403, "watch", "Dernières données");
  assert.match(live, /1,4 mm\/h/);
  assert.match(live, /Dernières données/);
});

test("the weather card and departure summary announce the actual fallback beside the temperature", () => {
  const fallback = weatherTitle(0, "fallback");
  assert.equal(fallback, "Beau froid · météo simulée");
  const html = departureWeather({temp:-2, label:"Ciel clair"}, 2200, "sun", "Météo du jour indisponible", fallback);
  assert.match(html, /Beau froid · météo simulée.*-2 °C/);
  assert.match(html, /Météo du jour indisponible/);
  assert.equal(weatherTitle(0, "cached"), "Dernières données disponibles");
  assert.equal(weatherTitle(0, "live"), "Du jour");
  assert.equal(weatherTitle(1, "scenario"), "Beau froid");
  assert.equal(weatherTitle(2, "fallback"), "Chaud");
});

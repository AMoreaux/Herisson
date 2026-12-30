// US-33 « Passe UX globale »: the pure helpers of ux.js (collisions of the
// HUD rects, digit hints of the mode bar). The DOM side runs in the page.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  canEditWeather,
  collisions,
  intersects,
  modeKeys,
  cardLeft,
  DRAWER_KEY,
  WATCHED,
} from "./ux.js";

test("the exploration weather picker is unavailable in a race", () => {
  for (const mode of ["vol", "sol"]) assert.equal(canEditWeather(mode), true);
  assert.equal(canEditWeather("trail", "discovery"), true);
  for (const view of [undefined, "ready", "race", "replay"]) {
    assert.equal(canEditWeather("trail", view), false);
  }
  assert.equal(canEditWeather("home"), false);
});

test("the HUD measures the credits button and keeps map layers in the sources dialog", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  assert.equal(WATCHED.credits, "#credits-open");
  assert.match(html, /<button id="credits-open"[^>]+aria-controls="credits-box"/);
  const dialog = html.match(/<dialog id="credits-box"[^>]*>([\s\S]*?)<\/dialog>/)[1];
  assert.match(dialog, /<form method="dialog">[\s\S]*>Fermer<\/button>/);
  for (const layer of ["pnoa", "ign-fr", "osm", "refuges", "meteo", "mdt05"]) {
    assert.match(dialog, new RegExp(`id="credit-${layer}"[^>]+ hidden>`));
  }
});

test("preferences offer five relief levels with automatic selection", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const drawer = html.match(/<aside id="reglages-drawer"[^>]*>([\s\S]*?)<\/aside>/)[1];
  assert.doesNotMatch(html, /habillage-modes|Maj \+ M|data-mode="photo"/);
  assert.match(drawer, /id="quality-auto" type="checkbox" checked/);
  assert.match(drawer, /id="quality-level" type="range" min="0" max="4" step="1"/);
  assert.doesNotMatch(drawer, /meteo|Météo|veg-toggle|Graphismes avancés/);
});

test("realistic detail choices are independent of landscape and global quality", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const controls = [...html.matchAll(/<input [^>]+name="near-detail"[^>]+>/g)].map(([tag]) => tag);
  assert.deepEqual(controls.map(tag => tag.match(/value="([^"]+)"/)[1]), [
    "standard", "ultra", "cinema",
  ]);
  assert.deepEqual(controls.filter(tag => tag.includes("checked")), [controls[0]]);
  assert.ok(controls.every(tag => tag.includes('type="radio"')));
});

const r = (x, y, w, h, visible = true) => ({ x, y, w, h, visible });

test("rects overlap only when they share area", () => {
  assert.equal(intersects(r(0, 0, 10, 10), r(5, 5, 10, 10)), true);
  // Touching edges are not a collision.
  assert.equal(intersects(r(0, 0, 10, 10), r(10, 0, 10, 10)), false);
  assert.equal(intersects(r(0, 0, 10, 10), r(0, 10, 10, 10)), false);
  assert.equal(intersects(r(0, 0, 10, 10), r(30, 30, 5, 5)), false);
});

test("collisions list visible overlapping pairs, sorted, minus allowed ones", () => {
  const rects = {
    drawer: r(1152, 253, 272, 555),
    raceTools: r(1048, 412, 150, 374),
    dock: r(400, 590, 640, 196),
    credits: r(1068, 869, 360, 21),
    // Hidden: never counted.
  };
  assert.deepEqual(collisions(rects), [["drawer", "raceTools"]]);
  assert.deepEqual(collisions(rects, [["drawer", "raceTools"]]), []);
  assert.deepEqual(collisions({}), []);
});

test("the shared camera switch pairs Carte and Trail with their keyboard shortcuts", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const bar = html.match(/<div id="mode-switch"[^>]*>([\s\S]*?)<\/div>/)[1];
  const buttons = [...bar.matchAll(/data-mode="(\w+)" data-key="(\d)"[^>]*>([^<]+)<kbd/g)]
    .map(([, mode, key, label]) => ({ mode, key, label }));
  assert.deepEqual(buttons.map(b => b.mode), ["vol", "trail"]);
  assert.deepEqual(modeKeys(buttons), { Carte: "1", Trail: "2" });
});

test("storage keys and watched elements are the documented ones", () => {
  assert.equal(DRAWER_KEY, "pyrenees3d.reglages.ouvert");
  for (const k of [
    "drawer",
    "drawerToggle",
    "raceTools",
    "dock",
    "destCard",
    "refugeCard",
    "credits",
    "modeBar",
    "weatherPill",
    "searchBox",
    "decouvrirPanel",
    "profilPill",
  ]) {
    assert.ok(WATCHED[k], k);
  }
});

test("the course controls and the replay dock are measured separately", () => {
  assert.equal(WATCHED.raceTools, "#race-hud .rh-tools");
  assert.equal(WATCHED.dock, "#trail-dock");
});

test("a card stays 8 px from the left edge and the drawer", () => {
  assert.equal(cardLeft(570, 300, 1440), 570);
  assert.equal(cardLeft(1000, 300, 1140), 832);
  assert.equal(cardLeft(-20, 300, 1140), 8);
  assert.equal(cardLeft(500, 300, 200), 8);
});

test("the three landscape styles precede and remain independent of graphics quality", () => {
  const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
  const styles = html.match(/<fieldset id="landscape-style">([\s\S]*?)<\/fieldset>\s*<fieldset id="graphics-quality">/)[1];
  assert.match(styles, /<legend>Style visuel<\/legend>/);
  assert.equal(styles.match(/type="radio"/g).length, 3);
  for (const id of ["illustre", "diorama", "realiste"]) {
    const input = styles.match(new RegExp(`<input id="${id}"[^>]+>`))[0];
    assert.match(input, /name="landscape"/);
    assert.equal(input.includes("checked"), id === "illustre");
    const file = `assets/style-${id}.webp`;
    assert.ok(styles.includes(file));
    assert.ok(readFileSync(new URL(file, import.meta.url)).length > 0);
  }
});

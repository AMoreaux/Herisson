import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPlan } from "./competition.js";
import { courses, products, suppliesOf } from "./race-catalog.js";
import { packInventory, packMarkup } from "./race-pack.js";

test("the open pack illustration returns when the last article is removed", () => {
  const values = new Map([["kit", "[]"]]);
  for (const id of ["gloves", "lamp"]) values.set(id, "on");
  const bag = buildPlan(values);
  const { count, html, selected } = packInventory(bag, "lamp");
  assert.equal(count, 2);
  assert.equal(selected.id, "lamp");
  assert.match(html, /data-item="gloves"/);
  assert.match(html, /data-item="lamp" aria-pressed="true"/);
  assert.doesNotMatch(html, /rp-empty-pack/);
  assert.deepEqual(bag.kit, []);
  assert.equal(suppliesOf(bag).grams, 140);
  assert.match(packMarkup(bag, courses.aneto), /name="lamp" checked/);
  values.delete("lamp");
  assert.equal(packInventory(buildPlan(values), "lamp").selected.id, "gloves");
  values.delete("gloves");
  const empty = packInventory(buildPlan(values));
  assert.equal(empty.count, 0);
  assert.match(empty.html, /aria-label="Sac de trail vide"/);
  assert.doesNotMatch(empty.html, /data-item/);
});

test("stack identical portions and distinguish different references with the same icon", () => {
  const kit = [
    { id: "maurten-gel-100", qty: 3 },
    { id: "maurten-gel-160", qty: 1 },
  ];
  const { html, count } = packInventory({ kit });
  assert.equal(count, 4);
  assert.equal(html.match(/data-item=/g).length, 2);
  assert.match(html, /×3/);
  assert.match(html, /<small>Gel 100<\/small>/);
  assert.match(html, /<small>Gel 160<\/small>/);
});

test("every competition article has an illustration in the shipped sprite", () => {
  const svg = readFileSync(new URL("./assets/race-pack.svg", import.meta.url), "utf8");
  const kit = products.map(({ id }) => ({ id, qty: 1 }));
  const { html, count } = packInventory({ kit, gloves: true, lamp: true });
  const icons = Array.from(html.matchAll(/race-pack\.svg#([^"]+)"/g), (match) => match[1]);
  assert.equal(count, products.length + 2);
  assert.equal(icons.length, count);
  for (const id of new Set(["empty", ...icons])) assert.ok(svg.includes('<symbol id="' + id + '"'), id);
});

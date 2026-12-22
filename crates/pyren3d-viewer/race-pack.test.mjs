import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPlan } from "./competition.js";
import { courses, products, suppliesOf, kitIssue } from "./race-catalog.js";
import { packInventory, packMarkup, quickKit } from "./race-pack.js";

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

test("the pack counts lighting equipment without setting the beam or automatic replacement", () => {
  const kit = [{ id: "frontale-compacte", qty: 1 }, { id: "piles-aaa", qty: 2 }];
  const bag = buildPlan(new Map([["kit", JSON.stringify(kit)], ["lampMode", "0"], ["autoSwap", "on"]]));
  assert.equal(bag.lampMode, undefined);
  assert.equal(bag.autoSwap, undefined);
  assert.equal(bag.lamp, true);
  assert.equal(suppliesOf(bag).grams, 162);
  const { count, html } = packInventory(bag);
  assert.equal(count, 3);
  assert.match(html, /race-pack.svg#battery/);
  assert.doesNotMatch(html, /data-item="lamp"/);
  const markup = packMarkup(bag, courses.aneto, true);
  assert.match(markup, /data-category="eclairage"/);
  assert.doesNotMatch(markup, /data-terrain|data-light-plan|lampMode|autoSwap/);
  assert.doesNotMatch(packMarkup({ kit: [] }, courses.aneto), /data-category="eclairage"/);
});

test("mobile inventory keeps every category accessible even with an empty bag", () => {
  const { html, count } = packInventory({kit: []}, undefined, true);
  assert.equal(count, 0);
  for (const group of ["alpinisme", "vetement", "hydratation", "alimentation"])
    assert.ok(html.includes('data-open-pack="' + group + '"'));
});

test("quick kits preserve personal quantities and never duplicate a slot", () => {
  const original = [{id:"maurten-gel-100", qty: 1}];
  const kit = quickKit(original, true);
  assert.equal(kitIssue(kit), "");
  assert.equal(kit[0].qty, 1);
  assert.equal(original.length, 1);
  assert.deepEqual(quickKit(kit, true), kit);
  assert.equal(kitIssue(quickKit(kit, false)), "");
  const bag = packInventory({kit}, undefined, true);
  assert.equal(bag.count, 4);
  assert.match(bag.html, /×2/);
  assert.match(bag.html, /data-item="maurten-gel-100"/);
});

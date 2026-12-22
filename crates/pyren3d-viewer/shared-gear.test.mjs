import test from "node:test";
import assert from "node:assert/strict";
import catalogue from "./donnees/catalogue-equipements.v1.json" with { type: "json" };
import { lightingProducts, kitIssue, products, product } from "./race-catalog.js";
import { soloLight } from "./solo-events.js";
import { fact } from "./adventure-carnet.js";
import { quickKit } from "./race-pack.js";
import { packContents, completePack } from "./course-pack.js";

test("the 68 game articles have unique IDs and only lighting enters a race kit", () => {
  const extra = catalogue.x_jeu;
  assert.equal(extra.length, 68);
  assert.equal(new Set([...products,...extra].map(a=>a.id)).size, 137);
  assert.equal(lightingProducts.length,4);
  for (const a of extra) {
    if (a.aventure || !["battery","lamp"].includes(a.kind)) {
      assert.ok(kitIssue([{id:a.id,qty:1}]));
      continue;
    }
    assert.equal(product(a.id).masse_g, a.masse_g);
    if (a.hours) {
      const spare = extra.find(s=>s.id===a.spare);
      assert.equal(spare.kind,"battery");
      assert.deepEqual(soloLight(a.id,2,1,false), {
        hours:a.hours, grams:a.masse_g+2*spare.masse_g, mode:1, spares:2, auto:false,
      });
    }
  }
});

test("solo and adventure expose the same shoe specs, without changing edited or older copies", () => {
  const id = "salomon-speedcross-6";
  const item = {emporte:true,nom:"Trail",masse_kg:0.596,reference:{id,revision:catalogue.revision}};
  const solo = row=>packContents({gear:{chaussures:row},bag:{}},"gear");
  for (const text of [fact({id,massG:596}),solo(item)]) {
    assert.match(text,/Relief 5 mm/);
    assert.match(text,/Avant-pied 22 mm/);
    assert.match(text,/Protection élevée/);
  }
  assert.doesNotMatch(solo({...item,modifie:true}),/Relief/);
  assert.doesNotMatch(solo({...item,reference:{id,revision:"2020-01-01"}}),/Relief/);
});

test("light and mountain presets resolve to identical references and quantities", () => {
  const catalog = products.map(({id, hydratation, alimentation, vetement}) => {
    const group = hydratation ? "water" : alimentation ? "food" : vetement ? "layer" : "gear";
    return { id, [group]: {reference: {id}, nom:id} };
  });
  for (const mountain of [false, true]) {
    const bag = {contenants:[], articles:[], vetements:[]};
    assert.equal(completePack({catalog, bag}, mountain).length, 3);
    const picks = Object.values(bag).flat().map(row => ({
      id: row.reference.id, qty: row.quantite ?? 1,
    }));
    assert.deepEqual(picks, quickKit([], mountain));
  }
});

test("adventure keeps storage and access constraints separate from reference values", () => {
  const pack = fact({id:"salomon-adv-skin-5", kind:"bag", massG:203, capacityMl:5000,
    pockets:2, reservoir:true, straps:["poles"], swayPct:80});
  assert.match(pack,/5 L · 2 porte-flasques de 500 ml · 1 poche à eau avec tuyau · Attaches pour bâtons · Ballottement ×0,8/);
  const bottle = fact({id:"katadyn-befree-0-6l", kind:"bottle", massG:59, volumeMl:600});
  assert.match(bottle,/59 g à vide · 600 ml · Filtre/);
  assert.match(bottle,/filtrer les sources non balisées/);
});

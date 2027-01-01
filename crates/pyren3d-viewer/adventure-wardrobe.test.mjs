import test from "node:test";
import assert from "node:assert/strict";
import { wardrobe, refreshWardrobe, dryingSummary } from "./adventure-wardrobe.js";
import { inventory } from "./adventure-inventory.js";

const garment = (id, name, kind, worn = true) => ({
  id, name, kind, slot: worn ? "worn" : "reserve", qty: worn ? 1 : 0, reserve: worn ? 0 : 1,
  moves: [{slot: worn ? "reserve" : "worn"}], wetPct: 0, dryS: 0,
});
const shoes = () => garment("chaussures-sentier", "Chaussures de sentier", "shoes");
const jacket = () => garment("kiprun-run-100-vent-h", "Veste <Kiprun>", "jacket");
const lamp = () => ({
  kind: "lamp", id: "frontale-compacte", name: "Frontale", qty: 1, slot: "worn",
  spare: "piles-aaa", spareName: "Piles AAA", sparePrice: 35, chargePct: 57, remainingRealS: 125,
});
const state = (...items) => ({
  here: {guarded:true}, status: {}, pack: {items, handsFree:2}, distance: 4800, fatigue: {legs: .31},
});

test("l’équipement n’ouvre le vestiaire qu’au refuge gardé", () => {
  const s = state(shoes(), jacket());
  assert.match(inventory(s, "pack", {}), /data-av="wardrobe"[^>]*>Vestiaire/);
  s.here.guarded = false;
  assert.doesNotMatch(inventory(s, "pack", {}), /data-av="wardrobe"/);
  assert.doesNotMatch(wardrobe(s), /<button/);
});

test("la veste garde son humidité et indique la durée réelle jusqu’au séchage", () => {
  const shell = {...jacket(), wetPct:44, dryS:125};
  const s = state(shell, shoes());
  const before = structuredClone(s);
  const html = wardrobe(s);
  assert.match(html, /Veste &lt;Kiprun&gt;/);
  assert.match(html, /Humidité 44 % · ≈ 00:39 en temps réel/);
  assert.match(html, /data-av="move" data-id="kiprun-run-100-vent-h" data-slot="reserve"[^>]*>Suspendre la veste/);
  assert.deepEqual(s, before);
  const stowed = garment(shell.id, shell.name, shell.kind, false);
  assert.match(wardrobe(state(stowed)), /Sur le séchoir.*data-slot="worn"[^>]*>Enfiler/s);
  assert.match(dryingSummary(s.pack.items), /Séchage en cours · Veste/);
  assert.equal(dryingSummary([shoes(), stowed]), "Vêtements et chaussures secs");
  assert.equal(dryingSummary([lamp()]), "");
});

test("retirer ses chaussures donne accès aux pieds et à la vraie gêne signalée", () => {
  const dressed = wardrobe(state(shoes()));
  assert.match(dressed, /data-slot="reserve"[^>]*>Se déchausser/);
  assert.doesNotMatch(dressed, /av-foot-check|data-feet/);
  const s = state(garment("pair", "Paire", "shoes", false));
  assert.match(wardrobe(s), /data-slot="worn"[^>]*>Se rechausser/);
  assert.doesNotMatch(wardrobe(s), /<details|<summary/);
  assert.match(wardrobe(s), /État de mes pieds.*Aucune ampoule.*4,8 km.*31 %/s);
  assert.match(wardrobe(s), /data-id="pansement" data-stock="shop"/);
  s.status.effect = {title:"Ampoule", remaining: 125};
  s.pack.items.push({id:"pansement", name:"Pansement", qty:1});
  const affected = wardrobe(s);
  assert.match(affected, /Ampoule · effet restant 00:39 en temps réel/);
  assert.match(affected, /Pansements emportés · 1/);
  assert.doesNotMatch(affected, /Aucune ampoule|data-av="decide"/);
});

test("le vestiaire respecte les interdictions du moteur et le repos", () => {
  const s = state(shoes(), jacket());
  s.pack.items[1].moves[0].error = "Sac trop plein.";
  assert.match(wardrobe(s), /disabled>Suspendre la veste.*Sac trop plein/s);
  s.status.rest = {remaining:10};
  assert.match(wardrobe(s), /Repos en cours.*disabled>Se déchausser/s);
  assert.doesNotMatch(wardrobe(s), /undefined|NaN/);
});

test("le rechange de la frontale est acheté, repris ou consommé selon le stock compatible", () => {
  const s = state(lamp(), {id:"batterie-sprint", kind:"battery", qty:2});
  assert.match(wardrobe(s), /data-id="piles-aaa" data-stock="shop">Voir en boutique · Piles AAA · 35 gouttes/);
  assert.doesNotMatch(wardrobe(s), /data-av="battery"/);
  const spare = {id:"piles-aaa", name:"Piles AAA", qty:0, reserve:1, moves:[{slot:"bag", error:"Sac plein."}, {slot:"hand"}]};
  s.pack.items.push(spare);
  assert.match(wardrobe(s), /data-id="piles-aaa" data-slot="hand"[^>]*>Prendre au coffre/);
  spare.qty = 1;
  spare.reserve = 0;
  assert.match(wardrobe(s), /1 × Piles AAA.*data-av="battery" data-id="piles-aaa".*Recharger la frontale/s);
  assert.match(wardrobe(s), /Dernier rechange.*charge restante sera perdue.*Recharger la frontale/s);
  spare.handError = "Libère tes deux mains.";
  assert.match(wardrobe(s), /disabled>Recharger la frontale<\/button><span role="tooltip"[^>]*>Libère tes deux mains/);
  s.pack.light = 2;
  s.pack.handErrors = {light:"Libère une main."};
  assert.match(wardrobe(s), /disabled>Éteindre<\/button><span role="tooltip"[^>]*>[^<]*Libère une main/);
  s.pack.light = 0;
  s.pack.items[0].chargePct = 100;
  assert.match(wardrobe(s), /Batterie pleine/);
  assert.doesNotMatch(wardrobe(s), /data-av="battery"/);
  s.pack.items[0].chargeFull = false;
  assert.match(wardrobe(s), /99 %.*Recharger la frontale/s);
});

test("les jauges se mettent à jour sans recréer les commandes", () => {
  const legs = {}, wet = {dataset:{wet:shoes().id}}, charge = {dataset:{charge:lamp().id}};
  let full = true, hidden = true;
  const nodes = {
    "[data-feet]": {},
    "[data-rack-legs]": legs,
    "[data-full]": {remove() { full = false; }},
    "[data-recharge]": {removeAttribute(key) { if (key === "hidden") hidden = false; }},
  };
  const root = {querySelector:key => nodes[key], querySelectorAll:() => [wet, charge]};
  const s = state({...lamp(), chargePct:100, chargeFull:true});
  s.pack.light = 1;
  assert.match(wardrobe(s), /data-full>Batterie pleine.*hidden data-recharge/s);
  refreshWardrobe(root, {current:{legs:870}}, [{...shoes(), wetPct:12, dryS:25}, lamp()], {title:"Ampoule", remaining:65});
  assert.match(nodes["[data-feet]"].textContent, /00:20 en temps réel/);
  assert.equal(legs.textContent,"13 %");
  assert.equal(wet.textContent,"Humidité 12 % · ≈ 00:08 en temps réel");
  assert.equal(charge.textContent,"57 % · 02:05 réelles");
  assert.equal(full,false);
  assert.equal(hidden,false);
  refreshWardrobe(root, null, [shoes()]);
  assert.equal(nodes["[data-feet]"].textContent, "Aucune ampoule signalée.");
  assert.equal(wet.textContent,"Sèches");
});

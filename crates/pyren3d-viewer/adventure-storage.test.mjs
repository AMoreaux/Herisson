import { test } from "node:test";
import assert from "node:assert/strict";
import { fieldCharacter, inventory } from "./adventure-inventory.js";
import { mountStorage, storagePanel, storageChoices } from "./adventure-storage.js";
import { dropChoices, storageItems, stowChoice } from "./adventure-drag.js";

function fixture() {
  const carrier = { id: "sac", name: "Sac de trail", slot: "worn", kind: "bag", qty: 1 };
  const fruit = { id: "fruit", name: "Purée", slot: "waist", kind: "food", carbsG: 15, qty: 3, volumeMl: 120, portions: [
    { slot: "waist", qty: 1, moves: [{slot:"bag", seconds:12}] },
    { slot: "bag", qty: 2, moves: [{slot:"waist", error:"Poche pleine."}, {slot:"shortleft", seconds:12}] },
  ] };
  const flask = { id: "flasque", kind: "bottle", name: "Flasque", slot: "pocket", qty: 1, waterMl: 350, capacityMl: 500, moves: [{slot:"bag",seconds:12}] };
  const bag = {id: carrier.id, kind: carrier.kind, zones: [
    {slot:"bag", label:"Compartiment principal", ml:5000, seconds:12, quick:false},
    {slot:"waist", label:"Ceinture avant", ml:160, quick:true},
    {slot:"pocket", label:"Bretelle gauche", ml:500, quick:true},
  ]};
  const shorts = {id:"short", kind:"shorts", zones:[{slot:"shortleft", label:"Short gauche", ml:150, quick:true}]};
  const pack = {items:[carrier,fruit,flask,{id:"short", name:"Short", kind:"shorts", slot:"worn", qty:1}], storage:[bag,shorts], capacityMl:5000, usedMl:360, massG:1783};
  return { pack, bag, shorts };
}

test("les quantités, l’emplacement précis et la fiche suivent la sélection dans la grille", () => {
  const { pack } = fixture();
  const ui = {storage:"sac", stow:{id:"fruit", fromSlot:"bag"}};
  const html = inventory({pack, avatar:{name:"Camille <A>"}}, "pack", ui);
  assert.match(html, /Sac de Camille &lt;A&gt;/);
  assert.match(html, /4,64 L/);
  assert.equal(html.match(/data-av="stow"/g).length, 3);
  assert.match(html, /<button[^>]*data-from="bag"[^>]*aria-pressed="true"/);
  assert.match(html, /Purée ×2/);
  assert.match(html, /15 g de glucides/);
  assert.match(html, /Poche pleine/);
  assert.match(html, /data-av="pick" data-id="fruit"/);
  assert.match(html, /data-transfer disabled/);
  const bottle = inventory({pack}, "pack", {storage:"sac", stow:{id:"flasque"}});
  assert.match(bottle, /350 \/ 500 ml/);
  assert.match(bottle, /data-av="pick" data-id="flasque"/);
});

test("la barre privilégie la poche d’origine puis une autre poche accessible compatible", () => {
  const { pack } = fixture();
  const fruit = pack.items[1];
  const moves = [{slot:"bag"}, {slot:"shortleft"}, {slot:"waist"}];
  Object.assign(fruit, {slot:"hand", side:"left", portions:[
    {slot:"hand", qty:2, moves}, {slot:"waist", qty:1},
  ]});
  const held = storageItems(pack).find(i => i.slot === "hand");
  const stow = () => stowChoice(held, pack, "right", "shortleft");
  assert.deepEqual(stow().data, {id:"fruit", fromSlot:"hand", side:"right", slot:"shortleft"});
  moves[1].error = "Poche pleine.";
  assert.equal(stow().data.slot, "waist");
  moves[2].error = "Poche pleine.";
  assert.ok(stow().error);
  assert.equal(stow().data, undefined);
});

test("la barre range une flasque dans son porte-flasque et les bâtons sur les fixations", () => {
  const { pack, bag } = fixture();
  bag.zones[0].quick = true;
  bag.zones.push({slot:"strap", label:"Fixations", quick:true});
  const bottle = pack.items[2];
  Object.assign(bottle, {slot:"hand", side:"right", waterMl:0, moves:[{slot:"bag"}, {slot:"pocket"}]});
  assert.deepEqual(stowChoice(bottle, pack, "right").data, {id:"flasque", slot:"pocket"});
  const poles = {id:"pair", kind:"poles", slot:"hand", qty:1, moves:[{slot:"strap",seconds:15}]};
  const action = stowChoice(poles, {...pack, items:[poles]}, "left");
  assert.deepEqual(action.data, {id:"pair", slot:"strap"});
  assert.equal(action.seconds, 15);
});

test("une poche rapide peut demander un arrêt pour sortir une portion du fond du sac", () => {
  const { pack, shorts } = fixture();
  const ui = {storage:"short", stow:{id:"fruit", fromSlot:"bag"}};
  const html = storagePanel(pack, shorts, () => "", "", ui);
  assert.match(html, /En marche/);
  assert.match(html, /Actuel · <b>Compartiment principal<\/b>/);
  assert.match(html, /Déplacement 12 s/);
  assert.match(html, /data-transfer disabled>Choisis une destination/);
  const source = {...pack.items[1], ...pack.items[1].portions[1], fromSlot:"bag"};
  const [choice] = storageChoices(source, shorts);
  assert.deepEqual(choice.action.data, {id:"fruit", fromSlot:"bag", slot:"shortleft"});
  assert.equal(choice.seconds, 12);
});

test("le rangement ne déplace ni un objet incompatible, ni une pile entière par erreur", () => {
  const { pack, bag } = fixture();
  const source = {...pack.items[1], ...pack.items[1].portions[0], fromSlot:"waist"};
  const before = structuredClone(pack);
  const choices = storageChoices(source, bag);
  assert.deepEqual(choices.filter(c => c.action).map(c => c.action.data), [{id:"fruit", fromSlot:"waist", slot:"bag"}]);
  assert.match(choices.find(c => c.zone.slot === "pocket").reason, /flasques/);
  assert.deepEqual(pack, before);
});

test("les raccourcis suivent la portion glissée et les délais du moteur sur chaque vêtement", () => {
  const { pack } = fixture();
  const fruit = pack.items[1];
  fruit.slots = ["hand", "reserve", "bag", "shortleft", "waist"];
  fruit.moves = [{slot:"hand"}, {slot:"reserve"}];
  const before = structuredClone(pack);
  const [, waist, bag] = storageItems(pack);
  const targets = dropChoices(bag, pack);
  assert.equal(targets.get("shortleft").seconds, 12);
  assert.deepEqual(targets.get("shortleft").data, { id:"fruit", fromSlot:"bag", slot:"shortleft" });
  assert.equal(targets.get("waist").error, "Poche pleine.");
  assert.match(targets.get("pocket").error, /flasques/);
  for (const key of ["left", "right", "bag", "reserve"]) assert.ok(!targets.has(key), key);
  assert.equal(dropChoices(waist, pack).get("bag").data.fromSlot, "waist");
  assert.deepEqual(pack, before);
});

test("glisser une purée en main conserve le reste de la pile dans le sac", () => {
  const { pack } = fixture();
  const fruit = pack.items[1];
  fruit.slots = ["hand", "bag", "waist"];
  fruit.slot = "bag";
  fruit.portions = [{ slot:"bag", qty:3, moves:[{slot:"hand", seconds:12}] }];
  const [, bag] = storageItems(pack);
  const choices = dropChoices(bag, pack);
  for (const side of ["left", "right"]) {
    assert.deepEqual(choices.get(side).data, { id:"fruit", fromSlot:"bag", slot:"hand", side });
    assert.equal(choices.get(side).seconds, 12);
  }
  fruit.slot = "hand";
  fruit.side = "right";
  fruit.qty = 2;
  fruit.portions = [{slot:"hand", qty:1, moves:[{slot:"bag", seconds:12}]},
    {slot:"bag", qty:1, moves:[{slot:"hand", seconds:12}]}];
  const html = inventory({pack}, "pack");
  assert.match(html, /data-id="fruit"[^>]*data-zone="bag"[^>]*data-from="bag"[^>]*Compartiment principal · Purée/);
  assert.match(html, /data-av="destination" data-zone="left"[^>]*Main gauche/);
  assert.match(html, /data-id="fruit"[^>]*data-from="hand"[^>]*data-side="right"[^>]*Main droite · Purée/);
  const [, held, rest] = storageItems(pack);
  assert.match(dropChoices(rest, pack).get("right").error, /occupée/);
  assert.equal(dropChoices(rest, pack).get("left").op, "move");
  assert.deepEqual(dropChoices(held, pack).get("left").data, {id:"fruit", slot:"hand", side:"left"});
  assert.deepEqual(dropChoices(held, pack).get("bag").data, {id:"fruit", fromSlot:"hand", slot:"bag"});
});

test("Sur moi donne accès à la frontale portée même éteinte, sans la dupliquer dans les résultats", () => {
  const { pack } = fixture();
  const lamp = { id: "frontale-sprint", kind: "lamp", name: "Frontale Sprint", slot: "worn", qty: 1, chargePct: 0 };
  pack.items.push(lamp, { ...lamp, id: "frontale-compacte", slot: "reserve", qty: 0, reserve: 1 });
  const list = ui => inventory({ pack }, "pack", ui).split('aria-label="Rangement"')[1];
  pack.light = 0;
  assert.match(list(), /data-av="pick" data-id="frontale-sprint".*Frontale Sprint.*Éteinte · 0 %/s);
  assert.doesNotMatch(list(), /frontale-compacte|data-av="pick" data-id="short"/);
  lamp.chargePct = 72;
  pack.light = 3;
  for (const ui of [{ query: "frontale" }, { category: "light" }]) {
    const html = list(ui);
    assert.equal(html.match(/data-id="frontale-sprint"/g).length, 1);
    assert.match(html, /Puissant · 72 %/);
  }
  assert.doesNotMatch(list({ query: "flasque" }), /frontale-sprint/);
  lamp.slot = "bag";
  pack.light = 0;
  assert.doesNotMatch(list(), /data-av="pick" data-id="frontale-sprint"/);
  assert.match(list(), /data-av="stow" data-id="frontale-sprint"[^>]*data-zone="bag"/);
});

test("les mains occupées bloquent une prise mais autorisent l’échange de deux objets tenus", () => {
  const held = {id:"bar", qty:1, slot:"hand", side:"left", slots:["hand","bag"], moves:[{slot:"bag"}]};
  const other = {id:"bottle", qty:1, slot:"hand", side:"right"};
  const tool = {id:"poles", kind:"poles", qty:1, slot:"bag", moves:[{slot:"hand"}]};
  const pack = {items:[held, other, tool]};
  const choices = dropChoices(held, pack);
  assert.equal(choices.has("left"), false);
  assert.deepEqual(choices.get("right").data, {id:"bar", slot:"hand", side:"right"});
  assert.equal(choices.get("right").label, "Échanger les mains");
  pack.items = [held, tool];
  assert.match(dropChoices(tool, pack).get("hand").error, /deux mains/);
  assert.equal(dropChoices(tool, {items:[tool]}).get("hand").label, "Deux mains");
  assert.deepEqual(dropChoices({...tool, kind:"axe"}, pack).get("right").data,
    {id:"poles", slot:"hand", side:"right"});
});

test("une poudre peut être rangée ou versée et le mélange tient compte des mains et du temps d’accès", () => {
  const powder = {id:"decathlon-iso-plus-orange", kind:"food", name:"ISO+", qty:1, slot:"bag",
    retrieveS:12, moves:[{slot:"hand"}]};
  const flask = {id:"flask", kind:"bottle", name:"Flasque", qty:1, capacityMl:500, retrieveS:12};
  const pack = {items:[powder,flask]};
  const choices = dropChoices(powder,pack);
  assert.equal(choices.get("left").op, "move");
  assert.equal(choices.get("mix:flask").seconds, 12);
  assert.deepEqual(choices.get("mix:flask").data, {id:powder.id,bottle:flask.id});
  pack.handErrors = {fill:"Libère une main."};
  assert.equal(dropChoices(powder,pack).get("mix:flask").error, "Libère une main.");
  assert.equal(dropChoices({id:"pastille-eau"},pack).get("mix:flask").error, "Libère une main.");
});

test("au coffre le dépôt et la reprise concernent une unité, sans déplacer la pile portée", () => {
  const bar = {id:"bar", name:"Barre", slot:"bag", qty:1, reserve:2,
    moves:[{slot:"bag"}, {slot:"hand"}, {slot:"reserve"}]};
  const pack = {items:[bar]};
  assert.equal(dropChoices(bar,pack).get("reserve").data.slot, "reserve");
  const take = dropChoices(bar,pack,true);
  assert.deepEqual([...take.keys()], ["bag"]);
  assert.deepEqual(take.get("bag").data, {id:"bar", slot:"bag"});
  assert.match(take.get("bag").message, /×1/);
});

test("occupé ou sans objet, le sac ne propose aucun déplacement actif", () => {
  const { pack, bag } = fixture();
  const html = storagePanel({...pack, busyS:2},bag,()=>"");
  assert.match(html, /data-transfer disabled/);
  const empty = storagePanel({...pack, items:[pack.items[0]]},bag,()=>"");
  assert.match(empty, /Aucun objet à ranger/);
  assert.doesNotMatch(empty, /data-transfer|NaN|undefined/);
});

test("au refuge, le rangement illustré garde la fiche de la barre et ramène à la tenue sans sous-menu", () => {
  const { pack } = fixture();
  pack.items[1] = {
    id:"clif-bar-chocolate-chip", name:"Clif Bar", qty:1, slot:"bag", kind:"food",
    moves:[{slot:"waist"}], carbsG:null, volumeMl:100, massG:68,
  };
  const html = inventory({pack, here:{guarded:true}, avatar:{name:"Élise"}}, "pack", {storage:"sac"});
  assert.match(html, /Sac d’Élise/);
  assert.match(html, /data-av="back"[^>]*>‹ Sur moi/);
  assert.match(html, /data-av="pick" data-id="sac"[^>]*>Fiche de la pièce/);
  assert.doesNotMatch(html, /av-material-tabs|av-storage-tabs|data-av="section"/);
  assert.match(html, /38 g de glucides/);
  assert.match(html, /data-av="pick" data-id="clif-bar-chocolate-chip"/);
  assert.match(html, /class="av-storage-view"[^>]*>.*?data-product="sac"/s);
  assert.doesNotMatch(html, /data-angle|Tourner|av-storage-turn|3D/);
  const outfit = inventory({pack, here:{guarded:true}}, "pack", {});
  assert.match(outfit, /Sur moi.*Coffre.*Boutique/s);
  assert.match(outfit, /data-av="focus-gear" data-id="sac"[^>]*>Sac à dos/);
  assert.match(outfit, /data-av="focus-gear" data-id="short"[^>]*>Short/);
  assert.match(outfit, /data-model="2d" role="img" aria-label="Ma tenue actuelle"/);
  assert.doesNotMatch(outfit, /data-av="outfit-view"|data-model="3d"|data-angle|3D/);
});

test("les rangements affichent ensemble les poches avant et arrière et leurs contenus", () => {
  const { pack, bag } = fixture();
  bag.zones.push({slot:"rear", label:"Poche arrière", ml:650, quick:false});
  const html = inventory({pack}, "pack", {storage:"sac"});
  const slots = html.split('class="av-storage-slots"')[1].split('</div>')[0];
  assert.equal(slots.match(/data-zone=/g).length, bag.zones.length);
  assert.doesNotMatch(slots, /<button[^>]* hidden|data-pin/);
  assert.match(slots, /data-zone="pocket" data-equipped="flasque"[^>]*>.*?Bretelle gauche<small>350 ml<\/small>/s);
  assert.match(slots, /data-zone="bag" data-equipped="fruit" data-from="bag"/);
  assert.match(slots, /Poche arrière<small>Libre<\/small>/);
});

test("un compartiment avec plusieurs piles indique la quantité sans choisir un objet à déplacer", () => {
  const { pack } = fixture();
  pack.items[2].slot = "bag";
  const html = inventory({pack}, "pack", {storage:"sac"});
  const main = html.match(/<button data-zone="bag".*?<\/button>/s)[0];
  assert.match(main, /Compartiment principal<small>3 objets<\/small>/);
  assert.doesNotMatch(main, /data-equipped|Glisser pour déplacer/);
});

test("la tenue ouvre le rangement du sac, le portrait et les chaussures ouvrent leurs fiches", () => {
  const { pack } = fixture();
  pack.items.push({ id:"trail", name:"Chaussures", kind:"shoes", qty:1, slot:"worn" });
  const view = selected => inventory({pack, here:{guarded:true}}, "pack", { selected });
  const mannequin = view().match(/<section[^>]*aria-label="Tenue portée"[^>]*>.*?<\/section>/s)[0];
  const portrait = fieldCharacter(pack.items, 2, true);
  assert.match(mannequin, /data-av="focus-gear" data-id="sac"/);
  assert.match(portrait, /data-av="pick" data-id="sac"/);
  for (const html of [mannequin, portrait]) {
    assert.match(html, /data-av="pick" data-id="trail"/);
    assert.doesNotMatch(html, /data-av="storage"|data-av="browse" data-id="shoes"/);
  }
  assert.match(view("sac"), /data-av="storage" data-id="sac"[^>]*>Voir les compartiments/);
  assert.match(view("trail"), /data-av="browse" data-id="shoes"[^>]*>Chaussures du coffre/);
  assert.doesNotMatch(inventory({pack}, "pack", { selected:"trail" }), /Chaussures du coffre/);
});

test("les lignes et les rangements sélectionnent, seul le bouton valide un déplacement", () => {
  const { pack, bag } = fixture();
  const moves = pack.items[2].moves;
  moves.push({slot:"waist"});
  const ui = {storage:bag.id, stow:{id:"flasque"}};
  const requests = [], notices = [];
  const button = zone => ({
    dataset:{zone}, title:zone,
    setAttribute(name, value) { this[name] = value; },
    toggleAttribute(name, value) { this[name] = value; },
    closest(selector) { if (selector === "button") return this; },
  });
  const slots = bag.zones.map(z => button(z.slot));
  const rows = bag.zones.map(z => button(z.slot));
  const submit = button();
  let visible;
  const zones = {
    scrollHeight:150, clientHeight:90,
    querySelector:() => ({scrollIntoView:() => { visible = rows.find(row => row["aria-pressed"] === "true"); }}),
  };
  const detail = {querySelector:() => zones};
  const root = {
    isConnected:false,
    querySelector:selector => selector === ".av-store-detail" ? detail : submit,
    querySelectorAll:selector => selector === "[data-zone]" ? [...slots,...rows] : slots,
    addEventListener(name, fn) { this[name] = fn; },
  };
  mountStorage(root,pack,ui,(op,data) => requests.push([op,data]),msg => notices.push(msg));
  assert.equal(submit.disabled,true);
  assert.equal(slots[2]["data-current"],true);
  assert.match(slots[0]["aria-label"], /Arrêt 12 s · Choisir la destination$/);
  assert.doesNotMatch(slots[0]["aria-label"], /Déplacer ici/);
  root.click({target:rows[1]});
  assert.equal(requests.length,0);
  assert.equal(slots[1]["aria-pressed"],"true");
  assert.equal(submit.disabled,false);
  assert.equal(submit.textContent,"Déplacer vers Ceinture avant");
  root.click({target:slots[2]});
  assert.deepEqual(notices,["Emplacement actuel"]);
  assert.equal(submit.disabled,true);
  assert.equal(slots[1]["aria-pressed"],"false");
  root.click({target:submit});
  assert.deepEqual(requests,[]);
  root.click({target:slots[0]});
  assert.deepEqual(requests, []);
  assert.equal(rows[1]["aria-pressed"], "false");
  assert.equal(rows[0]["aria-pressed"], "true");
  assert.equal(visible, rows[0]);
  assert.equal(submit.textContent, "Déplacer vers Compartiment principal · 12 s");
  root.click({target:submit});
  assert.deepEqual(requests,[["move",{id:"flasque",slot:"bag"}]]);

  // The close-up must keep the hand selected before opening the bag.
  pack.items.push({id:"puree",kind:"food",name:"Purée",qty:2,slot:"hand",side:"left",
    portions:[{slot:"hand",qty:2,moves:[{slot:"bag"}]}]});
  ui.stow = {id:"puree",fromSlot:"hand",side:"right"};
  mountStorage(root,pack,ui,(op,data) => requests.push([op,data]),assert.fail);
  root.click({target:rows[0]});
  root.click({target:submit});
  assert.deepEqual(requests.at(-1),["move",{id:"puree",fromSlot:"hand",side:"right",slot:"bag"}]);
});

test("la poche occupée par l’objet reste mise en avant, sans suggérer un second transfert", () => {
  const { pack } = fixture();
  const html = inventory({pack}, "pack", {storage:"sac", stow:{id:"flasque"}});
  const rows = html.split('class="av-zones"')[1];
  assert.match(rows, /data-zone="pocket"[^>]*aria-disabled="true" data-current/);
  assert.doesNotMatch(rows, /aria-pressed="true"/);
  assert.match(rows, /data-transfer disabled>Choisis une destination/);
});

test("la flasque ne promet pas d’accès en marche dans les poches incompatibles du short", () => {
  const { pack } = fixture();
  const html = inventory({pack}, "pack", {storage:"short", stow:{id:"flasque"}});
  assert.match(html, /data-av="stow" data-kind="bottle"/);
  assert.match(html, /data-av="pick" data-id="flasque" data-kind="bottle"/);
  const reason = "La flasque ne rentre pas dans cette poche.";
  assert.equal(dropChoices(pack.items[2], pack).get("shortleft").error, reason);
  assert.ok(html.includes(reason));
  assert.doesNotMatch(html, /En marche/);
  assert.match(html, /data-transfer disabled>Aucun déplacement possible/);
});

test("la ceinture porte le même nom sur la tenue, dans le rangement et après un déplacement", () => {
  const { pack, bag } = fixture();
  const s = {pack, here:{guarded:true}};
  pack.capacityMl = pack.items[0].capacityMl = 2000;
  Object.assign(bag.zones[0], {label:"Ceinture", quick:true, seconds:0});
  bag.zones[2].label = "Flasque";
  const outfit = inventory(s, "pack");
  assert.match(outfit, /data-av="focus-gear" data-id="sac"[^>]*>Ceinture</);
  assert.match(outfit, /data-equipped="sac"[^>]*aria-label="Ceinture · /);
  assert.match(outfit, /data-zone="bag"[^>]*aria-label="Ceinture · Purée ×2"/);
  assert.match(outfit, /data-id="flasque"[^>]*data-zone="pocket"[^>]*aria-label="Flasque/);
  const locker = inventory(s, "pack", {storage:"sac", stow:{id:"fruit",fromSlot:"bag"}});
  assert.match(locker, /Actuel · <b>Ceinture<\/b>/);
  assert.match(dropChoices(pack.items[2], pack).get("bag").message, /Flasque · Ceinture/);
});

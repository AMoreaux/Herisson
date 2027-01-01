import assert from "node:assert/strict";
import { test } from "node:test";
import { dropChoices, storageItems } from "./adventure-drag.js";
import { arrange } from "./adventure-equipment.js";
import { inventory, kitPlacement, refillImpact } from "./adventure-inventory.js";

test("ranger une des deux purées identiques libère la main choisie", () => {
  const pack = {
    items: [{ id: "puree", name: "Purée", kind: "food", qty: 3, slot: "hand", side: "left",
      portions: [
        { slot: "hand", qty: 2, moves: [{ slot: "waist" }, { slot: "bag", seconds: 12 }] },
        { slot: "bag", qty: 1, moves: [{ slot: "waist" }] },
      ] }],
    storage: [{ zones: [{ slot: "waist", label: "Ceinture avant" }, { slot: "bag", label: "Sac" }] }],
  };
  const [held, bag] = storageItems(pack);
  assert.equal(bag.side, undefined);
  for (const side of ["left", "right"]) {
    const choices = dropChoices({ ...held, side }, pack);
    for (const slot of ["waist", "bag"])
      assert.deepEqual(choices.get(slot).data, { id: "puree", fromSlot: "hand", side, slot });
    assert.equal(choices.get("bag").seconds, 12);
    const ui = {}, sent = [];
    const tap = (action, dataset) => arrange(action, { dataset }, { pack }, ui,
      () => {}, (op, data) => sent.push({ op, ...data }), assert.fail);
    tap("stow", { id: "puree", from: "hand", side });
    tap("destination", { zone: "waist" });
    assert.deepEqual(sent, []);
    tap("transfer", {});
    assert.deepEqual(sent, [{ op: "move", ...choices.get("waist").data }]);
  }
  assert.deepEqual(dropChoices(bag, pack).get("waist").data, { id: "puree", fromSlot: "bag", slot: "waist" });
});

test("modifier la quantité du kit ajuste le sac sans empiler les purées dans le short", () => {
  const split = ["shortleft", 3, [["bag", 2]]];
  assert.deepEqual(kitPlacement("shortleft", 2, split), ["shortleft", 2, [["bag", 1]]]);
  assert.deepEqual(kitPlacement("shortleft", 1, split), ["shortleft", 1]);
  assert.deepEqual(kitPlacement("shortleft", 4, split), ["shortleft", 4, [["bag", 3]]]);
  assert.deepEqual(kitPlacement("bag", 3, split), ["bag", 3]);
  assert.deepEqual(split, ["shortleft", 3, [["bag", 2]]]);
});

test("le kit préserve les poches et les mains même quand le sac est le premier rangement", () => {
  const belt = ["bag", 4, [["shortleft", 1], ["jacket", 1]]];
  assert.deepEqual(kitPlacement("bag", 3, belt), ["bag", 3, [["shortleft", 1], ["jacket", 1]]]);
  assert.deepEqual(kitPlacement("bag", 2, belt), ["shortleft", 2, [["jacket", 1]]]);
  const held = ["hand", 2, [["waist", 1]]];
  assert.deepEqual(kitPlacement("hand", 3, held), ["hand", 3, [["waist", 1], ["bag", 1]]]);
  assert.deepEqual(kitPlacement("hand", 1, held), ["hand", 1]);
});

test("boire au tuyau reste possible avec les bâtons, préparer une boisson demande une main", () => {
  const powder = { id: "decathlon-iso-plus-orange", kind: "food", name: "ISO+ orange", qty: 1, slot: "bag" };
  const hose = { id: "hydrapak-contour-2l", name: "Poche à eau", kind: "bottle", slot: "hose", qty: 1,
    capacityMl: 2000, waterMl: 1000, accessible: true, hose: true, untreated: true };
  const poles = { id: "poles", name: "Bâtons", kind: "poles", qty: 1, slot: "hand", side: "left" };
  const pack = { items: [hose, powder, poles], tablets: 1, handsFree: 0, handErrors: { fill: "Libère une main." } };
  const sheet = selected => inventory({ pack }, "pack", { selected });
  assert.match(sheet(hose.id), /Boire une gorgée/);
  assert.doesNotMatch(sheet(hose.id), /data-av="drink"[^>]* disabled|data-av="free-hands"/);
  assert.match(sheet(hose.id), /data-id="pastille-eau"[^>]*data-bottle="hydrapak-contour-2l" disabled/);
  for (const id of [hose.id, powder.id]) {
    assert.match(sheet(id), /Libère une main/);
    assert.match(sheet(id), /data-bottle="hydrapak-contour-2l" disabled/);
    assert.doesNotMatch(sheet(id), /dose est consommée/);
  }
  assert.equal(dropChoices(powder, pack).get("mix:" + hose.id).error, pack.handErrors.fill);
  pack.items.pop();
  pack.handsFree = 2;
  pack.handErrors = {};
  assert.match(sheet(hose.id), /Ajouter ISO\+ orange/);
  assert.match(sheet(hose.id), /Ajouter une pastille/);
  assert.match(sheet(powder.id), /Ajouter à Poche à eau/);
  for (const id of [hose.id, powder.id]) assert.match(sheet(id), /dose est consommée.*coffre.*Ajouter/s);
  pack.items.pop();
  assert.doesNotMatch(sheet(hose.id), /dose est consommée/);
  assert.match(sheet(hose.id), /Ajouter une pastille/);
});

test("les gestes du sac restent visibles à côté du raccourci de rangement quand il est possible", () => {
  const lamp = { id:"l", kind:"lamp", name:"Frontale", qty:1, slot:"worn", spare:"pile", chargePct:75 };
  for (const [op, kind, id] of [["drink","bottle","eau"], ["eat","food","barre"], ["battery","battery","pile"], ["blanket","care","couverture"]]) {
    const item = { id, kind, name:id, qty:1, slot:"bag", accessible:false, handError:"Mains prises." };
    if (kind === "bottle") item.waterMl = 250;
    const pack = { items:[lamp, item] };
    const show = () => inventory({pack}, "pack", {selected:id});
    const disabled = new RegExp('data-av="' + op + '"[^>]* disabled');
    assert.match(show(), disabled);
    assert.match(show(), /role="tooltip"[^>]*>Mains prises\./);
    assert.match(show(), /data-av="free-hands"[^>]*>Libérer les mains/);
    pack.handActivity = "Corde";
    item.handError = "Rejoins le relais.";
    assert.match(show(), disabled);
    assert.match(show(), /role="tooltip"[^>]*>Rejoins le relais\./);
    assert.doesNotMatch(show(), /data-av="free-hands"/);
    delete pack.handActivity;
    delete item.handError;
    item.accessible = true;
    assert.match(show(), new RegExp('data-av="' + op + '"'));
    assert.doesNotMatch(show(), disabled);
  }
});

test("le remplissage non traité ne compromet que l’eau potable des contenants entamés", () => {
  const flask = { kind: "bottle", qty: 1, capacityMl: 500, waterMl: 200 };
  const safe = [{ ...flask, waterMl: 0 }, { ...flask, waterMl: 500 }, { ...flask, untreated: true },
    { ...flask, qty: 0, reserve: 1 }, { ...flask, waterMl: 0, pendingTablet: true }];
  const pack = { items: safe };
  const s = { filteredSource: true, pack };
  assert.equal(refillImpact(s), undefined);
  pack.items = [...safe, flask, { ...flask, waterMl: 150, slot: "bag" }];
  const impact = refillImpact(s);
  assert.match(impact.lines.join(" "), /350 ml d’eau potable.*non traité.*nausées/);
  for (const context of [{ here: { guarded: true } }, { filteredSource: false }, { hasFilter: true },
    { pack: { ...pack, tablets: 1 } }]) assert.equal(refillImpact({ ...s, ...context }), undefined);
});

test("la pile indique la charge perdue et le dernier rechange compatible avant l’action", () => {
  const lamp = { id: "lamp", kind: "lamp", name: "Frontale", slot: "worn", qty: 1, spare: "pile", chargePct: 65 };
  const spare = { id: "pile", kind: "battery", name: "Piles", slot: "bag", qty: 1 };
  const sheet = () => inventory({ pack: { items: [lamp, spare] } }, "pack", { selected: spare.id });
  assert.match(sheet(), /dernier rechange.*65 %.*Changer la batterie/s);
  spare.qty = 2;
  assert.match(sheet(), /un rechange entier.*65 %/);
  lamp.chargePct = 0;
  assert.doesNotMatch(sheet(), /dernier rechange|charge restante|0 %/);
  lamp.spare = "autre";
  assert.doesNotMatch(sheet(), /un rechange entier/);
});

test("la fiche d’une flasque au refuge annonce le remplissage de tous les contenants", () => {
  const flask = { id: "flask", kind: "bottle", name: "Flasque", qty: 1, slot: "pocket", capacityMl: 500, waterMl: 200 };
  const pack = { items: [flask, { ...flask, id: "second", slot: "flaskright" }], handsFree: 2 };
  const html = inventory({ here: { guarded: true }, pack }, "pack", { selected: flask.id });
  assert.match(html, /data-av="fill"[^>]*>Remplir gratuitement tous les contenants/);
});

test("le conflit de poche précède le remplacement du sac, même s’il reste du volume", () => {
  const active = { id: "12l", kind: "bag", name: "Sac 12 L", slot: "worn", qty: 1,
    zones: [{slot:"sideleft", label:"Côté gauche", ml:500}, {slot:"strap", label:"Fixations"}] };
  const small = { id: "5l", kind:"bag", name:"Sac 5 L", slot:"reserve", qty:0, reserve:1,
    capacityMl: 5000, straps:["poles"], zones:[{slot:"bag",ml:5000}, {slot:"strap"}],
    moves:[{slot:"worn", error:"Poche absente de la tenue actuelle."}] };
  const food = {id:"bar", name:"Barre", kind:"food", qty:4, slot:"bag",
    portions:[{slot:"bag",qty:3},{slot:"sideleft",qty:1}]};
  const ice = {id:"axe", name:"Piolet", kind:"axe", slot:"strap", qty:1};
  const pack = {items:[active,small,food,ice], usedMl:400, capacityMl:12000};
  const show = () => inventory({pack, here:{guarded:true}}, "pack", {section:"reserve", selected:small.id});
  const html = show();
  assert.match(html, /Côté gauche · Barre · emplacement absent/);
  assert.match(html, /Fixations · Piolet · fixation incompatible/);
  assert.match(html, /Réorganiser mes affaires/);
  assert.equal(active.slot, "worn");
  assert.equal(food.portions[1].slot, "sideleft");
  food.portions = [{slot:"bag",qty:4}];
  ice.slot = "hand";
  assert.doesNotMatch(show(), /av-pack-issues/);
});

test("une dose va dans la bonne flasque, quel que soit l’ordre des clics", () => {
  const powder = {id:"decathlon-iso-plus-orange", kind:"food", slot:"bag", name:"ISO+ orange", qty:1};
  const flask = {id:"eau", kind:"bottle", slot:"pocket", name:"Flasque", capacityMl:500, waterMl:500, qty:1};
  const other = {...flask, id:"vide", slot:"flaskright", waterMl:0};
  const pack = {items:[flask,other,powder],storage:[{kind:"bag", id:"sac", zones:[
    {slot:"bag",label:"Compartiment principal"}, {slot:"pocket",label:"Bretelle gauche"},
    {slot:"flaskright",label:"Bretelle droite"}]}]};
  for (const pair of [[powder,other],[other,powder]]) {
    const s = {pack}, ui = {}, calls = [];
    const select = (op, id) => arrange(op, {dataset:{id}}, s, ui, () => {},
      (op, data) => calls.push({op,...data}), assert.fail);
    for (const i of pair) select("stow", i.id);
    assert.deepEqual(calls, []);
    const html = inventory(s, "pack", ui);
    assert.match(html, /ISO\+ orange → Bretelle droite · Flasque/);
    assert.match(html, /dose est consommée.*même à vide.*coffre.*data-transfer/s);
    assert.match(html, /data-transfer>Ajouter/);
    select("transfer");
    assert.deepEqual(calls, [{op:"eat",id:powder.id,bottle:other.id}]);
  }
});

test("choisir une poche avant la pile ne perd pas l’origine de la portion", () => {
  const pack = {items:[{id:"barre", kind:"food", name:"Barre", qty:5, slot:"jacket",
    portions:[{slot:"jacket",qty:1}, {slot:"bag",qty:4,moves:[{slot:"shortleft"}]}]}],
    storage:[{kind:"shorts",id:"short",zones:[{slot:"shortleft",label:"Short gauche"}]}]};
  const ui = {}, requests = [];
  const tap = (op, dataset) => arrange(op, {dataset}, {pack}, ui, () => {},
    (op,data) => requests.push({op,...data}), assert.fail);
  tap("destination",{zone:"shortleft"});
  tap("stow",{id:"barre",from:"bag"});
  assert.equal(requests.length,0);
  tap("transfer",{});
  assert.deepEqual(requests,[{op:"move",id:"barre",fromSlot:"bag",slot:"shortleft"}]);
});

test("la fiche d’une portion conserve la poche ou la main choisie et son délai", () => {
  const item = { id:"puree", kind:"food", name:"Purée", slot:"hand", side:"left", qty:4,
    moves:[{slot:"waist"}, {slot:"reserve"}],
    portions:[{slot:"hand",qty:2,moves:[{slot:"waist"}]}, {slot:"bag",qty:2,moves:[{slot:"waist",seconds:12}]}] };
  const pack = {items:[item], storage:[{kind:"bag",id:"sac",zones:[{slot:"waist",label:"Ceinture avant"}]}]};
  for (const [fromSlot,side] of [["bag",undefined],["hand","left"],["hand","right"]]) {
    const html = inventory({pack, here:{guarded:true}}, "pack", {
      selected:item.id, stow:{id:item.id,fromSlot,side},
    });
    const moves = html.match(/<button[^>]*data-slot="waist"[^>]*>[^<]*/g);
    assert.equal(moves.length,1);
    assert.ok(moves[0].includes(`data-from="${fromSlot}"`));
    if (side) assert.ok(moves[0].includes(`data-side="${side}"`));
    else {
      assert.match(moves[0], /12 s/);
      assert.match(html, /Manger · En main/);
      assert.match(html, /Déposer dans le coffre · En main/);
    }
    assert.match(html, /data-slot="reserve"/);
  }
});

test("une flasque ou une poche refusée annule la confirmation précédente", () => {
  const powder = {id:"decathlon-iso-plus-orange", kind:"food", slot:"bag", name:"ISO+", qty:1};
  const flask = {id:"ok", kind:"bottle", slot:"pocket", name:"Flasque", capacityMl:500, qty:1};
  const full = {...flask, id:"full", slot:"flaskright", drinkName:"Citron"};
  const pack = {items:[powder,flask,full], storage:[{id:"sac",kind:"bag",zones:[{slot:"rear",label:"Dos"}]}]};
  const ui = {}, messages = [];
  const tap = (op,dataset) => arrange(op, {dataset}, {pack}, ui, () => {}, assert.fail, m => messages.push(m));
  tap("stow",{id:powder.id});
  for (const [op,data] of [["stow",{id:full.id}],["destination",{zone:"rear"}],["destination",{zone:"missing"}]]) {
    tap("stow",{id:flask.id});
    assert.equal(ui.destination,"mix:ok");
    tap(op,data);
    assert.equal(ui.destination,null);
    assert.doesNotMatch(inventory({pack},"pack",ui), /data-transfer/);
    tap("transfer",{});
  }
  assert.equal(messages.length,3);
});

test("glisser une flasque sur une poudre respecte la dose, le délai et les refus dans les deux sens", () => {
  const powder = {id:"decathlon-iso-plus-orange", kind:"food", slot:"bag", name:"ISO+", qty:1, retrieveS:12};
  const flask = {id:"flask", kind:"bottle", slot:"pocket", name:"Flasque", capacityMl:500, qty:1};
  const pack = {items:[powder,flask]};
  for (const props of [{}, {drinkName:"Citron"}, {capacityMl:200}, {capacityMl:500,drinkName:null}]) {
    Object.assign(flask,{drinkName:null},props);
    if (props.drinkName === null) pack.handErrors = {fill:"Libère une main."};
    const forward = dropChoices(powder,pack).get("mix:flask");
    const reverse = dropChoices(flask,pack).get("powder:" + powder.id);
    assert.equal(reverse.error,forward.error);
    assert.equal(reverse.seconds,12);
    assert.deepEqual(reverse.data,forward.data);
    assert.equal(reverse.op,forward.op);
    if (!Object.keys(props).length) assert.deepEqual(reverse.data,{id:powder.id,bottle:flask.id});
    else assert.ok(reverse.error);
  }
});

test("déplacer toute la pile reste un choix explicite à côté de la portion sélectionnée", () => {
  const item = {id:"barre", kind:"food", name:"Barre", qty:4, slot:"jacket",
    moves:[{slot:"bag"}], portions:[{slot:"jacket",qty:1,moves:[{slot:"bag"}]}, {slot:"bag",qty:3}]};
  const pack = {items:[item],storage:[{kind:"bag",id:"sac",zones:[{slot:"bag",label:"Sac"}]}]};
  const html = inventory({pack},"pack",{selected:item.id,stow:{id:item.id,fromSlot:"jacket"}});
  assert.match(html, /data-slot="bag" data-from="jacket">Sac/);
  assert.match(html, /data-slot="bag">Toute la pile \(×4\)/);
});

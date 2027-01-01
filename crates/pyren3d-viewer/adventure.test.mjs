import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { tentLight } from "./tent-view.js";
import { nearbyPitch } from "./adventure-inventory.js";
import { navigation, relativePoint } from "./adventure-navigation.js";
import { currentLayout, kitConfirmation } from "./adventure-inventory.js";
import { serviceReadings } from "./adventure-services.js";
import { avatarForm, previewMesh } from "./adventure-avatar.js";
import { returnBrief, passageInfo, idleNotice, consumablePreview, adventureCommand, campPreviewPanel, lampStatus, nextStep, packStatus, prairieAvailable, prairieSession } from "./adventure.js";
import { journalHighlights, comparison, renderBook, routePreview, searchPlaces, summitChoices, territory } from "./adventure-carnet.js";

const prairieFoot = () => ({
  adventure: true,
  journal: { size: 1, entryEquipped: true, rock: { id: "prairie", action: "rest", section: 0 } },
});

test("les mouvements manuels sont réservés au pied de la Prairie, équipé en solo", () => {
  const s = prairieFoot();
  assert.ok(prairieAvailable(s));
  assert.ok(!prairieAvailable(null));
  assert.ok(!prairieAvailable({ ...s, paused: true }));
  for (const change of [{ size: 2 }, { waiting: true }, { entryEquipped: false }, { incident: {} }])
    assert.ok(!prairieAvailable({ ...s, journal: { ...s.journal, ...change } }));
  for (const change of [{ id: "ecole" }, { section: 1 }, { action: "climb" }, { closure: "Orage" }])
    assert.ok(!prairieAvailable({ ...s, journal: { ...s.journal, rock: { ...s.journal.rock, ...change } } }));
});

test("le jeu ne transmet que l’ordre initial, des limites de progression et une sortie", () => {
  for (const status of ["won", "fell", "playing"]) {
    const calls = [];
    let callbacks;
    const update = prairieSession(options => { callbacks = options; }, (...args) => calls.push(args));
    const s = prairieFoot();
    s.journal.rock.manual = true;
    assert.ok(callbacks.adventure);
    assert.ok(update(s));
    callbacks.onProgress(0.1);
    Object.assign(s.journal.rock, { action: "climb", section: 1 });
    s.journal.entryEquipped = null;
    assert.ok(update(s));
    callbacks.onProgress(0.8);
    callbacks.onExit(status);
    callbacks.onExit("playing");
    callbacks.onProgress(1);
    assert.ok(!update(s));
    assert.deepEqual(calls, [
      ["rock", { rock: "climb", manual: true }],
      ["manual-pitch", { fraction: 0.1 }],
      ["manual-pitch", { fraction: 0.8 }],
      ["manual-pitch", { exit: status }],
    ]);
  }
});

test("une interruption rend immédiatement la main à l’Aventure, même si le montage échoue", () => {
  const s = prairieFoot();
  s.journal.rock.manual = true;
  for (const stop of [null, { ...s, fall: {} }, { ...s, paused: true },
    { ...s, journal: { ...s.journal, incident: {} } }, prairieFoot()]) {
    let dispose = 0;
    const calls = [];
    const update = prairieSession(() => () => dispose++, (...args) => calls.push(args));
    assert.ok(!update(stop));
    assert.ok(!update(stop));
    assert.equal(dispose, 1);
    assert.deepEqual(calls.at(-1), ["manual-pitch", { exit: "interrupt" }]);
  }
  const failed = [];
  assert.throws(() => prairieSession(() => { throw Error("canvas"); }, (...args) => failed.push(args)), /canvas/);
  assert.deepEqual(failed.at(-1), ["manual-pitch", { exit: "interrupt" }]);
  assert.throws(() => prairieSession(() => assert.fail(), () => { throw Error("Orage"); }), /Orage/);
});

test("each observed species has its own illustration in the journal and collection", () => {
  const animals = ["ours", "marmotte", "isard", "gypaete", "vautour", "mouton", "vache"]
    .map(id => ({ id, name: id, at: 1766000000 }));
  const collection = renderBook("animals", { journey: { animals, rewards: { animal: 50 } } });
  for (const animal of animals) {
    const href = `refuge-quests.svg#${animal.id}"`;
    assert.ok(journalHighlights({ animals: [animal] }).includes(href));
    assert.ok(collection.includes(href));
  }
});

test("each named lodging has matching, distinct artwork in the passport and journal", () => {
  const asset = name => readFileSync(new URL("./assets/" + name, import.meta.url), "utf8");
  const { features } = JSON.parse(asset("refuges.geojson"));
  const sprite = asset("refuge-quests.svg");
  const illustrations = new Set();
  for (const { properties: { id, name, kind } } of features) {
    const site = { id: "refuge:" + id, name, kind: kind === "garde" ? "refuge" : kind, distance: 45 };
    const state = { places: [site], tracks: [], journey: { stamps: [], rewards: { tiers: [] } } };
    const html = renderBook("passport", state);
    const symbol = html.match(/refuge-quests\.svg#([^"]+)/)?.[1];
    assert.ok(symbol && sprite.includes(`<symbol id="${symbol}"`), name);
    assert.ok(journalHighlights({ stamps: [{ ...site, at: 1766000000 }] }).includes(`refuge-quests.svg#${symbol}"`), name);
    illustrations.add(symbol);
    site.name = "";
    assert.doesNotMatch(renderBook("passport", state), /av-lodging/);
  }
  assert.equal(illustrations.size, features.length);
});

function storeRows(state, category) {
  return renderBook("shop", { here: { guarded: true, name: "Refuge" }, ...state }, { category });
}

const person = { name: "<Théo>", skin: 1, hair: 0, style: 1, shorts: 3 };
const flask = {
  id: "salomon-soft-flask-500-42",
  kind: "bottle",
  capacityMl: 500,
  qty: 1,
  name: "Flasque",
  massG: 42,
  slot: "hand",
  price: 50,
  available: true,
};

test("le choix du personnage et le départ restent propres aux nouvelles aventures", () => {
  const start = avatarForm();
  const rename = avatarForm({ ...person, cap: true, beard: true });
  const fields = html => Array.from(html.matchAll(/name="([^"]+)"/g), m => m[1]);
  assert.match(start, /300 gouttes/);
  assert.doesNotMatch(rename, /300 gouttes/);
  assert.deepEqual(fields(start), ["nick","runner","runner"]);
  assert.match(start, /role="radiogroup" aria-label="Personnage"/);
  assert.match(start, /value="male" checked>Coureur/);
  assert.match(start, /value="female">Coureuse/);
  assert.deepEqual(fields(rename), ["nick"]);
  assert.match(start, /Hospice de France/);
  assert.match(rename, /value="&lt;Théo&gt;"/);
  assert.doesNotMatch(start + rename, /<canvas|<fieldset|Morphologie|Casquette|apparence/);
  const hut = renderBook("refuge", { here: { guarded: true }, pack: { items: [], shop: [], sipMl: 150 } });
  assert.match(hut, /data-av="rename"[^>]*>Modifier mon pseudo/);
  assert.doesNotMatch(hut, /apparence/i);
});

test("a first approach yields to a running GPS, a decision, then a hut", () => {
  const trail = { goal: { distance: 1347, bearing: 182 } };
  assert.match(nextStep(trail, null), /^Rejoindre · Hospice de France · 1,35 km S$/);
  assert.equal(nextStep(trail, 2200), "");
  assert.match(nextStep(trail, 60, "À vue"), /^Rejoindre · Hospice de France/);
  assert.equal(nextStep(trail, 60, "Hospice de France"), "");
  assert.match(nextStep({ ...trail, guarded: true }, 10), /Boutique/);
  assert.match(nextStep({ guarded: true, rest: { kind: "sleep", remaining: 120 } }, null), /02:00/);
  assert.match(nextStep({ incident: { title: "Froid" } }, 12), /Froid/);
  assert.equal(nextStep({ busy: 30, busyLabel: "Enfiler la veste" }, null), "Enfiler la veste · 00:10");
});

test("la confirmation de secours indique le refuge prévu quel que soit le départ", () => {
  for (const avatar of [{ approach: true, nearHut: true }, { approach: true }, { approach: false }]) {
    for (const name of ["La Rencluse", "Refuge de Vénasque"]) {
      const journey = { destination: { name }, earned: 0, rescueCost: 0 };
      const html = renderBook("rescue", { avatar, journey });
      assert.ok(html.includes(name));
      assert.doesNotMatch(html, /La Besurta|Sentier de La Rencluse|Dernier virage/);
    }
  }
});

test("lamp warning survives automatic shutdown until the battery is replaced", () => {
  assert.equal(lampStatus({ lamp: 0 }), "");
  assert.equal(lampStatus({ lamp: 0, lampPct: 90 }), "");
  assert.match(lampStatus({ lamp: 2, lampPct: 83 }), /83 %/);
  assert.match(lampStatus({ lamp: 0, lampPct: 20 }), /faible/);
  assert.match(lampStatus({ lamp: 0, lampPct: 0 }), /vide/);
});

test("the journal keeps sightings in Faune without repeating notices below the menu", () => {
  const state = {
    avatar: person,
    journey: { rewards: { animal: 20 }, animals: [{ name: "Vautour fauve", at: 1766000000 }], distanceM: 531, ascentM: 58, earned: 124 },
    pack: { waterMl: 0, massG: 0 },
    status: { notice: "Vautour fauve · +20 gouttes" },
  };
  const book = renderBook("book", state);
  assert.match(renderBook("collections", state), /Faune/);
  assert.doesNotMatch(book, /data-av="autonomy"/);
  assert.doesNotMatch(book, /Secours/);
  assert.doesNotMatch(book, /Vautour fauve/);
  assert.match(renderBook("animals", state), /Vautour fauve/);
  assert.match(renderBook("animals", state), /rapporte 20 gouttes/);
  assert.doesNotMatch(renderBook("book", { ...state, status: {} }), /Les gouttes de sueur/);
});

test("identifying a place reveals its label, never a visit, and search respects accents", () => {
  const places = [
    { kind: "col", prize: 300 },
    { kind: "lac", id: "lac:way/1", name: "Étang <haut>", alt: 2900, distance: 420 },
  ];
  const s = { places, tracks: [], avatar: person, journey: { stamps: [], rewards: { tiers: [["Peu commun", 300]] } } };
  const passport = renderBook("passport", s);
  assert.match(passport, /Lieux<\/small><b>0 \/ 2/);
  assert.match(passport, /Peu commun<\/span><b>0 \/ 1<\/b>/);
  assert.match(passport, /data-av="route"/);
  assert.doesNotMatch(passport, /data-av="gps"/);
  assert.match(passport, /1 lieu inconnu/);
  assert.equal((passport.match(/data-av="share"/g) || []).length, 1);
  assert.match(searchPlaces(s, "etang"), /Étang &lt;haut&gt;/);
  assert.doesNotMatch(searchPlaces(s, "etang"), /Visité|<haut>/);
  assert.doesNotMatch(searchPlaces(s, "col"), /GPS/);
  assert.match(
    searchPlaces({ ...s, sources: [{ kind: "eau", name: "Source", potable: true }] }, "source"),
    /Eau potable/,
  );
});

test("heat uses one visit per outing and terrain coverage counts each cell once", () => {
  const s = { tracks: [{ cells: [1, 3] }], track: { cells: [1, 4] }, grid: { width: 10, height: 10 } };
  const { percent, visits } = territory(s);
  assert.equal(percent, 3);
  assert.deepEqual(
    [...visits],
    [
      [1, 2],
      [3, 1],
      [4, 1],
    ],
  );
});

test("catalogue gives the first flask priority even when food is cheaper", () => {
  const s = { pack: { shop: [{ ...flask, id: "gel", kind: "food", name: "Gel", price: 5 }, flask] } };
  const all = storeRows(s, "");
  assert.ok(all.indexOf("Flasque") < all.indexOf("Gel"));
  assert.match(storeRows(s, "water"), /42 g/);
  assert.doesNotMatch(storeRows(s, "gear"), /Flasque/);
});

test("visible models exclude the reserve and equipment inside the bag", () => {
  const body = previewMesh(person);
  assert.ok(body.length > 100);
  for (const slot of ["bag", "reserve"])
    assert.equal(previewMesh(person, [{ ...flask, slot }]).length, body.length);
  assert.ok(previewMesh(person, [flask]).length > body.length);
  for (const kind of [
    "bottle",
    "shoes",
    "bag",
    "crampons",
    "poles",
    "axe",
    "harness",
    "rope",
    "lamp",
    "binoculars", "watch", "chart", "gps",
    "top",
    "middle",
    "jacket",
    "battery",
    "meal",
    "food",
    "care",
  ]) {
    const triangle = previewMesh(null, [{ ...flask, kind }]);
    assert.ok(triangle.length > 20, kind);
    for (const [a, b, c, color] of triangle) {
      assert.ok([...a, ...b, ...c].every(Number.isFinite), kind);
      assert.ok(color, kind);
    }
  }
});

test("le personnage distingue les deux mains et les poches", () => {
  const count = previewMesh(person).length;
  for (const slot of ["hand", "pocket"]) {
    const bottle = { ...flask, slot };
    const one = previewMesh(person, [bottle]).length;
    const two = previewMesh(person, [bottle, { ...bottle, id: "seconde" }]);
    assert.equal(two.length, count + 2 * (one - count));
    assert.ok(two.slice(count, one).every(([a]) => a[0] > 0));
    assert.ok(two.slice(one).every(([a]) => a[0] < 0));
  }
  const pair = previewMesh(person, [{ kind: "crampons", slot: "strap" }]).slice(count);
  assert.ok(pair.length && pair.every(([a]) => a[1] > 0.9 && a[2] < -0.2));
  const poles = { ...flask, id: "poles", kind: "poles", name: "Bâtons" };
  const page = renderBook("pack", { pack: { items: [poles], handsFree: 0 } });
  assert.match(page, /data-id="poles"[^>]*data-zone="left"[^>]*Main gauche · Bâtons/);
  assert.match(page, /data-id="poles"[^>]*data-zone="right"[^>]*Main droite · Bâtons/);
  assert.doesNotMatch(page, /data-av="destination" data-zone="(left|right)"|>Libre</);
});

test("an incident shows its choices and keeps free text inert", () => {
  const incident = {
    title: "Froid",
    reason: "<pluie>",
    choices: [{ id: "wait", label: "Attendre", duration: 30 }],
  };
  const html = renderBook("incident", { journey: {}, status: { incident } });
  assert.match(html, /&lt;pluie&gt;/);
  assert.match(html, /data-av="decide" data-id="wait"/);
  assert.match(html, /00:30/);
});

test("route conditions state the minimum party and the exact missing item", () => {
  const access = { passage: "Glacier", level: "Expédition", minimum: 3, reason: "Piolet manquant" };
  const html = routePreview({ metres: 2500, up: 300, seconds: 480, access });
  assert.match(html, /08:00/);
  assert.match(html, /3 pers\./);
  assert.match(html, /Piolet manquant/);
});

test("equivalent flavours share a row while distinct recipes and prices stay separate", () => {
  const shop = ["decathlon-iso-plus-orange", "decathlon-iso-plus-neutre", "maurten-drink-mix-160"].map(
    (id) => ({ id, kind: "food", name: id, price: 15, available: true, massG: id.startsWith("maurten") ? 42 : 38 }),
  );
  const html = storeRows({ pack: { shop } }, "food");
  assert.equal((html.match(/class="av-item/g) || []).length, 2);
  const flavours = renderBook("shop", { here: { guarded: true }, pack: { shop } },
    { selected: shop[1].id, category: "food" });
  for (const item of shop.slice(0, 2)) assert.ok(flavours.includes('value="' + item.id + '"'));
  assert.ok(flavours.includes('data-av="pay" data-id="' + shop[1].id + '"'));
  shop[0].price++;
  assert.equal((storeRows({ pack: { shop } }, "food").match(/class="av-item/g) || []).length, 3);
});

test("comparison explains both cost and the remaining barrier without promising access", () => {
  const html = comparison(
    {
      before: { g: 810, water: 500, harness: false },
      after: { g: 780, water: 500, harness: true },
      wait: 12,
      route: {
        metres: 1500,
        up: 230,
        before: 600,
        after: 555,
        current: { firstBlock: { reason: "Baudrier requis" } },
        planned: { reason: "Cordée <3>" },
      },
    },
    -30,
  );
  assert.match(html, /810 g → 780 g/);
  assert.match(html, /Non → Oui/);
  assert.match(html, /10:00 → 09:15/);
  assert.match(html, /Baudrier requis → Cordée &lt;3&gt;/);
  assert.match(html, /Il manque 30 gouttes/);
  assert.doesNotMatch(html, /Capacité en eau/);
});

test("the fill action reflects the actual carried filter and the type of point", () => {
  const state = { pack: { items: [], handsFree: 2 }, filteredSource: true, water: "Source" };
  assert.match(renderBook("pack", state), /risque de nausée/);
  assert.match(renderBook("pack", state), /data-av="fill"/);
  assert.match(renderBook("pack", { ...state, pack: { ...state.pack, tablets: 1 } }), /Remplir avec une pastille/);
  assert.match(renderBook("pack", { ...state, hasFilter: true }), /Filtrer et remplir/);
  assert.match(renderBook("pack", { ...state, filteredSource: false }), /Remplir · Source/);
  const hut = { ...state, here: { guarded: true } };
  assert.doesNotMatch(renderBook("pack", hut), /Remplir d’eau/);
  hut.pack.items.push(flask);
  assert.match(renderBook("pack", hut), /Remplir d’eau/);
});

test("faire le plein depuis la fiche exige un refuge gardé et une flasque portée non pleine", () => {
  const view = (waterMl, guarded, section = "pack") => renderBook("pack", {
    here: { guarded }, pack: { items: [{ ...flask, waterMl, reserve: 1 }], handsFree: 1 },
  }, { section, selected: flask.id });
  assert.match(view(350, true), /av-detail[\s\S]*350 ml[\s\S]*data-av="fill"[^>]*>Remplir gratuitement/);
  assert.match(view(0, true), /Remplir gratuitement/);
  assert.match(view(500, true), /av-detail[\s\S]*500 ml/);
  for (const html of [view(500, true), view(350, false), view(350, true, "reserve")])
    assert.doesNotMatch(html, /Remplir gratuitement/);
});

test("cold shares the equipment shortcut with lighting and a blanket cannot be stacked", () => {
  const cold = { label: "Frissons", alert: true, effect: "Marche ralentie.", advice: "Rejoins un refuge." };
  const status = { cold, lampPct: 0 };
  const blanket = { id: "couverture", name: "Couverture", qty: 1, slot: "bag", massG: 60 };
  const state = { status, pack: { items: [blanket], handsFree: 2 } };
  assert.equal(packStatus(status), "Frissons · Frontale vide");
  assert.match(renderBook("pack", state), /Rejoins un refuge/);
  assert.match(renderBook("pack", state, { selected: blanket.id }), /data-av="blanket"/);
  cold.blanket = 195;
  assert.match(packStatus(status), /Couverture 01:00/);
  assert.doesNotMatch(renderBook("pack", state, { selected: blanket.id }), /data-av="blanket"/);
  assert.equal(packStatus({ cold: { alert: false } }), "");
  const rescue = { cold, rest: { kind: "recovery", remaining: 120 }, rescueCause: "hypothermie sévère" };
  assert.equal(packStatus(rescue), "");
  assert.equal(nextStep(rescue), "Hypothermie sévère · Récupération 02:00");
});

test("l’autonomie distingue les repas possibles du gaz et des provisions de marche", () => {
  const camp = (id, name, extra = {}) => ({ id, name, qty: 1, kind: "camp", slot: "bag", ...extra });
  const state = {
    pack: { massG: 9740, items: [
      camp("tarp", "Tarp léger", { setupS: 240 }), camp("stove", "Compact"),
      camp("duvet", "Été", { effect: "Confort 8 °C" }), camp("pad", "Mousse", { effect: "Isolation R 2" }),
      camp("lantern", "Poche", { lanternS: 28800, remainingS: 4500 }),
    ] },
    here: { guarded: true }, hasFilter: true,
    autonomy: {
      shelters: ["tarp"], duvet: "duvet", pad: "pad", capacityMl: 2600,
      cooking: { meals: 7, portions: 7, stove: "stove", costG: 8, gasG: 100, gasMeals: 12, ignitions: 100 },
      supplies: { waterMl: 2600, carbsG: 532 },
    },
  };
  state.pack.waterMl = 2600;
  const html = renderBook("pack", state);
  for (const text of ["2,6 L / 2,6 L", "Filtration disponible", "532 g", "100 g", "7 / 7"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /data-av="autonomy"|il manque|data-av="cook"|data-av="pitch"/);
  assert.doesNotMatch(renderBook("refuge", state), /Autonomie du sac/);
  Object.assign(state.autonomy.cooking, { gasG: 19, gasMeals: 2, ignitions: 1, meals: 1 });
  const limited = renderBook("pack", state);
  assert.match(limited, /1 \/ 7/);
  assert.match(limited, /il manque 37 g de gaz et 6 allumages/);
});

test("Sur moi affiche les provisions du sac même quand le personnage a un déficit hydrique", () => {
  const state = {
    here: { guarded: true }, pack: { items: [], waterMl: 3800 },
    autonomy: { shelters: [], cooking: {}, capacityMl: 3800,
      supplies: { waterMl: 3800, carbsG: 45, deficitMl: 13 } },
  };
  const html = renderBook("pack", state);
  assert.match(html, /Glucides <b>45 g<\/b>.*Vestiaire/s);
  assert.doesNotMatch(html, /Déficit hydrique|13 ml|Réserve d’eau vide/);
  state.autonomy.supplies.waterMl = 0;
  assert.match(renderBook("pack", state), /Réserve d’eau vide/);
});

test("l’autonomie explique les manques sans équiper les articles du coffre", () => {
  const state = {
    pack: { items: [{ qty: 0, reserve: 1, kind: "camp", name: "<Compact>" }] },
    autonomy: {
      shelters: [], capacityMl: 600, supplies: { waterMl: 200, mixMl: 500, deficitMl: 135 },
      cooking: { meals: 0, portions: 3, gasG: 0, ignitions: 0 },
    },
  };
  state.pack.waterMl = 200;
  const html = renderBook("pack", state);
  assert.match(html, /un abri, un réchaud, du gaz et 3 allumages/);
  assert.doesNotMatch(html, /coffre|Compact|data-av="autonomy"/i);
  assert.match(html, /300 ml pour les poudres/);
  assert.doesNotMatch(html, /Déficit hydrique|135 ml/);
  state.pack.items.push({ id: "tent", name: "Tente", qty: 1, kind: "camp", slot: "bag" });
  state.autonomy.shelters = ["tent"];
  assert.match(renderBook("pack", state), /sans duvet ni matelas/);
});

test("the bivouac department lists only packable camp gear and explains its current use", () => {
  const tent = { id:"tente-trek", name:"Tente Trek", kind:"camp", price:650, massG:1900,
    volumeMl:6500, setupS:300, effect:"Montage 5 min", available:true, defaultSlot:"bag" };
  const state = { here:{ guarded:true, name:"Rencluse" }, pack:{ handsFree:2, shop:[flask,tent] } };
  const html = renderBook("shop",state,{ category: "camp" });
  assert.match(html,/Bivouac/);
  assert.match(html,/Tente Trek/);
  assert.match(html,/6,5 L/);
  assert.match(html,/Montage 5 min/);
  assert.doesNotMatch(html,/Transport uniquement/);
  assert.doesNotMatch(html,/Flasque/);
  assert.doesNotMatch(storeRows(state,"gear"),/Tente Trek/);
  assert.match(storeRows(state,""),/Tente Trek/);
});

test("le trajet et la boutique comparent le stock aux provisions de l’aller", () => {
  const supplies = { waterMl: 400, needMl: 900, carbsG: 45, needG: 40, deficitMl: 125, mixMl: 500 };
  const route = { metres: 1000, seconds: 900, up: 220, supplies, current: {}, planned: {} };
  const html = routePreview(route);
  assert.match(html, /Eau · 400 \/ 900 ml/);
  assert.match(html, /Manque 500 ml/);
  assert.match(routePreview({ ...route, supplies: { ...supplies, needG: 0 } }), /Besoin déjà couvert/);
  assert.match(html, /Glucides · 45 \/ 40 g.*Vérifie la dilution/s);
  assert.match(routePreview({ ...route, supplies: { ...supplies, mixMl: 0 } }), /Suffisant/);
  assert.match(html, /Déficit au départ.*125 ml/);
  assert.match(html, /500 ml d’eau au total/);
  assert.match(comparison({ before: {}, after: {}, route }, 90), /Provisions prévues.*Manque 500 ml/s);
  assert.doesNotMatch(routePreview({ ...route, metres: 0 }), /Provisions/);
});

test("l’eau du refuge est gratuite et le petit-déjeuner reste visible hors service", () => {
  const breakfast = { id: "petit-dejeuner", kind: "meal", name: "Petit-déjeuner froid", price: 20, available: true, carbsG: 45 };
  const shop = [breakfast, { ...breakfast, id: "repas-chaud", available: false }];
  const state = { here: { guarded: true, name: "La Rencluse" }, journey: { drops: 19 }, pack: { sipMl: 150, shop, items: [] } };
  const html = renderBook("kitchen", state);
  assert.match(html, /Eau gratuite/);
  assert.match(html, /Boire · 150 ml/);
  assert.doesNotMatch(html, /data-av="fill"/);
  state.pack.items.push({ ...flask, waterMl: 0 });
  assert.match(renderBook("kitchen", state), /Remplir les flasques/);
  state.pack.items[0].waterMl = 500;
  assert.match(renderBook("kitchen", state), /data-av="fill"[^>]*disabled[^>]*>Flasques pleines/);
  assert.match(html, /value="petit-dejeuner"[^>]*disabled/);
  assert.match(html, /Manque 1 goutte</);
  assert.doesNotMatch(html, /repas-chaud/);
  assert.match(html, /data-av="serve"[^>]*disabled[^>]*>Manger sur place/);
  const free = renderBook("kitchen", { ...state, journey: { drops: 0, solidarity: true } });
  assert.match(free, /data-av="solidarity"[^>]*>Repas solidaire/);
  state.journey.drops++;
  assert.match(renderBook("kitchen", state), /data-av="serve" data-id="petit-dejeuner"/);
  state.here.guarded = false;
  assert.doesNotMatch(renderBook("kitchen", state), /data-av="cup"|data-av="serve"/);
});

test("a refusal inside a preview is a verdict, not a command failure", t => {
  const candidate = {site:6, direction:"Ouest", error:"Arbre trop proche.", name:"Tente Trek", minutes:5, entrance:"Est"};
  const previous = globalThis.window;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  globalThis.window = { pyren3dCourse: request => JSON.stringify(
    JSON.parse(request).op === "camp-preview" ? {candidate} : {error:"Terrain indisponible."}
  ) };
  const result = adventureCommand("camp-preview", {id:"tente-trek",site:6});
  assert.match(campPreviewPanel(result.candidate, [candidate]), /Arbre trop proche.*camp-confirm[^>]*disabled/);
  assert.throws(() => adventureCommand("camp-confirm"), /Terrain indisponible/);
});

test("Le conseil de terrain distingue la position actuelle, le déplacement et les tuiles absentes", () => {
  const here = { status:"site", direction:"Est", shelter:"Tarp", slope:4, bearing:"Ouest", offset:0 };
  assert.match(nearbyPitch(here), /rester ici/);
  assert.match(nearbyPitch({ ...here, offset:12 }), /12 m .*Ouest.*actualise/);
  assert.match(nearbyPitch({status:"unknown"}), /indisponible/);
  assert.match(nearbyPitch({status:"blocked"}), /Aucun emplacement/);
});

test("camp preview lets players inspect blocked sites but only pitch on clear ground", () => {
  const sites = Array.from({length:8}, (_,site) => ({site,direction:"Direction " + site}));
  const tent = { name:"Tente <Trek>", minutes:5, entrance:"Sud", site:0, direction:"Nord" };
  sites[5].error = "Arbre trop proche.";
  const clear = campPreviewPanel({...tent, windFrom:"Nord", windKmh:32, wind:"Entrée sous le vent",
    qualityPct:81, slope:8, ground:"Sol ouvert"}, sites);
  assert.equal(clear.match(/data-av="camp-turn"/g).length, 8);
  assert.match(clear,/Tente &lt;Trek&gt;.*Nord.*Pente 8 %.*Entrée Sud.*Vent Nord.*32 km.h.*sous le vent.*81 %/);
  assert.match(clear,/data-id="5"[^>]+Arbre trop proche.*class="blocked"/);
  assert.doesNotMatch(clear,/disabled/);
  const blocked = campPreviewPanel({...tent,...sites[5]}, sites);
  assert.match(blocked,/data-id="5"[^>]+aria-pressed="true"/);
  assert.match(blocked,/Arbre trop proche.*data-av="camp-confirm"[^>]+disabled/);
  assert.doesNotMatch(blocked,/Récupération|Pente|undefined/);
  assert.match(blocked,/Météo indisponible/);
});

test("bivouac only offers carried shelters, then cancellation and folding", () => {
  const tent = { id:"tente-trek", name:"Tente Trek", kind:"camp", setupS:300, qty:1, slot:"bag" };
  const state = { status:{}, pack:{ handsFree:2, items:[tent] },
    campSites: { "tente-trek": [
      {site:2, direction:"Est", slope:4, ground:"Sol ouvert", wind:"Entrée sous le vent", qualityPct:76},
      {site:3, direction:"Sud-est", error:"Éboulis"},
    ] } };
  const view = () => renderBook("pack",state);
  assert.match(view(), /data-av="camp-preview" data-id="tente-trek"/);
  assert.match(view(), /data-av="pitch" data-id="tente-trek"/);
  assert.match(view(), /value="2".*Est.*4 %.*Sol ouvert.*Entrée sous le vent/s);
  assert.match(view(), /Récupération estimée · 76 %/);
  assert.match(view(), /disabled[^>]*>Sud-est.*Éboulis/s);
  const sites = state.campSites;
  state.campSites = {"tente-trek": [sites["tente-trek"][1]]};
  assert.doesNotMatch(view(), /data-av="pitch"/);
  assert.match(view(), /Éboulis/);
  assert.match(view(), /Examiner en 3D/);
  state.campSites = null;
  assert.doesNotMatch(view(), /data-av="camp-preview"/);
  assert.doesNotMatch(view(), /data-av="pitch"/);
  state.campSites = sites;
  assert.match(view(), /5 min/);
  assert.doesNotMatch(view(), /Transport uniquement/);
  const card = renderBook("pack", state, { selected: tent.id });
  assert.match(card, /role="img" aria-label="Tente Trek"/);
  assert.doesNotMatch(card, /Vue initiale|Tente Trek en 3D/);
  state.here = {guarded:false};
  assert.doesNotMatch(view(), /data-av="pitch"/);
  state.here = null;
  state.waterOrGlacier = true;
  assert.doesNotMatch(view(), /data-av="pitch"/);
  state.waterOrGlacier = false;
  state.pack.items = [{...tent, qty:0, reserve:1, slot:"reserve"}, {id:"duvet-ete",kind:"camp",qty:1,slot:"bag"}];
  assert.doesNotMatch(view(), /data-av="pitch"/);
  state.pack.items = [tent];
  state.status.camp = {id:tent.id, name:tent.name, remaining:65};
  assert.match(nextStep(state.status), /Montage.*00:20/);
  assert.match(view(), /Annuler le montage/);
  assert.doesNotMatch(view(), /data-av="pitch"/);
  state.status.camp.remaining = 0;
  assert.match(nextStep(state.status), /Bivouac/);
  assert.match(view(), /Replier/);
});

const refuge = { name: "La Rencluse", guarded: true };
const vendor = {
  here: refuge,
  journey: { drops: 50 },
  pack: {
    shop: [
      { ...flask, defaultSlot: "hand" },
      { id: "cap", name: "Éclairage léger", kind: "lamp", available: true, price: 90, massG: 32 },
      { id: "shoes", name: "Paire", kind: "shoes", owned: true, available: false, price: 30, massG: 320 },
    ],
    items: [],
    handsFree: 2,
  },
};

test("compact shop renders only the requested panel and refreshes current offers", () => {
  const view = (options = {}, state = vendor) => renderBook("shop", { ...state, journey: { drops: 100 } }, { compact: true, ...options });
  assert.match(view(), /av-grid/);
  assert.doesNotMatch(view(), /av-detail|av-compare|data-model/);
  assert.match(renderBook("shop", vendor), /av-detail/);
  const selection = { selected: "cap", panelOnly: true };
  const panel = view(selection);
  assert.match(panel, /data-item="cap"/);
  assert.match(panel, /av-compare/);
  assert.match(panel, /data-av="pay"/);
  assert.doesNotMatch(panel, /av-grid|av-browse|data-product/);
  assert.doesNotMatch(view(selection, { ...vendor, store: refuge }), /data-av="pay"/);
  assert.doesNotMatch(view({ ...selection, query: "flasque" }), /av-detail/);
  assert.doesNotMatch(view({ panelOnly: true }), /av-grid|av-detail/);
  const stock = vendor.pack.shop.map(item => ({ ...item, owned: true }));
  assert.doesNotMatch(view(selection, { ...vendor, pack: { ...vendor.pack, shop: stock } }), /data-av="pay"/);
});

test("le gardien propose le prêt d’escalade, même quand la boutique est vide", () => {
  const state = { ...vendor, offers: [], status: {}, pack: { items: [], shop: [] } };
  const advice = () => renderBook("advice", state, {});
  assert.match(advice(), /Emprunter le kit gratuitement/);
  for (const id of ["alpinisme", "parapente"]) {
    assert.ok(advice().includes('data-av="practice" data-id="' + id + '"'));
  }
  state.journey = { ...state.journey, schoolKit: true };
  assert.match(advice(), /Annuler la réservation/);
  assert.doesNotMatch(renderBook("shop", state), /school-kit|Initiation/);
  state.here = { guarded: false };
  assert.doesNotMatch(advice(), /school-kit|data-av="practice"/);
});

test("un sac bien rempli présente directement la recherche et la catégorie", () => {
  const items = Array.from({ length: 7 }, (_, index) => ({
    id: "food-" + index, kind: "food", name: "Barre " + index, qty: 1, slot: "bag",
  }));
  const html = renderBook("pack", { ...vendor, pack: { items, storage: [] } }, { section: "pack" });
  assert.match(html, /data-field="query"/);
  assert.match(html, /data-field="category"/);
  assert.doesNotMatch(html, /find-gear/);
});

test("shop searches and sorts all local offers regardless of budget", () => {
  const view = (options) => renderBook("shop", vendor, options);
  assert.match(view(), /Flasque/);
  assert.match(view(), /Éclairage léger/);
  assert.doesNotMatch(view(), /Paire/);
  assert.match(view({ query: "ECLAIRAGE" }), /Éclairage léger/);
  assert.match(view({ query: "ECLAIRAGE", category: "water" }), /Effacer les filtres/);
  assert.doesNotMatch(view({ query: '"><script>' }), /<script>/);
  const byMass = view({ sort: "mass" });
  assert.ok(byMass.indexOf("Éclairage léger") < byMass.indexOf("Flasque"));
  assert.doesNotMatch(byMass, /<details/);
});

test("remote shop, owned items and non-guarded stops never expose payment", () => {
  assert.match(renderBook("shop", vendor), /data-av="pay"[^>]+disabled/);
  assert.doesNotMatch(renderBook("shop", vendor, { selected: "shoes" }), /data-av="pay"/);
  const preview = renderBook("shop", { ...vendor, store: refuge });
  assert.match(preview, /Achat sur place/);
  assert.doesNotMatch(preview, /data-av="pay"|data-av="section"/);
  assert.doesNotMatch(renderBook("shop", { ...vendor, here: null }), /data-av="pay"/);
});

test("split stock keeps use, deposit and withdrawal actions in the correct section", () => {
  const item = { id: "food", name: "Barre", kind: "food", qty: 2, reserve: 1, slot: "bag",
    moves: [{ slot: "reserve" }, { slot: "bag" }, { slot: "hand" }] };
  const state = { here: refuge, pack: { items: [item], handsFree: 2 } };
  const view = section => renderBook("pack", state, { section, selected: item.id });
  assert.match(view("pack"), /Sortir et manger/);
  assert.doesNotMatch(view("pack"), /data-side=/);
  item.qty = 1;
  assert.match(view("pack"), /data-side="left"/);
  assert.match(view("pack"), /data-side="right"/);
  assert.doesNotMatch(view("reserve"), /data-side=/);
  item.qty = 2;
  assert.match(view("pack"), /Déposer dans le coffre/);
  assert.doesNotMatch(view("pack"), /Reprendre une unité|<details/);
  assert.match(view("reserve"), /Reprendre une unité/);
  assert.doesNotMatch(view("reserve"), /Manger|Prendre en main|Déposer/);
  state.here = null;
  assert.match(view("reserve"), /data-av="eat"/);
  assert.doesNotMatch(view("reserve"), /coffre|Reprendre une unité|Déposer/i);
  assert.doesNotMatch(view("pack"), /Déposer|data-av="browse"/);
});

test("gear slots open a specific department and never sell from the trail", () => {
  const state = { here: refuge, pack: { items: [flask], shop: [], handsFree: 1 } };
  const inventory = renderBook("pack", state);
  assert.match(inventory, /data-av="browse"\s+data-id="bags"/);
  assert.doesNotMatch(inventory, /data-av="browse"\s+data-id="water"/);
  assert.match(inventory, /data-av="stow" data-id="salomon-soft-flask-500-42"[^>]*data-zone="left"/);
  assert.match(renderBook("refuge", { ...state, status: {}, journey: {} }), /data-section="reserve"/);
  const trail = renderBook("pack", { ...state, here: null });
  assert.doesNotMatch(trail, /data-av="browse"/);
  assert.doesNotMatch(trail, /Catalogue|Boutique|Coffre|data-av="section"/);
  assert.match(trail, /data-model/);
  const catalogue=renderBook("shop",{...state,here:null,pack:{...state.pack,shop:[flask]}});
  assert.match(catalogue,/Flasque/);
  assert.doesNotMatch(catalogue,/data-av="pay"/);
});

test("Isolation affiche la doudoune ou la polaire portée entre Haut et Veste", () => {
  const top = { kind: "top", id: "base", name: "Maillot", qty: 1, slot: "worn" };
  const jacket = { ...top, id: "shell", kind: "jacket", name: "Veste" };
  const down = { ...top, id: "forclaz-mt100-synthetique-h", kind: "middle", name: "Doudoune MT100" };
  const fleece = { ...down, id: "quechua-mh100-zip-h", name: "Polaire", slot: "bag" };
  const items = [top, fleece, down, jacket];
  const state = { here: refuge, pack: { items, shop: items, handsFree: 2 } };
  const doll = () => renderBook("pack", state).match(/<section[^>]*aria-label="Tenue portée"[^>]*>.*?<\/section>/s)[0];
  assert.deepEqual([...doll().matchAll(/data-equipped="([^"]+)"/g)].map(m => m[1]),
    [top.id, down.id, jacket.id]);
  assert.match(doll(), /data-av="pick"\s+data-id="forclaz-mt100-synthetique-h"/);
  assert.match(doll(), /data-av="focus-gear"\s+data-id="shell"/);
  assert.match(doll(), /data-product="forclaz-mt100-synthetique-h"[^>]*><\/canvas><span>Isolation<\/span>/);
  down.slot = "bag";
  assert.match(doll(), /data-av="browse"\s+data-id="insulation"/);
  assert.match(doll(), /race-pack.svg#insulation/);
  const shop = renderBook("pack", state, { section: "reserve", category: "insulation" }).split('aria-label="Tenue portée"')[0];
  assert.match(shop, /value="insulation" selected>Isolation/);
  assert.match(shop, /data-product="forclaz-mt100-synthetique-h"/);
  assert.match(shop, /data-product="quechua-mh100-zip-h"/);
  assert.doesNotMatch(shop, /data-product="(base|shell)"/);
  state.here = null;
  assert.doesNotMatch(doll(), /data-av="browse"|data-kind="middle"/);
  fleece.slot = "worn";
  assert.match(doll(), /data-av="pick"\s+data-id="quechua-mh100-zip-h"/);
});

test("une veste dans la poche arrière ne remplit pas la case de la veste portée", () => {
  const bag = { id: "sac-rando-20", name: "Sac de randonnée", kind: "bag", slot: "worn", qty: 1 };
  const coat = { id: "kiprun-run-100-vent-h", name: "Coupe-vent", kind: "jacket", slot: "rear", qty: 1 };
  const storage = [{ id: bag.id, kind: "bag", zones: [{ slot: "rear", label: "Poche arrière", ml: 2000 }] }];
  const pack = { items: [coat, bag], storage, capacityMl: 20000, usedMl: 1000 };
  for (const here of [refuge, null]) {
    const html = renderBook("pack", { pack, here });
    assert.match(html, /data-id="kiprun-run-100-vent-h"[^>]*data-zone="rear"[^>]*Poche arrière · Coupe-vent/);
    assert.doesNotMatch(html, /data-equipped="kiprun-run-100-vent-h"/);
    assert.equal(html.includes('data-id="jackets"'), !!here);
  }
});

test("saved kits name each item and do not offer invalid configurations", () => {
  const plan = { name: "<Kit>", items: { [flask.id]: ["hand", 1] }, missing: [], error: "Incompatible" };
  const state = { here: refuge, pack: { items: [flask], handsFree: 1, plans: [plan] } };
  const view = () => renderBook("pack", state, { kit: { name: plan.name } });
  assert.match(view(), /Flasque<\/span><small>En main/);
  assert.match(view(), /&lt;Kit&gt;/);
  assert.doesNotMatch(view(), /data-av="load"/);
  plan.error = null;
  assert.match(view(), /Équipé/);
  assert.doesNotMatch(view(), /data-av="load"/);
  state.pack.items = [{ ...flask, slot: "pocket" }];
  assert.match(view(), /data-av="load"/);
  assert.match(view(), /data-av="kit-update"/);
  const preview = renderBook("pack", state, { kit: { name: plan.name, updating: true } });
  assert.match(preview, /Porte-flasque/);
  assert.match(preview, /data-av="save"/);
  assert.doesNotMatch(preview, /data-av="load"|id="av-config"/);
});

test("un kit équipé reste reconnu quand l’accès aux poches change de priorité", () => {
  const fruit = { id: "fruit", name: "Purée", kind: "food", slot: "shortleft", qty: 3,
    portions: [{ slot: "shortleft", qty: 1 }, { slot: "bag", qty: 2 }] };
  const plan = { name: "Sortie", items: { fruit: ["bag", 3, [["shortleft", 1]]] }, missing: [] };
  const state = { here: refuge, pack: { items: [fruit], handsFree: 2, plans: [plan] } };
  const view = () => renderBook("pack", state, { kit: { name: plan.name } });
  assert.match(view(), /Équipé/);
  assert.doesNotMatch(view(), /data-av="load"/);
  plan.items.fruit = ["bag", 3, [["shortleft", 2]]];
  assert.match(view(), /data-av="load"/);
  plan.items.fruit = ["bag", 3, [["shortright", 1]]];
  assert.match(view(), /data-av="load"/);
});

test("item details restore truncated product names and support search by the omitted words", () => {
  const product = { id: "icebreaker-merino-200-oasis-ls-crew-homme-m", name: "Icebreaker Merino 200 Oasis Long Sleeve…",
    kind: "top", massG: 217, qty: 1, slot: "worn" };
  const state = { pack: { items: [product], handsFree: 2 } };
  const html = renderBook("pack", state, { query: "crew", selected: product.id });
  assert.match(html, /Long Sleeve Crew · homme, taille M/);
  assert.match(html, /data-selected/);
});

test("comparison omits unchanged load and an amount already shown at checkout", () => {
  const trial = { before: { g: 100 }, after: { g: 100 } };
  assert.equal(comparison(trial, null), "");
  assert.match(comparison(trial, 20), /20 gouttes/);
});

test("a pitched or assembling camp offers the 3D view, including during sleep", () => {
  const camp = {id:"tarp-rando", name:"Tarp Rando", remaining:120};
  const state = {status:{}, pack:{items:[],handsFree:2}};
  const view = () => renderBook("pack",state);
  const control = /data-av="camp-view"[^>]*>Voir le bivouac en 3D/;
  assert.doesNotMatch(view(),control);
  state.status.camp = camp;
  assert.match(view(),control);
  camp.remaining = 0;
  assert.match(view(),control);
  state.status.rest = {kind:"sleep",remaining:85};
  assert.match(view(),control);
});

test("camp rest follows movement, shows the current stage and keeps folding available", () => {
  const camp = {id:"tarp-leger",name:"Tarp léger",remaining:0};
  const options = {stage:2,sleepWalkS:1800,napWalkS:300};
  const state = {status:{camp},pack:{items:[],handsFree:2},campRest:options};
  const view = () => renderBook("pack",state);
  assert.match(view(), /Étape 2/);
  assert.match(view(), /30 min de marche avant la prochaine nuit/);
  assert.match(view(), /5 min de marche avant la sieste/);
  assert.doesNotMatch(view(), /data-av="camp-(sleep|nap)"/);
  assert.match(view(), /data-av="fold"/);
  options.napWalkS = 0;
  options.sleepWalkS = 1;
  assert.match(view(), /1 min de marche/);
  assert.match(view(), /data-av="camp-nap" data-id="tarp-leger"/);
  state.status.rest = {kind:"nap",remaining:18};
  assert.match(view(), /Sieste en cours/);
  assert.match(view(), /data-av="wake"[^>]*>Se réveiller/);
  assert.doesNotMatch(view(), /data-av="camp-(dream|inside)"/);
  assert.match(nextStep(state.status), /Sieste.*00:18/);
  assert.doesNotMatch(view(), /data-av="(camp-sleep|camp-nap|fold)"/);
  state.status.rest = null;
  options.napWalkS = null;
  options.sleepWalkS = 0;
  assert.match(view(), /Sieste déjà prise/);
  assert.doesNotMatch(view(), /data-av="camp-nap"/);
  assert.match(view(), /data-av="camp-sleep"/);
});

test("sleep at camp shows a private estimate, countdown and the recorded outcome", () => {
  const camp = {id:"tente-trek", name:"Tente Trek", remaining:1};
  const night = {shelter:camp.name,duvet:"Duvet Été",pad:null,qualityPct:62,weatherMissing:true};
  const state = {status:{camp},pack:{items:[],handsFree:2},night};
  const view = () => renderBook("pack",state);
  assert.doesNotMatch(view(),/data-av="camp-sleep"/);
  camp.remaining = 0;
  assert.match(view(),/data-av="camp-sleep" data-id="tente-trek"/);
  assert.match(view(),/Duvet Été/);
  assert.match(view(), /fermer le jeu.*Dormir 8 h · ≈ 2 h 28 min en temps réel/s);
  assert.match(view(),/Sans matelas/);
  assert.match(view(),/62 %/);
  assert.match(view(),/Météo indisponible/);
  assert.doesNotMatch(view(),/Effet du site/);
  night.site = {direction:"Nord",slope:10,ground:"Forêt",wind:"Entrée sous le vent",deltaPoints:3};
  assert.match(view(),/Nord · Forêt · Pente 10 %/);
  assert.match(view(),/Effet du site.*\+3 points/s);
  night.site.wind = "Vent variable";
  night.site.deltaPoints = -1;
  state.status.rest = {kind:"sleep",remaining:85};
  assert.match(nextStep(state.status),/Sommeil.*01:25/);
  assert.match(view(), /data-av="wake"[^>]*>Se réveiller/);
  assert.match(view(), /data-av="camp-dream"[^>]*>Rêver/);
  assert.match(view(), /data-av="camp-inside"[^>]*>Sous la toile/);
  assert.doesNotMatch(view(),/data-av="(camp-sleep|fold)"/);
  const html = renderBook("report",{journey:{},history:[{at:1780000000,cause:"Sommeil en bivouac",camp:night}]});
  assert.match(html,/Duvet Été/);
  assert.match(html,/62 %/);
  assert.match(html,/Vent variable/);
  assert.match(html,/Effet du site.*-1 point\b/s);
});

test("la cuisine affiche le coût réel et la progression, sans proposer deux cuissons", () => {
  const camp = {id:"tarp-rando", name:"Tarp Rando", remaining:1};
  const kitchen = {stove:"Réchaud compact",gasG:92,costG:8,igniter:"Briquet",ignitions:99,
    meals:[{id:"ration-soupe",name:"Soupe de lentilles",qty:2,seconds:120,carbsG:30}]};
  const state = {status:{camp},pack:{items:[],handsFree:2,kitchen}};
  const view = () => renderBook("pack",state);
  assert.doesNotMatch(view(),/data-av="cook"/);
  camp.remaining = 0;
  assert.match(view(),/data-av="cook" data-id="ration-soupe"/);
  for (const label of ["Briquet","92 g","8 g","Soupe de lentilles","30 g","00:37"]) assert.ok(view().includes(label),label);
  kitchen.error = "Pas assez de gaz.";
  assert.match(view(),/Pas assez de gaz/);
  assert.doesNotMatch(view(),/data-av="cook"/);
  camp.cooking = {name:"Soupe de lentilles",remaining:65};
  assert.match(nextStep(state.status),/Cuisson.*00:20/);
  assert.match(view(),/Cuisson.*Soupe de lentilles/);
  assert.doesNotMatch(view(),/data-av="(cook|fold|camp-sleep)"/);
  assert.match(view(),/data-av="camp-view"/);
});

test("au refuge, la tenue mène aux kits, au coffre et à la boutique sans deuxième barre d’onglets", () => {
  const state = { ...vendor, pack: { ...vendor.pack, items: [flask] } };
  const links = { pack: ["reserve", "shop"], reserve: ["pack", "shop"], shop: ["pack", "reserve"] };
  for (const [section, destinations] of Object.entries(links)) {
    const html = renderBook(section === "shop" ? "shop" : "pack", state, { section });
    assert.doesNotMatch(html, /av-material-tabs|av-storage-tabs/);
    assert.deepEqual([...html.matchAll(/data-av="section"\s+data-id="([^"]+)"/g)].map(m => m[1]), destinations);
    if (section === "pack") assert.match(html, /Sur moi.*Mes kits.*Coffre.*Boutique/s);
    else assert.match(html, /data-av="section" data-id="pack"[^>]*>‹ Sur moi/);
    assert.equal(html.includes('data-av="kits"'), section === "pack");
    assert.doesNotMatch(html, /data-id="plans"|Réserve|Inventaire/);
  }
  const create = renderBook("pack", state, { kit: { name: "" } });
  assert.match(create, /id="av-config"/);
  assert.match(create, /data-av="save"/);
  assert.match(create, /data-av="kit-cancel"/);
  assert.doesNotMatch(create, /data-av="section"/);
});

test("field pack ignores stale kit edits on the trail and at unguarded huts", () => {
  const plan = { name: "Rando", items: { [flask.id]: ["hand", 1] }, missing: [], massG: 42 };
  const storage = [{ kind: "bag", id: "sac", zones: [{ slot: "pocket", label: "Bretelle gauche", ml: 500 }] }];
  const pack = { items: [{ ...flask, slot: "pocket" }], storage, plans: [plan], handsFree: 2 };
  for (const here of [null, { guarded: false }]) {
    const html = renderBook("pack", { here, pack }, { kit: { name: plan.name, updating: true } });
    assert.match(html, /Hydratation.*data-zone="pocket"[^>]*Bretelle gauche · Flasque/s);
    assert.doesNotMatch(html, /Mes kits|Rando|coffre|catalogue|boutique/i);
    assert.doesNotMatch(html, /data-av="(kit-update|save|load|kit-new)"|av-config/);
  }
});

test("un achat livré dans le coffre conserve le risque de glissade", () => {
  const risk = { atM: 90, surface: "neige fraîche" };
  const current = { gear: { crampons: true, items: [], risk } };
  function forecast(worn) {
    const item = { kind: "crampons", slot: worn ? "worn" : "reserve", qty: +worn, reserve: +!worn };
    const planned = { gear: { crampons: true, items: [item], risk: worn ? null : risk } };
    return comparison({ before: {}, after: {}, route: { metres: 800, current, planned } });
  }
  assert.match(forecast(false), /Risque de glissade.*Matériel prévu.*À reprendre dans le coffre/s);
  assert.doesNotMatch(forecast(false), /Aucun blocage détecté/);
  assert.match(forecast(true), /Aucun blocage détecté.*Matériel prévu.*Chaussés/s);
});

test("le feu du bivouac est indépendant de la lanterne et suit le montage, la météo et le sommeil", () => {
  const camp = {id:"tarp-rando", name:"Tarp Rando", remaining:1};
  const status = {camp, campFire:"building"};
  const view = () => renderBook("pack", {status, pack:{items:[], handsFree:2}});
  assert.doesNotMatch(view(), /data-av="camp-fire"/);
  camp.remaining = 0;
  status.campFire = "lit";
  assert.match(view(), /data-av="camp-fire"[^>]*>Éteindre le feu/);
  status.campFire = "weather";
  assert.match(view(), /pluie/);
  assert.doesNotMatch(view(), /data-av="camp-fire"/);
  status.campFire = "ground";
  assert.match(view(), /terrain plat/);
  assert.doesNotMatch(view(), /data-av="camp-fire"/);
  status.campFire = "off";
  assert.match(view(), /data-av="camp-fire"[^>]*>Allumer le feu/);
  status.rest = {kind:"sleep",remaining:85};
  assert.doesNotMatch(view(), /data-av="camp-fire"/);
});

test("les commandes de lanterne suivent le sac, la charge et le montage", () => {
  const camp = {id:"tarp-rando", name:"Tarp Rando", remaining:1};
  const item = {id:"lanterne-poche",name:"Lanterne de poche",kind:"camp",slot:"bag",
    lanternS:28800,remainingS:28800,qty:1,chargePct:100,massG:85};
  const state = {status:{camp},pack:{items:[item],handsFree:2}};
  const view = () => renderBook("pack",state);
  assert.doesNotMatch(view(),/data-av="lantern-on"/);
  camp.remaining = 0;
  assert.match(view(),/data-av="lantern-on" data-id="lanterne-poche"/);
  assert.match(view(),/8 h/);
  camp.lantern = {id:item.id,remaining:2550};
  assert.match(packStatus(state.status), /Lanterne · 42 min de jeu/);
  assert.match(view(),/data-av="lantern-off"/);
  assert.doesNotMatch(view(),/data-av="lantern-on"/);
  delete camp.lantern;
  item.remainingS = 0;
  assert.match(view(),/déchargée/i);
  const card = () => renderBook("pack", state, {selected:item.id});
  assert.doesNotMatch(card(),/Transport uniquement|data-av="lantern-charge"/);
  state.here = {guarded:true};
  state.status.camp = null;
  assert.match(card(),/data-av="lantern-charge"/);
  item.remainingS = item.lanternS;
  assert.doesNotMatch(card(),/data-av="lantern-charge"/);
  state.status.camp = camp;
  state.here = null;
  item.remainingS = 0;
  assert.doesNotMatch(view(),/data-av="lantern-on"/);
  item.qty = 0;
  item.slot = "reserve";
  item.remainingS = 5000;
  assert.doesNotMatch(view(),/data-av="lantern-on"/);
});

test("l’approche du refuge propose le GPS puis l’entrée au seuil", () => {
  const door = { distance: 19, ready: false };
  assert.equal(nextStep({ door }, null), "Vers la porte · 19 m");
  assert.equal(nextStep({ door }, 12), "");
  assert.equal(nextStep({ door }, 12, "À vue"), "Vers la porte · 19 m");
  door.ready = true;
  assert.equal(nextStep({ door }, 1), "Entrer au refuge");
  assert.match(nextStep({ door, busy: 65 }, null), /Équipement/);
  assert.match(nextStep({ door, incident: { title: "Froid" } }, null), /Imprévu/);
});

test("la cuisine, le banc et le dortoir ouvrent les actions de refuge sans démarrage automatique", () => {
  const s = { journey: { drops: 50 }, here: { guarded: true }, pack: { items: [], shop: [], sipMl: 150 } };
  assert.match(renderBook("kitchen", s), /data-av="cup"/);
  assert.doesNotMatch(renderBook("kitchen", s), /data-av="sleep"/);
  assert.match(renderBook("bench", s), /data-av="nap"/);
  assert.doesNotMatch(renderBook("bench", s), /data-av="sleep"/);
  assert.match(renderBook("dorm", s), /data-av="sleep"/);
  assert.doesNotMatch(renderBook("dorm", s), /data-av="nap"/);
});


test("le menu facture uniquement le plat confirmé et distingue le prix des glucides", () => {
  const soup = { id: "soupe", kind: "meal", name: "Soupe", price: 15, carbsG: 25, available: true };
  const shop = [
    { ...soup, id: "menu", price: 40, name: "Menu" }, soup,
    { ...soup, id: "repas-chaud", price: 30, name: "Plat <chaud>", carbsG: 60 },
    { ...soup, id: "gel", kind: "food" },
  ];
  const s = { here: { guarded: true, meal: true }, pack: { items: [], shop }, journey: { drops: 35 } };
  const render = meal => renderBook("kitchen", s, { meal });
  assert.match(render(), /data-av="serve" data-id="soupe"/);
  const chosen = render("repas-chaud");
  assert.match(chosen, /data-av="serve" data-id="repas-chaud"[^>]*>Manger sur place · 30 gouttes/);
  assert.match(chosen, /60 g de glucides/);
  assert.match(chosen, /Manque 5 gouttes/);
  assert.doesNotMatch(chosen, /<chaud>|data-product="gel"/);
  assert.match(render(""), /data-av="serve" data-id="" disabled/);
  shop[2].available = false;
  assert.doesNotMatch(render("repas-chaud"), /repas-chaud/);
  s.pack.busyS = 5;
  assert.match(render(), /data-gear-time/);
  assert.doesNotMatch(render(), /data-av="serve"/);
  assert.match(render(), /data-av="cup"[^>]*disabled/);
});

test("le dortoir utilise la forme du HUD, la sieste montre la fatigue mentale", () => {
  const frame = {
    current: { legs: 452, arms: 890, cardio: 790, mental: 640, carbs: 532 },
    balanceMl: -220, absorbingMl: 125, digestingG: 28,
  };
  assert.deepEqual(serviceReadings(frame, "dorm"), {
    condition: "45 %", carbs: "53 %", water: "−220 ml", pending: "28 g à digérer", absorbing: "125 ml à absorber",
    nap: "Fatigue mentale de 36 % à environ 18 %.",
  });
  assert.equal(serviceReadings(frame, "bench").condition, "36 %");
  assert.equal(serviceReadings({ ...frame, balanceMl: 34 }, "kitchen").water, "+34 ml");
  assert.deepEqual(serviceReadings(null, "kitchen"), {});
});

test("au dortoir, le tarif est fixe et les deux formules restent visibles", () => {
  const dorm = (drops, meal = true) => renderBook("dorm", {
    here: { guarded: true, meal }, journey: { drops }, pack: {}, distance: 0, ascent: 0,
  }, { sleepHours: 5 });
  const low = dorm(10, false);
  assert.match(low, /id="sleep-hours"[^>]*disabled/);
  assert.match(low, /data-av="sleep"[^>]*disabled[^>]*>Dormir · 50 gouttes<.*Il te manque 40 gouttes/s);
  assert.match(low, /data-av="half-board"[^>]*disabled[^>]*>Demi-pension · 100 gouttes<.*Service chaud fermé/s);
  assert.doesNotMatch(low, /90 gouttes/);
  const night = dorm(50);
  assert.doesNotMatch(night, /(?:id="sleep-hours"|data-av="sleep")[^>]*disabled/);
  assert.match(night, /id="sleep-hours"[^>]*value="5"/);
  assert.match(night, /data-av="half-board"[^>]*disabled.*Il te manque 50 gouttes/s);
  assert.match(dorm(99), /Il te manque 1 goutte</);
  assert.doesNotMatch(dorm(100), /disabled|Il te manque/);
});

test("le carnet oriente vers les pièces et le sommeil reste explicite", () => {
  const s = { journey: { drops: 100 }, here: { guarded: true, name: "Refuge" }, pack: {}, distance: 620, ascent: 110 };
  const hub = renderBook("refuge", s);
  assert.match(hub, /data-av="kitchen"/);
  assert.match(hub, /data-av="dorm"/);
  assert.doesNotMatch(hub, /data-av="(serve|cup|sleep|nap)"/);
  assert.match(renderBook("dorm", s), /620 m · D\+ 110 m/);
  const dorm = renderBook("dorm", s);
  assert.doesNotMatch(dorm, /Terminer la sortie/);
  assert.match(dorm, />Dormir · 50 gouttes</);
  const paused = { ...s, status: { recording: { paused: true } } };
  assert.match(renderBook("dorm", paused), /Terminer la sortie et dormir/);
  assert.match(renderBook("bench", paused), /Ta sortie reste en pause/);
  assert.match(renderBook("bench", { ...s, status: { recording: { paused: false } } }), /Ta sortie continue/);
  assert.doesNotMatch(renderBook("bench", s), /Ta sortie continue/);
  assert.match(dorm, /type="range" min="4" max="8" step="1" value="8"/);
  assert.match(dorm, /8 h · ≈ 2 h 28 min en temps réel/);
  assert.doesNotMatch(dorm, /cuisine|kitchen/i);
  assert.match(dorm, /data-av="half-board"[^>]*disabled[^>]*>.*Service chaud fermé/s);
  s.here.meal = true;
  assert.doesNotMatch(renderBook("dorm", s), /data-av="half-board"[^>]*disabled/);
  s.journey.drops = 0;
  assert.match(renderBook("dorm", s), /data-av="sleep"[^>]*disabled.*data-av="half-board"[^>]*disabled/s);
  s.here.guarded = false;
  assert.match(renderBook("dorm", s), />Dormir · Gratuit</);
  assert.doesNotMatch(renderBook("dorm", s), /disabled|data-av="half-board"/);
  s.here.guarded = true;
  assert.match(renderBook("bench", s), /Sieste de 20 min · ≈ 6 min en temps réel.*Faire une sieste/s);
  s.status = { rest: { kind: "nap", remaining: 12.5 } };
  assert.doesNotMatch(renderBook("dorm", s), /data-av="sleep"|sleep-hours/);
  assert.match(renderBook("bench", s), /00:13.*data-av="wake"/s);
  s.status.rest = { kind: "recovery", remaining: 12.5 };
  assert.doesNotMatch(renderBook("dorm", s), /data-av="wake"/);
  s.status.rest = { kind: "sleep", remaining: 8862 };
  s.here.guarded = false;
  for (const view of ["dorm", "kitchen", "bench"])
    assert.doesNotMatch(renderBook(view, s), /data-av="(?!wake")/);
  assert.match(renderBook("dorm", s), /02:27:42.*data-av="wake"/s);
});

test("à court de gouttes et à 0 % de fatigue mentale, le dortoir propose encore le banc gratuit", () => {
  const s = {
    here: { guarded: true, meal: true }, pack: {}, journey: { drops: 0 },
    fatigue: { mental: 0 }, status: { recording: { paused: false } },
  };
  const dorm = renderBook("dorm", s);
  assert.match(dorm, /data-av="bench"[^>]*class="av-primary"[^>]*>Voir la sieste gratuite/);
  assert.match(dorm, /aucun gain mental attendu.*Ta sortie continue.*ta sortie se termine.*data-av="sleep"[^>]*disabled/s);
  const bench = renderBook("bench", s);
  assert.match(bench, /fermer le jeu.*récupération acquise.*data-av="nap"[^>]*>Faire une sieste · Gratuit/s);
  assert.doesNotMatch(bench, /data-av="nap"[^>]*disabled|data-av="sleep"/);
  assert.match(bench, /4 à 8 h.*Dortoir · 50 gouttes.*Demi-pension · 100 gouttes.*Petit-déjeuner servi si tu dors jusqu’au réveil prévu.*data-av="dorm"/s);
  s.here.meal = false;
  assert.match(renderBook("bench", s), /Service chaud fermé/);
  s.journey.guide = true;
  assert.match(renderBook("bench", s), /Dortoir · Gratuit.*Demi-pension · Offerte/s);
  assert.doesNotMatch(renderBook("bench", s), /Il te manque/);
  s.status.rest = { kind: "nap", remaining: 15 };
  for (const view of ["dorm", "bench"])
    assert.doesNotMatch(renderBook(view, s), /data-av="(nap|sleep|half-board|bench|dorm)"/);
});

test("le journal reste accessible avant le départ sans changer le nombre de visites", () => {
  const state = {
    avatar: person, journey: { stamps: [], distanceM: 0, ascentM: 0, earned: 0, rewards: { firstHut: 30 } },
    pack: { waterMl: 0, massG: 0 }, status: { mapped: false, gps: false, goal: {} },
    places: [{ id: "col:1", kind: "col", name: "Port", xy: [500, 300] }],
    track: { cells: [0] }, tracks: [], grid: { width: 10, height: 10 },
  };
  assert.match(renderBook("book", state), /data-av="outings"/);
  assert.doesNotMatch(renderBook("map", state), /<canvas/);
  const daily = { ...state, dailyRoute: { name: "Vénasque" } };
  assert.match(renderBook("map", daily), /Voir sur la carte/);
  assert.match(renderBook("book", daily), /data-av="outings"/);
  assert.match(renderBook("start", state), /data-av="approach"/);
  assert.match(renderBook("start", state), /tampon rapporte 30 gouttes/);
  state.status.mapped = true;
  assert.match(renderBook("book", state), /data-av="outings"/);
  assert.match(renderBook("map", state), /Rechercher un lieu/);
  assert.match(searchPlaces(state, "Port"), /data-av="bearing"/);
  state.status.gps = true;
  assert.match(searchPlaces(state, "Port"), /data-av="route"/);
  assert.equal(territory(state).percent, 1);
});

test("la mini-carte suit le cap de la caméra", () => {
  const north = relativePoint([100, 100], 0);
  assert.deepEqual(north(140, 180), [10, -20]);
  const east = relativePoint([100, 100], 90);
  assert.ok(Math.abs(east(140, 100)[0]) < 1e-10);
  assert.equal(east(140, 100)[1], -10);
  assert.equal(east(100, 140)[0], -10);
});

test("la détresse prime sur les autres actions et annonce les pertes avant le délai", () => {
  const status = { incident: { title: "Chute" }, distress: { cause: "chute", remaining: 12.2 } };
  const journey = { destination: { name: "La Rencluse" }, earned: 120, rescueCost: 24 };
  assert.equal(nextStep(status), "Secours · 00:13");
  const html = renderBook("rescue", { status, journey });
  assert.match(html, /chute.*00:13.*La Rencluse.*24.*Appeler les secours/s);
  assert.match(html, /zéro goutte.*contenants vides.*gardes ton matériel/s);
  assert.doesNotMatch(html, /Annuler/);
  assert.match(renderBook("rescue", { status: {}, journey }), /Annuler/);
  status.incident.kind = "fall";
  const kit = qty => renderBook("rescue", { status, journey, pack: { items: [{ id: "trousse", qty }] } });
  assert.doesNotMatch(kit(0), /data-first-aid/);
  assert.doesNotMatch(kit(1), /data-first-aid/);
  assert.match(kit(1), /repartir immédiatement/);
});

test("la boutique permet de filtrer les shorts sans les confondre avec les hauts", () => {
  const shorts = { kind: "shorts", id: "short-trail", name: "Short de trail léger", massG: 90, price: 50, available: true };
  const page = storeRows({ pack: { shop: [flask, shorts] } }, "shorts");
  assert.match(page, /<select [^>]*data-field="category"[^>]*class="rh-compact"/);
  assert.match(page, /<select [^>]*data-field="sort"[^>]*class="rh-compact"/);
  assert.match(page, /value="shorts" selected>Shorts/);
  assert.match(page, /data-product="short-trail"/);
  assert.doesNotMatch(page, /data-product="salomon-soft-flask/);
});

test("le coffre ouvre les fiches verrouillées mais réserve le retrait aux objets disponibles", () => {
  const item = { ...flask, price: 0, available: false, requirement: "Premier lac", unlocked: false };
  const pack = { shop: [item], items: [] };
  const chest = () => renderBook("pack", { here: refuge, pack }, { section: "reserve", selected: item.id });
  assert.doesNotMatch(storeRows({ pack }), /Premier lac|data-av="pay"/);
  assert.match(chest(), /data-locked="true"[^>]*data-av="pick"/);
  assert.match(chest(), /av-detail.*Succès à obtenir.*Premier lac.*av-compare/s);
  assert.doesNotMatch(chest(), /data-locked="true"[^>]*disabled|data-av="(pay|move|manage)"|data-stored/);
  Object.assign(item, { verified: true, available: true });
  assert.match(chest(), /À valider en suivi vérifié/);
  assert.doesNotMatch(chest(), /data-av="pay"/);
  Object.assign(item, { unlocked: true, seller: "Vénasque" });
  assert.match(chest(), /Exclusivité · Vénasque/);
  assert.doesNotMatch(chest(), /data-av="pay"/);
  delete item.seller;
  item.available = false;
  assert.doesNotMatch(chest(), /data-av="pay"/);
  Object.assign(item, { available: true, unlocked: true });
  assert.match(chest(), /Retirer gratuitement/);
  assert.doesNotMatch(storeRows({ pack }), /Flasque|Retirer gratuitement/);
  const outside = renderBook("pack", { here: null, pack }, { section: "reserve", selected: item.id });
  assert.doesNotMatch(outside, /data-av="pay"/);
});

test("le coffre filtre les outils compatibles et reconnaît les noms courants et les alias du catalogue", () => {
  const shop = [
    { id: "simond-makalu-12-semi-auto", kind: "crampons", name: "Makalu", unlocked: false, requirement: "3 km" },
    { id: "petzl-leopard-flexlock", kind: "crampons", name: "Leopard", available: true },
    { id: "petzl-gully-45-panne", kind: "axe", name: "Gully", available: true },
    { id: "frontale-compacte", kind: "lamp", name: "Compacte", available: true },
  ];
  const state = { here: refuge, pack: { items: [], shop } };
  const chest = options => renderBook("pack", state, { section: "reserve", ...options });
  const selected = { category: "crampons", compatibleTools: [shop[0].id, shop[2].id] };
  assert.match(chest(selected), /data-field="category"[^>]*class="rh-compact"/);
  assert.doesNotMatch(chest(selected), /data-field="sort"/);
  assert.match(chest(selected), /Crampons adaptés au trajet.*Makalu.*3 km/s);
  assert.doesNotMatch(chest(selected), /Leopard|Gully|Compacte/);
  assert.match(chest({ category: "", compatibleTools: selected.compatibleTools }), /Leopard/);
  assert.match(chest({ query: "crampons DÉCATHLON" }), /Makalu/);
  assert.match(chest({ query: "piolet" }), /Gully/);
  assert.match(chest({ query: "frontale" }), /Compacte/);
  assert.match(chest({ query: "éclairage nuit" }), /Compacte/);
});

function itineraryFixture() {
  const places = ["Départ", "Col <Est>", "Lac", "Refuge"].map((name, i) => ({
    name, kind: "repère", id: String(i), here: i === 0,
  }));
  return {
    status: { size: 1 }, pack: { items: [{ id: "tarp", qty: 1, name: "Tarp" }], massG: 2000 },
    stages: { places, ids: ["1", "2", "3"], limit: 7 },
    autonomy: {
      shelters: ["tarp"], capacityMl: 1000, supplies: { waterMl: 900, carbsG: 100 },
      cooking: { meals: 2, portions: 2, ignitions: 2, gasG: 20, gasMeals: 2 },
    },
  };
}

test("les choix d’étapes autorisent le retour sans doublon consécutif", () => {
  const s = itineraryFixture();
  const selectors = () => [...renderBook("autonomy", s).matchAll(/<select data-stage="\d+"[^>]*>(.*?)<\/select>/gs)].map(m => m[1]);
  const [a, b, c] = selectors();
  assert.doesNotMatch(a, /Départ/);
  assert.match(a, /Col &lt;Est&gt;/);
  assert.match(b, /Départ/);
  assert.doesNotMatch(b, /Col/);
  assert.doesNotMatch(c, /Lac/);
  s.stages.ids = ["1", ""];
  assert.match(renderBook("autonomy", s), /data-av="stage-estimate"[^>]+disabled/);
  s.stages.ids = ["1","2","1","2","1","2","1"];
  assert.doesNotMatch(renderBook("autonomy", s), /data-av="stage-add"/);
  s.stages.places = [];
  assert.doesNotMatch(renderBook("autonomy", s), /data-av="stage-estimate"/);
});

test("les réglages de nuit sont visibles directement sous chaque arrivée intermédiaire", () => {
  const { stages, ...state } = itineraryFixture();
  stages.places[2].guarded = true;
  stages.rates = { sleep: 50, "half-board": 100 };
  const render = () => renderBook("autonomy", { ...state, stages });
  const draft = render();
  assert.doesNotMatch(draft, /<details|<summary/);
  assert.equal(draft.match(/class="av-overnight"/g).length, 2);
  assert.match(draft, /data-overnight="0"[^]*?Bivouac[^]*?data-meals="0"[^]*?data-light="0"/);
  assert.match(draft, /data-overnight="1"[^]*?data-night="1"[^]*?data-meals="1"[^]*?data-light="1"/);
  assert.doesNotMatch(draft, /data-night="0"|data-light="2"|data-hours=/);
  stages.camps = [{ meals: "both", light: "hour" }];
  stages.stays = [null, { service: "half-board", hours: 5 }];
  const edited = render();
  assert.match(edited, /value="both" selected>Dîner et petit-déjeuner/);
  assert.match(edited, /value="hour" selected>1 h/);
  assert.match(edited, /value="half-board" selected>Demi-pension · 100 gouttes/);
  assert.match(edited, /data-hours="1".*value="5" selected>5 h/);
  assert.doesNotMatch(edited, /data-meals="1"|data-light="1"/);
  stages.ids = ["", "2"];
  stages.stays = [];
  assert.doesNotMatch(render(), /av-overnight/);
});

function dinnerBudget(served = true) {
  return {
    options: { meals: "dinner", light: "off" },
    usage: {
      dinner: served ? { served: "Soupe de lentilles" } : { missing: "Aucune ration pour le dîner." },
      breakfast: null, lantern: null, dinnersLeft: 0, breakfastsLeft: 0,
      gasUsedG: served ? 8 : 0, gasLeftG: 4, ignitionsLeft: 0,
    },
  };
}

test("les choix par bivouac suivent les cuissons possibles, la batterie et les prévisions enregistrées", () => {
  const s = itineraryFixture();
  const options = { meals: "both", light: "hour" };
  s.stages.camps = [{ meals: "none", light: "off" }, options];
  s.autonomy.cooking = { costG: 8, gasG: 12, ignitions: 1, meals: 1 };
  s.autonomy.duvet = s.autonomy.pad = true;
  const form = { glycogenG: 270, balanceMl: -100, legsPct: 20 };
  const skipped = { options: s.stages.camps[0], usage: { ...dinnerBudget().usage, dinner: null, gasUsedG: 0 } };
  const budget = { options, usage: { ...dinnerBudget().usage,
    breakfast: { missing: "Pas assez de gaz." }, breakfastsLeft: 1,
    lantern: { name: "Poche <test>", usedS: 1800, needS: 3600, leftS: 0 } } };
  s.stages.result = [skipped, budget, null].map((campBudget, i) => ({
    name: "Camp " + i, metres: 1000, seconds: 100, up: 100, access: {},
    supplies: { arrival: form, morning: i < 2 ? form : null, startMassG: 2000, fills: [], skipped: [], campBudget },
  }));
  const render = () => renderBook("autonomy", s);
  const html = render();
  assert.equal(html.match(/data-meals=/g).length, 2);
  assert.equal(html.match(/data-light=/g).length, 2);
  assert.match(html, /value="both" selected>Dîner et petit-déjeuner/);
  assert.match(html, /value="hour" selected>1 h/);
  assert.match(html, /Repas chauds au bivouac.*1 \/ 2.*Gaz nécessaire.*16 g.*Gaz à ajouter.*4 g.*Allumages à ajouter.*1/);
  assert.match(html, /Manque dès l’étape 2.*<h3>2\. Camp 1/);
  assert.match(html, /Petit-déjeuner.*Pas assez de gaz.*Petits-déjeuners 1/);
  assert.match(html, /Poche &lt;test&gt;.*Déchargée.*Éclairage manquant.*30 min/);
  assert.doesNotMatch(html, /NaN|undefined/);
  budget.usage.breakfast = { served: "Café et tartines" };
  s.autonomy.cooking.gasG = 16;
  s.autonomy.cooking.ignitions = 2;
  assert.match(render(), /Manque dès l’étape 2.*Après le petit-déjeuner/);
  budget.options.light = "overnight";
  budget.usage.lantern.needS = 630;
  budget.usage.lantern.usedS = 600;
  assert.match(render(), /Éclairage prévu.*10 min 30 s de jeu.*Éclairage manquant.*30 s de jeu/);
  delete s.stages.result;
  const planned = { metres: 1000, up: 100, seconds: 100, form };
  s.stages.saved = { plan: { ids: s.stages.ids, completed: 0, comparisons: [{ planned, campBudget: budget }] },
    names: ["Camp", "Lac", "Col"] };
  assert.match(render(), /Bivouac à revoir.*Café et tartines.*Éclairage manquant/);
});

test("une nuit au refuge gardé réserve le repas et le couchage au bivouac suivant", () => {
  const s = itineraryFixture();
  s.stages.places[3].guarded = true;
  s.stages.ids = ["3", "2", "3"];
  s.stages.stays = [{ service: "sleep", hours: 8 }, null, null];
  s.stages.rates = { sleep: 50, "half-board": 100 };
  s.autonomy.cooking.meals = 1;
  s.autonomy.shelters = [];
  s.autonomy.comfortC = 5;
  const form = { glycogenG: 200, balanceMl: 0, legsPct: 0 };
  s.stages.result = s.stages.ids.map((id, i) => ({
    name: s.stages.places[id].name, metres: 2500, up: 300, seconds: 900, temperature: -1,
    access: {}, supplies: { needMl: 100, leftMl: 900, needG: 20, leftG: 80, fills: [], skipped: [],
      startMassG: 3500, arrival: form, campBudget: i === 1 ? dinnerBudget() : null, refuge: i === 0, morning: i === 0 ? form : null },
  }));
  const html = renderBook("autonomy", s);
  assert.equal(html.match(/data-night=/g).length, 1);
  assert.equal(html.match(/data-meals=/g).length, 1);
  assert.match(html, /data-light="1"/);
  assert.match(html, /Nuit après l’étape 1.*value="sleep" selected/);
  assert.match(html, /Repas chauds au bivouac.*1 \/ 1/);
  assert.match(html, /Nuit en refuge.*Au réveil/);
  assert.doesNotMatch(html, /Repas chaud manquant|NaN|undefined/);
  for (const warning of ["Abri absent", "Couchage incomplet", "Confort du duvet"]) {
    assert.equal(html.split(warning).length, 2);
  }
  s.autonomy.cooking.meals = 0;
  s.stages.result[1].supplies.campBudget = dinnerBudget(false);
  assert.match(renderBook("autonomy", s), /Manque dès l’étape 2/);
  s.stages.result.splice(1, 1);
  const hut = renderBook("autonomy", s);
  assert.doesNotMatch(hut, /Repas chauds au bivouac|Repas chaud manquant|Couchage incomplet|Abri absent/);
  assert.match(hut, /Provisions suffisantes/);
});

test("chaque passage au refuge garde sa prestation et son budget, sans nuit à l’arrivée finale", () => {
  const s = itineraryFixture();
  s.status.drops = 149;
  s.stages.places[3].guarded = true;
  s.stages.ids = ["3", "2", "3", "1", "3"];
  const board = { service: "half-board", hours: 5 };
  const bed = { service: "sleep", hours: 8 };
  s.stages.stays = [board, null, bed, null, null];
  s.stages.rates = { sleep: 50, "half-board": 100 };
  const render = () => renderBook("autonomy", s);
  const draft = render();
  assert.equal(draft.match(/data-hours=/g).length, 2);
  assert.match(draft, /value="half-board" selected>Demi-pension · 100 gouttes/);
  assert.match(draft, /value="5" selected>5 h/);
  assert.match(draft, /Nuits en refuge.*150 gouttes.*Solde actuel.*149 gouttes.*manque.*1 goutte</);
  const form = { glycogenG: 200, balanceMl: 0, legsPct: 0 };
  const first = { night: board, cost: 100, remaining: 49, missing: 0, closed: false };
  const second = { night: bed, cost: 50, remaining: 49, missing: 1, closed: false };
  s.stages.result = s.stages.ids.map((id, i) => ({
    name: s.stages.places[id].name, metres: 1000, seconds: 100, up: 100, access: {},
    supplies: { needMl: 20, needG: 2, leftMl: 100, leftG: 50, fills: [], skipped: [],
      startMassG: 3000, arrival: form, refuge: !!s.stages.stays[i], morning: i === 0 ? form : null,
      stay: i === 0 ? first : i === 2 ? second : null },
  }));
  const report = render();
  assert.doesNotMatch(report, /<details|<summary/);
  assert.match(report, /Manque dès l’étape 3/);
  assert.match(report, /data-av="stage-alert" data-id="2"/);
  assert.match(report, /data-av="plan-save"[^>]+class="av-primary"/);
  assert.match(report, /<h3>3\. Refuge.*Il manque.*1 goutte.*sans cette nuit/);
  assert.equal(report.match(/Au réveil/g).length, 1);
  first.closed = true;
  assert.match(render(), /Service chaud fermé à l’arrivée estimée/);
  const planned = { metres: 1000, up: 100, seconds: 100, form };
  s.stages.saved = { plan: { ids: s.stages.ids, completed: 0, comparisons: [{ planned, refuge: true, stay: first }] },
    names: ["Refuge", "Lac", "Refuge", "Col", "Refuge"] };
  delete s.stages.result;
  assert.doesNotMatch(render(), /<details|<summary/);
  assert.match(render(), /Nuits à venir · Plan enregistré.*100 gouttes.*Nuit en refuge à revoir.*Demi-pension · 5 h.*100 gouttes.*Service chaud fermé/);
});

test("un bivouac refusé laisse la ration pour le prochain emplacement et signale les détours", () => {
  const s = itineraryFixture();
  const form = { glycogenG: 200, balanceMl: 0, legsPct: 0 };
  const camp = { status: "site", direction: "Nord", bearing: "Est", offset: 24, slope: 8, shelter: "Tarp <léger>" };
  const food = { needMl: 20, needG: 2, leftMl: 100, leftG: 10, fills: [], skipped: [], startMassG: 5000, arrival: form };
  s.stages.result = s.stages.ids.map(id => ({
    name: s.stages.places[id].name, metres: 1000, seconds: 100, up: 100, access: {}, supplies: { ...food },
  }));
  s.autonomy.cooking.meals = 1;
  s.autonomy.duvet = s.autonomy.pad = true;
  const [first, second] = s.stages.result;
  first.supplies.camp = { status: "blocked" };
  Object.assign(second.supplies, { camp, campBudget: dinnerBudget(), approach: { ...food, missingMl: 3 } });
  const html = renderBook("autonomy", s);
  assert.match(html, /<span>Bivouac à revoir<\/span><\/h3>/);
  assert.match(html, /aucun emplacement testé ne convient.*sans repas au camp ni sommeil/);
  assert.match(html, /Repas chauds au bivouac.*1 \/ 1/);
  assert.doesNotMatch(html, /Repas chaud manquant|terrain plat|NaN|undefined/);
  assert.match(html, /24 m · Cap Est.*Tarp &lt;léger&gt;.*Nord.*8 %/);
  assert.match(html, /Aller-retour de 48 m/);
  assert.match(html, /Manque dès l’étape 2/);
  assert.match(html, /Vers le camp · Manque 3 ml/);
  first.supplies.camp.status = "unknown";
  assert.match(renderBook("autonomy", s), /Terrain indisponible/);
  first.supplies.camp.status = "noShelter";
  assert.match(renderBook("autonomy", s), /Abri absent/);
  const planned = { metres: 1000, seconds: 100, up: 100, form };
  s.stages.saved = { plan: { ids: s.stages.ids, completed: 0, comparisons: [{ planned, camp }, { planned, camp: { status: "blocked" } }, { planned }] },
    names: ["A", "B", "C"] };
  delete s.stages.result;
  const saved = renderBook("autonomy", s);
  assert.match(saved, /Bivouac à revoir/);
  assert.match(saved, /Aller-retour de 48 m/);
  assert.doesNotMatch(saved, /Tarp <léger>/);
});

test("l’itinéraire signale la première pénurie et compte un repas par nuit intermédiaire", () => {
  const s = itineraryFixture();
  const supplies = { needMl: 800, leftMl: 100, needG: 20, leftG: 80, fills: [], skipped: [],
    arrival: { glycogenG: 250, balanceMl: -90, legsPct: 20 }, startMassG: 3000 };
  s.stages.result = s.stages.ids.map(id => ({
    name: s.stages.places[id].name, metres: 2500, up: 300, seconds: 900,
    access: {}, supplies: { ...supplies },
  }));
  s.autonomy.cooking.meals = 1;
  s.stages.result[0].supplies.campBudget = dinnerBudget();
  Object.assign(s.stages.result[1].supplies, {
    campBudget: dinnerBudget(false), missingMl: 700, capacityGapMl: 600, missingG: 12, skipped: ["Source <test>"],
  });
  s.stages.result[2].supplies.fills = ["Source du lac"];
  const html = renderBook("autonomy", s);
  assert.match(html, /Manque dès l’étape 2/);
  assert.match(html, /<h3>2\. Lac/);
  assert.match(html, /Manque 700 ml/);
  assert.match(html, /entre deux pleins · 600 ml/);
  assert.match(html, /Manque 12 g/);
  assert.match(html, /Source &lt;test&gt;/);
  assert.match(html, /Faire le plein · Source du lac/);
  assert.equal(html.match(/Repas chaud manquant/g).length, 1);
  assert.match(html, /1 \/ 2/);
  s.stages.result = [s.stages.result[0]];
  const one = renderBook("autonomy", s);
  assert.match(one, /Provisions suffisantes/);
  assert.doesNotMatch(one, /Repas chauds au bivouac|Couchage incomplet/);
});

test("compass skips unchanged angles but always renders the live party radar", (t) => {
  let draws = 0;
  const ctx = new Proxy({ clearRect() { draws++; } }, {
    get: (target, key) => target[key] ?? (() => {}),
  });
  const button = () => ({
    classList: { toggle() {} },
    toggleAttribute(key, value) { this[key] = value; },
    setAttribute(key, value) { this[key] = value; },
    getAttribute(key) { return this[key]; },
    querySelector: () => ({ getContext: () => ctx }),
  });
  const face = button(), label = button();
  let hasMap;
  let tools;
  const host = { ...button(), append(group) { tools = group; }, addEventListener() {}, querySelectorAll: () => [face, label] };
  host.classList.toggle = (name, active) => { if (name === "with-map") hasMap = active; };
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  globalThis.document = {
    body: { append() {}, hasAttribute: () => false },
    createElement: tag => tag === "canvas" ? { getContext: () => ctx } :
      tag === "section" ? host : { ...button(), children: [{}, {}, {}], style: {} },
  };
  const compass = navigation(() => ({ terrain: { tiles: [], step: 10 }, places: [], sources: [] }), () => {});
  const goal = { name: "Refuge", bearing: 25, distance: 45 };
  const journal = { position: [1, 2], heading: 10, goal };
  const update = () => compass.update({ adventure: true, journal });
  update();
  goal.distance--;
  update();
  assert.equal(draws, 1);
  assert.match(face["aria-label"], /44 m/);
  goal.bearing++;
  update();
  journal.heading++;
  update();
  delete journal.goal;
  update();
  assert.equal(draws, 4);
  journal.watch = true;
  update();
  journal.partners = [[2, 1]];
  update();
  assert.equal(draws, 6);
  journal.watch = false;
  update();
  update();
  assert.equal(draws, 7);
  compass.update(null);
  update();
  assert.equal(draws, 8);
  compass.update({ adventure: true, camera: "map", journal });
  assert.equal(tools.hidden, true);
  assert.match(face.title, /Maj/);
  document.body.hasAttribute = name => name === "data-mobile";
  journal.watch = true;
  update();
  assert.equal(hasMap, true);
  compass.update({ adventure: true, camera: "map", journal });
  assert.equal(tools.hidden, false);
  assert.equal(hasMap, false);
  update();
  assert.equal(hasMap, true);
});

test("the inner fly catches the rising sun and rain from camp", () => {
  const camp = { sun: -15, cloud: 0, side: .84, fabric: 0xed8732, rain: 0 };
  const night = tentLight(camp, 1);
  assert.equal(night.dawn, 0);
  assert.equal(night.wet, 0);
  assert.equal(night.fabric, tentLight(camp, -1).fabric);
  const day = { ...camp, sun: 2 };
  const lit = tentLight(day, -1);
  assert.equal(lit.dawn, 1);
  assert.notEqual(lit.fabric, tentLight(day, 1).fabric);
  assert.equal(lit.fabric, tentLight({ ...day, side: -.84 }, 1).fabric);
  assert.notEqual(lit.fabric, tentLight({ ...day, cloud: 1 }, -1).fabric);
  assert.notEqual(lit.fabric, tentLight({ ...day, fabric: 0x437ec5 }, -1).fabric);
  assert.equal(tentLight({ ...camp, rain: 1.5 }, 1).wet, .5);
  assert.equal(tentLight({ ...camp, rain: 22 }, 1).wet, 1);
});

test("le bilan distingue l’arrivée du réveil et signale une étape trop courte pour dormir", () => {
  const s = itineraryFixture();
  const arrival = { glycogenG: 250, balanceMl: -330, legsPct: 36 };
  const morning = { glycogenG: 285, balanceMl: -270, legsPct: 14 };
  const readings = [
    { arrival, morning, startMassG: 9100, meal: "Repas <chaud>", shelter: "Tente", recoveryPct: 64 },
    { arrival, startMassG: 8200, sleepWalkS: 481 },
    { arrival, startMassG: 7800 },
  ];
  s.stages.result = readings.map((r, i) => ({
    name: "Étape " + i, metres: 300, up: 22, seconds: 200, access: {},
    supplies: { ...r, fills: [], skipped: [], leftG: 10, leftMl: 400 },
  }));
  const html = renderBook("autonomy", s);
  assert.match(html, /9,1 kg/);
  assert.match(html, /À l’arrivée · Glycogène 250\u00a0g · Bilan hydrique -330\u00a0ml/);
  assert.match(html, /Au réveil · Glycogène 285\u00a0g/);
  assert.match(html, /Repas &lt;chaud&gt;/);
  assert.match(html, /Récupération 64 %/);
  assert.equal(html.match(/Au réveil/g).length, 1);
  assert.match(html, /Nuit impossible · Il manque 9 min/);
  assert.doesNotMatch(html, /undefined|NaN/);
});

test("les bilans du carnet comparent les passages mesurés et cumulent seulement la marche", () => {
  const s = itineraryFixture();
  const planned = { metres: 320, up: 20, seconds: 100, form: { glycogenG: 200, balanceMl: -90, legsPct: 20 } };
  const actual = { metres: 380, up: 20, seconds: 90, form: { glycogenG: 203, balanceMl: -130, legsPct: 12 } };
  const comparisons = [{ planned, actual, interrupted: true }, { planned, actual }, { planned, direct: true }];
  s.stages.saved = { plan: { ids: ["1", "2", "3"], completed: 2, comparisons }, names: ["Col <Est>", "Lac", "Refuge"] };
  const html = renderBook("autonomy", s);
  assert.match(html, /Col &lt;Est&gt;/);
  assert.doesNotMatch(html, /<Est>|NaN|undefined/);
  assert.match(html, /Prévu.*Réel.*Écart/s);
  assert.match(html, /320<\/td><td>380<\/td><td>\+60/);
  assert.match(html, /01:40<\/td><td>01:30<\/td><td>−00:10/);
  assert.match(html, /−40<\/td>/);
  assert.match(html, /−8 pt/);
  assert.match(html, /Bivouac prévu/);
  comparisons[0].refuge = true;
  assert.equal(renderBook("autonomy", s).split("Nuit prévue en refuge").length, 2);
  assert.match(html, /Retour par les secours/);
  assert.match(html, /passeport valide l’arrivée/);
  assert.match(html, /liaison directe/);
  assert.match(html, /Cumul des 2 étapes comparées.*640<\/td><td>760<\/td><td>\+120/s);
  assert.equal((html.match(/Glycogène \(g\)/g) || []).length, 3);
  assert.equal((html.match(/>Réel</g) || []).length, 3);
  comparisons[0] = null;
  const legacy = renderBook("autonomy", s);
  assert.match(legacy, /sans comparaison/);
  assert.doesNotMatch(legacy, /Cumul des/);
  comparisons[2].actual = actual;
  s.stages.saved.plan.completed = 3;
  const done = renderBook("autonomy", s);
  assert.match(done, /Plan terminé.*Cumul des 2 étapes comparées/s);
  assert.doesNotMatch(done, /data-av="plan-guide"/);
});

test("le plan reprend à l’étape attendue et recalcule uniquement la suite", () => {
  const s = itineraryFixture();
  const saved = { plan: { ids: ["1", "2", "1"], completed: 1 }, names: ["Col <Est>", "Lac", "Col <Est>"] };
  s.stages.saved = saved;
  s.stages.ids = ["2", "1"];
  s.stages.result = s.stages.ids.map(id => ({
    name: s.stages.places[id].name, metres: 100, seconds: 100, up: 15, access: {},
    supplies: { needMl: 400, needG: 12, missingMl: 100, fills: [], skipped: [] },
  }));
  const html = renderBook("autonomy", s);
  assert.match(html, /Étapes validées.*1 \/ 3/s);
  assert.match(html, /1\. Col &lt;Est&gt;.*Validée/s);
  assert.match(html, /data-av="plan-guide" data-id="2"/);
  assert.match(html, /Recalculer la suite/);
  assert.match(html, /Manque dès l’étape 2/);
  assert.match(html, /data-av="stage-alert" data-id="0"/);
  assert.match(html, /<h3>2\. Lac/);
  assert.doesNotMatch(html, /data-stage=|data-av="plan-clear"|<Est>/);
  s.stages.editing = true;
  const draft = renderBook("autonomy", s);
  assert.match(draft, /Arrivée de l’étape 2/);
  assert.doesNotMatch(draft, /Arrivée de l’étape 1|data-av="plan-guide"/);
  assert.match(draft, /Enregistrer la suite/);
  s.stages.ids = ["2", "1", "2", "1", "2", "1"];
  assert.doesNotMatch(renderBook("autonomy", s), /data-av="stage-add"/);
});

test("le suivi reste consultable au bivouac et sans GPS, la suppression exige confirmation", () => {
  const s = itineraryFixture();
  s.stages.saved = { plan: { ids: ["2"], completed: 0 }, names: ["Lac"] };
  s.stages.places = [];
  s.status.camp = { id: "tarp" };
  const camp = renderBook("autonomy", s);
  assert.match(camp, /1\. Lac/);
  assert.match(camp, /Replie ton abri/);
  assert.doesNotMatch(camp, /data-av="plan-guide"|data-av="stage-estimate"/);
  s.stages.editing = true;
  assert.match(renderBook("autonomy", s), /data-av="plan-cancel"/);
  s.stages.editing = false;
  s.stages.saved.plan.completed = 1;
  const done = renderBook("autonomy", s);
  assert.match(done, /Plan terminé/);
  assert.match(done, /data-av="plan-forget"/);
  assert.doesNotMatch(done, /data-av="plan-clear"|data-av="plan-guide"|data-av="stage-estimate"/);
  s.stages.confirm = true;
  const confirm = renderBook("autonomy", s);
  assert.match(confirm, /data-av="plan-clear"/);
  assert.match(confirm, /data-av="plan-cancel"/);
});

test("à zéro goutte les prix et les fiches restent visibles sans autoriser l’achat", () => {
  const gel = { id: "gel", name: "Gel", kind: "food", price: 5, consumable: true, available: true, massG: 32 };
  const state = { ...vendor, journey: { drops: 0 }, pack: { items: [], shop: [gel] } };
  const view = (ui = {}) => renderBook("shop", state, ui);
  for (const compact of [false, true]) {
    const html = view({ compact, selected: "gel" });
    assert.match(html, /data-short aria-label="5 gouttes, solde insuffisant"/);
    assert.match(html, /data-av="pay" data-id="gel" disabled>Acheter · 5 gouttes/);
    assert.match(html, /data-av="tablet"[^>]*disabled>Pastille de purification · 1 goutte/);
    assert.doesNotMatch(html, /Aucun article disponible|school-kit|data-quantity/);
  }
  assert.match(view({ query: "test" }), /Aucun résultat/);
  assert.doesNotMatch(view({ query: "pastille" }), /Aucun résultat/);
  state.journey.drops = 5;
  assert.doesNotMatch(view(), /data-short|disabled>Pastille/);
  gel.available = false;
  assert.doesNotMatch(view(), /data-product="gel"/);
  assert.match(renderBook("shop", { ...state, store: refuge }), /Aucun article disponible/);
});

test("le coffre conserve le stock et les déblocages sans récupérer les articles trop chers", () => {
  const locked = { id: "axe", kind: "axe", name: "Piolet", price: 0, unlocked: false, requirement: "3 sommets" };
  const pack = { ...vendor.pack, items: [{ ...vendor.pack.shop[2], reserve: 1 }], shop: [...vendor.pack.shop, locked] };
  const shop = renderBook("shop", { ...vendor, pack });
  assert.match(shop, /Flasque/);
  assert.match(shop, /Éclairage léger/);
  assert.doesNotMatch(shop, /Paire|Piolet|Nouveautés|Disponibles/);
  const chest = renderBook("pack", { ...vendor, pack }, { section: "reserve" });
  assert.match(chest, /Paire/);
  assert.match(chest, /data-locked="true"[^>]*data-av="pick" data-id="axe"/);
  assert.match(chest, /3 sommets/);
  assert.doesNotMatch(chest, /Flasque|Éclairage léger/);
});

test("le carnet classe les découvertes par date et conserve le gain réel de chaque découverte", () => {
  const journey = {
    stamps: [{ name: "Refuge <A>", at: 100, rarity: "Rare", reward: 30 }],
    animals: [{ name: "Isard", at: 300, reward: 15 }],
    skills: [{ name: "Endurance", active: 1, rank: 2 }, { name: "Descente", active: 2, rank: 2 }],
    achievements: [],
  };
  const page = renderBook("rewards", { journey });
  assert.match(page, /Endurance.*Rang 2/s);
  assert.doesNotMatch(page, /Descente/);
  assert.match(page, /Isard.*\+15 gouttes.*Refuge &lt;A&gt;.*\+30 gouttes/s);
  assert.equal(journey.stamps.length, 1);
});

test("la boutique compare la masse du modèle équipé sans imposer son remplacement", () => {
  const shoes = { ...flask, kind: "shoes", id: "shoe", name: "Trail", massG: 340,
    replace: { id: "old", name: "Chaussures <A>", massG: 400 } };
  const page = storeRows({ pack: { shop: [shoes] } }, "shoes");
  assert.match(page, /Chaussures &lt;A&gt;.*400 g.*−60 g.*340 g/s);
  assert.doesNotMatch(storeRows({ pack: { shop: [flask] } }, "water"), /av-duel/);
});

test("les vignettes indiquent les glucides et la capacité, sauf en tri par poids", () => {
  const item = { ...flask, kind: "food", id: "decathlon-pate-amande-banane", name: "Barre", carbsG: null, massG: 25 };
  const state = { here: { guarded: true, name: "Refuge" }, pack: { shop: [flask, item] } };
  const tiles = sort => renderBook("shop", state, { compact: true, sort });
  assert.match(tiles(), /500 ml/);
  assert.match(tiles(), /15 g de glucides/);
  assert.match(tiles("mass"), /25 g/);
  assert.doesNotMatch(tiles("mass"), /15 g de glucides/);
});

test("un retrait gratuit devient un objet stocké sans doublon et une dépense actualise le budget", () => {
  const reward = { ...flask, price: 0, unlocked: true, available: true, requirement: "3 km" };
  const state = { here: refuge, journey: { drops: 100 }, pack: { items: [], shop: [reward, vendor.pack.shop[1]] } };
  const chest = () => renderBook("pack", state, { section: "reserve", selected: reward.id });
  assert.match(chest(), /Retirer gratuitement/);
  assert.match(renderBook("shop", state), /Éclairage léger/);
  reward.owned = true;
  reward.available = false;
  state.pack.items.push({ ...reward, qty: 0, reserve: 1, moves: [] });
  state.journey.drops = 20;
  assert.equal(chest().match(/data-av="pick" data-id="salomon-soft-flask-500-42"/g).length, 1);
  assert.doesNotMatch(chest(), /Retirer gratuitement/);
  assert.doesNotMatch(chest(), /Éclairage léger/);
  assert.match(renderBook("shop", state), /Éclairage léger.*data-short.*90 gouttes/s);
});

test("un nouveau kit reprend la tenue sans cocher le coffre ni modifier un kit enregistré", () => {
  const bar = { id: "bar", name: "Barre", kind: "food", qty: 0, reserve: 3, slots: ["bag", "hand", "reserve"] };
  const plan = { name: "Léger", items: { bar: ["hand", 2] }, missing: [] };
  const state = { here: refuge, pack: { items: [flask, bar], plans: [plan] } };
  const editor = kit => renderBook("pack", state, { kit });
  const create = editor({ name: "" });
  assert.match(create, /Flasque/);
  assert.match(create, /Barre/);
  assert.match(create, /<label for="av-config">Nom du kit<\/label>/);
  assert.match(create, /Objets du kit[^]*?<output[^>]*>1 \/ 2<\/output>/);
  assert.match(create, /Tout décocher/);
  assert.match(editor({ name: "", empty: true, layout: {} }), /Reprendre ma tenue/);
  assert.match(create, /data-kit-id="salomon-soft-flask-500-42"[^]*?type="checkbox" checked/);
  assert.doesNotMatch(create.split('data-kit-id="bar"')[1], /checked/);
  assert.doesNotMatch(create, /data-av="move"|data-av="load"/);
  assert.doesNotMatch(editor({ name: "", layout: {} }), /checked/);
  const edit = editor({ name: plan.name, updating: true });
  assert.match(edit, /data-kit-id="bar"[^]*?type="checkbox" checked/);
  assert.match(edit, /value="hand" selected/);
  assert.match(edit, /max="3" value="2"/);
  assert.doesNotMatch(edit, /option value="reserve"/);
  assert.match(editor({ name: "", layout: { bar: ["bag", 3] } }), /max="3" value="3"/);
});

test("le kit indique la provenance quand elle diffère du rangement prévu", () => {
  const bottle = { ...flask, slots: ["hand", "bag", "reserve"] };
  const bag = { id: "sac", name: "Sac", kind: "bag", qty: 0, reserve: 1, slots: ["worn", "reserve"] };
  const state = { here: refuge, pack: { items: [bottle, bag], plans: [] } };
  const editor = layout => renderBook("pack", state, { kit: { name: "", layout } });
  assert.match(editor(), /<small[^>]*hidden[^>]*>En main<\/small>/);
  const changed = editor({ [bottle.id]: ["bag", 1], sac: ["worn", 1] });
  assert.match(changed, /<small[^>]*>En main<\/small>[^]*?value="bag" selected/);
  assert.doesNotMatch(changed, /<small[^>]*hidden[^>]*>(En main|Coffre)/);
  assert.match(changed, /Coffre[^]*?Sur moi/);
});

test("le kit conserve les portions réparties et n’ajoute pas de réserve à la pile", () => {
  const bar = { id: "bar", name: "Barre", kind: "food", qty: 4, reserve: 2, slot: "bag",
    slots: ["bag", "jacket", "waist"], portions: [
      { slot: "bag", qty: 2 }, { slot: "jacket", qty: 1 }, { slot: "waist", qty: 1 },
    ] };
  const items = [flask, bar, { ...bar, id: "snack", qty: 0, slot: "reserve" }];
  const before = structuredClone(items);
  const layout = currentLayout(items);
  assert.deepEqual(layout, { [flask.id]: ["hand", 1], bar: ["bag", 4, [["jacket", 1], ["waist", 1]]] });
  const create = renderBook("pack", { here: refuge, pack: { items, plans: [] } }, { kit: { name: "" } });
  assert.match(create, /max="6" value="4"/);
  const split = create.match(/data-split="([^"]+)"/)[1].replaceAll("&quot;", '"');
  assert.deepEqual(JSON.parse(split), layout.bar);
  assert.deepEqual(items, before);
});

test("l’aperçu et la confirmation du kit détaillent les quantités échangées, y compris les retraits partiels", () => {
  const items = [
    flask,
    { id: "shirt", name: "Haut <bleu>", kind: "top", slot: "worn", qty: 1 },
    { id: "bar", name: "Barre", kind: "food", slot: "bag", qty: 4 },
    { id: "lamp", name: "Frontale", kind: "lamp", slot: "reserve", qty: 0, reserve: 1 },
  ];
  const plan = { name: "<Rando>", items: { [flask.id]: ["pocket", 1], bar: ["bag", 2], lamp: ["worn", 1] },
    missing: [], massG: 780, usedMl: 400, capacityMl: 2000 };
  const panel = renderBook("pack", { here: refuge, pack: { items, plans: [plan] } }, { kit: { name: plan.name } });
  const confirmation = kitConfirmation(items, plan);
  for (const html of [panel, confirmation]) {
    assert.match(html, /Au coffre.*1 × Haut &lt;bleu&gt;.*2 × Barre.*Depuis le coffre.*1 × Frontale/s);
    assert.match(html, /780 g · 0,4 L \/ 2 L/);
    assert.doesNotMatch(html, /<Rando>|<bleu>|× Flasque/);
  }
  assert.match(confirmation, /Annuler.*Confirmer le kit/s);
  assert.equal(kitConfirmation(items, { ...plan, items: { ...plan.items, shirt: ["worn", 1], bar: ["bag", 4] } }), "");
});

test("le sac de terrain ne montre que les objets emportés et leurs actions", () => {
  const hidden = { id: "shelter", name: "Tente", kind: "camp", slot: "reserve", qty: 0, reserve: 1, setupS: 15 };
  const food = { id: "snack", name: "Barre", kind: "food", slot: "bag", qty: 2, reserve: 4 };
  const bag = { id: "bag", kind: "bag", name: "Sac", slot: "worn", qty: 1 };
  const items = [hidden, food, { ...flask, waterMl: 400 }, { ...food, id: "shirt", name: "T-shirt", kind: "top", slot: "worn", qty: 1 }, bag];
  const storage = [{ id: bag.id, kind: "bag", zones: [{ slot: "bag", label: "Compartiment principal", ml: 5000 }] }];
  const state = { pack: { items, storage, capacityMl: 5000, shop: vendor.pack.shop, handsFree: 1, massG: 510, waterMl: 400 } };
  const render = selected => renderBook("pack", state, { section: "reserve", selected });
  assert.doesNotMatch(render(), /Mains libres/);
  assert.match(render(), /Sur moi.*data-id="snack"[^>]*data-zone="bag"[^>]*Compartiment principal · Barre ×2/s);
  assert.match(render(), /data-zone="left"[^>]*Main gauche · Flasque/);
  assert.match(render(), /data-av="destination" data-zone="right"[^>]*Main droite/);
  const walker = render().match(/<section[^>]*aria-label="Tenue portée"[^>]*>.*?<\/section>/s)[0];
  assert.match(walker, /data-model="2d" role="img" aria-label="Ma tenue actuelle"/);
  assert.match(walker, /aria-label="Haut · T-shirt"[^>]*>\s*<canvas/);
  assert.match(walker, /data-product="shirt"[^>]*><\/canvas><span>Haut<\/span>/);
  items[2].side = "right";
  assert.match(render(), /data-zone="right"[^>]*data-side="right"[^>]*Main droite · Flasque/);
  assert.match(render(), /data-av="destination" data-zone="left"[^>]*Main gauche/);
  assert.doesNotMatch(render(), /Main gauche · Flasque/);
  assert.match(render(food.id), /Sortir et manger/);
  assert.match(render(flask.id), /Boire/);
  Object.assign(items[2], { drinkName: "ISO+ orange", drinkCarbsG: 26.4 });
  assert.match(render(), /ISO\+ orange · 400 ml · 26,4 g de glucides/);
  assert.match(render(flask.id), /Boire une gorgée/);
  for (const id of [food.id, hidden.id, flask.id])
    assert.doesNotMatch(render(id), /coffre|catalogue|boutique|tente|éclairage léger|data-av="pay"|data-av="section"/i);
  state.pack.items = [hidden];
  state.pack.storage = [];
  state.pack.capacityMl = 0;
  assert.match(render(), /Aucun sac porté/);
  assert.match(render(), /Aucun objet emporté/);
  assert.doesNotMatch(render(), /Bivouac|coffre|catalogue|boutique/i);
});


test("la fiche de consommable tient compte du lieu de livraison sans recalcul du trajet", () => {
  const pack = { massG: 200, capacityMl: 500, usedMl: 150 };
  const preview = (kind, defaultSlot) => consumablePreview(pack, { kind, defaultSlot, deltaG: 25, volumeMl: 40 });
  const three = consumablePreview(pack, { kind: "food", defaultSlot: "bag", deltaG: 25, volumeMl: 40 }, 3);
  assert.deepEqual(three.after, { g: 275, room: 230 });
  assert.deepEqual(preview("food", "bag").after, { g: 225, room: 310 });
  for (const trial of [preview("meal", "bag"), preview("care", "reserve")])
    assert.deepEqual(trial.before, trial.after);
});

test("le carnet sépare les exploits restants des succès acquis", () => {
  const badgeGroups = [["Défis difficiles", ["21 km sans dépasser Z2"]], ["Distance", ["1 km"]]];
  const page = (achievements, completed = false) => renderBook("feats", { journey: { badgeGroups, achievements } }, {completed});
  assert.match(page([]), /0 \/ 2 exploits/);
  const partial = page(["1 km"]);
  assert.match(partial, /À accomplir · 1[\s\S]*21 km sans dépasser Z2/);
  assert.match(page(["1 km"], true), /Accomplis · 1[\s\S]*1 km[\s\S]*✓/);
  assert.doesNotMatch(partial, /Distance/);
  assert.match(page(["1 km", "21 km sans dépasser Z2"]), /Tous les exploits sont accomplis/);
});

test("le premier kilomètre ouvre les accomplis sur le sac et respecte les conditions du coffre", () => {
  const bag = { id: "salomon-adv-skin-5", kind: "bag", name: "ADV Skin 5", requirement: "1 km", available: true, unlocked: true };
  const view = (guarded, changes) => renderBook("feats", {
    journey: { achievements: ["Premier refuge", "1 km"], badgeGroups: [["Distance", ["1 km", "3 km"]]] },
    here: { guarded }, pack: { shop: [{ ...flask, requirement: "1 km" }, { ...bag, ...changes }] },
  }, { section: "first-km", completed: true });
  const outside = view(false);
  assert.match(outside, /1 km cumulé[\s\S]*aria-label="Sac de 5 L[^>]*aria-pressed="true"[\s\S]*Flasque[^>]*aria-pressed="false"[\s\S]*Premier refuge/);
  assert.match(view(true), /data-av="manage" data-id="salomon-adv-skin-5" data-stock="reserve">Retirer au coffre/);
  assert.match(view(true, { verified: true, unlocked: false }), /À valider en suivi vérifié/);
  for (const html of [outside, view(true, { owned: true }), view(true, { unlocked: false }), view(true, { available: false })])
    assert.doesNotMatch(html, /Retirer au coffre/);
});

test("le sommet se choisit depuis le carnet et le passeport reste une collection", () => {
  const hut = { id: "hut", kind: "refuge", guarded: true, name: "Hospice", distance: 45 };
  const s = {
    avatar: person, status: {}, pack: { waterMl: 0, massG: 0 }, tracks: [], places: [hut],
    journey: { stamps: [{ id: hut.id, name: hut.name, at: 1, visits: 1, rarity: "Rare" }], rewards: { tiers: [] } },
    summits: [{ id: "p1", name: "Pic de Néouvielle", alt: 3091 }, { id: "p2", name: "Aneto" }],
  };
  const book = renderBook("book", s);
  assert.match(book, /data-av="summit"[^>]*>Choisir mon sommet/);
  assert.match(renderBook("character", s), /data-av="roster" data-id="pack" aria-label="Mon sac/);
  assert.match(renderBook("summit", s), /data-av="ambition" data-id="p1"/);
  assert.match(summitChoices(s, "neou"), /Néouvielle/);
  assert.doesNotMatch(summitChoices(s, "neou"), /Aneto/);
  s.ambition = s.summits[0];
  assert.match(renderBook("summit", s), /Retirer le sommet/);
  assert.doesNotMatch(summitChoices(s), /Néouvielle/);
  const passport = renderBook("passport", s);
  assert.match(passport, /Refuges · 1 \/ 1/);
  assert.match(passport, /1 visite ·/);
  assert.doesNotMatch(passport, /boutique|data-av="(shop|summit|ambition)"|<details/i);
});

test("Guide can use the shop and staffed services with an empty wallet", t => {
  const previous = globalThis.window;
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const shop = [
    { id: "maurten-drink-mix-160", name: "Maurten", kind: "food", price: 15, available: true, massG: 42 },
    { id: "petit-dejeuner", name: "Petit-déjeuner", kind: "meal", price: 20, available: true, carbsG: 45 },
    { id: "locked", name: "Locked", kind: "gear", price: 0, unlocked: false },
  ];
  globalThis.window = { pyren3dCourse: () => JSON.stringify({
    here: { guarded: true, meal: true, name: "Hospice de France" },
    journey: { guide: true, drops: 0 }, pack: { shop, items: [] },
  }) };
  const state = adventureCommand("info");
  assert.match(storeRows(state, "food"), /Offert/);
  assert.match(renderBook("kitchen", state), /Manger sur place · Offert/);
  assert.match(renderBook("dorm", state), /Demi-pension · Offerte/);
  assert.deepEqual(state.pack.shop[2], shop[2]);
});

test("the report retains activated ranks and separates paid and cancelled return bonuses", () => {
  const journey = { skills: [{ key: "climb", name: "Montée", detail: "À effort égal.", rank: 3, value: 2600, next: 10000, unit: "m" }] };
  const progress = { before: { climb: 1 }, after: { climb: 2 }, vo2Before: 40, vo2After: 41 };
  const history = [{ at: 1700000000, cause: "Sommeil", progress, returnPaid: 47 }, { at: 1700000001, cause: "Secours", returnLost: 12 }];
  const latest = renderBook("report", { journey, history });
  assert.doesNotMatch(latest, /Rang 1 → 2/);
  const html = renderBook("outings", { journey, history }, {entry:1});
  assert.match(html, /Rang 1 → 2/);
  assert.match(html, /À effort égal/);
  assert.match(html, /VO₂ max/);
  assert.match(html, /Retour autonome.*47 gouttes/s);
  assert.match(latest, /Prime de retour annulée.*12 gouttes/s);
  assert.doesNotMatch(renderBook("report", { journey, history: [{ at: 1700000000, cause: "Ancien" }] }), /Progrès au réveil/);
});

test("turnaround reserves include outbound shortages and keep one-way plans unchanged", async () => {
  const { returnBudget } = await import("./adventure-inventory.js");
  const plan = { waterMl: 500, carbsG: 65, needMl: 800, needG: 50 };
  assert.equal(returnBudget(plan), "");
  plan.outbound = { needMl: 600, needG: 30 };
  const html = returnBudget(plan);
  assert.match(html, /0 ml au demi-tour · 200 ml pour rentrer/);
  assert.match(html, /Manque 300 ml/);
  assert.match(html, /35 g au demi-tour · 20 g pour rentrer/);
  assert.match(html, /Reste 15 g/);
});

test("la poudre et la pastille ciblent le contenant choisi dans le sac", () => {
  const powder = { id: "decathlon-iso-plus-orange", kind: "food", name: "ISO+ orange", qty: 1, slot: "bag" };
  const full = { ...flask, waterMl: 500, untreated: true };
  const small = { ...flask, id: "other", capacityMl: 350, waterMl: 350, slot: "pocket" };
  const state = { pack: { items: [full, small, powder], tablets: 1, massG: 1000, waterMl: 850 } };
  const render = selected => renderBook("pack", state, { selected });
  assert.match(render(powder.id), /Ajouter à Flasque · 500 ml/);
  assert.doesNotMatch(render(powder.id), /data-bottle="other"/);
  assert.match(render(full.id), /Ajouter ISO\+ orange/);
  assert.match(render(full.id), /Ajouter une pastille de purification/);
  assert.match(render(), /aria-label="Rangement".*data-av="tablet-pick" data-id="pastille-eau"/s);
  assert.doesNotMatch(render(), /Mes contenants|av-flasks/);
  full.waterMl = 0;
  assert.match(render(powder.id), /Ajouter à Flasque · vide/);
  assert.match(render(full.id), /Ajouter une pastille/);
  assert.doesNotMatch(render(full.id), /data-av="drink"/);
  full.pendingTablet = true;
  assert.match(render(), /Pastille en attente/);
  assert.doesNotMatch(render(full.id), /Ajouter une pastille/);
});

test("une deuxième poudre ne cible que les contenants encore disponibles", async () => {
  const { dropAction } = await import("./adventure-drag.js");
  const powder = { id: "decathlon-iso-plus-orange", kind: "food", name: "ISO+ orange", qty: 1, slot: "bag" };
  const full = { ...flask, waterMl: 500, drinkName: "Maurten", drinkCarbsG: 40 };
  const other = { ...flask, id: "other", slot: "bag", name: "Seconde flasque", waterMl: 500, untreated: true };
  const state = { pack: { items: [full, other, powder], massG: 1200, waterMl: 1000 } };
  const html = renderBook("pack", state, { selected: powder.id });
  assert.match(html, /Ajouter à Seconde flasque/);
  assert.doesNotMatch(html, /Ajouter à Flasque/);
  assert.ok(dropAction(powder, null, full).error);
  assert.deepEqual(dropAction(powder, null, other).data, { id: powder.id, bottle: other.id });
  assert.ok(dropAction(powder, null, { ...other, capacityMl: 350, waterMl: 0 }).error);
  for (const waterMl of [0, 350]) {
    const bottle = { ...other, waterMl };
    assert.equal(dropAction(powder, null, bottle).data.bottle, other.id);
    assert.equal(dropAction({ id: "pastille-eau" }, null, bottle).data.bottle, other.id);
  }
  assert.ok(dropAction({ id: "pastille-eau" }, null, full).error);
  assert.equal(dropAction({ id: "pastille-eau" }, null, other).data.bottle, other.id);
  Object.assign(other, { drinkName: "ISO+ orange", drinkCarbsG: 33 });
  const rack = renderBook("pack", state, {});
  assert.equal((rack.match(/data-mixed/g) || []).length, 2);
  assert.match(rack, /Maurten · 500 ml · 40 g de glucides/);
  assert.match(rack, /ISO\+ orange · 500 ml · 33 g de glucides/);
});

test("les dépôts respectent les emplacements et le côté de la main", async () => {
  const { dropAction } = await import("./adventure-drag.js");
  const coat = { id: "coat", slot: "bag", slots: ["worn", "bag"] };
  assert.deepEqual(dropAction(coat, "worn").data, { id: coat.id, slot: "worn" });
  assert.equal(dropAction(coat, "right"), undefined);
  assert.equal(dropAction(coat, "bag"), undefined);
  assert.equal(dropAction({ ...coat, moves: [{ slot: "worn", error: "Occupé" }] }, "worn").error, "Occupé");
  const held = { ...flask, slots: ["hand", "pocket", "bag"], side: "left" };
  assert.deepEqual(dropAction(held, "right").data, { id: held.id, slot: "hand", side: "right" });
  assert.equal(dropAction(held, "pocket").data.slot, "pocket");
  assert.equal(dropAction(held, "left"), undefined);
});

test("le sac respecte les mains prises et propose la poche de veste", () => {
  const bar = { id: "snack", name: "Barre", kind: "food", qty: 1, slot: "bag",
    accessible: false, moves: [{ slot: "hand", error: "Mains occupées" }, { slot: "jacket" }] };
  const jacket = { id: "jacket", name: "Veste", kind: "jacket", slot: "worn", qty: 1 };
  const storage = [{ id: jacket.id, kind: "jacket", zones: [{ slot: "jacket", label: "Poitrine", ml: 120 }] }];
  const state = { pack: { items: [bar, jacket], storage, handsFree: 0 } };
  const view = () => renderBook("pack", state, { selected: bar.id });
  assert.match(view(), /Mettre dans la poche de veste/);
  assert.match(view(), /data-av="eat"[^>]* disabled>Sortir et manger/);
  assert.match(view(), /role="tooltip"[^>]*>Libère une main\./);
  assert.equal(view().match(/data-side="(left|right)" disabled/g)?.length, 2);
  bar.slot = "jacket";
  bar.accessible = true;
  assert.match(view(), /data-av="eat"/);
  assert.match(renderBook("pack", state), /data-id="snack"[^>]*data-zone="jacket"[^>]*Poitrine · Barre/);
});

test("le rangement propose les mêmes zones par glisser-déposer et au clavier", async () => {
  const { dropAction } = await import("./adventure-drag.js");
  const bar = { id:"bar", name:"Barre", kind:"food", volumeMl:100, slot:"bag", qty:1,
    moves:[{slot:"rear",seconds:18},{slot:"sideleft",error:"Poche pleine."}] };
  const bag = { id:"sac-rando-20", name:"Sac de randonnée", kind:"bag", slot:"worn", qty:1 };
  const storage = [{id:bag.id,kind:"bag",zones:[
    {slot:"rear",label:"Poche arrière",ml:2000,quick:false,seconds:18},
    {slot:"sideleft",label:"Côté gauche",ml:850,quick:true,seconds:0},
  ]}];
  const pack = {items:[bag,bar],storage};
  for (const here of [null, {guarded:true}]) {
    const html = renderBook("pack", {pack,here}, {section:"pack", storage:bag.id});
    assert.equal(html.match(/data-zone="rear"/g).length,2);
    assert.match(html,/Arrêt 18 s/);
    assert.match(html,/Côté gauche<small>Poche pleine\.<\/small>/);
    assert.doesNotMatch(html,/En marche/);
    assert.match(html,/data-transfer disabled>Choisis une destination/);
  }
  assert.deepEqual(dropAction(bar,"rear").data,{id:"bar",slot:"rear"});
  assert.equal(dropAction(bar,"sideleft").error,"Poche pleine.");
  assert.equal(dropAction(bar,"shortback"),undefined);
});

test("la pause manuelle propose de reprendre ou quitter sans bloquer la consultation du terrain", () => {
  const resume = new EventTarget();
  const dialog = {
    open: false, querySelector: () => resume,
    showModal() { this.open = true; }, close() { this.open = false; },
  };
  let blocked = true;
  const update = idleNotice(dialog, () => {}, () => blocked);
  const state = { adventure: true, paused: true, journal: { trip: "test" } };
  update(state);
  assert.equal(dialog.open, false, "une autre décision reste prioritaire");
  update({ ...state, paused: false });
  blocked = false;
  update(state);
  assert.equal(dialog.open, true);
  dialog.close();
  update(state);
  assert.equal(dialog.open, false, "la consultation du terrain ne relance pas le menu");
  update(state, false, true);
  assert.equal(dialog.open, true, "la commande de menu le rouvre sans reprendre");
  dialog.close();
  update(state, true, true);
  assert.equal(dialog.open, false, "le transfert reste prioritaire sur la réouverture");
  update({ ...state, paused: false });
  update(state);
  assert.equal(dialog.open, true);
  update(state, true);
  assert.equal(dialog.open, false, "une reprise sur un autre appareil ferme le menu");
  update({ ...state, paused: false });
  update(state, true);
  update(state);
  assert.equal(dialog.open, false, "le transfert ne déclenche pas de pause manuelle");
  update(null);
  assert.equal(dialog.open, false);
});

test("la pause automatique attend une reprise explicite et suit la session", () => {
  const button = new EventTarget();
  let calls = 0;
  const dialog = {
    open: false,
    querySelector: () => button,
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  const update = idleNotice(dialog, () => calls++);
  const idle = { adventure: true, paused: true, idlePaused: true };
  update({ adventure: true, paused: true });
  assert.equal(dialog.open, false);
  update(idle);
  assert.equal(dialog.open, true);
  dialog.close();
  update(idle);
  assert.equal(dialog.open, false);
  assert.equal(calls, 0);
  update(null);
  update(idle);
  button.dispatchEvent(new Event("click"));
  button.dispatchEvent(new Event("click"));
  assert.equal(calls, 1);
  update({ adventure: true, paused: false });
  assert.equal(dialog.open, false);
  update(idle);
  update(null);
  assert.equal(dialog.open, false);
});

test("reprise ciblée sur la destination ou le risque immédiat", () => {
  const s = { journal: { lampPct: 0 }, daylightS: 7200 };
  assert.equal(returnBrief(s), null);
  s.walkRemaining = 2300;
  s.walkName = "Refuge de Vénasque";
  assert.deepEqual(returnBrief(s).slice(1), [s.walkName, "2,3 km à parcourir"]);
  s.daylightS = 1440;
  assert.match(returnBrief(s)[2], /Nuit dans 24 min · Frontale vide/);
  for (const key of ["room", "incident", "distress", "camp", "rest"]) {
    assert.equal(returnBrief({ ...s, journal: { [key]: true } }), null);
  }
});

test("la barre suit le sens de progression et les fermetures", () => {
  const pitch = { left: 7.5, length: 10 };
  const rock = { section: 2, total: 4, action: "climb", pitch };
  const ascent = passageInfo(rock);
  assert.equal(ascent.percent, 31);
  assert.match(ascent.detail, /Relais 2 à 8 m · Corde/);
  const descent = passageInfo({ ...rock, action: "rappel" });
  assert.equal(descent.percent, 44);
  assert.match(descent.detail, /Relais 1/);
  assert.match(passageInfo({ ...rock, ice: true }).detail, /Piolet et crampons/);
  assert.match(passageInfo(null, { ...rock, active: true, forward: true }).detail, /Ancrage 2 à 8 m · Longe/);
  assert.ok(passageInfo(null, { section: 1, total: 4, closed: true }).warning);
  assert.match(passageInfo(null, null, true).detail, /Mains occupées/);
  assert.equal(passageInfo(null, null, false), null);
  assert.equal(passageInfo(null, null, true, null, true).title, "Escalade hors voie");
  assert.equal(passageInfo(null, null, true, null, false).title, "Désescalade hors voie");
  assert.deepEqual(passageInfo(rock, null, true, true, true), ascent);
});

test("le rangement déplace une portion depuis la bonne poche et explique les porte-flasques", async () => {
  const { storageItems, dropAction } = await import("./adventure-drag.js");
  const { storagePanel } = await import("./adventure-storage.js");
  const bag = { id:"sac", name:"Sac", slot:"worn", qty:1 };
  const fruit = { id:"puree", name:"Purée", slot:"waist", qty:3, volumeMl:120, portions:[
    { slot:"waist", qty:1, moves:[{slot:"bag"}] },
    { slot:"bag", qty:2, moves:[{slot:"shortleft", seconds:12}] },
  ] };
  const model = { id:"sac", zones:["pocket","flaskright","waist"].map(slot => ({slot,label:slot,ml:500})) };
  const pack = {items:[bag,fruit], storage:[model]};
  const [, belt, main] = storageItems(pack);
  assert.deepEqual(dropAction(main,"shortleft").data,{id:"puree",fromSlot:"bag",slot:"shortleft"});
  assert.deepEqual(dropAction(belt,"bag").data,{id:"puree",fromSlot:"waist",slot:"bag"});
  assert.match(dropAction(main,"pocket").error,/flasques/);
  const html = storagePanel(pack,model,()=>"");
  assert.match(html,/data-from="waist"/);
  assert.match(html,/Purée ×2/);
  assert.match(html,/Flasque uniquement/);
});

test("le glisser peut traverser la poche de départ avant de viser une autre poche", async t => {
  const { inventoryDrag } = await import("./adventure-drag.js");
  const element = () => ({
    dataset: {}, style: {}, classList: { add() {} }, append() {}, setAttribute() {}, removeAttribute() {}, remove() {},
    hasAttribute: () => false, querySelector: () => null, closest: () => null,
  });
  const slots = ["bag", "waist"].map(zone => ({ ...element(), dataset: { zone } }));
  const root = { ...element(), querySelectorAll: s => s === "[data-zone]" ? slots : [] };
  const source = { ...element(), dataset: { id: "fruit" },
    closest: s => s.startsWith("[data-inventory]") ? root : null,
    getBoundingClientRect: () => ({left:0, top:0, right:20, bottom:20}), setPointerCapture() {} };
  const events = {};
  const dialog = { ...element(), addEventListener(name, fn) { events[name] = fn; }, querySelectorAll: () => [] };
  const item = { id: "fruit", name: "Fruit", qty: 1, slot: "bag", moves: [{slot:"waist"}] };
  const commands = [];
  inventoryDrag(dialog, () => ({ items: [item], storage: [{ zones: [{slot:"bag"}, {slot:"waist", label:"Ceinture"}] }] }),
    (op,data) => commands.push({op,data}));
  const globals = {
    document: { elementFromPoint: x => slots[x < 100 ? 0 : 1], createElement: element },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, innerWidth: 400, innerHeight: 400,
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  events.pointerdown({ target: { closest: () => source }, pointerId: 1, isPrimary: true, button: 0, clientX: 0, clientY: 0 });
  events.pointermove({ pointerId: 1, clientX: 10, clientY: 10 });
  assert.equal(slots[0].dataset.drop, undefined);
  events.pointermove({ pointerId: 1, clientX: 110, clientY: 10 });
  assert.equal(slots[1].dataset.drop, "over");
  assert.deepEqual(commands, []);
  events.pointerup({ pointerId: 1, clientX: 110, clientY: 10 });
  events.pointerup({ pointerId: 1, clientX: 110, clientY: 10 });
  assert.deepEqual(commands, [{op:"move", data:{id:"fruit", slot:"waist"}}]);
});

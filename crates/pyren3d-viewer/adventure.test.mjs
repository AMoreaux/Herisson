import test from "node:test";
import assert from "node:assert/strict";
import { avatarForm, previewMesh } from "./adventure-avatar.js";
import { lampStatus, nextStep, packStatus } from "./adventure.js";
import { comparison, renderBook, routePreview, searchPlaces, storeRows, territory } from "./adventure-carnet.js";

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

test("le pseudo est le seul réglage du personnage, le départ reste propre aux nouvelles aventures", () => {
  const start = avatarForm();
  const rename = avatarForm({ ...person, cap: true, beard: true });
  const fields = html => Array.from(html.matchAll(/name="([^"]+)"/g), m => m[1]);
  assert.deepEqual(fields(start), ["nick", "approach"]);
  assert.deepEqual(fields(rename), ["nick"]);
  assert.match(start, /value="near".*dernier virage/);
  assert.match(rename, /value="&lt;Théo&gt;"/);
  assert.doesNotMatch(start + rename, /<canvas|<fieldset|Morphologie|Casquette|apparence/);
  const hut = renderBook("refuge", { here: { guarded: true }, pack: { items: [], shop: [], sipMl: 150 } });
  assert.match(hut, /data-av="rename"[^>]*>Modifier mon pseudo/);
  assert.doesNotMatch(hut, /apparence/i);
});

test("a first approach yields to a running GPS, a decision, then a hut", () => {
  const trail = { goal: { distance: 1347, bearing: 182 } };
  assert.match(nextStep(trail, null), /^GPS La Rencluse · 1,35 km S$/);
  assert.equal(nextStep(trail, 2200), "");
  assert.match(nextStep({ ...trail, guarded: true }, 10), /Boutique/);
  assert.match(nextStep({ guarded: true, rest: { kind: "sleep", remaining: 120 } }, null), /02:00/);
  assert.match(nextStep({ incident: { title: "Froid" } }, 12), /Froid/);
  assert.match(nextStep({ busy: 65 }, null), /00:20/);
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
    journey: { animals: [{ name: "Vautour fauve", at: 1766000000 }], distanceM: 531, ascentM: 58, earned: 124 },
    pack: { waterMl: 0, massG: 0 },
    status: { notice: "Vautour fauve · +50 gouttes" },
  };
  const book = renderBook("book", state);
  assert.match(book, /Faune/);
  assert.match(book, /Secours/);
  assert.doesNotMatch(book, /Vautour fauve/);
  assert.match(renderBook("animals", state), /Vautour fauve/);
  assert.doesNotMatch(renderBook("book", { ...state, status: {} }), /Les gouttes de sueur/);
});

test("identifying a place reveals its label, never a visit, and search respects accents", () => {
  const places = [
    { kind: "col", prize: 100 },
    { kind: "lac", id: "lac:way/1", name: "Étang <haut>", alt: 2900, distance: 420 },
  ];
  const s = { places, tracks: [], avatar: person, journey: { stamps: [] } };
  const passport = renderBook("passport", s);
  assert.match(passport, /0 \/ 2 lieux/);
  assert.match(passport, /data-av="route"/);
  assert.doesNotMatch(passport, /data-av="gps"/);
  assert.match(passport, /1 lieux inconnus/);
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
    "binoculars",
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
  const html = storeRows({ pack: { shop } }, "water");
  assert.equal((html.match(/class="av-item/g) || []).length, 2);
  for (const item of shop) assert.ok(html.includes('data-id="' + item.id + '"'));
  shop[0].price++;
  assert.equal((storeRows({ pack: { shop } }, "water").match(/class="av-item/g) || []).length, 3);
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
  assert.match(renderBook("pack", state), /Flasque filtrante requise/);
  assert.doesNotMatch(renderBook("pack", state), /data-av="fill"/);
  assert.match(renderBook("pack", { ...state, hasFilter: true }), /Filtrer et remplir/);
  assert.match(renderBook("pack", { ...state, filteredSource: false }), /Remplir · Source/);
  assert.match(renderBook("pack", { ...state, here: { guarded: true } }), /Remplir d’eau/);
});

test("cold shares the equipment shortcut with lighting and a blanket cannot be stacked", () => {
  const cold = { label: "Frissons", alert: true, effect: "Marche ralentie.", advice: "Rejoins un refuge." };
  const status = { cold, lampPct: 0 };
  const blanket = { id: "couverture", name: "Couverture", qty: 1, slot: "bag", massG: 60 };
  const state = { status, pack: { items: [blanket], handsFree: 2 } };
  assert.equal(packStatus(status), "Frissons · Frontale vide");
  assert.match(renderBook("pack", state), /Rejoins un refuge/);
  assert.match(renderBook("pack", state), /data-av="blanket"/);
  cold.blanket = 195;
  assert.match(packStatus(status), /Couverture 01:00/);
  assert.doesNotMatch(renderBook("pack", state), /data-av="blanket"/);
  assert.equal(packStatus({ cold: { alert: false } }), "");
  const rescue = { cold, rest: { kind: "recovery", remaining: 120 }, rescueCause: "hypothermie sévère" };
  assert.equal(packStatus(rescue), "");
  assert.equal(nextStep(rescue), "Hypothermie sévère · Récupération 02:00");
});

test("the bivouac department lists only packable camp gear and explains its current use", () => {
  const tent = { id:"tente-trek", name:"Tente Trek", kind:"camp", price:650, massG:1900,
    volumeMl:6500, setupS:300, effect:"Montage 5 min", available:true, defaultSlot:"bag" };
  const state = { here:{ guarded:true, name:"Rencluse" }, pack:{ handsFree:2, shop:[flask,tent] } };
  const html = renderBook("shop",state,"camp");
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
  assert.match(comparison({ before: {}, after: {}, route }, 90), /Provisions après achat.*Manque 500 ml/s);
  assert.doesNotMatch(routePreview({ ...route, metres: 0 }), /Provisions/);
});

test("l’eau du refuge est gratuite et le petit-déjeuner reste visible hors service", () => {
  const breakfast = { id: "petit-dejeuner", kind: "meal", name: "Petit-déjeuner froid", price: 20, available: true, carbsG: 45 };
  const shop = [breakfast, { ...breakfast, id: "repas-chaud", available: false }];
  const state = { here: { guarded: true, name: "La Rencluse" }, journey: { drops: 19 }, pack: { sipMl: 150, shop, items: [] } };
  const html = renderBook("refuge", state);
  assert.match(html, /Boire gratuitement · 150 ml/);
  assert.doesNotMatch(html, /Remplir les flasques/);
  state.pack.items.push({ ...flask, waterMl: 0 });
  assert.match(renderBook("refuge", state), /Remplir les flasques/);
  assert.match(html, /data-id="petit-dejeuner" disabled/);
  assert.doesNotMatch(html, /data-id="repas-chaud"/);
  state.journey.drops++;
  assert.doesNotMatch(renderBook("refuge", state), /data-id="petit-dejeuner" disabled/);
  state.here.guarded = false;
  assert.doesNotMatch(renderBook("refuge", state), /data-av="cup"|data-av="serve"/);
});

test("bivouac only offers carried shelters, then cancellation and folding", () => {
  const tent = { id:"tente-trek", name:"Tente Trek", kind:"camp", setupS:300, qty:1, slot:"bag" };
  const state = { status:{}, pack:{ handsFree:2, items:[tent] } };
  const view = () => renderBook("pack",state);
  assert.match(view(), /data-av="pitch" data-id="tente-trek"/);
  assert.match(view(), /5 min/);
  assert.doesNotMatch(view(), /Transport uniquement/);
  assert.match(view(), /Voir en 3D/);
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

test("sleep at camp shows a private estimate, countdown and the recorded outcome", () => {
  const camp = {id:"tente-trek", name:"Tente Trek", remaining:1};
  const night = {shelter:camp.name,duvet:"Duvet Été",pad:null,qualityPct:62,weatherMissing:true};
  const state = {status:{camp},pack:{items:[],handsFree:2},night};
  const view = () => renderBook("pack",state);
  assert.doesNotMatch(view(),/data-av="camp-sleep"/);
  camp.remaining = 0;
  assert.match(view(),/data-av="camp-sleep" data-id="tente-trek"/);
  assert.match(view(),/Duvet Été/);
  assert.match(view(),/Sans matelas/);
  assert.match(view(),/62 %/);
  assert.match(view(),/Météo indisponible/);
  state.status.rest = {kind:"sleep",remaining:85};
  assert.match(nextStep(state.status),/Sommeil.*01:25/);
  assert.doesNotMatch(view(),/data-av="(camp-sleep|fold)"/);
  const html = renderBook("report",{journey:{},history:[{at:1780000000,cause:"Sommeil en bivouac",camp:night}]});
  assert.match(html,/Duvet Été/);
  assert.match(html,/62 %/);
});

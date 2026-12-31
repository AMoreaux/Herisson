import test from "node:test";
import assert from "node:assert/strict";
import { renderBook } from "./adventure-carnet.js";
import { awakening, nightForecast, previewNext, stayPlan } from "./adventure-night.js";
import { mealAdvice, refuge, sleepLabel } from "./adventure-services.js";

const nextTrip = { id: "lake", name: "Lac <gelé>", seconds: 900, supplies: { needG: 65 } };
const reading = (legs, carbs) => ({ current: { legs, carbs, arms: 980, mental: 910, cardio: 990 } });
const nights = Array.from({ length: 5 }, (_, i) => ({
  hours: 4 + i, seconds: (4 + i) * 3600 / 3.25,
  scene: Date.UTC(2026, 0, 3, 10 + i) / 1000, daylightS: 1000 - 50 * i,
  sleep: reading(500 + i * 100, 550), halfBoard: reading(500 + i * 100, 730),
  weather: { label: "Nuages", temp: -4, wind: 33 },
}));
const here = { id: "refuge:way/63820853", guarded: true, meal: true };

test("préparer le lendemain garde le choix pour le séjour sans lancer une sortie", t => {
  const values = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "sessionStorage", descriptor);
    else delete globalThis.sessionStorage;
  });
  const plan = stayPlan("a", "hut");
  Object.assign(plan, { id: "lake", hours: 5 });
  plan.save();
  assert.equal(stayPlan("a", "hut").id, "lake");
  assert.equal(stayPlan("a", "hut").hours, 5);
  assert.equal(stayPlan("b", "hut").id, undefined);
  assert.equal(stayPlan("a", "other").hours, undefined);
  const calls = [];
  assert.deepEqual(previewNext(plan.id, (...args) => { calls.push(args); return nextTrip; }), nextTrip);
  assert.deepEqual(calls, [["preview", { id: "lake", outing: true }]]);
  assert.equal(previewNext("closed", () => { throw Error("closed"); }), null);
  plan.clear();
  assert.equal(stayPlan("a", "hut").hours, undefined);
});

test("le curseur affiche la durée prévue par le moteur ou à défaut celle de l’horloge du jeu", () => {
  assert.equal(sleepLabel(4, nights), "4 h · ≈ 1 h 14 min en temps réel");
  assert.equal(sleepLabel(5), "5 h · ≈ 1 h 32 min en temps réel");
  assert.equal(sleepLabel(8, [{ hours: 8, seconds: 9000 }]), "8 h · ≈ 2 h 30 min en temps réel");
});

test("dortoir, les cinq projections annoncent récupération, repas, météo et nuit en route", () => {
  const s = { here, nights };
  const brief = hours => nightForecast(s, { nextTrip, sleepHours: hours });
  assert.equal(brief(4).match(/<th scope="row">\d h/g).length, 5);
  assert.match(brief(4), /<tr aria-current="true"><th scope="row">4 h/);
  assert.match(brief(8), /<tr aria-current="true"><th scope="row">8 h/);
  assert.doesNotMatch(brief(8), /<details|<summary/);
  assert.match(brief(4), /Lac &lt;gelé&gt;.*11:00.*11:48.*Nuages · -4 °C · vent 33 km\/h.*Forme ≈ 50 %.*55 % · 73 % en demi-pension/s);
  assert.doesNotMatch(brief(4), /Prévois une frontale/);
  assert.match(brief(8), /15:00.*15:48.*Prévois une frontale.*Forme ≈ 90 %/s);
  assert.doesNotMatch(nightForecast({ nights: [{ ...nights[0], halfBoard: null }] }, {}), /demi-pension|morning-trip/);
  assert.equal(nightForecast({}, {}), "");
});

test("seul un réveil réel dans ce refuge propose les actions du matin", () => {
  const s = { journey: { last: { hutWake: { hours: 4, dry: true, breakfast: true } } }, status: { room: here.id } };
  const ui = { nextTrip, morning: { ...nights[0], before: 38, after: 68 } };
  assert.match(awakening(s, ui), /38 % → 68 %.*Tenue sèche.*Petit-déjeuner pris.*wardrobe.*kitchen.*Lac &lt;gelé&gt;/s);
  delete ui.morning.before;
  s.journey.last.at = ui.morning.scene - 5400;
  assert.match(awakening(s, ui), /Réveil à 09:30 · 4 h de repos.*Maintenant à 11:00 · Nuages.*Forme · 68 %/s);
  s.pack = { items: [{ qty: 1, slot: "worn", wetPct: 12, name: "Veste" }] };
  assert.match(awakening(s, ui), /Séchage en cours · Veste/);
  assert.equal(awakening(s, {}), "");
  delete s.journey.last.hutWake;
  assert.equal(awakening(s, ui), "");
});

test("le gardien retrouve le D+ de la sortie précédente après une nuit de récupération", () => {
  const journey = { drops: 10, last: { restOnly: true, ascentM: 0 } };
  const s = { here, journey, offers: [], status: {}, pack: { items: [], shop: [] } };
  assert.doesNotMatch(renderBook("advice", s), /Dernière étape/);
  journey.lastStage = { ascentM: 735 };
  assert.match(renderBook("advice", s), /Dernière étape · 735 m/);
});

test("la suggestion respecte le budget, la digestion, le trajet et le choix manuel", () => {
  const shop = [20, 45, 70].map((carbsG, i) => ({ kind: "meal", carbsG, available: true,
    price: carbsG, name: "Plat " + i, id: ["soupe", "repas-chaud", "menu-montagnard"][i] }));
  const vitals = reading(600, 150);
  assert.equal(mealAdvice(shop, vitals, nextTrip).item, shop[2]);
  assert.equal(mealAdvice(shop, vitals).item, shop[1]);
  assert.equal(mealAdvice(shop, reading(500, 930)).item, undefined);
  assert.equal(mealAdvice(shop, { ...vitals, digestion: "nausea" }).item, undefined);
  assert.equal(mealAdvice(shop, { ...vitals, digestingG: 72 }).item, undefined);
  const s = { here, journey: { drops: 50 }, pack: { shop, items: [], sipMl: 150 } };
  const view = meal => refuge("kitchen", s, { vitals, nextTrip, meal });
  assert.match(view(), /Lac &lt;gelé&gt; · Plat 1.*Soupe de l’Hospice.*value="repas-chaud" checked/s);
  assert.match(view("soupe"), /value="soupe" checked/);
  assert.doesNotMatch(view(""), / checked/);
  s.journey.drops = 0;
  assert.doesNotMatch(view(), / checked/);
});

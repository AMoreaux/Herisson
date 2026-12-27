import { test } from "node:test";
import assert from "node:assert/strict";
import { localHuts, maiaReply } from "./adventure-maia.js";

const live = { journal: { room: "refuge:way/63820853" }, weather: { temp: 4, label: "Pluie" } };
const offers = [
  { id: "hospice-loop", name: "Boucle de l’Hospice", kind: "loop" },
  { id: "lac", name: "Lac bleu", kind: "lac" },
  { id: "col", name: "Col du Portillon", kind: "col" },
  { id: "sommet", name: "Pic de Sauvegarde", kind: "sommet" },
  { id: "refuge", name: "Refuge du Maupas", kind: "refuge" },
];
const route = { metres: 1400, seconds: 350, access: { minimum: 1 } };

test("chaque refuge a son histoire, un plat existant et un défi du tableau", () => {
  const dishes = new Set(["soupe", "repas-chaud", "petit-dejeuner", "menu-montagnard"]);
  assert.equal(Object.keys(localHuts).length, 6);
  for (const field of ["specialty", "story", "challenge"])
    assert.equal(new Set(Object.values(localHuts).map(local => local[field])).size, 6);
  for (const [room, local] of Object.entries(localHuts)) {
    const here = { journal: { room } };
    assert.ok(dishes.has(local.meal));
    const greeting = maiaReply("local", here, { here: { meal: false } });
    assert.ok(greeting.text.includes(local.specialty));
    assert.equal(greeting.text.includes("fermé"), local.meal !== "petit-dejeuner");
    assert.match(greeting.actions.join(""), /data-av="kitchen"/);
    const target = offers.find(o => o.kind === local.kinds[0]);
    const mission = maiaReply("mission", here, { offers }, (op, params) => {
      assert.equal(op, "preview");
      assert.deepEqual(params, { id: target.id, outing: true });
      return route;
    });
    assert.ok(mission.text.includes(target.name));
    assert.ok(mission.actions[0].includes('data-av="maia-trip" data-id="' + target.id + '"'));
    assert.doesNotMatch(mission.actions.join(""), /data-av="(pin|gps|quest-start)"/);
  }
});

test("pas de nouvelle prime aujourd’hui, de défi fermé ou de faux départ", () => {
  const state = { status: { size: 1 }, offers: [
    { ...offers[0], paidToday: true },
    { ...offers[1], access: { closed: true } },
    { ...offers[1], access: { minimum: 2 } },
  ] };
  const unavailable = maiaReply("mission", live, state);
  assert.match(unavailable.text, /Aucun défi/);
  assert.doesNotMatch(unavailable.actions.join(""), /maia-trip/);
  const missing = maiaReply("mission", live, { offers }, () => { throw new Error("Hors ligne"); });
  assert.match(missing.text, /pas pu vérifier/);
  assert.doesNotMatch(missing.text, /Accepte/);
});

test("Maïa lit le trajet actif avant le projet du lendemain, la météo et les provisions", () => {
  const state = { offers, journey: { pin: "lac" }, daylightS: 300 };
  const preview = () => ({ ...route, supplies: { waterMl: 100, needMl: 350, carbsG: 15, needG: 40 } });
  const reply = maiaReply("path", live, state, preview, "col");
  assert.match(reply.text, /Pluie · 4 °C.*Lac bleu.*250 ml d’eau et 25 g de glucides/);
  assert.match(reply.actions[0], /data-id="lac"/);
  state.journey.pin = "";
  assert.match(maiaReply("path", live, state, () => route, "col").text, /Col du Portillon.*frontale/);
  assert.match(maiaReply("path", live, state, () => ({ ...route, access: { firstBlock: { reason: "Glacier" } } }), "col").text, /Glacier/);
  assert.match(maiaReply("path", live, state).text, /gardien/);
});

test("le vestiaire et les services restent accessibles depuis une réponse contextualisée", () => {
  const pack = { waterMl: 350, massG: 1250, items: [{ kind: "jacket", reserve: 1 }] };
  const bag = maiaReply("pack", live, { pack });
  assert.match(bag.text, /1,25 kg.*350 ml.*coffre/);
  assert.match(bag.actions.join(""), /data-av="wardrobe".*data-av="pack"/);
  pack.items.push({ name: "Polaire", qty: 1, wetPct: 60 });
  assert.match(maiaReply("pack", live, { pack }).text, /Polaire.*60 %.*vestiaire/);
  const vitals = { current: { carbs: 200 }, balanceMl: -200, absorbingMl: 80 };
  const condition = maiaReply("self", { ...live, vitals }, { fatigue: { legs: .68 } });
  assert.match(condition.text, /68 %.*20 %.*200 ml.*80 ml à absorber/);
  assert.match(condition.actions.join(""), /data-av="bench".*data-av="kitchen"/);
});

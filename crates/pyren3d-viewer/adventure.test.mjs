import test from "node:test";
import assert from "node:assert/strict";
import { previewMesh } from "./adventure-avatar.js";
import { lampStatus, nextStep } from "./adventure.js";
import { renderBook, routePreview, searchPlaces, storeRows, territory } from "./adventure-carnet.js";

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

test("a first approach yields to a running GPS, a decision, then a hut", () => {
  const trail = { goal: { distance: 1347, bearing: 182 } };
  assert.match(nextStep(trail, null), /La Rencluse.*1,35 km S/);
  assert.equal(nextStep(trail, 2200), "");
  assert.match(nextStep({ ...trail, guarded: true }, 10), /Boutique/);
  assert.match(nextStep({ guarded: true, rest: { kind: "sleep", remaining: 120 } }, null), /02:00/);
  assert.match(nextStep({ incident: { title: "Froid" } }, 12), /Froid/);
  assert.match(nextStep({ busy: 65 }, null), /00:20/);
});

test("lamp warning survives automatic shutdown until the battery is replaced", () => {
  assert.equal(lampStatus({ lamp: 0 }), "");
  assert.equal(lampStatus({ lamp: 0, lampPct: 90 }), "");
  assert.match(lampStatus({ lamp: 2, lampPct: 83 }), /83 %/);
  assert.match(lampStatus({ lamp: 0, lampPct: 20 }), /faible/);
  assert.match(lampStatus({ lamp: 0, lampPct: 0 }), /vide/);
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

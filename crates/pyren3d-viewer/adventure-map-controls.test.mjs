import test from "node:test";
import assert from "node:assert/strict";
import { mapScale } from "./adventure-navigation.js";
import { fallbackMap, projection, walkAllowed, walkBlock } from "./adventure-fallback.js";
import { advance, lesson } from "./adventure-tutorial.js";
import { mapPlace, mapPlayer, wallPlan } from "./adventure.js";

test("Échelle de la carte au centre de la vue", () => {
  assert.equal(mapScale(null), null);
  assert.equal(mapScale(0), null);
  assert.deepEqual(mapScale(0.6), { width: 83, text: "50 m" });
  assert.deepEqual(mapScale(12), { width: 83, text: "1 km" });
});

test("en 2D le toucher retrouve les mètres du terrain, nord en haut, même après un zoom", () => {
  for (const metres of [0.2, 0.8, 4, 60]) {
    const map = projection([-2450, 1750], [160, 223], metres);
    assert.deepEqual(map.screen(-2450, 1750), [160, 223]);
    assert.deepEqual(map.world(200, 190), [-2450 + 40 * metres, 1750 + 33 * metres]);
    const [x, y] = map.world(...map.screen(-2410, 1820));
    assert.ok(Math.hypot(x + 2410, y - 1820) < 1e-8);
  }
});

test("le glissement de la carte permet d’apprendre le premier geste sans simuler un pas", () => {
  const s = { adventure: true, map2d: true, journal: { position: [10, 20], heading: 120 } };
  const p = {};
  advance(p, s, "start");
  assert.match(lesson(p, s, "", true)[1], /Glisse sur la carte/);
  advance(p, s, "map-pan");
  assert.equal(p.step, 2);
  assert.match(lesson(p, s, "", true)[1], /Touche la carte/);
  assert.match(lesson(p, s, "", false)[1], /Clique sur la carte/);
  assert.deepEqual(s.journal.position, [10, 20]);
  assert.equal(walkAllowed(s), true);
  for (const key of ["room", "rest", "incident", "distress", "sight", "campPreview", "busy", "waiting", "camp"])
    assert.equal(walkAllowed({ ...s, journal: { ...s.journal, [key]: true } }), false, key);
  assert.equal(walkAllowed(null), false);
  assert.equal(walkAllowed({ ...s, paused: true }), false);
  assert.equal(walkAllowed({ ...s, idlePaused: true }), false);
});

test("en 2D la raison d’un arrêt indique comment retrouver la marche", () => {
  const reason = (journal = {}, s = {}) => walkBlock({ adventure: true, journal: { position: [1, 2], ...journal }, ...s });
  assert.match(reason({}, { paused: true }), /Reprendre/);
  assert.match(reason({ rest: true }), /repos/);
  assert.match(reason({ busy: true }), /geste/);
  assert.match(reason({ incident: true }), /imprévu/);
  assert.match(reason({ waiting: true }), /cordée/);
  assert.match(reason({ sacs: { active: true } }), /passage technique/);
  assert.match(reason({ rock: { section: 1, total: 3 } }), /passage technique/);
  assert.equal(reason({ rock: { section: 3, total: 3 } }), "");
});

test("en 2D une seule carte suit la session et seul un clic simple ordonne de marcher", t => {
  const globals = ["document", "window", "requestAnimationFrame"];
  for (const key of globals) {
    const previous = globalThis[key];
    t.after(() => previous === undefined ? delete globalThis[key] : globalThis[key] = previous);
  }
  const dataset = { renderMode: "2d" };
  const context = new Proxy({
    createRadialGradient: () => ({ addColorStop() {} }),
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 320, clientHeight: 600, setAttribute() {}, setPointerCapture() {}, getContext: () => context,
  });
  let mounted = 0;
  globalThis.window = new EventTarget();
  globalThis.document = {
    documentElement: { dataset }, createElement: () => canvas, getElementById: () => null,
    body: { append: () => mounted++ },
  };
  let paint;
  globalThis.requestAnimationFrame = callback => { paint = callback; return 1; };
  const actions = [];
  const feedback = [];
  const map = fallbackMap((...args) => { actions.push(args); }, reason => feedback.push(reason), () => {});
  const s = { adventure: true, journal: { position: [10, 20], rev: 1 } };
  const pointer = { button: 0, pointerId: 1, clientX: 160, clientY: 350 };
  map.update({ ...s, paused: true });
  canvas.onpointerdown(pointer);
  canvas.onpointerup(pointer);
  assert.deepEqual(feedback, [walkBlock({ ...s, paused: true })]);
  assert.deepEqual(actions, [["info", { view: "map" }]]);
  map.update(s);
  canvas.onpointerdown(pointer);
  canvas.onpointermove({ ...pointer, clientX: 210 });
  canvas.onpointerup(pointer);
  canvas.onpointerdown(pointer);
  canvas.onpointerup(pointer);
  assert.deepEqual(actions, [["info", { view: "map" }], ["map-walk", { xy: [-30, 20] }]]);
  map.control("map-layers", { bounds: [10, 20, 330, 220] });
  map.update({ ...s, camera: "map" });
  // The label renderer receives exactly the same scale and origin as the
  // terrain, even when fitting a trace and zooming between HUD updates.
  paint();
  const checkLabels = metres => {
    const [op, data] = actions.at(-1);
    assert.equal(op, "map-labels");
    assert.deepEqual(data.screen, [320, 600]);
    assert.equal(data.metres, metres);
    assert.deepEqual(data.origin, projection([170, 120], [160, 350], metres).screen(0, 0));
  };
  checkLabels(1.3);
  map.control("map-out");
  paint();
  checkLabels(1.3 / (1 / 1.5));
  // The HUD resizes the scale bar after the gesture. Reserve its new bounds
  // on the next frame, without repainting a stationary map on every tick.
  paint = null;
  map.update({ ...s, camera: "map" });
  assert.equal(typeof paint, "function");
  paint();
  paint = null;
  map.update({ ...s, camera: "map" });
  assert.equal(paint, null);
  canvas.onpointerdown(pointer);
  canvas.onpointerup(pointer);
  assert.deepEqual(actions.at(-1), ["map-walk", { xy: [170, 120] }]);
  delete dataset.renderMode;
  window.dispatchEvent(new Event("pyren3d-render-mode"));
  assert.equal(canvas.hidden, true);
  map.update(s);
  assert.equal(canvas.hidden, true);
  dataset.renderMode = "2d";
  map.update(s);
  assert.equal(canvas.hidden, false);
  assert.equal(mounted, 1);
  // In landscape the controls run down the left. The walker's map origin
  // must be in the free area, and a tap there must still target the walker.
  canvas.clientWidth = 568;
  canvas.clientHeight = 320;
  const layout = {
    "rh-mobile": { top: 70, right: 322, bottom: 284 },
    "av-direction": { top: 126, right: 558, bottom: 172 },
  };
  document.getElementById = id => layout[id] && { getBoundingClientRect: () => layout[id] };
  map.update(s);
  const centre = { ...pointer, clientX: 445, clientY: 192 };
  canvas.onpointerdown(centre);
  canvas.onpointerup(centre);
  assert.deepEqual(actions.at(-1), ["map-walk", { xy: s.journal.position }]);
  map.update(null);
  assert.equal(canvas.hidden, true);
});

test("Fiche de lieu sans GPS puis avec un trajet calculé", () => {
  const place = { kind: "refuge", name: "Aran <test>", guarded: true, distance: 45, alt: 1450 };
  const direct = mapPlace(place);
  assert.match(direct, /Aran &lt;test&gt;/);
  assert.match(direct, /45 m à vol d’oiseau/);
  assert.doesNotMatch(direct, /D\+|Repas/);
  const reference = mapPlace({ ...place, referenceOnly: true });
  assert.match(reference, /Passe sur place/);
  assert.doesNotMatch(reference, /av-pin-go/);
  const route = mapPlace({ ...place, meal: true }, { metres: 90, seconds: 40, up: 14 });
  assert.match(route, /90 m · D\+ 14 m/);
  assert.match(route, /Repas/);
  assert.doesNotMatch(route, /vol d’oiseau/);
});

test("La fiche à la porte du refuge propose d’entrer sans lancer de trajet", () => {
  const html = mapPlace({ kind: "refuge", guarded: true, name: "Hospice" }, null, true);
  assert.match(html, /Entrer au refuge/);
  assert.doesNotMatch(html, /Rejoindre|vol d’oiseau/);
});

test("la carte propose de rejoindre un joueur sans interpréter son nom comme du HTML", () => {
  const html = mapPlayer({ name: "Vic <test>", distance: 94 });
  assert.match(html, /Vic &lt;test&gt;/);
  assert.match(html, /94.*à vol d’oiseau/);
  assert.match(html, /30 m.*automatiquement/);
  assert.match(html, />Rejoindre</);
  assert.doesNotMatch(html, /<test>|Suivre/);
});

test("la carte donne l’altitude du pilote sans proposer de le rejoindre à pied", () => {
  const html = mapPlayer({ name: "Vic <test>", distance: 94, altitude: 2683.6 });
  assert.match(html, /Vic &lt;test&gt;/);
  assert.match(html, /Parapente à 2684 m/);
  assert.doesNotMatch(html, /av-pin-go|<test>/);
});

test("La préparation affiche le matériel et réserve les deux trajets au GPS", () => {
  const plan = { length: 31, gain: 23, seconds: 650, equipped: false, closure: "<gel>" };
  assert.doesNotMatch(wallPlan(plan, false), /button|<gel>/);
  const html = wallPlan(plan, true);
  assert.match(html, /équipement/);
  assert.match(html, /&lt;gel&gt;/);
  assert.match(html, /data-path="approach"/);
  assert.match(html, /data-path="bypass"/);
  assert.equal(wallPlan(null, true), "");
});

import test from "node:test";
import assert from "node:assert/strict";
import { renderBook } from "./adventure-carnet.js";

const hut = { id: "hut", kind: "refuge", name: "Refuge", prize: 50 };
const lake = { id: "lake", kind: "lac", name: "Lac", prize: 50 };
const summit = { id: "peak", kind: "sommet", name: "Pic <nord>", prize: 200 };
const gate = { weatherState: "cached", reference: "2026-12-15", minimum: 1 };
const route = (seconds, access = {}) => ({ seconds, metres: 450, up: 22, access: { ...gate, ...access } });
const fresh = () => ({
  here: { guarded: true, id: "refuge:way/220270171" },
  offers: [lake, hut, summit],
  journey: {},
  fatigue: { legs: 0.1 },
  status: { size: 1 },
  pack: { items: [], light: 0 },
  daylightS: 3600,
});
function consult(s, routes) {
  const inspected = [];
  const html = renderBook("advice", s, "", (op, { id }) => {
    inspected.push([op, id]);
    if (!routes[id]) throw new Error("Graphe incomplet");
    return routes[id];
  });
  assert.deepEqual(
    inspected,
    s.offers.map(({ id }) => ["preview", id]),
  );
  assert.doesNotMatch(html, /data-preview|<nord>|NaN|undefined/);
  return html;
}

test("guardians reuse GPS results and suggest an open alternative to an inaccessible summit", () => {
  const s = fresh();
  s.journey.pin = "peak";
  const routes = {
    lake: route(45, { closed: true }),
    hut: route(120),
    peak: route(300, {
      minimum: 3,
      firstBlock: { atM: 44, passage: "Glacier", reason: "Cordée obligatoire de 3 à 4 joueurs" },
    }),
  };
  const solo = consult(s, routes);
  assert.match(solo, /Arrêt à 44 m · Glacier · Cordée obligatoire/);
  assert.match(solo, /Ancienne météo · estimation/);
  assert.match(solo, /autre trajet possible maintenant/);
  assert.match(solo, /data-av="gps" data-id="hut"/);
  assert.doesNotMatch(solo, /data-av="gps" data-id="(lake|peak)"/);

  s.status.size = 3;
  routes.peak = route(300, { minimum: 3 });
  const group = consult(s, routes);
  assert.match(group, /Vous êtes 3 en cordée/);
  assert.match(group, /objectif épinglé est accessible/);
  assert.match(group, /data-av="gps" data-id="peak"/);

  routes.peak = route(300, { closed: true, reason: "Orage" });
  assert.doesNotMatch(consult(s, routes), /data-av="gps" data-id="peak"/);
});

test("fatigue, party waiting, missing trail graph and unstudied approaches avoid false promises", () => {
  const s = fresh();
  s.offers = [{ ...summit, access: { approaches: 0 } }];
  const routes = { peak: route(150) };
  assert.match(consult(s, routes), /Approche non validée/);
  s.offers = [summit];
  const missing = consult(s, {});
  assert.match(missing, /Je ne peux pas vérifier/);
  assert.match(missing, /Aucun trajet vérifié/);
  assert.doesNotMatch(missing, /data-av="gps"/);
  s.fatigue.legs = 0.8;
  const tired = consult(s, routes);
  assert.match(tired, /Repose-toi/);
  assert.doesNotMatch(tired, /data-av="gps"/);
  s.status.waiting = true;
  assert.match(consult(s, routes), /Attends que la cordée/);
});

test("remaining real daylight and battery are compared with the preview, without another speed multiplier", () => {
  const s = fresh();
  s.offers = [lake, hut];
  s.daylightS = 60;
  const routes = { lake: route(61), hut: route(60) };
  const today = consult(s, routes);
  assert.match(today, /Temps de jour restant · 01:00/);
  assert.match(today, /data-av="gps" data-id="hut"/);
  s.daylightS = 0;
  assert.doesNotMatch(consult(s, routes), /data-av="gps"/);
  s.pack.light = 1;
  s.pack.items = [{ kind: "lamp", slot: "worn", remainingRealS: 59 }];
  assert.match(consult(s, routes), /charge de ta frontale/);
  s.pack.items[0].remainingRealS = 60;
  assert.match(consult(s, routes), /data-av="gps" data-id="hut"/);
  s.daylightS = null;
  assert.match(consult(s, routes), /coucher du soleil indisponible/);
});

test("the guardian distinguishes equipment in storage, missing items and carried equipment", () => {
  const s = fresh();
  s.offers = [summit];
  s.pack.items = [
    { kind: "crampons", reserve: 1, qty: 0 },
    { kind: "bottle", reserve: 1, qty: 0 },
    { kind: "bottle", qty: 1 },
    { kind: "harness", slot: "bag", qty: 1 },
  ];
  s.pack.waterMl = 330;
  const html = consult(s, { peak: route(90, { crampons: true, axe: true, minimum: 2 }) });
  assert.match(html, /Crampons<\/span><b class="av-short">À reprendre dans le coffre/);
  assert.match(html, /Piolet<\/span><b class="av-short">À chercher en boutique/);
  assert.match(html, /Baudrier<\/span><b class="av-short">À enfiler/);
  assert.match(html, /Tu emportes 330 ml/);
  assert.doesNotMatch(html, /data-av="gps"|flasque est dans le coffre/);
});

test("the locally calculated route outranks straight-line distance and is recomputed at consultation", () => {
  const s = fresh();
  s.offers = [lake, hut];
  const routes = { lake: route(430), hut: route(150) };
  assert.match(consult(s, routes), /data-av="gps" data-id="hut"/);
  s.journey.pin = lake.id;
  assert.match(consult(s, routes), /data-av="gps" data-id="lake"/);
  routes.lake.access.reason = "Crampons compatibles requis";
  const changed = consult(s, routes);
  assert.match(changed, /Crampons compatibles requis/);
  assert.match(changed, /data-av="gps" data-id="hut"/);
  assert.doesNotMatch(changed, /data-av="gps" data-id="lake"/);
  s.daylightS = null;
  s.sun = -5;
  assert.doesNotMatch(consult(s, routes), /data-av="gps"/);
});

test("advice does not run pathfinding outside a guarded hut, and the board keeps its deferred previews", () => {
  const s = fresh();
  const fail = () => {
    throw Error("unexpected call");
  };
  s.here.guarded = false;
  assert.match(renderBook("advice", s, "", fail), /Rejoins un gardien/);
  s.here.guarded = true;
  s.journey.animals = [];
  assert.match(renderBook("board", s, "", fail), /data-preview="lake"/);
});

test("le gardien propose la descente de repli si un autre trajet risque de bloquer sur le verglas", () => {
  const s = fresh();
  s.offers = [lake, hut];
  s.journey.pin = lake.id;
  const gear = { items: [], crampons: true, surface: "verglas" };
  const html = consult(s, {
    lake: route(45, { gear: { ...gear, risk: { atM: 44, surface: "verglas" } } }),
    hut: route(120, { gear: { ...gear, optional: true } }),
  });
  assert.match(html, /Blocage possible vers 44 m sur verglas/);
  assert.match(html, /Crampons facultatifs/);
  assert.match(html, /data-av="gps" data-id="hut"/);
  assert.doesNotMatch(html, /data-av="gps" data-id="lake"/);
});

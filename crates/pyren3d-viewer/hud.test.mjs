import test from "node:test";
import assert from "node:assert/strict";
import { elapsed, remaining, upcoming, packRows, effortMarkup, raceMenuBlocked, resourceWarning, trailView } from "./hud.js";

test("the simulation timer keeps hours past midnight", () => {
  assert.equal(elapsed(65), "00:01:05");
  assert.equal(elapsed(27 * 3600 + 5), "27:00:05");
});

test("remaining ascent interpolates cumulative climbs and stays constant downhill", () => {
  const track = [
    [0, 1500, 0],
    [100, 1540, 40],
    [200, 1520, 40],
    [300, 1530, 50],
  ];
  assert.equal(remaining(track, 0), 50);
  assert.equal(remaining(track, 50), 30);
  assert.equal(remaining(track, 150), 10);
  assert.equal(remaining(track, 300), 0);
  assert.equal(remaining(track, 301), 0);
  assert.equal(remaining([], 10), 0);
});

test("upcoming opportunities are ordered along the route, including uncertain sources", () => {
  const points = {
    water: [
      { m: 10, potable: true },
      { m: 350, potable: false },
    ],
    huts: [{ m: 230, name: "Refuge" }],
  };
  const next = upcoming(points, 100);
  assert.deepEqual(
    next.map((e) => e.m),
    [230, 350],
  );
  assert.match(next[1].title, /inconnue/);
  assert.equal(upcoming(null, 0).length, 0);
  assert.equal(upcoming(points, 500).length, 0);
});

test("worn and packed items retain their original indices and individual water levels", () => {
  const pack = {
    layers: [
      { name: "Polaire", index: 0, worn: false, g: 290, after: { state: "chaud" } },
      { name: "Veste", index: 1, worn: true, g: 210, after: { state: "froid", wet: true } },
    ],
    change: 30,
    gear: [{ name: "Makalu", key: "crampons", label: "Crampons", worn: false, g: 935 }],
    water: [0, 350].map((ml, i) => ({ name: "Flasque", number: i + 1, ml, max: 500, sip: 150 })),
    food: [{ name: "<gel>", qty: 2, g: 30 }],
  };
  const rows = packRows(pack, { crampons: { enabled: true, detail: "2 min" } });
  assert.ok(rows.indexOf("use:layer:1") < rows.indexOf("use:layer:0"));
  assert.match(rows, /Retirer · 30 s/);
  assert.match(rows, /effort accru/);
  assert.match(rows, /Chausser/);
  assert.match(rows, /use:water:0"[^>]+disabled/);
  assert.match(rows, /use:water:1"[^>]+>Boire 150 ml/);
  assert.match(rows, /&lt;gel&gt; × 2/);
  const paused = packRows({ ...pack, paused: true }, {});
  assert.equal((paused.match(/ disabled/g) || []).length, 6);
});

test("effort distinguishes cardiac points from cost and hides exertion while stopped", () => {
  const fatigue = {cardio:0.1, legs:0.2, arms:0.3, gut:0, thermal:0, mental:0};
  const d = {
    packed:true,worn:true,effort:0.72,hr:149,rest:55,max:185,speed:5.8,
    load: {moving:true, base:.65,grade:.08,poles:-.01,using_poles:true,
      poles_cost:-.05, leg_relief:.18,costs:{...fatigue,cardio:0.01,legs:0.02,arms:0.03}},
    fatigue,energy:.93,pending:20,deficit:.009,comfort:"confort",
  };
  const html = effortMarkup(d);
  assert.doesNotMatch(html, /Fatigue de longue durée/);
  const extended = {...d, endurance: {central: .3, peripheral: .6, metabolic: .5}, powerLoss: .15, strideLoss: .06};
  assert.match(effortMarkup(extended), /Centrale.*30 %.*Périphérique.*60 %.*Métabolique.*50 %.*réduit de 15 %.*Foulée raccourcie de 6 %/s);
  assert.doesNotMatch(effortMarkup({...extended, swimming: true}), /Foulée raccourcie/);
  assert.match(html,/−1 pt/);
  assert.match(html,/Coût \+6 %/);
  assert.match(html,/18 % de charge en moins/);
  assert.match(html,/Range les bâtons/);
  assert.doesNotMatch(html,/NaN|undefined/);
  const downhill = {...d, load: {...d.load, grade: -0.04}, ecc: .25, penalty: 0};
  assert.match(effortMarkup(downhill), /freinage fatigue tes jambes/);
  assert.match(effortMarkup({...d, ecc: .25, penalty: .03}), /Usure musculaire 25 %.*\+3 %.*Ralentir soulage/s);
  assert.doesNotMatch(effortMarkup({...downhill, swimming: true}), /freinage fatigue/);
  d.load.skill_speed_delta=.085;
  assert.match(effortMarkup(d),/rh-good">\+8,5 %/);
  d.load.skill_speed_delta=-.042;
  assert.match(effortMarkup(d),/rh-tax">−4,2 %/);
  d.load.skill_speed_delta=0;
  assert.match(effortMarkup(d),/Effet des aptitudes sur la vitesse.*>0 %/s);
  const swim={...d, swimming:true, hands:true, load:{...d.load,terrain:.09,using_poles:false}};
  const moving=effortMarkup(swim);
  assert.match(moving,/Résistance de l’eau/);
  assert.match(moving,/Brasse/);
  assert.doesNotMatch(moving,/Passage technique/);
  assert.match(effortMarkup({...swim,speed:0}),/Nage sur place/);
  d.load.moving=false;
  d.load.using_poles=false;
  const stopped=effortMarkup(d);
  assert.match(stopped,/Récupération/);
  assert.doesNotMatch(stopped,/Effort cardiaque|Coût \+|charge en moins|Effet des aptitudes/);
});
test("effort has a pre-start state",()=>{
  assert.match(effortMarkup({waiting:true}),/départ/);
});

test("an open refuge, its destination preview and the player list do not dismiss race menus", () => {
  const visible = new Set(["refuge-card", "dest-card", "mp-panel"]);
  const lookup = (id) => ({ hidden: !visible.has(id) });
  assert.equal(raceMenuBlocked(true, lookup), false);
  assert.equal(raceMenuBlocked(false, lookup), true);
  for (const id of ["sortie-overlay", "sortie-bilan", "help", "sac-dialog", "auth-dialog", "profil-dialog", "tour"]) {
    visible.add(id);
    assert.equal(raceMenuBlocked(true, lookup), true, id);
    visible.delete(id);
    assert.equal(raceMenuBlocked(true, lookup), false, id);
  }
});

test("Trail uses the compact HUD from the first frame until the end of the outing", () => {
  assert.equal(trailView(null), "off");
  assert.equal(trailView({discovery:true}), "discovery");
  assert.equal(trailView({ready:true, time:0}), "ready");
  assert.equal(trailView({ready:false, time:0}), "race");
  assert.equal(trailView({paused:true, auto:true}), "race");
});

test("Trail only surfaces urgent reserves and clears them after recovery", () => {
  const fine = { energy: 0.85, breath: 0.8, capacity: 2, water: 1.1 };
  assert.equal(resourceWarning(fine), "");
  assert.equal(resourceWarning({ ...fine, capacity: 0, water: 0 }), "");
  assert.match(resourceWarning({ ...fine, breath: 0.3 }), /Réserve intense/);
  assert.match(resourceWarning({ ...fine, energy: 0.25 }), /Énergie/);
  assert.match(resourceWarning({ ...fine, water: 0.3 }), /Eau/);
  assert.equal(resourceWarning({ ...fine, water: 0 }), "Plus d’eau");
  assert.equal(resourceWarning(fine), "");
});

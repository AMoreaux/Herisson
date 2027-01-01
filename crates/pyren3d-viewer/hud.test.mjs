import { actionEffect, pocketKeys, equipmentSlots, handDestinationError, pageAfterSwipe, storageOptions, storedQuantity } from "./hud-hands.js";
import test from "node:test";
import assert from "node:assert/strict";
import { adventureClock, adventureSheet, fatigueLevel, paintAdventure, panoramaReady, slopePercent } from "./adventure-hud.js";
import { walkBanner, gpsSummary, pipIndicators, gaugeReadings, quickActions, riverAction, followAction, elapsed, remaining, upcoming, packRows, drinkReceipt, effortSections, raceMenuBlocked, hungerWarning, resourceWarning, seatWarning, trailView } from "./hud.js";

test("panorama only opens when a walker is still in an outdoor adventure view", () => {
  const still = { adventure: true, camera: "chase", velocity: 0, journal: {} };
  for (const camera of ["chase", "orbit", "drone", "eyes"]) {
    assert.equal(panoramaReady({ ...still, camera }), true);
  }
  for (const change of [
    { camera: "map" }, { camera: "free" }, { velocity: 0.1 }, { walkRemaining: 0 },
    { walkRemaining: 500 }, { swimming: true }, { paused: true }, { fork: true },
    { adventure: false }, { seated: true }, { journal: null }, { quick: { busy: true } },
  ]) assert.equal(panoramaReady({ ...still, ...change }), false, JSON.stringify(change));
  assert.equal(panoramaReady(null), false);
  assert.equal(panoramaReady({ ...still, journal: { wake: { progress: .5 } } }), false);
});

test("alerts and active tasks keep the adventure controls on screen", () => {
  const ready = journal => panoramaReady({ adventure: true, velocity: 0, camera: "drone", journal });
  assert.equal(ready({ camp: { remaining: 0 }, lampPct: 90 }), true);
  for (const journal of [
    { campPreview: true }, { busy: 1 }, { rest: {} }, { sight: 3 }, { room: "hut" }, { waiting: true },
    { distress: {} }, { incident: {} }, { effect: {} }, { cold: { alert: true } }, { cold: { danger: true } },
    { cold: { blanket: 20 } }, { lampPct: 0 }, { lampPct: 20 },
    { camp: { cooking: {} } }, { camp: { remaining: 1 } },
  ]) assert.equal(ready(journal), false, JSON.stringify(journal));
});

test("l’assise garde les alertes visibles sans afficher les mesures ordinaires", () => {
  const trip = { adventure: true, capacity: 2, water: 1, journal: { lamp: true, lampPct: 90 } };
  assert.equal(seatWarning(trip), "");
  const journal = { cold: { alert: true, label: "Froid" }, lampPct: 0, effect: { title: "Entorse" } };
  assert.equal(seatWarning({ ...trip, water: 0, journal }), "Froid · Frontale vide · Plus d’eau · Repère un point d’eau pour pouvoir boire en chemin. · Entorse");
  assert.equal(seatWarning({ ...trip, adventure: false, water: 0, journal }), "");
});

test("la nuit, le lever suit l’heure du massif même si l’heure change avant l’aube", () => {
  const night = Date.parse("2026-03-28T22:30:00Z") / 1000;
  const sunrise = Date.parse("2026-03-29T05:47:00Z") / 1000;
  assert.deepEqual(adventureClock(night, 0, sunrise), { hour: "23:30", light: "Lever à 07:47" });
  assert.equal(adventureClock(sunrise - 1, 0, sunrise).light, "Lever à 07:47");
});

test("l’heure et le coucher du soleil suivent l’heure locale du massif", () => {
  const winter = Date.parse("2026-01-15T12:42:00Z") / 1000;
  const summer = Date.parse("2026-07-15T15:13:00Z") / 1000;
  assert.deepEqual(adventureClock(winter, 4431), { hour: "13:42", light: "Coucher à 17:42" });
  assert.deepEqual(adventureClock(summer, 4468), { hour: "17:13", light: "Coucher à 21:15" });
  assert.deepEqual(adventureClock(summer + 195, 4408), { hour: "17:16", light: "Coucher à 21:15" });
  assert.equal(adventureClock(summer, 59).light, "Coucher à 17:16");
  assert.equal(adventureClock(summer, 0).light, "Il fait nuit");
  assert.equal(adventureClock(summer, null).light, "Soleil indisponible");
});

const runner = {
  energy: 0.7, deficit: 0.005, hydrationLimit: 0.02,
  fatigue: { cardio: 0.2, legs: 0.4, arms: 0, mental: 0.1, gut: 0, thermal: 0.6 },
  comfort: "froid", weather: { temp: -2.5 },
};

test("gauges separate the body, digestion and the stock in the pack", () => {
  const before = gaugeReadings({ ...runner, water: 1, food: 25 });
  const after = gaugeReadings({ ...runner, water: 0.85, food: 0, absorbing: 0.15, digesting: 25 });
  assert.equal(before.hydration.level, 0.75);
  assert.equal(before.hydration.level, after.hydration.level);
  assert.equal(after.hydration.note, "150 ml à absorber");
  assert.equal(after.carbs.level, 0.7);
  assert.equal(after.carbs.note, "25 g à digérer");
  assert.equal(gaugeReadings({ ...runner, deficit: 0 }).hydration.level, 1);
  assert.equal(gaugeReadings({ ...runner, deficit: 0.024 }).hydration.level, 0);
});

test("thermal strain and the strongest other fatigue change independently", () => {
  const { thermal, freshness } = gaugeReadings(runner);
  assert.equal(thermal.note, "Froid · -2,5 °C");
  assert.equal(thermal.level, 0.4);
  assert.deepEqual(freshness, { level: 0.6, note: "Jambes" });
  const recovered = gaugeReadings({
    ...runner, comfort: "confort", fatigue: { ...runner.fatigue, legs: 0.1, thermal: 0.3 },
  });
  assert.equal(recovered.thermal.level, 0.7);
  assert.deepEqual(recovered.freshness, { level: 0.8, note: "Cardio" });
});

test("missing hydration and weather data are not displayed as full reserves", () => {
  const missing = gaugeReadings({ ...runner, hydrationLimit: null, weather: null, comfort: null });
  assert.equal(missing.hydration.level, null);
  assert.equal(missing.thermal.level, null);
  assert.equal(missing.thermal.note, "");
});

test("Auto launches only with a route, pauses playback and resumes without changing decision mode", () => {
  const race = { free: true, canFollow: true, asking: true };
  for (const blocked of [{ free: false }, { discovery: true }, { canFollow: false }, { finished: true }])
    assert.equal(followAction({ ...race, ...blocked }), null);
  assert.equal(followAction({ ...race, ready: true }).control, "autoplay");
  assert.equal(followAction(race).control, "autoplay");
  const auto = { ...race, auto: true };
  assert.equal(followAction(auto).icon, "pause");
  assert.equal(followAction(auto).control, "pause");
  const resume = followAction({ ...auto, paused: true });
  assert.equal(resume.control, "pause");
  assert.equal(resume.icon, "play");
});

const running = {
  free: true, water: 0.05, capacity: 1,
  quick: {
    water: { index: 1, sip: 50 },
    food: { index: 3, name: "Gel", g: 25, count: 2 },
    layers: [{ index: 2, type: "veste", name: "Veste", worn: true }],
    change: 30,
    gear: [{ key: "crampons", worn: false }],
  },
};
const spikes = { key: "crampons", enabled: true, label: "Crampons · chausser", state: "arrêt 2 min" };

test("river refill is optional and shows the actual stop and filter only in a live solo run", () => {
  const refill = { key: "ravitailler", enabled: true, river: { seconds: 40, filter: false } };
  assert.equal(riverAction(running, [refill]), "Remplir les flasques · arrêt 40 s");
  assert.equal(riverAction({ ...running, auto: true }, [{ ...refill, river: { seconds: 20, filter: true } }]),
    "Remplir et filtrer · arrêt 20 s");
  for (const state of [{ paused: true }, { ready: true }, { free: false }, { finished: true },
    { discovery: true }, { quick: { busy: true } }]) {
    assert.equal(riverAction({ ...running, ...state }, [refill]), "");
  }
  for (const buttons of [[], [{ ...refill, enabled: false }], [{ ...refill, river: null }],
    [refill, { key: "vetement", progress: 0 }]]) {
    assert.equal(riverAction(running, buttons), "");
  }
});

test("shortcuts target the live pack and show remaining water, portions and equipment", () => {
  const slots = quickActions(running, [spikes]);
  assert.equal(slots.water.index, 1);
  assert.equal(slots.water.label, "Boire 50 ml");
  assert.equal(slots.food.index, 3);
  assert.equal(slots.food.badge, "×2");
  assert.equal(slots["layer-2"].index, 2);
  assert.match(slots["layer-2"].label, /Retirer · Veste · arrêt 30 s/);
  assert.equal(slots.crampons.enabled, true);
  assert.equal(slots.crampons.badge, "Crampons");
  assert.equal(quickActions(running, [{ ...spikes, enabled: false }]).crampons.enabled, false);
});

test("missing supplies, pauses and pending decisions cannot spend inventory", () => {
  for (const state of [{ paused: true }, { quick: { ...running.quick, busy: true } }]) {
    const slots = quickActions({ ...running, ...state }, [spikes]);
    assert.equal(Object.keys(slots).length, 4);
    assert.ok(Object.values(slots).every(a => !a.enabled));
  }
  for (const state of [{ ready: true }, { free: false }, { finished: true }])
    assert.deepEqual(quickActions({ ...running, ...state }, [spikes]), {});
});

test("only carried items occupy slots, with fixed keys and a click target for every layer", () => {
  const layers = ["veste", "polaire", "short", "pantalon", "veste"].map((type, index) =>
    ({ type, index, name: "Article " + index, worn: false }));
  const gear = ["batons", "piolet", "crampons"].map(key => ({ key, worn: false }));
  const buttons = gear.map(g => ({ ...g, enabled: true }));
  const slots = quickActions({ ...running, quick: { ...running.quick, layers, gear } }, buttons);
  assert.deepEqual(Object.values(slots).map(a => a.key), ["3", "4", "5", "6", "7", "8", "9", "0", undefined, undefined]);
  assert.deepEqual([slots.crampons.key, slots.batons.key, slots.piolet.key], ["6", "7", "8"]);
  for (const { index, name } of layers) {
    const slot = slots["layer-" + index];
    assert.equal(slot.kind, "layer");
    assert.equal(slot.enabled, true);
    assert.equal(slot.index, index);
    assert.ok(slot.label.includes(name));
  }
  assert.notEqual(slots["layer-0"].art, slots["layer-1"].art);
  assert.deepEqual(quickActions({ free: true, quick: {} }, buttons), {});
  const empty = quickActions({ ...running, quick: { hasFood: true } }, buttons);
  assert.deepEqual(Object.keys(empty), ["water", "food"]);
  assert.ok(Object.values(empty).every(a => a.badge === "Vide" && !a.enabled));
});

test("poles need free hands and remain stowable", () => {
  const batons = { key: "batons", enabled: true };
  const slot = gear => quickActions({ free: true, quick: { gear } }, [batons]).batons;
  assert.equal(slot([batons]).enabled, true);
  assert.equal(slot([{ ...batons, hands: true }]).enabled, false);
  assert.equal(slot([{ ...batons, hands: true, worn: true }]).enabled, true);
  const blocked = slot([batons, { key: "piolet", worn: true }]);
  assert.equal(blocked.enabled, false);
  assert.match(blocked.label, /piolet/);
});

test("only the specific item being changed shows progress, even with multiple layers", () => {
  const quick = { ...running.quick, layers: [
    { type: "veste", index: 0, name: "Coupe-vent", worn: true },
    { type: "polaire", index: 1, name: "Polaire", worn: true, changing: true },
  ] };
  for (const [key, id] of [["vetement", "layer-1"], ["crampons", "crampons"]]) {
    const slots = quickActions({ ...running, quick }, [{ key, enabled: true, progress: 0.25, state: "Changement de couche · 15 s" }]);
    assert.ok(Object.values(slots).every(a => !a.enabled));
    assert.equal(slots[id].badge, "25 %");
    assert.match(slots[id].label, /Action en cours/);
    assert.ok(Object.values(slots).every(a => !a.label.includes("15 s")));
    assert.equal(Object.values(slots).filter(a => a.progress != null).length, 1);
  }
});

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
  assert.doesNotMatch(packRows({ ...pack, busy: true }, {}), /Retirer · 30 s/);
  assert.match(rows, /effort accru/);
  assert.match(rows, /Chausser/);
  assert.match(rows, /use:water:0"[^>]+disabled/);
  assert.match(rows, /use:water:1"[^>]+>Boire 150 ml/);
  assert.match(rows, /&lt;gel&gt; × 2/);
  const paused = packRows({ ...pack, paused: true }, {});
  assert.equal((paused.match(/ disabled/g) || []).length, 6);
});

test("the drink receipt identifies the actual flask and volume, even for the final partial sip", () => {
  assert.equal(drinkReceipt(49.9999, { name: "Flasque", number: 2 }), "Flasque n°2 · 50 ml bus · absorption progressive");
  assert.equal(drinkReceipt(150), "150 ml bus · absorption progressive");
});

const effortMarkup = (...args) => Object.values(effortSections(...args)).join("");

test("effort distinguishes cardiac points from cost and hides exertion while stopped", () => {
  const fatigue = {cardio:0.1, legs:0.2, arms:0.3, gut:0, thermal:0, mental:0};
  const d = {
    packed:true,worn:true,effort:0.72,hr:149,rest:55,max:185,speed:5.8,
    load: {moving:true, base:.65,grade:.08,poles:-.01,using_poles:true,
      poles_cost:-.05, leg_relief:.18,costs:{...fatigue,cardio:0.01,legs:0.02,arms:0.03}},
    fatigue,energy:.93,pending:20,deficit:.009,comfort:"confort",
  };
  const html = effortMarkup(d);
  const adventure = effortMarkup(d, true);
  assert.match(adventure, /Fatigue · Bras/);
  assert.match(adventure, /Jambes<\/span>.*Faible.*\+2 %/);
  assert.doesNotMatch(adventure, /<b>20 %<\/b>/);
  assert.match(html, /Jambes<\/span>.*<b>20 %<\/b>/);
  assert.doesNotMatch(effortMarkup({ ...d, fatigue: { ...fatigue, mental: 0.3 } }, true), /Fatigue · Bras/);
  assert.doesNotMatch(html, /Fatigue de longue durée|Fatigue des efforts intenses/);
  assert.match(effortMarkup({...d, overload: .24}), /Fatigue des efforts intenses · 24 %/);
  assert.doesNotMatch(effortMarkup({...d, overload: .24, swimming: true}), /Fatigue des efforts intenses/);
  const extended = {...d, endurance: {central: .3, peripheral: .6, metabolic: .5}, powerLoss: .15, strideLoss: .06};
  assert.match(effortMarkup(extended), /Centrale.*30 %.*Périphérique.*60 %.*Métabolique.*50 %.*réduit de 15 %.*Foulée raccourcie de 6 %/s);
  assert.doesNotMatch(effortMarkup({...extended, swimming: true}), /Foulée raccourcie/);
  assert.match(html,/−1 pt/);
  assert.match(html,/Coût \+6 %/);
  assert.match(html,/18 % de charge en moins/);
  const transfer = effortMarkup({...d, poleShare: .15});
  assert.match(transfer, /15 % du poids sur les bâtons/);
  assert.doesNotMatch(transfer, /18 % de charge en moins/);
  for (const poleShare of [0, null]) {
    assert.doesNotMatch(effortMarkup({...d, poleShare}), /du poids sur les bâtons|de charge en moins/);
  }
  assert.match(html,/Range les bâtons/);
  assert.doesNotMatch(html,/NaN|undefined/);
  const downhill = {...d, load: {...d.load, grade: -0.04}, ecc: .25, penalty: 0};
  const { overview, factors, fatigue: details } = effortSections({ ...downhill, capped: true });
  assert.match(overview, /72 %.*En descente.*freiner/s);
  assert.doesNotMatch(overview, /Effort cardiaque|Pente| pt/);
  assert.match(factors, /Effort cardiaque.*Pente.*−4 pt/s);
  assert.match(details, /Fatigue.*Jambes.*20 %/s);
  assert.doesNotMatch(effortSections({ ...d, capped: true }).overview, /En descente/);
  assert.match(effortSections({ ...d, limit: "Réserves basses" }).overview, /Réserves basses.*La montée augmente/);
  const crisis = {...d, debt: .32, walking: true, strainReason: "déficit hydrique persistant"};
  assert.match(effortMarkup(crisis), /Dette d’effort prolongé · 32 %.*Marche imposée · déficit hydrique/s);
  assert.match(effortMarkup({...crisis, recoveryS: 42.5}), /Récupération imposée · 43 s/);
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
  assert.equal(effortSections(d).factors, "");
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
  for (const id of ["sortie-overlay", "sortie-bilan", "help", "sac-dialog", "auth-dialog", "profil-dialog"]) {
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
  assert.match(resourceWarning({ ...fine, water: 0 }), /Plus d’eau.*Repère/);
  assert.equal(resourceWarning(fine), "");
});

test("Aventure uses only the model's real-time GPS estimate and shares the pause state", () => {
  const trip = { discovery: true, adventure: true, walkRemaining: 1500, walkProfile: [48.3, 184, 137.8] };
  assert.equal(gpsSummary({ ...trip, walkProfile: [48, 184, 0] }), "1,5 km · D+ 48 m · D− 0 m");
  assert.equal(trailView(trip), "adventure");
  assert.equal(gpsSummary(trip), "1,5 km · D+ 48 m · D− 138 m");
  assert.equal(gpsSummary({ ...trip, adventureEtaS: null }), "1,5 km · D+ 48 m · D− 138 m");
  assert.equal(gpsSummary({ ...trip, adventureEtaS: 381.2, speed: 5 }), "1,5 km · D+ 48 m · D− 138 m · ≈ 6 min 22 s");
  assert.equal(gpsSummary({ ...trip, adventureEtaS: 381.2, walkPaused: true }), "1,5 km · D+ 48 m · D− 138 m · En pause");
  assert.equal(gpsSummary({ ...trip, walkRemaining: null }), "");
});

test("Aventure fatigue levels follow the rest advice and fall back after recovery", () => {
  for (const [value, label] of [
    [0, "Nulle"], [0.004, "Nulle"], [0.04, "Faible"], [0.35, "Faible"],
    [0.351, "Modérée"], [0.6, "Modérée"], [0.601, "Forte"], [0.85, "Forte"],
    [0.851, "Extrême"], [1, "Extrême"],
  ]) assert.equal(fatigueLevel(value).label, label);
});

test("walking grade uses the unrounded rise over run and disappears when swimming", () => {
  assert.equal(slopePercent({ slope: Math.tan(Math.PI / 4) }), "+100 %");
  assert.equal(slopePercent({ slope: -0.125 }), "-13 %");
  assert.equal(slopePercent({ slope: -0.001 }), "0 %");
  assert.equal(slopePercent({ slope: 0.1, swimming: true }), "");
  assert.equal(slopePercent({}), "");
  assert.equal(slopePercent({ metrics: { paceOrSlope: "6 %" } }), "6 %");
  assert.equal(slopePercent({ metrics: { paceOrSlope: "8°" } }), "");
});

test("the mobile summary keeps distance and pulse alongside the intensity readout", () => {
  const fields = { "rh-distance": "265 m", "rh-climb": "20 m", "rh-velocity": "4 km/h" };
  const hud = {
    mobile: true,
    set(key, value) {
      fields[key] = value;
    },
    read: key => fields[key],
    num: Math.round,
  };
  paintAdventure({ ...runner, hr: 123.4, slope: 0.084 }, hud);
  assert.equal(fields["rh-mini-distance"], "265 m");
  fields["rh-alt"] = "1 280 m";
  paintAdventure({ ...runner, hr: 123.4, slope: 0.084, journal: { recording: null } }, hud);
  assert.equal(fields["rh-mini-distance"], "1 280 m");
  assert.equal(fields["rh-mini-recording"], "");
  assert.equal(fields["rh-mini-hr"], "123 bpm");
  assert.equal(fields["rh-current-pace"], "4 km/h · +8 %");
  paintAdventure({ ...runner, hr: 131, fatigue: { ...runner.fatigue, legs: 0.8 }, paused: true }, hud);
  assert.equal(fields["rh-current-pace"], "En pause");
  paintAdventure({ ...runner, paused: true, journal: { recording: { paused: false } } }, hud);
  assert.equal(fields["rh-mini-recording"], "Sortie en cours");
  paintAdventure({ ...runner, journal: { recording: { paused: true } } }, hud);
  assert.equal(fields["rh-mini-recording"], "Sortie en pause");
});

test("GPS keeps distance and ascent while paused and hides after arrival", () => {
  const trip = { walkRemaining: 1500, walkProfile: [48.3, 184] };
  assert.equal(gpsSummary(trip), "1,5 km · D+ 48 m · ≈ 3 min 4 s");
  assert.equal(gpsSummary({ ...trip, speed: 3 }), "1,5 km · D+ 48 m · ≈ 19 s");
  assert.equal(gpsSummary({ ...trip, speed: 5 }), "1,5 km · D+ 48 m · ≈ 4 s");
  assert.equal(gpsSummary({ ...trip, speed: 3, walkPaused: true }), "1,5 km · D+ 48 m · En pause");
  assert.equal(gpsSummary({ walkRemaining: 15, walkProfile: [0, 7.6] }), "15 m · D+ 0 m · ≈ 8 s");
  assert.equal(gpsSummary({ walkRemaining: null }), "");
});

test("Aventure réserve les consommables aux mains et vérifie le filtre et la pause", () => {
  const s = { adventure: true, discovery: true, free: true, capacity: 0.5, water: 0.05,
    quick: { water: { sip: 50 }, food: { name: "Barre", g: 38, count: 2 },
      fill: { filter: true, allowed: false } } };
  s.quick.portions = [s.quick.food, { id: "fruit", count: 1 }];
  const actions = quickActions(s, []);
  assert.equal(actions.water, undefined);
  assert.equal(actions.food, undefined);
  assert.equal(actions.fill.enabled, false);
  assert.equal(actions.cup, undefined);
  s.quick = { cup: 150, fill: { filter: false, allowed: true } };
  const hut = quickActions(s, []);
  assert.ok(hut.cup.enabled && hut.fill.enabled && !hut.water);
  for (const blocked of [{ ...s, paused: true }, { ...s, quick: { ...s.quick, busy: true } }])
    assert.ok(Object.values(quickActions(blocked, [])).every(item => !item.enabled));
});

test("mobile action swipes leave short gestures alone and stop at either end", () => {
  assert.equal(pageAfterSwipe(0, +70), 1);
  assert.equal(pageAfterSwipe(1, +60), 2);
  assert.equal(pageAfterSwipe(2, +60), 3);
  assert.equal(pageAfterSwipe(3, +60), 3);
  assert.equal(pageAfterSwipe(1, 16), 1);
  assert.equal(pageAfterSwipe(0, 2, 8), 0);
  assert.equal(pageAfterSwipe(0, 110, 8), 1);
  assert.equal(pageAfterSwipe(1, 45, 70), 1);
  assert.equal(pageAfterSwipe(1, -42), 0);
  assert.equal(pageAfterSwipe(0, -100), 0);
});

test("equipment slots reflect the selected side, two-handed tools and worn equipment", () => {
  const axe = { id: "axe", kind: "axe" };
  const poles = { id: "pair", kind: "poles" };
  const lamp = { id: "lamp", kind: "lamp", slot: "worn" };
  const crampons = { id: "spikes", kind: "crampons", slot: "bag" };
  const slots = equipmentSlots({ items: [axe, lamp, crampons], hands: [null, "axe"], light: 1 });
  assert.deepEqual(slots.map(s => s.text), ["Équiper", "Piolet", "Éco", "Rangés"]);
  assert.deepEqual(slots.map(s => s.active), [false, true, true, false]);
  assert.deepEqual(equipmentSlots({ items: [poles], hands: ["pair", "pair"] }).map(s => s.item), [poles, poles]);
});

test("la carte garde les jauges et restaure la vue et le défilement au retour", t => {
  const sheet = { offsetTop: 700 };
  const viewport = { clientHeight: 800, dataset: {}, getBoundingClientRect: () => ({ top: 0 }) };
  const content = { scrollTop: 32 };
  const pages = { current: 0, show(index) { this.current = index; content.scrollTop = 0; } };
  let resize;
  t.after(() => { delete globalThis.ResizeObserver; });
  globalThis.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  };
  const controls = adventureSheet(sheet, content, viewport, pages);
  controls.map(true);
  assert.equal(pages.current, 0);
  assert.equal(content.scrollTop, 32);
  assert.equal(viewport.dataset.mapWindow, "0.15,0.86");
  pages.show(2);
  sheet.offsetTop = 212;
  resize();
  controls.map(true);
  assert.equal(viewport.dataset.mapWindow, "0.15,0.25");
  controls.map(false);
  assert.equal(pages.current, 0);
  assert.equal(content.scrollTop, 32);
  assert.equal(viewport.dataset.mapWindow, undefined);
  pages.show(1);
  controls.map(true);
  assert.equal(pages.current, 3);
  controls.map(false);
  assert.equal(pages.current, 1);
});

test("un détour conserve le nom du trajet et distingue arrêt et annulation", () => {
  const walk = { adventure: true, suspendedWalk: "Boucle des prairies", walkName: "À vue" };
  assert.deepEqual(walkBanner({ ...walk, walkRemaining: 42 }), {
    active: true, resume: true, name: "Boucle des prairies", detail: "Détour · 42 m",
  });
  assert.deepEqual(walkBanner(walk), {
    active: false, resume: true, name: "Boucle des prairies", detail: "Guidage en pause",
  });
  assert.deepEqual(walkBanner({ ...walk, journal: { following: "bob" } }), {
    active: false, resume: true, name: "Boucle des prairies", detail: "Suivi du partenaire",
  });
  assert.equal(walkBanner({ ...walk, adventure: false }), null);
  assert.equal(walkBanner({ adventure: true, walkRemaining: null }), null);
  assert.equal(walkBanner({ ...walk, suspendedWalk: null, walkRemaining: 80, walkProfile: [12, 9] }).resume, false);
});

test("Chaque main utilise sa propre gourde et signale uniquement son eau non traitée", () => {
  const clean = { id: "a", kind: "bottle", waterMl: 500 };
  const raw = { id: "b", kind: "bottle", waterMl: 120, untreated: true };
  const gear = { items: [clean, raw], hands: ["b", "a"] };
  const [left, right] = equipmentSlots(gear);
  assert.equal(left.op, "drink");
  assert.equal(left.text, "Boire 120 ml");
  assert.match(left.warning, /nausée/);
  assert.equal(right.text, "Boire 500 ml");
  assert.equal(right.warning, "");
  raw.waterMl = 0;
  assert.equal(equipmentSlots(gear)[0].op, "pack");
});

test("Une main libre ou une poudre ouvre le sac, une ration se mange directement", () => {
  const gear = { items: [{ id: "bar", kind: "food" }], hands: [null, "bar"] };
  const [left, right] = equipmentSlots(gear, [{ id: "bar", count: 2 }]);
  assert.equal(left.op, "pack");
  assert.equal(right.op, "eat");
  assert.equal(right.text, "Manger ×2");
  assert.equal(equipmentSlots(gear, [])[1].op, "pack");
});

test("Aventure conserve les options de remplissage", () => {
  const s = { adventure: true, free: true };
  s.quick = { fill: { raw: true, allowed: true } };
  assert.match(quickActions(s, []).fill.badge, /sans traiter/);
  s.quick.fill = { tablet: true, allowed: true };
  assert.equal(quickActions(s, []).fill.badge, "Purifier");
});

test("fringale warns through digestion, forced rest and imminent withdrawal", () => {
  const hunger = { level: 1 };
  const state = { vitals: { hunger } };
  assert.match(hungerWarning(state), /encas pour reconstituer/);
  state.vitals.digestingG = 12;
  assert.match(hungerWarning(state), /Digestion/);
  hunger.critical = true;
  assert.match(hungerWarning(state), /Abandon/);
  hunger.rest = 90;
  assert.match(hungerWarning(state), /repos imposé/);
  assert.doesNotMatch(hungerWarning(state), /\d/);
  delete state.vitals.hunger;
  assert.equal(hungerWarning(state), "");
});

test("accès directs avec bâtons, poche, tuyau et deux flasques distinctes", () => {
  const items = [
    { id: "gel", name: "Gel", slot: "jacket", kind: "food", qty: 2 },
    { id: "tank", name: "Poche", slot: "bag", hose: true, kind: "bottle", waterMl: 1800 },
    { id: "blue", slot: "pocket", kind: "bottle", waterMl: 500, untreated: true },
    { id: "green", slot: "pocket", kind: "bottle", waterMl: 0 },
    { id: "stored", slot: "bag", kind: "bottle", waterMl: 900 },
  ];
  items[0].handError = items[2].handError = "Libère une main.";
  const equipment = { items, hands: ["poles", "poles"], snackCapacity: 2 };
  const s = { adventure: true, free: true, quick: { equipment } };
  const slots = quickActions(s, []);
  assert.deepEqual(Object.values(slots).map(a => [a.key, a.kind, a.itemId]), [
    ["3", "eat", "gel"], ["4", "drink", "tank"], ["5", "drink", "blue"], ["6", "drink", "green"],
  ]);
  assert.match(slots["flask-1"].badge, /nausée/);
  assert.doesNotMatch(slots.hose.badge, /nausée/);
  assert.equal(slots.hose.enabled, true);
  assert.equal(slots.jacket.handBlocked, "Libère une main.");
  assert.equal(slots["flask-1"].enabled, false);
  assert.match(slots["flask-1"].label, /Libère une main/);
  equipment.hands = ["axe", null];
  delete items[0].handError;
  assert.ok(quickActions(s, []).jacket.enabled);
  equipment.handActivity = "Corde";
  items[0].handError = "Rejoins le relais.";
  assert.ok(equipmentSlots(equipment).every(slot => slot.fixed));
  assert.equal(quickActions(s, []).jacket.enabled, false);
  assert.ok(quickActions(s, []).hose.enabled);
  assert.equal(slots["flask-2"].enabled, false);
  assert.ok(Object.values(quickActions({ ...s, paused: true }, [])).every(a => !a.enabled));
  items.shift();
  assert.equal(quickActions(s, []).jacket, undefined);
  equipment.snackCapacity = 0;
  assert.equal(quickActions(s, []).jacket, undefined);
});

test("seuls les rangements accessibles donnent un raccourci pendant la marche", () => {
  const items = [
    {id:"bar",slot:"shortleft",qty:1,kind:"food",quick:true},
    {id:"gel",slot:"rear",qty:1,kind:"food",quick:false},
    {id:"blue",slot:"sideleft",kind:"bottle",waterMl:300,quick:false},
    {id:"red",slot:"flaskright",kind:"bottle",waterMl:400,quick:true},
  ];
  const state = {free:true,adventure:true,quick:{equipment:{items}}};
  assert.deepEqual(Object.keys(quickActions(state,[])),["flask-2","shortleft"]);
  items[2].quick = true;
  assert.equal(quickActions(state,[]).sideleft.itemId,"blue");
});

test("adventure PiP uses the massif clock and the signed water balance", () => {
  const s = { adventure: true, scene: Date.UTC(2026, 5, 21, 21, 50) / 1000,
    walkRemaining: 1500, adventureEtaS: 200,
    vitals: { balanceMl: -730, current: { water: -500, carbs: 250 } } };
  const result = pipIndicators(s);
  assert.equal(result.route, "1,5 km restants · Arrivée ≈ 00:00");
  assert.deepEqual(result.water, { text: "−730 ml", level: 25, alert: false });
  assert.deepEqual(result.energy, { text: "25 %", level: 25, alert: true });
  assert.equal(pipIndicators({ ...s, walkPaused: true }).route, "1,5 km restants");
  assert.equal(pipIndicators({ ...s, adventureEtaS: null }).route, "1,5 km restants");
  assert.equal(pipIndicators({ ...s, walkRemaining: 0 }).route, "");
  assert.equal(pipIndicators({ ...s, adventure: false }), null);
  assert.equal(pipIndicators({ adventure: true }).water, null);
  s.vitals.current.water = -1000;
  assert.equal(pipIndicators(s).water.alert, true);
  s.vitals.current.water = 500;
  s.vitals.dilution = 1;
  assert.equal(pipIndicators(s).water.alert, true);
});

test("la barre suit les objets accessibles et garde chaque pile distincte", () => {
  const items = ["waist", "waist", "coatleft", "shortback", "bag", "rear", "sideleft"].map((slot, i) =>
    ({slot, id:"item"+i, kind:"food", name:"Gel", quick:i < 4, qty:2}));
  items.push({id:"pile",slot:"shortright",quick:true,kind:"battery",qty:1},
    {id:"couverture",slot:"shortleft",quick:true,kind:"care",qty:1},
    {id:"vide",slot:"jacket",quick:true,kind:"food",qty:0});
  const actions = Object.values(quickActions({free:true,adventure:true,quick:{equipment:{items}}}, []));
  assert.deepEqual(actions.map(a=>a.itemId), ["item0","item1","item2","couverture","pile","item3"]);
  assert.deepEqual(actions.map(a=>a.key), ["3","4","5","6","7","8"]);
  assert.equal(actions[3].kind, "blanket");
  assert.equal(actions[4].kind, "inspect");
});

test("le raccourci de la batterie annonce la charge perdue sans bloquer l’action", () => {
  const items = [{ id:"pile", name:"Pile", kind:"battery", slot:"waist", qty:1, quick:true },
    { id:"frontale", kind:"lamp", slot:"worn", qty:1, spare:"pile", chargePct:47 }];
  const action = quickActions({free:true,adventure:true,quick:{equipment:{items}}}, []).waist;
  assert.equal(action.enabled, true);
  assert.match(action.badge, /×1.*47 % perdus/);
  assert.match(action.label, /dernier rechange.*47 %/);
  Object.assign(items[1], { chargePct:100, chargeFull:false });
  assert.match(quickActions({free:true,adventure:true,quick:{equipment:{items}}}, []).waist.badge, /99 % perdus/);
  items[1].chargeFull = true;
  items[0].handError = "Libère tes deux mains.";
  const shortcut = () => quickActions({free:true,adventure:true,quick:{equipment:{items}}}, []).waist;
  assert.equal(shortcut().enabled, false);
  assert.equal(shortcut().handBlocked, undefined);
  assert.equal(shortcut().label, "La frontale est déjà chargée.");
  items[1].spare = "autre";
  assert.equal(shortcut().kind, "inspect");
  assert.equal(shortcut().enabled, true);
});

test("la ceinture et les fixations rapides montrent tous les objets sans doubler les commandes dédiées", () => {
  const items = [
    { id: "bar", slot: "bag", kind: "food" },
    { id: "mix", slot: "bag", kind: "food", powder: true },
    { id: "watch", slot: "bag", kind: "watch" },
    { id: "lamp", slot: "bag", kind: "lamp" },
    { id: "poles", slot: "strap", kind: "poles" },
    { id: "axe", slot: "strap", kind: "axe" },
    { id: "crampons", slot: "strap", kind: "crampons" },
  ].map(item => ({ ...item, quick: true, qty: 1 }));
  const s = { adventure: true, free: true, quick: { equipment: { items, hands: [null, null] } } };
  const actions = () => Object.values(quickActions(s, []));
  assert.deepEqual(actions().map(a => [a.itemId, a.kind]), [
    ["bar", "eat"], ["mix", "inspect"], ["watch", "inspect"], ["poles", "poles"], ["axe", "inspect"],
  ]);
  for (const item of items) item.quick = false;
  assert.deepEqual(actions(), []);
});

test("les bâtons gardent leur raccourci en main et exigent deux mains libres pour sortir", () => {
  const pair = { id: "kiprun", name: "Kiprun Trail", kind: "poles", slot: "strap", quick: true, qty: 1 };
  const equipment = { items: [{ id: "gel", kind: "food", slot: "waist", quick: true, qty: 1 }, pair], hands: [null, null] };
  const state = { adventure: true, free: true, quick: { equipment } };
  const actions = () => Object.values(quickActions(state, []));
  const shortcut = () => actions()[1];
  assert.equal(shortcut().badge, "Sortir");
  assert.match(shortcut().label, /Sortir les bâtons · Kiprun Trail/);
  equipment.hands[0] = "flask";
  assert.equal(shortcut().enabled, false);
  assert.match(shortcut().handBlocked, /deux mains/);

  Object.assign(pair, { slot: "hand", quick: false });
  equipment.hands = [pair.id, pair.id];
  assert.equal(shortcut().badge, "Ranger");
  assert.equal(shortcut().enabled, true);
  state.quick.busy = true;
  assert.equal(shortcut().enabled, false);
  state.quick.busy = false;
  equipment.handActivity = "En appui";
  pair.moveError = "Attends la fin du passage.";
  assert.equal(shortcut().handBlocked, pair.moveError);
  pair.slot = "bag";
  assert.deepEqual(actions().map(a => a.itemId), ["gel"]);
});

test("une purée en main et deux en poche restent visibles sans compter le fond du sac", () => {
  const item = { id: "baouw", name: "Baouw", slot: "hand", qty: 4, kind: "food", quick: false, portions: [
    { slot: "hand", qty: 1, quick: false }, { slot: "waist", qty: 1, quick: true },
    { slot: "shortleft", qty: 1, quick: true }, { slot: "bag", qty: 1, quick: false },
  ] };
  const equipment = { items: [item], hands: [null, item.id] };
  const state = { adventure: true, free: true, quick: { equipment, portions: [{ id: item.id, count: 4 }] } };
  assert.equal(equipmentSlots(equipment, state.quick.portions)[1].text, "Manger ×1");
  const actions = quickActions(state, []);
  assert.deepEqual(Object.keys(actions), ["waist"]);
  assert.equal(actions.waist.badge, "×2");
  assert.match(actions.waist.label, /en main/);
  item.portions.splice(1, 2);
  assert.deepEqual(quickActions(state, []), {});
});

test("ranger une purée libère une main même si la pile reste dans plusieurs emplacements", () => {
  const item = { id: "baouw", slot: "hand", qty: 4, kind: "food", portions: [
    { slot: "hand", qty: 2 }, { slot: "shortleft", qty: 1 }, { slot: "bag", qty: 1 },
  ] };
  const gear = { items: [item], hands: [item.id, item.id] };
  const step = { id: item.id, slot: "bag" };
  const hands = equipmentSlots(gear, [{ id: item.id, count: 4 }]);
  assert.deepEqual(hands.map(h => h.text), ["Manger ×1", "Manger ×1"]);
  assert.equal(storedQuantity(gear, step), 1);
  item.portions[0].qty--;
  item.portions[2].qty++;
  assert.equal(storedQuantity(gear, step), 2);
  item.slot = "shortleft";
  item.portions.shift();
  item.portions[1].qty++;
  assert.equal(storedQuantity(gear, step), 3);
});

test("les contraintes du moteur distinguent les gestes à une et deux mains", () => {
  const equipment = { hands:["axe",null], handErrors:{fill:"Attends la fin du passage."}, items:[
    {id:"axe",kind:"axe",slot:"hand"},
    {id:"lamp",kind:"lamp",slot:"worn",qty:1,spare:"pile",chargePct:47},
    {id:"crampons",kind:"crampons",slot:"strap",handError:"Libère tes deux mains."},
    {id:"pile",kind:"battery",slot:"waist",quick:true,qty:1,handError:"Libère tes deux mains."}
  ] };
  const slots = equipmentSlots(equipment);
  assert.equal(slots[2].blocked, undefined);
  assert.equal(slots[3].blocked, "Libère tes deux mains.");
  const actions = quickActions({free:true,adventure:true,quick:{equipment,fill:{allowed:true}}}, []);
  assert.equal(actions.waist.enabled, false);
  assert.equal(actions.waist.handBlocked, "Libère tes deux mains.");
  assert.equal(actions.fill.handBlocked, "Attends la fin du passage.");
  for (const handActivity of ["Câble","Glace","En appui","Jumelles"]) {
    assert.ok(equipmentSlots({...equipment,handActivity}).slice(0,2).every(s=>s.fixed && s.text===handActivity));
  }
});

test("les choix de la barre distinguent la main visée du geste d’utilisation", () => {
  const gear = { hands: ["axe", null] };
  const battery = { kind: "battery", slot: "waist", qty: 1, handError: "Libère tes deux mains." };
  assert.match(handDestinationError(gear, battery, "left"), /occupée/);
  assert.equal(handDestinationError(gear, battery, "right"), "");
  for (const kind of ["rope", "poles"]) {
    const tool = { kind, slot: "bag", qty: 1 };
    assert.match(handDestinationError(gear, tool, "right"), /deux mains/);
    assert.equal(handDestinationError({ hands: [null, null] }, tool, "right"), "");
  }
  const bar = { kind: "food", slot: "jacket", qty: 3 };
  assert.equal(handDestinationError(gear, bar, "right"), "");
  assert.equal(handDestinationError(gear, { ...bar, moveError: "Rejoins le relais." }, "right"), "Rejoins le relais.");
  assert.equal(handDestinationError(gear, { ...bar, slot: "hand", qty: 1 }, "left"), "");
});

test("sac plein : seuls les rangements réellement disponibles sont proposés", () => {
  const poles = {id:"poles",qty:1,slot:"hand",moves:[{slot:"bag",error:"Plein"}]};
  const flask = {id:"flask",qty:1,slot:"bag",moves:[{slot:"pocket",error:"Pris"},{slot:"flaskright"}]};
  const other = {id:"gel",qty:1,slot:"bag",moves:[{slot:"waist"},{slot:"rear"}]};
  assert.deepEqual(storageOptions([poles,flask,other],poles).map(x=>[x.tool.id,x.dest]), [["flask","flaskright"]]);
});

test("les raccourcis des poches restent attachés aux objets après consommation", () => {
  const keys = new Map();
  const gel = { itemId: "gel" }, eau = { itemId: "eau" }, fruit = { itemId: "fruit" };
  pocketKeys({ gel, eau }, keys);
  assert.deepEqual([gel.key, eau.key], ["3", "4"]);
  pocketKeys({ eau }, keys);
  assert.equal(eau.key, "4");
  pocketKeys({ fruit, eau }, keys);
  assert.deepEqual([fruit.key, eau.key], ["3", "4"]);
});

test("les objets au-delà des huit touches restent utilisables dans la barre", () => {
  const items = Array.from({ length: 10 }, (_, n) =>
    ({ id: "gel" + n, slot: "bag", name: "Gel", kind: "food", quick: true, qty: 1 }));
  const actions = quickActions({ free: true, adventure: true, quick: { equipment: { items } } }, []);
  pocketKeys(actions, new Map());
  const shortcuts = Object.values(actions);
  assert.deepEqual(shortcuts.map(a => a.itemId), items.map(i => i.id));
  assert.deepEqual(shortcuts.map(a => a.key), [..."34567890", undefined, undefined]);
  assert.ok(shortcuts.every(a => a.enabled));
});

test("les raccourcis indiquent la quantité de la gourde ou de la ration choisie", () => {
  const quick = {
    sipMl: 150, portions: [{ id: "gel", g: 25 }],
    equipment: { items: [{ id: "g", waterMl: 54 }, { id: "f", waterMl: 400 }] },
  };
  assert.equal(actionEffect(quick, "drink", "g"), "54 ml bus");
  assert.equal(actionEffect(quick, "drink", "f"), "150 ml bus");
  assert.match(actionEffect(quick, "eat", "gel"), /25 g de glucides/);
  assert.equal(actionEffect(quick, "drink", "missing"), "Gorgée prise");
});

import test from "node:test";
import assert from "node:assert/strict";
import { airReading, bearing, flightInputs, pilotAlert, relativeWind, varioTone } from "./adventure-paraglider.js";

test("the wind comes from the displayed bearing and rotates with the launch axis", () => {
  assert.equal(bearing(359.7), "N 0°");
  assert.equal(bearing(-90), "O 270°");
  const wind = heading => relativeWind({ heading, from: 270, wind: 14 });
  assert.equal(wind(270), "Face 14 km/h");
  assert.equal(wind(90), "Arrière 14 km/h");
  assert.equal(wind(0), "De gauche 14 km/h");
  assert.equal(wind(180), "De droite 14 km/h");
  assert.equal(wind(225), "Face 10 km/h · De droite 10 km/h");
});

test("releasing one pointer keeps the other brake and keyboard input", () => {
  const held = new Map([[1, "ArrowLeft"], [2, "ArrowDown"], ["ArrowRight", "ArrowRight"]]);
  assert.deepEqual(flightInputs(held), { turn: 0, brake: 1 });
  held.delete(1);
  assert.deepEqual(flightInputs(held), { turn: 1, brake: 1 });
  held.clear();
  assert.deepEqual(flightInputs(held), { turn: 0, brake: 0 });
});

test("the variometer is silent in descent and beeps higher and faster as net climb increases", () => {
  for (const speed of [-3, 0, .05]) assert.equal(varioTone(speed), null);
  const slow = varioTone(.1), fast = varioTone(4);
  assert.ok(fast.hz > slow.hz);
  assert.ok(fast.period < slow.period);
  assert.deepEqual(varioTone(6), varioTone(12));
});

test("the local air reading identifies the dominant source and strength of turbulence", () => {
  const air = { liftMps: 2.3, thermalMps: 2, ridgeMps: .3, turbulence: .3 };
  assert.equal(airReading(air), "Thermique +2,3 m/s · Turbulences faibles");
  assert.equal(airReading({ ...air, thermalMps: 0, ridgeMps: 2.3, turbulence: .4 }),
    "Ascendance de pente +2,3 m/s · Turbulences modérées");
  assert.equal(airReading({ ...air, liftMps: -1.5, turbulence: .65 }),
    "Descendance -1,5 m/s · Turbulences fortes");
});

test("an active incident takes priority over risk warnings and the reserve supersedes steering", () => {
  const f = { flow: { turbulence: .64 } };
  assert.equal(pilotAlert(f), "");
  f.flow.turbulence = .65;
  assert.match(pilotAlert(f), /Risque de fermeture/);
  f.stallRisk = .5;
  assert.match(pilotAlert(f), /Risque de décrochage/);
  assert.match(pilotAlert({ ...f, collapse: -.6 }), /à gauche · Contre à droite/);
  assert.match(pilotAlert({ ...f, collapse: .6 }), /à droite · Contre à gauche/);
  f.stalled = true;
  assert.match(pilotAlert(f), /Décrochage · Relâche/);
  f.reserve = true;
  f.reserveInflation = .45;
  assert.match(pilotAlert(f), /Ouverture du secours · 45 %/);
  f.reserveInflation = 1;
  assert.match(pilotAlert(f), /Secours ouvert/);
});

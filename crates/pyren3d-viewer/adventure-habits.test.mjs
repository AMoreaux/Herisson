import test from "node:test";
import assert from "node:assert/strict";
import { restActions, nearbyPitch } from "./adventure-inventory.js";

test("Le sac n’affiche que les gestes proposés par la tenue", () => {
  const panel = restActions({ pack: {}, habits: ["watch", "laces", "constructor", "<svg>"] });
  assert.match(panel, /data-av="habit" data-id="watch"/);
  assert.match(panel, /Refaire les lacets/);
  assert.doesNotMatch(panel, /constructor|svg|data-id="cap"/);
});

test("Les gestes du sentier cèdent la place à une action ou au refuge", () => {
  const state = { pack: {}, habits: ["scratch"] };
  assert.equal(restActions({ ...state, pack: { busyS: 1 } }), "");
  assert.equal(restActions({ ...state, status: { room: "refuge" } }), "");
  assert.equal(restActions({ pack: {} }), "");
});

test("La carte 2D et le refuge conservent leurs commandes sans gestes extérieurs", () => {
  const state = { pack: {}, habits: ["scratch"] };
  for (const direct of [false, true]) {
    assert.equal(restActions({ ...state, map2d: true }, direct), "");
    assert.equal(restActions({ ...state, status: { room: "hut" } }, direct), "");
  }
});

test("Le raccourci et le sac annoncent quand un geste changera de caméra", () => {
  for (const direct of [false, true]) {
    const render = camera => restActions({ camera, pack: {}, habits: ["scratch"] }, direct);
    for (const camera of ["map", "eyes"]) assert.match(render(camera), /Poursuite/);
    for (const camera of ["drone", "chase"]) assert.doesNotMatch(render(camera), /Poursuite/);
  }
});

test("Le blocage du moteur explique l’arrêt des gestes sans bloquer le réglage de cadrage", () => {
  const state = { pack: {}, habits: ["watch"], gestureBlock: "Arrête-toi <ici>.", details: false };
  const direct = restActions(state, true);
  assert.match(direct, /Arrête-toi &lt;ici&gt;/);
  assert.match(direct, /data-id="watch" disabled/);
  assert.match(direct, /data-gesture-details>/);
  assert.doesNotMatch(direct, /<details>/);
  assert.doesNotMatch(restActions(state), /data-gesture-details/);
});

test("Les gestes de récupération et de réglage utilisent les identifiants du moteur", () => {
  const habits = ["recover","warm","stretch","yawn","helmet","gloves","straps","poles"];
  const panel = restActions({ pack: {}, habits });
  for (const id of habits) assert.ok(panel.includes('data-id="' + id + '"'));
});

test("Le conseil de terrain distingue la position actuelle, le déplacement et les tuiles absentes", () => {
  const here = { status:"site", direction:"Est", shelter:"Tarp", slope:4, bearing:"Ouest", offset:0 };
  assert.match(nearbyPitch(here), /rester ici/);
  assert.match(nearbyPitch({ ...here, offset:12 }), /12 m .*Ouest.*actualise/);
  assert.match(nearbyPitch({status:"unknown"}), /indisponible/);
  assert.match(nearbyPitch({status:"blocked"}), /Aucun emplacement/);
});

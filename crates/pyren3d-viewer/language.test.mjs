import test from "node:test";
import assert from "node:assert/strict";
import { refuge } from "./adventure-services.js";
import { lampError, restHint, restTime } from "./adventure-ui.js";
import { savedLanguage } from "./language.js";
import { messages, translated } from "./locales/page.js";

test("the viewer accepts only supported language preferences and starts in French", () => {
  for (const value of ["fr", "en", "es", null, "", "de", "constructor", "__proto__"])
    assert.equal(savedLanguage({ getItem: () => value }), ["en", "es"].includes(value) ? value : "fr");
  assert.equal(savedLanguage({ getItem() { throw Error("blocked"); } }), "fr");
});

test("each translation retains the original variables and can be matched on screen", () => {
  const slots = text => text.match(/\{\d+\}/g) ?? [];
  const example = text => text.replace(/\{(\d+)\}/g, (_, i) => "value" + i);
  for (const [source, pair] of Object.entries(messages)) {
    assert.equal(source.trim().replace(/\s+/gu, " "), source);
    assert.equal(pair.length, 2, source);
    assert.equal(translated(example(source), "fr"), example(source));
    const variables = slots(source);
    assert.deepEqual(variables, variables.map((_, i) => "{" + i + "}"), source);
    for (const [i, language] of ["en", "es"].entries()) {
      assert.ok(pair[i].trim(), source);
      assert.deepEqual(slots(pair[i]).sort(), [...variables].sort(), source);
      assert.equal(translated(example(source), language), example(pair[i]), source);
    }
  }
});

test("live labels keep their separators, quantities and names", () => {
  assert.equal(translated("À voir · 3 000 m et plus · 85", "en"), "To visit · 3,000 m and above · 85");
  assert.equal(translated("À voir · Autres sommets · 343", "es"), "Por visitar · Otras cimas · 343");
  assert.equal(translated("Voir la fiche de Pico Perdiguero", "es"), "Ver la ficha de Pico Perdiguero");
  assert.equal(translated("  Parcours du jour · Été\n", "en"), "  Route of the day · Summer\n");
  assert.equal(translated("Météo du jour indisponible · ", "es"), "Tiempo de hoy no disponible · ");
  assert.equal(translated("Rosa $& <3 prend la tête", "en"), "Rosa $& <3 takes the lead");
  assert.equal(translated("Cumuler 1 500 m de D+", "en"), "Climb a total of 1,500 m");
  assert.equal(translated("10,7 km", "en"), "10.7 km");
  assert.equal(translated("10,7 km", "es"), "10,7 km");
  assert.equal(translated("Vall de Benasc", "es"), "Vall de Benasc");
  assert.equal(translated("Athlète", "invalid"), "Athlète");
});

test("headlamp controls and hand availability hints follow the selected language", () => {
  const lamp = { chargePct: 0 };
  const pack = { items: [{ kind: "poles", slot: "hand" }], handErrors: { light: "Libère une main." } };
  assert.equal(translated(lampError(pack, lamp, 2), "en"), "Replace the battery.");
  assert.equal(translated(lampError(pack, lamp, 0), "es"), "Tienes las manos ocupadas. Guarda los bastones.");
  pack.handActivity = "Corde";
  pack.handErrors.light = "Rejoins le relais.";
  assert.equal(translated(lampError(pack, lamp, 0), "en"), "You need a free hand. Reach the belay first.");
  assert.equal(translated("Régler la frontale · Éco", "es"), "Ajustar el frontal · Eco");
  assert.equal(translated("Frontale · Puissant · 3 % · 1 min", "en"), "Headlamp · High · 3 % · 1 min");
  assert.equal(translated("5/10 · Libère une main", "es"), "5/10 · Deja una mano libre");
});

test("sleep labels distinguish game time, elapsed time and the wake-up time", () => {
  for (const [label, en, es] of [
    ["Se réveiller · 02:27:42", "Wake up · 02:27:42", "Despertar · 02:27:42"],
    ["Réveil prévu à 06:30 · Temps réel restant", "Wake-up time 06:30 · Real time left", "Despertar previsto a las 06:30 · Tiempo real restante"],
    ["Faire une sieste · Gratuit", "Take a nap · Free", "Echar una siesta · Gratis"],
    ["Sieste de " + restTime(20), "20 min nap · ≈ 6 min in real time", "Siesta de 20 min · ≈ 6 min en tiempo real"],
    ["Dormir " + restTime(480), "Sleep for 8 h · ≈ 2 h 28 min in real time", "Dormir 8 h · ≈ 2 h 28 min en tiempo real"],
    ["Réveil à 06:30 · 4 h de repos", "Wake up at 06:30 · 4 h of rest", "Despertar a las 06:30 · 4 h de descanso"],
  ]) {
    assert.equal(translated(label, "en"), en);
    assert.equal(translated(label, "es"), es);
  }
  assert.match(translated(restHint, "en"), /close the game.*wake up early.*stage continues/);
  assert.match(translated(restHint, "es"), /cerrar el juego.*despiertas antes.*etapa continúa/);
});

test("dorm notices cover the current outing and early wake-up charges in both languages", () => {
  for (const recording of [true, false]) for (const guide of [true, false]) {
    const html = refuge("dorm", { here: { guarded: true, meal: true }, pack: {}, journey: { guide, drops: 100 }, status: { recording } }, {});
    const effects = html.match(/id="night-effects">([^<]+)/)[1];
    const en = translated(effects, "en"), es = translated(effects, "es");
    assert.match(en, recording ? /your outing ends/ : /the stage ends/);
    assert.match(es, recording ? /tu salida termina/ : /la etapa termina/);
    assert.equal(en.includes("non-refundable"), !guide);
    assert.equal(es.includes("no se reembolsa"), !guide);
  }
});

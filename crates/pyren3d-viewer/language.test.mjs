import test from "node:test";
import assert from "node:assert/strict";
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

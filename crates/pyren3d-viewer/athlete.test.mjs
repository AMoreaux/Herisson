import test from "node:test";
import assert from "node:assert/strict";
import { moveStart, zoneRows } from "./heart-zones.js";
import { identityMarkup, portrait } from "./athlete.js";

const starts = [94, 113, 140, 150, 169];

test("a boundary belongs to the zone starting there, with no gaps or duplicate bpm", () => {
  assert.deepEqual(zoneRows(starts, 188), [
    [94, 112], [113, 139], [140, 149], [150, 168], [169, 188],
  ]);
  assert.deepEqual(zoneRows(moveStart(starts, 2, 137, 188), 188).slice(1, 3), [[113, 136], [137, 149]]);
  assert.equal(starts[2], 140);
});

test("heart zone edits never cross other handles or the maximum", () => {
  for (const [i, min, max] of [[0, 30, 112], [1, 95, 139], [2, 114, 149], [3, 141, 168], [4, 151, 188]]) {
    assert.equal(moveStart(starts, i, 0, 188)[i], min);
    assert.equal(moveStart(starts, i, 300, 188)[i], max);
    assert.equal(moveStart(starts, i, min + 0.6, 188)[i], min + 1);
  }
});

test("only the optional declaration sets the portrait, even for legacy profiles", () => {
  assert.equal(portrait({}), "female");
  assert.equal(portrait({ sex: "male" }), "male");
  assert.equal(portrait({ sex: "female", runner: "male" }), "female");
  assert.equal(portrait({ sex: "male", portrait: "female" }), "male");
  assert.equal(portrait({ portrait: "male", runner: "female" }), "female");
});

test("the athlete sheet keeps the alias and optional sex without avatar controls", () => {
  const html = identityMarkup();
  for (const label of ["Sexe", "facultatif", "Non renseigné", "Femme", "Homme", "Pseudo en compétition"]) {
    assert.ok(html.includes(label));
  }
  assert.match(html, /for="runner-name"/);
  assert.match(html, /maxlength="24" autocomplete="nickname"/);
  assert.doesNotMatch(html, /Personnaliser mon avatar|Portrait|Personnage 3D|<details|<select/);
  assert.doesNotMatch(html, /required|équipement|itinéraire|sac|sortie|#course|Camille/i);
});

test("sex is an optional radio group that restores exactly one choice", () => {
  for (const sex of [undefined, null, "female", "male"]) {
    const html = identityMarkup(sex);
    const group = html.match(/<fieldset[^>]*>(.*?)<\/fieldset>/s)[1];
    assert.match(group, /<legend>Sexe <small>facultatif<\/small><\/legend>/);
    assert.doesNotMatch(group, /<select|required/);
    const buttons = [...group.matchAll(/<input type="radio" name="sex" value="([^"]*)"( checked)?>/g)];
    assert.deepEqual(buttons.map(b => b[1]), ["female", "male", ""]);
    assert.deepEqual(buttons.filter(b => b[2]).map(b => b[1]), [sex || ""]);
    assert.equal(group.match(/<svg [^>]+aria-hidden="true"/g).length, 3);
  }
});

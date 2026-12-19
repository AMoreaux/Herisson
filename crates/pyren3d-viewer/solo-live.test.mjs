import { test } from "node:test";
import assert from "node:assert/strict";
import { soloJournal } from "./race-journal.js";
import { soloActionLabel, soloCamera } from "./solo-live.js";

test("accelerating the solo clock does not shorten Auto shots or override manual views", () => {
  for (const multiplier of [1, 50]) {
    const state = (seconds) => ({ realPlayedS: seconds, time: seconds * multiplier });
    assert.equal(soloCamera("auto", state(1.6)), "chase");
    assert.equal(soloCamera("auto", state(78)), "drone");
    assert.equal(soloCamera("auto", state(90)), "chase");
    for (const view of ["map", "drone", "eyes", "chase"]) assert.equal(soloCamera(view, state(80)), view);
  }
});

test("solo pack labels reflect the inventory and the current equipment", () => {
  assert.equal(soloActionLabel({ kind: "water" }), "Boire une gorgée");
  assert.equal(soloActionLabel({ kind: "food", badge: "×4" }), "Manger (4)");
  assert.equal(soloActionLabel({ kind: "batons", worn: true }), "Ranger les bâtons");
  assert.equal(soloActionLabel({ kind: "layer", badge: "Veste", worn: false }), "Mettre la veste");
});

test("solo effort and aid choices stay in the personal actions feed", () => {
  const events = [
    { t_s: 8, m: 22, key: "effort", label: "Effort demandé · 79 %" },
    { t_s: 12, m: 31, key: "ravito", label: "Ajout au ravito · Plein d’eau" },
  ];
  const entries = soloJournal(events);
  assert.deepEqual(entries.map((item) => item.text), [events[1].label, events[0].label]);
  for (const item of entries) assert.deepEqual(item.tags, ["me", "actions"]);
});

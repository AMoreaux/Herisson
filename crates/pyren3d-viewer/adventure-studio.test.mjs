import test from "node:test";
import assert from "node:assert/strict";
import { studioControls } from "./adventure-studio.js";

test("Le montage et le rejeu conservent leurs durées indépendantes", () => {
  const state = { duration: 6, rawDuration: 24, cursor: 6, montage: true, clips: 2 };
  const ui = studioControls(state);
  assert.equal(ui.title, "Rejeu · 24,0 s");
  assert.equal(ui.time, "6,0 / 6,0 s");
  assert.equal(ui.toggle, "Revoir");
  assert.match(ui.hint, /2 plans/);
  assert.equal(ui.canReplay, true);
  assert.equal(ui.canEdit, true);
  const resumed = studioControls({ ...state, rawDuration: 0.1 });
  assert.equal(resumed.canReplay, false);
  assert.equal(resumed.canEdit, true);
});

test("Le studio signale que la cordée reste en direct, même en pause vidéo", () => {
  for (const free of [true, false]) {
    for (const cursor of [null, 2]) {
      const ui = studioControls({ duration: 3, free, cursor, group: true, partners: 1 });
      assert.match(ui.hint, /continue en direct/);
      assert.doesNotMatch(ui.hint, /en pause/);
      if (free && cursor === null) assert.match(ui.hint, /partenaires proches/);
    }
  }
  assert.match(studioControls({ duration: 0, free: true, group: true }).hint, /rapproche-toi/);
  const solo = studioControls({ duration: 0, free: true });
  assert.equal(solo.canReplay, false);
  assert.equal(solo.canEdit, false);
  assert.match(solo.hint, /en pause/);
});

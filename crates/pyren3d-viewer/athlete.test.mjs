import test from "node:test";
import assert from "node:assert/strict";
import { moveStart, zoneRows } from "./heart-zones.js";
import { athleteIdentity, avatars, avatarIcon } from "./race-avatar.js";
import { canPrefill, identityMarkup, mountAthlete, portrait, showManualForm } from "./athlete.js";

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

test("the athlete sheet keeps the editable alias and optional sex alongside the avatar", () => {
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
    const group = html.match(/<fieldset class="runner-sex">(.*?)<\/fieldset>/s)[1];
    assert.match(group, /<legend>Sexe <small>facultatif<\/small><\/legend>/);
    assert.doesNotMatch(group, /<select|required/);
    const buttons = [...group.matchAll(/<input type="radio" name="sex" value="([^"]*)"( checked)?>/g)];
    assert.deepEqual(buttons.map(b => b[1]), ["female", "male", ""]);
    assert.deepEqual(buttons.filter(b => b[2]).map(b => b[1]), [sex || ""]);
    assert.equal(group.match(/<svg [^>]+aria-hidden="true"/g).length, 3);
  }
});

test("each bib avatar is selectable independently of the portrait and has a local illustration", async () => {
  const { readFileSync } = await import("node:fs");
  const sprite = readFileSync(new URL("./assets/race-avatars.svg", import.meta.url), "utf8");
  for (const [badge, label] of Object.entries(avatars)) {
    const html = identityMarkup("male", badge);
    const group = html.match(/<fieldset class="runner-avatars">(.*?)<\/fieldset>/s)[1];
    assert.equal(group.match(/ checked/g).length, 1);
    assert.ok(group.includes(`aria-label="${label}" value="${badge}" checked`));
    assert.ok(sprite.includes(`<symbol id="${badge}"`));
    assert.ok(html.includes('name="sex" value="male" checked'));
  }
  assert.equal(avatarIcon('"><script>'), avatarIcon("sommet"));
});

test("race identity stays scoped to the current account and ignores private profile data", () => {
  const storage = { getItem: (key) => key === "pyrenees3d.avatar.v1.a"
    ? JSON.stringify({ alias: "  Mae\u0308l  ", badge: "isard", appearance: { sex: "male" } }) : null };
  assert.deepEqual(athleteIdentity("a", storage), { name: "Maël", badge: "isard" });
  assert.deepEqual(athleteIdentity("b", storage), { name: "", badge: "sommet" });
  assert.deepEqual(athleteIdentity("a", { getItem: () => '{"alias":"Ana"}' }), { name: "Ana", badge: "sommet" });
  assert.equal(athleteIdentity(null, { getItem: () => '{"alias":"Autre"}' }).name, "");
  assert.equal(athleteIdentity("a", { getItem: () => "{" }).name, "");
});

test("the sheet waits for the account event without polling and ignores events after leaving", async (t) => {
  const host = Object.assign(new EventTarget(), {
    before() {}, setAttribute() {}, removeAttribute() {},
  });
  const main = { append() {}, querySelector: () => null };
  const root = { querySelector: selector => selector === "main" ? main : {} };
  const profile = { version: 1, role: "account", server_state: "loading" };
  let opens = 0;
  globalThis.document = {
    getElementById: () => host,
    createComment: () => ({ replaceWith() {} }),
    createElement: (tag) => { assert.equal(tag, "section"); return {}; },
  };
  globalThis.window = {
    pyren3dProfilInfo: () => JSON.stringify(profile),
    pyren3dProfilOpen: () => opens++,
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
  });
  const poll = t.mock.method(globalThis, "setInterval", () => {});
  for (const result of ["loaded", "failed"]) {
    profile.server_state = "loading";
    const leave = mountAthlete(root, { loadProfile: async () => {} });
    await Promise.resolve();
    assert.equal(poll.mock.callCount(), 0);
    assert.equal(opens, 0);
    profile.server_state = result;
    host.dispatchEvent(new Event("sheet-render"));
    await Promise.resolve();
    assert.equal(opens, 1);
    host.dispatchEvent(new Event("sheet-render"));
    leave();
    await Promise.resolve();
    assert.equal(opens, 1);
    opens = 0;
  }
});

test("manual entry focuses weight from the keyboard, scrolls on tap and leaves typing alone", () => {
  const actions = [];
  const form = {
    scrollIntoView: () => actions.push("scroll"),
    querySelector: selector => ({ focus: () => actions.push(selector) }),
  };
  showManualForm(form, { isTrusted: false, detail: 0 });
  assert.deepEqual(actions, []);
  showManualForm(form, { isTrusted: true, detail: 1 });
  assert.deepEqual(actions, ["scroll"]);
  actions.length = 0;
  showManualForm(form, { isTrusted: true, detail: 0 });
  assert.deepEqual(actions, ["scroll", "#pf-mass"]);
});

test("login prefill only targets a pristine sheet for the verified account", () => {
  const info = { active: "none", scope: 4, server_state: "loaded", sheet: { tab: "physio", dirty: false } };
  assert.equal(canPrefill(info, 4), true);
  assert.equal(canPrefill(info, 5), false);
  for (const change of [
    { active: "local" }, { active: "server" }, { server_state: "failed" },
    { server_state: "loading" }, { sheet: null }, { sheet: { dirty: true } },
    { sheet: { saving: true } }, { sheet: { tab: "strava" } }, { sheet: { tab: "coros" } },
  ]) assert.equal(canPrefill({ ...info, ...change }, 4), false);
});

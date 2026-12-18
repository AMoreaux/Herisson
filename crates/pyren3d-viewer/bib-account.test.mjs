import test from "node:test";
import assert from "node:assert/strict";
import { raceNameIssue } from "./race-catalog.js";
import { bibWarning, currentBib, defaultBibName, openBibAccount, raceBib, refreshBib, saveBib } from "./bib-account.js";

function fixture(bib) {
  const user = { id: "ana", user_metadata: { other: true, pyrenees3d_bib: bib } };
  const writes = [];
  const auth = {
    getUser: async () => ({ data: { user } }),
    getSession: async () => ({ data: { session: { user } } }),
    updateUser: async ({ data }) => {
      writes.push(data);
      const bib = data.pyrenees3d_bib;
      user.user_metadata.pyrenees3d_bib = { ...bib, name: bib.name || defaultBibName(user.id) };
      return { data: { user } };
    },
  };
  return { auth, user, writes };
}

const legacy = { getItem: () => JSON.stringify({ alias: "  Mae\u0308l  ", badge: "isard", appearance: { sex: "male" } }) };
const first = { name: "Maël", badge: "isard" };
const second = { name: "Sam", badge: "ours" };

test("only public bib fields migrate, once, and a fresh device restores them without storage", async () => {
  const { auth, user, writes } = fixture();
  await openBibAccount(auth, user, legacy);
  assert.deepEqual(writes, [{ pyrenees3d_bib: first }]);
  assert.equal(user.user_metadata.other, true);
  assert.deepEqual(currentBib("ana"), first);
  assert.equal(currentBib("other"), null);
  await openBibAccount(auth, user, { getItem: () => { throw Error("blocked"); } });
  assert.deepEqual(currentBib("ana"), first);
  assert.equal(writes.length, 1);
});

test("clearing a name on the account beats an old browser copy, including at the next login", async () => {
  const { auth, user, writes } = fixture(first);
  await openBibAccount(auth, user, legacy);
  assert.equal(await saveBib(auth, user.id, "", "sommet"), true);
  await openBibAccount(auth, user, legacy);
  assert.deepEqual(currentBib(user.id), { name: defaultBibName(user.id), badge: "sommet" });
  assert.equal(writes.length, 1);
});

test("an empty browser never initializes a blank remote bib or trusts arbitrary metadata", async () => {
  const { auth, user, writes } = fixture();
  await openBibAccount(auth, user, { getItem: () => null });
  assert.equal(writes.length, 0);
  user.user_metadata.pyrenees3d_bib = { name: "<bad>", badge: "constructor", sex: "female" };
  await refreshBib(auth, user.id);
  assert.deepEqual(currentBib(user.id), { name: "", badge: "sommet" });
  await assert.rejects(saveBib(auth, user.id, "invalid!", "sommet"));
  await assert.rejects(saveBib(auth, user.id, "Ana", "remote-image"));
  assert.equal(writes.length, 0);
});

test("a change from another device takes priority over migration and prevents stale saves", async () => {
  const { auth, user, writes } = fixture(second);
  await openBibAccount(auth, { id: user.id }, legacy);
  assert.deepEqual(currentBib(user.id), second);
  user.user_metadata.pyrenees3d_bib = first;
  assert.equal(await saveBib(auth, user.id, "Lou", "ours"), false);
  await refreshBib(auth, user.id);
  assert.deepEqual(currentBib(user.id), first);
  assert.equal(writes.length, 0);
});

test("a failed migration keeps the local bib and can be retried", async () => {
  const { auth, user } = fixture();
  await openBibAccount({ ...auth, updateUser: async () => ({ error: {} }) }, user, legacy);
  assert.match(bibWarning(user.id), /réessayer/);
  assert.deepEqual(currentBib(user.id), first);
  await openBibAccount(auth, user, legacy);
  assert.equal(bibWarning(user.id), "");
  assert.deepEqual(user.user_metadata.pyrenees3d_bib, first);
});

test("wrong sessions and unconfirmed writes cannot replace a saved bib", async () => {
  const { auth, user, writes } = fixture(first);
  await openBibAccount(auth, user);
  const wrong = { data: { user: { id: "other" } } };
  for (const changed of [
    { getUser: async () => wrong },
    { getSession: async () => ({ data: { session: wrong.data } }) },
    { updateUser: async () => wrong },
    { updateUser: async () => ({ data: { user } }) },
    { updateUser: async () => ({ error: { status: 500 } }) },
  ]) {
    await assert.rejects(saveBib({ ...auth, ...changed }, user.id, second.name, second.badge));
    assert.deepEqual(currentBib(user.id), first);
  }
  assert.equal(writes.length, 0);
});

test("only confirmed pseudos can enter a race, including automatic names", async () => {
  const { auth, user, writes } = fixture();
  await openBibAccount(auth, user, { getItem: () => null });
  assert.equal(raceBib(user.id), null);
  await openBibAccount({ ...auth, updateUser: async () => ({ error: {} }) }, user, legacy);
  assert.equal(raceBib(user.id), null);
  const automatic = { name: "Ours 4393", badge: "sommet" };
  assert.equal(defaultBibName(user.id), "Ours 4392");
  user.user_metadata.pyrenees3d_bib = automatic;
  await openBibAccount(auth, user, legacy);
  assert.deepEqual(raceBib(user.id), automatic);
  assert.equal(raceNameIssue(automatic.name, [automatic]), "Ce pseudo est déjà pris.");
  assert.equal(raceBib("another"), null);
  assert.equal(raceBib(null), null);
  assert.equal(writes.length, 0);
});

test("clearing a pseudo reads back the reserved fallback even if Auth echoes the input", async () => {
  const { auth, user } = fixture(first);
  await openBibAccount(auth, user);
  auth.updateUser = async ({ data }) => {
    user.user_metadata.pyrenees3d_bib = { name: "Ours 4393", badge: "ours" };
    return { data: { user: { id: user.id, user_metadata: data } } };
  };
  assert.equal(await saveBib(auth, user.id, "", "ours"), true);
  assert.deepEqual(raceBib(user.id), { name: "Ours 4393", badge: "ours" });
});

test("diagnose duplicate names without replacing the saved bib or masking network failures", async () => {
  const { auth, user } = fixture(first);
  await openBibAccount(auth, user);
  auth.updateUser = async () => ({ error: { status: 500 } });
  const save = check => saveBib(auth, user.id, "Sam", "ours", check);
  assert.equal(await save(async candidate => ({ data: candidate === "Sam" })), "taken");
  assert.deepEqual(raceBib(user.id), first);
  await assert.rejects(save(async () => ({ data: false })));
  await assert.rejects(save(async () => ({ error: {} })));
  assert.deepEqual(raceBib(user.id), first);
});

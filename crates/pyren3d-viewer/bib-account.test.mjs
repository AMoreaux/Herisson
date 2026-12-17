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
      Object.assign(user.user_metadata, data);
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
  assert.deepEqual(currentBib(user.id), { name: "", badge: "sommet" });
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

test("a new athlete can enter immediately with a stable name and no account write", async () => {
  const { auth, user, writes } = fixture();
  await openBibAccount(auth, user, { getItem: () => null });
  const bib = raceBib(user.id);
  assert.deepEqual(bib, { name: "Ours 4392", badge: "sommet" });
  assert.equal(raceNameIssue(bib.name), "");
  assert.equal(bib.name, defaultBibName(user.id));
  assert.notEqual(bib.name, defaultBibName("another"));
  assert.equal(raceBib("another"), null);
  assert.equal(raceBib(null), null);
  await openBibAccount(auth, { ...user, email: "private@example.org" }, { getItem: () => { throw Error(); } });
  assert.deepEqual(raceBib(user.id), bib);
  assert.equal(writes.length, 0);
});

test("only automatic names adapt to occupied bibs, without changing the athlete's profile", async () => {
  const { auth, user, writes } = fixture({ name: "", badge: "isard" });
  await openBibAccount(auth, user, legacy);
  const runners = [];
  for (let i = 0; i < 10; i++) {
    const bib = raceBib(user.id, runners);
    assert.equal(raceNameIssue(bib.name, runners), "");
    assert.equal(bib.badge, "isard");
    runners.push({ name: bib.name.toUpperCase() });
  }
  assert.equal(raceBib(user.id).name, defaultBibName(user.id));
  assert.equal(writes.length, 0);
  await saveBib(auth, user.id, second.name, second.badge);
  assert.deepEqual(raceBib(user.id, [second]), second);
  await saveBib(auth, user.id, "", "ours");
  await refreshBib(auth, user.id);
  assert.deepEqual(raceBib(user.id), { name: defaultBibName(user.id), badge: "ours" });
  assert.equal(currentBib(user.id).name, "");
});

import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { parties } from "./teams.mjs";

const bar = "clif-bar-chocolate-chip";
const flask = "salomon-soft-flask-500-42";
const puree = "baouw-puree-energetique-mangue-passion-gingembre";

function group({ donor = {}, recipient = {}, donorStock, recipientStock } = {}) {
  const now = Date.UTC(2026, 11, 28, 2);
  const a = id(), b = id();
  const members = [a, b].map((owner, i) => ({
    owner, id: id(), x: i, y: 1, seen: now, tied: false, allowed: true,
  }));
  const db = {
    online: new Map(members.map(m => [m.owner, { id: m.id, until: now + 600000 }])),
    teams: [{ id: id(), members, offers: [], leader: members[0].id }],
    rows: new Map(),
    get(key) { return structuredClone(this.rows.get(key)); },
    put(key, value) { this.rows.set(key, structuredClone(value)); },
  };
  for (const owner of [a, b]) {
    const bottle = { total: 1, carried: 1, slot: "pocket", water_ml: 250, ...(owner === a ? donor : recipient) };
    const stock = { [flask]: bottle, ...(owner === a ? donorStock : recipientStock) };
    if (owner === a) stock[bar] = { total: 1, carried: 1, slot: "bag" };
    const pack = { stock, busy: 0 };
    db.put("save:" + owner, { revision: 1, payload: JSON.stringify({ pack }) });
    db.put("live:" + owner, { inventory: pack });
  }
  const act = (owner, action, step = {}, elapsed = 0) => {
    // Journal.atomic normally rolls the SQLite transaction back on refusal.
    const before = structuredClone([db.rows, db.teams]);
    try {
      return parties(db, owner, { x: owner === a ? 0 : 1, y: 1, speed: 0, ...step }, action, now + elapsed);
    } catch (error) {
      [db.rows, db.teams] = before;
      throw error;
    }
  };
  const stock = owner => {
    const inventory = JSON.parse(db.get("save:" + owner).payload).pack;
    assert.deepEqual(db.get("live:" + owner).inventory, inventory);
    return inventory.stock;
  };
  const propose = (op, item) => {
    const nonce = id();
    act(a, { op, target: members[1].id, revision: 1, nonce, item });
    return { op: "accept", revision: 1, nonce, container: flask };
  };
  return { a, b, stock, act, propose };
}

test("a private call for help does not alter either inventory and rejects unknown or repeated signals", () => {
  const { a, b, act, stock } = group();
  const signal = { op: "gesture", gesture: "tired" };
  act(a, signal);
  assert.equal(act(b, { op: "ping" }).members[0].gesture, "tired");
  assert.throws(() => act(a, signal, {}, 1999), /Geste indisponible/);
  assert.throws(() => act(a, { ...signal, gesture: "give" }, {}, 2001), /Geste indisponible/);
  assert.equal(act(b, { op: "ping" }, {}, 3000).members[0].gesture, null);
  assert.equal(stock(a)[bar].total, 1);
  assert.equal(stock(b)[bar], undefined);
});

test("bar passes to the consenting recipient exactly once in ordinary and verified saves", () => {
  const { a, b, act, propose, stock } = group();
  assert.throws(() => propose("food", "unknown"));
  const consent = propose("food", bar);
  assert.equal(act(b, { op: "ping" }).offers[0].item, bar);
  assert.throws(() => act(a, consent));
  assert.throws(() => act(b, consent, { speed: 1 }));
  assert.throws(() => act(b, consent, { x: 5.1 }));
  assert.throws(() => act(b, { ...consent, revision: 0 }));
  assert.equal(stock(a)[bar].total, 1);
  const accepted = act(b, consent);
  assert.equal(accepted.ownSequence, 1);
  assert.equal(accepted.updates[0].nonce, consent.nonce);
  assert.throws(() => act(b, consent));
  assert.equal(stock(a)[bar], undefined);
  assert.equal(stock(b)[bar].slot, "hand");
  assert.equal(stock(b)[bar].total, 1);
});

test("giving the last held purée promotes the next pocket and keeps the remaining portions in place", () => {
  const donor = { carried: 3, total: 4, slot: "hand", extra: [["waist", 1], ["bag", 1]] };
  const recipient = { carried: 3, total: 3, slot: "hand", extra: [["bag", 2]] };
  const { a, b, stock, act, propose } = group({
    donorStock: { [puree]: donor }, recipientStock: { [puree]: recipient },
  });
  act(b, propose("food", puree));
  assert.deepEqual(stock(a)[puree], {
    carried: 2, total: 3, slot: "waist", extra: [["bag", 1]], charge: 0, water_ml: 0,
  });
  assert.deepEqual(stock(b)[puree], {
    carried: 4, total: 4, slot: "hand", extra: [["bag", 2]], charge: 0, water_ml: 0,
  });
});

test("the two remaining purées stay in the bag and a third held item is still refused", () => {
  const donorStock = { [puree]: { carried: 3, total: 3, slot: "hand", extra: [["bag", 2]] } };
  const { a, b, stock, act, propose } = group({ donorStock });
  act(b, propose("food", puree));
  assert.deepEqual(stock(a)[puree], { carried: 2, total: 2, slot: "bag", charge: 0, water_ml: 0 });

  const full = group({ donorStock, recipientStock: { [puree]: { ...donorStock[puree], extra: [["bag", 1]] } } });
  assert.throws(() => full.act(full.b, full.propose("food", puree)), /Libère une main/);
  assert.deepEqual(full.stock(full.a)[puree], donorStock[puree]);
});

test("water transfers only count the purée in hand and reject invalid splits", () => {
  const split = { carried: 3, total: 3, slot: "hand", extra: [["bag", 2]] };
  const { a, b, stock, act, propose } = group({ donorStock: { [puree]: split } });
  act(b, propose("water", flask));
  assert.deepEqual(stock(a)[puree], split);
  for (const invalid of [
    { [puree]: { ...split, extra: [["bag", 3]] } },
    { [puree]: { ...split, extra: [["bag", 1], ["bag", 1]] } },
    { [puree]: { ...split, extra: [["hand", 2]] } },
    { [puree]: { ...split, extra: [["bag", 1.5]] } },
    { "decathlon-iso-plus-orange": split },
    { pansement: split },
  ]) {
    const g = group({ recipientStock: invalid });
    assert.throws(() => g.act(g.b, g.propose("water", flask)), /Commande refusée/);
    assert.equal(g.stock(g.a)[flask].water_ml, 250);
  }
});

test("150 ml pass only between eligible bottles with capacity and fresh consent", () => {
  for (const options of [
    { donor: { untreated: true } }, { donor: { water_ml: 149 } }, { recipient: { untreated: true } },
    { recipient: { water_ml: 0, pending_tablet: true } }, { recipient: { water_ml: 351 } },
  ]) {
    const { a, b, act, propose, stock } = group(options);
    const consent = propose("water", flask);
    const before = [stock(a), stock(b)];
    assert.throws(() => act(b, consent));
    assert.deepEqual([stock(a), stock(b)], before);
  }
  const { a, b, act, propose, stock } = group();
  const consent = propose("water", flask);
  assert.throws(() => act(b, consent, {}, 60001));
  act(b, consent);
  assert.throws(() => act(b, consent));
  assert.equal(stock(a)[flask].water_ml, 100);
  assert.equal(stock(b)[flask].water_ml, 400);
});

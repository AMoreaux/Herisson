import test from "node:test";
import assert from "node:assert/strict";
import { mountSupplies, supplies, supplyBlock } from "./pip-supplies.js";

function fixture() {
  const button = () => ({ setAttribute(key, value) { this[key] = value; } });
  const list = {
    rows: [],
    replaceChildren() { this.rows = []; },
    append(row) { this.rows.push(row); },
  };
  const title = {};
  const menu = {
    querySelector: key => ({ div: list, h2: title, button: button() })[key],
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  const water = button(), food = button(), note = {};
  const doc = {
    querySelector: key => ({ ".supply-menu": menu, ".supply-note": note, ".water": water, ".energy": food })[key],
    createElement: button,
    defaultView: { setTimeout() {}, clearTimeout() {} },
  };
  const state = { adventure: true, free: true, quick: {
    equipment: { items: [
      { id: "raw", kind: "bottle", qty: 1, waterMl: 400, name: "Rivière", untreated: true },
      { id: "clean", kind: "bottle", qty: 1, waterMl: 150, name: "Source" },
      { id: "empty", kind: "bottle", qty: 1, waterMl: 0, name: "Vide" },
      { id: "gel", kind: "food", quick: true },
    ] },
    portions: [{ id: "bar", name: "Barre", g: 25, count: 2 }, { id: "gel", name: "Gel", g: 20, count: 1 }],
  } };
  const sent = [];
  const update = mountSupplies(doc, {
    readAdventure: () => state,
    consume(kind, id) { sent.push([kind, id]); return "OK"; },
  });
  update(state);
  return { water, food, menu, title, list, state, sent, update, note };
}

const rightClick = el => el.oncontextmenu({ preventDefault() {} });
const click = el => el.onclick({ detail: 1 });

test("PiP selects a specific portion without consuming it, then sends one command", () => {
  const { food, list, sent, note, state, update } = fixture();
  assert.match(food.title, /Gel ×1/);
  rightClick(food);
  click(list.rows[1]);
  assert.deepEqual(sent, []);
  update(state);
  assert.match(food.title, /Barre ×2/);
  click(food);
  food.onclick({ detail: 2 });
  assert.deepEqual(sent, [["eat", "bar"]]);
  assert.equal(note.textContent, "OK");
});

test("PiP prefers treated water, disables empty flasks and confirms untreated water", () => {
  const { water, list, title, sent, state } = fixture();
  assert.deepEqual(supplies(state.quick, "drink").map(i => i.id), ["clean", "raw", "empty"]);
  assert.match(water.title, /150 ml/);
  rightClick(water);
  assert.equal(list.rows[2].disabled, true);
  click(list.rows[1]);
  click(water);
  assert.match(title.textContent, /Risque/);
  assert.deepEqual(sent, []);
  click(list.rows[0]);
  assert.deepEqual(sent, [["drink", "raw"]]);
});

test("PiP revalidates the inventory and does not substitute a depleted selection", () => {
  const { food, list, menu, sent, state, update, water } = fixture();
  rightClick(food);
  click(list.rows[1]);
  state.quick.portions.shift();
  click(food);
  assert.equal(menu.open, true);
  state.quick.portions = [];
  update(state);
  assert.equal(menu.open, false);
  for (const patch of [{ paused: true }, { free: false }, { adventure: false }, { journal: { incident: {} } }])
    assert.ok(supplyBlock({ ...state, ...patch }));
  state.quick.busy = true;
  click(water);
  assert.deepEqual(sent, []);
});

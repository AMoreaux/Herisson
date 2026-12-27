import test from "node:test";
import assert from "node:assert/strict";
import { restActions } from "./adventure-inventory.js";

test("Le sac n’affiche que les gestes proposés par la tenue", () => {
  const panel = restActions({ pack: {}, habits: ["watch", "laces", "constructor", "<svg>"] });
  assert.match(panel, /data-av="habit" data-id="watch"/);
  assert.match(panel, /Refaire les lacets/);
  assert.doesNotMatch(panel, /constructor|svg|data-id="cap"/);
});

test("Les gestes du sentier cèdent la place à une action ou au refuge", () => {
  const state = { pack: {}, habits: ["scratch"] };
  assert.equal(restActions({ ...state, pack: { busyS: 1 } }), "");
  assert.equal(restActions({ ...state, status: { room: "refuge" } }), "");
  assert.equal(restActions({ pack: {} }), "");
});

import test from "node:test";
import assert from "node:assert/strict";
import { drawHistory } from "./adventure-carnet.js";

test("la carte ne lance la marche que sur les lieux visités visibles au zoom courant", () => {
  const canvas = {
    width: 840, height: 840,
    getContext: () => new Proxy({}, { get: () => () => {} }),
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 400, height: 400 }),
  };
  const huts = { checked: true }, scale = { value: "0" }, results = {};
  const fields = { canvas, ".av-scale": scale, '[name="huts"]': huts, ".av-results": results };
  const root = { querySelector: key => key === ".av-map" ? root : fields[key] ?? { value: "" } };
  const state = {
    p: [40, 40], grid: { origin: [0, 0], step: 1, width: 100, height: 100 },
    tracks: [], track: {}, status: { gps: false },
    places: [
      { id: "a", kind: "refuge", name: "A", xy: [25, 75], visited: true },
      { id: "b", kind: "refuge", name: "B", xy: [27, 75], visited: false },
    ],
  };
  const calls = [];
  const draw = () => drawHistory(root, state, null, id => calls.push(id));
  const tap = (clientX, clientY) => canvas.onclick({ clientX, clientY, pointerType: "touch" });
  draw();
  assert.equal(results.innerHTML.match(/data-av="gps"/g).length, 1);
  tap(110, 120);
  tap(118, 120);
  tap(300, 300);
  assert.deepEqual(calls, ["a"]);
  huts.checked = false;
  draw();
  tap(110, 120);
  assert.deepEqual(calls, ["a"]);
  huts.checked = true;
  scale.value = "80";
  draw();
  tap(135, 45);
  assert.deepEqual(calls, ["a", "a"]);
});

import test from "node:test";
import assert from "node:assert/strict";
import { bindPace } from "./race-live.js";

function effort() {
  const me = { state: { status: "running", pace: 62 }, revision: 1 };
  const sent = [], output = {};
  const slider = Object.assign(new EventTarget(), {
    min: "30", max: "95", style: { setProperty() {} }, setAttribute() {}, removeAttribute() {},
  });
  Object.defineProperty(slider, "valueAsNumber", { get: () => Number(slider.value) });
  const q = (selector) => selector === "[data-pace-slider]" ? slider : output;
  const sync = bindPace(q, () => me, (op, fields) => sent.push({ op, ...fields }), new AbortController().signal);
  sync();
  const fire = (type, fields) => slider.dispatchEvent(Object.assign(new Event(type), fields));
  return { slider, output, me, sync, sent, fire };
}

test("a WebKit track tap commits once on touchend even without change", async () => {
  const { slider, output, me, sync, sent, fire } = effort();
  slider.value = "79";
  fire("input");
  fire("pointercancel", { pointerType: "touch" });
  me.revision++;
  sync();
  assert.equal(output.textContent, "79 %");
  assert.equal(sent.length, 0);
  fire("touchend");
  assert.deepEqual(sent, [{ op: "act", action: "pace", revision: 2, value: 79 }]);
  me.state.pace = 79;
  await Promise.resolve();
  fire("change");
  assert.equal(sent.length, 1);
  assert.equal(output.textContent, "79 %");
});

test("cancelled touches and unconfirmed keyboard edits restore the server value", async () => {
  const { slider, output, sent, fire } = effort();
  slider.value = "40";
  fire("input");
  fire("touchcancel");
  assert.equal(output.textContent, "62 %");
  for (const value of ["63", "64"]) {
    fire("keydown", { key: "ArrowRight" });
    slider.value = value;
    fire("input");
    fire("change");
  }
  assert.equal(sent.length, 0);
  fire("keyup", { key: "ArrowRight" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].value, 64);
  await Promise.resolve();
  assert.equal(output.textContent, "62 %");
});

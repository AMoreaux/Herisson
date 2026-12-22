import test from "node:test";
import assert from "node:assert/strict";
import { audioOutput } from "./master-audio.js";

test("master volume controls current and future sources across contexts", () => {
  const slider = new EventTarget();
  slider.valueAsNumber = 60;
  const context = () => Object.assign(new EventTarget(), {
    currentTime: 1, destination: {},
    createGain() {
      return {
        gain: { setTargetAtTime(value) { this.value = value; } },
        connect: target => assert.equal(target, this.destination),
      };
    },
  });
  const ctx = context(), first = audioOutput(ctx, slider);
  assert.equal(first.gain.value, .6);
  assert.equal(audioOutput(ctx, slider), first);
  slider.valueAsNumber = 0;
  slider.dispatchEvent(new Event("input"));
  assert.equal(first.gain.value, 0);
  const second = audioOutput(context(), slider);
  assert.equal(second.gain.value, 0);
  slider.valueAsNumber = 80;
  slider.dispatchEvent(new Event("input"));
  assert.equal(second.gain.value, .8);
  assert.equal(first.gain.value, .8);
  ctx.state = "closed";
  ctx.dispatchEvent(new Event("statechange"));
  slider.valueAsNumber = 10;
  slider.dispatchEvent(new Event("input"));
  assert.equal(first.gain.value, .8);
  assert.equal(second.gain.value, .1);
});

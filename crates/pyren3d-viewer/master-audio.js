// Each AudioContext needs its own final gain, shared by all its sources.
const outputs = new WeakMap();

export function audioOutput(ctx, slider = globalThis.document?.getElementById("master-volume")) {
  if (!slider) return ctx.destination;
  if (outputs.has(ctx)) return outputs.get(ctx);
  const output = ctx.createGain();
  output.gain.value = slider.valueAsNumber / 100;
  output.connect(ctx.destination);
  outputs.set(ctx, output);
  const update = () => output.gain.setTargetAtTime(slider.valueAsNumber / 100, ctx.currentTime, .01);
  slider.addEventListener("input", update);
  ctx.addEventListener("statechange", () => {
    if (ctx.state === "closed") slider.removeEventListener("input", update);
  });
  return output;
}

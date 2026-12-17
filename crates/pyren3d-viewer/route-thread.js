import init, { estimate } from "./route-times.js";

const ready = init().then(() => true, () => false);
self.onmessage = async ({ data }) => {
  try {
    self.postMessage((await ready) ? estimate(data) : null);
  } catch {
    self.postMessage(null);
  }
};

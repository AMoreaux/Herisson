import { inExpedition } from "./adventure-cloud.js";

export const analyticsEnabled = !!globalThis.document?.querySelector?.('meta[name="herisson-analytics"][content="1"]');

export function gameMode(hash, raceTV) {
  if (raceTV || /^#competitions?(\/|$)/.test(hash)) return "competition";
  if (hash === "#aventure") return "adventure";
  if (/^#(course|explorer|bilan)(\/|$)/.test(hash)) return "trail";
  if (/^#vallee\/(?!recits$).+/.test(hash)) return "stories";
  return "menu";
}

const modes = ["adventure", "trail", "stories", "competition", "menu"];
const fresh = () => ({ distance_m: 0, ascent_m: 0, peaks: [] });
const limit = 4 * 3600;

// Only aggregate counters live in memory. Keep the exact same UUID and
// snapshot on retry, even if a response was lost after the database commit.
export function counters(now, mode, visible) {
  let metrics = fresh(), last = now, until = visible ? now + 60000 : now;
  const time = Object.fromEntries(modes.map(key => [key, 0]));
  let opening = visible;
  function tick(at, next, active, input = false) {
    if (visible) time[mode] += Math.max(0, Math.min(at, until) - last);
    if (active && (input || !visible)) until = at + 60000;
    last = at;
    mode = next;
    visible = active;
  }
  return {
    tick,
    progress({ distance_m, ascent_m, summit, achievement, purchase }) {
      if (!visible) return;
      if (Number.isSafeInteger(distance_m) && distance_m > 0)
        metrics.distance_m = Math.min(300000, metrics.distance_m + distance_m);
      if (Number.isSafeInteger(ascent_m) && ascent_m > 0)
        metrics.ascent_m = Math.min(50000, metrics.ascent_m + ascent_m);
      if (Number.isSafeInteger(summit) && summit > 0 && metrics.peaks.length < 100) metrics.peaks.push(summit);
      if (achievement === true) metrics.achievement = true;
      if (purchase === true) metrics.purchase = true;
    },
    world(elapsed) {
      if (elapsed == null) metrics.failed = true;
      else metrics.load_ms = Math.min(600000, Math.max(0, Math.round(elapsed)));
    },
    take() {
      let left = limit;
      for (const key of modes) {
        const seconds = Math.floor(time[key] / 1000);
        metrics[key] = Math.min(seconds, left);
        left -= metrics[key];
        time[key] %= 1000;
      }
      if (!opening && left === limit && !metrics.distance_m && !metrics.ascent_m && !metrics.peaks.length &&
          !metrics.achievement && !metrics.purchase && !metrics.failed && metrics.load_ms == null) return;
      opening = false;
      const result = metrics;
      metrics = fresh();
      return result;
    },
  };
}

let active;
export function adventureProgress(delta) {
  if (!active) return;
  active.progress(delta);
  // Walking to a destination can take minutes without another keypress.
  if (delta.distance_m > 0) active.tick(performance.now(), "adventure", !document.hidden, true);
}

export function startAnalytics(client, owner) {
  if (!analyticsEnabled || !client || !owner || inExpedition()) return;
  const mode = () => gameMode(location.hash, document.body.classList.contains("race-tv"));
  const state = counters(performance.now(), mode(), !document.hidden);
  const controller = new AbortController();
  const { signal } = controller;
  const tick = (input = false) => state.tick(performance.now(), mode(), !document.hidden, input);
  let pending, sampled, busy = false, allowed = false, timer;
  function stop() {
    controller.abort();
    clearInterval(timer);
    active = undefined;
    pending = undefined;
  }
  async function flush() {
    tick();
    if (busy || !allowed || signal.aborted || inExpedition()) return;
    busy = true;
    try {
      const retrying = !!pending;
      if (!pending) {
        const metrics = state.take();
        if (!metrics) return;
        sampled = performance.now();
        pending = { p_owner: owner, p_batch: crypto.randomUUID(), p_metrics: metrics };
      }
      // The time between a failed request and a retry belongs to the next
      // batch. Let the server cap overlapping tabs at the original boundary.
      const delay = Math.min(14400, Math.round((performance.now() - sampled) / 1000));
      const { error, data } = await client.rpc("analytics_record", {
        ...pending, p_metrics: { ...pending.p_metrics, delay },
      });
      if (!error) {
        pending = undefined;
        if (data !== true) stop();
        else if (retrying) queueMicrotask(flush);
      } else if (error.code === "42501") stop();
      else if (error.code === "22023") pending = undefined;
    } catch { /* Retry at the next interval. Never interrupt the game. */ }
    finally { busy = false; }
  }
  const input = () => tick(true);
  for (const event of ["pointerdown", "keydown", "wheel", "touchstart", "hashchange"])
    window.addEventListener(event, input, { passive: true, signal });
  for (const event of ["adventure-locked", "pyren3d-signout"])
    window.addEventListener(event, stop, { signal });
  document.addEventListener("visibilitychange", () => document.hidden ? void flush() : input(), { signal });
  window.addEventListener("pagehide", flush, { signal });
  window.addEventListener("adventure-cloud-closed", flush, { signal });
  active = state;
  timer = setInterval(flush, 30000);
  // Checking eligibility also keeps the creator and test clients silent.
  void (async () => {
    try {
      const result = await client.rpc("analytics_allowed");
      if (result.data === true && !result.error) allowed = true;
      else stop();
    } catch { stop(); }
  })();
}

// The WASM entry point returns before the terrain is ready. Count exactly one
// load outcome, including a fatal error while streaming the world.
export function watchWorld() {
  const state = active;
  if (!state) return;
  const start = performance.now();
  const fatal = document.getElementById("fatal");
  const failed = new MutationObserver(() => { if (!fatal.hidden) finish(); });
  const ready = () => finish(performance.now() - start);
  function finish(elapsed) {
    failed.disconnect();
    window.removeEventListener("pyren3d-world-ready", ready);
    if (active === state) state.world(elapsed);
  }
  failed.observe(fatal, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("pyren3d-world-ready", ready);
}

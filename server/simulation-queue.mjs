import { channel } from "node:diagnostics_channel";
import { isDeepStrictEqual } from "node:util";
import { competitionWorker, WorkerTimeout } from "./competition-worker.mjs";
import { raceProfile } from "./sectors.mjs";
import { SimulationUnavailable } from "./simulation.mjs";

const timings = channel("aneto.simulation");

// One live process and one preparation process per version, both lazy.
// Queue only the small request. Resolve the terrain when the worker is ready.
export function simulationQueue({ workerFactory = competitionWorker, maxWaiting = 8, maxWaitMs = 10000 } = {}) {
  const lanes = new Map();
  let closed = false;

  function report(job, outcome) {
    if (!timings.hasSubscribers) return;
    const now = performance.now();
    const start = job.started ?? now;
    timings.publish({
      engine: job.engine, kind: job.kind, outcome,
      waitMs: start - job.queued, runMs: now - start,
    });
  }

  function discard(lane, job, reason) {
    const index = lane.waiting.indexOf(job);
    if (index < 0) return;
    lane.waiting.splice(index, 1);
    clearTimeout(job.timer);
    job.reject(new SimulationUnavailable());
    report(job, reason);
  }

  async function next(lane) {
    if (closed || lane.active) return;
    // A worker response can arrive before an overdue timer runs.
    while (lane.waiting[0]?.timer && performance.now() - lane.waiting[0].queued >= maxWaitMs)
      discard(lane, lane.waiting[0], "expired");
    const job = lane.waiting.shift();
    if (!job) return;
    lane.active = job;
    clearTimeout(job.timer);
    job.started = performance.now();
    try {
      const result = await lane.worker.run(job.request, raceProfile(job.request.entry.route).rows);
      // Do not kill and respawn the process on every edit. Only the latest
      // draft may deliver a result, even if an older one was already running.
      if (job.stale) {
        job.reject(new SimulationUnavailable());
        report(job, "superseded");
      } else {
        job.resolve(result);
        report(job, "completed");
      }
    } catch (error) {
      job.reject(error);
      report(job, error instanceof WorkerTimeout ? "timeout" : "failed");
    } finally {
      lane.active = undefined;
      next(lane);
    }
  }

  return {
    // Only read-only previews have an owner. Registrations, reference
    // forecasts and historical version checks are never superseded.
    run(engine, request, owner) {
      if (closed) return Promise.reject(new SimulationUnavailable());
      const preparation = request.forecast || request.briefing;
      const kind = request.briefing ? "briefing" : !request.forecast ? "live" : owner ? "draft" : "forecast";
      const key = engine + (preparation ? ":preparation" : ":live");
      if (!lanes.has(key)) {
        const worker = workerFactory(engine, { timeoutMs: preparation ? 30000 : 15000 });
        lanes.set(key, { worker, waiting: [] });
      }
      const lane = lanes.get(key);
      const { waiting, active } = lane;
      const meta = { engine, kind, queued: performance.now() };
      if (owner) {
        const queued = waiting.find(item => item.owner === owner);
        const running = active?.owner === owner ? active : undefined;
        const same = [queued, running].find(item => item && isDeepStrictEqual(item.request, request));
        if (queued && queued !== same) discard(lane, queued, "superseded");
        if (same) {
          same.stale = false;
          report(meta, "shared");
          return same.promise;
        }
        // Even a refused edit makes the previous answer obsolete.
        if (running) running.stale = true;
      }

      // Keep FIFO within each priority. A saved plan can displace a preview
      // but never another save. Do not retain an unbounded backlog of drafts.
      const firstDraft = preparation && !owner ? waiting.findIndex(item => item.owner) : -1;
      if (preparation && waiting.length >= maxWaiting && active) {
        if (firstDraft === -1) {
          report(meta, "full");
          return Promise.reject(new SimulationUnavailable());
        }
        discard(lane, waiting[firstDraft], "full");
      }
      const job = { ...meta, owner, request, ...Promise.withResolvers() };
      if (firstDraft < 0) waiting.push(job);
      else waiting.splice(firstDraft, 0, job);
      if (preparation && active)
        job.timer = setTimeout(() => discard(lane, job, "expired"), maxWaitMs);
      next(lane);
      return job.promise;
    },
    close() {
      closed = true;
      for (const lane of lanes.values()) {
        for (const job of [...lane.waiting]) discard(lane, job, "closed");
        lane.worker.close();
      }
      lanes.clear();
    },
  };
}

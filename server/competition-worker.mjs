import { encodeRequest, decodeReply } from "./worker-contract.mjs";
import { diagnostics } from "./diagnostics.mjs";
import { spawn as spawnProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { binaryFor, SimulationUnavailable } from "./simulation.mjs";

export class WorkerTimeout extends SimulationUnavailable {
  name = "WorkerTimeout";
}

// One JSON line at a time. Only the next request may restart a failed
// process: a command must never be resubmitted outside the journal.
export function competitionWorker(engine, { timeoutMs = 15000, spawn = spawnProcess } = {}) {
  const path = fileURLToPath(binaryFor(engine));
  let child, pending, loadedRoute;
  let retained = new Set();
  let closed = false;

  function stop(proc, error = new SimulationUnavailable()) {
    // Late stdout, exit and pipe errors all belong to the old process.
    if (proc !== child) return;
    if (!closed) diagnostics?.count("worker.lost");
    child = undefined;
    loadedRoute = undefined;
    retained.clear();
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = undefined;
    }
    proc.kill("SIGKILL");
  }

  function start() {
    const proc = spawn(path, [], { stdio: ["pipe", "pipe", "ignore"] });
    child = proc;
    diagnostics?.count("worker.spawn");
    const failure = () => stop(proc);
    proc.on("error", failure).on("exit", failure);
    proc.stdin.on("error", failure);
    const output = createInterface({ input: proc.stdout });
    output.on("error", failure).on("close", failure);
    output.on("line", line => {
      if (proc !== child || !pending) return;
      try {
        const { result, stats, profiles } = decodeReply(line, engine, pending.request);
        diagnostics?.count("worker.outBytes", Buffer.byteLength(line) + 1);
        if (diagnostics && ["start", "memory", "checkpoint", "fallback"].includes(stats?.source)) {
          diagnostics.count("work." + stats.source);
          diagnostics.sample("work.steps", stats.steps);
          if (stats.evicted) diagnostics.count("work.evicted");
        }
        if (profiles) {
          const next = new Set(profiles);
          if (diagnostics) for (const key of retained) if (!next.has(key)) diagnostics.count("profile.evicted");
          retained = next;
        }
        clearTimeout(pending.timer);
        pending.resolve(result);
        pending = undefined;
      } catch {
        failure();
      }
    });
  }

  async function exchange(request, rows) {
    if (closed || pending) throw new SimulationUnavailable();
    try {
      if (!child) start();
    } catch {
      if (child) stop(child);
      throw new SimulationUnavailable();
    }
    const proc = child;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => stop(proc, new WorkerTimeout()), timeoutMs);
      pending = { resolve, reject, timer, request };
      try {
        const route = request.entry.route ?? "aneto";
        // The worker alone knows which profiles survived byte-based eviction.
        // Historical workers have a single unversioned route.
        const key = request.profileKey;
        const hit = key ? retained.has(key) : route === loadedRoute;
        const profile = hit ? undefined : rows;
        loadedRoute = key ? undefined : route;
        if (!key) retained.clear();
        const reportWork = diagnostics && engine === 180 && !request.forecast && !request.briefing;
        const line = encodeRequest(engine, request, profile, reportWork);
        diagnostics?.count("worker.inBytes", Buffer.byteLength(line));
        diagnostics?.count(hit ? "profile.hit" : "profile.sent");
        proc.stdin.write(line);
      } catch {
        stop(proc);
      }
    });
  }

  return {
    async run(request, rows) {
      if (!request.checkpoint) return exchange(request, rows);
      // A warm worker can advance without transferring the private blob.
      // Only a cache miss, before any decision is applied, asks for the body.
      const { checkpoint, ...header } = request;
      const result = await exchange({ ...header, checkpointAt: checkpoint.at }, rows);
      if (result.needsCheckpoint !== true) return result;
      return exchange(request, rows);
    },
    close() {
      closed = true;
      if (child) stop(child);
    },
  };
}

import { channel } from "node:diagnostics_channel";

const simulations = channel("aneto.simulation");
const journals = channel("aneto.journal");
const operations = new Set(["create", "join", "prepare", "act", "forecast", "read", "list", "cheer",
  "pair", "unpair", "scan", "delete", "qualify", "alerts", "push-key", "test-alert", "remember-phone"]);
const kinds = new Set(["briefing", "forecast", "draft", "live"]);
const outcomes = new Set(["completed", "shared", "closed", "full", "expired", "failed", "timeout", "superseded"]);

// One aggregate per process, shared by concurrent rooms. No room, runner,
// request or error object belongs in a metric name or value.
export let diagnostics;

export function startDiagnostics({ write = line => console.info(line), limit = 4096, intervalMs = 60000 } = {}) {
  if (diagnostics) throw Error("Diagnostics already active");
  let counts = Object.create(null), values = new Map(), total = 0;
  let timer, started, first = true;
  function touch() {
    if (timer) return;
    started = performance.now();
    timer = setTimeout(flush, intervalMs).unref();
  }
  function count(key, n = 1) {
    if (!Number.isSafeInteger(n) || n < 0) return;
    touch();
    counts[key] = (counts[key] ?? 0) + n;
  }
  function sample(key, value) {
    if (!Number.isFinite(value) || value < 0) return;
    touch();
    if (!values.has(key)) values.set(key, []);
    values.get(key).push(value);
    if (++total >= limit) flush();
  }
  function flush() {
    if (!timer) return;
    clearTimeout(timer);
    timer = undefined;
    const windowCounts = counts, windowValues = values;
    counts = Object.create(null);
    values = new Map();
    total = 0;
    try {
      const samples = Object.create(null);
      for (const [key, list] of windowValues) {
        list.sort((a, b) => a - b);
        const n = list.length;
        const rank = p => Math.round(list[Math.ceil(p * n / 100) - 1] * 100) / 100;
        samples[key] = { n, p50: rank(50), p95: rank(95), p99: rank(99), max: rank(100) };
      }
      const { rss, heapUsed, external } = process.memoryUsage();
      write(JSON.stringify({
        event: "aneto.performance", at: Date.now(), windowMs: Math.round(performance.now() - started),
        memory: { rss, heapUsed, external }, counts: windowCounts, samples,
      }));
    } catch {
      // A broken log sink must never change a decision, a lease or an HTTP response.
    }
  }
  function simulation({ engine, kind, outcome, waitMs, runMs }) {
    if (![140, 171, 180].includes(engine) || !kinds.has(kind) || !outcomes.has(outcome)) return;
    const task = kind + "." + engine;
    count(task + "." + outcome);
    if (outcome === "shared") return;
    sample(task + ".waitMs", waitMs);
    if (runMs > 0) sample(task + ".runMs", runMs);
  }
  function journal({ computedIntervals, reusedIntervals }) {
    count("journal.computed", computedIntervals);
    count("journal.reused", reusedIntervals);
  }
  // Serverless instances may be frozen as soon as the response ends.
  function finish(failed) {
    if (first || failed || (timer && performance.now() - started >= intervalMs)) flush();
    first = false;
  }
  function http(op, status, ms, bytes) {
    const task = "http." + (operations.has(op) ? op : "other");
    const outcome = status >= 500 ? "failed" : status >= 400 ? "rejected" : "ok";
    count(task + "." + outcome);
    count("http.outBytes", bytes);
    if (op === "act" && outcome === "ok" && ms >= 500) count("http.act.slow");
    sample(task + (outcome === "ok" ? ".ms" : "." + outcome + "Ms"), ms);
    finish(status >= 500);
  }
  async function timed(task, fn) {
    const begin = performance.now();
    try {
      return await fn();
    } catch (error) {
      count(task + ".failed");
      throw error;
    } finally {
      sample(task + ".ms", performance.now() - begin);
    }
  }
  function close() {
    if (diagnostics?.close !== close) return;
    simulations.unsubscribe(simulation);
    journals.unsubscribe(journal);
    diagnostics = undefined;
    flush();
  }
  simulations.subscribe(simulation);
  journals.subscribe(journal);
  diagnostics = { count, sample, flush, finish, http, timed, close };
  return diagnostics;
}

if (process.env.ANETO_DIAGNOSTICS === "1") startDiagnostics();

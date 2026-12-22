// One dedicated worker per planner. Cancel obsolete jobs on a new selection
// and close the worker with the planner. Null means use the sliced fallback.
export function routeWorker() {
  let worker, pending, disabled = false;
  function cancel() {
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      worker = undefined;
    }
    pending?.(null);
  }
  function fail() {
    disabled = true;
    cancel();
  }
  return {
    available() {
      if (disabled || typeof Worker === "undefined") return false;
      if (pending) cancel();
      try {
        worker ??= new Worker(new URL("./route-thread.js", import.meta.url), { type: "module" });
        worker.onerror = worker.onmessageerror = fail;
        return true;
      } catch {
        fail();
        return false;
      }
    },
    estimate(job) {
      if (!worker) return Promise.resolve(null);
      return new Promise((resolve) => {
        const timeout = setTimeout(fail, 5000);
        pending = (result) => {
          clearTimeout(timeout);
          pending = undefined;
          resolve(result);
        };
        worker.onmessage = ({ data }) => data ? pending?.(data) : fail();
        try {
          worker.postMessage(job);
        } catch {
          fail();
        }
      });
    },
    cancel,
  };
}

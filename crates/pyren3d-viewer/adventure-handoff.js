// Only a nudge between two devices. The save and exclusive lease still go
// through adventure_sync, even when the channel is absent or the reply is lost.
const waitMs = 3000;
const unavailable = async () => false;

export function handoffChannel(client, owner, signal, onRequest) {
  if (!owner || signal.aborted || !client?.channel) return unavailable;
  let channel, status, pending, receiving = false;

  function finish(ok = false) {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.resolve(ok);
    pending = null;
  }
  async function close() {
    signal.removeEventListener("abort", close);
    status = "CLOSED";
    finish();
    try {
      if (channel) await client.removeChannel(channel);
    } catch { /* Optional transport. */ }
  }
  async function send(event, payload) {
    try {
      return (await channel.send({ type: "broadcast", event, payload })) === "ok";
    } catch {
      return false;
    }
  }
  async function notify() {
    if (!pending || pending.sent || status !== "SUBSCRIBED") return;
    const { id, until } = pending;
    if (Date.now() >= until) return finish();
    pending.sent = true;
    if (!(await send("request", { id })) && pending?.id === id) finish();
  }

  try {
    channel = client.channel("aventure-reprise:" + owner, {
      config: { private: true, broadcast: { self: false } },
    });
    channel.on("broadcast", { event: "request" }, async ({ payload }) => {
      const { id } = payload ?? {};
      if (signal.aborted || receiving || pending || status !== "SUBSCRIBED" ||
          typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) return;
      // Devices may have very different clocks. Each measures its own wait.
      const until = Date.now() + waitMs;
      receiving = true;
      try {
        if ((await onRequest(until)) === true && !signal.aborted && Date.now() < until)
          await send("ready", { id });
      } catch { /* A failed save must not confirm the handoff. */ }
      finally { receiving = false; }
    });
    channel.on("broadcast", { event: "ready" }, ({ payload }) => {
      if (pending?.sent && payload?.id === pending.id) finish(Date.now() < pending.until);
    });
    signal.addEventListener("abort", close, { once: true });
    channel.subscribe((state) => {
      // Avoid retrying a refused private channel on deployments without the migration.
      if (!status && state === "CHANNEL_ERROR") return void close();
      if (status === "CLOSED") return;
      status = state;
      if (state === "SUBSCRIBED") void notify();
      else finish();
    });
  } catch {
    void close();
    return unavailable;
  }

  // The single deadline covers joining as well as waiting for the old device.
  return async () => {
    if (signal.aborted || pending || receiving || (status && status !== "SUBSCRIBED")) return false;
    return new Promise((resolve) => {
      pending = { id: crypto.randomUUID(), until: Date.now() + waitMs, resolve, timer: setTimeout(finish, waitMs) };
      void notify();
    });
  };
}

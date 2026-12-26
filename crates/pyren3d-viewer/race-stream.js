// One private subscription per screen. A spectator receives only shared
// fields. A runner receives the same snapshot with their own bib and kit.
export function raceStream(client, receive, refresh, status) {
  let topic,
    channel,
    connected = false;
  function close() {
    topic = undefined;
    connected = false;
    const previous = channel;
    channel = undefined;
    if (previous?.close) previous.close();
    else if (previous) client.removeChannel(previous).catch(() => {});
  }
  function follow(race) {
    const next = ["waiting", "live"].includes(race.phase) ? race.stream : undefined;
    if (next === topic || (next?.ticket && next.ticket === topic?.ticket)) return;
    close();
    if (!next) return;
    topic = next;
    try {
      const frame = (current, payload) => {
        if (channel !== current || payload?.id !== race.id) return;
        if (payload.refresh) return refresh();
        if (!Array.isArray(payload.rows) || !!race.me !== !!payload.me) return;
        receive({
          ...payload,
          stream: next,
          rows: payload.rows.map((row) => ({ ...row, me: row.bib === payload.bib })),
        });
      };
      if (next.ticket) {
        const socket = new WebSocket(next.url, ["competition.v1", next.ticket]);
        channel = socket;
        socket.onopen = () => {
          if (channel !== socket) return;
          connected = true;
          status();
          refresh();
        };
        socket.onmessage = ({ data }) => {
          if (channel === socket) frame(socket, JSON.parse(data));
        };
        socket.onclose = () => {
          if (channel !== socket) return;
          channel = topic = undefined;
          connected = false;
          status();
        };
        return;
      }
      if (!client) return;
      const current = client.channel(topic, { config: { private: true } });
      channel = current;
      current
        .on("broadcast", { event: "frame" }, ({ payload }) => frame(current, payload))
        .subscribe((state) => {
          if (current !== channel) return;
          connected = state === "SUBSCRIBED";
          status();
          // Cover the window between the HTTP snapshot and the socket joining,
          // including a reconnect after a sleeping phone missed the finish.
          if (connected) refresh();
        });
    } catch {
      close();
    }
  }
  return { follow, close, connected: () => connected };
}

export function newer(previous, next) {
  if (!previous) return true;
  if (previous.id !== next.id) return false;
  if (previous.version !== next.version) return next.version > previous.version;
  if (next.now !== previous.now) return next.now > previous.now;
  return !!next.me && !previous.me;
}

export function refreshDelay(r, connected, failed, age) {
  if (failed) return 4500;
  if (r?.phase === "waiting") return Math.max(300, Math.min(connected ? 60000 : 6000, r.start - r.now - age));
  // Bound HTTP traffic even at ×60. Live broadcasts still arrive every six seconds.
  if (r?.phase === "live" && r.timeScale > 1) return Math.max(2000, Math.min(6000, 30000 / r.timeScale));
  // Healthy streams reset the watchdog on every new frame.
  return connected ? Math.max(2000, 10000 - age) : 6000;
}

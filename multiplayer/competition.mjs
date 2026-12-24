import { DurableObject } from "cloudflare:workers";

const hex = /^[a-f0-9]{64}$/;
const bytes = s => Uint8Array.from(s.match(/../g), p => parseInt(p, 16));
const denied = () => new Response(null, { status: 403 });
const encode = s => new TextEncoder().encode(s);

async function mac(secret, text) {
  const key = await crypto.subtle.importKey("raw", encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encode(text)));
}

export default {
  async fetch(req, env) {
    if (!hex.test(env.COMPETITION_SECRET)) return denied();
    const path = new URL(req.url).pathname;
    const journal = env.COMPETITION.getByName("competition");
    if (path === "/journal" && req.method === "POST") {
      const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get("authorization"))?.[1];
      if (!token || !crypto.subtle.timingSafeEqual(bytes(token), bytes(env.COMPETITION_SECRET))) return denied();
      return journal.fetch("https://competition/journal", { method: "POST", body: req.body });
    }
    if (path !== "/live" || req.headers.get("origin") !== env.ORIGIN ||
        req.headers.get("upgrade")?.toLowerCase() !== "websocket") return denied();
    const [protocol, ticket] = (req.headers.get("sec-websocket-protocol") ?? "").split(/,\s*/);
    const match = /^([a-f0-9]{32})\.([a-f0-9]{64}|public)\.(\d{13})\.([a-f0-9]{64})$/.exec(ticket);
    if (protocol !== "competition.v1" || !match || +match[3] <= Date.now()) return denied();
    const [, id, owner, expires, signature] = match;
    const expected = await mac(env.COMPETITION_SECRET, "live:" + [id, owner, expires].join("."));
    if (!crypto.subtle.timingSafeEqual(expected, bytes(signature))) return denied();
    return journal.fetch("https://competition/live", {
      headers: { Upgrade: "websocket", id, owner, expires },
    });
  },
};

// One SQLite transaction owns the directory, revisions, leases and push recipients.
// Long replays are split so no SQLite row approaches the 2 MiB limit.
export class Competition extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS imported (digest TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS races (id TEXT PRIMARY KEY, version INTEGER, expires INTEGER,
        due INTEGER, last INTEGER, summary TEXT);
      CREATE TABLE IF NOT EXISTS chunks (id TEXT, part INTEGER, data TEXT, PRIMARY KEY(id,part));
      CREATE TABLE IF NOT EXISTS tickets (ticket TEXT PRIMARY KEY, uid TEXT, expires INTEGER, data TEXT);
      CREATE TABLE IF NOT EXISTS alerts (id TEXT, endpoint TEXT, owner TEXT, data TEXT, level TEXT,
        sent TEXT, due INTEGER, expires INTEGER, PRIMARY KEY(id,endpoint));
    `);
    this.frames = new Map();
  }

  rows(query, ...args) {
    return this.sql.exec(query, ...args).toArray();
  }

  save(room, version, due, expires, last) {
    const { id, route = "aneto", start, mode, timeScale = 1, players } = room;
    const summary = JSON.stringify({
      id, route, start, mode, timeScale, entrants: players.length,
      activeOwners: players.filter(p => !p.state || p.state.status === "running").map(p => p.owner),
      finished: players.length >= 2 && players.every(p => p.state && p.state.status !== "running"),
      replay: players.length >= 2 && players.every(p => p.state?.trace?.length),
    });
    this.sql.exec("INSERT OR REPLACE INTO races VALUES(?,?,?,?,?,?)", id, version, expires, due, last, summary);
    this.sql.exec("DELETE FROM chunks WHERE id=?", id);
    const data = JSON.stringify(room);
    for (let i = 0; i < data.length;) {
      let end = Math.min(i + 400000, data.length);
      if (/[\uD800-\uDBFF]/.test(data[end - 1])) end--;
      this.sql.exec("INSERT INTO chunks VALUES(?,?,?)", id, i, data.slice(i, end));
      i = end;
    }
  }

  load({ id, version }, read) {
    const data = this.rows("SELECT data FROM chunks WHERE id=? ORDER BY part", id).map(row => row.data).join("");
    return { room: JSON.parse(data), version, frame: read ? this.frames.get(id) : undefined };
  }

  remove(id) {
    this.sql.exec("DELETE FROM alerts WHERE id=?", id);
    this.sql.exec("DELETE FROM chunks WHERE id=?", id);
    return this.sql.exec("DELETE FROM races WHERE id=?", id).rowsWritten > 0;
  }

  // This is the only initialization path. Repeating an acknowledged transfer
  // cannot overwrite later decisions, even if the first response was lost.
  seed(snapshot, digest) {
    const [prior] = this.rows("SELECT digest FROM imported");
    if (prior) return prior.digest === digest;
    for (const { room, version, due, expires } of snapshot.races)
      this.save(room, version, due, expires, 0);
    for (const row of snapshot.alerts)
      this.sql.exec("INSERT INTO alerts VALUES(?,?,?,?,?,?,?,?)", row.id, row.endpoint, row.owner,
        JSON.stringify(row.data), row.level, JSON.stringify(row.sent), row.due, row.expires);
    for (const row of snapshot.tickets)
      this.sql.exec("INSERT INTO tickets VALUES(?,?,?,?)", row.ticket, row.entry.uid, row.expires, JSON.stringify(row.entry));
    this.sql.exec("INSERT INTO imported VALUES(?)", digest);
    return true;
  }

  apply(op, p, now, events) {
    if (!this.rows("SELECT 1 FROM imported").length) throw Error("Import required");
    const { id, endpoint, owner } = p;
    switch (op) {
      case "directory":
        return this.rows("SELECT summary FROM races WHERE expires>? ORDER BY id", now).map(r => JSON.parse(r.summary));
      case "issue":
        this.sql.exec("INSERT INTO tickets VALUES(?,?,?,?)", p.ticket, p.entry.uid, p.entry.until, JSON.stringify(p.entry));
        return true;
      case "take": {
        const [row] = this.rows("DELETE FROM tickets WHERE ticket=? AND uid=? AND expires>? RETURNING data", p.ticket, p.uid, now);
        return row ? JSON.parse(row.data) : null;
      }
      case "delete":
        if (!this.remove(id)) return false;
        events.push({ shared: { id, refresh: true } });
        return true;
      case "live_load": {
        const [row] = this.rows("SELECT id,version FROM races WHERE id=? AND expires>?", id, now);
        return row ? this.load(row, p.read) : null;
      }
      case "live_save": {
        const { room, frame, version } = p;
        const [old] = this.rows("SELECT version,expires FROM races WHERE id=?", room.id);
        if ((old?.version ?? 0) !== version || old?.expires <= now) return false;
        if (frame.shared.id !== room.id || frame.shared.version !== version + 1) throw Error("Invalid frame");
        this.save(room, version + 1, nextFrame(frame.shared), old?.expires ?? room.start + 30 * 86400000, frame.shared.now);
        events.push(frame);
        return true;
      }
      case "live_claim":
        return this.rows("SELECT id,version FROM races WHERE due<=? AND expires>? ORDER BY due,id LIMIT 16", now, now)
          .map(row => {
            this.sql.exec("UPDATE races SET due=? WHERE id=?", now + 25000, row.id);
            return this.load(row, false);
          });
      case "live_publish":
        for (const frame of p.frames) {
          const s = frame.shared;
          if (this.sql.exec("UPDATE races SET due=?,last=? WHERE id=? AND version=? AND last<? AND due IS NOT NULL AND expires>?",
            nextFrame(s), s.now, s.id, s.version, s.now, now).rowsWritten) events.push(frame);
        }
        return true;
      case "follow": {
        if (!this.rows("SELECT 1 FROM races WHERE id=? AND expires>?", id, now).length ||
            this.rows("SELECT 1 FROM alerts WHERE id=? AND owner=? AND endpoint<>?", id, owner, endpoint).length >= 4) return false;
        this.sql.exec(`INSERT INTO alerts VALUES(?,?,?,?,?,'[]',?,?) ON CONFLICT(id,endpoint) DO UPDATE SET
          owner=excluded.owner,data=excluded.data,level=excluded.level,
          sent=CASE WHEN alerts.owner=excluded.owner THEN alerts.sent ELSE '[]' END`,
          id, endpoint, owner, JSON.stringify({ endpoint, keys: p.keys }), p.level, p.start - 600000, p.start + 13 * 3600000);
        return true;
      }
      case "remove":
        this.sql.exec("DELETE FROM alerts WHERE id=? AND owner=? AND endpoint=?", id, owner, endpoint);
        return true;
      case "sent":
        this.sql.exec("UPDATE alerts SET sent=? WHERE id=? AND owner=? AND endpoint=?", JSON.stringify(p.sent), id, owner, endpoint);
        return true;
      case "due": {
        const rows = this.rows(`SELECT a.*,r.summary FROM alerts a JOIN races r USING(id)
          WHERE a.due<=? AND a.expires>? ORDER BY a.due LIMIT 32`, now, now);
        return rows.map(({ summary, ...entry }) => {
          const race = JSON.parse(summary);
          const due = now < race.start ? Math.min(now + 25000, race.start)
            : now + (race.timeScale > 1 ? 10000 : 25000);
          this.sql.exec("UPDATE alerts SET due=? WHERE id=? AND endpoint=?", due, entry.id, entry.endpoint);
          return entry;
        });
      }
      default: throw Error("Unknown operation");
    }
  }

  async schedule(floor = 0) {
    const [{ due }] = this.rows(`SELECT min(t) due FROM (
      SELECT min(due) t FROM races UNION ALL SELECT min(expires) FROM races
      UNION ALL SELECT min(due) FROM alerts UNION ALL SELECT min(expires) FROM alerts
      UNION ALL SELECT min(expires) FROM tickets)`);
    const next = due === null ? null : Math.max(due, floor);
    const current = await this.ctx.storage.getAlarm();
    if (current === next) return;
    if (next === null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next);
  }

  broadcast(frame) {
    const { shared, personal } = frame;
    const { id } = shared;
    const done = shared.refresh || nextFrame(shared) === null;
    if (done) this.frames.delete(id);
    else this.frames.set(id, frame);
    for (const ws of this.ctx.getWebSockets(id)) {
      try {
        const { owner, expires } = ws.deserializeAttachment();
        if (expires <= Date.now()) ws.close(1000, "Expired");
        else ws.send(JSON.stringify(done ? { id, refresh: true } :
          owner === "public" ? shared : { ...shared, ...personal[owner] }));
      } catch { /* A closed screen will reload its snapshot. */ }
    }
  }

  async fetch(req) {
    if (req.headers.get("Upgrade") === "websocket") {
      const { id, owner, expires } = Object.fromEntries(req.headers);
      if (!this.rows("SELECT 1 FROM races WHERE id=? AND expires>?", id, Date.now()).length) return denied();
      const [client, server] = Object.values(new WebSocketPair());
      server.serializeAttachment({ owner, expires: +expires });
      this.ctx.acceptWebSocket(server, [id]);
      return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "competition.v1" } });
    }
    const { op, payload = {} } = await req.json();
    const digest = op === "seed"
      ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", encode(JSON.stringify(payload))))).join(".")
      : null;
    return this.ctx.blockConcurrencyWhile(async () => {
      const events = [];
      const value = this.ctx.storage.transactionSync(() => op === "seed"
        ? this.seed(payload, digest)
        : this.apply(op, payload, Date.now(), events));
      for (const frame of events) this.broadcast(frame);
      if (op !== "directory" && op !== "live_load" && op !== "sent")
        await this.schedule(this.retryAt ?? 0);
      return Response.json(value);
    });
  }

  webSocketMessage(ws) { ws.close(1008, "Read only"); }
  webSocketClose(ws) { ws.close(); }

  async alarm() {
    // Arm recovery before calling Vercel. The callback must be able to claim
    // and publish through this same object while the HTTP request is in flight.
    const work = await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      const events = [];
      this.ctx.storage.transactionSync(() => {
        for (const { id } of this.rows("SELECT id FROM races WHERE expires<=?", now)) {
          this.remove(id);
          events.push({ shared: { id, refresh: true } });
        }
        this.sql.exec("DELETE FROM alerts WHERE expires<=?", now);
        this.sql.exec("DELETE FROM tickets WHERE expires<=?", now);
      });
      for (const event of events) this.broadcast(event);
      const simulation = this.rows("SELECT 1 FROM races WHERE due<=? LIMIT 1", now).length > 0;
      const alerts = this.rows("SELECT 1 FROM alerts WHERE due<=? LIMIT 1", now).length > 0;
      this.retryAt = now + 25000;
      await this.schedule(this.retryAt);
      return { simulation, alerts };
    });
    if (!work.simulation && !work.alerts) {
      this.retryAt = 0;
      await this.ctx.blockConcurrencyWhile(() => this.schedule());
      return;
    }
    try {
      const result = await fetch(this.env.ORIGIN + "/api/competition", {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(24000),
        headers: {
          "x-competition-tick": Array.from(await mac(this.env.COMPETITION_SECRET, "schedule"),
            byte => byte.toString(16).padStart(2, "0")).join(""),
          "x-competition-simulation": work.simulation ? "1" : "0",
          "x-competition-alerts": work.alerts ? "1" : "0",
        },
      });
      if (!result.ok) throw Error("Competition callback failed");
    } finally {
      this.retryAt = 0;
    }
    await this.ctx.blockConcurrencyWhile(() => this.schedule(Date.now() + 250));
  }
}

function nextFrame({ phase, start, now }) {
  if (phase === "waiting") return start;
  return phase === "live" ? now + 6000 : null;
}

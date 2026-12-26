// One SQLite-backed object serializes changes to the ten seats, including
// the two sides of an exchange. No SQL write on an ordinary position ping.
import { parties, roster, depart, presence } from "./teams.mjs";
import { record, acceptProofs } from "./scores.mjs";

export class Rejected extends Error {}
export function requireThat(ok, message = "Commande refusée.") {
  if (!ok) throw new Rejected(message);
}
export const uuid = (value) =>
  typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const hex = (data) => Array.from(new Uint8Array(data), (n) => n.toString(16).padStart(2, "0")).join("");
const encode = (value) => new TextEncoder().encode(value);
const digest = (value) => crypto.subtle.digest("SHA-256", encode(value)).then(hex);
const now = () => Date.now();
const empty = () => ({ revision: 0 });
const lifetime = 7 * 86400000;

function character(payload, legacy = false) {
  requireThat(typeof payload === "string" && encode(payload).length <= 5242880);
  const a = JSON.parse(payload);
  if (legacy && !a?.avatar?.id && a?.runner && a.simulation) {
    return { ...a, avatar: {}, pack: a.pack ?? {} };
  }
  requireThat(uuid(a?.avatar?.id) && typeof a.avatar.name === "string" && a.pack && a.runner);
  return a;
}

export class Journal {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS state (k TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
    this.online = new Map();
    // Seat state outlives hibernation without writing to SQLite at each ping.
    for (const ws of ctx.getWebSockets()) {
      const peer = ws.deserializeAttachment();
      if (peer?.seat?.until > now() && this.get("lease:" + peer.owner)?.hash === peer.hash)
        this.online.set(peer.owner, peer.seat);
    }
    this.pending = new Set();
    this.handoffs = new Map();
    this.teams = this.get("teams") ?? [];
  }

  read(key) {
    return this.sql.exec("SELECT value FROM state WHERE k=?", key).toArray()[0]?.value;
  }

  get(key) {
    let raw = this.read(key);
    if (raw?.startsWith("#")) {
      const count = Number(raw.slice(1));
      raw = Array.from({ length: count }, (_, i) => this.read("part:" + key + ":" + i)).join("");
    }
    return raw === undefined ? undefined : JSON.parse(raw);
  }

  put(key, value) {
    const store = (k, raw) =>
      this.sql.exec(
        "INSERT INTO state VALUES(?,?) ON CONFLICT(k) DO UPDATE SET value=excluded.value",
        k,
        raw,
      );
    // A legacy save can be 5 MiB. Keep every SQLite row below 2 MiB.
    const large = /^(save|history|live|trace|proof):/.test(key);
    if (
      large &&
      this.sql.exec("SELECT 1 FROM state WHERE k=? AND substr(value,1,1)='#'", key).toArray().length
    )
      this.sql.exec("DELETE FROM state WHERE k GLOB ?", "part:" + key + ":*");
    if (value === undefined) {
      this.sql.exec("DELETE FROM state WHERE k=?", key);
      return;
    }
    const raw = JSON.stringify(value);
    // Frequent replay snapshots are mostly ASCII. Measure their actual byte
    // size before splitting, leaving ample headroom for the key and SQLite.
    if (
      !large ||
      raw.length < 500000 ||
      (key.startsWith("live:") && raw.length < 1800000 && encode(raw).length < 1800000)
    ) {
      store(key, raw);
      return;
    }
    let count = 0;
    for (let i = 0; i < raw.length; ) {
      let end = Math.min(raw.length, i + 500000);
      if (/[\uD800-\uDBFF]/.test(raw[end - 1])) end--;
      store("part:" + key + ":" + count++, raw.slice(i, end));
      i = end;
    }
    store(key, "#" + count);
  }

  archive(owner, row) {
    const key = "archives:" + owner;
    const ids = this.get(key) ?? [];
    if (ids.length === 5) this.put("history:" + ids.pop(), undefined);
    const id = crypto.randomUUID();
    this.put("history:" + id, { revision: 0, updated: row.updated, payload: row.payload });
    this.put(key, [id, ...ids]);
  }

  atomic(operation) {
    const snapshot = structuredClone(this.teams);
    try {
      return this.ctx.storage.transactionSync(operation);
    } catch (e) {
      this.teams = snapshot;
      throw e;
    }
  }

  async sign(fields) {
    this.key ??= crypto.subtle.importKey(
      "raw",
      Uint8Array.from(this.env.RELAY_SECRET.match(/../g), (n) => parseInt(n, 16)),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const data = encode(JSON.stringify(fields));
    return hex(data) + "." + hex(await crypto.subtle.sign("HMAC", await this.key, data));
  }

  async open({ owner, seed, live }) {
    requireThat(uuid(owner));
    const token = crypto.randomUUID() + crypto.randomUUID();
    const hash = await digest(token);
    const expires = now() + lifetime;
    return this.atomic(() => {
      if (!this.get("save:" + owner)) {
        if (!seed) return { importRequired: true };
        requireThat(Number.isSafeInteger(seed.revision) && seed.revision >= 0);
        if (seed.revision) {
          requireThat(uuid(seed.id) && uuid(seed.write));
          const data = character(seed.payload, true);
          if (data.avatar.id) this.bind(owner, data);
          if (live) this.put("live:" + owner, live);
        }
        this.put("save:" + owner, seed);
      }
      // A new login must not take over a different device without its
      // explicit claim. Keep a bounded set of account sessions.
      const keys = this.get("keys:" + owner) ?? [];
      if (keys.length >= 5) this.put("auth:" + keys.shift(), undefined);
      this.put("keys:" + owner, [...keys, hash]);
      this.put("auth:" + hash, { owner, expires });
      return { token, expires };
    });
  }

  bind(owner, data) {
    const id = data.avatar.id;
    const existing = this.get("avatar:" + id);
    requireThat(!existing || existing === owner, "Ce personnage est déjà utilisé.");
    this.put("avatar:" + id, owner);
  }

  async connect(token) {
    const hash = await digest(token);
    const auth = this.get("auth:" + hash);
    if (!auth || auth.expires <= now()) return new Response(null, { status: 403 });
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket, [hash]);
    socket.serializeAttachment({ ...auth, hash, control: true, start: 0, count: 0 });
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": "herisson.v2" },
    });
  }

  async message(socket, message) {
    const peer = socket.deserializeAttachment();
    if (typeof message !== "string" || message.length > 12000000) return socket.close(1009, "Invalid frame");
    if (now() - peer.start >= 1000) {
      peer.start = now();
      peer.count = 0;
    }
    if (++peer.count > 20 || peer.expires <= now() || !this.get("auth:" + peer.hash))
      return socket.close(4001, "Expired");
    socket.serializeAttachment(peer);
    let id;
    try {
      const frame = JSON.parse(message);
      id = frame.id;
      requireThat(Number.isSafeInteger(id));
      const data = await this.request(peer, frame.method, frame.args, frame.session, socket);
      if (frame.method === "seat" || frame.method === "sync") {
        const attachment = socket.deserializeAttachment();
        attachment.seat = this.online.get(peer.owner);
        if (frame.method === "sync") {
          attachment.session = data.busy || frame.args.p_action === "release" ? undefined : frame.session;
          // Bind a single handoff attempt to the lease that denied this claim.
          const denied = data.busy && frame.args.p_action === "claim" && this.get("lease:" + peer.owner);
          attachment.blocked = denied
            ? { session: frame.session, holder: denied.session, hash: denied.hash }
            : undefined;
        }
        socket.serializeAttachment(attachment);
      }
      socket.send(JSON.stringify({ id, data }));
    } catch (e) {
      const error = e instanceof Rejected ? e.message : "Session indisponible. Réessaie.";
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id, error }));
    }
  }

  // Only an active request lives in memory. A lost connection or a restart
  // leaves the durable lease intact and requires a fresh claim.
  handoff(socket, peer, session, lease) {
    const { owner, blocked } = peer;
    delete peer.blocked;
    socket.serializeAttachment(peer);
    if (
      !blocked || blocked.session !== session || !lease || lease.until <= now() ||
      blocked.holder !== lease.session || blocked.hash !== lease.hash || this.handoffs.has(owner)
    ) return { ready: false };
    const holder = this.ctx.getWebSockets(lease.hash).find((ws) => {
      const p = ws.deserializeAttachment();
      return ws !== socket && ws.readyState === WebSocket.OPEN && p.owner === owner &&
        p.hash === lease.hash && p.session === lease.session && p.expires > now();
    });
    if (!holder || !this.get("auth:" + lease.hash)) return { ready: false };
    const nonce = crypto.randomUUID(), until = now() + 3000;
    return new Promise((resolve) => {
      const finish = (ready) => {
        clearTimeout(timer);
        this.handoffs.delete(owner);
        resolve({ ready });
      };
      const timer = setTimeout(() => finish(false), 3000);
      this.handoffs.set(owner, { nonce, until, holder, socket, requester: peer, finish });
      try {
        holder.send(JSON.stringify({ handoff: nonce, session: lease.session }));
      } catch {
        finish(false);
      }
    });
  }

  async request(peer, method, args, session, socket) {
    const { owner, hash } = peer;
    if (method === "resume") return { owner, expires: peer.expires };
    if (method === "logout") {
      this.put("auth:" + hash, undefined);
      if (this.get("lease:" + owner)?.hash === hash) {
        this.handoffs.get(owner)?.finish(false);
        this.put("lease:" + owner, undefined);
        this.online.delete(owner);
      }
      return true;
    }
    const lease = this.get("lease:" + owner);
    if (method === "handoff") return this.handoff(socket, peer, session, lease);
    if (method === "sync") {
      const row = this.atomic(() => this.sync(peer, session, args, lease));
      if (args.p_compact && args.p_write && !row.conflict && row.write === args.p_write &&
          row.id === args.p_adventure && row.payload === args.p_payload) {
        const { payload, ...receipt } = row;
        return { ...receipt, conflict: false, payloadSha256: await digest(payload) };
      }
      return row;
    }
    requireThat(
      lease?.hash === hash && lease.session === session && lease.until > now(),
      "Session active sur un autre appareil. Rouvre Aventure.",
    );
    if (method === "handoffAck") {
      const pending = this.handoffs.get(owner);
      if (!pending || pending.holder !== socket || pending.nonce !== args.nonce) return { ready: false };
      const { requester } = pending;
      const ready = args.ready === true && pending.until > now() &&
        pending.socket.readyState === WebSocket.OPEN && requester.expires > now() &&
        !!this.get("auth:" + requester.hash);
      if (ready) {
        this.put("lease:" + owner, undefined);
        this.online.delete(owner);
      }
      pending.finish(ready);
      return { ready };
    }
    if (method === "records") {
      requireThat(!args.p_id || uuid(args.p_id));
      return record(this, owner, args);
    }
    const save = this.get("save:" + owner);
    const avatar = character(save.payload).avatar.id;
    if (method === "verify") {
      requireThat(args.owner === owner && args.avatar === avatar);
      return this.verify(owner, args, lease);
    }
    if (method === "seat") return presence(this, owner, avatar, args);
    requireThat(method === "party" && args.p_avatar === avatar);
    const seat = this.online.get(owner);
    requireThat(seat && seat.until > now() && seat.session === args.p_session && seat.id === avatar);
    const data = this.atomic(() => parties(this, owner, args.p_step, args.p_action, now()));
    if (data.members.length > 1 && !data.paused)
      data.ticket = await this.sign({
        id: avatar,
        key: seat.key,
        seat: seat.seat,
        room: data.room,
        until: now() + 3000,
      });
    delete data.room;
    return data;
  }

  sync({ owner, hash }, session, a, lease) {
    requireThat(uuid(session) && a.p_session === session);
    const action = a.p_action ?? "sync",
      key = "lease:" + owner;
    const row = this.get("save:" + owner);
    const held = lease?.session === session && lease.hash === hash;
    const busy = { revision: 0, busy: true };
    if (action === "claim" || action === "takeover") {
      if (!held && lease?.until > now() && action !== "takeover" && a.p_previous !== lease.session)
        return busy;
      if (!held) {
        this.handoffs.get(owner)?.finish(false);
        this.online.delete(owner);
      }
      this.put(key, { session, hash, until: now() + 90000 });
      return row;
    }
    if (!held) return busy;
    if (action === "release") {
      this.handoffs.get(owner)?.finish(false);
      this.put(key, undefined);
      this.online.delete(owner);
      return empty();
    }
    if (action === "renew") {
      this.put(key, { ...lease, until: now() + 90000 });
      return empty();
    }
    requireThat(lease.until > now(), "Session expirée. Rouvre Aventure.");
    const archives = () => this.get("archives:" + owner) ?? [];
    if (action === "history") {
      requireThat(Number.isInteger(a.p_index) && a.p_index >= 0 && a.p_index < 5);
      const id = archives()[a.p_index];
      return id ? this.get("history:" + id) : empty();
    }
    if (action === "archive") {
      requireThat(a.p_revision === row.revision);
      character(a.p_payload);
      this.archive(owner, { updated: new Date().toISOString(), payload: a.p_payload });
      return empty();
    }
    requireThat(["sync", "restore", "resolve"].includes(action));
    if (action === "resolve") requireThat(!a.p_replace);
    if (a.p_revision == null) return row;
    if (row.write && row.write === a.p_write)
      return row.payload === a.p_payload && row.id === a.p_adventure ? row : { ...row, conflict: true };
    if (row.revision !== a.p_revision || (row.revision && (row.id !== a.p_adventure) !== !!a.p_replace))
      return { ...row, conflict: true };
    requireThat(uuid(a.p_adventure) && uuid(a.p_write));
    const data = character(a.p_payload);
    const old = row.payload && character(row.payload, true);
    if (action === "restore")
      requireThat(a.p_replace && archives().some((id) => this.get("history:" + id).payload === a.p_payload));
    if (old?.avatar.id && !a.p_replace) requireThat(data.avatar.id === old.avatar.id);
    if (old && a.p_replace) {
      requireThat(!old.pack.loan && !data.pack.loan);
      depart(this, owner);
      this.put("live:" + owner, undefined);
      this.online.delete(owner);
    }
    if (!a.p_replace || action === "restore") {
      requireThat(
        (data.pack.transfer_seq ?? 0) === (old?.pack.transfer_seq ?? 0) &&
          (data.pack.loan ?? null) === (old?.pack.loan ?? null),
        "Transfert à synchroniser.",
      );
    }
    if (!old?.avatar.id || a.p_replace) this.bind(owner, data);
    const result = {
      id: a.p_adventure,
      write: a.p_write,
      revision: row.revision + 1,
      payload: a.p_payload,
      updated: new Date().toISOString(),
    };
    this.put("save:" + owner, result);
    // At a milestone keep the arrival itself. During conflict resolution keep
    // the discarded version, even if a recent archive exists.
    const milestone = old && action === "sync" && !a.p_replace && (
      (data.book?.shelter && data.book.shelter !== old.book?.shelter) ||
      data.journey?.last_success?.[0] > (old.journey?.last_success?.[0] ?? 0)
    );
    if (old && (milestone || a.p_replace || action === "resolve" ||
        now() - (this.get("archived:" + owner) ?? 0) >= 300000)) {
      this.archive(owner, milestone ? result : row);
      this.put("archived:" + owner, now());
    }
    return result;
  }

  async verify(owner, body, lease) {
    const key = "live:" + owner;
    const prior = this.get(key) ?? { revision: 0, display: null, credit: 0 };
    const view = (row) => ({ revision: row.revision, display: row.display, accepted: row.accepted ?? 0 });
    if (body.op === "read" || (prior.nonce && prior.nonce === body.nonce)) return view(prior);
    requireThat(
      body.op !== "begin" ||
        (!JSON.parse(this.get("save:" + owner).payload).pack.loan && !prior.inventory?.loan),
      "Rends la corde avant un nouveau départ.",
    );
    requireThat(body.revision === prior.revision && uuid(body.nonce) && JSON.stringify(body).length <= 24576);
    requireThat(!this.pending.has(owner), "Vérification en cours.");
    this.pending.add(owner);
    try {
      const adventure = this.get("save:" + owner).id;
      const group = roster(this, owner, now());
      const row = { ...prior, ...group, now: now() };
      delete row.checkpoint;
      const response = await fetch(this.env.ORIGIN + "/api/aneto", {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
        headers: {
          "content-type": "application/json",
          "x-aventure": "1",
          "x-herisson-replay": this.env.EDGE_SECRET,
        },
        body: JSON.stringify({ row, body }),
      });
      const write = await response.json();
      if (response.status === 400) throw new Rejected(write.error);
      requireThat(
        response.ok && write.previous && write.nonce === body.nonce && write.revision === prior.revision,
      );
      return this.atomic(() => {
        const current = this.get("lease:" + owner);
        const live = this.get(key);
        requireThat(
          current?.hash === lease.hash &&
            current.session === lease.session &&
            current.until > now() &&
            this.get("save:" + owner).id === adventure &&
            (live?.revision ?? 0) === prior.revision &&
            live?.ticket === prior.ticket &&
            this.get("auth:" + lease.hash),
        );
        const checkpoints = [];
        const latest = roster(this, owner, now(), checkpoints);
        requireThat(
          latest.roster === group.roster &&
            latest.team === write.team &&
            latest.award?.receipt === group.award?.receipt &&
            latest.slack === group.slack &&
            JSON.stringify(latest.belay) === JSON.stringify(group.belay),
          "La cordée a changé. Reprends le suivi.",
        );
        const { accepted, checkpoint } = acceptProofs(this, owner, write, group, prior, checkpoints);
        const result = { ...write, revision: prior.revision + 1, accepted, ticket: crypto.randomUUID() };
        delete result.proofs;
        delete result.positions;
        // Temporary solo verification (partner offline) must not discard the latest team proof.
        if (checkpoint) result.checkpoint = checkpoint;
        else if (live?.checkpoint && this.teams.some((t) => t.epoch === live.checkpoint.epoch))
          result.checkpoint = live.checkpoint;
        else delete result.checkpoint;
        this.put(key, result);
        return view(result);
      });
    } finally {
      this.pending.delete(owner);
    }
  }
}

import { Journal } from "./session.mjs";
import { DurableObject } from "cloudflare:workers";

const hex = /^[a-f0-9]{64}$/;
const bytes = value => Uint8Array.from(value.match(/../g), pair => parseInt(pair, 16));
const protocol = "herisson.v1";

// Validate the original signed bytes. Do not parse and re-serialize before verifying.
async function grant(ticket, secret) {
  if (!hex.test(secret) || typeof ticket !== "string" || ticket.length > 1024 ||
      !/^(?:[a-f0-9]{2})+\.[a-f0-9]{64}$/.test(ticket)) return;
  const [body, mac] = ticket.split(".").map(bytes);
  const key = await crypto.subtle.importKey("raw", bytes(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  if (!await crypto.subtle.verify("HMAC", key, mac, body)) return;
  const g = JSON.parse(new TextDecoder().decode(body));
  if (typeof g.id === "string" && /^[a-z0-9-]{1,80}$/i.test(g.id) &&
      Number.isInteger(g.seat) && g.seat >= 0 && g.seat < 10 && hex.test(g.key) &&
      (g.room === null || hex.test(g.room)) && Number.isSafeInteger(g.until) && g.until > Date.now()) return g;
}

const deny = () => new Response(null, { status: 403 });
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/v2/open" || path === "/v2/socket") {
      if (!hex.test(env.EDGE_SECRET) || !hex.test(env.RELAY_SECRET) || env.EDGE_SECRET === env.RELAY_SECRET || !env.ORIGIN)
        return deny();
      const session = env.MASSIF.getByName("journal");
      if (path === "/v2/open") {
        const supplied = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get("Authorization"))?.[1];
        if (request.method !== "POST" || !hex.test(supplied) ||
          !crypto.subtle.timingSafeEqual(bytes(supplied), bytes(env.EDGE_SECRET))) return deny();
        return session.fetch("https://journal/open", { method:"POST", body:request.body });
      }
      const [version, token] = (request.headers.get("Sec-WebSocket-Protocol") || "").split(/,\s*/);
      if (request.method !== "GET" || request.headers.get("Origin") !== env.ORIGIN ||
        request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
        version !== "herisson.v2" || !/^[a-f0-9-]{72}$/.test(token)) return deny();
      return session.fetch("https://journal/socket", { headers:{ Upgrade:"websocket", "X-Session":token } });
    }
    if (request.method !== "GET" || new URL(request.url).pathname !== "/v1" ||
        request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
        !env.ORIGIN || request.headers.get("Origin") !== env.ORIGIN) return deny();
    const [version, ticket] = (request.headers.get("Sec-WebSocket-Protocol") || "").split(/,\s*/);
    if (version !== protocol) return deny();
    const seat = await grant(ticket, env.RELAY_SECRET);
    if (!seat || seat.room !== null) return deny();
    // Exactly one room for this ten-seat massif. Never forward client headers.
    // Seats from the old SQL pool must not evict journal seats during rollout.
    return env.MASSIF.getByName(seat.journal ? "maladeta-v2" : "maladeta").fetch("https://massif/v1", {
      headers: { Upgrade: "websocket", "X-Seat": JSON.stringify(seat) },
    });
  },
};

function send(ws, value) {
  try {
    ws.send(JSON.stringify(value));
  } catch {
    ws.close(1011, "Disconnected");
  }
}

// Distinct object names isolate the untrusted visual relay from the journal.
// Neither connection stores a bearer credential in its attachment.
export class Massif extends DurableObject {
  present() {
    const now = Date.now(), peers = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const peer = ws.deserializeAttachment();
      if (peer.until <= now) ws.close(4001, "Expired");
      else peers.push([ws, peer]);
    }
    return peers;
  }

  roster() {
    const peers = this.present();
    const members = peers.map(([, { id, seat, epoch }]) => ({ id, seat, epoch }));
    for (const [ws] of peers) send(ws, { type: "roster", members });
  }

  get journal() {
    return this.session ??= new Journal(this.ctx, this.env);
  }

  async fetch(request) {
    if (new URL(request.url).hostname === "journal") {
      if (request.method === "POST") {
        try {
          return Response.json(await this.journal.open(await request.json()), { headers:{"Cache-Control":"no-store"} });
        } catch { return deny(); }
      }
      return this.journal.connect(request.headers.get("X-Session"));
    }
    const seat = JSON.parse(request.headers.get("X-Seat"));
    if (seat.until <= Date.now()) return deny();
    for (const [ws, old] of this.present()) {
      if (old.id !== seat.id && old.seat !== seat.seat) continue;
      if (old.until >= seat.until) return deny();
      ws.close(4002, "Replaced");
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ ...seat, epoch: crypto.randomUUID(), count: 0, start: 0, seq: 0 });
    this.roster();
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": protocol } });
  }

  async webSocketMessage(ws, message) {
    if (ws.deserializeAttachment()?.control) return this.journal.message(ws,message);
    if (typeof message !== "string" || message.length > 4096) return ws.close(1009, "Invalid frame");
    let frame;
    try { frame = JSON.parse(message); } catch { return ws.close(1007, "Invalid JSON"); }
    const peer = ws.deserializeAttachment();
    const now = Date.now();
    if (peer.until <= now) return ws.close(4001, "Expired");
    if (now - peer.start >= 1000) { peer.start = now; peer.count = 0; }
    if (++peer.count > 16) return ws.close(1008, "Rate limit");
    peer.serial = (peer.serial || 0) + 1;
    ws.serializeAttachment(peer);
    if (frame?.type === "renew" || frame?.type === "party") {
      const party = frame.type === "party";
      const next = frame.ticket === null && party ? null : await grant(frame.ticket, this.env.RELAY_SECRET);
      if (next !== null && (!next || next.id !== peer.id || next.key !== peer.key ||
          next.seat !== peer.seat || !!next.room !== party)) return ws.close(1008, "Invalid grant");
      const current = ws.deserializeAttachment();
      if (current.until <= Date.now()) return ws.close(4001, "Expired");
      if (party) {
        if (peer.serial <= (current.partySerial || 0)) return;
        current.partySerial = peer.serial;
        current.room = next?.room ?? null;
        current.partyUntil = next?.until ?? 0;
      } else {
        current.until = Math.max(current.until, next.until);
        send(ws, { type: "renewed" });
      }
      ws.serializeAttachment(current);
      return;
    }
    if (frame?.type === "position") {
      if (!peer.room || !(peer.partyUntil > now)) return;
      const { x, y } = frame;
      if (![x, y].every(n => Number.isFinite(n) && Math.abs(n) <= 100000)) return;
      for (const [other, p] of this.present()) {
        if (ws !== other && p.room === peer.room && p.partyUntil > now)
          send(other, { type: "position", from: peer.id, x, y });
      }
      return;
    }
    const packet = frame?.packet;
    if (frame?.type !== "public" || packet?.v !== 1 || packet.from !== peer.id ||
        packet.epoch !== peer.epoch || !Number.isSafeInteger(packet.seq) || packet.seq <= peer.seq) return;
    const targeted = ["invite", "gesture", "site"].includes(packet.kind);
    if (targeted ? !Array.isArray(packet.to) || packet.to.length > 9 :
        !(packet.kind === "board" || (packet.kind === "move" && packet.point?.id === peer.id))) return;
    peer.seq = packet.seq;
    ws.serializeAttachment(peer);
    for (const [other, p] of this.present())
      if (ws !== other && (!targeted || packet.to.includes(p.id))) send(other, { type: "public", packet });
  }

  webSocketClose(ws) {
    ws.close(1000);
    if (!ws.deserializeAttachment()?.control) this.roster();
  }

  webSocketError(ws) {
    ws.close(1011);
    if (!ws.deserializeAttachment()?.control) this.roster();
  }
}

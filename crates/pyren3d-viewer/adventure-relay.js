// The only credentials sent to Cloudflare are short-lived relay tickets.
// The server signs the seat and the private room independently.
export class MassifRelay {
  #socket;
  #timer;
  #stopped = false;
  #party = false;
  #sent;
  #positions = new Map();

  constructor({ endpoint, ticket }, { roster, receive, render, failed }, Socket = WebSocket) {
    if (!/^wss:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/v1$/.test(endpoint) || !ticket)
      throw Error("Relais indisponible.");
    this.endpoint = endpoint;
    const socket = this.#socket = new Socket(endpoint, ["herisson.v1", ticket]);
    const disconnect = () => {
      if (this.#stopped) return;
      this.close();
      failed();
    };
    this.disconnect = disconnect;
    this.#timer = setTimeout(disconnect, 8000);
    let joined = false;
    socket.onclose = socket.onerror = disconnect;
    socket.onmessage = ({ data }) => {
      if (this.#stopped) return;
      let frame;
      try { frame = JSON.parse(data); } catch { return disconnect(); }
      if (frame?.type === "renewed") clearTimeout(this.#timer);
      if (frame?.type === "roster" && Array.isArray(frame.members)) {
        if (!joined) clearTimeout(this.#timer);
        joined = true;
        this.#positions.clear();
        this.#sent = undefined;
        roster(frame.members);
      }
      if (frame?.type === "public") receive(frame.packet);
      if (frame?.type === "position" && this.#party && Number.isFinite(frame.x) && Number.isFinite(frame.y)) {
        this.#positions.set(frame.from, { x: frame.x, y: frame.y, at: performance.now() });
        render();
      }
    };
  }

  #write(frame) {
    if (this.#stopped) return false;
    const socket = this.#socket;
    if (socket.readyState !== 1 || socket.bufferedAmount > 32768) {
      this.disconnect();
      return false;
    }
    try {
      socket.send(JSON.stringify(frame));
      return true;
    } catch {
      this.disconnect();
      return false;
    }
  }

  renew(ticket) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(this.disconnect, 8000);
    this.#write({ type: "renew", ticket });
  }

  broadcast(packet) {
    return this.#write({ type: "public", packet });
  }

  authorize(ticket, party) {
    if (!ticket && !this.#party) return;
    if (!ticket || this.#party !== party) {
      this.#positions.clear();
      this.#sent = undefined;
    }
    this.#party = ticket ? party : false;
    this.#write({ type: "party", ticket: ticket ?? null });
  }

  move({ x, y }) {
    if (!this.#party || this.#stopped) return;
    if (this.#sent?.x === x && this.#sent.y === y && performance.now() - this.#sent.at < 950) return;
    if (this.#write({ type: "position", x, y })) this.#sent = { x, y, at: performance.now() };
  }

  // Never feed these points into the verified replay, rope limits or receipts.
  position(id) {
    const point = this.#positions.get(id);
    return point && performance.now() - point.at < 1500 ? point : undefined;
  }

  close() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#positions.clear();
    this.#socket.close();
  }
}

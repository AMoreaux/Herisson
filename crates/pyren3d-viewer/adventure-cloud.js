// One account-bound command stream, separate from the visual position socket.
// During a cloud session no operation may fall back to the historical journal.
const key = "herisson.expedition.v2";
const unavailable = "Relais indisponible. Reprends la session dans un instant.";
let current;
export const cloudEnabled = () =>
  !!globalThis.document?.querySelector?.('meta[name="aventure-cloud"][content="1"]');
export const cloudSession = (owner) => (current?.owner === owner ? current : undefined);
export const inExpedition = () => !!current;

export class Expedition {
  constructor(grant, Socket = WebSocket) {
    if (
      !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(grant.endpoint) ||
      !/^[a-f0-9-]{72}$/.test(grant.token) ||
      !grant.owner ||
      !Number.isSafeInteger(grant.expires)
    )
      throw Error("Session de jeu invalide.");
    this.owner = grant.owner;
    this.grant = grant;
    this.Socket = Socket;
    this.sequence = 0;
    this.waiters = new Map();
  }

  async connect() {
    if (this.closed || this.grant.expires <= Date.now())
      throw Error("Rouvre Aventure pour renouveler ta session.");
    if (this.connecting) return this.connecting;
    const url = this.grant.endpoint.replace("https:", "wss:") + "/v2/socket";
    const socket = (this.socket = new this.Socket(url, ["herisson.v2", this.grant.token]));
    this.connecting = new Promise((resolve, reject) => {
      const timer = setTimeout(() => socket.close(), 8000);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve(socket);
      };
      socket.onmessage = (event) => {
        let frame;
        try {
          frame = JSON.parse(event.data);
        } catch {
          socket.close();
          return;
        }
        const task = this.waiters.get(frame.id);
        if (!task) return;
        if (frame.error) task.reject(Error(frame.error));
        else task.resolve(frame.data);
      };
      socket.onerror = socket.onclose = () => {
        clearTimeout(timer);
        if (this.socket !== socket) return;
        this.socket = this.connecting = undefined;
        const err = new TypeError(unavailable);
        reject(err);
        for (const task of this.waiters.values()) task.reject(err);
      };
    });
    return this.connecting;
  }

  async call(method, args = {}, signal) {
    const socket = await this.connect();
    signal?.throwIfAborted();
    if (socket.readyState !== 1 || this.closed) throw new TypeError(unavailable);
    const id = ++this.sequence;
    const timeout = AbortSignal.timeout(method === "party" ? 3000 : 14000);
    const cancel = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      return await new Promise((resolve, reject) => {
        this.waiters.set(id, { resolve, reject });
        cancel.onabort = () => {
          reject(cancel.reason);
          if (timeout.aborted && this.socket === socket) socket.close();
        };
        socket.send(JSON.stringify({ id, method, args, session: this.session }));
      });
    } finally {
      this.waiters.delete(id);
      cancel.onabort = null;
    }
  }

  async rpc(method, args, signal) {
    try {
      const data = await this.call(method, args, signal);
      if (method === "seat" && data.ticket)
        data.endpoint = this.grant.endpoint.replace("https:", "wss:") + "/v1";
      return { data };
    } catch (e) {
      return { error: { code: e.name === "Error" ? "P0001" : "", message: e.message } };
    }
  }

  close() {
    this.closed = true;
    this.socket?.close();
  }
}

export async function resumeCloud(owner) {
  if (!owner || !cloudEnabled()) return;
  let grant;
  try {
    grant = JSON.parse(sessionStorage.getItem(key));
  } catch {
    return;
  }
  if (grant?.owner !== owner || grant.expires <= Date.now()) return;
  const client = new Expedition(grant);
  try {
    const reply = await client.call("resume");
    if (reply.owner !== owner) throw Error(unavailable);
    current = client;
    return current;
  } catch (e) {
    client.close();
    throw e;
  }
}

export async function startCloud(owner, session, auth) {
  if (!cloudEnabled()) return;
  let client = cloudSession(owner) ?? (await resumeCloud(owner));
  if (!client) {
    const user = (await auth?.getSession())?.data?.session;
    if (user?.user?.id !== owner || !user.access_token) throw Error("Reconnecte-toi à Hérisson.");
    const response = await fetch("/api/aneto", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(30000),
      headers: {
        "content-type": "application/json",
        "x-aventure": "1",
        Authorization: "Bearer " + user.access_token,
      },
      body: JSON.stringify({ op: "cloud", owner }),
    });
    if (!response.ok) throw Error(unavailable);
    const grant = await response.json();
    if (grant.owner !== owner) throw Error(unavailable);
    client = new Expedition(grant);
    sessionStorage.setItem(key, JSON.stringify(grant));
    current = client;
  }
  client.session = session;
  if (auth?.stopAutoRefresh) {
    try {
      await auth.stopAutoRefresh();
    } catch (e) {
      endCloud(owner);
      throw e;
    }
    client.auth = auth;
  }
  return client;
}

export function endCloud(owner, logout = false) {
  const client = cloudSession(owner);
  if (!client) {
    if (logout) sessionStorage.removeItem(key);
    return;
  }
  current = undefined;
  sessionStorage.removeItem(key);
  if (logout)
    void client
      .call("logout")
      .catch(() => {})
      .finally(() => client.close());
  else client.close();
  if (client.auth && !logout) {
    void client.auth.startAutoRefresh?.();
    globalThis.window?.dispatchEvent(new Event("adventure-cloud-closed"));
  }
}

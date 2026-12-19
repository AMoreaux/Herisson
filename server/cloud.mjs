import { diagnostics } from "./diagnostics.mjs";
import { createHmac, timingSafeEqual } from "node:crypto";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../crates/pyren3d-viewer/project.js";
import { races, RaceError } from "./races.mjs";
import { api } from "./api.mjs";
import { alerts } from "./alerts.mjs";
import { qualifications } from "./qualification.mjs";

// The capability is restricted to this journal. No Supabase admin key is
// deployed in Vercel. All player operations still require a verified account.
export function exchange(secret, request = fetch) {
  return async (op, payload = {}) => {
    let method = op.startsWith("live_") ? "aneto_live" : "aneto_exchange";
    let args = { op, payload };
    if (op === "directory") {
      method = "aneto_directory";
      args = {};
    } else if (op === "delete") {
      method = "aneto_delete";
      args = { race_id: payload.id };
    }
    const body = JSON.stringify(args);
    diagnostics?.count("rpc.outBytes", Buffer.byteLength(body));
    const response = await request(SUPABASE_URL + "/rest/v1/rpc/" + method, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        "x-aneto-secret": secret,
        "content-type": "application/json",
      },
      body,
    });
    if (!response.ok) throw Error("Journal indisponible");
    const text = await response.text();
    diagnostics?.count("rpc.inBytes", Buffer.byteLength(text));
    return text ? JSON.parse(text) : null;
  };
}

export function production({ secret, vapid }, call = exchange(secret), options = {}) {
  if (!/^[a-f0-9]{64}$/.test(secret) || !vapid?.privateKey || !vapid.publicKey)
    throw Error("Configuration Aneto incomplète");
  const tickKey = createHmac("sha256", secret).update("schedule").digest("hex");
  // Only internal RPC names reach this adapter, never a client operation.
  const rpc = (op, payload) => diagnostics
    ? diagnostics.timed("rpc." + op, () => call(op, payload))
    : call(op, payload);
  const store = races(null, options.clock, {
    realtime: true,
    list: () => rpc("directory"),
    remove: (id) => rpc("delete", { id }),
    load: (id, _, read) => rpc("live_load", { id, read }),
    save: (room, version, frame) => rpc("live_save", { room, version, frame }),
    claim: () => rpc("live_claim"),
    publish: (frames) => rpc("live_publish", { frames }),
  });
  const gate = qualifications({
    origin: "https://pyrenees-3d.vercel.app",
    request: options.sport,
    clock: options.clock,
    tickets: {
      put: (ticket, entry) => rpc("issue", { ticket, entry }),
      take: (ticket, uid) => rpc("take", { ticket, uid }),
    },
  });
  const push = alerts(null, store, options.send, {
    keys: vapid,
    scheduled: true,
    list: () => rpc("due"),
    sent: (id, owner, endpoint, sent) => rpc("sent", { id, owner, endpoint, sent }),
    remove: (id, owner, endpoint) => rpc("remove", { id, owner, endpoint }),
    async follow(entry) {
      if (!(await rpc("follow", entry))) throw new RaceError("Trop d’appareils.");
    },
  });
  const dispatch = api({ store, gate, push, identify: options.identify, deletionDigest: options.deletionDigest });
  return {
    async handle(req, res) {
      const token = req.headers["x-aneto-tick"];
      if (
        req.method === "POST" &&
        typeof token === "string" &&
        /^[a-f0-9]{64}$/.test(token) &&
        timingSafeEqual(Buffer.from(token), Buffer.from(tickKey))
      ) {
        const simulation = req.headers["x-aneto-simulation"] === "1";
        const begin = diagnostics && performance.now();
        try {
          if (simulation) {
            // Reuse the active race tick for accelerated races, without a new scheduler.
            const accelerated = await store.tick();
            if (accelerated) await push.tick();
          } else await push.tick();
          res.statusCode = 204;
        } catch {
          res.statusCode = 503;
        }
        res.end();
        if (diagnostics && begin !== undefined) {
          const task = simulation ? "tick" : "notifications";
          diagnostics.sample(task + ".ms", performance.now() - begin);
          if (res.statusCode === 503) diagnostics.count(task + ".failed");
          diagnostics.finish(res.statusCode === 503);
        }
        return;
      }
      return dispatch(req, res);
    },
    close() {
      diagnostics?.flush();
      push.close();
      store.close();
    },
  };
}

let service;
export default async function handle(req, res) {
  if (!process.env.ANETO_CONFIG) {
    res.statusCode = 503;
    res.end();
    return;
  }
  service ??= production(JSON.parse(process.env.ANETO_CONFIG));
  return service.handle(req, res);
}

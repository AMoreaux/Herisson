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
    const response = await request(SUPABASE_URL + "/rest/v1/rpc/aneto_exchange", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        "x-aneto-secret": secret,
        "content-type": "application/json",
      },
      body: JSON.stringify({ op, payload }),
    });
    if (!response.ok) throw Error("Journal indisponible");
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

export function production({ secret, vapid }, rpc = exchange(secret), options = {}) {
  if (!/^[a-f0-9]{64}$/.test(secret) || !vapid?.privateKey || !vapid.publicKey)
    throw Error("Configuration Aneto incomplète");
  const tickKey = createHmac("sha256", secret).update("schedule").digest("hex");
  const store = races(null, options.clock, {
    load: (id) => rpc("load", { id }),
    save: (room, version) => rpc("save", { room, version }),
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
  const dispatch = api({ store, gate, push, identify: options.identify });
  return {
    async handle(req, res) {
      const token = req.headers["x-aneto-tick"];
      if (
        req.method === "POST" &&
        typeof token === "string" &&
        /^[a-f0-9]{64}$/.test(token) &&
        timingSafeEqual(Buffer.from(token), Buffer.from(tickKey))
      ) {
        try {
          await push.tick();
          res.statusCode = 204;
        } catch {
          res.statusCode = 503;
        }
        res.end();
        return;
      }
      return dispatch(req, res);
    },
    close() {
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

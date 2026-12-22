import { randomUUID } from "node:crypto";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "../crates/pyren3d-viewer/project.js";
import { RaceError } from "./races.mjs";

const skills = ["climb", "descent", "endurance"];
const stale = "Vérification expirée. Vérifie à nouveau tes sorties.";
const unavailable = "Analyse indisponible. Réessaie ou vérifie ta connexion dans Athlète.";

// Only data from the authenticated sport functions may supply ratings. Their
// 90-day summaries require three distinct runs per indicator, per provider.
export function qualify(data, provider) {
  const count = Number.isInteger(data.count) && data.count >= 0 && data.count <= 40 ? data.count : 0;
  const rows = Array.isArray(data.rows) ? data.rows : [];
  const scores = {};
  for (const key of skills) {
    const { score, value } = rows.find((row) => row?.key === key) ?? {};
    // Tickets and existing races use the same 1..5 scale as stored profiles.
    if (Number.isInteger(score) && score >= 0 && score <= 100) scores[key] = (score + 25) / 25;
    else if (score === undefined && Number.isInteger(value) && value >= 1 && value <= 5)
      scores[key] = value;
  }
  const vo2 = rows.find((row) => row?.key === "vo2max")?.value;
  if (provider === "coros" && Number.isFinite(vo2) && vo2 >= 20 && vo2 <= 90) scores.vo2 = Math.round(vo2);
  return { count, scores, eligible: count >= 3 && skills.every((key) => scores[key] != null) };
}

export function qualifications({
  request = fetch,
  tickets,
  clock = Date.now,
  origin = process.env.RACE_ORIGIN || "http://127.0.0.1:4823",
} = {}) {
  const grants = new Map();
  async function call(provider, authorization, body) {
    try {
      const result = await request(SUPABASE_URL + "/functions/v1/" + provider, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(body.action === "read" ? 75000 : 10000),
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: authorization,
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      if (result.ok) return await result.json();
      const { error } = await result.json();
      if (error === "reconnect") throw new RaceError("Reconnecte ton compte sportif dans Athlète.");
      if (error === "busy") throw new RaceError("Synchronisation en cours. Réessaie dans un instant.");
    } catch (e) {
      if (e instanceof RaceError) throw e;
    }
    throw new RaceError(unavailable);
  }
  function forget(key) {
    clearTimeout(grants.get(key)?.timer);
    grants.delete(key);
  }
  return {
    // Only check the saved link. Never import activities here.
    async connected(authorization) {
      let unavailable = false;
      for (const provider of ["strava", "coros"]) {
        try {
          const { link } = await call(provider, authorization, { action: "status" });
          if (typeof link === "string" && link.length > 0) return true;
          if (link !== null) unavailable = true;
        } catch {
          unavailable = true;
        }
      }
      if (unavailable) throw new Error("Sport connection unavailable");
      return false;
    },
    async check(uid, authorization, provider) {
      if (!["strava", "coros"].includes(provider)) throw new RaceError("Choisis un service sportif.");
      const { link } = await call(provider, authorization, { action: "status" });
      if (!link) return { linked: false };
      const data = await call(provider, authorization, { action: "read", link });
      if (data.link !== link) throw new RaceError(stale);
      const result = qualify(data, provider);
      if (!result.eligible) return { ...result, linked: true };
      const ticket = randomUUID();
      const ttl = 15 * 60000;
      if (tickets) {
        await tickets.put(ticket, { uid, provider, link, scores: result.scores, until: clock() + ttl });
        return { ...result, linked: true, ticket, ttl };
      }
      if (grants.size >= 1000) forget(grants.keys().next().value);
      grants.set(ticket, {
        uid,
        provider,
        link,
        scores: result.scores,
        until: clock() + ttl,
        timer: setTimeout(() => forget(ticket), ttl).unref(),
      });
      return { ...result, linked: true, ticket, ttl };
    },
    async verify(uid, authorization, ticket) {
      if (typeof ticket !== "string" || !/^[0-9a-f-]{36}$/.test(ticket)) throw new RaceError(stale);
      const entry = tickets ? await tickets.take(ticket, uid) : grants.get(ticket);
      if (!entry || entry.uid !== uid || entry.until <= clock()) throw new RaceError(stale);
      const { link } = await call(entry.provider, authorization, { action: "status" });
      if (link !== entry.link || entry.until <= clock() || (!tickets && !grants.has(ticket)))
        throw new RaceError(stale);
      forget(ticket);
      return entry.scores;
    },
  };
}

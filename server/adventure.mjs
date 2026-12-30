// The browser sends ordinary movement orders. Only this process can
// submit the resulting state and proof to the private journal.
import { admission, internalReplay, replayOrder } from "./adventure-cloud.mjs";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { adventurePool } from "./adventure-worker.mjs";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { checkReply, maxStateBytes, protocol } from "./adventure-protocol.mjs";
import { authenticate, LoginRequired } from "./session.mjs";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "../crates/pyren3d-viewer/project.js";

export const { run: simulate } = adventurePool();

// Cache only server checkpoints. Every read still goes through PostgreSQL,
// including retries and duplicate nonces. Hold the candidate across await so
// concurrent requests can never substitute a newer checkpoint into an older row.
export function checkpointJournal(exchange) {
  const cache = new Map();
  return async (token, args) => {
    const { p_owner, p_avatar, p_write } = args;
    const key = p_owner + ":" + p_avatar;
    const known = !p_write && cache.get(key);
    const row = await exchange(token, known ? { p_owner, p_avatar, p_known: known.hash } : args);
    if (!row || row.error) return row;
    if (row.previousSha256 !== undefined) {
      if (!known || known.hash !== row.previousSha256 || row.previous !== undefined) throw Error();
      return { ...row, previous: known.previous };
    }
    const previous = p_write ? p_write.previous : row.previous;
    if (typeof previous === "string" && previous.length && previous.length <= 512 * 1024) {
      cache.delete(key);
      if (cache.size >= 32) cache.delete(cache.keys().next().value);
      cache.set(key, { previous, hash: createHash("sha256").update(previous).digest("hex") });
    } else cache.delete(key);
    return row;
  };
}

const journal = checkpointJournal(async (authorization, args) => {
  const secret = process.env.AVENTURE_SECRET;
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error();
  const send = (method, fields) => fetch(SUPABASE_URL + "/rest/v1/rpc/" + method, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      authorization,
      "x-adventure-secret": secret,
      "content-type": "application/json",
    },
    body: JSON.stringify(fields),
  });
  let response = await send(args.p_known ? "adventure_verified_read" : "adventure_verified", args);
  if (args.p_known && response.status === 404 && (await response.json()).code === "PGRST202")
    response = await send("adventure_verified", { p_owner: args.p_owner, p_avatar: args.p_avatar, p_write: null });
  if (!response.ok) throw Error();
  return response.json();
});

class Refused extends Error {}
const ensure = (ok, message = "Commande de vérification invalide.") => {
  if (!ok) throw new Refused(message);
};
const uuid = (v) => typeof v === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(v);
const display = (row) => ({ revision: row.revision, display: row.display, accepted: row.accepted ?? 0 });
export function verification({
  identify = authenticate,
  exchange = journal,
  worker,
  sleep = wait,
} = {}) {
  async function replay(batch) {
    const request = { ...batch, protocol };
    const result = await (worker ?? simulate)(request);
    // The pool validates before releasing a process. Injected workers
    // must meet the same contract.
    if (worker) checkReply(batch, result);
    ensure(!result.error, result.error);
    return result;
  }

  // Retry once per cause. Never simulate a temporary solo fallback or
  // reuse a replay computed before a party member went offline.
  async function waitForParty(token, body, attempt) {
    ensure(
      !attempt.waitedForParty,
      "En attente de la présence de la cordée. Restez ensemble et reprenez le suivi dans le carnet.",
    );
    await sleep(1000);
    return advance(token, body, { ...attempt, waitedForParty: true });
  }

  // Re-enter through authentication and the journal on every attempt.
  async function advance(token, body, attempt) {
    const { uid } = await identify(token);
    ensure(uid && uid === body?.owner && uuid(body.avatar), "Compte ou personnage différent.");
    const { op, avatar, revision, nonce, line, inputs } = body;
    ensure(
      ["read", "begin", "walk"].includes(op) &&
        Object.keys(body).every((k) =>
          ["op", "owner", "avatar", "revision", "nonce", "line", "inputs"].includes(k),
        ),
    );
    const args = { p_owner: uid, p_avatar: avatar };
    const row = await exchange(token, { ...args, p_write: null });
    ensure(row && !row.error, "Synchronise d’abord ton personnage avec ton compte.");
    const previous = () =>
      inflateRawSync(Buffer.from(row.previous, "base64"), { maxOutputLength: maxStateBytes }).toString();
    if (op !== "read") ensure(uuid(nonce) && Number.isSafeInteger(revision) && revision >= 0);
    if (op === "read" || nonce === row.nonce) {
      // Older display snapshots predate verified unlocks. Project only
      // badge names from the private checkpoint, without replay or writes.
      const legacyIncident = row.display?.incident && !row.display.incident.episode;
      if (row.display && !row.display.achievements && row.previous && !legacyIncident) {
        const badges = JSON.parse(previous()).journey?.achievements;
        if (Array.isArray(badges) && badges.every((name) => typeof name === "string"))
          return display({ ...row, display: { ...row.display, achievements: badges } });
      }
      if (legacyIncident) {
        const restored = await replay({
          trip: attempt.trip,
          now: row.now,
          previous: previous(),
          inventory: row.inventory,
          roster: row.roster,
          team: row.team,
          inputs: [],
        });
        ensure(restored.display?.incident?.episode, "Reprise de l’imprévu impossible.");
        return display({ ...row, display: {
          ...row.display,
          achievements: restored.display.achievements,
          incident: restored.display.incident,
        } });
      }
      return display(row);
    }
    ensure(revision === row.revision, "Une autre session a progressé. Reprends le suivi dans le carnet.");
    if (row.ropeWait) return waitForParty(token, body, attempt);
    const fresh = op === "begin";
    ensure(
      fresh
        ? line === "start:hospice-france" && !inputs
        : row.previous && !line && Array.isArray(inputs) && inputs.length > 0 && inputs.length <= 96,
    );
    // A tab cannot accrue a movement budget while it is suspended.
    // Fractional tick and network jitter carry over, at most one second.
    const available = fresh ? 0 : Math.min(15000, Math.max(0, row.now - row.at) + row.credit);
    const checkpoint = fresh ? null : previous();
    const result = await replay({
      trip: attempt.trip,
      inventory: fresh ? null : row.inventory,
      award: fresh ? null : row.award,
      belay: fresh ? null : row.belay,
      now: row.now,
      previousAt: fresh ? null : row.at,
      previous: checkpoint,
      roster: row.roster,
      team: row.team,
      line: fresh ? line : null,
      inputs: fresh ? [] : inputs,
    });
    // A partial simulation tick at activation or a shorter round trip can
    // put a valid batch a fraction of a second ahead. Wait, then re-read the
    // DB clock and roster. Never grant extra ticks or reuse stale authority.
    const short = result.duration - available;
    if (!attempt.waited && short > 0.001 && short <= 1000) {
      await sleep(Math.ceil(short));
      return advance(token, body, { ...attempt, waited: true });
    }
    ensure(short <= 0.001, "Le temps du serveur ne permet pas de vérifier ces pas.");
    // The full batch passed the time check. Leave the unplayed suffix
    // on the DB clock, without moving the journal back or minting credit.
    const deferred = result.deferredMs;
    const at = fresh ? row.now : Math.max(row.at, row.now - Math.floor(deferred));
    // The worker emits positions after each input. A lone step between two
    // pauses needs both endpoints for tether interpolation. Use the private
    // replay origin only for the same rope and a confirmed stop, never a pose.
    const batchStart = fresh ? null : Math.floor(row.now - result.duration);
    const idle = fresh ? 0 : batchStart - row.at;
    let positions = result.positions;
    if (
      row.team > 1 && row.display?.traverseTeam === row.team &&
      idle > 1500 && idle <= 180000 && positions[0]?.[0] > batchStart
    ) {
      const prior = JSON.parse(checkpoint);
      if (prior.roster === row.roster) positions = [[batchStart, ...prior.at], ...positions];
    }
    const next = await exchange(token, {
      ...args,
      p_write: {
        nonce,
        revision,
        at,
        batchStart,
        roster: row.roster,
        team: row.team,
        belay: fresh ? null : row.belay,
        credit: Math.min(1000, Math.max(0, available - result.duration + deferred - (row.now - at))),
        previous: deflateRawSync(result.saved).toString("base64"),
        display: result.display,
        proofs: result.proofs,
        ticket: row.ticket,
        positions,
        inventory: result.inventory,
      },
    });
    if (next?.error === "rope_wait") return waitForParty(token, body, attempt);
    if (next?.error === "ticket") {
      // A new departure deliberately discards the old pack. Never retry
      // that reset over a transfer or summit receipt that just arrived.
      ensure(
        !fresh && !attempt.refreshed,
        "L’inventaire ou le résultat de la cordée a changé. Actualise le suivi dans le carnet.",
      );
      return advance(token, body, { ...attempt, refreshed: true });
    }
    ensure(next && !next.error, "Le personnage ou la cordée a changé. Reprends le suivi dans le carnet.");
    return display(next);
  }
  return (token, body) => advance(token, body, { trip: randomUUID() });
}
const verify = verification();
export async function adventure(req, res, processOrder = verify) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  try {
    ensure(
      req.method === "POST" &&
        req.headers["content-type"] === "application/json" &&
        (!req.headers.origin || new URL(req.headers.origin).host === req.headers.host),
    );
    const internal = internalReplay(req.headers["x-herisson-replay"]);
    ensure(internal || req.headers["x-herisson-replay"] === undefined);
    req.setEncoding("utf8");
    let text = "";
    for await (const part of req) {
      text += part;
      ensure(text.length <= (internal ? 4000000 : 24576));
    }
    const body = JSON.parse(text);
    const data = internal ? await replayOrder(verification, body)
      : body?.op === "cloud" ? await admission(req.headers.authorization, body.owner, { readVerified: journal })
      : await processOrder(req.headers.authorization, body);
    res.end(JSON.stringify(data));
  } catch (e) {
    res.statusCode =
      e instanceof LoginRequired ? 401 : e instanceof Refused || e instanceof SyntaxError ? 400 : 503;
    res.end(
      JSON.stringify({
        error:
          e instanceof Refused
            ? e.message
            : res.statusCode === 401
              ? "Reconnecte-toi pour vérifier la sortie."
              : "Vérification indisponible. Le carnet personnel reste actif.",
      }),
    );
  }
}

// The standalone beta has no competition journal or Web Push credentials.
export default function handle(req, res) {
  const configured = [process.env.AVENTURE_SECRET, process.env.AVENTURE_EDGE_SECRET]
    .some(secret => /^[a-f0-9]{64}$/.test(secret ?? ""));
  if (req.headers["x-aventure"] !== "1" || !configured) {
    res.setHeader("Cache-Control", "no-store");
    res.statusCode = req.headers["x-aventure"] === "1" ? 503 : 404;
    return res.end();
  }
  return adventure(req, res);
}

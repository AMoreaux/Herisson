import { randomBytes } from "node:crypto";
import { raceSeconds } from "../crates/pyren3d-viewer/race-catalog.js";
import { diagnostics } from "./diagnostics.mjs";
import { byProfile, liveReadCache } from "./live-reads.mjs";
import { raceJournalCache } from "./commentary.mjs";
import { localJournal } from "./local-journal.mjs";
import { validateRequest, resolveOwner } from "./race-access.mjs";
import { createRoom, applyCommand } from "./race-commands.mjs";
import { raceEngine } from "./race-engine.mjs";
import { plan } from "./race-plan.mjs";
import { BibDenied, check, RaceGone, validateStart } from "./race-rules.mjs";
import { buildFrame, directory, forecastView, project } from "./race-views.mjs";

export { BibDenied, InvalidStart, RaceError, RaceGone } from "./race-rules.mjs";

const drawSeed = () => randomBytes(4).readUInt32BE();
export function races(path, clock = Date.now, journal = localJournal(path), nextSeed = drawSeed, options = {}) {
  const engine = raceEngine(options);
  const feedCache = raceJournalCache();
  const reads = liveReadCache();

  function forgetRoom(id) {
    reads.forget(id);
    feedCache.forget(id);
  }

  async function preview(room, draft, ability, key, phone) {
    const result = await engine.forecast(room, draft, ability, key);
    // A bib may be revoked during the calculation or expire while the
    // journal reloads. Check both deadlines after the last asynchronous read.
    const current = phone && await journal.load(room.id, clock(), false);
    const now = clock();
    if (phone && (!current || resolveOwner(current.room, { phone }, "forecast", now) !== key))
      throw new BibDenied();
    check(now < room.start, "Départ donné, la préparation est figée.");
    return forecastView(result, ability);
  }

  async function loadRoom(body, claimed, now) {
    if (body.op === "create") {
      const room = createRoom(body, now, nextSeed);
      room.requirements = await engine.briefing(room);
      return { room, version: 0 };
    }
    check(typeof body.id === "string" && /^[a-f0-9]{32}$/.test(body.id));
    const row = claimed ?? (await journal.load(body.id, now, body.op === "read"));
    if (!row) {
      forgetRoom(body.id);
      throw new RaceGone();
    }
    return row;
  }

  async function handle(body, access, retry = 0) {
    let now = clock();
    validateRequest(body, access);
    const { op } = body;
    const { uid, phone, verified, claimed, testAlert = false } = access;
    if (op === "list") return directory(await journal.list(now), uid, now);

    const row = await loadRoom(body, claimed, now);
    const { room, version = 0 } = row;
    // The journal round trip can outlast a pairing or a live-read window.
    if (!claimed && op === "read") now = clock();
    const key = resolveOwner(room, access, op, now);
    const realtime = !phone && journal.realtime;
    const before = now < room.start;
    let dirty = op !== "read" || testAlert;
    // Closed results need no engine. Pin active rooms before trusting a
    // cached frame or accepting a new instruction. Forecasts never save.
    if (op !== "create" && (before || (room.players.length >= 2 && room.players.some(p => !p.state)))) {
      if (room.simulation === undefined) dirty = true;
      await engine.resolve(room);
    }
    if (!claimed && !dirty) {
      const cached = reads.read(room, version, row.frame, now);
      if (cached) {
        diagnostics?.count(cached === row.frame ? "read.published" : "read.local");
        diagnostics?.sample("read.ageMs", now - cached.shared.now);
        return { ...project(cached, key, realtime), serverNow: now };
      }
      diagnostics?.count("read.miss");
    }

    const elapsed = raceSeconds(room, now);
    const me = room.players.find((p) => p.owner === key);
    if (op === "forecast") {
      check(before, "Départ donné, la préparation est figée.");
      const draft = plan(body.plan, room);
      // Release the room after authorization and validation. Only the
      // read-only forecast may finish outside the mutation queue.
      return { preview: preview(room, draft, me?.ability, key, phone) };
    }

    const { credential, updatedPlan } = applyCommand(room, body, { key, me, verified, now, elapsed, testAlert });
    if (updatedPlan) await engine.rememberPlan(room, updatedPlan);
    const { phase, resultsChanged, savedPoint } = await engine.advance(room, {
      before, elapsed, actor: op === "act" ? me : undefined, claimed: !!claimed, retry,
    });
    if (op === "cheer") check(phase === "live", "Course terminée.");
    if (credential)
      check(phase === "waiting" || (phase === "live" && me.state.status === "running"), "Course terminée.");

    dirty ||= resultsChanged;
    // A pure read could otherwise cache a frame just before an incident or
    // a deadline and postpone its visibility by up to eight seconds.
    const exactSecond = savedPoint && !dirty && !claimed;
    dirty ||= savedPoint;
    const frame = buildFrame(room, feedCache, { now, phase, version, dirty });
    if (exactSecond) frame.exactSecond = true;
    if (dirty) {
      // Save points with the accepted command revision, never as independent
      // writes. Running UI frames remain disposable and outside the journal.
      for (const p of room.players) if (p.state?.status === "running") delete p.state;
      // Two warm instances can see the same version. Re-read the winner
      // before rechecking bib capacity, consent and decision revisions.
      if (!(await journal.save(room, version, frame))) {
        diagnostics?.count("journal.conflict");
        if (claimed) return; // a newer decision already published its own frame
        check(retry < 4, "Course très sollicitée. Réessaie.");
        return handle(body, access, retry + 1);
      }
      if (savedPoint) diagnostics?.count("journal.checkpointWrites");
      if (phase === "live") diagnostics?.sample("publish.ageMs", clock() - frame.shared.now);
      reads.forget(room.id);
    } else if (!claimed) reads.remember(frame);
    if (claimed) return dirty ? undefined : frame;
    const result = project(frame, key, realtime);
    // Never put either bearer secret in the frame sent to other screens.
    if (credential) result.credential = credential;
    return result;
  }

  // Serialize mutations per room. Database leases and versions cover other hosts.
  const queues = new Map();
  let ticking;
  function enqueue(id, fn) {
    const queued = diagnostics && performance.now();
    const job = (queues.get(id) ?? Promise.resolve()).then(queued === undefined ? fn : () => {
      diagnostics?.sample("room.waitMs", performance.now() - queued);
      return fn();
    });
    const cleanup = () => {
      if (queues.get(id) === tail) queues.delete(id);
    };
    const tail = job.then(cleanup, cleanup);
    queues.set(id, tail);
    return job;
  }

  async function dispatch(body, access) {
    const response = await enqueue(body?.id, () => handle(body, access));
    return body?.op === "forecast" ? response.preview : response;
  }

  async function advanceBatch() {
    const begin = diagnostics && performance.now();
    let outcome = "claim";
    try {
      const batch = await journal.claim(clock());
      if (!batch.length) {
        outcome = "empty";
        return false;
      }
      outcome = "partial";
      diagnostics?.count("batch.rooms", batch.length);
      const computeStart = diagnostics && performance.now();
      const frames = [];
      let failed = 0;
      for (const row of byProfile(batch)) {
        const id = row.room.id;
        try {
          const frame = await enqueue(id, () => handle({ op: "read", id }, { claimed: row }));
          if (frame) frames.push(frame);
        } catch {
          failed++; // let this lease expire without blocking other rooms
          diagnostics?.count("batch.failedRooms");
        }
      }
      diagnostics?.sample("batch.computeMs", performance.now() - computeStart);
      if (frames.length) {
        outcome = "publish";
        await journal.publish(frames);
        if (diagnostics) {
          const end = clock();
          for (const frame of frames) diagnostics.sample("publish.ageMs", end - frame.shared.now);
        }
      }
      outcome = failed ? "partial" : "ok";
      if (failed) throw Error("Simulation incomplète");
      return batch.some(({ room }) => room.timeScale > 1);
    } finally {
      if (diagnostics && begin !== undefined) {
        diagnostics.count("batch." + outcome);
        if (outcome !== "empty") {
          const ms = performance.now() - begin;
          diagnostics.sample("batch.ms", ms);
          if (ms >= 3000) diagnostics.count("batch.slow");
        }
      }
    }
  }

  return {
    tick() {
      if (journal.realtime) return advanceBatch(); // each invocation claims a distinct batch
      ticking ??= advanceBatch().finally(() => {
        ticking = undefined;
      });
      return ticking;
    },
    checkStart(start) {
      validateStart(start, clock());
    },
    remove(id) {
      check(typeof id === "string" && /^[a-f0-9]{32}$/.test(id));
      return enqueue(id, async () => {
        const removed = await journal.remove(id);
        forgetRoom(id);
        if (!removed) throw new RaceGone();
      });
    },
    request(body, uid, verified) {
      return dispatch(body, { uid, verified });
    },
    forPhone(body, token) {
      return dispatch(body, { phone: token });
    },
    reserveAlertTest(id, uid, phone) {
      // Use the journal's version check to limit tests across server instances.
      return enqueue(id, () => handle({ op: "read", id }, { uid, phone, testAlert: true }));
    },
    readForOwner(id, owner) {
      return enqueue(id, () => handle({ op: "read", id }, { owner }));
    },
    close() {
      reads.clear();
      feedCache.clear();
      engine.close();
      journal.close?.();
    },
  };
}

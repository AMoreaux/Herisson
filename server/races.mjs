import { diagnostics } from "./diagnostics.mjs";
import { simulationQueue } from "./simulation-queue.mjs";
import { checkpointOptions, ReplayFailure, resolveSimulation, simulationFor, SimulationUnavailable } from "./simulation.mjs";
import { raceProfile } from "./sectors.mjs";
import {
  crampRules,
  raceSeconds,
  timeScales,
  darkHours,
  raceLimitHours,
  validEfforts,
  raceNameIssue,
  conditions,
  scheduleIssue,
  kitFields,
  rainShell,
  product,
  lampIn,
  defaultLamp,
  kitIssue,
  portionIds,
  packed,
  foods,
  equipment,
} from "../crates/pyren3d-viewer/race-catalog.js";
import { avatarId } from "../crates/pyren3d-viewer/race-avatar.js";
import { byProfile, liveReadCache } from "./live-reads.mjs";
import { raceJournalCache } from "./commentary.mjs";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const random = (bytes = 16) => randomBytes(bytes).toString("hex");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const bibOwner = (id, uid) => digest(id + ":" + uid);
export class RaceError extends Error {}
export class RaceGone extends RaceError {
  constructor() {
    super("Compétition supprimée ou expirée.");
  }
}
export class InvalidStart extends RaceError {}
function validateStart(start, now) {
  if (!Number.isSafeInteger(start) || start < now + 15000 || start > now + 30 * 86400000)
    throw new InvalidStart("Choisis un départ entre 15 secondes et 30 jours à partir de maintenant.");
}
export class BibDenied extends RaceError {
  constructor() {
    super("Accès au dossard expiré ou révoqué. Scanne un nouveau QR code.");
  }
}

// A QR code and the resulting device credential are never interchangeable.
// Only their digests live in the private, versioned race journal.
function mobileOwner(room, hash, scan, now) {
  const player = room.players.find((p) => p.phone?.hash === hash);
  if (!player || player.phone.pending !== scan || player.phone.until <= now) throw new BibDenied();
  return player.owner;
}
function check(ok, message = "Données de course invalides.") {
  if (!ok) throw new RaceError(message);
}
function range(n, min, max) {
  check(Number.isInteger(n) && n >= min && n <= max);
  return n;
}
function flag(b) {
  check(typeof b === "boolean");
  return b;
}
// Snapshot at creation so later tuning cannot alter a replay or a pending choice.
const injuryRules = {
  adventure: 3,
  fall: { slow: { cap: 42, seconds: 360 }, steady: { cap: 52, seconds: 1080 }, restSeconds: 50 },
  blister: { slow: { cap: 45, seconds: 240 }, steady: { cap: 51, seconds: 720 }, restSeconds: 30 },
};
function injuryChoice(choice) {
  check(["slow", "steady", "rest"].includes(choice), "Réponse à la blessure inconnue.");
  return choice;
}
function crampChoice(choice) {
  check(["slow", "walk", "rest", "continue"].includes(choice), "Réponse à la crampe inconnue.");
  return choice;
}
function digestChoice(choice) {
  check(["slow", "hold", "rest", "continue"].includes(choice), "Réponse digestive inconnue.");
  return choice;
}
// Snapshot the server catalogue at registration so a later revision cannot
// change either the mass or the charge of a runner already on the course.
function lighting(p, enabled) {
  const kit = p.kit ?? [];
  const selected = lampIn(kit);
  if (!enabled) {
    check(!selected, "Cette course utilise la frontale classique.");
    return;
  }
  if (!p.lamp) return;
  const lamp = selected ?? product(defaultLamp);
  const spares = kit.find(({ id }) => id === lamp.spare)?.qty ?? 0;
  return {
    hours: lamp.hours,
    grams: lamp.masse_g + spares * product(lamp.spare).masse_g,
    spares,
    mode: range(p.lampMode ?? 1, 0, 2),
    auto: p.manualDecisions === true ? false : flag(p.autoSwap ?? false),
  };
}
function weatherPolicy(policy = {}, bag, shellDecisions) {
  check(policy && typeof policy === "object" && !Array.isArray(policy), "Consigne météo invalide.");
  const { rain = "continue", gust = "continue" } = policy;
  check(["slow", "continue", "jacket"].includes(rain), "Consigne de pluie invalide.");
  check(["slow", "continue", "rest"].includes(gust), "Consigne de rafales invalide.");
  check(rain !== "jacket" || rainShell(bag, shellDecisions), "Ajoute une veste imperméable au sac ou change la consigne de pluie.");
  if (shellDecisions) {
    const { clearing = "continue" } = policy;
    check(["continue", "remove"].includes(clearing), "Consigne d’éclaircie invalide.");
    return { rain, gust, clearing };
  }
  return { rain, gust };
}
function applyPolicies(result, p, eventConfig) {
  if (eventConfig?.crampDecisions)
    result.crampPolicy = crampChoice(p.crampPolicy === undefined ? "slow" : p.crampPolicy);
  if (eventConfig?.decisions) result.digestPolicy = digestChoice(p.digestPolicy === undefined ? "slow" : p.digestPolicy);
  if (eventConfig?.injuryDecisions) {
    result.injuryPolicy = injuryChoice(p.injuryPolicy === undefined ? "slow" : p.injuryPolicy);
    if (eventConfig.injuryRules)
      result.blisterPolicy = injuryChoice(p.blisterPolicy === undefined ? result.injuryPolicy : p.blisterPolicy);
  }
  if (eventConfig?.weatherDecisions) result.weatherPolicy = weatherPolicy(p.weatherPolicy, result, eventConfig.shellDecisions);
}
function plan(p, { route = "aneto", eventConfig }) {
  check(p && typeof p === "object");
  if (p.kit !== undefined) {
    const issue = kitIssue(p.kit);
    check(!issue, issue);
    p = { ...p, ...kitFields(p.kit.map(({ id, qty }) => ({ id, qty }))) };
  }
  const result = {
    ...(p.heightCm == null ? {} : { heightCm: range(p.heightCm, 100, 230) }),
    ...(p.kit ? { kit: p.kit, insulated: p.insulated } : {}),
    finish: p.finish == null || p.finish === 0 ? 0 : range(p.finish, 30, 95),
    flasks: range(p.flasks, 0, 4),
    gels: range(p.gels, 0, 14),
    poles: flag(p.poles),
    jacket: flag(p.jacket),
    refill: flag(p.refill),
    climb: 0,
    descent: 0,
  };
  for (const k of ["bars", "purees"]) if (p[k] !== undefined) result[k] = range(p[k], 0, 14);
  for (const k of ["fleece", "gloves", "lamp", "cup", "banana", "rest"])
    if (p[k] !== undefined) result[k] = flag(p[k]);
  const light = lighting(p, eventConfig?.lighting);
  if (light) result.light = light;
  if (p.manualDecisions === true && eventConfig) result.manualDecisions = true;
  else applyPolicies(result, p, eventConfig);
  if (!result.flasks) result.refill = false;
  const { course } = raceProfile(route);
  check(!result.banana || course.banana, "Pas de banane à ce ravito.");
  if (p.timeline === undefined) {
    result.climb = range(p.climb, 30, 95);
    result.descent = range(p.descent, 30, 95);
    return result;
  }
  const { efforts, events } = p.timeline ?? {};
  check(
    p.timeline?.route === undefined || p.timeline.route === route,
    "Parcours différent de la compétition.",
  );
  check(validEfforts(efforts, course), "Secteurs invalides.");
  const issue = scheduleIssue(events, result, course);
  check(!issue, issue);
  const validated = efforts.map(({ m, pace }) => ({ m, pace }));
  result.timeline = { route, efforts: validated, events: events.map(({ m, kind }) => ({ m, kind })) };
  result.climb = validated[0].pace;
  result.descent = validated.findLast((e) => e.m <= course.summit).pace;
  result.finish = 0;
  return result;
}
function skillLevel(level) {
  // Accept only whole points on the athlete scale, including legacy levels.
  check(Number.isFinite(level) && level >= 1 && level <= 5 && Math.round(level * 25) / 25 === level);
  return level;
}
function ability(body, verified) {
  check(
    verified && body.consent === true,
    "Mode Réaliste verrouillé. Relie tes activités dans Athlète et confirme ton accord.",
  );
  // A common aerobic baseline when the provider does not measure VO₂max.
  // The three observed ratings still drive the physiology model.
  return {
    vo2: verified.vo2 == null ? 50 : range(verified.vo2, 20, 90),
    climb: skillLevel(verified.climb),
    descent: skillLevel(verified.descent),
    technique: 3,
    endurance: skillLevel(verified.endurance),
  };
}
function register(room, body, key, verified) {
  check(room.players.length < 10, "Les dix dossards sont attribués.");
  const name = typeof body.name === "string" && body.name.trim().normalize("NFC");
  const issue = raceNameIssue(name, room.players);
  check(!issue, issue);
  const player = {
    evolving: room.evolving,
    route: room.route,
    weather: room.weather,
    id: random(),
    owner: key,
    name,
    badge: avatarId(body.badge),
    plan: plan(body.plan, room),
    commands: [],
  };
  if (room.mode === "realiste") player.ability = ability(body, verified);
  room.players.push(player);
  return player;
}

// Only the internal worker uses stock indices. The journal stores stable product IDs.
function workerPlan(plan, ids, eventConfig) {
  // The worker uses the presence of each policy to enable that family of
  // incidents. In manual mode it never schedules the corresponding fallback.
  if (plan.manualDecisions) {
    plan = { ...plan };
    applyPolicies(plan, {}, eventConfig);
  }
  if (!plan.kit || !plan.timeline) return plan;

  const events = plan.timeline.events.map((e) =>
    foods[e.kind]?.id ? { m: e.m, kind: "portion", index: ids.indexOf(foods[e.kind].id) } : e,
  );
  return { ...plan, timeline: { ...plan.timeline, events } };
}

function workerRequest({ id, plan, ability, commands, evolving, route = "aneto", weather, briefing, forecast, eventConfig }, elapsed, { dark, simulation }) {
  const ids = portionIds(plan.kit ?? []);
  const { course, sectors } = raceProfile(route);
  const sectorEnds = plan.timeline
    ? [...plan.timeline.efforts.slice(1).map(e => e.m), course.m]
    : sectors.map(s => s.end);
  return {
    profileKey: simulation.engine === 180 ? simulation.profile : undefined,
    entry: {
      id,
      plan: workerPlan(plan, ids, eventConfig),
      ability,
      evolving,
      eventConfig,
      dark,
      legacySlowWalk: simulation.rules === 1,
      route,
      weather,
      limit_s: raceLimitHours(course) * 3600,
      aid: course.aid,
      summit: course.summit,
      sectorEnds,
    },
    briefing,
    forecast,
    elapsed,
    commands: commands.map((d) =>
      foods[d.action]?.id ? { ...d, action: "portion", value: ids.indexOf(foods[d.action].id) } : d,
    ),
  };
}

function standings(room) {
  const order = { finished: 0, running: 1, out: 2 };
  const rows = room.players.map(({ name, badge, state }, i) => ({
    bib: i + 1,
    name,
    badge: avatarId(badge),
    me: false,
    status: state?.status || "waiting",
    ...(state?.blocked ? { blocked: true } : {}),
    ...(state?.withdrawal ? { withdrawn: true } : {}),
    m: state?.m ?? 0,
    time: state?.time ?? 0,
    summit: state?.summit,
    aid: state?.aid,
    stop: state?.stop,
    speed: state?.speed,
    gear: state && { jacket: !!state.wearing, poles: !!state.poles },
    cheers: (room.cheers || []).filter((c) => c.bib === i + 1).length,
  }));
  function compare(a, b) {
    return order[a.status] - order[b.status] || (a.status === "finished" ? a.time - b.time : b.m - a.m);
  }
  rows.sort(compare);
  rows.forEach((r, i) => {
    r.rank =
      r.status === "waiting" || r.status === "out"
        ? null
        : i && !compare(r, rows[i - 1])
          ? rows[i - 1].rank
          : i + 1;
  });
  return rows;
}

function racePhase(before, entrants, finished = false) {
  if (before) return "waiting";
  if (entrants < 2) return "cancelled";
  return finished ? "finished" : "live";
}

function localJournal(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS races (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, data TEXT NOT NULL)",
  );
  const directory = db.prepare("SELECT data FROM races WHERE expires>?");
  const read = db.prepare("SELECT data FROM races WHERE id=? AND expires>?");
  const insert = db.prepare("INSERT INTO races VALUES (?,?,?) ON CONFLICT(id) DO NOTHING");
  const update = db.prepare(`UPDATE races SET data=? WHERE id=?
    AND coalesce(json_extract(data, '$.version'), 1)=?`);
  const remove = db.prepare("DELETE FROM races WHERE id=?");
  const active = db.prepare(`SELECT 1 FROM races WHERE id=? AND
    coalesce(json_extract(data,'$.version'),1)=? AND json_extract(data,'$.closed') IS NULL`);
  const clean = db.prepare("DELETE FROM races WHERE expires<=?");
  // Rebuild the schedule from the durable journal after a local restart.
  const due = db.prepare(`SELECT data FROM races WHERE expires > ?
    AND json_extract(data, '$.start') <= ? AND json_extract(data, '$.closed') IS NULL`);
  const frames = new Map();
  let nextClean = 0;
  return {
    list(now) {
      return Array.from(directory.iterate(now), ({ data }) => {
        const { id, route = "aneto", start, mode, timeScale, players } = JSON.parse(data);
        return {
          id, route, start, mode, timeScale, entrants: players.length,
          activeOwners: players.filter(p => !p.state || p.state.status === "running").map(p => p.owner),
          finished: players.every((p) => p.state && p.state.status !== "running"),
          replay: players.every((p) => p.state?.trace?.length),
        };
      });
    },
    load(id, now) {
      if (now >= nextClean) {
        clean.run(now);
        nextClean = now + 3600000;
      }
      const row = read.get(id, now);
      if (!row) return;
      const room = JSON.parse(row.data);
      return { room, version: room.version ?? 1, frame: frames.get(id) };
    },
    claim(now) {
      return due.all(now, now).map(({ data }) => {
        const room = JSON.parse(data);
        return { room, version: room.version ?? 1 };
      });
    },
    publish(batch) {
      for (const frame of batch) {
        const { id, version } = frame.shared;
        if (active.get(id, version)) frames.set(id, frame);
      }
    },
    remove(id) {
      const deleted = remove.run(id).changes > 0;
      frames.delete(id);
      return deleted;
    },
    save(room, version, frame) {
      room.version = version + 1;
      room.closed = ["cancelled", "finished"].includes(frame.shared.phase) || undefined;
      // A delayed simulation may update an existing race, never recreate one.
      const data = JSON.stringify(room);
      const result = version === 0
        ? insert.run(room.id, room.start + 30 * 86400000, data)
        : update.run(data, room.id, version);
      if (!result.changes) return false;
      if (frame.shared.phase === "live") frames.set(room.id, frame);
      else frames.delete(room.id);
      return true;
    },
    close() {
      db.close();
    },
  };
}

const drawSeed = () => randomBytes(4).readUInt32BE();
export function races(path, clock = Date.now, journal = localJournal(path), nextSeed = drawSeed, options = {}) {
  const simulations = simulationQueue(options);
  const journals = raceJournalCache();
  const reads = liveReadCache();
  function forgetRoom(id) {
    reads.forget(id);
    journals.forget(id);
  }
  function simulate(room, player, elapsed, owner) {
    const request = workerRequest(player, elapsed, room);
    if (!request.forecast && !request.briefing)
      Object.assign(request, checkpointOptions(room, player, elapsed));
    return simulations.run(room.simulation.engine, request, owner);
  }
  function forecast(room, strategy, ability, owner) {
    const draft = { ...strategy };
    // Keep the automatic weather and digestion policies, but never run a
    // private injury draw or use the real start time of a variable shower.
    delete draft.crampPolicy;
    delete draft.injuryPolicy;
    delete draft.blisterPolicy;
    return simulate(room, {
      id: "forecast", forecast: true, commands: [], plan: draft,
      route: room.route, evolving: room.evolving,
      weather: room.weather === "variable" ? "storm" : room.weather,
      eventConfig: room.eventConfig && {
        mode: "realiste", seed: 0, bib: 0,
        decisions: room.eventConfig.decisions,
        weatherDecisions: room.eventConfig.weatherDecisions,
        shellDecisions: room.eventConfig.shellDecisions,
      },
      ability,
    }, (room.limitHours ?? 12) * 3600, owner);
  }
  async function preview(room, draft, ability, key, phone) {
    const result = await forecast(room, draft, ability, key);
    // A bib may be revoked during the calculation or expire while the
    // journal reloads. Check both deadlines after the last asynchronous read.
    const current = phone && await journal.load(room.id, clock(), false);
    const now = clock();
    if (phone && (!current || mobileOwner(current.room, digest(phone), false, now) !== key))
      throw new BibDenied();
    check(now < room.start, "Départ donné, la préparation est figée.");
    const { status, seconds, night, unplanned, dayLit } = result;
    const personal = !!ability;
    if (status === "withdrawn") return { status, personal, withdrawal: result.withdrawal };
    if (status !== "finished") return { status, personal };
    return { status, personal, seconds, night, unplanned, dayLit };
  }
  // Save the last validated strategy with the registered ability, regardless
  // of whether a client ever opened a preview. A missing simulation version
  // blocks registration. A plan with no finish has no reference time.
  async function rememberPlan(room, player) {
    delete player.prediction;
    try {
      const result = await forecast(room, player.plan, player.ability);
      if (result.status === "finished") player.prediction = result.metrics;
    } catch (error) {
      if (error instanceof SimulationUnavailable) throw error;
      // The race can still run when the simulation worker recovers.
    }
  }
  // Separate the public leaderboard from the private bib at the last boundary.
  function project({ shared, personal }, key, phone) {
    const own = personal[key];
    return {
      ...shared,
      timeScale: shared.timeScale ?? 1,
      rows: shared.rows.map((row) => ({ ...row, me: row.bib === own?.bib })),
      me: own?.me,
      stream: !phone && journal.realtime ? "aneto:" + shared.id + (own ? ":" + key : "") : undefined,
    };
  }
  async function handle(body, uid, verified, originalOwner, retry = 0, claimed, phone, testAlert = false) {
    // A competing write may revoke a phone. Resolve its pairing again on every retry.
    let owner = originalOwner;
    let now = clock();
    check(body && typeof body === "object");
    const { op } = body;
    if (phone !== undefined) {
      if (
        typeof phone !== "string" ||
        !/^[a-f0-9]{64}$/.test(phone) ||
        !["scan", "read", "forecast", "prepare", "act", "cheer", "unpair"].includes(op)
      )
        throw new BibDenied();
    } else {
      check(claimed || owner || (typeof uid === "string" && uid.length > 0), "Compte requis.");
      if (op === "list") {
        check(typeof uid === "string" && uid.length > 0, "Compte requis.");
        const entries = await journal.list(now);
        const races = entries.map(({ id, route, mode, start, timeScale = 1, entrants, finished, replay, activeOwners }) => {
          const phase = racePhase(now < start, entrants, finished);
          // Owner keys stay inside the journal and the race server. Only the
          // signed-in account can see whether it has a running bib.
          const card = { id, route, mode, start, timeScale, entrants, phase, replay: phase === "finished" && !!replay };
          if (phase === "live" && activeOwners?.includes(bibOwner(id, uid))) card.canResume = true;
          return card;
        });
        return { now, races };
      }
      check(["create", "join", "read", "forecast", "prepare", "act", "cheer", "pair", "unpair"].includes(op));
    }
    let credential;
    let room,
      version = 0;
    let dirty = op !== "read" || testAlert;
    if (op === "create") {
      check(["strategie", "realiste"].includes(body.mode));
      validateStart(body.start, now);
      const { route = "aneto", weather = "storm", eventMode = "off", timeScale = 1 } = body;
      check(timeScales.includes(timeScale), "Vitesse de course inconnue.");
      check(["off", "realiste", "aventure"].includes(eventMode), "Mode d’imprévus inconnu.");
      const selected = typeof route === "string" && raceProfile(route);
      check(selected && !selected.course.retired, "Itinéraire inconnu.");
      check(typeof weather === "string" && Object.hasOwn(conditions, weather), "Météo inconnue.");
      check(weather !== "variable" || eventMode !== "off", "Active les imprévus pour une averse à horaire variable.");
      const limitHours = raceLimitHours(selected.course);
      room = {
        // Keep slow-walk physiology fixed across forecasts, restarts and replays.
        // Rooms saved before this flag keep their original competition rules.
        activeWalking: true,
        limitHours,
        route: selected.course.id,
        simulation: simulationFor(selected.course.id),
        weather,
        evolving: weather === "storm" || weather === "variable",
        id: random(),
        start: body.start,
        dark: darkHours(body.start, limitHours),
        mode: body.mode,
        timeScale,
        players: [],
      };
      // Persist once in the private room. Replays never get a new seed.
      // Observation-only rooms created before decisions keep their original replay.
      if (eventMode !== "off")
        room.eventConfig = {
          mode: eventMode, seed: nextSeed(), decisions: true, lighting: true,
          weatherDecisions: room.evolving, shellDecisions: room.evolving, injuryDecisions: true, injuryRules, crampDecisions: true, crampRules,
        };
      // Single terrain scan per room. It contains no athlete or participant kit.
      room.requirements = await simulate(room, {
        id: room.id, route: room.route, weather, evolving: room.evolving,
        eventConfig: room.eventConfig && { ...room.eventConfig, bib: 0 },
        briefing: true, commands: [],
        plan: { flasks: 1, gels: 0, jacket: false, poles: false, refill: false, climb: 50, descent: 50 },
      }, 0);
    } else {
      check(typeof body.id === "string" && /^[a-f0-9]{32}$/.test(body.id));
      const row = claimed ?? (await journal.load(body.id, now, op === "read"));
      if (!row) {
        forgetRoom(body.id);
        throw new RaceGone();
      }
      ({ room, version = 0 } = row);
      // The journal round trip can outlast a pairing or a live-read window.
      if (!claimed && op === "read") now = clock();
      if (phone) owner = mobileOwner(room, digest(phone), op === "scan", now);
      // A scheduled notification belongs to a specific pairing. Never let a
      // replacement phone inherit the old endpoint, even with a cached frame.
      if (owner?.startsWith("phone:")) owner = mobileOwner(room, owner.slice(6), false, now);
      // Closed results no longer need a simulation engine. Resolve active
      // rooms before trusting a cached frame or accepting a new instruction.
      if (now < room.start || (room.players.length >= 2 && room.players.some(p => !p.state))) {
        // The first successful reconstruction adopts the pin via the same
        // version check as a decision. A forecast never reaches the save.
        if (room.simulation === undefined) dirty = true;
        try {
          room.simulation = await resolveSimulation(room, forecast);
        } catch (error) {
          diagnostics?.count("simulation.resolveFailed");
          throw error;
        }
      }
      if (!claimed && !dirty) {
        const cached = reads.read(room, version, row.frame, now);
        if (cached) {
          diagnostics?.count(cached === row.frame ? "read.published" : "read.local");
          diagnostics?.sample("read.ageMs", now - cached.shared.now);
          return { ...project(cached, owner || bibOwner(room.id, uid), phone), serverNow: now };
        }
        diagnostics?.count("read.miss");
      }
    }
    const key = owner || bibOwner(room.id, uid);
    const before = now < room.start;
    const timeScale = room.timeScale ?? 1;
    const elapsed = raceSeconds(room, now);
    let me = room.players.find((p) => p.owner === key);
    if (op === "forecast") {
      check(before, "Départ donné, la préparation est figée.");
      const draft = plan(body.plan, room);
      // Release the room after authorization and validation. Only the
      // read-only forecast may finish outside the mutation queue.
      return { preview: preview(room, draft, me?.ability, key, phone) };
    }
    if (testAlert) {
      check(me, "Dossard actif requis.");
      check(!me.nextAlertTest || now >= me.nextAlertTest, "Attends 30 s avant un autre test.");
      me.nextAlertTest = now + 30000;
    }
    // Older clients still submit a complete entry on creation.
    if (op === "create" && body.plan === undefined && body.name === undefined) {
      check(body.route && body.weather, "Choisis un itinéraire et une météo.");
    } else if (op === "create" || op === "join") {
      check(before, "Les inscriptions sont closes.");
      check(!me, "Tu as déjà un dossard.");
      me = register(room, body, key, verified);
      await rememberPlan(room, me);
    } else if (op === "cheer") {
      const bib = range(body.bib, 1, room.players.length);
      check(
        !before && room.players.length >= 2 && me !== room.players[bib - 1],
        "Encouragement indisponible.",
      );
      room.cheers ??= [];
      check(
        room.cheers.length < 500 && !room.cheers.some((c) => c.sender === key && elapsed - c.at < 30 * timeScale),
        "Attends 30 s avant le prochain encouragement.",
      );
      room.cheers.push({ bib, at: elapsed, sender: key, from: me?.name ?? "Un supporter" });
    } else if (op !== "read") {
      check(me, "Dossard personnel requis.");
      if (op === "pair" || op === "scan") {
        check(
          !me.phone || me.phone.pending || me.phone.until <= now,
          "Un téléphone est déjà associé. Déconnecte-le d’abord.",
        );
        const pending = op === "pair";
        const until = Math.min(now + (pending ? 120000 : 86400000), room.start + (room.limitHours ?? 12) * 3600000);
        check(until > now, "Course terminée.");
        const token = random(32);
        me.phone = { hash: digest(token), pending, until };
        credential = { token, until };
      } else if (op === "unpair") {
        delete me.phone;
      } else if (op === "prepare") {
        check(before, "Départ donné, la préparation est figée.");
        check(
          body.revision === (me.revision || 0),
          "Préparation modifiée depuis un autre appareil. Recharge la page.",
        );
        me.plan = plan(body.plan, room);
        await rememberPlan(room, me);
        me.revision = (me.revision || 0) + 1;
      } else if (op === "act") {
        check(!before && room.players.length >= 2, "Course inactive.");
        check(
          body.revision === me.commands.length,
          "Décision déjà traitée ou modifiée. Actualise le direct.",
        );
        // Preserve the per-player rate limit in real seconds.
        const lastCommand = me.commands.at(-1);
        check(
          me.commands.length < 1500 &&
            (!lastCommand || Math.floor(lastCommand.at / timeScale) < Math.floor(elapsed / timeScale)),
          "Attends une seconde avant de réessayer.",
        );
        const response = body.action === "digestion" && room.eventConfig?.decisions;
        const crampResponse = body.action === "cramp" && room.eventConfig?.crampDecisions;
        const injuryResponse = body.action === "injury" && room.eventConfig?.injuryDecisions;
        const weatherResponse = body.action === "weather" && room.eventConfig?.weatherDecisions;
        const lightAction = me.plan.light && ["lampMode", "swapBattery"].includes(body.action);
        const aidAction = ["refill", "cup", "banana", "rest"].includes(body.action);
        check(
          typeof body.action === "string" &&
            (response || crampResponse || weatherResponse || injuryResponse || lightAction || aidAction ||
              ["drink", "pace"].includes(body.action) ||
              Object.hasOwn(foods, body.action) ||
              Object.hasOwn(equipment, body.action)),
        );
        check(
          body.action !== "banana" || raceProfile(room.route).course.banana,
          "Pas de banane à ce ravito.",
        );
        if (body.action === "refill") check(me.plan.flasks, "Aucun contenant à remplir.");
        if (foods[body.action]) check(packed(me.plan, body.action), "Aliment absent du sac.");
        let value = 0;
        if (body.action === "lampMode") value = range(body.value, 0, 2);
        else if (body.action === "pace") value = range(body.value, 30, 95);
        else if (aidAction) value = range(body.value, 0, 1);
        check(!me.state, "Course terminée.");
        const command = { at: elapsed, action: body.action, value };
        if (response || crampResponse || weatherResponse || injuryResponse)
          command.episode = range(body.episode, 1, Number.MAX_SAFE_INTEGER);
        if (crampResponse) command.crampChoice = crampChoice(body.choice);
        if (injuryResponse) command.injuryChoice = injuryChoice(body.choice);
        if (response) command.choice = digestChoice(body.choice);
        if (weatherResponse) {
          check(["continue", "slow", "jacket", "rest"].includes(body.choice) || (room.eventConfig.shellDecisions && body.choice === "remove"), "Choix météo inconnu.");
          check(body.choice !== "jacket" || rainShell(me.plan, room.eventConfig.shellDecisions), "Aucune veste imperméable dans le sac.");
          command.weatherChoice = body.choice;
        }
        me.commands.push(command);
      }
    }
    let phase = racePhase(before, room.players.length);
    let savedPoint = false;
    // A missed tick never loses time. Actions always use the current server second.
    if (phase === "live") {
      const alreadyFinished = room.players.every((p) => p.state);
      for (const [index, player] of room.players.entries()) {
        if (player.state) continue;
        const entry = room.eventConfig
          ? { ...player, eventConfig: { ...room.eventConfig, bib: index + 1 } }
          : player;
        // Keep private recovery data out of both the personal and public frames.
        const { metrics, checkpoint, resumedAt, ...state } = await simulate(room, entry, elapsed);
        if (state.error) {
          if (player === me && op === "act" && state.errorIndex === player.commands.length - 1)
            throw new RaceError(state.error);
          // Never save or publish a partial reconstruction or leak a rival's action.
          diagnostics?.count("replay.rejected");
          console.warn("Aneto replay rejected", { engine: room.simulation.engine, errorIndex: state.errorIndex });
          throw new ReplayFailure(index + 1, state.errorIndex);
        }
        player.state = state;
        // After a lost CAS, the next tick can save the point. Do not retry
        // an optional write on every reload of the winning journal.
        if (checkpoint && !retry && state.status === "running") {
          player.checkpoint = { ...checkpoint, simulation: room.simulation };
          savedPoint = true;
        }
        if (player.state.status !== "running") {
          delete player.checkpoint;
          dirty = true;
          if (state.status === "finished" && player.prediction && metrics)
            state.comparison = { planned: player.prediction, actual: metrics };
          delete player.prediction;
          delete player.ability;
          player.commands = [];
        }
      }
      if (room.players.every((p) => p.state.status !== "running")) phase = "finished";
      if (claimed && alreadyFinished) dirty = true;
    }
    if (phase === "cancelled" && (claimed || room.players[0]?.ability)) {
      for (const player of room.players) {
        delete player.ability;
        delete player.prediction;
      }
      dirty = true;
    }
    if (op === "cheer") check(phase === "live", "Course terminée.");
    if (credential)
      check(phase === "waiting" || (phase === "live" && me.state.status === "running"), "Course terminée.");
    const rows = standings(room);
    const { course, sectors, difficultyChanges } = raceProfile(room.route);
    const journalStart = diagnostics && performance.now();
    const { feed, personal: bibFeeds } = journals.read(room, version, course);
    diagnostics?.sample("journal.ms", performance.now() - journalStart);
    if (phase === "finished") {
      for (const row of rows) {
        const { state, plan } = room.players[row.bib - 1];
        row.trace = state?.trace;
        row.tactics = {
          efforts: plan.timeline?.efforts.map((e) => e.pace),
          starts: plan.timeline?.efforts.map((e) => e.m),
          climb: plan.climb,
          descent: plan.descent,
          finish: plan.finish || 0,
          stop: state.stop,
          drunk: state.drunk,
          eaten: state.eaten,
        };
      }
    }
    // A pure read could otherwise cache a frame just before an incident or
    // a deadline and postpone its visibility by up to eight seconds.
    const exactSecond = savedPoint && !dirty && !claimed;
    dirty ||= savedPoint;
    const shared = {
      version: version + Number(dirty),
      id: room.id,
      feed,
      evolving: !!room.evolving,
      route: room.route ?? "aneto",
      sectors,
      difficultyChanges,
      requirements: room.requirements,
      weather: room.weather ?? (room.evolving ? "storm" : "cold"),
      mode: room.mode,
      timeScale,
      ...(room.eventConfig && { eventMode: room.eventConfig.mode, digestDecisions: !!room.eventConfig.decisions }),
      ...(room.eventConfig?.lighting ? { lighting: true } : {}),
      ...(room.eventConfig?.crampDecisions ? { crampDecisions: true } : {}),
      ...(room.eventConfig?.injuryDecisions ? { injuryDecisions: true } : {}),
      ...(before && room.eventConfig?.crampRules ? { crampRules: room.eventConfig.crampRules } : {}),
      ...(before && room.eventConfig?.injuryRules ? { injuryRules: room.eventConfig.injuryRules } : {}),
      ...(room.eventConfig?.shellDecisions ? { shellDecisions: true } : {}),
      ...(room.eventConfig?.weatherDecisions ? { weatherDecisions: true } : {}),
      start: room.start,
      phase,
      now,
      rows,
    };
    const personal = Object.fromEntries(
      room.players.map((p, i) => [
        p.owner,
        {
          bib: i + 1,
          me: {
            plan: p.plan,
            phoneUntil: p.phone && !p.phone.pending && p.phone.until > now ? p.phone.until : undefined,
            state: p.state && { ...p.state, trace: undefined, feed: bibFeeds[i] },
            revision: before ? p.revision || 0 : p.commands.length,
          },
        },
      ]),
    );
    const frame = { shared, personal };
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
        return handle(body, uid, verified, originalOwner, retry + 1, claimed, phone, testAlert);
      }
      if (savedPoint) diagnostics?.count("journal.checkpointWrites");
      if (phase === "live") diagnostics?.sample("publish.ageMs", clock() - shared.now);
      reads.forget(room.id);
    } else if (!claimed) reads.remember(frame);
    if (claimed) return dirty ? undefined : frame;
    const result = project(frame, key, phone);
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
  async function dispatch(body, uid, verified, phone) {
    const response = await enqueue(body?.id, () => handle(body, uid, verified, null, 0, null, phone));
    return body?.op === "forecast" ? response.preview : response;
  }
  async function advance() {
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
          const frame = await enqueue(id, () => handle({ op: "read", id }, null, null, null, 0, row));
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
      if (journal.realtime) return advance(); // each invocation claims a distinct batch
      ticking ??= advance().finally(() => {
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
      return dispatch(body, uid, verified);
    },
    forPhone(body, token) {
      return dispatch(body, null, null, token);
    },
    reserveAlertTest(id, uid, phone) {
      // Use the journal's version check to limit tests across server instances.
      return enqueue(id, () => handle({ op: "read", id }, uid, null, null, 0, null, phone, true));
    },
    readForOwner(id, owner) {
      return enqueue(id, () => handle({ op: "read", id }, null, null, owner));
    },
    close() {
      reads.clear();
      journals.clear();
      simulations.close();
      journal.close?.();
    },
  };
}

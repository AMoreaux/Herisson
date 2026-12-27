import { requireThat, uuid } from "./session.mjs";
import { passage, gear } from "./passages.mjs";
import { exchange, supplyItem } from "./supplies.mjs";

// Same vocabulary and rate limit as the private SQL channel.
const gestures = new Set([
  "hello", "nice", "thanks", "rope", "wait", "follow", "slow", "pause",
  "lead", "back", "danger", "water", "food", "tired", "help",
]);

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const random = () => crypto.randomUUID();
const room = () => (random() + random()).replaceAll("-", "");
const find = (db, owner) => db.teams.find((t) => t.members.some((m) => m.owner === owner));
const present = (db, m, time) => db.online.get(m.owner)?.until > time && m.seen > time - 3000;
const active = (a, time) => !a.accepted && a.expires > time;
const blank = { members: [], offers: [], updates: [], confirmed: false, paused: false };
const between = (a, b) => a && b && !a.moving && !b.moving && distance(a, b) <= 5;

export async function presence(db, owner, id, a) {
  requireThat(a.p_owner === owner && a.p_avatar === id && uuid(a.p_session));
  const now = Date.now(),
    prior = db.online.get(owner);
  if (a.p_leave) {
    if (prior?.session === a.p_session) db.online.delete(owner);
    return { seat: -1 };
  }
  for (const [key, s] of db.online) if (s.until <= now) db.online.delete(key);
  if (db.online.has(owner) && prior.session !== a.p_session) return { seat: -1, mine: true };
  const occupied = new Set([...db.online.values()].map((s) => s.seat));
  const seat =
    prior?.until > now ? prior.seat : Array.from({ length: 10 }, (_, i) => i).find((i) => !occupied.has(i));
  if (seat == null) return { seat: -1 };
  const key = prior?.session === a.p_session ? prior.key : room();
  db.online.set(owner, { id, session: a.p_session, seat, key, until: now + 32000 });
  return { seat, ticket: await db.sign({ id, seat, key, journal: true, room: null, until: now + 30000 }) };
}

function rotate(db, t) {
  db.put("proof:" + t.epoch, undefined);
  for (const { owner } of t.members) {
    const live = db.get("live:" + owner);
    if (live?.checkpoint?.epoch !== t.epoch) continue;
    delete live.checkpoint;
    db.put("live:" + owner, live);
  }
  t.epoch = random();
  t.room = room();
  t.receipt = null;
  t.arrival = null;
  for (const m of t.members) {
    m.assure = null;
    m.summit = null;
  }
}

export function depart(db, owner) {
  const t = find(db, owner);
  if (!t) return;
  for (const offer of t.offers)
    if (
      offer.accepted &&
      !offer.returned &&
      offer.kind === "rope" &&
      (t.members.length <= 2 || [offer.from, offer.to].includes(owner))
    ) {
      exchange(db, offer, null, true);
      offer.returned = Date.now();
    }
  rotate(db, t);
  const leaving = t.members.find((m) => m.owner === owner);
  t.members = t.members.filter((m) => m.owner !== owner);
  t.offers = t.offers.filter((o) => o.from !== owner && o.to !== owner);
  if (t.leader === leaving.id) t.leader = t.members[0]?.id;
  if (t.trip) delete t.trip.states[leaving.id];
  if (t.members.length < 2) db.teams.splice(db.teams.indexOf(t), 1);
  db.put("teams", db.teams);
}

function objective(t, m, step, a, ready) {
  const lead = m.id === t.leader;
  if (a.op === "propose") {
    requireThat(
      !t.trip && lead && step.room && !step.quest && typeof a.goal === "string" && a.goal.length <= 130,
      "Prépare l’objectif depuis un refuge.",
    );
    t.trip = { id: random(), origin: step.room, goal: a.goal, phase: "preparing", states: {} };
    for (const p of t.members) t.trip.states[p.id] = p.hut === step.room ? "packing" : "away";
  }
  const trip = t.trip;
  if (["ready", "unready", "launch", "cancel", "decline"].includes(a.op))
    requireThat(trip && trip.id === a.trip, "La proposition a changé.");
  if (!trip) return;
  if (a.op === "cancel") {
    requireThat(lead && trip.phase !== "live");
    delete t.trip;
    return;
  }
  const stage = trip.states[m.id];
  if (trip.phase === "preparing") {
    const eligible =
      step.room === trip.origin && !step.quest && step.available && Number.isFinite(step.success?.[0]);
    if (a.op === "ready") {
      requireThat(eligible, "Rejoins le refuge et vérifie ton équipement.");
      m.before = step.success[0];
      trip.states[m.id] = "ready";
    } else if (!eligible || stage !== "ready" || a.op === "unready")
      trip.states[m.id] = step.room === trip.origin ? "packing" : "away";
    if (a.op === "launch") {
      requireThat(
        lead && ready && t.members.length > 1 && t.members.every((p) => trip.states[p.id] === "ready"),
        "Attends les partenaires au refuge.",
      );
      trip.phase = "live";
      t.offers = t.offers.filter((o) => o.kind !== "invite");
    }
  } else if (trip.phase === "live") {
    if (!["arrived", "withdrawn"].includes(stage)) {
      if (step.success?.[1] === trip.goal && step.success[0] > m.before) trip.states[m.id] = "arrived";
      else if (step.quest === trip.goal) trip.states[m.id] = step.room ? "hut" : "walking";
      else if (stage !== "ready" || step.quest || step.room !== trip.origin || a.op === "decline")
        trip.states[m.id] = "withdrawn";
    }
    const remaining = Object.values(trip.states).filter((s) => s !== "withdrawn");
    if (remaining.length < 2) trip.phase = "interrupted";
    else if (remaining.every((s) => s === "arrived") && ready) trip.phase = "done";
  }
}

function state(db, t, now) {
  const members = t.members;
  const rope = 30 * members.filter((m) => m.rope).length;
  const gap = Math.max(0, ...members.slice(1).map((m, i) => distance(m, members[i])));
  const last = Math.min(...members.map((m) => m.seen));
  const paused = members.length > 1 && members.some((m) => !present(db, m, now));
  const minimum = Math.max(...members.map((m) => m.minimum ?? 1));
  const confirmed =
    members.length > 1 &&
    !paused &&
    rope > 0 &&
    gap <= rope / (members.length - 1) &&
    members.every((m) => m.tied && m.harness);
  const incomplete = minimum > members.length || members.some((m) => m.retry || !m.allowed);
  return {
    rope,
    gap,
    paused,
    minimum,
    confirmed,
    incomplete,
    remaining: Math.max(0, Math.ceil((last + 180000 - now) / 1000)),
  };
}

const anchors = new Map([
  ["dalles:1", [2566.92, 5589.85]],
  ["pilier:1", [-494.02, 5334.02]],
  ["pilier:2", [-501.02, 5327.02]],
]);
function assurance(db, t, m, now, verified) {
  const i = t.members.indexOf(m);
  const other = t.members.find(
    (p, j) =>
      Math.abs(i - j) === 1 &&
      p.assure === m.id &&
      p.anchor &&
      p.seen > now - 3000 &&
      !p.moving &&
      p.allowed &&
      !p.retry &&
      !m.retry,
  );
  if (other && verified) {
    const live = db.get("live:" + other.owner);
    if (live?.display?.relay !== other.anchor || !(live.at > now - 15000)) return null;
  }
  return other && { anchor: other.anchor, since: other.since };
}

function act(db, t, m, a, now) {
  const other = t.members.find((p) => p.id === a.target && p !== m);
  const seat = [...db.online.entries()].find(([, s]) => s.id === a.target && s.until > now);
  const op = a.op;
  if (["invite", "water", "food", "rope", "leader"].includes(op)) {
    requireThat(
      uuid(a.nonce) &&
        seat &&
        seat[0] !== m.owner &&
        !db.teams.some((x) => x.offers.some((o) => o.nonce === a.nonce)),
    );
    if (op === "invite")
      requireThat(
        t.leader === m.id && !other && t.members.length < 4 && (!t.trip || t.trip.phase === "preparing"),
        "Invitation impossible.",
      );
    else {
      requireThat(
        other && present(db, other, now) && (op === "leader" ? t.leader === m.id : between(m, other)),
        "Rapprochez-vous puis arrêtez-vous.",
      );
      if (op !== "leader")
        requireThat(supplyItem(op, a.item) && a.revision === db.get("save:" + m.owner).revision);
    }
    t.offers = t.offers.filter((o) => o.accepted || o.to !== seat[0] || o.kind !== op);
    t.offers.push({
      nonce: a.nonce,
      kind: op,
      from: m.owner,
      to: seat[0],
      target: a.target,
      sender: m.id,
      item: supplyItem(op, a.item) ? a.item : undefined,
      revision: a.revision,
      expires: now + 60000,
    });
  } else if (op === "accept" || op === "return") {
    const o = t.offers.find((x) => x.nonce === a.nonce);
    requireThat(o && [o.from, o.to].includes(m.owner));
    if (op === "return") {
      requireThat(o.kind === "rope" && o.accepted && !o.returned);
      exchange(db, o, null, true);
      o.returned = now;
    } else {
      requireThat(o.to === m.owner && active(o, now));
      const from = t.members.find((p) => p.owner === o.from);
      requireThat(from && present(db, from, now));
      if (o.kind === "leader") {
        requireThat(
          t.leader === from.id && t.members.every((p) => !p.moving && present(db, p, now)),
          "Tout le groupe doit être à l’arrêt.",
        );
        t.leader = m.id;
      } else if (o.kind !== "invite") {
        requireThat(
          between(m, from) && t.members.every((p) => present(db, p, now)) &&
            db.get("save:" + o.from).revision === o.revision &&
            db.get("save:" + m.owner).revision === a.revision,
          "Le sac a changé. Renouvelle le don.",
        );
        exchange(db, o, a.container);
      }
      o.accepted = now;
    }
  } else if (op === "tie" || op === "untie") {
    requireThat(
      op === "untie" || (m.harness && db.get("save:" + m.owner).revision === a.revision),
      "Équipe un baudrier puis synchronise.",
    );
    if (m.tied !== (op === "tie")) {
      m.tied = op === "tie";
      rotate(db, t);
    }
  } else if (op === "gesture") {
    requireThat(
      gestures.has(a.gesture) && (m.gestured == null || now - m.gestured >= 2000),
      "Geste indisponible.",
    );
    Object.assign(m, { gesture: a.gesture, gestured: now });
  } else
    requireThat(
      ["ping", "propose", "ready", "unready", "launch", "cancel", "decline", "preview"].includes(op),
    );
}

export function parties(db, owner, step, a, now) {
  const me = db.online.get(owner);
  requireThat(JSON.stringify([step, a]).length <= 4096);
  requireThat([step.x, step.y].every((x) => Number.isFinite(x) && Math.abs(x) <= 100000));
  let expired = false;
  for (const group of [...db.teams]) {
    if (group.members.some((m) => now - m.seen >= 180000)) {
      if (group.members.some((m) => m.owner === owner)) expired = true;
      for (const p of [...group.members]) depart(db, p.owner);
    }
  }
  let t = find(db, owner);
  if (a.op === "leave") {
    depart(db, owner);
    return { ...blank };
  }
  if (a.op === "preview" || (a.op === "accept" && !t)) {
    const inviting = db.teams.find((x) =>
      x.offers.some(
        (o) =>
          o.kind === "invite" &&
          o.to === owner &&
          o.target === me.id &&
          o.nonce === a.nonce &&
          active(o, now),
      ),
    );
    requireThat(inviting, "Invitation expirée.");
    if (a.op === "preview")
      return { ...blank, invitedGoal: inviting.trip?.origin === step.room ? inviting.trip?.goal : null };
    requireThat(inviting.members.length < 4 && (!inviting.trip || inviting.trip.phase === "preparing"));
    t = inviting;
    rotate(db, t);
  }
  if (!t && ["invite", "propose"].includes(a.op)) {
    t = { id: random(), epoch: random(), room: room(), leader: me.id, members: [], offers: [], saved: now };
    db.teams.push(t);
  }
  if (!t) {
    requireThat(a.op === "ping");
    return { ...blank, expired };
  }
  let m = t.members.find((p) => p.owner === owner);
  if (!m) {
    m = { owner, id: me.id, x: step.x, y: step.y, tied: false };
    t.members.push(m);
  }
  requireThat(m.id === me.id);
  if (m.seen)
    requireThat(
      distance(m, step) <= Math.min(60, 5 + (now - m.seen) * 0.042),
      "La dernière position du groupe est trop éloignée.",
    );
  const pack = JSON.parse(db.get("save:" + owner).payload).pack;
  const equipment = gear(pack),
    path = passage(m, step, equipment, now);
  const previousPeak = m.summit;
  const prior = { x: m.x, y: m.y };
  const before = JSON.stringify([t.trip, t.receipt, m.harness, m.rope, m.retry, m.assure]);
  const anchor = anchors.get(step.relay);
  const assure =
    step.assure &&
    anchor &&
    Math.hypot(step.x - anchor[0], step.y - anchor[1]) <= 1 &&
    step.speed <= 0.1 &&
    path.allowed &&
    !t.members.some((p) => p !== m && p.assure === step.assure) &&
    t.members.some((p, i) => p.id === step.assure && Math.abs(i - t.members.indexOf(m)) === 1)
      ? step.assure
      : null;
  if (m.assure !== assure || m.anchor !== step.relay || now - m.seen > 3000) m.since = now;
  Object.assign(m, {
    x: step.x,
    y: step.y,
    seen: now,
    iceId: path.iceId,
    metresOnIce: path.metresOnIce,
    moving: step.speed > 0.1,
    anchor: step.relay,
    assure,
    harness: !!step.harness && equipment.harness,
    rope: !!step.rope && equipment.rope,
    allowed: path.allowed && !step.gate?.reason,
    minimum: Math.max(path.minimum, Math.min(3, Number(step.gate?.minimum) || 1)),
    hut: step.room,
    summit: path.summit,
  });
  t.offers = t.offers.filter(
    (o) =>
      active(o, now) ||
      (o.accepted && ((o.kind === "rope" && !o.returned) || now - (o.returned ?? o.accepted) < 180000)),
  );
  act(db, t, m, a, now);
  const status = state(db, t, now);
  if (m.retry && Math.hypot(step.x - m.retry[0], step.y - m.retry[1]) <= 3 &&
      Math.hypot(step.x - m.retry[0], step.y - m.retry[1]) < Math.hypot(prior.x - m.retry[0], prior.y - m.retry[1])) {
    delete m.retry;
    status.incomplete = state(db, t, now).incomplete;
  }
  else if (
    !m.retry &&
    distance(prior, m) > 0.01 &&
    (!m.allowed || (m.minimum > 1 && (!status.confirmed || m.minimum > t.members.length)))
  ) {
    m.retry = [prior.x, prior.y];
    status.incomplete = true;
  }
  objective(t, m, step, a, !status.paused);
  if (!status.confirmed || status.incomplete) {
    for (const p of t.members) {
      p.summit = null;
      p.arrived = null;
      p.crossed = null;
    }
  } else {
    m.crossed = path.crossed;
    m.arrived = m.summit ? (previousPeak === m.summit && m.arrived) || now : null;
  }
  if (
    m.summit &&
    t.members.every((p) => p.summit === m.summit) &&
    Math.max(...t.members.map((p) => p.arrived)) - Math.min(...t.members.map((p) => p.arrived)) <= 60000
  ) {
    if (!t.receipt) {
      t.receipt = random();
      t.arrival = { id: t.receipt, at: now, site: m.summit };
    }
  } else t.receipt = null;
  if (
    a.op !== "ping" ||
    before !== JSON.stringify([t.trip, t.receipt, m.harness, m.rope, m.retry, m.assure]) ||
    now - t.saved > 30000
  ) {
    t.saved = now;
    db.put("teams", db.teams);
  }
  const members = t.members.map((p) => ({
    id: p.id,
    x: p.x,
    y: p.y,
    harness: p.harness,
    rope: p.rope,
    tied: p.tied,
    absent: !present(db, p, now),
    gesture: p.gestured > now - 3000 ? p.gesture : null,
    gestured: p.gestured,
  }));
  return {
    ...status,
    members,
    room: t.room,
    party: t.id,
    self: m.id,
    leader: t.leader,
    expedition: t.trip,
    assuring: status.confirmed ? assure : null,
    belay: status.confirmed ? assurance(db, t, m, now, step.verified)?.anchor : null,
    receipt: t.receipt,
    approved: t.receipt ? m.summit : null,
    retry: m.retry,
    ownSequence: JSON.parse(db.get("save:" + owner).payload).pack.transfer_seq ?? 0,
    offers: t.offers
      .filter((o) => o.to === owner && o.kind !== "invite" && active(o, now))
      .map(({ nonce, kind, item, sender }) => ({ nonce, kind, item, sender })),
    updates: t.offers
      .filter(
        (o) => o.accepted && [o.to, o.from].includes(owner) && ["food", "water", "rope"].includes(o.kind),
      )
      .map((o) => ({ nonce: o.nonce, kind: o.kind, at: o.accepted, returned: o.returned })),
  };
}

export function roster(db, owner, now, checkpoints) {
  const solo = { team: 1, roster: "solo", belay: null, award: null };
  const t = find(db, owner);
  if (!t || t.members.length < 2 || !t.members.every((m) => m.tied)) return solo;
  const status = state(db, t, now);
  const lives = t.members.map((m) => {
    const live = db.get("live:" + m.owner);
    if (live?.checkpoint?.epoch === t.epoch) checkpoints?.push(live.checkpoint);
    return live?.display;
  });
  const protectedRun = lives.some((l) => l?.traverseTeam > 1);
  const equipped = lives.every(
    (l, i) =>
      l?.equipment?.harness &&
      Math.hypot(t.members[i].x - l.position[0], t.members[i].y - l.position[1]) <= 45,
  );
  const ropes = lives.filter((l, i) => l?.equipment?.rope && t.members[i].rope).length;
  if (
    !status.confirmed ||
    !equipped ||
    !ropes ||
    status.gap > (30 * ropes) / (t.members.length - 1) ||
    status.incomplete
  ) {
    requireThat(!protectedRun, "Cordée en attente. Reprenez ensemble le suivi.");
    return solo;
  }
  const me = t.members.find((p) => p.owner === owner);
  const belay = assurance(db, t, me, now, true) ?? null;
  const together =
    t.receipt &&
    me.summit &&
    t.members.every(
      (p, i) =>
        passage(p, { summit: me.summit, x: lives[i].position[0], y: lives[i].position[1] }, {}, now)
          .summit === me.summit,
    );
  const award =
    t.receipt && me.summit && together
      ? {
          ...status,
          self: me.id,
          approved: me.summit,
          receipt: t.receipt,
          members: t.members.map((p, i) => ({ id: p.id, x: lives[i].position[0], y: lives[i].position[1] })),
        }
      : null;
  return {
    team: t.members.length,
    roster: t.epoch,
    belay,
    award,
    arrival: t.arrival,
    owners: t.members.map((p) => p.owner),
    slack: (30 * ropes) / (t.members.length - 1),
  };
}

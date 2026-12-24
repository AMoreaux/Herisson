import { requireThat } from "./session.mjs";

// Measure only positions returned by the Rust process. A point between two
// confirmed steps is usable for at most 1.5 s, never over a network outage.
function overlap(a, b, from, add) {
  let i = 1;
  for (const [t, x, y] of b) {
    if (t < from) continue;
    while (i < a.length && a[i][0] < t) i++;
    if (i === a.length) break;
    const [u, h, k] = a[i - 1],
      [v, r, s] = a[i];
    if (t < u || v <= u || v - u > 1500) continue;
    const f = (t - u) / (v - u);
    add(t, Math.hypot(x - h - f * (r - h), y - k - f * (s - k)));
  }
}

function extend(link, start, end) {
  const ranges = [...link, [start, end]].sort((a, b) => a[0] - b[0]);
  link.length = 0;
  for (const r of ranges) {
    const prior = link.at(-1);
    if (prior && r[0] <= prior[1] + 20000) prior[1] = Math.max(prior[1], r[1]);
    else link.push(r);
  }
}

export function evidence(proof, owner, write, group, prior) {
  const { owners, slack } = group;
  const now = write.at,
    i = owners.indexOf(owner),
    tracks = proof.tracks;
  const mine = (tracks[i] = [...(tracks[i] ?? []), ...write.positions]
    .filter((p) => p[0] >= now - 180000)
    .sort((a, b) => a[0] - b[0]));
  for (const j of [i - 1, i + 1]) {
    const other = tracks[j];
    if (!other?.length || !mine.length) continue;
    const link = (proof.links[Math.min(i, j)] ??= []);
    const points = [];
    const check = (t, d) => {
      if (d > slack + 0.01) proof.invalid = Math.max(proof.invalid, t);
      else points.push(t);
    };
    overlap(mine, other, now - 20000, check);
    overlap(other, mine, now - 20000, check);
    if (
      prior.roster === write.roster &&
      prior.display?.traverseTeam === owners.length &&
      write.batchStart - prior.at > 1500 &&
      write.batchStart - prior.at <= 180000
    ) {
      const [x, y] = prior.display.position;
      for (const [t, h, k] of other)
        if (t >= prior.at && t <= write.batchStart) check(t, Math.hypot(x - h, y - k));
    }
    for (const t of points.sort((a, b) => a - b)) extend(link, t, t);
    if (link.length > 512) {
      proof.invalid = Math.max(proof.invalid, link[0][1]);
      link.shift();
    }
  }
}

export function complete(proof, owners) {
  const arrivals = owners.map((id) => proof.arrivals[id]);
  if (arrivals.some((a) => !a)) return false;
  const initial = arrivals[0];
  const departure = Math.min(...arrivals.map((a) => a.firstDepartureMs));
  const arrival = Math.max(...arrivals.map((a) => a.lastArrivalMs));
  if (
    proof.invalid >= departure ||
    arrivals.some(
      (a) =>
        a.result.kind !== initial.result.kind ||
        a.catalogue !== initial.catalogue ||
        JSON.stringify(a.checks) !== JSON.stringify(initial.checks),
    )
  )
    return false;
  const traverse = initial.result.kind === "traverse";
  if (traverse) {
    for (let k = 0; k < initial.checks.length; k++) {
      const times = arrivals.map((a) => a.result.gates?.[k]);
      if (!times.every(Number.isSafeInteger) || Math.max(...times) - Math.min(...times) > 60000) return false;
    }
  } else if (arrivals.some((a) => arrival - a.lastArrivalMs > 60000)) return false;
  const intervals = traverse ? arrivals.flatMap((a) => a.result.movement) : [[departure, arrival]];
  if (!intervals.length || (traverse && arrivals.some((a) => !a.result.movement?.length))) return false;
  return owners
    .slice(1)
    .every((_, i) =>
      intervals.every(([a, b]) =>
        proof.links[i]?.some(([start, end]) => start < end && a >= start - 15000 && b <= end + 15000),
      ),
    );
}

function summary(data, owners, aliases, runner) {
  const r = data.result,
    c = r.conditions;
  const result = {};
  for (const key of [
    "kind",
    "from",
    "to",
    "startName",
    "finishName",
    "via",
    "route",
    "at",
    "seconds",
    "metres",
    "ascent",
  ])
    result[key] = r[key];
  const conditions = { team: owners.length };
  for (const key of ["weather", "temperature", "wind", "light", "partial", "snowM", "unknownM"])
    conditions[key] = c[key];
  return {
    ...result,
    conditions,
    catalogue: data.catalogue,
    name: aliases.join(" · "),
    runner,
    passportPct: owners.length === 1 ? Math.round((data.visited * 1000) / 624) / 10 : null,
  };
}

function save(db, proof, owners) {
  const id = crypto.randomUUID();
  const names = owners.map(
    (owner) =>
      JSON.parse(db.get("save:" + owner).payload)
        .avatar.name.trim()
        .slice(0, 24) || "Aventurier",
  );
  const teamKey = "runner:" + [...owners].sort().join("/");
  let runner = db.get(teamKey);
  if (!runner) db.put(teamKey, (runner = crypto.randomUUID()));
  const solo = owners.length === 1;
  const entry = {
    id,
    revision: 1,
    owners,
    names,
    votes: [],
    summary: summary(proof, owners, names, runner),
    packG: solo ? proof.result.packG : null,
  };
  db.put("score:" + id, entry);
  if (solo && !["traverse", "endurance"].includes(proof.result.kind) && proof.result.trace)
    db.put("trace:" + id, proof.result.trace);
  return 1;
}

function valid(p, team) {
  const r = p.result;
  if (
    p.members !== team ||
    r.conditions?.team !== team ||
    r.conditions.changed !== false ||
    p.start !== "replayed-v1" ||
    p.ticks !== r.seconds ||
    !(p.ticks > 0) ||
    JSON.stringify(p.checks) !== JSON.stringify([r.from, ...(r.via ?? []), r.to])
  )
    return false;
  if (r.kind !== "traverse") return true;
  const n = p.checks.length;
  if (
    ![3, 4, 6].includes(n) ||
    new Set(p.checks).size !== n ||
    r.route?.length !== n - 2 ||
    r.trace?.length !== n ||
    r.trace[0][2] !== 0 ||
    r.trace.at(-1)[2] !== p.ticks ||
    !r.trace.every((point, i) => !i || point[2] > r.trace[i - 1][2])
  )
    return false;
  if (team === 1) return true;
  return (
    r.gates?.length === n &&
    r.gates[0] === p.firstDepartureMs &&
    r.gates.at(-1) === p.lastArrivalMs &&
    r.gates.every((t, i) => Number.isSafeInteger(t) && (!i || t > r.gates[i - 1])) &&
    r.movement?.length &&
    r.movement.every(([a, b]) => p.firstDepartureMs <= a && a <= b && b <= p.lastArrivalMs)
  );
}

export function acceptProofs(db, owner, write, group, prior, checkpoints) {
  let accepted = 0;
  if (group.team === 1) {
    for (const p of write.proofs) if (valid(p, 1)) accepted += save(db, p, [owner]);
    return { accepted };
  }
  // The last committed player carries the shared evidence. Compare commit
  // order, never player revisions or replay timestamps (responses can race).
  const epoch = group.roster;
  const last = checkpoints.reduce((best, c) => (!best || c.seq > best.seq ? c : best), null);
  const proof = last?.proof ??
    db.get("proof:" + epoch) ?? { tracks: {}, links: {}, invalid: 0, arrivals: {} };
  evidence(proof, owner, write, group, prior);
  // A summit and a traverse may finish in the same replay batch.
  proof.pending ??= {};
  for (const p of write.proofs) {
    if (!["summit", "traverse"].includes(p.result.kind) || !valid(p, group.team)) continue;
    const category = p.result.kind;
    const { trace, packG, ...result } = p.result;
    (proof.pending[category] ??= {})[owner] = { ...p, result };
  }
  for (const [kind, arrivals] of Object.entries(proof.pending)) {
    if (!complete({ ...proof, arrivals }, group.owners)) continue;
    const results = Object.values(arrivals);
    const slowest = structuredClone(
      results.sort((a, b) => (kind === "summit" ? b.lastArrivalMs - a.lastArrivalMs : b.ticks - a.ticks))[0],
    );
    const start = Math.min(...results.map((a) => a.firstDepartureMs));
    slowest.result.at = Math.floor(start / 1000);
    if (kind === "summit") {
      const arrival = group.arrival;
      if (
        !arrival ||
        arrival.site !== slowest.result.to ||
        Math.abs(arrival.at - slowest.lastArrivalMs) > 60000 ||
        proof.used === arrival.id
      )
        continue;
      proof.used = arrival.id;
      slowest.result.seconds = Math.floor((slowest.lastArrivalMs - start) * 0.00325);
      const conditions = results.map((r) => r.result.conditions);
      const aggregate = slowest.result.conditions;
      aggregate.partial = conditions.some((c) => c.partial);
      for (const key of ["weather", "light"])
        aggregate[key] = conditions.reduce((bits, c) => bits | c[key], 0);
      for (const key of ["temperature", "wind"]) {
        const readings = conditions.map((c) => c[key]).filter(Array.isArray);
        if (readings.length)
          aggregate[key] = [Math.min(...readings.map((r) => r[0])), Math.max(...readings.map((r) => r[1]))];
      }
    }
    accepted += save(db, slowest, group.owners);
    delete proof.pending[kind];
  }
  return { accepted, checkpoint: { epoch, seq: (last?.seq ?? 0) + 1, proof } };
}

const visible = (r) => r.owners.every((o) => r.votes.includes(o));
function publicRow(r) {
  return {
    ...r.summary,
    id: r.id,
    revision: r.revision,
    published: visible(r),
    ghost: !!r.shared && visible(r),
    ...(r.weight && visible(r) ? { packG: r.packG } : {}),
  };
}

function vote(db, owner, a) {
  const key = "score:" + a.p_id,
    r = db.get(key);
  requireThat(r?.owners.includes(owner));
  if (String(r.revision) !== String(a.p_revision)) return true;
  switch (a.p_action) {
    case "publish":
      if (!r.votes.includes(owner)) r.votes.push(owner);
      break;
    case "remove":
      r.votes = r.votes.filter((o) => o !== owner);
      r.weight = r.shared = false;
      break;
    case "hide":
      r.shared = false;
      break;
    case "private":
      r.weight = false;
      break;
    case "weight":
      requireThat(visible(r) && r.owners.length === 1);
      r.weight = true;
      break;
    case "share":
      requireThat(visible(r) && r.owners.length === 1 && db.get("trace:" + r.id));
      r.shared = true;
      break;
    default:
      requireThat(false);
  }
  r.revision++;
  db.put(key, r);
  if (db.env.BOARD) db.put("export:" + r.id, { revision: r.revision, row: visible(r) ? publicRow(r) : null });
  return false;
}

// Only public projections leave the object. A withdrawal wins over an
// out-of-order export. A D1 outage cannot lose a finish or block the game.
export async function exportScores(db) {
  if (!db.env.BOARD || db.exporting) return;
  db.exporting = true;
  try {
    for (let count = 0; count < 20; count++) {
      const next = db.sql.exec("SELECT k,value FROM state WHERE k GLOB 'export:*' LIMIT 1").toArray()[0];
      if (!next) break;
      const { k, value } = next;
      const item = JSON.parse(value);
      await db.env.BOARD.prepare(
        "INSERT INTO results(id,revision,summary) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,summary=excluded.summary WHERE excluded.revision>results.revision",
      )
        .bind(k.slice(7), item.revision, item.row ? JSON.stringify(item.row) : null)
        .run();
      if (db.get(k)?.revision === item.revision) db.put(k, undefined);
    }
  } finally {
    db.exporting = false;
  }
}

export function record(db, owner, a) {
  const action = a.p_action ?? "list";
  if (action === "trace" || action === "check") {
    const r = db.get("score:" + a.p_id);
    const available = !!r?.shared && visible(r) && String(r.revision) === String(a.p_revision);
    return action === "check" || !available
      ? { available }
      : { trace: db.get("trace:" + r.id), from: r.summary.from, to: r.summary.to };
  }
  const conflict = action !== "list" && db.atomic(() => vote(db, owner, a));
  if (db.env.BOARD) db.ctx.waitUntil(exportScores(db).catch(() => {}));
  const board = [],
    mine = [],
    counts = {},
    explorers = [],
    people = new Map(),
    summits = new Map();
  for (const { value } of db.sql.exec("SELECT value FROM state WHERE k GLOB 'score:*'")) {
    const r = JSON.parse(value),
      isMine = r.owners.includes(owner);
    const row = { ...publicRow(r), mine: isMine };
    if (isMine)
      mine.push({
        ...row,
        consent: r.votes.includes(owner),
        approvalCount: r.votes.length,
        weightConsent: !!r.weight,
        traceConsent: !!r.shared,
        ...(r.owners.length === 1 ? { packG: r.packG } : {}),
      });
    if (!row.published) continue;
    board.push(row);
    if (row.kind === "summit")
      r.owners.forEach((id, i) => {
        if (!people.has(id)) people.set(id, people.size + 1);
        const key = id + ":" + row.to;
        if (!summits.has(key)) {
          const e = {
            runner: people.get(id),
            name: r.names[i],
            mine: id === owner,
            catalogue: row.catalogue,
            summit: row.to,
            count: 0,
          };
          summits.set(key, e);
          explorers.push(e);
          counts[row.to] = (counts[row.to] ?? 0) + 1;
        }
        summits.get(key).count++;
      });
  }
  return { board, mine, explorers, counts, conflict };
}

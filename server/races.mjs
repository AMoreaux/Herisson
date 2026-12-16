import { moments } from "./commentary.mjs";
import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const random = (bytes = 16) => randomBytes(bytes).toString("hex");
const digest = (value) => createHash("sha256").update(value).digest("hex");
export class RaceError extends Error {}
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
function plan(p) {
  check(p && [0, 25, 50, 60].includes(p.fuel));
  check(p.drink === undefined || [0, 10, 15, 20].includes(p.drink));
  return {
    drink: p.drink ?? 15,
    layers: flag(p.layers ?? true),
    finish: p.finish == null || p.finish === 0 ? 0 : range(p.finish, 30, 95),
    flasks: range(p.flasks, 1, 4),
    gels: range(p.gels, 0, 14),
    fuel: p.fuel,
    poles: flag(p.poles),
    jacket: flag(p.jacket),
    refill: flag(p.refill),
    climb: range(p.climb, 30, 95),
    descent: range(p.descent, 30, 95),
  };
}
function ability(body, verified) {
  check(
    verified && body.consent === true,
    "Mode Réaliste verrouillé. Vérifie tes sorties et confirme ton accord.",
  );
  // A common aerobic baseline when the provider does not measure VO₂max.
  // The three observed ratings still drive the physiology model.
  return {
    vo2: verified.vo2 == null ? 50 : range(verified.vo2, 20, 90),
    climb: range(verified.climb, 1, 5),
    descent: range(verified.descent, 1, 5),
    technique: 3,
    endurance: range(verified.endurance, 1, 5),
  };
}
function register(room, body, key, verified) {
  check(room.players.length < 10, "Les dix dossards sont attribués.");
  const name = typeof body.name === "string" && body.name.trim().normalize("NFC");
  check(
    name && /^[\p{L}\p{M}\p{N} ._’-]{1,24}$/u.test(name),
    "Choisis un pseudo de 1 à 24 lettres ou chiffres.",
  );
  check(!room.players.some((p) => p.name.toLowerCase() === name.toLowerCase()), "Ce pseudo est déjà pris.");
  const player = {
    evolving: room.evolving,
    id: random(),
    owner: key,
    name,
    plan: plan(body.plan),
    commands: [],
  };
  if (room.mode === "realiste") player.ability = ability(body, verified);
  room.players.push(player);
  return player;
}

// One request in flight per worker. The journal in SQLite is authoritative,
// so a failed process can simply be restarted on the next request.
function worker() {
  let child;
  let pending;
  function start() {
    const proc = spawn(fileURLToPath(new URL("../target/release/aneto", import.meta.url)), [], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    child = proc;
    const failure = () => {
      if (child !== proc) return;
      child = null;
      proc.kill();
      pending?.reject(new Error("Moteur Aneto indisponible"));
      pending = null;
    };
    proc.on("error", failure).on("exit", failure);
    proc.stdin.on("error", failure);
    createInterface({ input: proc.stdout }).on("line", (line) => {
      if (child !== proc || !pending) return;
      try {
        const result = JSON.parse(line);
        if (!result) return failure();
        pending.resolve(result);
        pending = null;
      } catch {
        failure();
      }
    });
  }
  return {
    simulate({ id, plan, ability, commands, evolving }, elapsed) {
      if (!child) start();
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        child.stdin.write(
          JSON.stringify({ entry: { id, plan, ability, evolving }, elapsed, commands }) + "\n",
        );
      });
    },
    close() {
      child?.kill();
    },
  };
}

function standings(room, player) {
  const order = { finished: 0, running: 1, out: 2 };
  const rows = room.players.map(({ name, state }, i) => ({
    bib: i + 1,
    name,
    me: room.players[i] === player,
    status: state?.status || "waiting",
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

function localJournal(path) {
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE IF NOT EXISTS races (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, data TEXT NOT NULL)",
  );
  const read = db.prepare("SELECT data FROM races WHERE id=? AND expires>?");
  const write = db.prepare("INSERT OR REPLACE INTO races VALUES (?,?,?)");
  const clean = db.prepare("DELETE FROM races WHERE expires<=?");
  let nextClean = 0;
  return {
    load(id, now) {
      if (now >= nextClean) {
        clean.run(now);
        nextClean = now + 3600000;
      }
      const row = read.get(id, now);
      return row && { room: JSON.parse(row.data) };
    },
    save(room) {
      write.run(room.id, room.start + 30 * 86400000, JSON.stringify(room));
      return true;
    },
    close() {
      db.close();
    },
  };
}

export function races(path, clock = Date.now, journal = localJournal(path)) {
  const engine = worker();
  async function handle(body, uid, verified, owner, retry = 0) {
    const now = clock();
    check(body && typeof body === "object");
    check(owner || (typeof uid === "string" && uid.length > 0), "Compte requis.");
    const { op } = body;
    check(["create", "join", "read", "prepare", "act", "cheer"].includes(op));
    let room,
      version = 0;
    let dirty = op !== "read";
    if (op === "create") {
      check(["strategie", "realiste"].includes(body.mode));
      check(
        Number.isSafeInteger(body.start) && body.start >= now + 15000 && body.start <= now + 30 * 86400000,
        "Choisis un départ dans 15 secondes à 30 jours.",
      );
      room = { evolving: true, id: random(), start: body.start, mode: body.mode, players: [] };
    } else {
      check(typeof body.id === "string" && /^[a-f0-9]{32}$/.test(body.id));
      const row = await journal.load(body.id, now);
      check(row, "Compétition inconnue ou expirée.");
      ({ room, version } = row);
    }
    const key = owner || digest(room.id + ":" + uid);
    const before = now < room.start;
    const elapsed = Math.max(0, Math.floor((now - room.start) / 1000));
    let me = room.players.find((p) => p.owner === key);
    if (op === "create" || op === "join") {
      check(before, "Les inscriptions sont closes.");
      check(!me, "Tu as déjà un dossard.");
      me = register(room, body, key, verified);
    } else if (op === "cheer") {
      const bib = range(body.bib, 1, room.players.length);
      check(
        !before && room.players.length >= 2 && me !== room.players[bib - 1],
        "Encouragement indisponible.",
      );
      room.cheers ??= [];
      check(
        room.cheers.length < 500 && !room.cheers.some((c) => c.sender === key && elapsed - c.at < 30),
        "Attends 30 s avant le prochain encouragement.",
      );
      room.cheers.push({ bib, at: elapsed, sender: key, from: me?.name ?? "Un supporter" });
    } else if (op !== "read") {
      check(me, "Dossard personnel requis.");
      if (op === "prepare") {
        check(before, "Départ donné, la préparation est figée.");
        check(
          body.revision === (me.revision || 0),
          "Préparation modifiée depuis un autre appareil. Recharge la page.",
        );
        me.plan = plan(body.plan);
        me.revision = (me.revision || 0) + 1;
      } else if (op === "act") {
        check(!before && room.players.length >= 2, "Course inactive.");
        check(
          body.revision === me.commands.length,
          "Décision déjà traitée ou modifiée. Actualise le direct.",
        );
        check(
          me.commands.length < 1500 && (!me.commands.length || me.commands.at(-1).at < elapsed),
          "Attends une seconde avant de réessayer.",
        );
        check(["drink", "eat", "pace", "refill", "jacket"].includes(body.action));
        const value =
          body.action === "pace"
            ? range(body.value, 30, 95)
            : body.action === "refill"
              ? range(body.value, 0, 1)
              : 0;
        check(!me.state, "Course terminée.");
        me.commands.push({ at: elapsed, action: body.action, value });
      }
    }
    let phase = before ? "waiting" : room.players.length < 2 ? "cancelled" : "live";
    // No background timers needed. Catch up to the exact server second on demand.
    if (phase === "live") {
      for (const player of room.players) {
        if (player.state) continue;
        player.state = await engine.simulate(player, elapsed);
        check(!player.state.error, player.state.error);
        if (player.state.status !== "running") {
          dirty = true;
          delete player.ability;
          player.commands = [];
        }
      }
      if (room.players.every((p) => p.state.status !== "running")) phase = "finished";
    }
    if (phase === "cancelled" && room.players[0].ability) {
      delete room.players[0].ability;
      dirty = true;
    }
    if (op === "cheer") check(phase === "live", "Course terminée.");
    const rows = standings(room, me);
    const feed = moments(room.players, room.cheers);
    if (phase === "finished") {
      for (const row of rows) {
        const { state, plan } = room.players[row.bib - 1];
        row.trace = state?.trace;
        row.tactics = {
          climb: plan.climb,
          descent: plan.descent,
          finish: plan.finish || 0,
          stop: state.stop,
          drunk: state.drunk,
          eaten: state.eaten,
        };
      }
    }
    const result = {
      id: room.id,
      feed,
      evolving: !!room.evolving,
      mode: room.mode,
      start: room.start,
      phase,
      now,
      rows,
      me: me && {
        plan: me.plan,
        state: me.state && { ...me.state, trace: undefined },
        revision: before ? me.revision || 0 : me.commands.length,
      },
    };
    if (dirty) {
      // Only terminal states are saved. A read cannot rewind a live runner.
      for (const p of room.players) if (p.state?.status === "running") delete p.state;
      // Two warm instances can see the same version. Re-read the winner
      // before rechecking bib capacity, consent and decision revisions.
      if (!(await journal.save(room, version))) {
        check(retry < 4, "Course très sollicitée. Réessaie.");
        return handle(body, uid, verified, owner, retry + 1);
      }
    }
    return result;
  }
  // Serialize all read-modify-write cycles, including simultaneous last-bib joins.
  let tail = Promise.resolve();
  return {
    request(body, uid, verified) {
      const job = tail.then(() => handle(body, uid, verified));
      tail = job.catch(() => {});
      return job;
    },
    readForOwner(id, owner) {
      const job = tail.then(() => handle({ op: "read", id }, null, null, owner));
      tail = job.catch(() => {});
      return job;
    },
    close() {
      engine.close();
      journal.close?.();
    },
  };
}

import { DatabaseSync } from "node:sqlite";

export function localJournal(path) {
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

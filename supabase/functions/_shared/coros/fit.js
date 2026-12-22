// Minimal FIT activity reader. Follow local message definitions, endianness,
// developer field sizes and compressed timestamps. Decode only record fields.
import { summarize, finishStats } from "./segments.js";

function crc(bytes) {
  let value = 0;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xa001 : 0);
  }
  return value;
}

function* points(bytes, metadata, timed = false) {
  if (bytes.length > 10_000_000) throw Error("Fichier trop volumineux");
  let previous,
    moving = 0,
    sessions = 0,
    session;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let pos = bytes[0],
    timestamp;
  const end = pos + view.getUint32(4, true);
  if (
    pos < 12 ||
    end + 2 !== bytes.length ||
    view.getUint32(8) !== 0x2e464954 ||
    (crc(bytes) && crc(bytes.subarray(pos)))
  )
    throw Error("FIT invalide");
  const defs = [];
  while (pos < end) {
    const header = bytes[pos++];
    const compressed = header & 128;
    const slot = compressed ? (header >> 5) & 3 : header & 15;
    if (!compressed && header & 64) {
      pos++;
      const le = bytes[pos++] === 0;
      const global = view.getUint16(pos, le);
      pos += 2;
      const fields = [];
      let size = 0;
      for (let i = 0; i < (header & 32 ? 2 : 1); i++) {
        const n = bytes[pos++];
        for (let j = 0; j < n; j++) {
          const key = bytes[pos++],
            width = bytes[pos++],
            type = bytes[pos++] & 31;
          if (
            !i &&
            (global === 20 || (global === 18 && [5, 6, 7, 8, 9, 22, 23].includes(key)) || key === 253)
          )
            fields.push({ key, width, offset: size, type });
          size += width;
        }
      }
      defs[slot] = { global, le, fields, size };
      continue;
    }
    const def = defs[slot];
    if (!def || pos + def.size > end) throw Error("Enregistrement FIT incomplet");
    const { le, fields, global } = def;
    const row = {};
    for (const { key, width, offset, type } of fields) {
      const at = pos + offset;
      if (width === 1 && (type === 2 || type === 0) && bytes[at] !== 255) row[key] = bytes[at];
      if (width === 2 && type === 4 && view.getUint16(at, le) !== 65535) row[key] = view.getUint16(at, le);
      if (width === 4 && type === 6 && view.getUint32(at, le) !== 0xffffffff)
        row[key] = view.getUint32(at, le);
      if (width === 4 && type === 5 && view.getInt32(at, le) !== 0x7fffffff) row[key] = view.getInt32(at, le);
    }
    pos += def.size;
    if (compressed && timestamp != null) timestamp += ((header & 31) - (timestamp & 31) + 32) % 32;
    else if (row[253] != null) timestamp = row[253];
    if (global === 18 && row[5] != null && row[5] !== 1) throw Error("Course à pied requise");
    if (global === 18 && row[5] === 1) {
      sessions++;
      session = row;
      if (row[6] === 3) metadata.discipline = "trail";
      else if ([2, 4].includes(row[6])) metadata.discipline = "road";
    }
    if (global !== 20 || (!compressed && row[253] == null)) continue;
    if (timed) {
      if (previous) {
        const dt = timestamp - previous.t;
        const speed = (row[73] ?? row[6]) / 1000;
        const progress = Number.isFinite(speed) ? speed : (row[5] - previous.d) / (100 * dt);
        if (dt > 0 && dt <= 5 && progress >= 0.2 && progress <= 11) moving += dt;
      }
      previous = { t: timestamp, d: row[5] };
    }
    yield {
      t: timestamp + 631065600,
      d: row[5] / 100,
      hr: row[3],
      cadence: row[4],
      z: (row[78] ?? row[2]) / 5 - 500,
      lat: (row[0] * 180) / 2 ** 31,
      lon: (row[1] * 180) / 2 ** 31,
    };
  }
  if (pos !== end) throw Error("FIT invalide");
  if (timed && sessions === 1) {
    const stats = finishStats(session[9] / 100, session[22], moving, session[7] / 1000);
    if (stats) {
      // Timer-off intervals can be smaller than total stationary time.
      const off = (session[7] - session[8]) / 1000;
      if (session[8] > 0 && off >= 600 && off <= stats.elapsed - stats.moving + 5)
        stats.timerOff = Math.round(off);
      metadata.finish = stats;
    }
  }
}

export function fitOuting(bytes, timed = false, detailed = false) {
  const metadata = {};
  const run = summarize(points(bytes, metadata, timed), timed, detailed);
  return run && { ...run, ...metadata };
}

// Local validation only. Keep the route geometry distinct from outcomes.
// A target file needs no heart-rate channel. Never export GPS or timestamps.
export function fitCourse(bytes) {
  const metadata = {};
  const profile = [];
  let day;
  for (const { d, z, t } of points(bytes, metadata, true)) {
    day ??= new Date(t * 1000).toISOString().slice(0, 10);
    if (!Number.isFinite(d) || !Number.isFinite(z)) continue;
    if (profile.length && d < profile.at(-1)[0] - 5) throw Error("Distance non monotone");
    if (!profile.length || d > profile.at(-1)[0]) profile.push([d, z]);
  }
  if (!metadata.finish || profile.length < 2) throw Error("Sortie incomplète");
  const distance = metadata.finish.m;
  if (profile[0][0] > 250 || Math.abs(profile.at(-1)[0] - distance) > 250) throw Error("Profil incomplet");
  const geometry = [];
  const n = Math.round(distance / 50);
  let i = 1;
  for (let k = 0; k <= n; k++) {
    const d = (distance * k) / n;
    while (i + 1 < profile.length && profile[i][0] < d) i++;
    const [x, a] = profile[i - 1],
      [y, b] = profile[i];
    if (y - x > 250) throw Error("Profil discontinu");
    geometry.push([d, a + (b - a) * Math.max(0, Math.min(1, (d - x) / (y - x)))]);
  }
  return { day, geometry, ...metadata };
}

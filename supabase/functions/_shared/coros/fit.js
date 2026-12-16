// Minimal FIT activity reader. Follow local message definitions, endianness,
// developer field sizes and compressed timestamps. Decode only record fields.
import { summarize } from "./segments.js";

function crc(bytes) {
  let value = 0;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xa001 : 0);
  }
  return value;
}

function* points(bytes, metadata) {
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
          if (!i && (global === 20 || (global === 18 && (key === 5 || key === 6)) || key === 253))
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
      if (row[6] === 3) metadata.discipline = "trail";
      else if ([2, 4].includes(row[6])) metadata.discipline = "road";
    }
    if (global !== 20 || (!compressed && row[253] == null)) continue;
    yield {
      t: timestamp + 631065600,
      d: row[5] / 100,
      hr: row[3],
      z: (row[78] ?? row[2]) / 5 - 500,
      lat: (row[0] * 180) / 2 ** 31,
      lon: (row[1] * 180) / 2 ** 31,
    };
  }
  if (pos !== end) throw Error("FIT invalide");
}

export function fitOuting(bytes) {
  if (bytes.length > 10_000_000) throw Error("Fichier trop volumineux");
  const metadata = {};
  const run = summarize(points(bytes, metadata));
  return run && { ...run, ...metadata };
}

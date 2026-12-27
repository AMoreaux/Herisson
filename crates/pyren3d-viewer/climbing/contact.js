import { contacts } from "./contact-data.js";

// +x right, +y into rock, +z up. For the sheet y = d(x,z) the outward
// direction is (∂d/∂x, -1, ∂d/∂z), also on overhangs.
function normal(x, y, z) {
  const scale = 1 / Math.hypot(x, y, z);
  return { x: x * scale, y: y * scale, z: z * scale };
}

function bytes(encoded) {
  const values = Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0));
  return new DataView(values.buffer);
}

const sections = new Map(Object.entries(contacts).map(([id, section]) => [id, {
  count: section.count, samples: bytes(section.samples),
  rock: section.rock && bytes(section.rock), extra: section.extra && bytes(section.extra),
}]));

// Simulated lips. Height of the outward normal, roughness and usable edge.
const lips = {
  bac: [1.65, .67, .92],
  reglette: [1.18, .43, .46],
  pince: [.64, .62, .55],
  plat: [.32, .36, .18],
};

// The catalogue is sorted by height, so use the stable id rather than the
// current index. Each 8-byte record is packed by cliff-contact.py record().
function sampleOffset(section, id) {
  if (!section || typeof id !== "string" || id.length < 2) return -1;
  const i = Number(id.slice(1));
  if (!Number.isInteger(i) || i < 0) return -1;
  if (id[0] === "p" && i < section.count) return i * 8;
  const secondary = (section.count + i) * 8;
  return id[0] === "s" && secondary < section.samples.byteLength ? secondary : -1;
}

export function surfaceAt(route, hold) {
  const section = sections.get(route.id);
  const offset = sampleOffset(section, hold.id);
  const [rise, roughness, ledge] = lips[hold.kind] ?? lips.plat;
  const x = -(hold.slope || 0) * rise;
  if (offset < 0) {
    const depth = hold.y ?? 0;
    return { normal: normal(x, -1, rise), roughness, ledge, measured: false, depth, localDepth: depth };
  }

  const { samples } = section;
  const n = normal(samples.getInt8(offset), samples.getInt8(offset + 1), samples.getInt8(offset + 2));
  const relief = samples.getUint8(offset + 3) / 255;
  const d = samples.getInt16(offset + 5, true);
  const localDepth = samples.getInt8(offset + 7) / 1000;
  if (route.id !== "elcap") {
    return { normal: n, roughness: relief, ledge: samples.getUint8(offset + 4) / 255,
      measured: true, depth: d / 1000, localDepth };
  }
  // El Capitan resolves the local wall plane, not individual lips.
  return { normal: normal(n.x + x, n.y, n.z + rise), roughness: .7 * roughness + .3 * relief,
    ledge, measured: false, depth: 600 + d / 100, localDepth };
}

const kinds = ["bac", "reglette", "pince", "plat"];

export function extraHolds(route) {
  const extra = sections.get(route.id)?.extra;
  const holds = [];
  if (!extra) return holds;
  for (let k = 0; k < extra.byteLength; k += 6) {
    holds.push({
      id: "s" + holds.length, x: extra.getInt8(k) / 100,
      z: extra.getUint16(k + 1, true) / 100, y: extra.getInt8(k + 3) / 1000,
      slope: extra.getInt8(k + 4) / 100, kind: kinds[extra.getUint8(k + 5)],
    });
  }
  return holds;
}

// Scan width 9 m, lower margin 1.2 m, 20 cells/m. Round off sub-nanometre
// noise at square boundaries. Packed rows start at the foot of the wall.
export function hasRock(route, x, z) {
  const rock = sections.get(route.id)?.rock;
  if (!rock) return true;
  const col = Math.floor(x * 20 + 90 + 1e-8);
  const row = Math.floor(z * 20 + 24 + 1e-8);
  const index = row * 180 + col;
  return col >= 0 && col < 180 && row >= 0 && index < rock.byteLength * 8 &&
    (rock.getUint8(index >> 3) & (128 >> (index & 7))) !== 0;
}

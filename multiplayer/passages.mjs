import { daylight } from "./daylight.mjs";
import { adventureTimeMs } from "../crates/pyren3d-viewer/adventure-time.js";
import { peaks, glaciers, relief } from "./terrain.mjs";

const month = new Intl.DateTimeFormat("en", { timeZone: "Europe/Madrid", month: "numeric" });
const snow = [2050, 2050, 2050, 2050, 2600, 2950, 3200, 3650, 3650, 2950, 2600, 2050];
const bounds = glaciers.map(([id, points]) => {
  const x = points.map((p) => p[0]),
    y = points.map((p) => p[1]);
  return {
    id,
    points,
    west: Math.min(...x),
    east: Math.max(...x),
    north: Math.max(...y),
    south: Math.min(...y),
  };
});
function inside(x, y, { west, east, north, south, points }) {
  if (x < west || x > east || y < south || y > north) return false;
  let hit = false,
    prev = points.at(-1);
  for (const p of points) {
    if (
      x >= Math.min(p[0], prev[0]) &&
      x <= Math.max(p[0], prev[0]) &&
      y >= Math.min(p[1], prev[1]) &&
      y <= Math.max(p[1], prev[1]) &&
      Math.abs((x - p[0]) * (prev[1] - p[1]) - (y - p[1]) * (prev[0] - p[0])) < 1e-8
    )
      return true;
    if (p[1] > y !== prev[1] > y && x < ((prev[0] - p[0]) * (y - p[1])) / (prev[1] - p[1]) + p[0]) hit = !hit;
    prev = p;
  }
  return hit;
}

export function gear(pack) {
  const stock = pack.stock ?? {};
  const carried = (re, slots) =>
    Object.entries(stock).some(([id, s]) => re.test(id) && s.carried === 1 && slots.includes(s.slot));
  return {
    harness: carried(/^baudrier(-club|-leger)?$/, ["worn"]),
    rope: carried(/^corde-(30|club|legere)$/, ["hand", "bag"]),
    ice:
      carried(/^(petzl-(irvis|vasak)-leverlock-fil|simond-(makalu-12-semi|makalu-12)-auto)$/, ["worn"]) &&
      carried(/^petzl-(gully-45-panne|summit-evo-52)$/, ["hand"]),
    lit:
      pack.light > 0 &&
      ["frontale-compacte", "frontale-endurance", "frontale-sprint"].some(
        (id) => stock[id]?.slot === "worn" && stock[id].charge > 0,
      ),
  };
}

// A verified result still needs the independent Rust replay of the route.
export function passage(a, b, equipment, now) {
  const scene = new Date(adventureTimeMs(now));
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.min(64, Math.ceil(length)));
  const stride = length / steps;
  let ice = false,
    technical = false,
    minimum = 1;
  let iceId = a.iceId ?? null,
    metresOnIce = a.metresOnIce ?? 0;
  for (let i = 0; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps,
      y = a.y + ((b.y - a.y) * i) / steps;
    const id = bounds.find((g) => inside(x, y, g))?.id ?? null;
    if (id === null || id !== iceId) metresOnIce = 0;
    iceId = id;
    if (id !== null) {
      ice = true;
      minimum = Math.max(minimum, 2);
      if (i > 0) metresOnIce += stride;
      if (metresOnIce > 350.000001 && minimum < 3) {
        const cell = Math.floor((x + 10000) / 50) + 400 * Math.floor((y + 10000) / 50);
        if (!Object.hasOwn(relief, cell)) throw Error("Missing ice cell");
        if (relief[cell] >= snow[Number(month.format(scene)) - 1]) minimum = 3;
      }
    }
    if (!i && length) continue;
    if (Math.hypot(x - 3119.69, y + 2879.35) <= 52) ice = true;
    if (
      [
        [3414.93, -3205.28, 80],
        [2072.36, -1507.22, 105],
        [3664.83, -3409.23, 35],
        [3330.23, -3286.82, 35],
        [3256.77, -3304.81, 35],
      ].some(([u, v, r]) => Math.hypot(x - u, y - v) <= r)
    ) {
      minimum = Math.max(minimum, 2);
      technical = true;
    }
  }
  const allowed =
    (!ice || !!equipment.ice) && ((!ice && !technical) || equipment.lit || daylight(scene));
  let crossed = null,
    summit = null,
    closest = Infinity;
  for (const [id, x, y, gate] of peaks) {
    const d = Math.hypot(b.x - x, b.y - y);
    if (d >= closest || d > Math.max(25, gate)) continue;
    closest = d;
    const zone = "sommet:node/" + id;
    crossed = !gate || Math.hypot(a.x - x, a.y - y) > gate || a.crossed === zone ? zone : null;
    summit = d <= 25 && crossed === zone && b.summit === zone ? zone : null;
  }
  return { minimum, allowed, summit, crossed, iceId, metresOnIce };
}

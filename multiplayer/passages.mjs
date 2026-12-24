import { peaks, glaciers } from "./terrain.mjs";

const month = new Intl.DateTimeFormat("en", { timeZone: "Europe/Madrid", month: "numeric" });
const snow = [2050, 2050, 2050, 2050, 2600, 2950, 3200, 3650, 3650, 2950, 2600, 2050];
const bounds = glaciers.map(([width, altitude, points]) => {
  const x = points.map((p) => p[0]),
    y = points.map((p) => p[1]);
  return {
    width,
    altitude,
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
  const scene = new Date(Date.UTC(2026, 5, 21) + 6 * (now - Date.UTC(2026, 11, 21)));
  const steps = Math.max(1, Math.min(64, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y))));
  let ice = false,
    technical = false,
    minimum = 1;
  for (let i = 1; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps,
      y = a.y + ((b.y - a.y) * i) / steps;
    for (const g of bounds)
      if (inside(x, y, g)) {
        minimum = Math.max(
          minimum,
          g.width > 350 && g.altitude >= snow[Number(month.format(scene)) - 1] ? 3 : 2,
        );
        ice = true;
      }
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
  const hour = scene.getUTCHours();
  const allowed =
    (!ice || equipment.ice) && ((!ice && !technical) || equipment.lit || (hour >= 4 && hour <= 21));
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
  return { minimum, allowed, summit, crossed };
}

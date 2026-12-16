// The reference comes from the full simulation with the selected intensity,
// equipment and weather. Historical tours contribute a separate finish estimate.
const effortKm = (r) => r.m / 1000 + r.up / 100;
const density = (r) => (1000 * r.up) / r.m;
const mountain = (r) => r.trail || density(r) >= 35;
const median3 = (values) => values.sort((a, b) => a - b)[1];
const validRoute = ({ m, up }) =>
  Number.isFinite(m) &&
  m >= 1000 &&
  m <= 350000 &&
  Number.isFinite(up) &&
  up >= 0 &&
  up <= Math.min(m, 30000);

export function predictFinish(history, { m, up, trail }, { moving, elapsed }) {
  const target = { m, up, trail };
  if (
    !validRoute(target) ||
    !Number.isFinite(moving) ||
    !Number.isFinite(elapsed) ||
    moving <= 0 ||
    elapsed < moving
  )
    return null;
  const near = history
    .filter(
      (r) =>
        validRoute(r) &&
        mountain(r) === mountain(target) &&
        Number.isFinite(r.moving) &&
        r.moving >= 60 &&
        r.moving <= 2 * moving &&
        r.moving >= moving / 2 &&
        Number.isFinite(r.elapsed) &&
        r.elapsed >= r.moving &&
        r.elapsed <= 172800,
    )
    .map((r) => ({
      r,
      gap: Math.abs(Math.log(effortKm(r) / effortKm(target))) + Math.abs(density(r) - density(target)) / 40,
    }))
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 3);
  if (near.length < 3 || near[2].gap >= 2.5) return null;
  // Bounded modelling assumptions. A distant third neighbour reduces the
  // correction. Give more weight to the simulation outside familiar terrain.
  const support = 1 - near[2].gap / 2.5;
  const habitual = median3(near.map(({ r }) => r.moving * (effortKm(target) / effortKm(r)) ** 1.06));
  const ratio = Math.max(0.65, Math.min(1.45, habitual / moving));
  const motion = moving * ratio ** (0.85 * support);
  const pauseRate = median3(near.map(({ r }) => Math.min(0.5, r.elapsed / r.moving - 1)));
  // Scheduled stops are already in the ghost. Never add them twice.
  const pauses = Math.max(elapsed - moving, motion * pauseRate * Math.sqrt(support));
  return { moving: motion, pauses, elapsed: motion + pauses, support };
}

// Volatile only. Copy a strict allowlist, including neither dates nor sensor data.
let cache;
export function finishHistory(scope) {
  if (cache?.scope !== scope) cache = undefined;
  return cache?.history;
}

export function setFinishHistory(scope, runs) {
  if (!Number.isInteger(scope) || !runs) {
    cache = undefined;
    return;
  }
  const history = runs
    .filter((r) => r.finish && r.tired !== "high")
    .map((r) => {
      const { m, up, moving, elapsed } = r.finish;
      return { m, up, moving, elapsed, trail: r.surface ? r.surface > 1 : r.discipline === "trail" };
    });
  cache = { scope, history };
}

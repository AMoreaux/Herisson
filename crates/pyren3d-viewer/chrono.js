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

// These are modelling assumptions, not proof of participation in an event.
// Only historical activities have a type. Never infer the target from its result.
export function longStops({ elapsed, moving, timerOff }) {
  const stopped = elapsed - moving;
  return (
    (timerOff >= 600 && stopped >= 595) || stopped >= 2700 || (stopped >= 900 && stopped >= 0.1 * elapsed)
  );
}

export function classifyOuting(run, profile) {
  const stops = run.finish && longStops(run.finish);
  if (run.kind === "race" || run.kind === "training") return { kind: run.kind, source: "strava", stops };
  const max = profile?.hr_max,
    rest = profile?.hr_rest;
  const hr = (run.segments ?? []).map((p) => p.hr).filter(Number.isFinite);
  const moving = run.finish?.moving;
  // Require sustained high effort and good coverage. A hard workout can
  // resemble a race, so an inferred race has less weight than a tag.
  if (!stops && max > rest && moving >= 1800 && hr.length * 180 >= 0.75 * moving) {
    const threshold = rest + (max - rest) * (moving >= 5400 ? 0.8 : 0.85);
    if (hr.filter((value) => value >= threshold).length >= 0.75 * hr.length)
      return { kind: "race", source: "effort", stops };
  }
  return { kind: "training", source: "default", stops };
}

export function finishRow(run, profile) {
  const { m, up, moving, elapsed } = run.finish;
  const { kind, source, stops } = classifyOuting(run, profile);
  return {
    m,
    up,
    moving,
    elapsed,
    trail: run.surface ? run.surface > 1 : run.discipline === "trail",
    race: run.intent ? run.intent === "race" : kind === "race",
    inferred: !run.intent && source === "effort",
    stops,
  };
}

// With fewer than three comparable runs, only a confirmed race of
// nearly identical distance and climb can inform a race-day estimate.
// Elapsed-only records cannot tell us how much time was spent stationary.
export function raceReference(history, target, elapsed) {
  if (!target.race || target.breaks || !validRoute(target) || !(elapsed > 0)) return null;
  const matches = history.filter((r) =>
    r.race && !r.inferred && validRoute(r) && mountain(r) === mountain(target) &&
    Number.isFinite(r.elapsed) && r.elapsed >= 600 && r.elapsed <= 172800 &&
    r.elapsed > elapsed * 0.5 && r.elapsed < elapsed * 2 &&
    Math.abs(r.m / target.m - 1) <= 0.05 &&
    Math.abs(r.up - target.up) <= Math.max(50, target.up * 0.1) &&
    (r.moving == null || (r.moving > 0 && r.moving <= r.elapsed && r.moving >= 0.8 * r.elapsed)));
  if (!matches.length) return null;
  const ratios = matches.map((r) => r.elapsed * (effortKm(target) / effortKm(r)) ** 1.06 / elapsed)
    .sort((a,b) => a-b);
  const mid = Math.floor(ratios.length / 2);
  const ratio = (ratios[mid] + ratios[(ratios.length-1) >> 1]) / 2;
  const close = matches.every((r) => Math.abs(r.m / target.m - 1) <= 0.01 &&
    Math.abs(r.up - target.up) <= Math.max(20, target.up * 0.02));
  const weight = close ? 0.75 : ratios.length === 1 ? 0.4 : 0.55;
  return { elapsed: elapsed * Math.min(1.5, Math.max(0.55, ratio)) ** weight, references: ratios.length };
}

export function predictFinish(history, { m, up, trail, race = false, breaks = false }, { moving, elapsed }) {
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
    .map((r) => {
      const stops = r.stops ?? longStops(r);
      const mismatch = !!r.race !== race;
      const gap =
        Math.abs(Math.log(effortKm(r) / effortKm(target))) + Math.abs(density(r) - density(target)) / 40;
      // Interruptions affect stop time only. Discarding an interrupted
      // training run can also discard good evidence about moving pace.
      return { r, stops, mismatch, gap: gap + (mismatch ? (r.inferred ? 0.35 : 0.7) : 0) };
    })
    .sort((a, b) => a.gap - b.gap)
    .slice(0, 3);
  if (near.length < 3 || near[2].gap >= 2.5)
    return raceReference(history, { ...target, race, breaks }, elapsed);
  // Bounded modelling assumptions. A distant third neighbour reduces the
  // correction. Give more weight to the simulation outside familiar terrain.
  const support = 1 - near[2].gap / 2.5;
  const habitual = median3(near.map(({ r }) => r.moving * (effortKm(target) / effortKm(r)) ** 1.06));
  const ratio = Math.max(0.65, Math.min(1.45, habitual / moving));
  const motion = moving * ratio ** (0.85 * support);
  const matched = near.filter((x) => x.stops === breaks);
  const rates = (matched.length ? matched : near)
    .map(({ r }) => Math.min(0.5, r.elapsed / r.moving - 1))
    .sort((a, b) => a - b);
  // When every analogue was interrupted, use the least interrupted one.
  // Never invent an extended break if there is no example of one.
  const pauseRate =
    !breaks && !matched.length
      ? Math.min(0.25, rates[0])
      : (rates[(rates.length - 1) >> 1] + rates[rates.length >> 1]) / 2;
  // Scheduled stops are already in the ghost. Never add them twice.
  const pauses = Math.max(elapsed - moving, motion * pauseRate * Math.sqrt(support));
  return {
    moving: motion,
    pauses,
    elapsed: motion + pauses,
    support,
    similarIntent: near.filter((x) => !x.mismatch).length,
    similarStops: matched.length,
  };
}

// Volatile only. Copy a strict allowlist, including neither dates nor sensor data.
let cache;
export function finishHistory(scope) {
  if (cache?.scope !== scope) cache = undefined;
  return cache?.history;
}

export function setFinishHistory(scope, runs, profile) {
  if (!Number.isInteger(scope) || !runs) {
    cache = undefined;
    return;
  }
  const history = runs.filter((r) => r.finish && r.tired !== "high").map((r) => finishRow(r, profile));
  cache = { scope, history };
}

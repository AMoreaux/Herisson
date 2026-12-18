// One conversion to the game's scale, shared by imports and detailed analysis.
// A score is neither a percentile nor an athlete's professional status.
import { population } from "./population.js";

export const ratingModel = 2;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const centre = (a) => {
  const b = [...a].sort((x, y) => x - y);
  return (b[(b.length - 1) >> 1] + b[b.length >> 1]) / 2;
};
const markers = [5, 25, 37, 50, 63, 75, 95];
const refs = population.reference;
const curves = {
  climb: refs.climb.q.map(Math.log),
  descent: refs.descent.q.map(Math.log),
  endurance: refs.endurance.q,
  altitude: refs.upper.q,
};

// Log-speed contrasts are centred within each course. Only the spread
// transfers to efficiency-corrected data, not a race's absolute pace.
export function contrastSignal(key, difference) {
  const q = curves[key];
  const x = difference + q[3];
  let i = q.findIndex((v) => v >= x);
  if (i < 0) i = q.length - 1;
  if (i === 0) i = 1;
  const f = (x - q[i - 1]) / (q[i] - q[i - 1]);
  return clamp((markers[i - 1] + f * (markers[i] - markers[i - 1]) - 50) / 50, -1, 1);
}

// The simulator has already corrected for grade, physiology and equipment.
// Preserve its residual units at the tails. Transfer the *shape* of the
// measured distribution separately above and below its median.
export function residualSignal(key, delta, limit) {
  const q = curves[key];
  const span = delta < 0 ? q[3] - q[0] : q[6] - q[3];
  return contrastSignal(key, (delta * span) / limit);
}

export function verticalSignal(key, speed) {
  return contrastSignal(key, Math.log(speed) - curves[key][3]);
}

// Use 12 complete seven-day bins ending on the reference day. Sparse or
// truncated histories are weak evidence. Long pauses cannot add distance.
// Volume is a bounded prior, never a measurement of fatigue resistance.
export function trainingVolume(rows, now) {
  const days = new Map();
  for (const { start, km } of rows) {
    if (!Number.isFinite(start) || !Number.isFinite(km) || km < 0.5 || km > 350 || start > now) continue;
    const age = Math.floor(now / 86400) - Math.floor(start / 86400);
    if (age < 0 || age >= 84) continue;
    days.set(age, Math.min(50, (days.get(age) ?? 0) + km));
  }
  const weeks = Array(12).fill(0);
  for (const [age, distance] of days) weeks[Math.floor(age / 7)] += distance;
  const active = weeks.filter((x) => x > 0).length;
  if (active < 3) return null;
  const km = weeks.reduce((a, b) => a + Math.min(b, 150), 0) / 12;
  // 26.5 km/week recreational cohort, ~61 km/week UTMB build.
  // Limit leverage of sparse training logs and of isolated peak weeks.
  const signal = (clamp((km - 26.5) / (61 - 26.5), -1, 1) * active) / 12;
  return { km, active, signal };
}

export function rate(key, values, partial = false, volume = null) {
  if (
    ![
      "climb",
      "descent",
      "endurance",
      "altitude",
      "technique",
      "heat",
      "poles",
      "recovery",
      "digestion",
    ].includes(key)
  )
    throw Error("Unknown aptitude");
  const signals = values.filter(Number.isFinite).map((v) => clamp(v, -1, 1));
  const n = signals.length;
  const prior = key === "endurance" && volume ? 8 * volume.signal : 0;
  if (n < 3) {
    if (key !== "endurance" || !volume) return null;
    return { score: Math.round(50 + prior), margin: 25, partial: true };
  }
  const median = centre(signals);
  const scatter = centre(signals.map((v) => Math.abs(v - median)));
  const weight = (n / (n + 3)) * Math.max(0.35, 1 - scatter) * (partial ? 0.65 : 1);
  const score = Math.round(
    clamp(50 + 50 * median * weight * (key === "recovery" ? 0.75 : 1) + prior * (1 - weight), 0, 100),
  );
  const margin = Math.ceil(clamp((25 + 60 * scatter) / Math.sqrt(n) + (partial ? 6 : 0), 4, 35));
  return { score, margin, partial };
}

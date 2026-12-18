// Fixed-duration, non-overlapping windows. Keep only the centre fix for local
// map matching. No stream, course ID, raw track or account detail in the reply.
const valid = (x, min, max) => Number.isFinite(x) && x >= min && x <= max;
const round = (x, factor) => Math.round(x * factor) / factor;

// Full-session totals, independent of which HR windows are usable.
export function finishStats(m, up, moving, elapsed) {
  if (
    !valid(m, 1000, 350000) ||
    !valid(up, 0, 30000) ||
    !valid(elapsed, 60, 172800) ||
    !valid(moving, 60, elapsed + 5) ||
    m / moving > 11 ||
    up > m
  )
    return null;
  return {
    m: Math.round(m),
    up: Math.round(up),
    moving: Math.round(Math.min(moving, elapsed)),
    elapsed: Math.round(elapsed),
  };
}

// Ten-second observations around a sustained transition to easy movement.
// Ignore gaps, GPS jumps and renewed effort. This is active recovery, not
// a laboratory test. Return no timestamps or raw samples for these events.
function recoveryTracker() {
  const events = [];
  let anchor,
    fast = 0,
    attempt;
  function record(p) {
    if (
      !valid(p.hr, 40, 235) ||
      !valid(p.d, 0, 500000) ||
      !Number.isFinite(p.t) ||
      (anchor && (p.t <= anchor.t || p.t - anchor.t > 16 || p.d < anchor.d))
    ) {
      anchor = attempt = null;
      fast = 0;
      return;
    }
    if (!anchor) {
      anchor = p;
      return;
    }
    const dt = p.t - anchor.t;
    if (dt < 10) return;
    const speed = (p.d - anchor.d) / dt;
    if (!attempt && fast >= 50 && speed < 1.4 && anchor.hr >= 100) {
      attempt = { start: anchor.t, peak: anchor.hr, drops: [] };
    }
    if (attempt) {
      const elapsed = p.t - attempt.start;
      const target = [30, 60, 120][attempt.drops.length];
      if (speed > 1.6 || p.hr > attempt.peak + 8 || elapsed > target + 9) {
        attempt = null;
      } else if (elapsed >= target - 6) {
        attempt.drops.push(attempt.peak - p.hr);
        if (target === 60 && events.length < 24) events.push({ peak: attempt.peak, drops: attempt.drops });
        if (target === 120) attempt = null;
      }
    }
    fast = speed >= 2 && speed <= 9 && p.moving !== false ? fast + dt : 0;
    anchor = p;
  }
  return { record, events };
}

export function summarize(points, finish = false, detailed = false) {
  const recovery = detailed && recoveryTracker();
  let last,
    moving = 0,
    offset = 0,
    cadence = 0,
    cadenceTime = 0;
  const segments = [];
  let first,
    previous,
    count = 0,
    hr = 0,
    high,
    fix,
    lastHr,
    lastFix;
  for (const p of points) {
    // Drain long files to read the final session record, without adding windows.
    if (segments.length >= 480) continue;
    if (detailed) {
      recovery.record(p);
      const step = last && p.t - last.t;
      const speed = last && (p.d - last.d) / step;
      if (step > 0 && step <= 15 && p.moving !== false && speed >= 0.2 && speed <= 11) moving += step;
      last = p;
    }
    if (
      !valid(p.t, 946684800, Date.now() / 1000 + 300) ||
      !valid(p.d, 0, 500000) ||
      !valid(p.z, -500, 7000) ||
      !valid(p.hr, 40, 235) ||
      p.moving === false
    ) {
      previous = null;
      continue;
    }
    const dt = previous && p.t - previous.t;
    if (!dt || dt < 0 || dt > 15 || p.d <= previous.d || p.d - previous.d > 11 * dt) {
      first = p;
      offset = moving;
      cadence = cadenceTime = 0;
      count = hr = 0;
      high = fix = lastHr = lastFix = null;
      previous = p;
      continue;
    }
    if (detailed && valid(p.cadence, 30, 240)) {
      cadence += p.cadence * dt;
      cadenceTime += dt;
    }
    const elapsed = p.t - first.t;
    if (valid(p.lat, -90, 90) && valid(p.lon, -180, 180) && (p.lat || p.lon)) {
      // Outside the bundled trail network only the coarse weather cell is needed.
      const scale = p.lat >= 42.57 && p.lat <= 42.75 && p.lon >= 0.5 && p.lon <= 0.73 ? 100000 : 10;
      lastFix = [round(p.lat, scale), round(p.lon, scale)];
      if (elapsed < 100) fix = lastFix;
    }
    if (elapsed < 120) {
      if (elapsed >= 55 && !high) high = p;
      lastHr = p;
    }
    // Average only after the initial HR response has settled.
    if (elapsed > 45) {
      hr += p.hr * dt;
      count += dt;
    }
    previous = p;
    if (elapsed < 180) continue;
    const distance = p.d - first.d;
    const speed = distance / elapsed;
    const grade = (p.z - first.z) / distance;
    if (valid(speed, 0.45, 7) && Math.abs(grade) <= 0.4 && high && lastHr) {
      const fast = (lastHr.d - high.d) / (lastHr.t - high.t);
      const slow = (p.d - lastHr.d) / (p.t - lastHr.t);
      const easing = fast > 1 && slow < fast * 0.7 && p.t - lastHr.t <= 75;
      const segment = {
        t: Math.round(first.t),
        speed: round(speed, 100),
        grade: round(grade, 1000),
        z: Math.round((p.z + first.z) / 2),
        hr: Math.round(hr / count),
        fix: fix ?? lastFix,
      };
      if (
        valid(first.lat, -90, 90) &&
        valid(first.lon, -180, 180) &&
        valid(p.lat, -90, 90) &&
        valid(p.lon, -180, 180)
      ) {
        const east = (p.lon - first.lon) * Math.cos((first.lat * Math.PI) / 180);
        const north = p.lat - first.lat;
        if (Math.hypot(east, north) > 0.0004) segment.heading = Math.atan2(east, north);
      }
      if (detailed) {
        segment.active = Math.round(offset);
        if (cadenceTime >= 120) segment.cadence = round(cadence / cadenceTime, 10);
      }
      if (easing) {
        segment.drop = Math.round(lastHr.hr - p.hr);
        segment.peak = lastHr.hr;
      }
      segments.push(segment);
    }
    first = p;
    offset = moving;
    cadence = cadenceTime = 0;
    count = hr = 0;
    high = fix = lastHr = lastFix = null;
    if (segments.length >= 480 && !finish) break;
  }
  if (segments.length < 3) return null;
  return { start: segments[0].t, segments, ...(detailed ? { recovery: recovery.events } : {}) };
}

export function* stravaPoints(streams, start) {
  const values = (key) => streams?.[key]?.data ?? [];
  const [time, d, z, hr, gps, moving] = ["time", "distance", "altitude", "heartrate", "latlng", "moving"].map(
    values,
  );
  if (!Array.isArray(time) || [d, z, hr].some((a) => a.length !== time.length)) return;
  for (let i = 0; i < Math.min(time.length, 172800); i++) {
    if (!Number.isFinite(time[i])) continue;
    yield {
      t: start + time[i],
      d: d[i],
      z: z[i],
      hr: hr[i],
      cadence: streams.cadence?.data?.[i],
      lat: gps[i]?.[0],
      lon: gps[i]?.[1],
      moving: moving[i],
    };
  }
}

// Spread the request budget over the season instead of taking only the latest week.
export function spread(rows, limit = 18) {
  if (rows.length <= limit) return rows;
  if (limit === 1) return [rows[0]];
  return Array.from({ length: limit }, (_, i) => rows[Math.round((i * (rows.length - 1)) / (limit - 1))]);
}

// Reserve half of the budget for each sport when possible. A sparse
// discipline gives back unused slots. Both samples span the full history.
export function balanced(rows, limit) {
  const trails = rows.filter((r) => r.discipline === "trail");
  const roads = rows.filter((r) => r.discipline !== "trail");
  const n = Math.min(trails.length, Math.max(Math.floor(limit / 2), limit - roads.length));
  const a = spread(trails, n),
    b = spread(roads, limit - n);
  // Interleave to preserve representation if a provider times out.
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]].filter(Boolean)).flat();
}

// Input lists are newest first. Protect recent load, long runs and both
// disciplines without charging a second request for the same recording.
export function trainingSample(rows, limit = 60) {
  if (rows.length <= limit) return balanced(rows, limit);
  const recent = rows.slice(0, 18);
  const rest = rows.slice(18);
  const long = balanced(
    [...rest]
      .filter((r) => r.minutes >= 90)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 18),
    18,
  );
  return [
    ...recent,
    ...long,
    ...balanced(
      rest.filter((r) => !long.includes(r)),
      limit - recent.length - long.length,
    ),
  ];
}

export async function collectDetails(
  rows,
  load,
  signal,
  extended = false,
  detailed = false,
  limit = 60,
  deadline = Infinity,
) {
  const outings = [];
  let failed = 0,
    limited = false;
  const sample = detailed ? trainingSample(rows, limit) : balanced(rows, extended ? 36 : 18);
  const batchSize = extended ? 3 : 2;
  for (let i = 0; i < sample.length; i += batchSize) {
    signal.throwIfAborted();
    if (Date.now() >= deadline || limited) break;
    const batch = await Promise.allSettled(
      sample.slice(i, i + batchSize).map(async (row) => {
        const run = await load(row);
        return run && { ...run, discipline: row.discipline };
      }),
    );
    for (const result of batch) {
      if (result.status === "rejected") {
        if ([401, 403].includes(result.reason?.status)) throw result.reason;
        if (result.reason?.status === 429) limited = true;
      }
      if (result.value) outings.push(result.value);
      else failed++;
    }
  }
  signal.throwIfAborted();
  const skipped = sample.length - outings.length - failed;
  return { outings, failed, count: sample.length, ...(limited || skipped ? { limited, skipped } : {}) };
}

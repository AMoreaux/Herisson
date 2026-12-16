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

export function summarize(points, finish = false) {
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
      count = hr = 0;
      high = fix = lastHr = lastFix = null;
      previous = p;
      continue;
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
      if (easing) {
        segment.drop = Math.round(lastHr.hr - p.hr);
        segment.peak = lastHr.hr;
      }
      segments.push(segment);
    }
    first = p;
    count = hr = 0;
    high = fix = lastHr = lastFix = null;
    if (segments.length >= 480 && !finish) break;
  }
  if (segments.length < 3) return null;
  return { start: segments[0].t, segments };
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

export async function collectDetails(rows, load, signal, extended = false) {
  const outings = [];
  let failed = 0;
  const sample = balanced(rows, extended ? 36 : 18);
  const batchSize = extended ? 3 : 2;
  for (let i = 0; i < sample.length; i += batchSize) {
    signal.throwIfAborted();
    const batch = await Promise.allSettled(
      sample.slice(i, i + batchSize).map(async (row) => {
        const run = await load(row);
        return run && { ...run, discipline: row.discipline };
      }),
    );
    for (const result of batch) {
      if (result.status === "rejected" && [401, 403, 429].includes(result.reason?.status))
        throw result.reason;
      if (result.value) outings.push(result.value);
      else failed++;
    }
  }
  return { outings, failed, count: sample.length };
}

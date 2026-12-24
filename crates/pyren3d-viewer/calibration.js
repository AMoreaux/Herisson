import { assetUrl } from "./public-assets.js";
import { rate, residualSignal, trainingVolume } from "../../supabase/functions/_shared/coros/ratings.js";
// The map stays on the device. Match a GPS fix to an OSM segment, not a vertex.
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const median = (a) => {
  const b = [...a].sort((x, y) => x - y);
  return (b[(b.length - 1) >> 1] + b[b.length >> 1]) / 2;
};
export function terrainIndex(collection) {
  const cells = new Map();
  const cell = (x, y) => Math.floor(x / 60) + "," + Math.floor(y / 60);
  for (const { properties: p, geometry: g } of collection.features) {
    if (g.type !== "LineString") continue;
    const factor =
      {
        hiking: 1.05,
        mountain_hiking: 1.18,
        demanding_mountain_hiking: 1.35,
        alpine_hiking: 1.5,
        demanding_alpine_hiking: 1.6,
        difficult_alpine_hiking: 1.7,
      }[p.sac_scale] ??
      (["residential", "living_street", "service", "unclassified", "cycleway"].includes(p.highway)
        ? 1
        : null);
    if (!factor) continue;
    const pts = g.coordinates.map(([lon, lat]) => [lon * 82000, lat * 111000]);
    for (let i = 1; i < pts.length; i++) {
      const [x, y] = pts[i - 1],
        dx = pts[i][0] - x,
        dy = pts[i][1] - y;
      const len = dx * dx + dy * dy;
      if (!len) continue;
      const n = Math.ceil(Math.sqrt(len) / 30);
      for (let k = 0; k <= n; k++) {
        const id = cell(x + (dx * k) / n, y + (dy * k) / n);
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push({ x, y, dx, dy, len, factor });
      }
    }
  }
  return ([lat, lon]) => {
    const x = lon * 82000,
      y = lat * 111000;
    let distance = 20 ** 2,
      terrain = null;
    for (const i of [-60, 0, 60])
      for (const j of [-60, 0, 60]) {
        for (const line of cells.get(cell(x + i, y + j)) ?? []) {
          const { dx, dy, len, factor } = line;
          const u = x - line.x,
            v = y - line.y,
            t = clamp((u * dx + v * dy) / len, 0, 1);
          const d = (u - dx * t) ** 2 + (v - dy * t) ** 2;
          if (d < distance) {
            distance = d;
            terrain = factor;
          }
        }
      }
    return terrain;
  };
}

const day = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);
export async function weatherFor(run, signal, request = fetch) {
  const points = run.segments.filter((s) => s.fix);
  if (!points.length) return;
  const [lat, lon] = points[points.length >> 1].fix;
  const keys = [
    "temperature_2m",
    "relative_humidity_2m",
    "wind_speed_10m",
    "precipitation",
    "shortwave_radiation",
    "wind_direction_10m",
  ];
  const query = new URLSearchParams({
    latitude: lat.toFixed(1),
    longitude: lon.toFixed(1),
    start_date: day(points[0].t),
    end_date: day(points.at(-1).t + 180),
    hourly: keys.join(","),
    wind_speed_unit: "ms",
    timeformat: "unixtime",
  });
  const result = await request("https://historical-forecast-api.open-meteo.com/v1/forecast?" + query, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  if (!result.ok) return;
  const { hourly, elevation } = await result.json();
  if (!Number.isFinite(elevation)) return;
  for (const p of points) {
    if (Math.abs(lat - p.fix[0]) > 0.15 || Math.abs(lon - p.fix[1]) > 0.2) continue;
    const i = hourly.time.indexOf(Math.floor((p.t + 90) / 3600) * 3600);
    const [temp, rh, wind, rain, sun, direction] = keys.map((k) => hourly[k]?.[i]);
    if (i < 0 || ![temp, rh, wind, rain, sun].every(Number.isFinite)) continue;
    const alignment =
      Number.isFinite(p.heading) && Number.isFinite(direction)
        ? Math.cos(p.heading - (direction * Math.PI) / 180)
        : null;
    p.weather = { temp: temp - 0.0065 * (p.z - elevation), rh, wind, rain, sun, alignment };
  }
}

// Overlapping recordings from two services must not count as separate evidence.
export function distinctOutings(rows, now = Date.now() / 1000) {
  const runs = [];
  for (const r of rows
    .filter((r) => r && r.start >= now - 365 * 86400 && r.start <= now)
    .sort((a, b) => b.segments.length - a.segments.length)) {
    const duplicate = runs.find(
      (other) => other.start < r.segments.at(-1).t + 180 && r.start < other.segments.at(-1).t + 180,
    );
    if (!duplicate) {
      runs.push({ ...r });
      continue;
    }
    // Keep the richer segment stream. Transfer labels and watch timing only
    // between matching recordings, never from a partially overlapping run.
    if (
      duplicate.finish &&
      r.finish &&
      Math.abs(duplicate.start - r.start) <= 300 &&
      Math.abs(duplicate.finish.m - r.finish.m) <= r.finish.m * 0.05 &&
      Math.abs(duplicate.finish.elapsed - r.finish.elapsed) <= 300
    ) {
      if ((r.recovery?.length ?? 0) > (duplicate.recovery?.length ?? 0)) duplicate.recovery = r.recovery;
      if (r.kind && !duplicate.kind) duplicate.kind = r.kind;
      if (r.source === "COROS" || r.source === "FIT") duplicate.finish = r.finish;
    }
  }
  return runs.sort((a, b) => a.start - b.start);
}

// Only the nominal 180 s windows already returned for calibration. Do not
// extrapolate across gaps or assume the route ended at its starting point.
export function downhillDays(outings, now = Date.now() / 1000) {
  const sums = new Map();
  const runs = distinctOutings(
    outings.filter((r) => r?.segments?.length),
    now,
  );
  for (const { segments } of runs) {
    let end = -Infinity;
    for (const { t, grade, speed } of [...segments].sort((a, b) => a.t - b.t)) {
      if (![t, grade, speed].every(Number.isFinite) || t < end || t + 180 > now) continue;
      if (speed < 0.45 || speed > 7 || grade < -0.4 || grade > -0.02) continue;
      const loss = -grade * speed * 180;
      const age = Math.floor((now - t - 180) / 86400);
      if (age >= 84 || loss < 8) continue;
      end = t + 180;
      const row = sums.get(age) ?? [age, 0, 0];
      row[1] += loss;
      if (grade <= -0.1) row[2] += loss;
      sums.set(age, row);
    }
  }
  return [...sums.values()]
    .filter(([, loss]) => loss <= 30000)
    .map((row) => row.map(Math.round))
    .sort((a, b) => a[0] - b[0]);
}

export async function enrich(runs, signal, report, weather = true) {
  let locate;
  try {
    const res = await fetch(assetUrl("assets/trails.geojson"), { signal });
    if (res.ok) locate = terrainIndex(await res.json());
  } catch {
    signal.throwIfAborted();
  }
  for (let i = 0; i < runs.length; i += 3) {
    signal.throwIfAborted();
    report(i + 1, runs.length);
    await Promise.all(
      runs.slice(i, i + 3).map(async (run) => {
        try {
          if (weather) await weatherFor(run, signal);
        } catch {
          signal.throwIfAborted();
        }
        for (const p of run.segments) {
          p.map = p.fix && locate ? locate(p.fix) : null;
          delete p.fix;
          delete p.heading;
        }
      }),
    );
  }
}

// A sports watch samples time unevenly. Missing HR must not turn the
// fourth hour into the first. On older connectors, gaps remain unknown.
function effortTime(segment, index) {
  return Number.isFinite(segment.active) && segment.active >= 0 ? segment.active : index * 180;
}

// A day, not a file, has one vote. The band is a sensitivity range, not a
// clinical confidence interval. It widens with sparse or inconsistent data.
function daily(rows) {
  const groups = new Map();
  for (const { run, delta } of rows) {
    const key = day(run.start);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(delta);
  }
  return [...groups.values()].map(median);
}

function recoverySignal(run, base) {
  if (!Array.isArray(run.recovery)) return null;
  const measures = [];
  for (const { peak, drops } of run.recovery) {
    const effort = (peak - base.rest) / (base.max - base.rest);
    if (
      !Number.isFinite(effort) ||
      effort < 0.65 ||
      effort > 1.03 ||
      !Array.isArray(drops) ||
      drops.length < 2 ||
      !drops.every((d) => Number.isFinite(d) && d >= -5 && d <= 90 && peak - d >= base.rest)
    )
      continue;
    // Normalise by available recovery, not by a fixed number of beats.
    const expected = [0.11, 0.21, 0.32];
    const signal = drops.slice(0, 3).map((d, i) => (d / (peak - base.rest) - expected[i]) / 0.18);
    measures.push(median(signal));
  }
  return measures.length ? { delta: median(measures), n: measures.length } : null;
}

// Observed running load only. A missing day is not proof of rest.
// All inputs must precede the target. No finish time, course ID or GPS leaves here.
export function formOfDay(outings, profile, wellness = {}, now = Date.now() / 1000) {
  const reserve = profile?.hr_max - profile?.hr_rest;
  let recent = 0,
    usual = 0;
  const dates = new Set();
  for (const run of distinctOutings(outings, now)) {
    if (!(reserve >= 30)) break;
    for (const s of run.segments) {
      const age = (now - s.t - 180) / 86400;
      const effort = (s.hr - profile.hr_rest) / reserve;
      if (!(age >= 0 && age < 28 && effort >= 0.25 && effort <= 1.05)) continue;
      const load = 3 * effort ** 2;
      if (age < 3) recent += load * Math.exp(-age / 2);
      else {
        usual += load;
        dates.add(day(s.t));
      }
    }
  }
  const sources = {};
  if (recent > 0) {
    const typical = dates.size >= 5 ? (usual / 25) * 1.55 : 35;
    sources.load = Math.round(65 * clamp((recent - typical) / 95, 0, 1));
  }
  if (Number.isFinite(wellness.sleepMin) && wellness.sleepMin >= 60 && wellness.sleepMin <= 960) {
    const typical = Number.isFinite(wellness.usualMin) ? clamp(wellness.usualMin, 360, 540) : 450;
    sources.sleep = Math.round(60 * clamp((typical - wellness.sleepMin - 30) / 210, 0, 1));
  }
  if (Number.isFinite(wellness.recovery) && wellness.recovery >= 0 && wellness.recovery <= 100)
    sources.recovery = Math.round(75 * clamp((85 - wellness.recovery) / 80, 0, 1));
  if (!Object.keys(sources).length) return null;
  // EvoLab and recent training partly measure the same fatigue.
  const burden = Math.max(sources.load ?? 0, sources.recovery ?? 0);
  const fatigue = Math.round(burden + (1 - burden / 100) * (sources.sleep ?? 0));
  return { fatigue, sources, expires: Math.floor((now + 43200) * 1000) };
}

export const skills = {
  climb: ["Montée", "Vitesse à FC comparable sur des pentes de 7 à 35 %."],
  descent: ["Descente", "Vitesse à FC comparable sur des descentes de 6 à 30 %."],
  endurance: [
    "Endurance",
    "Rendement à effort comparable après 90 min, 4 h et 8 h, comparé aux minutes 5 à 45.",
  ],
  technique: ["Technique", "Écart entre portions techniques et roulantes de pente et d’effort voisins."],
  heat: ["Chaleur", "Rendement à partir de 24 °C ressentis comparé à des conditions tempérées."],
  altitude: ["Altitude", "Rendement au-dessus de 1 800 m comparé à moins de 1 200 m."],
  recovery: [
    "Récupération",
    "Baisse de FC en récupération après un effort soutenu, à 30, 60 et si possible 120 s. Les anciens enregistrements utilisent environ 60 s.",
  ],
  poles: ["Bâtons", "Écart en montée entre sorties déclarées avec et sans bâtons."],
  digestion: ["Digestion", "Tolérance déclarée selon les glucides pris par heure sur au moins 90 min."],
};

function estimate(values, key, validation, volume) {
  const n = values.length;
  const dates = values.map((v) => day(v.run.start));
  const sources = [...new Set(values.map((v) => v.run.source))];
  const distinct = new Set(dates).size;
  if (distinct < 3) return { n, dates, confidence: "Insuffisant" };
  const signals = daily(values);
  const centre = median(signals);
  const spread = median(signals.map((v) => Math.abs(v - centre)));
  const partial = values.filter((v) => v.partial).length > n / 2;
  const { score, margin } = rate(key, signals, partial, volume);
  const range = [Math.max(0, score - margin), Math.min(100, score + margin)];
  const held = daily(validation);
  const check = held.length ? median(held.map((v) => Math.abs(v - centre))) : null;
  let confidence = "Faible";
  if (distinct >= 5 && spread < 0.55 && check !== null && check < 0.6) confidence = "Moyenne";
  if (
    distinct >= 10 &&
    spread < 0.28 &&
    held.length >= 2 &&
    check < 0.35 &&
    ["climb", "descent", "endurance"].includes(key)
  )
    confidence = "Élevée";
  if (partial) confidence = "Faible";
  return { score, range, n, dates, sources, confidence, checked: held.length };
}

function evidence(runs, controls, residualOnly = false) {
  const rows = Object.fromEntries(Object.keys(skills).map((k) => [k, []]));
  for (const run of runs) {
    const samples = run.samples;
    if (run.tired === "high") continue;
    const add = (key, delta, partial = false) => {
      if (Number.isFinite(delta)) rows[key].push({ run, delta: clamp(delta, -1, 1), partial });
    };
    for (const [key, sign] of [
      ["climb", 1],
      ["descent", -1],
    ]) {
      const slopes = samples.filter(
        (p) =>
          sign * p.grade >= (sign === 1 ? 0.07 : 0.06) &&
          sign * p.grade <= (sign === 1 ? 0.35 : 0.3) &&
          p.elapsed < 5400 &&
          p.terrain < 1.3,
      );
      if (slopes.length >= 2)
        add(key, residualSignal(key, median(slopes.map((p) => p.error)), 0.16), !slopes.some((p) => p.weather && p.known));
    }
    const drops = run.drops;
    if (run.rebound) add("recovery", run.rebound.delta, run.rebound.n < 2);
    else if (drops.length) add("recovery", (median(drops) - 0.16) / 0.12, true);
    if (run.duration >= 5400 && run.carbs >= 20 && run.carbs <= 150 && run.gut) {
      const tolerance = { ok: 1, mild: 0, severe: -1 }[run.gut];
      add("digestion", tolerance + clamp((run.carbs - 60) / 80, -0.5, 0.5), true);
    }
    // Compare matched windows only. Control runs always belong to training,
    // except early/late comparisons which stay inside a single outing.
    function contrast(key, exposed, baseline, scale, pool = controls) {
      const diffs = [];
      const stages = [[], [], []];
      const targets = samples.filter(exposed);
      if (targets.length < 2) return;
      const refs = pool.filter(baseline);
      if (refs.length < 2) return;
      // Restrict cross-run searches to the three adjacent 45-minute bins.
      const bins = new Map();
      for (const q of refs) {
        const bin = Math.floor(q.elapsed / 2700);
        if (!bins.has(bin)) bins.set(bin, []);
        bins.get(bin).push(q);
      }
      const days = new Set();
      for (const p of targets) {
        const bin = Math.floor(p.elapsed / 2700);
        const nearby = key === "endurance" ? refs : [bin - 1, bin, bin + 1].flatMap((k) => bins.get(k) ?? []);
        const matches = nearby.filter(
          (q) =>
            (key === "technique" || q.kind === p.kind) &&
            Math.abs(q.grade - p.grade) < 0.04 &&
            Math.abs(q.effort - p.effort) < 0.1 &&
            (key === "technique" || Math.abs(q.terrain - p.terrain) < 0.15) &&
            (key === "altitude" || Math.abs(q.z - p.z) < 450) &&
            (key === "heat" ||
              (q.apparent == null && p.apparent == null) ||
              (q.apparent != null && p.apparent != null && Math.abs(q.apparent - p.apparent) < 8)) &&
            (key === "endurance" || Math.abs(q.elapsed - p.elapsed) < 2700),
        );
        // Long outings should not outweigh several shorter control runs.
        const byDay = new Map();
        for (const q of matches) {
          if (!byDay.has(q.day)) byDay.set(q.day, []);
          byDay.get(q.day).push(q.error);
          days.add(q.day);
        }
        if (!byDay.size || (key === "endurance" && matches.length < 2)) continue;
        const diff = p.error - median([...byDay.values()].map(median));
        if (key === "endurance") {
          const stage = p.elapsed >= 28800 ? 2 : p.elapsed >= 14400 ? 1 : 0;
          // Time-matched controls already include the athlete’s cardiac
          // response through the engine. A normal drift is not a zero score.
          const hours = p.elapsed / 3600;
          const allowance = Math.min(0.16, 0.025 * (hours - 0.75));
          const cadence = matches.filter((q) => q.cadence > 0).map((q) => q.cadence);
          // Exclude changes of gait or cadence units. Never reward a cadence.
          if (p.cadence && cadence.length && Math.abs(Math.log(p.cadence / median(cadence))) > 0.3) continue;
          stages[stage].push(residualSignal(key, diff + allowance, (scale + 0.04 * stage) / 0.65));
        } else diffs.push(diff);
      }
      if (key === "endurance") {
        const observed = stages.filter((v) => v.length >= 3);
        if (observed.length)
          add(
            key,
            median(observed.map(median)),
            (stages[1].length < 3 && stages[2].length < 3) || !samples.some((p) => p.weather && p.known),
          );
        return;
      }
      if (days.size < 3) return;
      if (diffs.length >= 2)
        add(key, key === "altitude" ? residualSignal(key, median(diffs), scale) : median(diffs) / scale, !samples.some((p) => p.weather && p.known) || key === "poles");
    }
    contrast(
      "endurance",
      (p) => p.elapsed >= 5400,
      (p) => p.elapsed >= 300 && p.elapsed <= 2700,
      0.14,
      samples,
    );
    if (residualOnly) continue;
    contrast(
      "technique",
      (p) => p.terrain >= 1.3,
      (p) => p.known && p.terrain <= 1.1,
      0.12,
    );
    contrast(
      "altitude",
      (p) => p.z >= 1800,
      (p) => p.z < 1200,
      0.1,
    );
    contrast(
      "heat",
      (p) => p.apparent >= 24,
      (p) => p.apparent != null && p.apparent > 5 && p.apparent < 19,
      0.09,
    );
    if (run.poles === "yes")
      contrast(
        "poles",
        (p) => p.grade >= 0.1,
        (p) => p.poles === "no" && p.grade >= 0.1,
        0.08,
      );
  }
  return rows;
}

// A sport label is a fallback, not proof of surface. The runner can
// correct it, and an identified road inside a trail run stays a road.
function discipline(run, segment) {
  const terrain = run.surface || segment.map;
  if (terrain) return terrain > 1 ? "trail" : "road";
  return ["trail", "road"].includes(run.discipline) ? run.discipline : null;
}

// Use early, steady observations so late fatigue remains an independent
// signal. Each day has one vote, regardless of distance or split recordings.
function fitEfficiency(train, kind) {
  const days = new Map();
  for (const run of train) {
    const early = run.samples.filter((p) => p.kind === kind && p.elapsed < 5400);
    const steady = early.filter(
      (p) =>
        Math.abs(p.grade) < 0.06 && p.terrain < 1.3 && p.z < 1800 && (p.apparent == null || p.apparent < 24),
    );
    const points = steady.length >= 3 ? steady : early;
    if (points.length < 3) continue;
    const date = day(run.start);
    if (!days.has(date)) days.set(date, []);
    days.get(date).push(median(points.map((p) => p.error)));
  }
  const n = days.size;
  if (n < 3) return { n };
  const centre = median([...days.values()].map(median));
  // Shrink towards one with two neutral days, then bound the correction.
  const factor = Math.round(1000 * clamp(Math.exp((centre * n) / (n + 2)), 0.65, 1.2)) / 1000;
  return { n, factor };
}

// replay is the actual game engine. Never include a date or position in its input.
export function calibrate(runs, replay) {
  const windows = runs.flatMap((r) =>
    r.segments.map((p, j) => ({
      z: p.z,
      hr: p.hr,
      grade: p.grade,
      weather: p.weather,
      terrain: r.surface || p.map || 1,
      elapsed: effortTime(p, j),
    })),
  );
  const base = replay(windows, {});
  if (!base) throw Error("Complète la physiologie de ta fiche avant le calcul.");
  let i = 0;
  for (const run of runs) {
    run.samples = [];
    const date = day(run.start);
    run.drops = [];
    run.rebound = recoverySignal(run, base);
    run.duration = run.finish?.moving ?? run.segments.length * 180;
    for (const [j, p] of run.segments.entries()) {
      const index = i++,
        ref = base.predictions[index];
      const effort = (p.hr - base.rest) / (base.max - base.rest);
      if (p.peak && (p.peak - base.rest) / (base.max - base.rest) >= 0.65 && p.drop >= 0 && p.drop <= 75)
        run.drops.push(p.drop / (base.max - base.rest));
      if (!ref || p.peak) continue;
      const error = Math.log(p.speed / ref[0]);
      if (Math.abs(error) > 0.7) continue;
      run.samples.push({
        ...p,
        index,
        kind: discipline(run, p),
        effort,
        error,
        day: date,
        apparent: ref[1],
        poles: run.poles,
        terrain: windows[index].terrain,
        known: !!(run.surface || p.map),
        elapsed: effortTime(p, j),
      });
    }
  }
  const eligible = runs.filter(
    (r) => r.tired !== "high" && (r.samples.length || r.drops.length || r.rebound),
  );
  const days = [...new Set(eligible.map((r) => day(r.start)))].sort();
  const cut = days.length >= 5 ? days[days.length - Math.ceil(days.length / 5)] : null;
  const train = eligible.filter((r) => !cut || day(r.start) < cut);
  const test = eligible.filter((r) => cut && day(r.start) >= cut);
  // A selected subset is a lower bound. Never let a held-out day set the window.
  const volume = trainingVolume(
    train.map((r) => ({ start: r.start, km: r.finish?.m / 1000 })),
    Math.max(...train.map((r) => r.start)),
  );
  const efficiency = {
    road: fitEfficiency(train, "road"),
    trail: fitEfficiency(train, "trail"),
  };
  const adjusted = Object.values(efficiency).some((r) => r.factor != null);
  // Freeze the split and accepted windows before fitting. Replay through
  // the engine to respect gait, wind and speed caps, even on steep slopes.
  if (adjusted) {
    for (const run of eligible)
      for (const p of run.samples) windows[p.index].factor = efficiency[p.kind]?.factor ?? 1;
  }
  const corrected = adjusted ? replay(windows, {}) : base;
  for (const run of eligible)
    for (const p of run.samples) p.error = Math.log(p.speed / corrected.predictions[p.index][0]);
  // Measure slope skill after accounting for terrain and environment.
  // Never use held-out days to select coefficients or to adjust predictions.
  const controls = train.flatMap((r) => r.samples);
  const fitted = evidence(train, controls),
    held = evidence(test, controls);
  const nuisance = {};
  for (const k of ["technique", "heat", "altitude"]) {
    const fit = estimate(fitted[k], k, []);
    if (fit.score != null) nuisance[k] = fit.score;
  }
  if (Object.keys(nuisance).length) {
    const residual = replay(windows, nuisance);
    for (const run of eligible)
      for (const p of run.samples) p.error = Math.log(p.speed / residual.predictions[p.index][0]);
    const residualFit = evidence(train, controls, true),
      residualHeld = evidence(test, controls, true);
    for (const key of ["climb", "descent", "endurance"]) {
      fitted[key] = residualFit[key];
      held[key] = residualHeld[key];
    }
  }
  const ratings = Object.fromEntries(
    Object.keys(skills).map((key) => [key, estimate(fitted[key], key, held[key], volume)]),
  );
  const scores = Object.fromEntries(
    Object.entries(ratings)
      .filter(([, r]) => r.score != null)
      .map(([k, r]) => [k, r.score]),
  );
  let validation;
  const comparable = test.filter((r) => r.samples.length >= 3);
  if (comparable.length && (adjusted || Object.keys(scores).length)) {
    const proposed = Object.keys(scores).length ? replay(windows, scores) : corrected;
    const measure = (kind) => {
      const groups = comparable
        .map((run) => run.samples.filter((p) => !kind || p.kind === kind))
        .filter((samples) => samples.length >= 3);
      if (!groups.length) return null;
      const error = (result) =>
        median(
          groups.map((samples) =>
            median(samples.map((p) => Math.abs(result.predictions[p.index][0] / p.speed - 1))),
          ),
        ) * 100;
      return {
        before: error(base),
        adjusted: error(corrected),
        after: error(proposed),
        count: groups.length,
      };
    };
    validation = { ...measure(), road: measure("road"), trail: measure("trail") };
  }
  return { efficiency, ratings, train: train.length, held: test.length, validation };
}

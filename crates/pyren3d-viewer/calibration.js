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
  const runs = distinctOutings(outings.filter((r) => r?.segments?.length), now);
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

export async function enrich(runs, signal, report) {
  let locate;
  try {
    const res = await fetch("assets/trails.geojson", { signal });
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
          await weatherFor(run, signal);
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

export const skills = {
  climb: ["Montée", "Vitesse à FC comparable sur des pentes de 7 à 35 %."],
  descent: ["Descente", "Vitesse à FC comparable sur des descentes de 6 à 30 %."],
  endurance: ["Endurance", "Évolution du rendement après 90 min par rapport aux 45 premières minutes."],
  technique: ["Technique", "Écart entre portions techniques et roulantes de pente et d’effort voisins."],
  heat: ["Chaleur", "Rendement à partir de 24 °C ressentis comparé à des conditions tempérées."],
  altitude: ["Altitude", "Rendement au-dessus de 1 800 m comparé à moins de 1 200 m."],
  recovery: [
    "Récupération",
    "Baisse de FC sur environ une minute de ralentissement après un effort soutenu.",
  ],
  poles: ["Bâtons", "Écart en montée entre sorties déclarées avec et sans bâtons."],
  digestion: ["Digestion", "Tolérance déclarée selon les glucides pris par heure sur au moins 90 min."],
};

function estimate(values, key, validation) {
  const n = values.length;
  const dates = values.map((v) => day(v.run.start));
  const sources = [...new Set(values.map((v) => v.run.source))];
  const distinct = new Set(dates).size;
  if (distinct < 3) return { n, dates, confidence: "Insuffisant" };
  const centre = median(values.map((v) => v.delta));
  const spread = median(values.map((v) => Math.abs(v.delta - centre)));
  // A conservative pull towards neutral for small or heterogeneous samples.
  const partial = values.filter((v) => v.partial).length > n / 2;
  const weight = (distinct / (distinct + 3)) * Math.max(0.35, 1 - spread) * (partial ? 0.65 : 1);
  const score = Math.round(clamp(50 + 50 * centre * weight, 0, 100));
  const check = validation.length ? median(validation.map((v) => Math.abs(v.delta - centre))) : null;
  let confidence = "Faible";
  if (distinct >= 5 && spread < 0.55 && check !== null && check < 0.6) confidence = "Moyenne";
  if (
    distinct >= 10 &&
    spread < 0.28 &&
    validation.length >= 2 &&
    check < 0.35 &&
    ["climb", "descent", "endurance"].includes(key)
  )
    confidence = "Élevée";
  if (partial) confidence = "Faible";
  return { score, n, dates, sources, confidence, checked: validation.length };
}

function evidence(runs, controls) {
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
        add(key, median(slopes.map((p) => p.error)) / 0.16, !slopes.some((p) => p.weather && p.known));
    }
    const drops = run.drops;
    if (drops.length) add("recovery", (median(drops) - 0.16) / 0.12, true);
    if (run.duration >= 5400 && run.carbs >= 20 && run.carbs <= 150 && run.gut) {
      const tolerance = { ok: 1, mild: 0, severe: -1 }[run.gut];
      add("digestion", tolerance + clamp((run.carbs - 60) / 80, -0.5, 0.5), true);
    }
    // Compare matched windows only. Control runs always belong to training,
    // except early/late comparisons which stay inside a single outing.
    function contrast(key, exposed, baseline, scale, pool = controls) {
      const diffs = [];
      const targets = samples.filter(exposed);
      if (targets.length < 2) return;
      const refs = pool.filter(baseline);
      if (!refs.length) return;
      const days = new Set();
      for (const p of targets) {
        const matches = refs.filter(
          (q) =>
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
        if (byDay.size) diffs.push(p.error - median([...byDay.values()].map(median)));
      }
      if (key !== "endurance" && days.size < 3) return;
      if (diffs.length >= 2)
        add(key, median(diffs) / scale, !samples.some((p) => p.weather && p.known) || key === "poles");
    }
    contrast(
      "endurance",
      (p) => p.elapsed >= 5400,
      (p) => p.elapsed <= 2700,
      0.14,
      samples,
    );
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
    const points = run.samples.filter((p) => p.kind === kind && p.elapsed < 5400);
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
      elapsed: j * 180,
    })),
  );
  const base = replay(windows, {});
  if (!base) throw Error("Complète la physiologie de ta fiche avant le calcul.");
  let i = 0;
  for (const run of runs) {
    run.samples = [];
    const date = day(run.start);
    run.drops = [];
    run.duration = run.segments.length * 180;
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
        elapsed: j * 180,
      });
    }
  }
  const eligible = runs.filter((r) => r.tired !== "high" && (r.samples.length || r.drops.length));
  const days = [...new Set(eligible.map((r) => day(r.start)))].sort();
  const cut = days.length >= 5 ? days[days.length - Math.ceil(days.length / 5)] : null;
  const train = eligible.filter((r) => !cut || day(r.start) < cut);
  const test = eligible.filter((r) => cut && day(r.start) >= cut);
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
  const controls = train.flatMap((r) => r.samples);
  const fitted = evidence(train, controls),
    held = evidence(test, controls);
  const ratings = Object.fromEntries(
    Object.keys(skills).map((key) => [key, estimate(fitted[key], key, held[key])]),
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

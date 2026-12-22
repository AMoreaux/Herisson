import { rate, ratingModel, trainingVolume, verticalSignal } from "./ratings.js";
// COROS uses regional issuers and a stateless MCP tools/call endpoint.
export const issuers = new Set([
  "https://mcp.coros.com",
  "https://mcpeu.coros.com",
  "https://mcpus.coros.com",
  "https://mcpcn.coros.com",
]);
const readTools = new Set([
  "queryUserInfo",
  "queryEvoLab",
  "queryDailyHealthData",
  "querySportRecords",
  "queryActivityLapData",
  "downloadActivityFitFiles",
]);

export class CorosError extends Error {
  constructor(message, status) {
    super(message);
    this.name = "CorosError";
    this.status = status;
  }
}
export async function request(url, signal, options) {
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    redirect: "error",
  });
  if (res.status === 429) throw new CorosError("Trop de demandes. Réessayez dans quelques minutes.", 429);
  if (!res.ok) throw new CorosError("COROS n’a pas pu répondre. Relancez la connexion.", res.status);
  return res;
}

export function parseResponse(raw, id, fit = false) {
  const messages = raw.trim().startsWith("{")
    ? [raw]
    : raw.split(/\r?\n\r?\n/).map((group) =>
        group
          .split(/\r?\n/)
          .filter((s) => s.startsWith("data:"))
          .map((s) => s.slice(5))
          .join("\n"),
      );
  for (const msg of messages) {
    if (!msg.trim() || msg.trim() === "[DONE]") continue;
    const rpc = JSON.parse(msg);
    if (rpc.id !== id) continue;
    if (rpc.error || !rpc.result || rpc.result.isError) break;
    if (fit) {
      const blob = rpc.result.content?.find((c) => c.type === "resource" && c.resource?.blob)?.resource.blob;
      if (typeof blob !== "string" || blob.length > 14_000_000) break;
      const rawBytes = atob(blob);
      const bytes = new Uint8Array(rawBytes.length);
      for (let i=0; i<bytes.length; i++) bytes[i] = rawBytes.charCodeAt(i);
      return bytes;
    }
    let value =
      rpc.result.content
        ?.filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n") || rpc.result.structuredContent;
    for (let i = 0; i < 2 && typeof value === "string" && /^\s*["{\[]/.test(value); i++) {
      try {
        value = JSON.parse(value);
      } catch {
        break;
      }
    }
    return value;
  }
  throw new CorosError("Données COROS indisponibles.");
}

export function reader(issuer, token, signal) {
  if (!issuers.has(issuer)) throw new CorosError("Serveur COROS non reconnu.");
  let sequence = 0;
  return async (name, args = {}) => {
    if (!readTools.has(name)) throw new CorosError("Opération COROS non autorisée.");
    const id = ++sequence;
    const response = await request(issuer + "/mcp", signal, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/json, text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    return parseResponse(await response.text(), id, name === "downloadActivityFitFiles");
  };
}

const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid] + sorted[mid - 1]) / 2;
};
// Keep the coarse field for clients still open during deployment.
function skill(key, label, estimate, why) {
  const { score } = estimate;
  return {
    key,
    label,
    value: 1 + Math.round(score / 25),
    unit: "/5",
    score,
    ratingModel,
    why,
    estimate: true,
  };
}
const fmt = (n) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

export function records(text) {
  const unique = new Map();
  for (const block of String(text)
    .split(/^\s*\d+\.\s+/m)
    .slice(1)) {
    const id = block.match(/LabelId:\s*(\d+)\s*\|\s*SportType:\s*(\d+)/i);
    const duration = block.match(/Duration:\s*(?:(\d+):)?(\d{1,2}):([0-5]\d)\s*\|/i);
    if (!id || ![100, 102].includes(+id[2]) || !duration || +duration[2] > 59) continue;
    const minutes = Number(duration[1] || 0) * 60 + Number(duration[2]) + duration[3] / 60;
    if (!between(minutes, 10, 2880)) continue;
    const run = { labelId: id[1], sportType: +id[2], minutes };
    const date = block.split("\n", 1)[0].match(/\b(\d{4}-\d\d-\d\d)\b/)?.[1];
    const km = Number(block.match(/Distance:\s*([\d.]+)\s*km\b/i)?.[1]);
    if (date && Number.isFinite(Date.parse(date)) && between(km, 0.5, 350)) {
      run.start = Date.parse(date) / 1000;
      run.km = km;
    }
    unique.set(id[1], run);
  }
  return [...unique.values()];
}

// One sample per outing. Never double-count the same effort in multiple lap groups.
export function lapSummary(data) {
  const laps = data?.lapGroups?.find((g) => Array.isArray(g.laps) && g.laps.length)?.laps || [];
  const summary = { peak: 0, climb: 0, descent: 0 };
  for (const lap of laps) {
    if (between(lap.maxHr, 120, 230) && lap.maxHr >= lap.avgHr)
      summary.peak = Math.max(summary.peak, lap.maxHr);
    if (
      !between(lap.time, 300, 7200) ||
      !between(lap.elevGain, 0, 5000) ||
      !between(lap.totalDescent, 0, 5000)
    )
      continue;
    const net = lap.elevGain - lap.totalDescent;
    const rate = Math.round((Math.abs(net) * 3600) / lap.time);
    if (Math.abs(net) < 60 || rate > 3000) continue;
    const k = net > 0 ? "climb" : "descent";
    summary[k] = Math.max(summary[k], rate);
  }
  return summary;
}

// One representative lap per grade and outing. Only rounded measurements
// leave this function, never the source identifiers, dates or coordinates.
export function observation(data) {
  const laps = data?.lapGroups?.find((g) => Array.isArray(g.laps) && g.laps.length)?.laps || [];
  const bins = { climb: [], descent: [], flat: [] };
  let elapsed = 0;
  for (const lap of laps) {
    if (!between(lap.time, 1, 7200)) continue;
    elapsed += lap.time;
    if (lap.time < 180 || !between(lap.distance, 20000, 1000000) ||
        !between(lap.avgHr, 70, 220) || !between(lap.elevGain, 0, 3000) ||
        !between(lap.totalDescent, 0, 3000)) continue;
    const metres = lap.distance / 100;
    const speed = metres / lap.time;
    const grade = (lap.elevGain - lap.totalDescent) / metres;
    if (!between(speed, 0.4, 7) || Math.abs(grade) > 0.4 ||
        (lap.avgPace > 0 && Math.abs(lap.avgPace * speed / 1000 - 1) > 0.1) ||
        Math.min(lap.elevGain, lap.totalDescent) / metres > 0.015) continue;
    const key = grade >= 0.05 ? "climb" : grade <= -0.05 ? "descent" : Math.abs(grade) <= 0.01 ? "flat" : null;
    if (key) bins[key].push({ grade: +grade.toFixed(3), speed: +speed.toFixed(2), hr: Math.round(lap.avgHr), elapsed });
  }
  const result = {};
  const sample = (key, values) => {
    if (!values.length) return;
    const middle = median(values.map((v) => v.speed));
    const { grade, speed, hr } = values.reduce((a, b) =>
      Math.abs(a.speed - middle) <= Math.abs(b.speed - middle) ? a : b);
    result[key] = { grade, speed, hr };
  };
  for (const [key, values] of Object.entries(bins)) sample(key, values);
  if (elapsed >= 5400) {
    sample("early", bins.flat.filter((v) => v.elapsed <= elapsed / 3));
    sample("late", bins.flat.filter((v) => v.elapsed >= elapsed * 2 / 3));
  }
  return result;
}

export function suggestions({ user, fitness, rest, runs = [], laps = [], now = Date.now()/1000 }) {
  const rows = [];
  const add = (key, label, value, unit, why, estimate = false) =>
    rows.push({ key, label, value, unit, why, estimate });
  const mass = Number(String(user).match(/Weight:\s*(\d+(?:\.\d+)?)\s*kg/i)?.[1]);
  const age = Number(String(user).match(/\bAge:\s*(\d+)\b/i)?.[1]);
  const vo2 = Number(String(fitness).match(/VO[2₂]max:\s*(\d+(?:\.\d+)?)/i)?.[1]);
  const threshold = Number(String(fitness).match(/(?:Lactate )?Threshold (?:Heart Rate|HR):\s*(\d{2,3})\s*bpm/i)?.[1]);
  const pace = String(fitness).match(/Threshold Pace:\s*(\d{1,2}):([0-5]\d)\s*\/km/i);
  // The daily summary also contains min/avg/max HR. Only Test RHR is
  // a resting measurement. Keep the dated legacy format for older responses.
  const readings = new Map();
  let day;
  for (const line of String(rest).split(/\r?\n/)) {
    const header = line.match(/^--- (\d{8}) ---$/);
    if (header) day = header[1];
    const legacy = line.match(/^(\d{4}-\d\d-\d\d):\s*(\d+)\s*bpm$/i);
    const date = legacy ? legacy[1].replaceAll("-", "") : day;
    const value = Number(legacy?.[2] ?? line.match(/^Test RHR:\s*(\d+)\s*bpm$/i)?.[1]);
    if (date && between(value, 30, 110)) readings.set(date, value);
  }
  if (between(mass, 30, 200)) add("mass", "Poids", mass, "kg", "Profil COROS");
  if (between(age, 10, 100)) add("age", "Âge", age, "ans", "Profil COROS");
  if (between(vo2, 20, 90)) add("vo2max", "VO₂max", vo2, "ml/kg/min", "Estimation COROS");
  if (readings.size)
    add(
      "hrrest",
      "FC de repos",
      Math.round(median([...readings.values()])),
      "bpm",
      "Médiane sur " + readings.size + (readings.size === 1 ? " jour" : " jours"),
    );
  if (between(threshold, 100, 220))
    add("threshold", "FC au seuil", threshold, "bpm", "Seuil cardiaque estimé par COROS");
  else if (pace && between(+pace[1] * 60 + Number(pace[2]), 150, 900))
    add(
      "threshold",
      "Allure au seuil",
      pace[1] + ":" + pace[2],
      "/km",
      "Remplacera votre seuil en bpm",
    );
  const peaks = laps
    .map((x) => x.peak)
    .filter((n) => n > 0)
    .sort((a, b) => b - a);
  if (peaks.length >= 2)
    add(
      "hrmax",
      "FC max observée",
      peaks[1],
      "bpm",
      "Pic atteint sur au moins 2 sorties. Peut sous-estimer votre maximum.",
      true,
    );
  const volume = trainingVolume(runs, now);
  if (volume)
    rows.push(
      skill(
        "endurance",
        "Endurance longue durée",
        rate("endurance", [], true, volume),
        fmt(volume.km) +
          " km/semaine retenus sur 12 semaines · " +
          volume.active +
          " semaines actives. Indice de volume, confiance faible. Affiner avec la calibration.",
      ),
    );
  for (const [key, label] of [
    ["climb", "Endurance en montée"],
    ["descent", "Endurance en descente"],
  ]) {
    const days = new Map();
    for (const lap of laps) {
      if (!between(lap[key], 1, 3000)) continue;
      const day = Number.isFinite(lap.start) ? Math.floor(lap.start / 86400) : Symbol();
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(lap[key]);
    }
    const speeds = [...days.values()].map(median);
    // Best short laps are not full mountain races. Treat them as partial.
    const estimate = rate(
      key,
      speeds.map((v) => verticalSignal(key, v)),
      true,
    );
    if (estimate)
      rows.push(
        skill(
          key,
          label,
          estimate,
          fmt(median(speeds)) +
            " m/h · médiane des meilleurs tours de " +
            speeds.length +
            " jours · confiance faible",
        ),
      );
  }

  return rows;
}

export function dateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((x) => String(x).padStart(2, "0"))
    .join("");
}

export async function collect(read, signal, status, now = new Date()) {
  const start = new Date(now);
  start.setDate(start.getDate() - 89);
  let failed = 0,
    firstError;
  async function optional(name, args) {
    signal.throwIfAborted();
    try {
      return await read(name, args);
    } catch (e) {
      signal.throwIfAborted();
      if (e.status === 401) throw e;
      failed++;
      firstError ??= e;
      return null;
    }
  }
  const [user, fitness, rest, sports] = await Promise.all([
    optional("queryUserInfo"),
    optional("queryEvoLab", { section: "overview" }),
    optional("queryDailyHealthData", { metrics: "heartRate", days: 14 }),
    optional("querySportRecords", {
      startDate: dateKey(start),
      endDate: dateKey(now),
      sportTypeCodes: [100, 102],
      limit: 40,
    }),
  ]);
  if (failed === 4) throw firstError;
  const runs = records(sports);
  const sample = [
    ...runs.filter((r) => r.sportType === 102),
    ...runs.filter((r) => r.sportType === 100),
  ].slice(0, 6);
  const laps = [], observations = [];
  for (let i = 0; i < sample.length; i += 2) {
    status("Analyse des tours · " + (i + 1) + " sur " + sample.length);
    const batch = await Promise.all(
      sample
        .slice(i, i + 2)
        .map(({ labelId, sportType }) => optional("queryActivityLapData", { labelId, sportType })),
    );
    for (const [j, entry] of batch.entries()) {
      if (!entry) continue;
      laps.push({ ...lapSummary(entry), start: sample[i + j].start });
      const obs = observation(entry);
      if (Object.keys(obs).length) observations.push(obs);
    }
  }
  const rows = suggestions({ user, fitness, rest, runs, laps, now: now.getTime()/1000 });
  if (!rows.length)
    throw new CorosError(
      "Aucune valeur compatible avec la fiche. Vérifiez la synchronisation de votre montre dans COROS.",
    );
  return { rows, failed, count: runs.length, observations: failed ? [] : observations };
}

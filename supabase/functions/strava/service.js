import { connectionHandler, Failure, valid } from "../_shared/connection.js";
import { collectDetails, finishStats, stravaPoints, summarize } from "../_shared/coros/segments.js";
import { suggestions } from "../_shared/coros/data.js";

const base = "https://www.strava.com";
const access = (scope) =>
  typeof scope === "string" && scope.split(/[,\s]+/).includes("activity:read");

async function post(path, fields, headers = {}) {
  const res = await fetch(base + "/oauth/" + path, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers,
    body: new URLSearchParams(fields),
  });
  if (res.status === 429) throw new Failure("rate_limit", 429);
  return res;
}

async function exchange(config, fields) {
  const response = await post("token", {
    client_id: config.client,
    client_secret: config.secret,
    ...fields,
  });
  const result = await response.json();
  if (!response.ok) {
    if (
      result.error === "invalid_grant" ||
      result.errors?.some?.((e) => e.field === "refresh_token" && e.code === "invalid")
    )
      throw new Failure("reconnect", 409);
    throw new Failure("oauth_failed");
  }
  if (result.scope != null && !access(result.scope)) throw new Failure("scope", 400);
  if (
    !valid(result.access_token) ||
    !valid(result.refresh_token) ||
    !(result.expires_at * 1000 > Date.now())
  )
    throw new Failure("oauth_failed");
  return {
    access: result.access_token,
    refresh: result.refresh_token,
    expires: result.expires_at * 1000,
  };
}

// Best sustained vertical speed over 5, 10 or 15 minutes, once per direction per run.
// Reject discontinuous samples and pauses in recording rather than bridging gaps.
export function vertical(streams) {
  const times = streams?.time?.data;
  const heights = streams?.altitude?.data;
  const best = { climb: 0, descent: 0 };
  if (!Array.isArray(times) || !Array.isArray(heights) || times.length !== heights.length)
    return best;
  // Longer windows also capture steady climbs below 720 m/h.
  for (const duration of [300, 600, 900]) {
    let start = 0;
    for (let i = 0; i < times.length; i++) {
      if (!Number.isFinite(times[i]) || !Number.isFinite(heights[i])) {
        start = i + 1;
        continue;
      }
      if (i > start && (times[i] <= times[i - 1] || times[i] - times[i - 1] > 30)) start = i;
      if (times[i] - times[start] < duration) continue;
      while (times[i] - times[start + 1] >= duration) start++;
      const net = heights[i] - heights[start];
      const rate = Math.round((Math.abs(net) * 3600) / (times[i] - times[start]));
      if (Math.abs(net) < 60 || rate > 3000) continue;
      const k = net > 0 ? "climb" : "descent";
      best[k] = Math.max(best[k], rate);
    }
  }
  return best;
}

export async function collectStrava(get, calibrate = false, signal, extended = false, timings = false, detailed = false) {
  const after = Math.floor(Date.now() / 1000) - (calibrate ? 365 : 90) * 86400;
  const deadline = Date.now() + 42000;
  const limit = calibrate ? 300 : 40;
  const runs = new Map();
  let failed = false;
  for (let page = 1; page <= 3 && runs.size < limit; page++) {
    const list = await get("/athlete/activities?after=" + after + "&per_page=100&page=" + page);
    if (!Array.isArray(list)) throw new Failure("unavailable");
    for (const a of list) {
      if (
        !Number.isSafeInteger(a?.id) ||
        a.id <= 0 ||
        a.trainer ||
        a.manual ||
        a.private ||
        a.visibility === "only_me" ||
        !["Run", "TrailRun"].includes(a.sport_type ?? a.type) ||
        !Number.isFinite(a.moving_time) ||
        a.moving_time < 600 ||
        a.moving_time > 172800 ||
        !(Date.parse(a.start_date) >= after * 1000) ||
        Date.parse(a.start_date) > Date.now()
      )
        continue;
      const hr = a.max_heartrate;
      runs.set(a.id, {
        id: a.id,
        discipline: (a.sport_type ?? a.type) === "TrailRun" ? "trail" : "road",
        start: Date.parse(a.start_date) / 1000,
        minutes: a.moving_time / 60,
        km: a.distance / 1000,
        // Run workout_type. Zero means untagged, not a confirmed training.
        kind: a.workout_type === 1 ? "race" : [2, 3].includes(a.workout_type) ? "training" : undefined,
        finish: timings ? finishStats(a.distance, a.total_elevation_gain, a.moving_time, a.elapsed_time) : null,
        gain: Number.isFinite(a.total_elevation_gain) ? a.total_elevation_gain : 0,
        peak:
          a.has_heartrate &&
          Number.isFinite(hr) &&
          hr >= 120 &&
          hr <= 230 &&
          hr >= (a.average_heartrate ?? 0)
            ? Math.round(hr)
            : 0,
      });
      if (runs.size >= limit) break;
    }
    if (list.length < 100) break;
  }
  if (calibrate) {
    return collectDetails([...runs.values()], async ({ id, start, finish, kind }) => {
      const streams = await get(
        "/activities/" + id + "/streams?keys=time,altitude,distance,heartrate,latlng,moving" +
          (detailed ? ",cadence" : "") + "&key_by_type=true",
      );
      const run = summarize(stravaPoints(streams, start), false, detailed);
      if (run && finish) {
        run.finish = finish;
        if (kind) run.kind = kind;
      }
      return run;
    }, signal, extended, detailed, 60, deadline);
  }
  const records = [...runs.values()].sort((a, b) => b.gain - a.gain);
  for (const run of records.slice(0, 6)) {
    try {
      const streams = await get(
        "/activities/" + run.id + "/streams?keys=time,altitude&key_by_type=true",
      );
      if (
        !streams?.altitude?.data?.length ||
        streams.altitude.data.length !== streams?.time?.data?.length
      )
        failed = true;
      Object.assign(run, vertical(streams));
    } catch (e) {
      if ([401, 403, 429].includes(e.status)) throw e;
      failed = true;
    }
  }
  const rows = suggestions({ runs: records, laps: records });
  for (const row of rows) row.why = row.why.replace("meilleurs tours", "meilleures séquences");
  return { count: records.length, rows, failed };
}

export function handler(config) {
  return connectionHandler(config, {
    name: "strava",
    ready: /^\d+$/.test(config.client) && valid(config.secret),
    publicConfig: { client: config.client },
    link(input) {
      if (!access(input.scope)) throw new Failure("scope", 400);
      return exchange(config, { grant_type: "authorization_code", code: input.code });
    },
    renew(grant) {
      return exchange(config, { grant_type: "refresh_token", refresh_token: grant.refresh });
    },
    async revoke(grant) {
      const headers = { Authorization: "Basic " + btoa(config.client + ":" + config.secret) };
      const res = await post(
        "revoke",
        { token: grant.refresh, token_type_hint: "refresh_token" },
        headers,
      );
      if (!res.ok) throw new Failure("revoke_failed");
    },
    read(grant, signal, calibrate, extended, timings, detailed) {
      return collectStrava(async (path) => {
        const res = await fetch(base + "/api/v3" + path, {
          headers: { Authorization: "Bearer " + grant.access },
          signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          redirect: "error",
        });
        if (res.status === 429) throw new Failure("rate_limit", 429);
        if (res.status === 403) throw new Failure("scope", 403);
        if (!res.ok) throw new Failure("unavailable", res.status);
        return res.json();
      }, calibrate, signal, extended, timings, detailed);
    },
  });
}

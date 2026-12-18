import { collectDetails } from "../_shared/coros/segments.js";
import { fitOuting } from "../_shared/coros/fit.js";
import { collect, issuers, reader, dateKey, records } from "../_shared/coros/data.js";
import { connectionHandler, Failure, valid } from "../_shared/connection.js";

async function exchange(issuer, client, fields) {
  if (!issuers.has(issuer) || !valid(client)) throw new Failure("invalid_request", 400);
  const response = await fetch(issuer + "/oauth2/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ client_id: client, ...fields }),
  });
  const result = await response.json();
  if (result.error === "invalid_grant" || result.error === "invalid_client")
    throw new Failure("reconnect", 409);
  if (
    !response.ok ||
    !valid(result.access_token) ||
    !valid(result.refresh_token) ||
    !(Number(result.expires_in) > 0)
  )
    throw new Failure("oauth_failed");
  return {
    issuer,
    client,
    access: result.access_token,
    refresh: result.refresh_token,
    expires: Date.now() + Number(result.expires_in) * 1000,
  };
}

// Only named totals are accepted. A sleep stage, nap, score or time of day
// must never be treated as the duration of a night's sleep.
export function wellnessSummary(sleep, recovery, now) {
  const result = {};
  const pct = String(recovery).match(/\bRecovery(?: Status| Percentage| Rate)?\s*[:：]\s*(\d{1,3})\s*%/i);
  if (pct && +pct[1] <= 100) result.recovery = +pct[1];
  const nights = new Map();
  let stamp;
  for (const line of String(sleep).split(/\r?\n/)) {
    const date = line.match(/^(?:---\s*)?(\d{4})-?(\d{2})-?(\d{2})\b/);
    if (date) stamp = Date.UTC(+date[1], +date[2] - 1, +date[3]);
    const total = (date ? line.slice(date[0].length) : line).replace(/^[\s#|:*-]+/, "");
    const duration = total.match(
      /^(?:Total Sleep(?: Time| Duration)?|Main Sleep(?: Duration)?|Sleep Duration|Sleep)\s*[:：]\s*(\d{1,2})(?:\s*h\s*|:)([0-5]?\d)(?:\s*min|\s*m|:\d\d)?\s*(?:$|[|,])/i,
    );
    const minutes = duration && +duration[1] * 60 + +duration[2];
    if (
      stamp &&
      minutes >= 60 &&
      minutes <= 960 &&
      stamp <= now.getTime() + 14 * 3600000 &&
      now.getTime() - stamp < 15 * 86400000
    )
      nights.set(stamp, minutes);
  }
  const last = Math.max(...nights.keys());
  if (now.getTime() - last < 36 * 3600000) {
    result.sleepMin = nights.get(last);
    nights.delete(last);
    const sorted = [...nights.values()].sort((a, b) => a - b);
    if (sorted.length >= 5) result.usualMin = sorted[Math.floor(sorted.length / 2)];
  }
  return result;
}

async function wellness(read, signal, now) {
  const optional = async (name, args) => {
    try {
      return await read(name, args);
    } catch (error) {
      signal.throwIfAborted();
      if (error.status === 401) throw error;
      return null;
    }
  };
  const [sleep, recovery] = await Promise.all([
    optional("queryDailyHealthData", { metrics: "sleep", days: 14 }),
    optional("queryEvoLab", { section: "recovery" }),
  ]);
  return wellnessSummary(sleep, recovery, now);
}

export async function corosHistory(
  read,
  signal,
  now = new Date(),
  extended = false,
  timings = false,
  detailed = false,
  wellnessConsent = false,
) {
  const deadline = Date.now() + 42000;
  const runs = new Map();
  // Separate date ranges keep active runners represented in older seasons.
  for (let day = 0; day < 365; day += 90) {
    const date = (offset) => dateKey(new Date(now.getTime() - offset * 86400000));
    const list = await read("querySportRecords", {
      startDate: date(Math.min(364, day + 89)),
      endDate: date(day),
      sportTypeCodes: [100, 102],
      limit: 40,
    });
    for (const r of records(list))
      runs.set(r.labelId, { ...r, discipline: r.sportType === 102 ? "trail" : "road" });
  }
  const health = wellnessConsent ? await wellness(read, signal, now) : null;
  const result = await collectDetails(
    [...runs.values()],
    async ({ labelId, sportType }) =>
      fitOuting(await read("downloadActivityFitFiles", { labelId, sportType }), timings, detailed),
    signal,
    extended,
    detailed,
    50,
    deadline,
  );
  if (health) result.wellness = health;
  return result;
}

export function handler(config) {
  return connectionHandler(config, {
    name: "coros",
    link(input, origin) {
      const { issuer, client, code, verifier } = input;
      if (!valid(code) || !valid(verifier) || !/^[a-zA-Z0-9_-]{43}$/.test(verifier) || input.consent !== true)
        throw new Failure("invalid_request", 400);

      return exchange(issuer, client, {
        grant_type: "authorization_code",
        code,
        redirect_uri: origin + "/coros-return.html",
        code_verifier: verifier,
      });
    },
    renew(grant) {
      return exchange(grant.issuer, grant.client, {
        grant_type: "refresh_token",
        refresh_token: grant.refresh,
      });
    },
    read(grant, signal, calibrate, extended, timings, detailed, wellnessConsent) {
      const read = reader(grant.issuer, grant.access, signal);
      return calibrate
        ? corosHistory(read, signal, new Date(), extended, timings, detailed, wellnessConsent)
        : collect(read, signal, () => {});
    },
  });
}

// Home runs before the simulation, including on phones. Only the four
// catalogue coordinates are sent to Open-Meteo, never the player's location.
const key = "pyrenees3d.parcours-du-jour.v1";
export const timeZone = "Europe/Paris";
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone });
export const localDay = (now = new Date()) => calendar.format(now);
const dayNumber = (day) => Date.parse(day) / 86400000;

export function season(day) {
  return ["Hiver", "Printemps", "Été", "Automne"][Math.floor((Number(day.slice(5, 7)) % 12) / 3)];
}

export function peakOf(route) {
  return route.points.reduce((peak, p) => (p[2] > peak[2] ? p : peak));
}

function forecastURL(routes, grid) {
  const peaks = routes.map(peakOf);
  const params = new URLSearchParams({
    latitude: peaks.map(([, y]) => (grid.lat + y / grid.north).toFixed(4)).join(","),
    longitude: peaks.map(([x]) => (grid.lon + x / grid.east).toFixed(4)).join(","),
    elevation: peaks.map((p) => Math.round(p[2])).join(","),
    daily: "weather_code,temperature_2m_max,precipitation_sum,snowfall_sum,wind_gusts_10m_max",
    timezone: timeZone,
    forecast_days: "1",
  });
  return "https://api.open-meteo.com/v1/forecast?" + params;
}

function valid(w) {
  return Number.isInteger(w?.code) && w.code >= 0 && w.code <= 99 &&
    Number.isFinite(w.max) && [w.precipitation, w.snow, w.gust].every((v) => Number.isFinite(v) && v >= 0);
}

async function forecast(routes, grid, day) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(forecastURL(routes, grid), {
      signal: controller.signal,
      credentials: "omit",
    });
    if (!response.ok) return null;
    const data = await response.json();
    const rows = Array.isArray(data) ? data : [data];
    if (rows.length !== routes.length) return null;
    const weather = rows.map(({ daily }) => {
      if (daily?.time?.[0] !== day) return null;
      return {
        code: daily.weather_code?.[0],
        max: daily.temperature_2m_max?.[0],
        precipitation: daily.precipitation_sum?.[0],
        snow: daily.snowfall_sum?.[0],
        gust: daily.wind_gusts_10m_max?.[0],
      };
    });
    // Avoid comparing an incomplete forecast with a clear day.
    return weather.every(valid) ? weather : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// Preferences for a virtual run. Keep every loop available in Courses.
export function pickRoute(routes, day, weather, yesterday) {
  const period = season(day);
  const ceiling = period === "Hiver" ? 2500 : period === "Été" ? Infinity : 3000;
  const ranked = routes.map((route, i) => {
    const top = peakOf(route)[2];
    const w = weather?.[i];
    let penalty = top > ceiling ? 2 : 0;
    if (w) {
      if (w.code >= 95) penalty += 6;
      if (w.snow > 0 || w.max <= 0 || w.gust >= 60) penalty += top > 2500 ? 4 : 1;
      if (w.precipitation >= 5 || w.max >= 25) penalty += route.seconds / (2 * 3600);
    }
    return { route, weather: w ?? null, penalty };
  });
  // Rotate through the best tier by calendar day. When conditions change
  // overnight, a new tier may otherwise start with yesterday's winner.
  const alternatives = ranked.filter((r) => r.route.id !== yesterday);
  const best = Math.min(...(alternatives.length ? alternatives : ranked).map((r) => r.penalty));
  const options = ranked.filter((r) => r.penalty === best);
  let index = dayNumber(day) % options.length;
  if (options[index].route.id === yesterday) index = (index + 1) % options.length;
  const pick = options[index];
  return { day, route: pick.route, weather: pick.weather };
}

// One selection per browser and Paris calendar day, including offline.
// A shared promise also covers quick tab changes and blocked local storage.
export function dailyRotation(routes, grid) {
  let activeDay, pending, last, preview;
  async function select(day) {
    try {
      last = JSON.parse(localStorage.getItem(key)) ?? last;
    } catch {
      // Private browsing or a damaged entry.
    }
    const route = routes.find((r) => r.id === last?.id);
    if (last?.day === day && route && (last.weather === null || valid(last.weather))) {
      preview = { day, route, weather: last.weather };
      return preview;
    }
    const previous = route && typeof last.day === "string" && dayNumber(day) - dayNumber(last.day) === 1
      ? route.id
      : null;
    preview = { ...pickRoute(routes, day, null, previous), pending: true };
    const weather = await forecast(routes, grid, day);
    const pick = pickRoute(routes, day, weather, previous);
    if (activeDay === day) {
      preview = pick;
      last = { day, id: pick.route.id, weather: pick.weather };
      try {
        localStorage.setItem(key, JSON.stringify(last));
      } catch {
        // Keep the in-memory choice until the next day.
      }
    }
    return pick;
  }
  function daily(day) {
    if (activeDay !== day) {
      activeDay = day;
      pending = select(day);
    }
    return pending;
  }
  daily.preview = (day) => {
    daily(day);
    return preview;
  };
  return daily;
}

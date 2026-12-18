// All levels come from the runner's private frame, including the 60 s reference.
// The signed hydration scale is relative to the engine's deficit threshold.
const paths = {
  water: "M12 2Q5 11 5 15a7 7 0 0 0 14 0q0-4-7-13Z",
  carbs: "M14 2 4 14h7l-1 8 10-13h-7z",
  gut: "M9 2v5c0 3 3 5 1 7-2 2-6 1-7 6l3 2c1-3 3-3 5-2 6 3 11-2 10-8-1-5-5-5-6-4-2 1-2-2-2-6Z",
  comfort: "M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 10v8m6-12h2m-2 4h2",
  fresh: "M2 12h5l3-9 4 18 3-9h5",
  cardio: "M3 9C1 4 8 1 12 6c4-5 11-2 9 3M5 15l7 6 7-6M2 12h6l2-4 4 8 2-4h6",
  legs: "M4 13c-1-3-2-9 2-9s5 5 4 9H4ZM5 16h5v2a2.5 2.5 0 0 1-5 0zM14 10c-1-4 0-9 4-9s3 6 2 9h-6ZM14 13h5v2a2.5 2.5 0 0 1-5 0z",
  arms: "M7 13 9 8 7 6l2-2 3 2 2-2-4-2H6L2 14l2 5c5 3 14 2 17-2 2-4-1-8-5-7-2 0-3 1-4 3-2-1-4-1-5 0Z",
  mental: "M12 5a4 4 0 0 0-8 1v2a5 5 0 0 0 0 8 4 4 0 0 0 8 3V5a4 4 0 0 1 8 1v2a5 5 0 0 1 0 8 4 4 0 0 1-8 3M4 8l3 1m13-1-3 1M8 14l-2 2m10-2 2 2",
  reserve: "M3 18a10 10 0 1 1 18 0H3ZM12 14l5-6M6 12h1m5-6v1m5 5h1",
  heart: "M12 21 3 12C-2 4 8 1 12 7c4-6 14-3 9 5Z",
};
const icon = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const groups = { cardio: "Cardio", legs: "Jambes", arms: "Bras", mental: "Mental" };
const digestion = {
  comfortable: "Confort",
  bloating: "Ballonnements",
  nausea: "Nausées",
  vomiting: "Vomissements",
  recovering: "Récupération",
};
const thermal = { froid: 150, confort: 500, chaud: 850 };
const percent = (level) => Math.round(level / 10) + " %";
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toLocaleString("fr-FR");
const weakest = (levels) => Object.keys(groups).reduce((a, b) => levels[a] <= levels[b] ? a : b);

function trend(now, before, axis) {
  // Ignore tiny fluctuations below 0.3 percentage point in a minute.
  if (before == null || now == null || Math.abs(now - before) < 3) return "";
  const up = now > before;
  const direction = axis ? axis[Number(up)] : up ? "En hausse" : "En baisse";
  const label = direction + " sur 1 min";
  return `<span class="tv-trend" role="img" aria-label="${label}" title="${label}">${axis ? (up ? "→" : "←") : (up ? "↗" : "↘")}</span>`;
}

function track(level, balance = false) {
  const pos = Math.max(0, Math.min(100, level / 10));
  return `<div aria-hidden="true" class="tv-track${balance ? " tv-balance" : ""}" style="--v:${pos}%"><i></i></div>`;
}

function gauge(key, label, value, arrow, bar, notes = [], alert = false) {
  return `<div class="tv-gauge${alert ? " is-strained" : ""}" data-gauge="${key}">
    ${icon(key)}<div><div class="tv-caption">${label}<b>${arrow}${value}</b></div>
    ${bar}${notes.length ? `<div class="tv-legend">${notes.map((n) => `<span>${n}</span>`).join("")}</div>` : ""}</div></div>`;
}

export function runnerGauges(s, compact = false) {
  const v = s.vitals;
  const heart = `<div class="tv-heart"><b>${icon("heart")}${s.bpm ? s.bpm + " bpm" : "Départ"}</b>
    ${s.bpm ? `<span>Z${s.zone}</span>` : ""}
    ${v ? `<span>Dérive <b>${signed(v.drift)} %</b></span>` : ""}</div>`;
  if (!v) return heart; // Older frames have no private readings.
  const { current: c, previous: p } = v;
  const weak = weakest(c);
  const position = thermal[c.comfort];
  const temperature = { froid: "Froid", confort: "Confort", chaud: "Chaud" }[c.comfort];
  const detail = Object.entries({ ...groups, reserve: "Relance" }).map(([key, name]) =>
    gauge(key, name, percent(c[key]), trend(c[key], p?.[key]), track(c[key])),
  ).join("");
  return `<section class="tv-meters" aria-label="État du coureur">
    <div class="tv-gauge-list">
    ${gauge("water", "Hydratation", v.balanceMl == null ? "Indisponible" : signed(v.balanceMl) + " ml",
      trend(c.water, p?.water, ["Bilan en baisse", "Bilan en hausse"]),
      track(500 + c.water / 2, true),
      v.dilution > 0 ? ["Manque", "Excès · Risque de dilution"] : ["Manque", "Équilibre", "Excès"],
      v.dilution > 0 || c.water <= -1000)}
    ${gauge("carbs", "Glucides", percent(c.carbs), trend(c.carbs, p?.carbs), track(c.carbs))}
    ${gauge("gut", "Digestion", digestion[v.digestion] ?? "Indisponible", trend(c.gut, p?.gut),
      track(c.gut), [(v.absorbingMl ?? 0) + " ml à absorber", v.digestingG + " g à digérer"], v.digestion !== "comfortable")}
    ${gauge("comfort", "Thermique", temperature ?? "En attente",
      trend(position, thermal[p?.comfort], ["Plus froid", "Plus chaud"]),
      position == null ? '<div class="tv-track" aria-hidden="true"></div>' : track(position, true), ["Froid", "Confort", "Chaud"])}
    ${gauge("fresh", "Fraîcheur", (!compact && c[weak] < 995 ? groups[weak] + " · " : "") + percent(c[weak]),
      trend(c[weak], p && p[weakest(p)]), track(c[weak]))}
    ${detail}
    </div>
    ${heart}
  </section>`;
}

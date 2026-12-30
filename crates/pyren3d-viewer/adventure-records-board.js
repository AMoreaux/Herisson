// Inputs are either the local journal or the approved summaries from
// adventure_records. Never infer a public rank from an on-device time.
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const decimal = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
export const number = (n) => (Number.isFinite(n) ? decimal.format(n) : "Inconnu");
export const duration = (s) =>
  Number.isFinite(s)
    ? [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
        .slice(s >= 3600 ? 0 : 1)
        .map((n) => String(n).padStart(2, "0"))
        .join(":")
    : "Non chronométré";
export const button = (op, title, id = "", revision) =>
  '<button type="button" data-ar="' +
  op +
  '" data-key="' +
  esc(id) +
  '"' +
  (revision != null ? ' data-revision="' + esc(revision) + '"' : "") +
  ">" +
  esc(title) +
  "</button>";
export const actions = (content) => '<div class="av-actions">' + content + "</div>";
export function choose(key, title, values, current, { filter = false, compact = filter } = {}) {
  const option = (value, text) =>
    '<option value="' + esc(value) + '" ' + (value === current ? "selected" : "") + ">" + esc(text) + "</option>";
  return (
    "<label>" +
    esc(title) +
    `<select data-filter="${key}"${compact ? ' class="rh-compact"' : ""}>` +
    (filter ? option("", "Tous") : "") +
    values.map(([k, label]) => option(String(k), label)).join("") +
    "</select></label>"
  );
}

const date = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const monthName = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "long" });
const season = ["Hiver", "Printemps", "Été", "Automne"];
const unique = (xs) => [...new Set(xs)];
const privateTrace = r => r.kind === "endurance" || r.kind === "traverse";
const team = (r) => r.conditions.team > 1;
const route = (r) => JSON.stringify([r.kind, r.from, r.to, r.via, team(r)]);
const event = (r) => (r.kind === "summit" ? JSON.stringify([r.kind, r.from, r.to, team(r)]) : route(r));
const label = (r) =>
  [r.startName || "Départ inconnu", ...(r.route || []), r.finishName || "Arrivée inconnue"].join(" → ");
const audience = (r) => (team(r) ? "Cordée" : "Solo");
const plural = (n, one, many = one + "s") => number(n) + " " + (n > 1 ? many : one);
const pairs = (rows) => [...new Map(rows)];
const sameValue = (value, needle) => String(value) === String(needle);
function calendar(r) {
  if (!Number.isFinite(r.at) || r.at <= 0 || r.at > 8640000000000) return {};
  const dayText = date.format(r.at * 1000);
  const [day, month, year] = dayText.split("/").map(Number);
  const thursday = new Date(Date.UTC(year, month - 1, day));
  thursday.setUTCDate(day + 4 - (thursday.getUTCDay() || 7));
  const y = thursday.getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(y, 0, 1)) / (7 * 86400000)) + 1;
  return {
    dayText,
    year,
    month,
    week: y + " S" + String(week).padStart(2, "0"),
    season: season[Math.floor((month % 12) / 3)],
  };
}

function snow(r) {
  const c = r.conditions;
  return r.metres > 0 && c.unknownM === 0 && Number.isFinite(c.snowM) && c.snowM >= 0
    ? Math.min(100, (100 * c.snowM) / r.metres)
    : null;
}
function distinct(rows) {
  const seen = new Set();
  return rows.filter((r) => {
    if (r.conditions.changed || r.published === false || r.assisted === true) return false;
    const k = JSON.stringify([r.id, event(r)]);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function ranked(rows, key) {
  let rank = 0,
    previous;
  return rows.map((r, i) => {
    if (r[key] !== previous) rank = i + 1;
    previous = r[key];
    return { ...r, rank };
  });
}
export function leaderboard(rows, reference, filters = {}) {
  const eligible = distinct(
    rows.filter((r) => {
      if (event(r) !== event(reference) || r.kind === "endurance" || !Number.isFinite(r.seconds) || r.seconds <= 0)
        return false;
      const c = r.conditions;
      const when = calendar(r);
      for (const k of ["year", "month", "week", "season"])
        if (filters[k] && !sameValue(when[k], filters[k])) return false;
      if (filters.weather && !(c.weather & Number(filters.weather))) return false;
      if (filters.light && !sameValue(c.light, filters.light)) return false;
      if (filters.team && !sameValue(c.team, filters.team)) return false;
      if (filters.via && (!Array.isArray(r.via) || route(r) !== filters.via)) return false;
      const fraction = snow(r);
      if (
        filters.snow &&
        (fraction == null ||
          (filters.snow === "none" ? fraction > 0 : filters.snow === "some" ? fraction === 0 : fraction < 50))
      )
        return false;
      return true;
    }),
  ).sort((a, b) => a.seconds - b.seconds || a.at - b.at);
  const best = new Map();
  for (const row of eligible) if (!best.has(row.runner)) best.set(row.runner, row);
  return { eligible, leaders: ranked([...best.values()], "seconds") };
}

// A team counts once per timed performance. For exploration the server
// supplies each participating hiker, including those who also climbed solo.
export function totals(board, metric, revision, summit, explorers) {
  const byRunner = new Map();
  const history = metric === "peaks" || metric === "count";
  const personal = history && Array.isArray(explorers);
  for (const row of personal ? explorers : distinct(board)) {
    if (row.catalogue !== revision || (!personal && row.conditions.team !== 1)) continue;
    const peak = personal ? row.summit : row.kind === "summit" ? row.to : null;
    const entry = byRunner.get(row.runner) || {
      name: row.name,
      runner: row.runner,
      mine: row.mine,
      score: null,
      peaks: new Set(),
    };
    if (metric === "count" && peak && peak === summit) entry.score = (entry.score || 0) + (personal ? row.count : 1);
    if (metric === "peaks" && peak) {
      entry.peaks.add(peak);
      entry.score = entry.peaks.size;
    }
    if (metric === "passport" && Number.isFinite(row.passportPct))
      entry.score = Math.max(entry.score || 0, row.passportPct);
    if (
      row.kind === "endurance" &&
      ["metres", "ascent"].includes(metric) &&
      Number.isFinite(row[metric]) &&
      row[metric] >= 0 &&
      (entry.score === null || row[metric] > entry.score)
    ) {
      entry.score = row[metric];
      entry.row = row;
    }
    if (entry.score !== null) byRunner.set(row.runner, entry);
  }
  return ranked(
    [...byRunner.values()].sort((a, b) => b.score - a.score),
    "score",
  );
}

const range = (values, unit) =>
  Array.isArray(values) && values.length === 2 && values.every(Number.isFinite)
    ? unique(values.map(number)).join(" à ") + " " + unit
    : "Non relevé";
const field = (key, value) => "<div><dt>" + esc(key) + "</dt><dd>" + esc(value) + "</dd></div>";
export function facts(row) {
  const c = row.conditions,
    when = calendar(row),
    fraction = snow(row);
  const sky = [c.weather & 1 ? "Sec" : "", c.weather & 2 ? "Pluie" : "", c.weather & 4 ? "Neige" : ""].filter(Boolean);
  return (
    '<dl class="ar-facts">' +
    [
      ["Départ", when.dayText ? [when.dayText, when.season, when.week].join(" · ") : "Date inconnue"],
      ["Itinéraire", label(row)],
      ["Distance", Number.isFinite(row.metres) ? number(row.metres) + " m" : "Non relevée"],
      ["D+", Number.isFinite(row.ascent) ? number(row.ascent) + " m" : "Non relevé"],
      ["Effectif", c.team ? (team(row) ? c.team + " personnes" : "Solo") : "Inconnu"],
      ["Luminosité", ["", "Jour", "Nuit", "Jour et nuit"][c.light] || "Inconnue"],
      [
        "Météo",
        (sky.length > 1 ? "Conditions variables · " : "") +
          (sky.join(", ") || "Inconnue") +
          (c.partial ? " · Relevé incomplet" : ""),
      ],
      ["Température", range(c.temperature, "°C")],
      ["Vent", range(c.wind, "km/h")],
      ["Neige et névé", fraction == null ? "Part inconnue" : number(fraction) + " %"],
      ...(Number.isFinite(row.packG) ? [["Charge au départ", number(row.packG) + " g"]] : []),
    ]
      .map(([k, v]) => field(k, v))
      .join("") +
    "</dl>"
  );
}
function resultLink(row, source, heading, score, caption) {
  return `<button type="button" class="ar-result" data-ar="facts" data-source="${source}" data-key="${esc(row.id)}" aria-haspopup="dialog">
    <span class="ar-rank"><strong>${esc(heading)}</strong><b>${esc(score)}</b></span>
    <small>${esc(caption)}</small>
  </button>`;
}

function performance(row, heading, controls, privateRow = false, scope = "rank") {
  const tags = [
    row.conditions.changed ? "Groupe modifié · hors classement" : "",
    privateRow && team(row) ? "Temps individuel en cordée" : "",
    row.kind === "endurance" ? "Expédition sans secours" : "",
    row.kind === "traverse" ? "Traversée · " + (row.via.length + 1) + " jours · " + (team(row) ? "Cordée de " + row.conditions.team : "Solo") : "",
    row.mine && scope === "rank" ? "Mon résultat" : "",
  ].filter(Boolean);
  return (
    '<section class="ar-attempt' +
    (privateRow ? " ar-private" : row.mine ? " ar-mine" : "") +
    '">' +
    resultLink(row, scope, heading, duration(row.seconds), label(row)) +
    (tags.length ? "<small>" + esc(tags.join(" · ")) + "</small>" : "") +
    (controls ? actions(controls) : "") +
    "</section>"
  );
}
function filtersPanel(rows, selected, filters) {
  const dates = rows.map(calendar);
  const periods = (k) =>
    unique(dates.map((d) => d[k]).filter(Boolean))
      .sort((a, b) => (Number.isInteger(a) ? a - b : a.localeCompare(b)))
      .map((v) => [v, k === "month" ? monthName.format(Date.UTC(2020, v - 1)) : v]);
  const paths = pairs(rows.filter((r) => Array.isArray(r.via)).map((r) => [route(r), label(r)]));
  const options = [
    ["season", "Saison", periods("season")],
    ["year", "Année", periods("year")],
    ["month", "Mois", periods("month")],
    ["week", "Semaine", periods("week")],
    [
      "weather",
      "Météo",
      [
        ["1", "Sec"],
        ["2", "Pluie"],
        ["4", "Neige"],
      ],
    ],
    [
      "light",
      "Luminosité",
      [
        ["1", "Jour"],
        ["2", "Nuit"],
        ["3", "Mixte"],
      ],
    ],
    [
      "snow",
      "Enneigement",
      [
        ["none", "Aucun"],
        ["some", "Avec neige"],
        ["half", "≥ 50 %"],
      ],
    ],
    ...(team(selected)
      ? [
          [
            "team",
            "Effectif",
            [
              [2, "Deux"],
              [3, "Trois"],
              [4, "Quatre"],
            ],
          ],
        ]
      : []),
    ...(paths.length > 1 || filters.via ? [["via", "Voie", paths]] : []),
  ];
  const count = Object.values(filters).filter(Boolean).length;
  return (
    '<section class="ar-criteria"><div class="ar-filter-title"><h4 tabindex="-1">Filtres' +
    (count ? " · " + count : "") +
    "</h4>" +
    (count ? '<button type="button" class="rh-quiet" data-ar="clear">Effacer les filtres</button>' : "") +
    '</div><div class="ar-filters">' +
    options
      .map(([k, title, val]) => {
        // Preserve a selected option when its last matching result is withdrawn.
        if (filters[k] && !val.some(([v]) => sameValue(v, filters[k]))) val.push([filters[k], "Plus de résultat"]);
        return choose(k, title, val, filters[k], { filter: true });
      })
      .join("") +
    "</div></section>"
  );
}
function privateRows(rows) {
  if (!rows.length) return "<p>Aucune tentative personnelle sur ce parcours.</p>";
  const timed = rows.filter((r) => !r.conditions.changed && !r.assisted && Number.isFinite(r.seconds) && r.seconds > 0)
    .sort((a, b) => a.seconds - b.seconds);
  const best = timed[0];
  const last = rows.at(-1);
  const previous = timed.find((r) => r !== last);
  const line = (r, title) =>
    performance(r, title, r.ghost ? button("local", "Courir avec ce fantôme", r.id) : "", true, "local");
  let out = best
    ? line(best, best === last ? "Record personnel · dernière tentative privée" : "Record personnel · privé")
    : "";
  if (last !== best) out += line(last, "Dernière tentative · privée");
  if (previous && timed.includes(last)) {
    const gain = Math.floor(previous.seconds) - Math.floor(last.seconds);
    if (gain >= 0)
      out = '<p class="ar-rank"><strong>' + (gain ? "Record personnel amélioré de " + duration(gain) : "Record personnel égalé") +
        "</strong><b>Précédent · " + duration(previous.seconds) + "</b></p>" + out;
  }
  return out;
}

function publicTimes(rows, selected, filters) {
  const general = leaderboard(rows, selected),
    { leaders, eligible } = leaderboard(rows, selected, filters);
  const overall = general.leaders[0];
  const mine = general.leaders.find((r) => r.mine),
    me = leaders.find((r) => r.mine);
  const group = team(selected);
  return (
    "<h3>Classement du jeu · " +
    audience(selected) +
    "</h3>" +
    (group
      ? "<small>Chrono collectif du départ du premier à l’arrivée du dernier. Le serveur multiplie le temps réel par 3,25, arrêts compris. Chaque cordée stable compte une fois.</small>"
      : "<small>Le chrono inclut les arrêts. Chaque aventurier compte une fois.</small>") +
    (overall
      ? '<p class="ar-rank"><strong>Record général du jeu</strong><b>' +
        duration(overall.seconds) +
        "</b></p>" +
        "<small>" +
        esc(overall.name) +
        (mine ? " · Mon rang général " + mine.rank + " sur " + general.leaders.length : "") +
        "</small>"
      : "<p>Aucun chrono public sur ce parcours.</p>") +
    filtersPanel(rows, selected, filters) +
    '<p role="status">' +
    plural(eligible.length, "tentative") +
    " · " +
    (group ? plural(leaders.length, "cordée") : plural(leaders.length, "concurrent")) +
    (me ? " · Mon rang " + me.rank : "") +
    "</p>" +
    (leaders.length ? "" : "<p>Aucun résultat vérifié pour cette sélection.</p>") +
    leaders
      .map((r) =>
        performance(
          r,
          "#" + r.rank + " " + r.name,
          r.ghost && !group ? button("public", "Courir avec ce fantôme", r.id, r.revision) : "",
        ),
      )
      .join("")
  );
}

function statistics(online, state, view, summit, summitName) {
  let out = "<h3>Endurance et exploration</h3>";
  const stamped = state.peaks?.filter((p) => p.visited).length;
  out +=
    '<dl class="ar-facts ar-private">' +
    field("Plus longue expédition", number(state.longest / 1000) + " km") +
    field("D+ maximal", number(state.highest) + " m") +
    (Number.isFinite(stamped) ? field("Sommets gravis", number(stamped)) : "") +
    (state.total ? field("Passeport", number((100 * state.visited) / state.total) + " %") : "") +
    "</dl>" +
    "<small>Mes records privés. L’endurance ne compte que les expéditions terminées sans secours.</small>";
  const personal = state.attempts.filter((r) => r.kind === "endurance").reverse();
  const metrics = personal.length ? [["personal", "Mes expéditions sans secours"]] : [];
  if (online.ready) {
    metrics.push(
      ["metres", "Distance en une expédition"],
      ["ascent", "D+ en une expédition"],
      ...(summit ? [["count", "Ascensions de ce sommet"]] : []),
      ["peaks", "Sommets distincts"],
      ["passport", "Passeport complété"],
    );
  }
  if (!metrics.length) return out;
  if (!metrics.some(([key]) => key === view.metric)) view.metric = metrics[0][0];
  const key = view.metric;
  out += metrics.length > 1
    ? choose("metric", "Tableau", metrics, key, { compact: true })
    : "<h4>Mes expéditions sans secours</h4>";
  if (key === "personal") {
    return out + "<p>" + plural(personal.length, "expédition") + "</p>" +
      personal.map((r) =>
        performance(r, "D+ " + number(r.ascent) + " m · " + number(r.metres / 1000) + " km", "", true, "expedition"),
      ).join("");
  }
  const versions = unique([state.catalogue, ...online.board.map((r) => r.catalogue)].filter(Boolean));
  if (!versions.includes(view.catalogue)) view.catalogue = versions[0];
  if (versions.length > 1)
    out += choose("catalogue", "Version du catalogue", versions.map((v) => [v, v]), view.catalogue, { compact: true });
  else if (view.catalogue) out += "<small>Catalogue du " + esc(view.catalogue) + "</small>";
  const rows = totals(online.board, key, view.catalogue, summit, online.explorers);
  out += "<p>" + (key === "count" ? esc(summitName) + " · " : "") + plural(rows.length, "concurrent") + "</p>";
  return out + (rows.map((r) => {
    const value = number(r.score) + (key === "passport" ? " %" : ["metres", "ascent"].includes(key) ? " m" : "");
    const label = "#" + r.rank + " " + r.name + (r.mine ? " · Moi" : "");
    return r.row
      ? resultLink(r.row, key, label, value, "Fiche · " + duration(r.row.seconds))
      : '<div class="ar-rank"><strong>' + esc(label) + "</strong><b>" + value + "</b></div>";
  }).join("") || "<p>Aucun résultat public pour cette version du catalogue.</p>");
}

function consents(online) {
  let out =
    "<h3>Mes partages · " +
    plural(online.mine.length, "résultat vérifié", "résultats vérifiés") +
    "</h3><small>La publication est facultative. Retirer ton accord masque le résultat, le poids et le fantôme pour tout le monde.</small>";
  if (!online.mine.length)
    out += "<p>Aucun résultat vérifié à partager. Les tentatives jouées hors ligne restent privées.</p>";
  for (const r of [...online.mine].sort((a, b) => b.at - a.at)) {
    const group = team(r);
    const action = (op, title) => button(op, title, r.id, r.revision);
    const controls = [
      r.consent
        ? action("remove", group ? "Retirer mon accord" : "Retirer le chrono")
        : action("publish", group ? "Donner mon accord" : "Publier le chrono"),
      ...(r.consent && !group
        ? [
            privateTrace(r)
              ? ""
              : r.traceConsent
                ? action("hide", "Retirer le fantôme")
                : action("share", "Partager le fantôme"),
            r.weightConsent ? action("private", "Masquer le poids") : action("weight", "Montrer le poids"),
          ]
        : []),
    ].join("");
    const status = r.published ? "Publié" : r.consent ? "Accords en attente" : "Vérifié · privé";
    const heading = r.kind === "traverse" ? r.finishName + " · " : group ? "Cordée · " : "";
    out += performance(r, heading + status, controls, false, "mine");
    if (group)
      out +=
        "<small>Accord de tous requis" +
        (r.approvalCount != null ? " · " + number(r.approvalCount) + " sur " + number(r.conditions.team) : "") +
        ". La trace et les charges individuelles restent privées.</small>";
    else if (r.consent)
      out +=
        "<small>" +
        [
          privateTrace(r) ? "Trace privée" : r.traceConsent ? "Fantôme partagé" : "Fantôme privé",
          r.weightConsent ? "Poids public" : "Poids privé",
        ].join(" · ") +
        "</small>";
  }
  return out;
}

// Selecting a summit with no recorded approach must still open its guestbook.
export function boards(state, online, view, local = "") {
  const publicRows = distinct(online.board);
  const all = [...state.attempts, ...publicRows, ...online.mine].filter((r) => !privateTrace(r));
  const venues = pairs([
    ...(all.some((r) => r.kind === "segment") ? [["segments", "Segments"]] : []),
    ...all.filter((r) => r.kind === "summit").map((r) => [r.to, r.finishName || "Sommet"]),
    ...(state.peaks || []).map((p) => [p.id, p.name]),
  ]);
  if (!venues.some(([id]) => id === view.venue) || (!view.picked && !view.event && all.length)) {
    const first = all[0];
    view.venue = first?.kind === "summit" ? first.to : venues[0]?.[0];
  }
  const summit = view.venue === "segments" ? null : view.venue;
  const events = new Map(
    all
      .filter((r) => (summit ? r.kind === "summit" && r.to === summit : r.kind === "segment"))
      .map((r) => [event(r), r]),
  );
  if (!events.has(view.event)) {
    view.event = events.keys().next().value;
    view.filters = {};
  }
  const selected = events.get(view.event);
  let html = "<h3>Livre d’or et segments</h3>";
  if (venues.length)
    html += '<div class="ar-route">' + choose("venue", "Sommet ou segment", venues, view.venue) + "</div>";
  if (summit) {
    const attempts = publicRows.filter((r) => r.kind === "summit" && r.to === summit);
    if (online.ready)
      html +=
        "<p>" +
        plural(attempts.length, "ascension publique", "ascensions publiques") +
        " · " +
        plural(online.counts?.[summit] ?? 0, "aventurier distinct", "aventuriers distincts") +
        "</p>";
    else html += "<small>Le nombre d’ascensions publiques et les rangs nécessitent une connexion.</small>";
  }
  if (selected) {
    const options = [...events].map(([key, r]) => [
      key,
      (r.kind === "summit" ? r.startName || "Départ inconnu" : label(r)) + " · " + audience(r),
    ]);
    html +=
      '<div class="ar-route">' +
      choose("event", summit ? "Départ et catégorie" : "Parcours et catégorie", options, view.event) +
      "</div>";
    html += privateRows(state.attempts.filter((r) => event(r) === view.event));
    if (online.ready)
      html += publicTimes(
        publicRows.filter((r) => event(r) === view.event),
        selected,
        view.filters,
      );
  } else {
    html +=
      "<p>" +
      (summit ? "Aucun chrono disponible pour ce sommet. " : "") +
      "Le chrono démarre au premier pas depuis un départ ou un refuge. Rejoins un autre refuge, un col ou un sommet pour enregistrer une tentative.</p>";
  }
  const sections = [
    ["times", "Chronos", html],
    ["stats", "Endurance", statistics(online, state, view, summit, venues.find(([id]) => id === summit)?.[1])],
  ];
  if (online.ready) sections.push(["sharing", "Mes partages", consents(online)]);
  if (local) sections.push(["local", "Essais locaux", local]);
  if (!sections.some(([key]) => key === view.section)) view.section = "times";
  return '<nav class="ar-sections" aria-label="Rubriques des records">' +
    sections.map(([key, title]) =>
      `<button type="button" data-ar="section" data-key="${key}" aria-pressed="${view.section === key}">${title}</button>`
    ).join("") + "</nav>" +
    sections.map(([key, , body]) =>
      `<section data-ar-section="${key}"${view.section === key ? "" : " hidden"}>${body}</section>`
    ).join("\n");
}

// Full courses have their own replay. Stage records and local attempts can
// never create a public row, even when they cover every intermediate hut.
function leadingRows(leaders) {
  const rows = leaders.slice(0, 5);
  const own = leaders.find(r => r.mine);
  if (own && !rows.includes(own)) rows.push(own);
  return rows;
}

export function expeditionScores(start, stops, times, attempts, board, status, category = "solo") {
  const scores = (from, to, team) => {
    const ref = { kind: to.kind === "sommet" ? "summit" : "segment",
      from: from.id, to: to.id, via: [], conditions: { team } };
    return { leaders: leaderboard(board, ref).leaders, mine: leaderboard(attempts, ref).eligible[0] };
  };
  if (stops.length > 1) {
    const collective = category !== "solo";
    const reference = { kind: "traverse", from: start.id, to: stops.at(-1).id,
      via: stops.slice(0, -1).map(s => s.id), conditions: { team: collective ? 2 : 1 } };
    const size = ["2", "3", "4"].includes(category) ? Number(category) : 0;
    const { leaders } = leaderboard(board, reference, { team: size });
    if (collective) {
      const rows = leadingRows(leaders).map(r =>
        `<tr${r.mine ? ' class="av-own-time"' : ""}><td>${r.rank}</td>
          <td>${esc(r.name)}${r.mine ? "<small>Ma cordée</small>" : ""}</td>
          <td>${number(r.conditions.team)}</td><td>${duration(r.seconds)}</td></tr>`).join("");
      return `<p class="av-score-route">${esc(start.name)} → ${esc(stops.at(-1).name)}</p>
        <table class="av-rope-times"><caption>Classement des cordées · ${stops.length} jours</caption>
          <thead><tr><th>Rang</th><th>Cordée</th><th>Taille</th><th>Marche</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="4">${esc(status || "Aucune cordée classée sur cette traversée.")}</td></tr>`}</tbody></table>
        <p>Le temps retenu est celui du membre le plus lent, hors pauses et nuits.</p>
        <p>Chaque membre doit autoriser la publication dans le Carnet.</p>`;
    }
    const podium = leadingRows(leaders).map(r =>
      `<tr${r.mine ? ' class="av-own-time"' : ""}><td>${r.rank}</td><td>${esc(r.name)}${r.mine ? " (moi)" : ""}</td><td>${number(r.metres / 1000)} km</td><td>${duration(r.seconds)}</td></tr>`).join("");
    const personal = times.map((r, i) => `<tr><td>${i + 1}</td><td>${number(r.metres / 1000)} km</td><td>${number(r.up)} m</td><td>${duration(r.seconds)}</td></tr>`).join("");
    const legs = stops.map((to, i) => {
      const { leaders: [first], mine } = scores(stops[i - 1] || start, to, 1);
      return `<tr><th scope="row">${i + 1}. ${esc(to.name)}</th><td>${mine ? duration(mine.seconds) : "·"}</td>
        <td>${first ? duration(first.seconds) + "<small>" + esc(first.name) + "</small>" : "·"}</td></tr>`;
    }).join("");
    return `<p class="av-score-route">${esc(start.name)} → ${esc(stops.at(-1).name)}</p>
      <table><caption>Classement public · ${stops.length} jours · Solo</caption>
        <thead><tr><th>Rang</th><th>Aventurier</th><th>Distance</th><th>Marche</th></tr></thead>
        <tbody>${podium || `<tr><td colspan="4">${esc(status || "Aucun chrono publié sur cette traversée.")}</td></tr>`}</tbody></table>
      <p>Temps de marche en jeu, hors pauses et nuits. Seules les traversées vérifiées et publiées sont classées.</p>
      <table><caption>Mes meilleurs temps</caption>
        <thead><tr><th>Rang</th><th>Distance</th><th>D+</th><th>Marche</th></tr></thead>
        <tbody>${personal || '<tr><td colspan="4">Aucune traversée terminée sans secours.</td></tr>'}</tbody></table>
      <table><caption>Records par étape · Solo</caption>
        <thead><tr><th>Arrivée</th><th>Moi</th><th>Public</th></tr></thead><tbody>${legs}</tbody></table>`;
  }
  const table = (from, to, team) => {
    const { leaders, mine } = scores(from, to, team);
    const rows = leadingRows(leaders);
    const category = team > 1 ? "Cordée" : "Solo";
    return `<table><caption>${esc(from.name)} → ${esc(to.name)} · ${category}</caption>
      <thead><tr><th>Rang</th><th>Aventurier</th><th>Temps</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${r.rank}</td><td>${esc(r.name)}${r.mine ? " (moi)" : ""}</td><td>${duration(r.seconds)}</td></tr>`).join("") ||
        `<tr><td colspan="3">${esc(status || "Aucun chrono publié")}</td></tr>`}</tbody>
      <tfoot><tr><th colspan="2">Mon meilleur temps</th><td>${mine ? duration(mine.seconds) : "Aucun"}</td></tr></tfoot></table>`;
  };
  return table(start, stops[0], 1) + (stops[0].kind === "sommet" ? table(start, stops[0], 2) : "") +
    "<p>Le classement public regroupe les chronos vérifiés et publiés.</p>";
}

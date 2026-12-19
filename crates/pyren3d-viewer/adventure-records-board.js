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
export function choose(key, title, values, current, blank = "Tous") {
  const option = (value, text) =>
    '<option value="' + esc(value) + '" ' + (value === current ? "selected" : "") + ">" + esc(text) + "</option>";
  return (
    "<label>" +
    esc(title) +
    '<select data-filter="' +
    key +
    '">' +
    (blank ? option("", blank) : "") +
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
function performance(row, heading, controls, privateRow = false, scope = "rank") {
  const tags = [
    row.conditions.changed ? "Groupe modifié · hors classement" : "",
    privateRow && team(row) ? "Temps individuel en cordée" : "",
    row.kind === "endurance" ? "Expédition sans secours" : "",
    row.mine && scope === "rank" ? "Mon résultat" : "",
  ].filter(Boolean);
  return (
    '<section class="ar-attempt' +
    (privateRow ? " ar-private" : row.mine ? " ar-mine" : "") +
    '">' +
    '<div class="ar-rank"><strong>' +
    esc(heading) +
    "</strong><b>" +
    duration(row.seconds) +
    "</b></div>" +
    (tags.length ? "<small>" + esc(tags.join(" · ")) + "</small>" : "") +
    '<details data-ar-pane="' +
    esc(scope + row.id) +
    '"><summary>' +
    esc(label(row)) +
    "</summary>" +
    facts(row) +
    "</details>" +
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
        ["half", "Au moins 50 %"],
      ],
    ],
    ...(paths.length > 1 || filters.via ? [["via", "Voie", paths]] : []),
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
  ];
  const count = Object.values(filters).filter(Boolean).length;
  return (
    '<details data-ar-pane="filters" ' +
    (count ? "open" : "") +
    "><summary>Filtrer les résultats" +
    (count ? " · " + count : "") +
    '</summary><div class="ar-filters">' +
    options
      .map(([k, title, val]) => {
        // Preserve a selected option when its last matching result is withdrawn.
        if (filters[k] && !val.some(([v]) => sameValue(v, filters[k]))) val.push([filters[k], "Plus de résultat"]);
        return choose(k, title, val, filters[k]);
      })
      .join("") +
    "</div>" +
    actions(button("clear", "Effacer les filtres")) +
    "</details>"
  );
}
function privateRows(rows) {
  if (!rows.length) return "<p>Aucune tentative personnelle sur ce parcours.</p>";
  const best = rows.filter((r) => !r.conditions.changed).sort((a, b) => a.seconds - b.seconds)[0];
  const last = rows.at(-1);
  const line = (r, title) =>
    performance(r, title, r.ghost ? button("local", "Courir avec ce fantôme", r.id) : "", true, "local");
  let out = best
    ? line(best, best === last ? "Record personnel · dernière tentative privée" : "Record personnel · privé")
    : "";
  if (last !== best) out += line(last, "Dernière tentative · privée");
  return out;
}

function publicTimes(rows, selected, filters) {
  const general = leaderboard(rows, selected),
    { leaders, eligible } = leaderboard(rows, selected, filters);
  const overall = general.leaders[0],
    fastest = leaders[0];
  const mine = general.leaders.find((r) => r.mine),
    me = leaders.find((r) => r.mine);
  const group = team(selected);
  return (
    "<h3>Classement du jeu · " +
    audience(selected) +
    "</h3>" +
    (group
      ? "<small>Chrono collectif du départ du premier à l’arrivée du dernier. Le serveur multiplie le temps réel par 3,25, arrêts compris. Chaque cordée stable compte une fois.</small>"
      : "<small>Temps simulés, arrêts compris. Chaque aventurier compte une fois.</small>") +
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
    "<p>" +
    plural(eligible.length, "tentative") +
    " · " +
    (group ? plural(leaders.length, "cordée") : plural(leaders.length, "concurrent")) +
    (me ? " · Mon rang " + me.rank : "") +
    "</p>" +
    (fastest
      ? '<p class="ar-rank"><strong>Meilleur temps de la sélection</strong><b>' + duration(fastest.seconds) + "</b></p>"
      : "<p>Aucun résultat vérifié pour cette sélection.</p>") +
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

function statistics(online, state, view, summit) {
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
  if (personal.length)
    out +=
      '<details data-ar-pane="endurance"><summary>Mes expéditions sans secours · ' +
      personal.length +
      "</summary>" +
      personal
        .map((r) =>
          performance(r, "D+ " + number(r.ascent) + " m · " + number(r.metres / 1000) + " km", "", true, "expedition"),
        )
        .join("") +
      "</details>";
  if (!online.ready) return out;
  const versions = unique([state.catalogue, ...online.board.map((r) => r.catalogue)].filter(Boolean));
  if (!versions.includes(view.catalogue)) view.catalogue = versions[0];
  if (versions.length > 1)
    out += choose(
      "catalogue",
      "Version du catalogue",
      versions.map((v) => [v, v]),
      view.catalogue,
      null,
    );
  else if (view.catalogue) out += "<small>Catalogue du " + esc(view.catalogue) + "</small>";
  const metrics = [
    ["metres", "Distance en une expédition"],
    ["ascent", "D+ en une expédition"],
    ...(summit ? [["count", "Ascensions de ce sommet"]] : []),
    ["peaks", "Sommets distincts"],
    ["passport", "Passeport complété"],
  ];
  for (const [key, name] of metrics) {
    const rows = totals(online.board, key, view.catalogue, summit, online.explorers);
    out +=
      '<details data-ar-pane="' +
      key +
      '"><summary>' +
      name +
      " · " +
      plural(rows.length, "concurrent") +
      "</summary>" +
      (rows
        .map((r) => {
          const value = number(r.score) + (key === "passport" ? " %" : ["metres", "ascent"].includes(key) ? " m" : "");
          const label = "#" + r.rank + " " + r.name + (r.mine ? " · Moi" : "");
          return (
            '<div class="ar-rank"><strong>' +
            esc(label) +
            "</strong><b>" +
            value +
            "</b></div>" +
            (r.row
              ? '<details data-ar-pane="' +
                esc(key + r.row.id) +
                '"><summary>Fiche · ' +
                duration(r.row.seconds) +
                "</summary>" +
                facts(r.row) +
                "</details>"
              : "")
          );
        })
        .join("") || "<p>Aucun résultat public pour cette version du catalogue.</p>") +
      "</details>";
  }
  return out;
}

function consents(online) {
  if (!online.ready) return "";
  let out =
    '<details data-ar-pane="sharing"><summary>Mes partages · ' +
    plural(online.mine.length, "résultat vérifié", "résultats vérifiés") +
    "</summary><small>La publication est facultative. Retirer ton accord masque le résultat, le poids et le fantôme pour tout le monde.</small>";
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
            r.kind === "endurance"
              ? ""
              : r.traceConsent
                ? action("hide", "Retirer le fantôme")
                : action("share", "Partager le fantôme"),
            r.weightConsent ? action("private", "Masquer le poids") : action("weight", "Montrer le poids"),
          ]
        : []),
    ].join("");
    const status = r.published ? "Publié" : r.consent ? "Accords en attente" : "Vérifié · privé";
    out += performance(r, (group ? "Cordée · " : "") + status, controls, false, "mine");
    if (group)
      out +=
        "<small>Accord de tous requis" +
        (r.approvalCount != null ? " · " + number(r.approvalCount) + " sur " + number(r.conditions.team) : "") +
        ". La trace et les charges individuelles restent privées.</small>";
    else if (r.consent)
      out +=
        "<small>" +
        [
          r.kind === "endurance" ? "Trace privée" : r.traceConsent ? "Fantôme partagé" : "Fantôme privé",
          r.weightConsent ? "Poids public" : "Poids privé",
        ].join(" · ") +
        "</small>";
  }
  return out + "</details>";
}

// Selecting a summit with no recorded approach must still open its guestbook.
export function boards(state, online, view) {
  const publicRows = distinct(online.board);
  const all = [...state.attempts, ...publicRows, ...online.mine].filter((r) => r.kind !== "endurance");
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
  let html = consents(online) + "<h3>Livre d’or et segments</h3>";
  if (venues.length)
    html += '<div class="ar-route">' + choose("venue", "Sommet ou segment", venues, view.venue, null) + "</div>";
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
      choose("event", summit ? "Départ et catégorie" : "Parcours et catégorie", options, view.event, null) +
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
  return html + statistics(online, state, view, summit);
}

// Only the server can introduce a result into the public board. Personal
// records stay on the device until the ordinary private save is synchronized.
import { accountId } from "./access.js";
import { currentClient } from "./auth.js";
import { member, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./project.js";

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const number = (n) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(n);
const duration = (s) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .slice(s >= 3600 ? 0 : 1)
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
const unique = (xs) => [...new Set(xs)];
const date = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Madrid",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const season = ["Hiver", "Printemps", "Été", "Automne"];
const route = (r) => JSON.stringify([r.kind, r.from, r.to, r.via, r.conditions.team > 1]);
const label = (r) =>
  [r.startName, ...r.route, r.finishName].join(" → ") + (r.conditions.team > 1 ? " · Cordée" : " · Solo");
const weekMs = 7 * 86400000;
function calendar(r) {
  const [day, month, year] = date
    .format(r.at * 1000)
    .split("/")
    .map(Number);
  const thursday = new Date(Date.UTC(year, month - 1, day));
  thursday.setUTCDate(day + 4 - (thursday.getUTCDay() || 7));
  const y = thursday.getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(y, 0, 1)) / weekMs) + 1;
  return { year, month, week: y + " S" + String(week).padStart(2, "0"), season: season[Math.floor((month % 12) / 3)] };
}
function share(r) {
  const c = r.conditions;
  return r.metres > 0 && c.unknownM === 0 ? Math.min(100, (100 * c.snowM) / r.metres) : null;
}

// A summit may be approached by different paths. Ordered segment controls
// and direction remain part of that leaderboard's identity.
function event(r) {
  return r.kind === "summit" ? JSON.stringify([r.kind, r.from, r.to, r.conditions.team > 1]) : route(r);
}
export function leaderboard(rows, reference, filters = {}) {
  const eligible = rows.filter((r) => {
    if (event(r) !== event(reference) || r.conditions.changed) return false;
    const c = r.conditions,
      when = calendar(r);
    for (const k of ["year", "month", "week", "season"])
      if (filters[k] && String(when[k]) !== String(filters[k])) return false;
    if (filters.weather && !(c.weather & Number(filters.weather))) return false;
    if (filters.light && String(c.light) !== filters.light) return false;
    if (filters.team && String(c.team) !== filters.team) return false;
    if (filters.via && route(r) !== filters.via) return false;
    const snow = share(r);
    if (
      filters.snow &&
      (snow == null || (filters.snow === "none" ? snow > 0 : filters.snow === "some" ? snow === 0 : snow < 50))
    )
      return false;
    return true;
  });
  const best = new Map();
  for (const r of eligible.sort((a, b) => a.seconds - b.seconds || a.at - b.at)) {
    if (!best.has(r.runner)) best.set(r.runner, r);
  }
  let rank = 0,
    previous;
  return {
    eligible,
    leaders: [...best.values()].map((r, i) => {
      if (r.seconds !== previous) rank = i + 1;
      previous = r.seconds;
      return { ...r, rank };
    }),
  };
}

// Accumulate only approved rows. Distinct summit and passport counts
// compare one catalogue revision and never reconstruct a private track.
export function totals(board, metric, revision, summit) {
  const byRunner = new Map();
  for (const row of board) {
    if (row.conditions.changed || row.conditions.team !== 1 || row.catalogue !== revision) continue;
    const r = byRunner.get(row.runner) || { name: row.name, runner: row.runner, score: 0, peaks: new Set() };
    if (metric === "count" && row.kind === "summit" && row.to === summit) r.score += 1;
    if (metric === "peaks" && row.kind === "summit") {
      r.peaks.add(row.to);
      r.score = r.peaks.size;
    }
    if (metric === "passport") r.score = Math.max(r.score, row.passportPct || 0);
    if (row.kind === "endurance" && ["metres", "ascent"].includes(metric)) r.score = Math.max(r.score, row[metric]);
    if (r.score > 0) byRunner.set(row.runner, r);
  }
  return [...byRunner.values()].sort((a, b) => b.score - a.score);
}

function statistics(board, selected) {
  const title = {
    metres: "Distance en une expédition",
    ascent: "D+ en une expédition",
    count: "Ascensions de ce sommet",
    peaks: "Sommets distincts",
    passport: "Passeport",
  };
  const revision = selected?.catalogue || board[0]?.catalogue;
  return Object.entries(title)
    .map(([key, name]) => {
      const rows = totals(board, key, revision, selected?.to);
      if (!rows.length) return "";
      return (
        "<details><summary>" +
        name +
        "</summary>" +
        rows
          .map(
            (r, i) =>
              '<p class="ar-rank"><strong>#' +
              (i + 1) +
              " " +
              esc(r.name) +
              "</strong><b>" +
              number(r.score) +
              (key === "passport" ? " %" : ["metres", "ascent"].includes(key) ? " m" : "") +
              "</b></p>",
          )
          .join("") +
        "</details>"
      );
    })
    .join("");
}

async function remote(owner, body = {}) {
  const auth = currentClient()?.auth;
  if (!auth || !owner) throw new Error("Compte requis.");
  const { data, error } = await auth.getSession();
  const user = data?.session?.user;
  if (error || user?.id !== owner || !member(user) || accountId() !== owner) throw new Error("La session a changé.");
  const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/adventure_records", {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: "Bearer " + data.session.access_token,
    },
    body: JSON.stringify({ p_owner: owner, ...body }),
  });
  if (!response.ok || accountId() !== owner)
    throw new Error("Classement indisponible. Tes records personnels restent accessibles.");
  return response.json();
}

const button = (op, title, id = "") =>
  '<button type="button" data-ar="' + op + '" data-key="' + esc(id) + '">' + esc(title) + "</button>";
const actions = (content) => '<div class="av-actions">' + content + "</div>";
function choose(key, title, values, current, blank = "Tous") {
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
const range = (values, unit) => (values ? unique(values.map(number)).join(" à ") + " " + unit : "Non relevé");

function facts(row) {
  const c = row.conditions;
  const rain = [c.weather & 1 ? "Sec" : "", c.weather & 2 ? "Pluie" : "", c.weather & 4 ? "Neige" : ""].filter(Boolean);
  const snow = share(row);
  return (
    "<small>" +
    esc(label(row)) +
    "</small><small>" +
    esc(
      [
        date.format(row.at * 1000),
        number(row.metres) + " m",
        "D+ " + number(row.ascent) + " m",
        c.team > 1 ? c.team + " personnes" : "Solo",
        c.changed ? "Groupe modifié" : "",
        ["", "Jour", "Nuit", "Jour et nuit"][c.light],
        rain.length > 1 ? "Conditions variables" : "",
        ...rain,
        c.partial ? "Relevé incomplet" : "",
        range(c.temperature, "°C"),
        range(c.wind, "km/h"),
        snow == null ? "Enneigement inconnu" : number(snow) + " % sur neige",
        row.packG != null ? "Sac " + number(row.packG) + " g" : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ) +
    "</small>"
  );
}
function performance(row, heading, controls) {
  return (
    '<section class="ar-attempt"><div class="ar-rank"><strong>' +
    esc(heading) +
    "</strong><b>" +
    duration(row.seconds) +
    "</b></div>" +
    facts(row) +
    (controls ? actions(controls) : "") +
    "</section>"
  );
}

let watch;
const refreshMs = 12000;
// A shared ghost lives only in memory. An unavailable or withdrawn trace
// must go away even when the owner changed consent on another device.
function stopWatch() {
  if (watch) clearInterval(watch.timer);
  watch = undefined;
}
function revoke(subscription) {
  if (!subscription || subscription !== watch) return;
  stopWatch();
  try {
    const { command, id } = subscription;
    if (command("info", { view: "records" }).records.selected === id) command("ghost", { id: "" });
  } catch {}
}
function subscribe(owner, row, command, rpc) {
  stopWatch();
  // Compare subscriptions by identity, even when reselecting the same row.
  const subscription = (watch = { id: row.id, command, checking: false });
  subscription.timer = setInterval(async () => {
    if (subscription !== watch || subscription.checking) return;
    subscription.checking = true;
    try {
      if (command("info", { view: "records" }).records.selected !== row.id) return stopWatch();
      if ((await rpc(owner, { p_action: "check", p_id: row.id, p_revision: row.revision })).available) return;
    } catch {
    } finally {
      subscription.checking = false;
    }
    revoke(subscription);
  }, refreshMs);
}

export function records(content, state, command, notice, { owner = accountId(), rpc = remote } = {}) {
  const root = document.createElement("section");
  root.className = "av-records";
  content.replaceChildren(root);
  let filters = {},
    current = "",
    online = { board: [], mine: [] },
    status = owner ? "Chargement des résultats vérifiés…" : "Connecte-toi pour comparer les résultats publics.";
  let pending = false,
    intensity = "65",
    replay = null,
    revision = 0,
    refreshing = false;
  const visible = () => root.isConnected && root.closest("dialog")?.open !== false;
  const hut = "refuge:way/220270171";
  const starts = { "start:besurta-sentier": "Sentier de La Rencluse", "parking:way/1530149422": "La Besurta" };
  const practice = Object.hasOwn(starts, state.origin);
  const localServer = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);
  const local = state.attempts;
  function show() {
    const available = [...local, ...online.board, ...online.mine];
    const events = new Map(available.map((r) => [event(r), r]));
    if (!events.has(current)) current = events.keys().next().value || "";
    const selected = events.get(current);
    const matching = available.filter((r) => event(r) === current);
    let html =
      "<h3>Mes expéditions sans secours</h3><p>" +
      number(state.longest / 1000) +
      " km au maximum · D+ " +
      number(state.highest) +
      " m</p>";
    if (state.selected)
      html += actions(button("off", "Masquer le fantôme")) + (state.gap ? "<small>" + esc(state.gap) + "</small>" : "");
    if (practice) {
      html +=
        "<h3>Parcours de référence</h3><p>" +
        esc(starts[state.origin]) +
        " → La Rencluse</p>" +
        actions(button("gps", "Suivre le parcours au GPS"));
      if (localServer)
        html +=
          "<details " +
          (replay ? "open" : "") +
          "><summary>Rejeu local du serveur</summary>" +
          "<p>Personnage de départ, météo estivale. La référence ne crée ni gain ni classement.</p>" +
          choose(
            "intensity",
            "Intensité de la référence",
            [50, 65, 70, 80, 90, 100].map((n) => [n, n + " %"]),
            intensity,
            null,
          ) +
          actions(button("simulate", "Calculer un fantôme")) +
          (replay
            ? "<p>" +
              number(replay.metres) +
              " m · D+ " +
              number(replay.ascent) +
              " m · " +
              duration(replay.seconds) +
              " simulées</p>" +
              actions(button("race", "Courir avec ce fantôme"))
            : "") +
          "</details>";
    }
    if (selected) {
      const options = [...events].map(([key, r]) => [
        key,
        r.kind === "summit"
          ? r.startName + " → " + r.finishName + (r.conditions.team > 1 ? " · Cordée" : " · Solo")
          : label(r),
      ]);
      html += '<div class="ar-route">' + choose("event", "Parcours", options, current, null) + "</div>";
      const attempts = local.filter((r) => event(r) === current);
      if (selected.kind === "summit") {
        const ascents = online.board.filter((r) => r.kind === "summit" && r.to === selected.to);
        html +=
          "<p>" +
          ascents.length +
          " ascensions publiques · " +
          (online.counts?.[selected.to] || 0) +
          " aventuriers distincts</p>";
      }
      const personal = attempts.filter((r) => !r.conditions.changed).sort((a, b) => a.seconds - b.seconds)[0];
      const last = attempts.at(-1);
      const privateRow = (r, label) =>
        performance(r, label, r.ghost ? button("local", "Courir avec ce fantôme", r.id) : "");
      if (personal) html += privateRow(personal, "Record personnel · privé");
      if (last && last !== personal) html += privateRow(last, "Dernière tentative · privée");
      const values = (key) =>
        unique(matching.map((r) => calendar(r)[key]))
          .sort()
          .map((v) => [v, v]);
      const paths = [...new Map(matching.map((r) => [route(r), label(r)]))];
      html +=
        '<h3>Classement du jeu</h3><div class="ar-filters">' +
        [
          ["season", "Saison", values("season")],
          ["year", "Année", values("year")],
          ["month", "Mois", values("month")],
          ["week", "Semaine", values("week")],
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
          ...(paths.length > 1 ? [["via", "Voie", paths]] : []),
          ...(selected.conditions.team > 1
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
        ]
          .map(([k, title, val]) => choose(k, title, val, filters[k]))
          .join("") +
        "</div>";
      const general = leaderboard(online.board, selected);
      const { leaders, eligible } = leaderboard(online.board, selected, filters);
      const me = leaders.find((r) => r.mine);
      html +=
        "<p>" +
        eligible.length +
        " résultats · " +
        leaders.length +
        " concurrents" +
        (me ? " · Mon rang " + me.rank : "") +
        "</p>";
      if (general.leaders[0]) html += "<small>Record général · " + duration(general.leaders[0].seconds) + "</small>";
      if (leaders[0]) html += "<small>Meilleur temps de la sélection · " + duration(leaders[0].seconds) + "</small>";
      html +=
        leaders
          .map((r) =>
            performance(
              r,
              "#" + r.rank + " " + r.name,
              r.ghost ? button("public", "Courir avec ce fantôme", r.id) : "",
            ),
          )
          .join("") || "<p>Aucun résultat vérifié pour cette sélection.</p>";
    } else {
      html +=
        "<p>Le chrono démarre sur le sentier de La Rencluse, à La Besurta ou au refuge. Rejoins un autre refuge, un col ou un sommet pour enregistrer ta première tentative.</p>";
    }
    const stats = statistics(online.board, selected);
    if (stats) html += "<h3>Endurance et exploration</h3>" + stats;
    html +=
      "<small>" +
      esc(status) +
      "</small><h3>Mes partages</h3><p>Une tentative locale reste privée. Seuls les parcours vérifiés par le serveur peuvent être publiés. Le poids et le fantôme se partagent séparément.</p>";
    for (const r of online.mine) {
      const controls =
        button(r.consent ? "remove" : "publish", r.consent ? "Retirer mon accord" : "Publier le chrono", r.id) +
        (r.consent && r.conditions.team === 1
          ? button(
              r.traceConsent ? "hide" : "share",
              r.traceConsent ? "Retirer le fantôme" : "Partager le fantôme",
              r.id,
            )
          : "") +
        (r.consent && r.conditions.team === 1
          ? button(
              r.weightConsent ? "private" : "weight",
              r.weightConsent ? "Masquer le poids" : "Montrer le poids",
              r.id,
            )
          : "");
      html += performance(r, r.published ? "Publié" : r.consent ? "Accords en attente" : "Vérifié · privé", controls);
    }
    root.innerHTML = html;
  }

  async function refresh(fields) {
    const seq = ++revision,
      subscription = watch;
    refreshing = true;
    const before = status + JSON.stringify(online);
    const selected = state.selected;
    try {
      const response = await rpc(owner, fields);
      if (seq !== revision || !visible()) return;
      online = response;
      status = online.conflict
        ? "Ce résultat a changé sur un autre appareil. Vérifie les accords."
        : "Temps bruts, arrêts compris.";
      if (subscription && !online.board.some((r) => r.id === subscription.id && r.ghost)) revoke(subscription);
    } catch (error) {
      if (seq !== revision || !visible()) return;
      status = error.message;
      online = { board: [], mine: [] };
    } finally {
      if (seq === revision) refreshing = false;
    }
    try {
      state.selected = command("info", { view: "records" }).records.selected;
    } catch {}
    if (before !== status + JSON.stringify(online) || selected !== state.selected) show();
  }
  root.onchange = (e) => {
    const key = e.target.dataset.filter;
    if (key === "intensity") {
      intensity = e.target.value;
      replay = null;
      show();
      root.querySelector("details").open = true;
      return;
    }
    if (key === "event") {
      current = e.target.value;
      filters = {};
    } else if (key) filters[key] = e.target.value;
    show();
  };
  root.onclick = async (e) => {
    const el = e.target.closest("[data-ar]");
    if (!el || pending) return;
    const { ar, key } = el.dataset;
    pending = true;
    try {
      if (ar === "simulate" && practice && localServer) {
        const requestedIntensity = intensity;
        el.disabled = true;
        try {
          const reply = await fetch("http://127.0.0.1:4897/replay", {
            method: "POST",
            credentials: "omit",
            redirect: "error",
            signal: AbortSignal.timeout(22000),
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ from: state.origin, intensity: Number(intensity) }),
          });
          const row = await reply.json();
          if (requestedIntensity !== intensity || !visible()) return;
          if (!reply.ok || row.from !== state.origin || row.to !== hut || !Array.isArray(row.trace)) throw new Error();
          replay = row;
          show();
        } catch {
          notice("Serveur de rejeu local indisponible sur le port 4897.");
        } finally {
          el.disabled = false;
        }
      } else if (ar === "gps" || ar === "race") {
        if (ar === "race" && replay) {
          command("ghost", { id: replay.id, public: replay });
          stopWatch();
          state.selected = replay.id;
        }
        command("gps", { id: hut });
        document.querySelector?.('#rh-pause[data-label="Reprendre"]')?.click();
        root.closest("dialog")?.close();
      } else if (["off", "local", "public"].includes(ar)) {
        const row = online.board.find((r) => r.id === key);
        let trace;
        if (ar === "public") {
          trace = await rpc(owner, { p_action: "trace", p_id: key, p_revision: row.revision });
          if (!visible()) return;
          if (!trace?.trace) throw new Error("Ce fantôme n’est plus disponible.");
        }
        command("ghost", { id: key, public: trace });
        stopWatch();
        if (trace) subscribe(owner, row, command, rpc);
        state.selected = key;
        state.gap = null;
        show();
        notice(key ? "Fantôme sélectionné. Il partira au même départ." : "Fantôme masqué.");
      } else {
        const row = online.mine.find((r) => r.id === key);
        if (row) await refresh({ p_action: ar, p_id: key, p_revision: row.revision });
      }
    } catch (error) {
      notice(error.message);
    } finally {
      pending = false;
    }
  };
  show();
  if (owner) {
    void refresh({});
    const timer = setInterval(() => {
      if (!visible()) return clearInterval(timer);
      if (!pending && !refreshing) return refresh({});
    }, refreshMs);
  }
}

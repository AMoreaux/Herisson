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

async function trialRequest(body) {
  const response = await fetch("http://127.0.0.1:4897/trial", {
    method: "POST",
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(22000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(response.status === 404 ? "Tentative expirée." : "Commande refusée.");
  return response.json();
}

// A private trial has its own athlete and clock. The local game is never
// advanced with positions returned by the verifier.
function trialMap(route, position) {
  const x = route.map((p) => p[0]),
    y = route.map((p) => p[1]);
  const left = Math.min(...x),
    top = Math.max(...y);
  const width = Math.max(...x) - left,
    height = top - Math.min(...y);
  const scale = Math.min(98 / Math.max(1, width), 118 / Math.max(1, height));
  const xy = (p) =>
    [58 + scale * (p[0] - left - width / 2), 69 + scale * (top - p[1] - height / 2)].map((n) => n.toFixed(1));
  const dot = (p, r, color) => {
    const [x, y] = xy(p);
    return (
      '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + color + '" stroke="#0c1b27" stroke-width="2"/>'
    );
  };
  return (
    '<svg viewBox="0 0 116 138" aria-label="Progression vers le refuge" role="img">' +
    '<polyline points="' +
    route.map(xy).join(" ") +
    '" fill="none" stroke="#88adc4" stroke-width="3" stroke-linejoin="round"/>' +
    dot(route[0], 4, "white") +
    dot(route.at(-1), 6, "#ffca73") +
    dot(position, 6, "#50e5c4") +
    "</svg>"
  );
}

export function privateTrial({ origin, starts, visible, paint, notice, pauseGame = () => {}, request = trialRequest }) {
  let from = Object.hasOwn(starts, origin) ? origin : "start:besurta-sentier";
  let intensity = "65",
    opening = false,
    trial = null,
    timer,
    sending = false,
    reading = false,
    revision = 0;
  const control = (name, text) => button("trial-" + name, text);
  const options = [50, 65, 70, 80, 90, 100].map((n) => [n, n + " %"]);
  function live() {
    const t = trial;
    return (
      trialMap(t.route, t.xy) +
      "<div><small>Temps simulé</small><strong>" +
      duration(t.elapsed) +
      "</strong><p>" +
      number(t.metres) +
      " m sur " +
      number(t.distance) +
      ' m</p><progress value="' +
      Number(t.metres) +
      '" max="' +
      Number(t.distance) +
      '"></progress>' +
      (t.intensity ? "<p>Intensité " + Number(t.intensity) + " %</p>" : "<p>À l’arrêt · le chrono tourne</p>") +
      "</div>"
    );
  }
  function html() {
    let out =
      "<details " + (trial || opening ? "open" : "") + "><summary>Contre-la-montre privé · serveur local</summary>";
    if (!trial) {
      out +=
        "<p>Rejoins La Rencluse avec un personnage neuf en été. Règle son effort pendant la montée. Ta partie passe en pause. Le résultat reste privé et ne rapporte aucune goutte.</p>" +
        choose("trial-origin", "Départ", Object.entries(starts), from, null) +
        choose("trial-effort", "Intensité de départ", options, intensity, null) +
        actions(control("start", opening ? "Préparation…" : "Lancer le chrono"));
    } else {
      out += "<p>" + esc(starts[from]) + " → La Rencluse</p>";
      if (trial.done) {
        const g = trial.ghost;
        out +=
          "<h3>Arrivée vérifiée en local</h3><p>" +
          duration(g.seconds) +
          " simulées · " +
          number(g.metres) +
          " m · D+ " +
          number(g.ascent) +
          " m</p>" +
          "<small>Le serveur a conservé le journal privé de cette tentative.</small>" +
          actions(
            (from === origin ? control("race", "Suivre ce fantôme au GPS") : "") +
              control("reset", "Nouvelle tentative"),
          );
      } else {
        out +=
          '<div class="ar-trial-live">' +
          live() +
          "</div>" +
          actions(
            trial.intensity
              ? (trial.intensity > 45 ? control("lower", "−5 %") : "") +
                  (trial.intensity < 100 ? control("raise", "+5 %") : "") +
                  control("stop", "S’arrêter")
              : control("resume", "Repartir à " + intensity + " %"),
          ) +
          "<small>Le serveur compte les arrêts à ×3,25. Quitter les records abandonne la tentative. Retrouve ta partie avec « Reprendre ».</small>" +
          actions(control("reset", "Abandonner"));
      }
    }
    return out + "</details>";
  }
  function reset() {
    revision++;
    clearInterval(timer);
    if (trial?.key) void request({ op: "quit", key: trial.key }).catch(() => {});
    trial = null;
  }
  function receive(data) {
    if (
      data.done &&
      (data.ghost?.from !== from || data.ghost.to !== "refuge:way/220270171" || !Array.isArray(data.ghost.trace))
    ) {
      throw new Error("Arrivée non confirmée.");
    }
    trial = { ...trial, ...data };
    if (trial.done) {
      clearInterval(timer);
      void request({ op: "quit", key: trial.key }).catch(() => {});
      trial.key = null;
    } else if (trial.intensity) {
      intensity = String(Number(trial.intensity));
    }
  }
  async function poll() {
    if (!visible()) {
      reset();
      return;
    }
    if (reading || sending || !trial || trial.done) return;
    const seq = revision;
    reading = true;
    try {
      const data = await request({ op: "read", key: trial.key });
      if (seq !== revision) return;
      if (!visible()) {
        reset();
        return;
      }
      const changed = data.intensity !== trial.intensity;
      receive(data);
      paint(!data.done && !changed);
    } catch {
      if (seq === revision) {
        reset();
        paint(false);
        notice("Connexion au serveur local perdue. Tentative interrompue.");
      }
    } finally {
      reading = false;
    }
  }
  async function act(op) {
    if (sending) return;
    if (op === "reset") {
      reset();
      paint(false);
      return;
    }
    if (op === "race") return trial?.done && from === origin ? trial.ghost : null;
    const seq = ++revision;
    sending = true;
    try {
      if (op === "start" && !trial) {
        opening = true;
        paint(false);
        const data = await request({ op: "start", from, intensity: Number(intensity) });
        if (
          !data.key ||
          data.done !== false ||
          !Array.isArray(data.route) ||
          data.route.length < 2 ||
          !Array.isArray(data.xy)
        ) {
          throw new Error("Départ non confirmé.");
        }
        if (seq !== revision || !visible()) {
          void request({ op: "quit", key: data.key }).catch(() => {});
          return;
        }
        trial = data;
        pauseGame();
        timer = setInterval(poll, 1200);
      } else if (trial && !trial.done) {
        const next = { lower: trial.intensity - 5, raise: trial.intensity + 5, stop: 0, resume: Number(intensity) }[op];
        if (!Number.isInteger(next)) return;
        const data = await request({ op: "pace", key: trial.key, intensity: next });
        if (seq !== revision) return;
        if (!visible()) {
          reset();
          return;
        }
        receive(data);
      }
    } catch {
      if (seq === revision)
        notice(
          trial
            ? "Commande non confirmée. Vérifie l’intensité du serveur."
            : "Serveur local indisponible sur le port 4897.",
        );
    } finally {
      opening = false;
      sending = false;
      if (seq === revision && visible()) paint(false);
    }
  }
  function change(key, value) {
    if (trial || opening) return;
    if (key === "trial-origin") from = value;
    if (key === "trial-effort") intensity = value;
  }
  return { html, live, act, change };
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
  const trial = localServer
    ? privateTrial({
        origin: state.origin,
        starts,
        visible,
        notice,
        pauseGame: () => document.querySelector?.('#rh-pause[data-label="Pause"]')?.click(),
        paint(live) {
          const host = root.querySelector(live ? ".ar-trial-live" : ".ar-trial");
          if (host) host.innerHTML = live ? trial.live() : trial.html();
        },
      })
    : null;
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
    if (trial) html += '<section class="ar-trial">' + trial.html() + "</section>";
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
    if (key?.startsWith("trial-")) return trial?.change(key, e.target.value);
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
  function follow(ghost) {
    if (ghost) {
      command("ghost", { id: ghost.id, public: ghost });
      stopWatch();
      state.selected = ghost.id;
    }
    command("gps", { id: hut });
    document.querySelector?.('#rh-pause[data-label="Reprendre"]')?.click();
    root.closest("dialog")?.close();
  }
  root.onclick = async (e) => {
    const el = e.target.closest("[data-ar]");
    if (!el || pending) return;
    const { ar, key } = el.dataset;
    pending = true;
    try {
      if (ar?.startsWith("trial-") && trial) {
        const result = await trial.act(ar.slice(6));
        if (result) follow(result);
      } else if (ar === "simulate" && practice && localServer) {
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
        follow(ar === "race" ? replay : null);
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

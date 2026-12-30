import { cloudSession, cloudEnabled } from "./adventure-cloud.js";
// Only the server can introduce a result into the public board. Personal
// records stay on the device until the ordinary private save is synchronized.
import { accountId } from "./access.js";
import { currentClient } from "./auth.js";
import { member, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./project.js";

import { actions, boards, button, choose, duration, esc, facts, number } from "./adventure-records-board.js";
export { leaderboard, totals } from "./adventure-records-board.js";

async function remote(owner, body = {}) {
  const cloud = cloudSession(owner);
  if (cloud) {
    const result = await cloud.call("records", body);
    if (accountId() !== owner || cloud !== cloudSession(owner)) throw Error("La session a changé.");
    return result;
  }
  if (cloudEnabled()) throw Error("Session de jeu interrompue.");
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

export function privateTrial({ origin, starts, gps = true, visible, paint, notice, pauseGame = () => {}, request = trialRequest }) {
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
      "<div><small>Temps écoulé</small><strong>" +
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
    let out = "<h3>Contre-la-montre privé · serveur local</h3>";
    if (!trial) {
      out +=
        "<p>Rejoins La Rencluse avec un personnage neuf en été. Règle son effort pendant la montée. Ta partie passe en pause. Le résultat reste privé et ne rapporte aucune goutte.</p>" +
        choose("trial-origin", "Départ", Object.entries(starts), from, { compact: true }) +
        choose("trial-effort", "Intensité de départ", options, intensity, { compact: true }) +
        actions(control("start", opening ? "Préparation…" : "Lancer le chrono"));
    } else {
      out += "<p>" + esc(starts[from]) + " → La Rencluse</p>";
      if (trial.done) {
        const g = trial.ghost;
        out +=
          "<h3>Arrivée vérifiée en local</h3><p>" +
          duration(g.seconds) +
          " · " +
          number(g.metres) +
          " m · D+ " +
          number(g.ascent) +
          " m</p>" +
          "<small>Le serveur a conservé le journal privé de cette tentative.</small>" +
          actions(
            (gps && from === origin ? control("race", "Suivre ce fantôme au GPS") : "") +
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
    return out;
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

export function records(
  content,
  state,
  command,
  notice,
  { owner = accountId(), rpc = remote, loadVerified = () => import("./adventure-verified.js") } = {},
) {
  const root = document.createElement("section");
  root.className = "av-records";
  // Keep the live verified attempt independent of consent polls and filters.
  const verified = owner ? document.createElement("section") : null;
  if (verified && verified !== root) verified.className = "av-verified";
  content.replaceChildren(...(owner ? [verified, root] : [root]));
  const view = { filters: {} };
  let online = { board: [], mine: [], ready: false },
    status = owner ? "Chargement des résultats vérifiés…" : "Connecte-toi pour comparer les résultats publics.";
  let pending = false,
    intensity = "65",
    replay = null,
    revision = 0,
    retryAt = 0,
    retryDelay = refreshMs,
    refreshing = false;
  const visible = () => root.isConnected && root.closest("dialog")?.open !== false;
  const hut = "refuge:way/220270171";
  const starts = { "start:besurta-sentier": "Sentier de La Rencluse", "parking:way/1530149422": "La Besurta" };
  const practice = Object.hasOwn(starts, state.origin);
  const localServer = location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);
  const trial = localServer
    ? privateTrial({
        origin: state.origin,
        gps: state.gps,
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
  function openFacts(trigger) {
    const { source, key } = trigger.dataset;
    // The same id may have different fields in the public and personal lists.
    const rows = source === "local" || source === "expedition" ? state.attempts
      : source === "mine" ? online.mine : online.board;
    const row = rows.find((r) => String(r.id) === key);
    if (!row) return;
    const sheet = document.createElement("dialog");
    sheet.className = "av-dialog ar-sheet";
    sheet.setAttribute("aria-label", "Fiche du chrono");
    sheet.dataset.source = source;
    sheet.dataset.key = key;
    sheet.innerHTML = `<header><h2>Fiche du chrono</h2><form method="dialog"><button aria-label="Fermer la fiche">×</button></form></header>
      <div class="av-scroll"><div class="ar-rank"><strong>${esc(trigger.querySelector("strong").textContent)}</strong><b>${duration(row.seconds)}</b></div>
      ${facts(row)}</div>`;
    root.append(sheet);
    const owner = root.closest("dialog");
    const dismiss = () => sheet.close();
    owner?.addEventListener("close", dismiss);
    sheet.onclose = () => {
      owner?.removeEventListener("close", dismiss);
      sheet.remove();
    };
    trigger.focus({ preventScroll: true });
    sheet.showModal();
  }
  function show() {
    const sheet = root.querySelector?.(".ar-sheet[open]");
    sheet?.close();
    let html = '<small role="status" class="ar-status">' + esc(status) + "</small>";
    if (state.selected) {
      const chosen = [...state.attempts, ...online.board].find((r) => r.id === state.selected) || state.reference;
      const title =
        chosen?.startName && chosen.finishName ? chosen.startName + " → " + chosen.finishName : "Fantôme actif";
      html +=
        '<div class="ar-current"><strong>' +
        esc(title) +
        "</strong><small>" +
        esc([chosen ? duration(chosen.seconds) : "", state.gap || "Départ en attente"].filter(Boolean).join(" · ")) +
        "</small>" +
        actions(button("off", "Masquer le fantôme")) +
        "</div>";
    }
    let reference = "";
    if (practice) {
      reference =
        "<h3>Parcours de référence</h3><p>" +
        esc(starts[state.origin]) +
        " → La Rencluse</p>" +
        (state.gps === false ? "<p>Porte le GPS de randonnée pour suivre le parcours.</p>" : actions(button("gps", "Suivre le parcours au GPS")));
      if (localServer)
        reference +=
          "<h4>Rejeu local du serveur</h4>" +
          "<p>Personnage de départ, météo estivale. La référence ne crée ni gain ni classement.</p>" +
          choose(
            "intensity",
            "Intensité de la référence",
            [50, 65, 70, 80, 90, 100].map((n) => [n, n + " %"]),
            intensity,
            { compact: true },
          ) +
          actions(button("simulate", "Calculer un fantôme")) +
          (replay
            ? "<p>" +
              number(replay.metres) +
              " m · D+ " +
              number(replay.ascent) +
              " m · " +
              duration(replay.seconds) +
              "</p>" +
              actions(button("race", "Courir avec ce fantôme"))
            : "");
    }
    const local = trial ? reference + '<section class="ar-trial">' + trial.html() + "</section>" : "";
    root.innerHTML = html + (trial ? "" : reference) + boards(state, online, view, local);
    if (sheet) {
      const { source, key } = sheet.dataset;
      const link = root.querySelector(`[data-ar="facts"][data-source="${source}"][data-key="${CSS.escape(key)}"]`);
      if (link) openFacts(link);
    }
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
      retryAt = 0;
      retryDelay = refreshMs;
      online = { ...response, ready: true };
      status = online.conflict
        ? "Ce résultat a changé sur un autre appareil. Vérifie les accords."
        : "Temps bruts, arrêts compris.";
      if (subscription && !online.board.some((r) => r.id === subscription.id && r.ghost)) revoke(subscription);
    } catch (error) {
      if (seq !== revision || !visible()) return;
      retryDelay = Math.min(120000, retryDelay * 2);
      retryAt = performance.now() + retryDelay;
      status = "Classement indisponible. Tes records personnels restent accessibles.";
      online = { board: [], mine: [] };
    } finally {
      if (seq === revision) refreshing = false;
    }
    try {
      const active = command("info", { view: "records" }).records;
      state.selected = active.selected;
      state.reference = active.reference;
      state.gap = active.gap;
    } catch {}
    if (before !== status + JSON.stringify(online) || selected !== state.selected) show();
  }
  root.onchange = (e) => {
    const key = e.target.dataset.filter;
    if (key?.startsWith("trial-")) return trial?.change(key, e.target.value);
    if (key === "intensity") {
      intensity = e.target.value;
      replay = null;
    } else if (key === "event" || key === "venue") {
      view[key] = e.target.value;
      view.picked = true;
      view.filters = {};
    } else if (key === "catalogue" || key === "metric") view[key] = e.target.value;
    else if (key) view.filters[key] = e.target.value;
    show();
    if (key) root.querySelector?.('[data-filter="' + key + '"]')?.focus?.({ preventScroll: true });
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
    const { ar, key, revision: shownRevision } = el.dataset;
    if (ar === "section") {
      view.section = key;
      show();
      root.querySelector?.('.ar-sections [aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }
    if (ar === "facts") return openFacts(el);
    if (ar === "clear") {
      view.filters = {};
      show();
      root.querySelector?.(".ar-filter-title h4")?.focus();
      return;
    }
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
          if (
            !row?.ghost ||
            row.conditions.team !== 1 ||
            row.kind === "endurance" || row.kind === "traverse" ||
            (shownRevision != null && String(row.revision) !== shownRevision)
          )
            throw new Error("Ce fantôme n’est plus disponible.");
          trace = await rpc(owner, { p_action: "trace", p_id: key, p_revision: row.revision });
          if (!visible()) return;
          const currentRow = online.board.find((r) => r.id === key);
          if (
            !trace?.trace ||
            trace.from !== row.from ||
            trace.to !== row.to ||
            !currentRow?.ghost ||
            currentRow.revision !== row.revision
          )
            throw new Error("Ce fantôme n’est plus disponible.");
          trace = { ...trace, kind: row.kind, startName: row.startName, finishName: row.finishName };
        }
        command("ghost", { id: key, public: trace });
        stopWatch();
        if (trace) subscribe(owner, row, command, rpc);
        state.selected = key;
        state.reference = row || null;
        state.gap = null;
        show();
        notice(key ? "Fantôme sélectionné. Il partira au même départ." : "Fantôme masqué.");
      } else {
        const row = online.mine.find((r) => r.id === key);
        if (row && ["publish", "remove", "hide", "share", "private", "weight"].includes(ar)) {
          if (shownRevision != null && String(row.revision) !== shownRevision) {
            notice("Ce résultat a changé. Vérifie les accords.");
            await refresh({});
          } else await refresh({ p_action: ar, p_id: key, p_revision: row.revision });
        }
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
    let cleanup,
      closed = false;
    const dialog = root.closest("dialog");
    const observer =
      typeof MutationObserver === "undefined"
        ? null
        : new MutationObserver(() => {
            if (!visible()) close();
          });
    function close() {
      if (closed) return;
      closed = true;
      revision++;
      clearInterval(timer);
      observer?.disconnect();
      dialog?.removeEventListener?.("close", close);
      cleanup?.();
    }
    const timer = setInterval(() => {
      if (!visible()) return close();
      if (!document.hidden && !pending && !refreshing && performance.now() >= retryAt) return refresh({});
    }, refreshMs);
    observer?.observe(content, { childList: true });
    dialog?.addEventListener?.("close", close, { once: true });
    if (verified !== root)
      void loadVerified()
        .then(async ({ installVerified }) => {
          if (closed || !visible()) return;
          const dispose = await installVerified(verified, {
            owner,
            state,
            command,
            notice,
            visible,
            refresh: () => refresh({}),
          });
          if (typeof dispose === "function") {
            if (closed) dispose();
            else cleanup = dispose;
          }
        })
        .catch(() => {
          if (!closed && visible()) verified.textContent = "Chronométrage en ligne indisponible.";
        });
  }
}

export async function publishedTimes() {
  const owner = accountId();
  if (!owner) return { board: [], status: "Connecte-toi pour voir le classement." };
  const { board } = await remote(owner);
  return { board };
}

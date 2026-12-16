import { pairingDialog, phoneButton } from "./race-phone.js";
import { currentClient } from "./auth.js";
import { raceStream, newer, refreshDelay } from "./race-stream.js";
import { createLive } from "./race-live.js";
import { alertsMarkup, wireAlerts } from "./race-alerts.js";
import { accountId, accountToken } from "./access.js";
import { eligibilityMarkup, bindAthlete, athleteAlias } from "./sport-import.js";
import { courseMap, distances } from "./course-map.js";
import { distance, climb } from "./itineraries.js";

const modes = { strategie: "Stratégie", realiste: "Réaliste" };
const initial = {
  flasks: 2,
  gels: 6,
  fuel: 50,
  poles: false,
  jacket: true,
  refill: true,
  drink: 15,
  layers: true,
  finish: 0,
  climb: 62,
  descent: 68,
};
const recordsKey = () => "aneto.races.v1." + accountId();
const fmt = new Intl.DateTimeFormat("fr-FR", {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const idOK = (s) => typeof s === "string" && /^[a-f0-9]{32}$/.test(s);
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const pad = (n) => String(n).padStart(2, "0");
export const timer = (sec) =>
  [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map(pad).join(":");
const km = (m) => (m < 1000 ? m + " m" : (m / 1000).toFixed(2).replace(".", ",") + " km");
const mass = (p) =>
  ((p.flasks * 530 + p.gels * 32 + Number(p.poles) * 400 + Number(p.jacket) * 200) / 1000)
    .toFixed(2)
    .replace(".", ",") + " kg";
const icon = (name) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${name}"/></svg>`;
function historyList() {
  try {
    return JSON.parse(localStorage.getItem(recordsKey()) || "[]").filter(
      (x) =>
        idOK(x?.id) &&
        Object.hasOwn(modes, x.mode) &&
        Number.isSafeInteger(x.start) &&
        x.start > Date.now() - 30 * 86400000 &&
        Number.isFinite(new Date(x.start).getTime()),
    );
  } catch {
    return [];
  }
}
function remember(r) {
  const row = { id: r.id, start: r.start, mode: r.mode };
  localStorage.setItem(
    recordsKey(),
    JSON.stringify([row, ...historyList().filter((x) => x.id !== r.id)].slice(0, 20)),
  );
}
const enabled = () => !!document.querySelector('meta[name="aneto-server"]');

async function raceRequest(payload, signal, authorization) {
  const response = await fetch("/api/aneto", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authorization ?? "Bearer " + (await accountToken()),
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    body: JSON.stringify(payload),
  });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Serveur de compétition indisponible sur cette adresse.");
  return { response, data: await response.json() };
}

export function upcomingCards(races, now, route) {
  const upcoming = races.filter((r) => r.start > now).sort((a, b) => a.start - b.start);
  const html = upcoming.map((r) => `<a class="hm-card" href="#competition/${r.id}" data-mode="${r.mode}">
    <img src="assets/route-aneto.webp" alt="" width="640" height="960">
    <time datetime="${new Date(r.start).toISOString()}">${icon("calendar-event")}${fmt.format(r.start)}</time>
    <strong>${escape(route.name)} ${icon("arrow-right")}</strong>
    <span class="an-stats">${icon("route")}${distance(route.m)} ${icon("mountain")}${climb(route.up)}</span>
    <canvas class="hm-spark" aria-label="Profil altimétrique de ${escape(route.name)}"></canvas>
    <span class="an-registration">${modes[r.mode]} ${icon("users")}<span data-entrants="${r.id}">Inscrits…</span></span>
  </a>`).join("");
  return { html: html || `<p>${icon("flag-3")}Aucune compétition à venir.</p>`, next: upcoming[0]?.start };
}

export async function updateEntrants(label, signal, request = raceRequest) {
  const id = label.dataset.entrants;
  let text = "Inscrits indisponibles";
  try {
    const { response, data } = await request({ op: "read", id }, signal);
    if (response.ok && data.id === id && Array.isArray(data.rows)) {
      const n = data.rows.length;
      text = `${n} inscrit${n > 1 ? "s" : ""} sur 10`;
    }
  } catch {
    // A missing count must not hide the race or suggest that nobody signed up.
  }
  if (!signal.aborted) label.textContent = text;
}

function watchEntrants(cards) {
  const visible = new Set();
  const pending = new Set();
  const controller = new AbortController();
  const { signal } = controller;
  async function update(label) {
    if (document.hidden || pending.has(label)) return;
    pending.add(label);
    await updateEntrants(label, signal);
    pending.delete(label);
  }
  const observer = new IntersectionObserver((entries) => {
    if (signal.aborted) return;
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        visible.add(target);
        update(target);
      } else visible.delete(target);
    }
  });
  for (const label of cards.querySelectorAll("[data-entrants]")) observer.observe(label);
  function refresh() {
    visible.forEach(update);
  }
  const timer = setInterval(refresh, 30000);
  document.addEventListener("visibilitychange", refresh, { signal });
  return () => {
    controller.abort();
    observer.disconnect();
    clearInterval(timer);
  };
}

export function mountCompetitions(root, route, elevation) {
  const available = enabled();
  const create = icon("plus") + "Créer une compétition";
  root.innerHTML = `<div class="hm-gallery-title">
    <h1 tabindex="-1">Compétitions</h1>
    ${available ? `<a href="#competition">${create}</a>` : `<button disabled>${create}</button>`}
  </div><div class="hm-cards"></div>`;
  root.querySelector("h1").focus({ preventScroll: true });
  const cards = root.querySelector(".hm-cards");
  if (!available) {
    cards.innerHTML = "<p>Serveur de compétition indisponible.</p>";
    return;
  }
  let dispose;
  function refresh() {
    dispose?.();
    dispose = undefined;
    const { html, next } = upcomingCards(historyList(), Date.now(), route);
    cards.innerHTML = html;
    if (!next) return;
    const charts = Array.from(cards.querySelectorAll("canvas"), (canvas) => elevation(canvas, route.points));
    const stopCounts = watchEntrants(cards);
    // The 30-day registration window exceeds the browser's maximum timeout.
    const timer = setTimeout(refresh, Math.min(next - Date.now(), 2147483647));
    dispose = () => {
      clearTimeout(timer);
      stopCounts();
      charts.forEach((stop) => stop());
    };
  }
  function onStorage(event) {
    if (event.key === recordsKey() || event.key === null) refresh();
  }
  refresh();
  window.addEventListener("storage", onStorage);
  return () => {
    dispose?.();
    window.removeEventListener("storage", onStorage);
  };
}

export function buildPlan(data) {
  const p = {};
  for (const [k, v] of Object.entries(initial))
    p[k] = typeof v === "boolean" ? data.has(k) : Number(data.get(k));
  return p;
}
function number(key, label, n, min, max) {
  return `<label>${label}<input type="number" inputmode="numeric" name="${key}" value="${n}" min="${min}" max="${max}" required></label>`;
}
function checkbox(key, label, on) {
  return `<label class="an-check"><input name="${key}" type="checkbox" ${on ? "checked" : ""}>${label}</label>`;
}
function planFields(p) {
  const effort = (key, label) =>
    `<label class="an-effort">${label}<output data-for="${key}">${p[key]} %</output><input type="range" min="30" max="95" name="${key}" value="${p[key]}"></label>`;
  return `<h3>Mon sac <output data-mass>${mass(p)}</output></h3>
 <div class="an-grid">${number("flasks", "Flasques de 500 ml", p.flasks, 1, 4)}${number("gels", "Gels de 25 g de glucides", p.gels, 0, 14)}
 ${checkbox("poles", "Bâtons · 400 g", p.poles)}${checkbox("jacket", "Veste · 200 g", p.jacket)}</div>
 <h3>Plan de course</h3>
 ${effort("climb", "Effort en montée")}${effort("descent", "Effort après le sommet")}
 <label>Nutrition automatique<select name="fuel">${[0, 25, 50, 60].map((g) => `<option value="${g}" ${p.fuel === g ? "selected" : ""}>${g ? g + " g de glucides / h" : "Gels à la demande"}</option>`).join("")}</select></label>
 ${checkbox("refill", "Faire le plein au km 3,5", p.refill)}
 <label>Boire selon les pertes<select name="drink">${[0, 10, 15, 20].map((n) => `<option value="${n}" ${n === (p.drink ?? 15) ? "selected" : ""}>${n ? "Toutes les " + n + " minutes" : "À la demande"}</option>`).join("")}</select></label>
 ${checkbox("layers", "Adapter la veste à la météo", p.layers ?? true)}
 <label>Dernier kilomètre<select name="finish">${[0, 50, 68, 75, 85, 95].map((n) => `<option value="${n}" ${n === p.finish ? "selected" : ""}>${n ? "Effort à " + n + " %" : "Conserver l’effort en cours"}</option>`).join("")}</select></label>
 <p>Tes consignes restent actives même si tu fermes le jeu. Compte 20 s par flasque à remplir.</p>`;
}
export function validStart(start, now = Date.now()) {
  return Number.isSafeInteger(start) && start >= now + 15000 && start <= now + 30 * 86400000;
}

function startError(form, text = "") {
  const input = form.elements.start;
  form.querySelector("[data-start-error]").textContent = text;
  if (text) {
    input.setAttribute("aria-invalid", "true");
    input.focus();
    input.scrollIntoView({ block: "center" });
  } else input.removeAttribute("aria-invalid");
}

function dateInput() {
  const d = new Date(Date.now() + 11 * 60000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function register(r, rematch) {
  const real = (r || rematch)?.mode === "realiste";
  const plan = { ...initial };
  for (const [k, value] of Object.entries(initial)) {
    const saved = rematch?.plan?.[k];
    if (typeof saved === typeof value && (typeof value === "boolean" || Number.isInteger(saved)))
      plan[k] = saved;
  }
  return `<form data-op="${r ? "join" : "create"}">
 <h2>${r ? "Prendre un dossard" : "Créer une compétition"}</h2>
 ${
   r
     ? ""
     : `<div class="an-modes">
 <label><input type="radio" name="mode" value="strategie" ${rematch?.mode !== "realiste" ? "checked" : ""}><b>Stratégie</b><span>Même potentiel pour tous</span></label>
 <label><input type="radio" name="mode" value="realiste" ${rematch?.mode === "realiste" ? "checked" : ""}><b>Réaliste</b><span>Profil sportif vérifié</span></label></div>`
 }
 <div class="an-grid"><label>Ton pseudo<input name="name" maxlength="24" autocomplete="nickname" placeholder="Ton nom de course" value="${escape(rematch?.name || athleteAlias(accountId()))}" required></label>
 ${r ? "" : `<label>Départ · heure locale<input type="datetime-local" name="start" value="${dateInput()}" aria-describedby="start-error" required><span data-start-error id="start-error" role="alert"></span></label>`}</div>
 ${r && !real ? "" : eligibilityMarkup(real)}
 ${planFields(plan)}
 <button class="hm-primary" ${real ? "disabled" : ""}>${r ? "Rejoindre la course" : "Créer et inviter mes amis"} ${icon("arrow-right")}</button>
 <p>Le pseudo et les temps de passage sont visibles par les personnes qui ont le lien. Résultats disponibles 30 jours.</p></form>`;
}

const ordinal = (n) => n + (n === 1 ? "<sup>er</sup>" : "<sup>e</sup>");
export function gap(row, leader) {
  if (row.status === "finished" && leader.status === "finished") {
    const diff = row.time - leader.time;
    return diff ? "+" + timer(diff) : "";
  }
  if (row.status === "running" && leader.m > row.m) return "à " + km(leader.m - row.m);
  return "";
}
function leaders(r) {
  const waiting = r.phase === "waiting" || r.phase === "cancelled";
  return `<h3>${waiting ? "Dossards" : r.phase === "live" ? "Classement en direct" : "Classement final"} <output>${r.rows.length} / 10</output></h3>
 ${r.rows
   .map(
     (p) => `<div class="an-row ${p.me ? "an-self" : ""}">
 <b>${p.rank ? ordinal(p.rank) : "#" + p.bib}</b><span>${escape(p.name)}${p.me ? " · toi" : ""}
 ${waiting ? "" : `<small>Dossard ${p.bib} · ${p.aid ? "Ravito " + timer(p.aid) : "Montée"}${p.summit ? " · Sommet " + timer(p.summit) : ""}</small>`}</span>
 <strong>${waiting ? "Inscrit" : p.status === "out" ? "Hors délai" : p.status === "finished" ? timer(p.time) : km(p.m)}<small>${gap(p, r.rows[0])}</small></strong></div>`,
   )
   .join("")}`;
}
function content(r, phone) {
  if (!r) {
    let rematch;
    try {
      const k = "aneto.rematch." + accountId();
      rematch = JSON.parse(sessionStorage.getItem(k));
      sessionStorage.removeItem(k);
    } catch {}
    return register(null, rematch);
  }
  const waiting = r.phase === "waiting";
  return `${r.phase === "cancelled" ? "<h2>Départ annulé</h2><p>Il fallait au moins deux inscrits au départ.</p>" : ""}
 ${waiting ? `<h2>Avant le départ</h2><div class="an-time" data-timer></div><p data-ready></p>` : ""}
 ${r.me && waiting ? alertsMarkup() : ""}
 ${waiting && !phone ? '<button class="hm-primary" data-share>Copier le lien d’invitation ' + icon("share") + '</button><input data-url readonly hidden aria-label="Lien d’invitation">' : ""}
 ${phone ? "<p>Tu pilotes uniquement ton dossard sur cette course.</p>" : r.me && waiting ? phoneButton() : ""}
 ${waiting && r.me ? `<details class="an-edit"><summary>Modifier ma préparation · ${mass(r.me.plan)}</summary><form data-op="prepare">${planFields(r.me.plan)}<button class="hm-primary">Enregistrer mon plan</button></form></details>` : ""}
 ${waiting && !r.me && r.rows.length < 10 ? register(r) : ""}
 <div data-leaders></div>
 ${phone ? "" : '<a class="an-link" href="#competition">Créer une autre compétition</a>'}`;
}

export function competition(root, { id, route, grid, mobile, loadViewer, notify, phone }) {
  root.innerHTML = `<section class="an-course">
 ${phone ? '<button class="an-back" data-phone-exit>Déconnecter ce téléphone</button>' : `<a href="#competitions" class="an-back">${icon("arrow-left")} Compétitions</a>`}
 <div class="an-kicker">Compétition privée <span data-mode></span></div>
 <h1>${escape(route.name)}</h1>
 <div class="an-meta">${distance(route.m)} · ${climb(route.up)} · Météo évolutive</div>
 <div class="an-meta" data-start>2 à 10 joueurs · Temps réel</div>
 <div class="hm-relief">
 <canvas class="race-map" aria-label="Parcours et dossards"></canvas>
 <div class="race-scale"></div><canvas class="race-chart" aria-label="Profil de l’Aneto"></canvas>
 <small>© IGN / CNIG · Copernicus · <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></small>
 </div>
 <p>R · Ravito virtuel au km 3,5 · Sommet au km 5,1 · Limite de 12 h</p>
 </section>
 <section class="an-panel"><p data-network role="alert" hidden></p><div data-body>Connexion à la course…</div></section>`;
  const q = (selector) => root.querySelector(selector);
  const body = q("[data-body]");
  const board = courseMap(root, null, { preview: true, atlas: true });
  const peak = route.points.reduce((a, b) => (a[2] > b[2] ? a : b));
  board.set(
    route.points,
    [{ x: peak[0], y: peak[1], alt: peak[2], kind: "sommet", name: "Aneto" }],
    null,
    grid,
  );
  const d = distances(route.points);
  board.hydration([{ label: "R", pos: route.points[d.findIndex((x) => x >= 3500)] }]);
  let r,
    timerHandle,
    lastSync = 0,
    stopped = false,
    view = "",
    pending,
    refreshPending = false;
  const abort = new AbortController();
  const network = q("[data-network]");
  const url = () => location.origin + location.pathname + "#competition/" + id;
  function updateTime() {
    if (r?.phase === "live" && (!r.me || r.me.state?.status === "running")) {
      const elapsed = q("[data-elapsed]");
      if (elapsed)
        elapsed.textContent = timer(
          Math.floor((r.now - r.start + Math.min(10000, performance.now() - lastSync)) / 1000),
        );
    }
    const label = q("[data-timer]");
    if (label && r)
      label.textContent = timer(
        Math.max(0, Math.ceil((r.start - r.now - performance.now() + lastSync) / 1000)),
      );
  }
  let live, liveSignal, athlete;
  function paint(force = false) {
    if (r && ["live", "finished"].includes(r.phase)) {
      const liveKey = r.phase + "/" + !!r.me;
      if (view !== liveKey) {
        liveSignal?.abort();
        live?.destroy();
        liveSignal = new AbortController();
        live = createLive(
          {
            root,
            clock: timer,
            request,
            notify,
            mobile,
            phone,
            loadViewer,
            route,
            d,
            board,
            signal: liveSignal.signal,
          },
          r,
        );
        view = liveKey;
      }
      live.update(r);
      updateTime();
      return;
    }
    const key = r ? [r.phase, !!r.me, !r.me && r.rows.length === 10].join("/") : "create";
    if (force || view !== key) {
      view = key;
      body.innerHTML = content(r, phone);
      const entry = body.querySelector("form[data-op=create],form[data-op=join]");
      athlete = entry && bindAthlete(entry, abort.signal);
      if (!r) return;
      wireAlerts(root, r, notify, abort.signal, phone);
      if (q(".an-edit")) q(".an-edit").dataset.revision = r.me.revision;
      q("[data-mode]").textContent = "· " + modes[r.mode];
      q("[data-start]").textContent = "Départ · " + fmt.format(r.start);
    }
    if (!r) return;
    const edit = q(".an-edit");
    if (edit && Number(edit.dataset.revision) !== r.me.revision) {
      if (!edit.open) return paint(true);
      edit.querySelector("summary").textContent = "Plan modifié ailleurs · ferme puis rouvre pour actualiser";
    }
    updateTime();
    if (q("[data-ready]"))
      q("[data-ready]").textContent =
        r.rows.length < 2
          ? "Invite au moins un ami avant le départ. Sans deuxième joueur, la course sera annulée."
          : r.rows.length + " inscrits · Le départ sera donné automatiquement.";
    q("[data-leaders]").innerHTML = leaders(r);
  }
  function schedule() {
    clearTimeout(timerHandle);
    if (stopped || !id || pending || document.hidden || ["cancelled", "finished"].includes(r?.phase)) return;
    const delay = refreshDelay(r, stream.connected(), !network.hidden, performance.now() - lastSync);
    timerHandle = setTimeout(() => request("read"), delay);
  }
  function refresh() {
    if (pending) refreshPending = true;
    else request("read");
  }
  function accept(data, force = false) {
    if (stopped) return;
    if (!newer(r, data)) {
      if (force) paint(true);
      return;
    }
    const joinedElsewhere = r && !r.me && !data.me && r.rows.length < data.rows.length;
    network.hidden = true;
    lastSync = performance.now() - Math.max(0, (data.serverNow ?? data.now) - data.now);
    r = data;
    paint(force);
    stream.follow(r);
    schedule();
    if (joinedElsewhere) refresh();
  }
  const stream = raceStream(currentClient(), accept, refresh, schedule);
  async function request(op, fields = {}) {
    if (stopped) return;
    if (pending) {
      if (op === "read") return;
      if (pending.writing) return notify("Une consigne est déjà en cours.");
      pending.controller.abort();
    }
    clearTimeout(timerHandle);
    const task = { writing: op !== "read", controller: new AbortController() };
    pending = task;
    let retry = true;
    const writing = op !== "read";
    const entry = ["create", "join"].includes(op) && body.querySelector("form");
    const profile = athlete;
    if (entry) entry.inert = true;
    if (writing) body.setAttribute("aria-busy", "true");
    try {
      const { response, data } = await raceRequest(
        { id, op, ...fields },
        AbortSignal.any([abort.signal, task.controller.signal]),
        phone?.authorization,
      );
      if (stopped || pending !== task) return;
      if (!response.ok) {
        if (entry && op === "create" && data.field === "start") {
          if (!data.ticketUnused) profile?.consumed();
          entry.inert = false;
          startError(entry, data.error);
          return;
        }
        if (response.status === 401) {
          if (phone) return phone.stop(data.error);
          stream.close();
          retry = false;
          throw new Error("Session refusée. Recharge la page pour te reconnecter.");
        }
        if (!writing && response.status === 400) retry = false;
        throw new Error(data.error);
      }
      network.hidden = true;

      if (!phone && data.me && !r?.me) {
        try {
          remember(data);
        } catch {
          /* The account still owns the bib. */
        }
      }
      if (op === "create") {
        location.hash = "competition/" + data.id;
        return;
      }
      accept(data, op === "prepare");
      if (["join", "prepare"].includes(op)) root.parentElement.scrollTop = 0;
      if (op === "cheer") notify("Encouragement envoyé");
      if (op === "prepare") notify("Plan enregistré");
      if (op === "act") notify("Consigne appliquée");
    } catch (error) {
      if (stopped || pending !== task) return;
      const message =
        error instanceof TypeError || error.name === "TimeoutError"
          ? "Connexion interrompue."
          : error.message;
      if (writing) {
        if (fields.ticket) profile?.consumed();
        notify(message);
      } else {
        network.textContent = message + (retry ? " Nouvelle tentative automatique." : "");
        network.hidden = false;
        if (!r) body.innerHTML = '<a class="an-link" href="#competitions">Retour aux compétitions</a>';
      }
    } finally {
      if (entry) entry.inert = false;
      if (pending === task) {
        pending = undefined;
        body.removeAttribute("aria-busy");
        const again = refreshPending;
        refreshPending = false;
        if (retry && again) request("read");
        else if (retry) schedule();
      }
    }
  }
  root.addEventListener("input", (e) => {
    const form = e.target.form;
    if (!form) return;
    if (e.target.name === "start") startError(form);
    if (form.querySelector("[data-mass]")) {
      const p = buildPlan(new FormData(form));
      form.querySelector("[data-mass]").textContent = mass(p);
      for (const out of form.querySelectorAll("output[data-for]"))
        out.textContent = p[out.dataset.for] + " %";
    }
  });
  root.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const op = form.dataset.op;
    if (op === "prepare")
      return request(op, {
        revision: Number(form.closest("details").dataset.revision),
        plan: buildPlan(new FormData(form)),
      });
    const mode = r?.mode || form.elements.mode.value;
    const time = () => new Date(form.elements.start.value).getTime();
    const problem = () =>
      startError(form, "Choisis un départ entre 15 secondes et 30 jours à partir de maintenant.");
    if (op === "create" && !validStart(time())) return problem();
    const ticket = mode === "realiste" ? await athlete?.ticket() : undefined;
    if (mode === "realiste" && (!ticket || !form.isConnected)) return;
    const start = op === "create" ? time() : undefined;
    if (op === "create" && !validStart(start)) return problem();
    const data = new FormData(form);
    request(op, {
      plan: buildPlan(data),
      mode,
      name: data.get("name"),
      start,
      ticket,
      consent: mode === "realiste" && data.has("consent"),
    });
  });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (phone && b.hasAttribute("data-phone-exit")) return phone.exit();
    if (!phone && b.hasAttribute("data-phone")) return pairingDialog(id, () => r, accept, abort.signal);
    if (!phone && b.hasAttribute("data-share")) {
      try {
        await navigator.clipboard.writeText(url());
        notify("Lien d’invitation copié");
      } catch {
        const input = q("[data-url]");
        if (input) {
          input.hidden = false;
          input.value = url();
          input.select();
        }
      }
    }
    if (b.dataset.act)
      request("act", { action: b.dataset.act, value: Number(b.dataset.value || 0), revision: r.me.revision });
  });
  if (!enabled()) {
    body.innerHTML =
      '<h2>Compétitions privées</h2><p>Cette adresse propose le simulateur solo. Pour courir entre amis, ouvre le lien fourni par le serveur de compétition.</p><a class="an-link" href="#course/aneto">Préparer la boucle en solo</a>';
  } else if (!id) paint();
  else if (!idOK(id))
    body.innerHTML = '<h2>Lien de course invalide</h2><a href="#competition">Créer une compétition</a>';
  else {
    request("read");
  }
  const clock = setInterval(updateTime, 500);
  document.addEventListener(
    "visibilitychange",
    () => {
      if (enabled() && !document.hidden && idOK(id)) request("read");
    },
    { signal: abort.signal },
  );
  return () => {
    stopped = true;
    stream.close();
    liveSignal?.abort();
    live?.destroy();
    clearTimeout(timerHandle);
    clearInterval(clock);
    abort.abort();
    board.destroy();
  };
}

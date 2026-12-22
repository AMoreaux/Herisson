// Invitations go through public presence. Every decision about the group
// comes back privately from the server with the character and seat pinned.
import { currentClient } from "./auth.js";
import { people, sendInvite, gestures } from "./adventure-presence.js";
import { partySync, partyChanged } from "./adventure-sync.js";

// Partners receive each other's latest positions when their own request
// returns. The time before that next request counts against the 250 ms budget.
export const partyPeriodMs = 240;

const empty = () => ({ members: [], ids: [], offers: [], updates: [], confirmed: false, paused: false });
const uuid = () => crypto.randomUUID();
const supplies = new Set(["water", "food", "rope"]);
const label = {
  water: "150 ml d’eau",
  food: "une ration",
  rope: "le portage de la corde",
  leader: "la tête de cordée",
};
let launcher, caption, panel, compass, following, noticeTimer;
let command,
  section,
  lastDraw = "",
  notice = "",
  live = false,
  epoch = 0;
let snapshot = empty(),
  incoming,
  disconnected,
  active,
  checking,
  retryAt = 0,
  controller;
const pending = new Map(),
  declined = new Set(),
  messages = new Map();
let leaving = false;
const stamp = () => performance.now();
const waitMs = 180000;
let waitKey,
  deadline = 0;

// Keep only the real-time end of the last verified lease on this device.
// The Rust viewer checks the same key before its first frame. No partner
// identity, position, receipt or equipment is part of this marker.
function bindWait(id) {
  const owner = document.body?.dataset?.account;
  const key = owner && id ? "pyren3d.aventure.party." + owner + "." + id : null;
  if (key === waitKey) return;
  if (waitKey) {
    epoch++;
    checking = undefined;
    leaving = false;
    messages.clear();
    declined.clear();
    pending.clear();
    notice = "";
    following = null;
  }
  waitKey = key;
  deadline = 0;
  snapshot = empty();
  incoming = disconnected = null;
  if (!key) return;
  try {
    const stored = Number(localStorage.getItem(key));
    if (Number.isFinite(stored) && stored > 0) deadline = stored;
  } catch {
    return;
  }
  if (!deadline) return;
  const now = stamp();
  disconnected = now - waitMs + Math.min(waitMs, deadline - Date.now());
  const state = disconnectedParty(empty(), disconnected, now);
  if (state.expired) Object.assign(state, escapeOptions(command("party-now"), true));
  publish(state);
}

function rememberWait(until) {
  if (!waitKey || deadline === until) return;
  try {
    if (until) localStorage.setItem(waitKey, String(until));
    else localStorage.removeItem(waitKey);
  } catch {
    notice = "Vérifie l’espace disponible avant de reprendre en cordée.";
    if (until > Date.now()) {
      // Do not grant a passage if the reconnect marker could not be saved.
      publish({ ...empty(), paused: true, remaining: 180 });
      throw Error(notice);
    }
  }
  deadline = until;
}

export function disconnectedParty(group, since, now) {
  const remaining = Math.max(0, Math.ceil(180 - (now - since) / 1000));
  return remaining > 0
    ? { ...group, paused: true, remaining, approved: null, receipt: null }
    : { ...empty(), expired: true };
}

function publish(state) {
  // Leave the expired marker in place only while a retreat is necessary.
  // Otherwise it would grant another free rescue on an unrelated outing.
  if (state.expired && !state.members.length && !state.retreat && !state.freeRescue) {
    rememberWait(0);
    state.expired = false;
  }
  const resumed = state.party !== snapshot.party || snapshot.paused;
  snapshot = state;
  snapshot.ids = state.members.map((m) => m.id);
  if (!snapshot.ids.length) pending.clear();
  for (const id of snapshot.ids) pending.delete(id);
  command("party", { state: snapshot });
  window.dispatchEvent(new CustomEvent("adventure-party", { detail: snapshot }));
  for (const m of snapshot.members) {
    if (
      m.id === snapshot.self ||
      !Object.hasOwn(gestures, m.gesture) ||
      !m.gestured ||
      messages.get(m.id) === m.gestured
    )
      continue;
    messages.set(m.id, m.gestured);
    if (resumed) continue;
    window.dispatchEvent(
      new CustomEvent("adventure-private-message", { detail: { from: m.id, gesture: m.gesture } }),
    );
  }
  draw();
}

export function escapeOptions(step, expired) {
  if (!expired || !(step.gate?.minimum > 1)) return {};
  const next = step.retreat;
  if (step.stuck || !Array.isArray(next)) return { freeRescue: true };
  const angle = Math.atan2(next[0] - step.x, next[1] - step.y);
  const bearing = ["nord", "nord-est", "est", "sud-est", "sud", "sud-ouest", "ouest", "nord-ouest"];
  return { retreat: bearing[(Math.round((angle * 4) / Math.PI) + 8) % 8] };
}

function lost() {
  if (!live) return;
  if (snapshot.expired && !snapshot.members.length) {
    const escape = escapeOptions(command("party-now"), true);
    if (escape.freeRescue !== snapshot.freeRescue || escape.retreat !== snapshot.retreat)
      publish({ ...empty(), expired: true, ...escape });
    return;
  }
  if (snapshot.members.length < 2 && !snapshot.paused) return;
  const now = stamp();
  disconnected ??= now - (180 - (snapshot.remaining ?? 180)) * 1000;
  if (deadline) disconnected = Math.min(disconnected, now - waitMs + deadline - Date.now());
  const next = disconnectedParty(snapshot, disconnected, now);
  if (next.expired) {
    notice = "Délai expiré. Vérifie le repli avant de repartir seul.";
    Object.assign(next, escapeOptions(command("party-now"), true));
  }
  if (next.remaining !== snapshot.remaining || !snapshot.paused) publish(next);
}

function report(error) {
  notice = error?.message || "Opération indisponible. Vérifie la connexion.";
  draw();
}

async function request(action) {
  const current = epoch,
    world = people();
  if (!live || !world.online || !world.session) throw Error("Rends-toi visible dans le massif.");
  const stillConnected = () => {
    const next = people();
    return (
      live &&
      epoch === current &&
      !document.hidden &&
      next.online &&
      next.self === world.self &&
      next.session === world.session
    );
  };
  const step = command("party-now");
  if (step.id !== world.self) throw Error("Vérifie ton personnage.");
  bindWait(step.id);
  const api = currentClient();
  if (!api) throw Error("Connexion indisponible.");
  const { data, error } = await api
    .rpc("adventure_party", {
      p_avatar: world.self,
      p_session: world.session,
      p_step: {
        x: step.x,
        y: step.y,
        speed: step.speed,
        harness: step.harness,
        rope: step.rope,
        gate: { minimum: step.gate.minimum, reason: step.gate.reason ? "blocked" : null },
        summit: step.summit,
      },
      p_action: action,
    })
    .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]));
  // An old response can arrive while presence is offline with the same
  // avatar and seat. Never let it undo the pause or award a summit.
  if (!stillConnected()) return;
  if (error) {
    if (!error.code || error.code.startsWith("PGRST") || error.code === "42501") lost();
    throw Error(error.code === "P0001" ? error.message : "La cordée n’a pas pu être confirmée.");
  }
  if (!Array.isArray(data?.members)) throw Error("Réponse de cordée incomplète.");
  disconnected = null;
  if (data.ownSequence > step.seq) {
    // Both inventories changed in the same DB commit. Read the receipt under
    // the existing save lock before allowing another item mutation.
    await partyChanged();
    if (!stillConnected()) return;
    notice = "Transfert confirmé. Ton inventaire est à jour.";
  }
  if (!data.confirmed || data.minimum > data.members.length) {
    const escape = escapeOptions(step, data.expired || snapshot.expired);
    if (escape.retreat || escape.freeRescue) Object.assign(data, escape, { expired: true });
  }
  if (data.paused || (data.confirmed && data.members.length >= 2)) {
    const remaining = data.paused ? Math.max(0, Math.min(180, data.remaining ?? 180)) : 180;
    // A server countdown supersedes the local estimate, including when
    // a different member disappeared while this device was offline.
    rememberWait(Date.now() + remaining * 1000);
  } else if (data.expired && (data.retreat || data.freeRescue)) {
    rememberWait(Math.min(deadline || Date.now(), Date.now()));
  } else {
    rememberWait(0);
  }
  publish({ ...empty(), ...data });
  return data;
}

async function tick() {
  if (!live || active || checking || stamp() < retryAt) return;
  const world = people();
  if (!world.online || document.hidden) {
    lost();
    return;
  }
  if (leaving) {
    await submit("leave");
    return;
  }
  // Recover a still-live group on reconnect. Solo play otherwise makes
  // no private position requests.
  if (!snapshot.members.length && !snapshot.paused && !snapshot.expired && checking === false) return;
  const probe = (checking = request({ op: "ping" }));
  try {
    const reply = await probe;
    // Only a successful empty roster establishes solo play. A timeout
    // during the initial lookup must not strand a reconnecting partner.
    if (checking === probe) checking = reply ? false : undefined;
  } catch {
    if (checking !== probe) return;
    checking = undefined;
    lost();
    retryAt = stamp() + 1200;
  }
}

async function submit(op, fields = {}) {
  if (!live || active) return;
  const current = epoch;
  active = true;
  notice = "";
  try {
    await checking?.catch?.(() => {});
    if (!live || current !== epoch) return;
    const action = { op, ...fields };
    if (supplies.has(op) || op === "tie" || op === "return" || fields.transfer) {
      const row = await partySync();
      if (!live || epoch !== current) return;
      action.revision = row.revision;
      delete action.transfer;
    }
    const result = await request(action);
    if (!result) return;
    if (op === "invite") {
      if (!sendInvite(fields.target, fields.nonce))
        throw Error("Envoi différé. Réessaie à proximité du partenaire.");
      pending.set(fields.target, fields.nonce);
      setTimeout(() => {
        if (pending.get(fields.target) !== fields.nonce) return;
        pending.delete(fields.target);
        draw();
      }, 60000);
      notice = "Invitation envoyée pour 60 s.";
    }
    if (op === "accept") incoming = null;
    if (op === "leave") {
      leaving = false;
      panel?.close();
    }
    if (supplies.has(op)) notice = "Proposition envoyée. Reste à l’arrêt jusqu’à la réponse.";
  } catch (error) {
    report(error);
  } finally {
    active = false;
    draw();
  }
}

export function invite(id) {
  if (pending.has(id)) {
    notice = "Invitation déjà envoyée.";
    draw();
    return Promise.resolve();
  }
  if (!people().peers.some((p) => p.id === id && p.nearby)) {
    report(Error("Rapproche-toi de ton partenaire."));
    return Promise.resolve();
  }
  return submit("invite", { target: id, nonce: uuid() });
}

function element(parent, tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  parent.append(node);
  return node;
}

function button(parent, text, action) {
  const b = element(parent, "button", text);
  b.type = "button";
  b.onclick = action;
  return b;
}

function suppliesMenu(parent, member) {
  const items = command("info").pack.items.filter((item) => item.qty > 0);
  const choices = [];
  for (const item of items) {
    if (item.kind === "food") choices.push(["food", item.id, "Donner " + item.name]);
    if (item.kind === "bottle" && !item.untreated && item.waterMl >= 150)
      choices.push(["water", item.id, "Donner 150 ml · " + item.name]);
    if (item.id === "corde-30") choices.push(["rope", item.id, "Faire porter la corde"]);
  }
  for (const [op, item, name] of choices)
    button(parent, name, () => submit(op, { item, target: member.id, nonce: uuid() }));
  if (!choices.length) element(parent, "small", "Aucune provision ni corde à proposer.");
}

// Tracking only uses positions already shared in the massif. The 30 m
// threshold applies to starting it, not to keeping a moving partner in view.
export function encounters(peers, group, following, incoming) {
  const canInvite = !incoming && (!group.members.length || (group.self === group.leader && group.members.length < 4));
  return peers.flatMap((p) => {
    const watching = p.outdoors && p.id === following;
    const propose = canInvite && p.nearby && !group.ids.includes(p.id);
    const guide = watching || (p.nearby && p.outdoors && p.id !== incoming?.id);
    return propose || guide ? [{ id: p.id, name: p.name, watching, propose, guide }] : [];
  });
}

export function followPlayer(id) {
  if (!live || !panel) return;
  if (id && !people().peers.some((p) => p.id === id && p.nearby && p.outdoors)) {
    report(Error("Ce joueur n’est plus à proximité."));
    return;
  }
  try {
    command("presence", { event: "follow", id });
  } catch (error) {
    report(error);
    return;
  }
  following = id;
  panel.close();
  draw();
}

function draw() {
  if (!section) return;
  const peers = people().peers;
  const s = snapshot;
  const tracked = peers.find((p) => p.id === following && p.outdoors);
  if (!tracked) following = null;
  compass.follow(tracked);
  const rows = encounters(peers, s, following, incoming);
  const names = new Map(peers.map((p) => [p.id, p.name]));
  const name = (id) => (id === s.self ? "Toi" : names.get(id) || "Partenaire");
  const urgent = s.paused || s.retry || s.incomplete || s.retreat || s.freeRescue;
  const offer = s.offers.some((o) => !declined.has(o.nonce));
  let title = rows.length > 1 ? rows.length + " à proximité" : rows[0]?.name || "Cordée";
  if (incoming) title = "Invitation · " + name(incoming.id);
  else if (s.paused) title = "Reconnexion · " + s.remaining + " s";
  else if (urgent) title = "Cordée à vérifier";
  else if (offer) title = "Proposition";
  else if (tracked) title = "Suivi · " + tracked.name + " · " + Math.round(tracked.distance) + " m";
  else if (s.members.length > 1) title = (s.confirmed ? "Cordée" : "Groupe") + " · " + s.members.length;
  else if (s.members.length) title = pending.size ? "Invitation envoyée" : "Mon groupe";
  if (caption.textContent !== title) {
    caption.textContent = title;
    launcher.title = title + " · Voir les actions";
  }
  launcher.classList.toggle("attention", !!(incoming || urgent || offer));
  if (notice && notice !== panel.dataset.notice) {
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice = ""; draw(); }, 5000);
  }
  panel.dataset.notice = notice;
  const memberText = s.members.map((m) => [name(m.id), m.id, m.absent, m.tied, m.harness, m.rope]);
  const key = JSON.stringify([
    live,
    incoming,
    notice,
    memberText,
    s.leader,
    s.paused,
    s.remaining,
    s.confirmed,
    s.offers,
    s.updates,
    s.receipt,
    s.freeRescue,
    s.retreat,
    s.incomplete,
    s.retry,
    rows,
    [...pending.keys()],
    [...declined],
  ]);
  if (key === lastDraw) return;
  lastDraw = key;
  section.hidden = !live || !(incoming || s.members.length || urgent || notice || rows.length);
  if (section.hidden) {
    panel.close();
    return;
  }
  panel.replaceChildren();
  const summary = element(panel, "div");
  summary.className = "party-heading";
  const heading = s.paused
    ? "Reconnexion · " + s.remaining + " s"
    : s.confirmed
      ? "Cordée · " + s.members.length + " · " + Math.floor(s.rope / (s.members.length - 1)) + " m par brin"
      : s.members.length > 1
        ? "Groupe · " + s.members.length + "/4"
        : incoming ? "Invitation en cordée" : "Rencontres";
  element(summary, "strong", heading);
  button(summary, "×", () => panel.close()).setAttribute("aria-label", "Fermer");
  if (notice) element(summary, "span", notice).setAttribute("role", "status");
  if (s.retry)
    element(
      summary,
      "span",
      "Passage non validé. Reviens au dernier point confirmé et synchronise ton équipement.",
    );
  else if (s.incomplete && s.confirmed)
    element(summary, "span", "Vérifiez l’effectif et l’équipement de chacun avant de progresser.");
  if (s.retreat) element(summary, "span", "Retourne sur tes pas vers le " + s.retreat + ".");
  if (s.freeRescue) element(summary, "span", "Replie-toi. Secours gratuit disponible en cas de blocage.");
  if (incoming) {
    element(summary, "span", name(incoming.id) + " t’invite.");
    button(summary, "Rejoindre", () => submit("accept", { nonce: incoming.nonce }));
    button(summary, "Refuser", () => {
      incoming = null;
      draw();
    });
  }
  for (const offer of s.offers) {
    if (declined.has(offer.nonce)) continue;
    const group = element(panel, "div");
    element(group, "span", name(offer.sender) + " propose " + label[offer.kind] + ".");
    const accept = (container) =>
      submit("accept", { nonce: offer.nonce, container, transfer: supplies.has(offer.kind) });
    if (offer.kind === "water") {
      const bottles = command("info").pack.items.filter(
        (i) => i.kind === "bottle" && i.qty > 0 && i.capacityMl - i.waterMl >= 150,
      );
      if (!bottles.length) element(group, "small", "Il faut 150 ml de place dans une flasque.");
      for (const b of bottles) button(group, "Recevoir · " + b.name, () => accept(b.id));
    } else button(group, "Accepter", () => accept());
    button(group, "Refuser", () => {
      declined.add(offer.nonce);
      draw();
    });
  }
  if (s.paused) return;
  if (s.members.length > 1) {
    const self = s.members.find((m) => m.id === s.self);
    element(
      panel,
      "small",
      s.confirmed
        ? "Restez à portée de corde."
        : "Un baudrier par personne et au moins une corde. Chacun confirme sur place.",
    );
    button(summary, self?.tied ? "Se désencorder" : "S’encorder", () => submit(self?.tied ? "untie" : "tie"));
  }
  for (const m of s.members) {
    const part = element(panel, "details");
    element(
      part,
      "summary",
      name(m.id) + (m.id === s.leader ? " · premier" : "") + (m.tied ? " · prêt" : ""),
    );
    element(
      part,
      "small",
      (m.harness ? "Baudrier équipé" : "Sans baudrier") + (m.rope ? " · Corde 30 m" : ""),
    );
    if (m.id === s.self) continue;
    if (s.leader === s.self)
      button(part, "Proposer la tête", () => submit("leader", { target: m.id, nonce: uuid() }));
    part.ontoggle = () => {
      if (part.open && !part.dataset.items) {
        part.dataset.items = "1";
        suppliesMenu(part, m);
      }
    };
  }
  for (const { id, name, watching, propose, guide } of rows) {
    const row = element(panel, "div");
    row.className = "party-peer";
    element(row, "strong", name);
    if (propose && pending.has(id)) element(row, "small", "En attente de réponse");
    else if (propose) button(row, "Proposer une cordée", () => invite(id));
    if (guide) {
      button(row, watching ? "Ne plus suivre" : "Suivre", () => followPlayer(watching ? null : id));
    }
  }
  if (rows.some((row) => row.guide))
    element(panel, "small", "Marche automatique. Déplace-toi pour reprendre la main.");
  for (const u of s.updates) {
    if (u.kind === "rope" && !u.returned)
      button(panel, "Restituer la corde", () => submit("return", { nonce: u.nonce }));
  }
  if (s.members.length) button(panel, "Quitter le groupe", () => submit("leave"));
}

export function installParty(dispatch, navigation) {
  compass = navigation;
  command = dispatch;
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  section = document.getElementById("adventure-party");
  if (section) {
    section.replaceChildren();
    panel = element(document.body, "dialog");
    panel.id = "party-actions";
    panel.setAttribute("aria-label", "Rencontres et cordée");
    panel.onkeydown = (event) => event.stopPropagation();
    panel.setAttribute("closedby", "any");
    launcher = button(section, "", () => panel.showModal());
    caption = element(launcher, "span");
    launcher.setAttribute("aria-haspopup", "dialog");
    signal.addEventListener("abort", () => {
      clearTimeout(noticeTimer);
      panel.remove();
    }, { once: true });
    lastDraw = "";
  }
  // Closing the dialog returns focus to the launcher. Movement keys must
  // still reach the game on the first press.
  section?.addEventListener("keydown", (event) => {
    if (event.key === " " || event.key === "Enter") event.stopPropagation();
  }, { signal });
  // Restart can replace a character between two HUD frames. Rebind even
  // when the game never left the adventure screen, including offline.
  window.addEventListener(
    "adventure-checkpoint",
    () =>
      queueMicrotask(() => {
        if (!live || !waitKey || signal.aborted || document.body?.dataset?.adventure == null) return;
        const previous = waitKey;
        try {
          bindWait(command("party-now").id);
        } catch {
          return; // Closing the previous session also sends a checkpoint.
        }
        if (previous !== waitKey) draw();
      }),
    { signal },
  );
  // The event is emitted synchronously while Rust owns the app mutably.
  // Leave that stack before calling back into the viewer.
  window.addEventListener(
    "adventure-rescued",
    () =>
      queueMicrotask(() => {
        if (!live || (!snapshot.members.length && !snapshot.paused)) return;
        leaving = true;
        rememberWait(0);
        publish(empty());
        void tick();
      }),
    { signal },
  );
  window.addEventListener(
    "adventure-invite",
    (event) => {
      if (!live || snapshot.members.length || !people().peers.some((p) => p.id === event.detail?.id)) return;
      incoming = event.detail;
      const id = incoming.nonce;
      draw();
      setTimeout(() => {
        if (incoming?.nonce === id) {
          incoming = null;
          draw();
        }
      }, 60000);
    },
    { signal },
  );
  window.addEventListener(
    "adventure-party-gesture",
    (event) => {
      if (live && snapshot.members.length > 1 && Object.hasOwn(gestures, event.detail?.gesture))
        void submit("gesture", { gesture: event.detail.gesture });
    },
    { signal },
  );
  window.addEventListener(
    "adventure-online",
    (event) => {
      if (event.detail?.online) {
        if (!checking) checking = undefined;
        void tick();
      } else {
        // A replacement socket may recover the same avatar and seat before
        // a response from the previous connection has arrived.
        epoch++;
        lost();
      }
    },
    { signal },
  );
  window.addEventListener("adventure-people", draw, { signal });
  const timer = setInterval(tick, partyPeriodMs);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  draw();
}

export function updateParty(s) {
  const next = !!s?.journal;
  if (next === live) {
    // The engine owns both the transition from a map route and manual takeover.
    const tracked = s?.journal?.following ?? null;
    if (tracked !== following) {
      following = tracked;
      draw();
    }
    return;
  }
  live = next;
  epoch++;
  if (!live) {
    following = null;
    snapshot = empty();
    waitKey = undefined;
    deadline = 0;
    leaving = false;
    messages.clear();
    declined.clear();
    pending.clear();
    incoming = disconnected = null;
    notice = "";
  } else {
    bindWait(command("party-now").id);
    checking = undefined;
    void tick();
  }
  draw();
}

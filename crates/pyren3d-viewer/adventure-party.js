import { cloudSession, cloudEnabled } from "./adventure-cloud.js";
// Invitations go through public presence. Every decision about the group
// comes back privately from the server with the character and seat pinned.
import { currentClient } from "./auth.js";
import { people, partyRelay, groupCanInvite, sendInvite, gestures, meetingDelays, meetingFields, sendMeeting } from "./adventure-presence.js";
import { partySync, partyChanged } from "./adventure-sync.js";
import { product } from "./race-catalog.js";
import { confirmImpact } from "./adventure-alerts.js";

// Render positions at the original cadence. In relay mode the SQL lease
// lasts 3 seconds. Renew well before expiry, even when nobody moves.
export const partyPeriodMs = 240;
const heartbeatMs = 1200;
let heartbeat;

const empty = () => ({ members: [], ids: [], offers: [], updates: [], confirmed: false, paused: false });
const uuid = () => crypto.randomUUID();
const supplies = new Set(["water", "food", "rope"]);
const label = {
  water: "150 ml d’eau",
  food: "une ration",
  rope: "le portage de la corde",
  leader: "la tête de cordée",
};
let launcher, caption, panel, modal, walking, compass, following, noticeTimer, selectedMember;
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
  messages = new Map(),
  sentSupplies = new Map();
let requests = new Map();

// A help request is an invitation to accompany a walker or offer supplies,
// never permission to move them, debit their pack or grant recovery.
// Match only the private roster. Public greetings cannot open these actions.
export function helpRequests(previous, group, now, resumed = false) {
  const next = new Map();
  if (group.paused || !group.party || group.members.length < 2) return next;
  for (const { id, absent, gesture, gestured } of group.members) {
    if (absent || !gestured) continue;
    const old = previous.get(id);
    if (!resumed && old?.token === gestured) {
      next.set(id, old);
      continue;
    }
    const request = !resumed && ["tired", "help", "food", "water"].includes(gesture);
    // Keep the last token even after expiration to prevent a replay.
    next.set(id, { token: gestured, gesture, until: request ? now + 60000 : 0 });
  }
  return next;
}

function requestFor(id) {
  const request = requests.get(id);
  return request?.until > stamp() ? request.gesture : undefined;
}

export function confirmedPass(action, updates, sent) {
  // A reconnect may bring receipts for old transfers. Only animate a
  // locally initiated proposal or acceptance with a matching fresh receipt.
  for (const { nonce, kind, returned } of updates || []) {
    if (returned || !supplies.has(kind)) continue;
    if (action.op === "accept" && action.nonce === nonce) return { receiving: true };
    if (sent.get(nonce)?.kind === kind) return { receiving: false };
  }
}
let leaving = false;
// The server may be creating or restoring a group while the local roster
// is still empty. A takeoff must wait for that response.
export function partyRequestPending() {
  return !!(active || checking);
}

// A local intention lasts only while this seat stays at the same relay.
// Only the private RPC response can grant protection to the other player.
let belayIntent;
export function belayNeighbors(group) {
  if (!group.confirmed || group.paused || !Object.hasOwn(group, "assuring")) return [];
  const i = group.members.findIndex(m => m.id === group.self);
  if (i < 0) return [];
  return group.members.filter((m, j) => Math.abs(i - j) === 1 && !m.absent);
}

export function relayPartners() {
  const peers = people().peers;
  return belayNeighbors(snapshot).map(m => ({
    id: m.id,
    name: peers.find(p => p.id === m.id)?.name || "Partenaire " + (snapshot.members.indexOf(m) + 1),
    active: m.id === snapshot.assuring,
  }));
}

export function assure(target, relay) {
  if (!target) {
    belayIntent = null;
    return;
  }
  if (!relay || command("party-now").relay !== relay || !belayNeighbors(snapshot).some(m => m.id === target))
    throw Error("Vérifie ta position et la cordée.");
  belayIntent = { target, relay, party: snapshot.party };
}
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
  heartbeat = undefined;
  if (waitKey) {
    epoch++;
    checking = undefined;
    leaving = false;
    messages.clear();
    sentSupplies.clear();
    requests.clear();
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
    ? { ...group, paused: true, remaining, belay: null, assuring: null, approved: null, receipt: null }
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
  if (!state.confirmed || state.paused || state.party !== snapshot.party) belayIntent = null;
  requests = helpRequests(requests, state, stamp(), resumed);
  if (resumed || state.paused || !state.members.length) sentSupplies.clear();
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
  heartbeat = undefined;
  partyRelay()?.authorize(null);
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

let actions, tripName, departureAttempt, journal, briefing, walkingHeading;

function refreshBriefing(goal) {
  briefing = actions.briefing(goal);
  tripName = briefing?.name;
}

export function canPropose() {
  return live && people().online && !snapshot.expedition &&
    (!snapshot.members.length || snapshot.self === snapshot.leader);
}

export async function proposeQuest(goal) {
  await submit("propose", { goal });
  showGroup();
}

function resolveGoal(id) {
  const { offers, journey } = command("info", { view: "board" });
  if (id === "isard") return !journey.animals?.some(a => a.id === id) && "Observer un isard";
  if (id === "dplus1500") return !journey.ascentPaid && "Cumuler 1 500 m de D+";
  return offers?.find(site => site.id === id && site.kind !== "loop")?.name;
}

// The RPC authorizes departure. Each game still checks its own refuge and
// objective, and records the normal pin action in its own replay.
export function departureAllowed(data, step) {
  const trip = data.expedition;
  return trip?.phase === "live" && trip.states[data.self] === "ready" &&
    !data.paused && !step.quest && step.room === trip.origin;
}

// An optional wall-clock agreement. Never write it into a server snapshot,
// a saved walk, or the actions that authorize an expedition.
const minute = 60_000;
const paris = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
export class DepartureMeeting {
  seen = new Map();

  sync(group, room, world, now = Date.now()) {
    const { self, leader, expedition: trip, members } = group;
    const ids = members.map(m => m.id).sort();
    const available = !!room && room === trip?.origin && trip.phase === "preparing" && trip.id &&
      group.party && !group.paused && world.online && !world.flying && world.room === room && world.self === self &&
      ids.length >= 2 && ids.length <= 4 && ids.includes(leader) && ids.includes(self) &&
      members.every(m => !m.absent && ["ready", "packing"].includes(trip.states[m.id]) &&
        (m.id === self || world.peers.some(p => p.id === m.id && p.nearby)));
    const key = available && JSON.stringify([group.party, trip.id, room, leader, self, ids]);
    if (key !== this.key || this.proposal?.at <= now) this.proposal = null;
    for (const [nonce, at] of this.seen) if (at <= now) this.seen.delete(nonce);
    this.key = key;
    this.self = self;
    this.leader = leader;
    this.targets = ids.filter(id => id !== self);
    this.minute = available ? Math.floor(now / minute) * minute : null;
  }

  send(reply, at, send = sendMeeting, now = Date.now()) {
    const nonce = reply === "propose" ? uuid() : this.proposal?.nonce;
    return this.apply({ id: this.self, reply, at, nonce }, now, send);
  }

  apply(message, now = Date.now(), send) {
    if (!this.key || !message || (send ? message.id !== this.self : !this.targets.includes(message.id))) return false;
    const fields = meetingFields(message, now);
    if (!fields) return false;
    const { nonce, at, reply } = fields;
    const { id } = message;
    const proposal = this.proposal;
    if (reply === "propose") {
      if (id !== this.leader || this.seen.has(nonce)) return false;
    } else if (proposal?.nonce !== nonce || proposal.at !== at ||
        proposal.accepted.includes(id) || proposal.declined.includes(id)) return false;
    if (send && !send(this.targets, fields)) return false;
    if (reply === "propose") {
      this.seen.set(nonce, at);
      this.proposal = { nonce, at, accepted: [id], declined: [] };
    } else {
      (reply === "accept" ? proposal.accepted : proposal.declined).push(id);
    }
    return true;
  }
}
const meeting = new DepartureMeeting();

function applyExpedition(data) {
  const trip = data.expedition;
  if (!trip) {
    briefing = tripName = departureAttempt = undefined;
    return;
  }
  if (trip.id !== snapshot.expedition?.id ||
      (trip.phase === "preparing" && snapshot.expedition.states[data.self] === "away" &&
       trip.states[data.self] !== "away")) {
    if (trip.phase === "preparing") refreshBriefing(trip.goal);
    else tripName = resolveGoal(trip.goal);
    if (!tripName && trip.phase !== "preparing" && trip.goal.includes(":")) {
      try {
        tripName = command("presence", { event: "site", id: trip.goal }).name;
      } catch {
        // An unavailable site must not block synchronization of the roster.
      }
    }
  }
  if (trip.phase !== "live" || trip.states[data.self] !== "ready" || data.paused) return;
  const now = command("party-now");
  if (now.quest === trip.goal) return;
  if (!departureAllowed(data, now) || departureAttempt === trip.id) return;
  departureAttempt = trip.id;
  try {
    command("pin", { id: trip.goal });
    notice = "";
  } catch (error) {
    notice = error.message;
  }
}

const stageNames = {
  away: "Hors du refuge", packing: "En préparation", ready: "Prêt", hut: "Au refuge",
  walking: "En route", arrived: "Objectif atteint", withdrawn: "Objectif abandonné",
};

const participants = s => s.members.filter(m => s.expedition.states[m.id] !== "withdrawn");

export function preparingGoal() {
  const trip = snapshot.expedition;
  return trip?.phase === "preparing" ? trip.goal : null;
}

export function sharedObjective(goal, s = snapshot) {
  const trip = s.expedition;
  if (!goal || trip?.goal !== goal || trip.phase !== "live" ||
      !trip.states[s.self] || trip.states[s.self] === "withdrawn") return "";
  const count = participants(s).filter(m => trip.states[m.id]).length;
  return count > 1 ? "Objectif commun · " + count + " participants" : "";
}

export function departureImpact(s) {
  const trip = s.expedition;
  if (trip?.phase !== "live" || trip.states[s.self] === "withdrawn") return "";
  const others = participants(s).length - 1;
  return others >= 2 ? "Les " + others + " autres pourront continuer ensemble."
    : "La tentative à deux prendra fin. Ton partenaire gardera son objectif.";
}

export function departureWarnings(s, op, traverseTeam) {
  const lines = [];
  if (traverseTeam > 1 && s.members.some(m => m.id === s.self && m.tied))
    lines.push("La cordée perdra le classement de cette traversée, même si vous vous réencordez. Tu pourras continuer à titre personnel.");
  const impact = op === "leave" && departureImpact(s);
  if (impact) lines.push(impact);
  return lines;
}

async function leaveOrUntie(op) {
  const current = epoch;
  const { party, self } = snapshot;
  const sameGroup = () => live && epoch === current && snapshot.party === party && snapshot.self === self && !snapshot.paused;
  try {
    const tracking = journal?.traverse ? await import("./adventure-verified.js") : null;
    if (!sameGroup()) return;
    const warnings = () => departureWarnings(snapshot, op, journal?.traverse && tracking?.verifiedTraverseTeam(self));
    const lines = warnings();
    if (lines.length) {
      const confirm = op === "leave" ? "Quitter le groupe" : "Se désencorder";
      if (!await confirmImpact({ title: confirm + " ?", lines, confirm, owner: panel.closest("dialog[open]") })) return;
      if (!sameGroup()) return;
      if (lines.join("\n") !== warnings().join("\n") || !!tracking !== !!journal?.traverse)
        return report(Error("La cordée a changé. Vérifie le groupe avant de confirmer."));
    }
    if (op === "untie" && !snapshot.members.some(m => m.id === self && m.tied)) return;
    await submit(op);
  } catch (error) {
    report(error);
  }
}

export function abandonWarning() {
  if (snapshot.expedition?.goal !== journal?.quest) return "";
  const impact = departureImpact(snapshot);
  if (!impact) return "";
  const unchanged = [journal.recording && "ta sortie", journal.guidedQuest && "ton guidage"].filter(Boolean);
  return impact + (unchanged.length ? " Aucun changement pour " + unchanged.join(" et ") + "." : "");
}

function closeGroup() {
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  selectedMember = undefined;
  if (modal.open) modal.close();
  else if (!journal?.room) document.getElementById("av-group-status")?.focus({ preventScroll: true });
}

export function showGroup() {
  if (!live || !panel || section.hidden) return;
  if (preparingGoal()) refreshBriefing(preparingGoal());
  const parent = journal?.room ? modal : document.getElementById("rh-stats-info");
  parent.append(panel);
  panel.hidden = false;
  lastDraw = "";
  draw();
  if (journal?.room && !modal.open) modal.showModal();
  else panel.querySelector("button")?.focus({ preventScroll: true });
}

export function tripSummary(s) {
  const { phase, states } = s.expedition;
  const team = participants(s);
  const total = stage => team.filter(m => states[m.id] === stage).length;
  if (phase === "done") return states[s.self] === "withdrawn" ? "Groupe arrivé" : "Expédition réussie";
  if (phase === "interrupted") return states[s.self] === "withdrawn" ? "Objectif abandonné" : "Poursuite en solo";
  if (phase === "preparing") {
    const ready = total("ready");
    if (team.length === 1) return "Inviter des partenaires";
    if (ready === team.length) return ready + " accords sur " + team.length;
    return ready ? ready + "/" + team.length + (ready > 1 ? " prêts" : " prêt") : "Préparation";
  }
  if (states[s.self] === "withdrawn") return "Objectif abandonné";
  if (total("arrived")) return total("arrived") + "/" + team.length + (total("arrived") > 1 ? " arrivés" : " arrivé");
  if (total("hut") === team.length) return "Au refuge";
  return "En route";
}

function brief(parent, info) {
  if (!info) return;
  const title = element(parent, "strong", info.name);
  title.className = "party-goal";
  title.tabIndex = -1;
  if (info.summary) element(parent, "small", info.summary);
  if (info.difficulty) element(parent, "small", info.difficulty);
}

function renderMeeting(parent, s, name) {
  if (!journal?.room || journal.room !== s.expedition.origin || s.members.length < 2) return;
  const { proposal, key } = meeting;
  if (!key) {
    element(parent, "small", "Pour convenir d’une heure, rejoignez tous le refuge et restez visibles.");
    return;
  }
  const lead = s.self === s.leader;
  const box = element(parent, "div");
  box.className = "party-meeting";
  function choose(reply, at) {
    meeting.sync(snapshot, journal?.room, people());
    if (key !== meeting.key || proposal !== meeting.proposal) return draw();
    notice = meeting.send(reply, at) ? "" : "Heure non transmise. Vérifie la présence du groupe et réessaie dans 2 s.";
    draw();
  }
  const time = proposal && paris.format(proposal.at);
  const heading = element(box, "b", proposal ? "Départ à " + time + " ?" : "Convenir d’une heure");
  if (proposal) {
    const { declined, accepted, at } = proposal;
    const all = accepted.length === s.members.length;
    const status = element(box, "small");
    status.setAttribute("role", "status");
    if (declined.length) {
      heading.textContent = time + " · heure refusée";
      status.textContent = declined.map(name).join(", ") + (lead ? " · Propose une autre heure." : " · En attente d’une autre heure.");
    } else if (all) {
      heading.textContent = "Heure convenue · " + time;
      status.textContent = "Tout le groupe est d’accord.";
    } else {
      status.textContent = accepted.length + "/" + s.members.length + " d’accord · " + accepted.map(name).join(", ");
      if (!accepted.includes(s.self)) {
        button(box, "Accepter " + time, () => choose("accept", at));
        button(box, "Refuser l’heure", () => choose("decline", at));
      }
    }
  }
  if (lead) {
    element(box, "small", (proposal ? "Reproposer" : "Proposer") + " · heure réelle de Paris");
    const slots = element(box, "div");
    slots.className = "party-times";
    for (const delay of meetingDelays) {
      const at = meeting.minute + delay * minute;
      const slot = button(slots, paris.format(at), () => choose("propose", at));
      element(slot, "small", "+" + delay + " min");
      slot.disabled = proposal?.at === at;
    }
  } else if (!proposal) {
    element(box, "small", name(s.leader) + " peut proposer une heure de départ au groupe.");
  }
  element(box, "small", (lead ? "" : "Heure réelle de Paris · ") + "Heure facultative. Une fois tout le monde prêt, le chef lance le départ.");
}

function renderTrip(parent, s, name, rows) {
  const trip = s.expedition;
  const lead = s.self === s.leader;
  const preparing = trip.phase === "preparing";
  const mine = trip.states[s.self];
  const ready = mine === "ready";
  const run = op => submit(op, { trip: trip.id });
  const box = element(parent, "div");
  box.className = "party-expedition";
  const status = tripSummary(s);
  if (journal?.room || trip.phase !== "live") {
    element(box, "small", trip.phase === "interrupted" ? "Fin de la tentative collective" :
      trip.phase === "live" && status === "Au refuge" ? "Expédition lancée" : status).setAttribute("role", "status");
    brief(box, preparing && briefing ? briefing : { name: tripName || "Objectif du groupe" });
  }
  if (preparing && lead) {
    for (const row of rows.filter(r => r.propose)) {
      const guest = element(box, "div");
      guest.className = "party-member";
      element(guest, "b", row.name).translate = false;
      if (pending.has(row.id)) element(guest, "em", "Invitation envoyée");
      else {
        const send = button(guest, "Inviter", () => invite(row.id));
        send.setAttribute("aria-label", "Inviter " + row.name);
        if (s.members.length === 1) send.className = "party-primary";
      }
    }
    if (s.members.length === 1 && !rows.some(r => r.propose))
      element(box, "small", "Attends un partenaire en ligne au même refuge.");
  }
  const team = participants(s);
  if (trip.phase === "live" && team.length !== s.members.length)
    element(box, "small", team.length + " joueurs poursuivent l’expédition.");
  renderMembers(box, s, name);
  if (s.paused) return;
  if (preparing) {
    if (!briefing || mine === "away" || journal?.quest) {
      element(box, "small", journal?.quest ? "Termine d’abord ton expédition personnelle." : "Vérifie l’objectif au refuge de départ.");
    } else {
      const { need, warning, pack } = briefing;
      if (need || warning) element(box, "span", [need, warning].filter(Boolean).join(" · ")).className = "party-needs";
      if (!ready) {
        const prepare = button(box, "Préparer mon sac", () => { closeGroup(); actions.pack(trip.goal, pack); });
        if (need) prepare.className = "party-primary";
      }
      if (s.members.length > 1 || ready) {
        const agree = button(box, ready ? "Retirer mon accord" : "Je suis prêt", () => run(ready ? "unready" : "ready"));
        if (!need && !ready) agree.className = "party-primary";
      }
    }
    if (ready && team.length > 1 && team.every(m => trip.states[m.id] === "ready")) {
      if (lead) button(box, "Lancer l’expédition", () => run("launch")).className = "party-primary";
      else element(box, "small", name(s.leader) + " va donner le départ.").setAttribute("role", "status");
    }
    renderMeeting(box, s, name);
    if (lead) button(box, "Annuler l’objectif du groupe", () => run("cancel")).className = "party-link";
  } else if (trip.phase === "live") {
    if (mine === "withdrawn") return;
    if (mine === "arrived") {
      element(box, "small", "Attends les autres pour valider l’expédition.");
      return;
    }
    if (journal?.room) {
      const recording = journal.recording;
      const details = [recording ? recording.paused ? "Sortie en pause" : "Sortie en cours" : "Aucune sortie en cours",
        journal.guidedQuest && "Guidage actif"].filter(Boolean);
      element(box, "small", details.join(" · "));
    }
    if (!journal?.guidedQuest && trip.goal.includes(":") && ["walking", "hut"].includes(mine))
      button(box, "Lancer le guidage", () => { closeGroup(); actions.guide(trip.goal); }).className = "party-primary";
  } else {
    const left = s.members.find(m => trip.states[m.id] === "withdrawn");
    const cause = !left ? "Un partenaire a quitté le groupe." :
      left.id === s.self ? "Tu as abandonné l’objectif." : name(left.id) + " a abandonné l’objectif.";
    const next = mine === "withdrawn" || mine === "arrived" ? "" : " Tu gardes ton objectif en solo.";
    element(box, "small", trip.phase === "done"
      ? "Tous les participants ont atteint l’objectif. Chacun conserve ses gains." : cause + next);
    if (lead) button(box, "Clore le bilan du groupe", () => run("cancel"));
  }
}

// The room has its own controls. Outdoors the activity sheet is the only
// entry point, including before a goal is chosen and after leaving a quest.
export function groupRow(s, title, attention) {
  const count = s.members.length;
  if (!count) return { label: title, status: "" };
  const trip = s.expedition && tripSummary(s);
  const status = attention ? title : trip && trip !== "En route" ? trip :
    count + (count > 1 ? " joueurs" : " joueur");
  return { label: s.confirmed ? "Voir la cordée" : "Voir le groupe", status };
}

function renderGroupStatus(s, title, attention) {
  const hud = document.getElementById("av-group-status");
  if (!hud) return;
  hud.hidden = section.hidden || !!journal?.room;
  hud.replaceChildren();
  hud.toggleAttribute("data-group", !!s.members.length);
  if (hud.hidden) {
    hud.removeAttribute("data-need");
    return;
  }
  const row = groupRow(s, title, attention);
  element(hud, "b", row.label);
  element(hud, "span", row.status);
  if (attention && !hud.hasAttribute("data-need") && panel.hidden && !hud.getClientRects().length)
    actions.alert(title);
  hud.toggleAttribute("data-need", attention);
  hud.onclick = showGroup;
  hud.setAttribute("aria-controls", "party-actions");
}

// Private positions arrive much more often than roster changes. Updating
// just the distance preserves focus and an open exchange menu.
export function partnerGap(dx, dy, heading) {
  const gap = Math.hypot(dx, dy);
  if (!Number.isFinite(gap)) return "";
  if (gap < 2) return "À tes côtés";
  const angle = heading * Math.PI / 180;
  const ahead = (dx * Math.sin(angle) + dy * Math.cos(angle)) / gap;
  return Math.round(gap) + " m" + (ahead > .8 ? " devant" : ahead < -.8 ? " derrière" : " d’écart");
}

export function partnerInfo(s, member, heading, moving) {
  const self = s.members.find(m => m.id === s.self);
  const states = s.expedition?.states;
  const fallback = { gap: "", exchange: "À confirmer à l’arrêt, à 5 m maximum." };
  if (!self || !member || member.id === self.id || member.absent || s.paused ||
      (states && (states[self.id] !== "walking" || states[member.id] !== "walking"))) return fallback;
  const dx = member.x - self.x, dy = member.y - self.y;
  const gap = partnerGap(dx, dy, heading);
  if (!gap) return fallback;
  const exchange = Math.hypot(dx, dy) > 5 ? "Rapprochez-vous à 5 m ou moins, puis arrêtez-vous." :
    moving ? "À portée · Arrêt requis pour accepter." : "À portée · Vous devez être tous les deux à l’arrêt.";
  return { gap, exchange };
}

function updateDistance(s) {
  if (panel.hidden || journal?.room) return;
  const relay = partyRelay();
  const hint = panel.querySelector(".party-range");
  for (const target of panel.querySelectorAll("[data-gap]")) {
    const member = s.members.find(m => m.id === target.dataset.gap);
    const point = member && relay?.position(member.id);
    const { gap, exchange } = partnerInfo(s, point ? { ...member, x: point.x, y: point.y } : member, walkingHeading, walking);
    const profileGear = selectedMember && !s.expedition && !member.absent;
    const label = gap || (profileGear ? "" : memberStatus(s, member));
    if (target.hidden !== !label) target.hidden = !label;
    if (target.textContent !== label) target.textContent = label;
    if (hint && hint.textContent !== exchange) hint.textContent = exchange;
  }
}

// A long stride near the end of the rope needs a fresh server decision.
function taut(group) {
  if (!group.confirmed) return false;
  const slack = group.rope / (group.members.length - 1);
  return group.members.some((m, i, members) => i &&
    Math.hypot(m.x - members[i - 1].x, m.y - members[i - 1].y) >= slack * .7);
}

async function request(action, sample) {
  const relay = partyRelay();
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
      !next.flying &&
      next.self === world.self &&
      next.session === world.session &&
      partyRelay() === relay
    );
  };
  const step = sample ?? command("party-now");
  if (step.flying) return;
  if (step.id !== world.self) throw Error("Vérifie ton personnage.");
  bindWait(step.id);
  if (belayIntent && (step.relay !== belayIntent.relay || belayIntent.party !== snapshot.party ||
      !belayNeighbors(snapshot).some(m => m.id === belayIntent.target))) belayIntent = null;
  const requested = belayIntent;
  const api = currentClient();
  const cloud = cloudSession(document.body.dataset.account);
  if (cloudEnabled() && !cloud) throw Error("Session de jeu interrompue.");
  if (!cloud && !api) throw Error("Connexion indisponible.");
  const trip = snapshot.expedition;
  // A failed local departure must not be replayed as a new recording.
  if (action.op === "ping" && trip?.phase === "live" && trip.states[world.self] === "ready" &&
      departureAttempt === trip.id && !step.quest) action = { op: "decline", trip: trip.id };
  const position = {
    x: step.x,
    y: step.y,
    speed: step.speed,
    harness: step.harness,
    rope: step.rope,
    verified: step.verified,
    relay: step.relay,
    assure: requested?.target,
    renewBelay: requested?.confirmed,
    gate: { minimum: step.gate.minimum, reason: step.gate.reason ? "blocked" : null },
    summit: step.summit,
    room: step.room,
    quest: step.quest,
    success: step.success,
    available: !step.quest && !journal?.rest && !journal?.busy && !journal?.incident &&
      (action.op !== "ready" || !!resolveGoal(trip?.goal)),
  };
  const now = stamp();
  // Without a relay, every movement still needs to reach the other players via SQL.
  const changes = JSON.stringify(relay
    ? { ...position, x: undefined, y: undefined, speed: step.speed > .1 }
    : position);
  if ((relay || step.speed === 0) && action.op === "ping" && heartbeat && heartbeat.relay === relay &&
      heartbeat.session === world.session && heartbeat.avatar === world.self &&
      heartbeat.changes === changes && now - heartbeat.at < heartbeatMs &&
      snapshot.members.length && !snapshot.paused && !snapshot.expired && !snapshot.incomplete && !taut(snapshot) &&
      !step.relay && !step.summit && !step.gate.reason && !(step.gate.minimum > 1) &&
      !snapshot.belay && !requested && !snapshot.retry &&
      Math.hypot(step.x - heartbeat.x, step.y - heartbeat.y) < 10) return snapshot;
  const args = { p_avatar: world.self, p_session: world.session, p_step: position, p_action: action };
  const { data, error } = cloud ? await cloud.rpc("party", args, controller.signal)
    : await api.rpc(relay ? "adventure_party_live" : "adventure_party", args)
      .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]));
  // An old response can arrive while presence is offline with the same
  // avatar and seat. Never let it undo the pause or award a summit.
  if (!stillConnected() || (!snapshot.members.length && command("party-now").flying)) return;
  if (error) {
    if (!error.code || error.code.startsWith("PGRST") || error.code === "42501") lost();
    throw Error(error.code === "P0001" ? error.message : "La cordée n’a pas pu être confirmée.");
  }
  if (!Array.isArray(data?.members)) throw Error("Réponse de cordée incomplète.");
  if (relay) {
    const { ticket } = data;
    delete data.ticket;
    relay.authorize(ticket, data.party + ":" + data.members.map(m => m.id).join(","));
    if (!stillConnected()) return;
  }
  heartbeat = { relay, changes, session: world.session, avatar: world.self, at: now, x: step.x, y: step.y };
  if (requested && requested === belayIntent) {
    if (data.assuring === requested.target) requested.confirmed = true;
    else {
      belayIntent = null;
      actions.alert("Assurage indisponible. Vérifie ta position et la cordée.");
    }
  }
  disconnected = null;
  if (data.ownSequence > step.seq) {
    // Both inventories changed in the same DB commit. Read the receipt under
    // the existing save lock before allowing another item mutation.
    await partyChanged();
    if (!stillConnected()) return;
    notice = "Transfert confirmé. Ton inventaire est à jour.";
    const pass = confirmedPass(action, data.updates, sentSupplies);
    if (pass && !data.paused && snapshot.party === data.party && !journal?.room) {
      try {
        command("presence", { event: "handoff", ...pass });
      } catch {
        // A scene change can interrupt the animation, never the committed save.
      }
    }
  }
  for (const { nonce } of data.updates || []) sentSupplies.delete(nonce);
  for (const [nonce, sent] of sentSupplies) if (now >= sent.until) sentSupplies.delete(nonce);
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
  if (action.op === "preview" && incoming?.nonce === action.nonce) {
    incoming.info = data.invitedGoal ? actions.briefing(data.invitedGoal) : null;
    incoming.loading = false;
  }
  // Use recent movement, never the camera's direction. At rest the distance
  // is still meaningful but we cannot say who is ahead.
  const prev = snapshot.members.find(m => m.id === data.self);
  const currentStep = data.members.find(m => m.id === data.self);
  walkingHeading = undefined;
  if (prev && currentStep && !snapshot.paused) {
    const dx = currentStep.x - prev.x, dy = currentStep.y - prev.y;
    if (Math.hypot(dx, dy) >= .1) walkingHeading = Math.atan2(dx, dy) * 180 / Math.PI;
  }
  applyExpedition(data);
  publish({ ...empty(), ...data });
  return data;
}

async function tick() {
  if (!live || stamp() < retryAt) return;
  if (meeting.key && Date.now() >= meeting.minute + minute) draw();
  const world = people();
  if (world.flying) return;
  if (!world.online || document.hidden) {
    lost();
    return;
  }
  const relay = partyRelay();
  let sample;
  if (relay && !leaving && snapshot.members.length > 1 && !snapshot.paused && !snapshot.expired) {
    try {
      sample = command("party-now");
      if (sample.flying) return;
      if (sample.id === world.self) relay.move(sample);
    } catch {
      lost();
      return;
    }
  }
  if (active || checking) return;
  if (leaving) {
    await submit("leave");
    return;
  }
  // Recover a still-live group on reconnect. Solo play otherwise makes
  // no private position requests.
  if (!snapshot.members.length && !snapshot.paused && !snapshot.expired && checking === false) return;
  const probe = (checking = request({ op: "ping" }, sample));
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
      closeGroup();
    }
    if (op === "leader") notice = "Proposition envoyée. Le groupe doit être à l’arrêt pour changer de chef.";
    if (supplies.has(op)) {
      sentSupplies.set(fields.nonce, { kind: op, until: stamp() + 60000 });
      notice = "Proposition envoyée pour 60 s. Reste à l’arrêt jusqu’à la réponse.";
    }
    if (op === "gesture" && fields.gesture === "tired")
      notice = "Demande d’accompagnement envoyée au groupe pour 60 s.";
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

function equipment(m) {
  return m.tied ? "Encordé" : m.harness ? "Baudrier équipé" : "Sans baudrier";
}

function memberStatus(s, m) {
  if (m.absent) return "Absent";
  const trip = s.expedition;
  if (!trip) return equipment(m);
  const state = trip.states[m.id];
  if (trip.phase === "interrupted" && state !== "withdrawn" && state !== "arrived") return "En solo";
  return stageNames[state] || "En attente";
}

function selectMember(id) {
  const previous = selectedMember;
  selectedMember = id;
  draw();
  const focus = id ? panel.querySelector(".party-back") :
    [...panel.querySelectorAll("[data-member]")].find(row => row.dataset.member === previous);
  panel.scrollTop = 0;
  const container = journal?.room ? modal : panel.closest("#rh-sheet-body");
  if (container) container.scrollTop = 0;
  focus?.focus({ preventScroll: !!id });
}

function initials(parent, name) {
  const badge = element(parent, "i", [...name][0]?.toUpperCase());
  badge.className = "party-initial";
  badge.setAttribute("aria-hidden", "true");
}

function renderMembers(parent, s, name) {
  const list = element(parent, "div");
  list.className = "party-roster";
  for (const m of s.members) {
    const own = m.id === s.self && !journal?.room;
    const row = own ? element(list, "div") : button(list, "", () => selectMember(m.id));
    row.dataset.member = m.id;
    const label = own ? "Moi" : name(m.id);
    initials(row, label);
    const member = element(row, "b");
    if (own) member.textContent = label;
    else element(member, "bdi", label).translate = false;
    if (m.id === s.leader) member.append(" · chef");
    const gear = own && (!s.expedition || s.expedition.states[m.id] === "walking");
    const state = element(row, "em", gear ? equipment(m) : memberStatus(s, m));
    if (!own) state.dataset.gap = m.id;
    if (s.expedition && !m.absent) state.dataset.state = s.expedition.states[m.id];
  }
}

export function waterChoices(items, receive) {
  if (items.some(i => i.drinkName || i.drinkCarbsG > 0)) return [];
  return items.filter(i => i.kind === "bottle" && i.qty === 1 && !i.untreated && !i.pendingTablet &&
    Number.isInteger(i.waterMl) && i.waterMl >= 0 &&
    (receive ? i.capacityMl - i.waterMl >= 150 : i.waterMl >= 150));
}

export function exchangeChoices(items) {
  const choices = [];
  const bottles = waterChoices(items, false);
  for (const item of items) {
    if (!(item.qty > 0)) continue;
    if (item.kind === "food") {
      const bar = product(item.id)?.alimentation?.forme === "barre";
      choices.push({ op: "food", item: item.id, title: bar ? "Proposer une barre" : "Proposer une ration", detail: item.name });
    }
    if (bottles.includes(item))
      choices.push({ op: "water", item: item.id, title: "Proposer 150 ml d’eau", detail: item.name });
    if (item.id === "corde-30") choices.push({ op: "rope", item: item.id, title: "Confier la corde", detail: "Portage · 30 m" });
  }
  return choices;
}

const actionPaths = {
  stop: "M8 5v14M16 5v14",
  help: "M3 21v-3a5 5 0 0 1 10 0v3M5 7a3 3 0 1 0 6 0 3 3 0 0 0-6 0M18 7v8m-4-4h8",
  food: "m3 16 13-13 5 5-13 13z M6 13l5 5m2-12 5 5",
  water: "M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12ZM9 14q0 3 3 3",
  rope: "M12 20a8 8 0 1 1 8-8 5 5 0 0 1-10 0 2 2 0 0 1 4 0M12 20h9",
  leader: "M5 22V4q3-2 7 0t7 0v10q-3 2-7 0t-7 0",
  follow: "m3 10 18-7-7 18-3-8z",
};

function memberAction(parent, op, title, detail, action) {
  const control = button(parent, "", action);
  control.className = "party-action";
  control.dataset.op = op;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", actionPaths[op]);
  svg.append(path);
  control.append(svg);
  const text = element(control, "span");
  element(text, "b", title);
  if (detail) element(text, "small", detail);
  return control;
}

function renderMember(s, member, name, rows) {
  const id = member.id;
  const self = id === s.self;
  const box = element(panel, "div");
  box.className = "party-profile";
  const identity = element(box, "div");
  identity.className = "party-identity";
  initials(identity, name(id));
  const person = element(identity, "span");
  element(person, "strong", name(id)).translate = false;
  const status = element(person, "small");
  const gear = equipment(member) + (member.rope ? " · Corde 30 m" : "");
  if (id === s.leader) element(status, "span", "Chef du groupe");
  if (s.expedition || member.absent || !journal?.room)
    element(status, "span", memberStatus(s, member)).dataset.gap = id;
  element(status, "span", gear);
  // A brief reconnection must not send the player back to the roster.
  // Keep the profile readable while exchanges and movement are unavailable.
  if (self || member.absent || s.paused) return;
  const peer = people().peers.find(p => p.id === id && p.outdoors && p.altitude == null);
  const need = peer && requestFor(id);
  const assist = need && !journal?.room && !s.retry && !s.incomplete &&
    (!s.expedition || (s.expedition.phase === "live" && s.expedition.states[id] !== "withdrawn"));
  if (need) {
    element(box, "strong", gestures[need][0]);
    if (assist && following !== id) {
      memberAction(box, "help", peer.nearby ? "Marcher à son rythme" : "Rejoindre pour aider",
        peer.nearby ? "Tu t’arrêtes dès que ton partenaire s’arrête." : "Par les sentiers connus, puis à son rythme.",
        () => {
          if (!requestFor(id) || snapshot.party !== s.party || snapshot.paused) return draw();
          try {
            command("presence", { event: "rendezvous", id });
            closeGroup();
          } catch (error) {
            report(error);
          }
        });
    }
  }
  const guide = rows.find(row => row.id === id && row.guide);
  if (guide && (!assist || guide.watching) && (guide.watching || !s.expedition ||
      (s.expedition.phase === "live" && s.expedition.states[id] !== "withdrawn"))) {
    memberAction(box, "follow", guide.watching ? "Ne plus suivre" : "Suivre " + name(id),
      !guide.watching && walking && !following && "Met le guidage en pause",
      () => followPlayer(guide.watching ? null : id));
  }
  const exchanges = element(box, "div");
  exchanges.className = "party-exchanges";
  const choices = exchangeChoices(command("info").pack.items);
  if (need) choices.sort((a, b) => Number(b.op === need) - Number(a.op === need));
  if (choices.length) {
    element(exchanges, "b", "Échanges").className = "party-subtitle";
    element(exchanges, "small", "À confirmer à l’arrêt, à 5 m maximum.").className = "party-range";
    for (const { op, item, title, detail } of choices) {
      memberAction(exchanges, op, title, detail, () => submit(op, { item, target: id, nonce: uuid() }));
    }
  } else element(exchanges, "small", "Aucune provision ni corde à proposer.");
  if (s.leader === s.self)
    memberAction(box, "leader", "Passer la tête du groupe", "Tout le groupe doit être à l’arrêt",
      () => submit("leader", { target: id, nonce: uuid() }));
  if (walking && !journal?.room) memberAction(box, "stop", "Arrêter ma marche", "", actions.stopWalk);
}

// Tracking only uses positions already shared in the massif. The 30 m
// threshold applies to starting it, not to keeping a moving partner in view.
export function encounters(peers, group, following, incoming) {
  const canInvite = !incoming && groupCanInvite(group);
  return peers.flatMap((p) => {
    if (p.altitude != null) return [];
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
  closeGroup();
  draw();
}

function draw() {
  if (!section) return;
  const world = people();
  const { peers, flying } = world;
  const s = snapshot;
  meeting.sync(s, journal?.room, world);
  const time = meeting.proposal;
  const voting = time && !time.declined.length && !time.accepted.includes(s.self);
  const tracked = peers.find((p) => !flying && p.altitude == null && p.id === following && p.outdoors);
  if (!tracked) following = null;
  compass.follow(tracked);
  const rows = encounters(peers, s, following, incoming);
  const names = new Map(peers.map((p) => [p.id, p.name]));
  const name = (id) => (id === s.self ? "Toi" : names.get(id) || "Partenaire");
  const urgent = s.paused || s.retry || s.incomplete || s.retreat || s.freeRescue;
  const offer = s.offers.some((o) => !declined.has(o.nonce));
  const help = s.members.flatMap(m => {
    const gesture = requestFor(m.id);
    return !m.absent && m.id !== s.self && gesture && names.has(m.id) ? [{ id: m.id, gesture }] : [];
  });
  let title = "Cordée";
  if (incoming) title = "Invitation · " + name(incoming.id);
  else if (s.paused) title = "Reconnexion · " + s.remaining + " s";
  else if (urgent) title = "Cordée à vérifier";
  else if (offer) title = "Proposition";
  else if (help.length) title = "Aide · " + name(help[0].id);
  else if (time) title = paris.format(time.at) + (time.declined.length ? " · refusée" :
    voting ? " · Ton avis ?" : time.accepted.length === s.members.length ? " · Accord du groupe" :
      " · " + time.accepted.length + "/" + s.members.length + " d’accord");
  else if (s.expedition?.phase === "preparing") title = "Départ · " + tripSummary(s);

  else if (tracked) title = "Suivi · " + tracked.name + " · " + Math.round(tracked.distance) + " m";
  else if (s.members.length > 1) title = (s.confirmed ? "Cordée" : "Groupe") + " · " + s.members.length;
  else if (s.members.length) title = pending.size ? "Invitation envoyée" : "Mon groupe";
  else if (rows.length) title = (rows.length === 1 ? rows[0].name : rows.length) + " à proximité";
  if (caption.textContent !== title) {
    caption.textContent = title;
    launcher.title = title + " · Voir les actions";
  }
  const attention = !!(incoming || urgent || offer || help.length || voting || (time?.declined.length && s.self === s.leader));
  launcher.classList.toggle("attention", attention);
  if (notice && notice !== panel.dataset.notice) {
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice = ""; draw(); }, 5000);
  }
  panel.dataset.notice = notice;
  const memberText = s.members.map((m) => [name(m.id), m.id, m.absent, m.tied, m.harness, m.rope, requestFor(m.id)]);
  const selected = !panel.hidden && s.members.find(m => m.id === selectedMember);
  if (!selected) selectedMember = undefined;
  const key = JSON.stringify([
    live, selectedMember, walking, (selected || offer) && journal?.rev,
    incoming,
    notice,
    memberText,
    s.expedition,
    meeting.minute, time,
    tripName, briefing, journal?.room, journal?.quest, journal?.recording?.paused,
    journal?.guidedQuest,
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
  if (key === lastDraw) {
    if (tracked && !s.members.length && !attention) {
      const current = document.querySelector("#av-group-status b");
      if (current && current.textContent !== title) current.textContent = title;
    }
    return updateDistance(s);
  }
  section.dataset.members = s.members.length;
  lastDraw = key;
  section.hidden = !live || !(incoming || s.members.length || urgent || notice || rows.length);
  renderGroupStatus(s, title, attention);
  if (section.hidden) {
    closeGroup();
    return;
  }
  if (panel.hidden) return;
  const prior = panel.contains(document.activeElement) ? document.activeElement : null;
  panel.replaceChildren();
  queueMicrotask(() => {
    if (panel.hidden) return;
    if (!prior || prior.isConnected || panel.contains(document.activeElement) && document.activeElement !== panel) return;
    const match = [...panel.querySelectorAll("button")].find(el => prior.dataset.member
      ? el.dataset.member === prior.dataset.member
      : el.textContent === prior.textContent && el.ariaLabel === prior.ariaLabel);
    (match || panel.querySelector(".party-goal") || panel.querySelector("button"))?.focus({ preventScroll: true });
  });
  const summary = element(panel, "div");
  summary.className = "party-heading";
  const heading = s.paused
    ? "Reconnexion · " + s.remaining + " s"
    : s.confirmed
      ? "Cordée · " + s.members.length + " · " + Math.floor(s.rope / (s.members.length - 1)) + " m par brin"
      : s.members.length > 1
        ? "Groupe · " + s.members.length + " joueurs"
        : incoming ? "Invitation de groupe" : s.expedition ? "Mon groupe" : "Rencontres";
  panel.setAttribute("aria-label", selected ? "Fiche de " + name(selected.id) : "Groupe et cordée");
  if (selected || !journal?.room) {
    const back = button(summary, selected ? "Groupe" : "Activité", selected ? () => selectMember() : closeGroup);
    back.className = "party-back";
    back.setAttribute("aria-label", selected ? "Retour au groupe" : "Retour à l’activité");
  }
  if (!selected && !journal?.room && !s.confirmed && !s.paused && s.members.length > 1) {
    element(summary, "strong", "Groupe");
    element(summary, "small", s.members.length + " joueurs").className = "party-count";
  } else if (!selected || s.paused) element(summary, "strong", heading);
  if (journal?.room) button(summary, "×", closeGroup).setAttribute("aria-label", "Fermer");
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
    if (incoming.loading) element(summary, "small", "Chargement de l’invitation…");
    else if (incoming.info) brief(summary, incoming.info);
    const accept = button(summary, "Rejoindre", () => submit("accept", { nonce: incoming.nonce }));
    accept.disabled = !!incoming.loading;
    accept.className = "party-primary";
    button(summary, "Refuser", () => {
      incoming = null;
      draw();
    });
  }
  for (const offer of s.offers) {
    if (declined.has(offer.nonce)) continue;
    const group = element(panel, "div");
    const food = offer.kind === "food" && product(offer.item)?.produit;
    element(group, "span", name(offer.sender) + " propose " + (food || label[offer.kind]) + ".");
    const accept = (container) =>
      submit("accept", { nonce: offer.nonce, container, transfer: supplies.has(offer.kind) });
    if (offer.kind === "water") {
      const bottles = waterChoices(command("info").pack.items, true);
      if (!bottles.length) element(group, "small", "Il faut 150 ml de place dans une flasque, sans mélange ni eau non traitée.");
      for (const b of bottles) button(group, "Recevoir · " + b.name, () => accept(b.id));
    } else button(group, "Accepter", () => accept());
    button(group, "Refuser", () => {
      declined.add(offer.nonce);
      draw();
    });
  }
  if (selected) {
    renderMember(s, selected, name, rows);
    return updateDistance(s);
  }
  for (const { id, gesture } of help) {
    memberAction(panel, "help", "Aider " + name(id), gestures[gesture][0], () => selectMember(id));
  }
  if (s.expedition) renderTrip(panel, s, name, rows);
  else if (s.members.length) renderMembers(panel, s, name);
  updateDistance(s);
  if (s.paused) return;
  if (s.members.length > 1) {
    const self = s.members.find(m => m.id === s.self);
    if (!journal?.room && !flying) {
      const requested = !!requestFor(s.self);
      memberAction(panel, "help", requested ? "Merci, ça va" : "Demander un accompagnement",
        requested ? "Ferme ta demande auprès du groupe." : "Signale au groupe que tu es épuisé. Tu gardes la main.",
        () => submit("gesture", { gesture: requested ? "thanks" : "tired" }));
    }
    const line = element(panel, "div");
    line.className = "party-rope";
    const hint = s.confirmed ? "Restez à portée de corde." : self?.tied
      ? "En attente des partenaires" : "Un baudrier chacun, une corde pour le groupe.";
    const tie = memberAction(line, "rope", self?.tied ? "Se désencorder" : "S’encorder", hint,
      () => self?.tied ? leaveOrUntie("untie") : submit("tie"));
    tie.setAttribute("aria-label", self?.tied ? "Se désencorder" : "S’encorder");
  }
  for (const { id, name, watching, propose, guide } of rows) {
    if (s.ids.includes(id) || (s.expedition?.phase === "preparing" && propose)) continue;
    const row = element(panel, "div");
    row.className = "party-peer";
    element(row, "strong", name);
    if (propose && pending.has(id)) element(row, "small", "En attente de réponse");
    else if (propose) button(row, "Inviter", () => invite(id));
    if (guide) {
      button(row, watching ? "Ne plus suivre" : "Suivre", () => followPlayer(watching ? null : id));
    }
  }
  if (rows.some((row) => row.guide && !s.ids.includes(row.id)))
    element(panel, "small", "Marche automatique. Déplace-toi pour reprendre la main.");
  for (const u of s.updates) {
    if (u.kind === "rope" && !u.returned)
      button(panel, "Restituer la corde", () => submit("return", { nonce: u.nonce }));
  }
  if (s.members.length) button(panel, "Quitter le groupe", () => leaveOrUntie("leave")).className = "party-leave";
}

export function installParty(dispatch, navigation, controls) {
  actions = controls;
  compass = navigation;
  command = dispatch;
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  section = document.getElementById("adventure-party");
  if (section) {
    section.replaceChildren();
    modal = element(document.body, "dialog");
    modal.id = "party-modal";
    modal.setAttribute("aria-label", "Groupe et cordée");
    modal.setAttribute("closedby", "any");
    panel = element(modal, "section");
    panel.id = "party-actions";
    panel.hidden = true;
    modal.onkeydown = event => event.stopPropagation();
    modal.oncancel = event => {
      if (!selectedMember) return;
      event.preventDefault();
      selectMember();
    };
    modal.onclose = () => {
      if (!modal.open && modal.contains(panel)) closeGroup();
    };
    launcher = button(section, "", showGroup);
    caption = element(launcher, "span");
    launcher.setAttribute("aria-haspopup", "dialog");
    signal.addEventListener("abort", () => {
      clearTimeout(noticeTimer);
      panel.remove();
      modal.remove();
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
      incoming = { ...event.detail, loading: true };
      const id = incoming.nonce;
      void submit("preview", { nonce: id, sender: incoming.id }).finally(() => {
        if (incoming?.nonce === id && incoming.loading) {
          incoming.loading = false;
          draw();
        }
      });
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
    "adventure-meet",
    ({ detail }) => {
      if (!live) return;
      meeting.sync(snapshot, journal?.room, people());
      if (meeting.apply(detail)) draw();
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
  window.addEventListener("adventure-people", ({ detail }) => {
    if (detail?.flying || detail?.peers?.some(p => p.id === incoming?.id && p.altitude != null))
      incoming = null;
    draw();
  }, { signal });
  const timer = setInterval(tick, partyPeriodMs);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  draw();
}

export function updateParty(s) {
  const moving = s?.walkRemaining != null || !!s?.journal?.following;
  if (journal?.room !== s?.journal?.room || !s?.journal) closeGroup();
  const changedGuide = (journal?.rev !== s?.journal?.rev && (selectedMember || snapshot.offers.length)) ||
    moving !== walking || journal?.room !== s?.journal?.room || journal?.guidedQuest !== s?.journal?.guidedQuest ||
    journal?.quest !== s?.journal?.quest || journal?.recording?.paused !== s?.journal?.recording?.paused;
  walking = moving;
  journal = s?.journal;
  const next = !!journal;
  if (next === live) {
    // The engine owns both the transition from a map route and manual takeover.
    const tracked = s?.journal?.following ?? null;
    if (tracked !== following || changedGuide) {
      following = tracked;
      draw();
    }
    return;
  }
  live = next;
  epoch++;
  if (!live) {
    heartbeat = undefined;
    partyRelay()?.authorize(null);
    following = null;
    belayIntent = null;
    snapshot = empty();
    briefing = tripName = departureAttempt = undefined;
    waitKey = undefined;
    deadline = 0;
    leaving = false;
    messages.clear();
    sentSupplies.clear();
    requests.clear();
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

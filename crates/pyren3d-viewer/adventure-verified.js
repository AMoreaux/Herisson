import { gameText } from "./language.js";
import { cloudSession, cloudEnabled } from "./adventure-cloud.js";
import { ADVENTURE_SPEED } from "./adventure-time.js";
// A verification belongs to the active avatar and outlives the records
// dialog. Never upload an offline backlog or an untrusted local checkpoint.
import { accountId } from "./access.js";
import { currentClient } from "./auth.js";
import { member } from "./project.js";
import { duration, number } from "./adventure-records-board.js";

async function order(body) {
  const cloud = cloudSession(body.owner);
  if (cloud && accountId() === body.owner) {
    await cloud.registration;
    return cloud.call("verify", body);
  }
  if (cloudEnabled()) throw Error("Session de jeu interrompue.");
  const auth = currentClient()?.auth;
  const session = (await auth?.getSession())?.data?.session;
  if (accountId() !== body.owner || session?.user?.id !== body.owner || !member(session.user))
    throw Error("Session fermée.");
  const answer = await fetch("/api/aneto", {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      "Content-Type": "application/json",
      "x-aventure": "1",
      Authorization: "Bearer " + session.access_token,
    },
    body: JSON.stringify(body),
  });
  const result = await answer
    .json()
    .catch(() => ({ error: "Le suivi en ligne est indisponible sur ce serveur." }));
  if (!answer.ok || result.error || !Number.isSafeInteger(result.revision))
    throw Error(result.error || "Vérification indisponible.");
  return result;
}

const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const costMs = input => input.rest != null ? input.rest * 1000 : input.action ? 0 : 1000 / ADVENTURE_SPEED;
const durationMs = inputs => inputs.reduce((sum, input) => sum + costMs(input), 0);

export function tracking({
  owner,
  avatar,
  command,
  notify,
  request = order,
  now = () => performance.now(),
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
  identity = accountId,
  changed = () => {},
}) {
  let row,
    busy = false,
    active = false,
    error = "",
    pending = [];
  const generation = () => identity() === owner;
  function local(action, incident) {
    if (!generation()) throw Error("Session fermée.");
    const achievements = action === "begin" || action === "progress" ? row.display.achievements ?? [] : undefined;
    const anchor = action === "anchor" || action === "begin" ? row.display.position : undefined;
    const status = command("verification", { avatar, command: action, incident, achievements, anchor });
    if (status.avatar !== avatar) throw Error("Personnage différent.");
    return status;
  }
  async function send(op, extra = {}) {
    const body = { op, owner, avatar, ...extra };
    if (op !== "read") Object.assign(body, { revision: row.revision, nonce: crypto.randomUUID() });
    // If the commit was accepted but the reply lost, repeat the same nonce.
    let networkRetry = true, teamRetries = 0;
    for (;;) {
      try {
        return await request(body);
      } catch (e) {
        if (!generation()) throw e;
        if (networkRetry && (e instanceof TypeError || e.name === "TimeoutError")) {
          networkRetry = false;
          continue;
        }
        // Presence and replay arrive independently. Give both peers time
        // to refresh their seats, without restarting or changing the roster.
        // The Worker can also reject before committing if the players
        // finished roping up during replay. It rechecks the group on retry.
        const retryable = e.message === "Réveil en attente du serveur." ||
          e.message === "Cordée en attente. Reprenez ensemble le suivi." ||
          e.message === "La cordée a changé. Reprends le suivi.";
        if (op !== "walk" || !retryable || teamRetries >= 3) throw e;
        await delay(800 * ++teamRetries);
        if (!active || !generation()) throw e;
      }
    }
  }
  function refreshShop() {
    globalThis.dispatchEvent?.(new Event("adventure-shop-progress"));
  }
  function stop(message = "") {
    if (active) {
      try {
        local("end");
        refreshShop();
      } catch {}
    }
    active = false;
    pending = [];
    error = message;
    changed();
  }
  let flushDue = false;
  async function perform(task) {
    if (busy) {
      if (task === pull && active) flushDue = true;
      return;
    }
    busy = true;
    error = "";
    changed();
    try {
      await task();
    } catch (e) {
      const was = active;
      stop(e.message);
      if (was && generation())
        notify("Vérification interrompue. La sortie continue dans le carnet personnel.");
    } finally {
      busy = false;
      changed();
      if (flushDue) {
        flushDue = false;
        if (active && generation()) queueMicrotask(() => perform(pull));
      }
    }
  }
  // The host may stop in the middle of a batch. Keep its tail in order
  // until the answer arrives, including inputs produced during the request.
  let waiting = false, paidThrough = null;
  function follow(incident) {
    waiting = !!incident;
    if (!waiting) return;
    const { answer } = local("incident", incident);
    if (answer) {
      // The local save succeeded before an interruption. Only resend the
      // command to the server, never consume the remedy locally again.
      pending.unshift({ action: { op: "decide", choice: answer } });
      waiting = false;
    }
  }
  const pull = async () => {
    if (!active) return;
    const frame = local("pull");
    if (!frame.active || !frame.inputs) throw Error("Suivi interrompu.");
    pending.push(...frame.inputs);
    if (waiting) {
      const index = pending.findIndex((input) => input.action?.op === "decide");
      if (index < 0) return;
      pending.unshift(...pending.splice(index, 1));
      waiting = false;
    }
    // Confirm the approach before crossing. While the verified walker is
    // outside, spend only real walking ticks recorded at the doorway. Keep
    // purchases, rest and departure queued behind the entry.
    while (pending.length && active && generation()) {
      const door = pending[0].door;
      if (door && gap(row.display.position, door) > 1.65) {
        let n = 0, departed = false;
        for (let i = 1; i < pending.length; i++) {
          const input = pending[i];
          if (input.door || "rock" in input || "sacs" in input) break;
          if (input.action?.op === "exit") departed = true;
          if (!input.aim) continue;
          // A quick visit can end before the first indoor tick. In that
          // case spend one departure tick, then recheck before taking more.
          if (departed ? n > 0 : gap(input.aim, door) > 1.65) break;
          pending.splice(i, 1);
          pending.splice(n++, 0, { ...input, aim: door });
        }
        if (!n) return;
      }
      // A deferred incident tail and a fresh frame can exceed one
      // request. Preserve the order and the full cost of every input.
      let count = 0, budget = 15000;
      for (const input of pending) {
        if (count && (input.door || count === 96)) break;
        if (input.rest > 15) {
          if (count) break;
          pending.splice(0, 1, { rest: 15 }, { rest: input.rest - 15 });
          count = 1;
          break;
        }
        if (costMs(input) > budget) break;
        budget -= costMs(input);
        count++;
      }
      const inputs = pending.slice(0, count);
      if (inputs[0].door) inputs[0] = { action: inputs[0].action };
      await commit(inputs);
      if (waiting || row.display.incident) return;
    }
  };
  async function commit(inputs) {
    // A split can outlast the next timer boundary. Pace all sends against
    // the same monotonic clock, retaining less than the server's 1 s credit.
    const cost = durationMs(inputs);
    const due = paidThrough === null ? now() : paidThrough + cost;
    const wait = due - now();
    if (wait > 0) await delay(Math.ceil(wait));
    if (!active || !generation()) return;
    paidThrough = Math.max(due, now() - 750);
    const reply = await send("walk", { inputs });
    if (!generation() || !active) return;
    const { incident, consumed } = reply.display;
    if (incident && (!Number.isInteger(consumed) || consumed < 1 || consumed > inputs.length))
      throw Error("Progression vérifiée invalide.");
    // The host carries the unconsumed suffix forward on its clock.
    // Charge it once, when the decision and remaining steps are replayed.
    if (incident) paidThrough -= durationMs(inputs.slice(consumed));
    const sent = incident ? inputs.slice(0, consumed) : inputs;
    const order = sent.findLast(input => ["traverse-start", "traverse-clear"].includes(input.action?.op))?.action;
    const priorTeam = row.display.traverseTeam;
    pending = pending.slice(sent.length);
    const changedGoals = JSON.stringify(row.display.achievements) !== JSON.stringify(reply.display.achievements);
    row = reply;
    local("anchor");
    if (changedGoals) {
      local("progress");
      refreshShop();
    }
    follow(incident);
    if (order?.op === "traverse-start" && order.team > 1 && reply.display.traverseTeam === order.team)
      notify("Suivi de la traversée en cordée · " + order.team + " joueurs.");
    else if (order?.op === "traverse-start" && reply.display.traverseTeam === null)
      notify("Départ non vérifié. La traversée reste personnelle.");
    else if (priorTeam > 1 && !reply.display.traverseTeam && order?.op !== "traverse-clear")
      notify(reply.display.traverseFinished
        ? "Arrivée vérifiée. Après l’arrivée de tous, consulte Mes partages dans le Carnet."
        : "Cordée modifiée ou suivi interrompu. La traversée reste personnelle.");
    else if (reply.accepted) notify("Résultat vérifié et privé. Retrouve-le dans le carnet.");
  }
  return {
    owner,
    avatar,
    status: () => ({ active, row, busy, error }),
    read: () =>
      perform(async () => {
        if (!active) row = await send("read");
      }),
    begin: (fresh) =>
      perform(async () => {
        if (active || !row) return;
        // A purely local rest has no matching start in the host journal.
        // Check before replacing an outing and again after the network round trip.
        const check = () => {
          const frame = local("check");
          if (frame.resting && (fresh || !row.display?.rest))
            throw Error("Ce repos est personnel. Reprends le suivi après le réveil.");
          return frame;
        };
        if (fresh) {
          const { line } = check();
          if (!line) throw Error("Rejoins un point de départ de l’aventure pour lancer la vérification.");
          row = await send("begin", { line });
        }
        const frame = check();
        if (!row.display || gap(frame.position, row.display.position) > 35)
          throw Error("Rejoins la dernière position vérifiée.");
        paidThrough = null;
        local("begin", row.display.incident);
        // A sleep may have ended locally while verification was disconnected.
        // The host will apply only time elapsed on its own journal.
        if (row.display.rest && frame.resting === false) {
          pending.push({ action: { op: "wake" } });
        }
        active = true;
        refreshShop();
        follow(row.display.incident);
      }),
    flush: () => perform(pull),
    end: () =>
      perform(async () => {
        await pull();
        stop();
      }),
    stop,
  };
}

let live, interval, render;

// Send the order to sleep before the player closes the tab. Defer the
// call until the command that committed the local save has returned.
globalThis.addEventListener?.("adventure-rest-changed", () => {
  const session = live;
  if (session?.status().active) queueMicrotask(() => session.flush());
});

// The party size alone cannot tell a personal crossing from a verified one.
export function verifiedTraverseTeam(avatar) {
  if (!live || live.avatar !== avatar || live.owner !== accountId()) return 0;
  return live.status().row?.display?.traverseTeam ?? 0;
}

function redraw() {
  const box = document.querySelector("#av-quick");
  if (box) {
    const status = live?.status();
    let shortcut = box.querySelector(".av-tracking");
    if (status?.active && !shortcut) {
      shortcut = document.createElement("button");
      shortcut.type = "button";
      shortcut.dataset.av = "records";
      shortcut.className = "av-tracking";
      shortcut.title = "Voir le suivi vérifié";
      box.append(shortcut);
    }
    if (!status?.active) shortcut?.remove();
    else shortcut.textContent = "Suivi · " + duration(status.row.display.seconds);
  }
  if (!live?.status().active && interval) {
    clearInterval(interval);
    interval = undefined;
  }
  if (live?.status().active && !interval) interval = setInterval(() => live.flush(), 3500);
  render?.();
}

export async function installVerified(host, { owner, command, notice, visible, refresh }) {
  const { avatar } = command("verification");
  if (!live || live.owner !== owner || live.avatar !== avatar) {
    live?.stop();
    live = tracking({ owner, avatar, command, notify: notice, changed: redraw });
  }
  const controller = live;
  const title = document.createElement("h3");
  const info = document.createElement("p");
  const detail = document.createElement("small");
  const actions = document.createElement("div");
  actions.className = "av-actions";
  host.replaceChildren(title, info, detail, actions);
  let last;
  const draw = () => {
    if (!visible() || controller !== live) return;
    const { row, active, busy, error } = controller.status();
    const d = row?.display;
    const here = command("verification");
    title.textContent = active ? "Suivi en ligne · " + duration(d.seconds) : "Vérifier cette expédition";
    info.textContent =
      error ||
      (d
        ? number(d.distance) +
          " m vérifiés · " +
          number(d.drops) +
          " gouttes · " +
          (d.team > 1 ? "Cordée de " + d.team : "Solo") +
          " · " +
          (d.live ? "Climat du jeu" : "Météo partielle") +
          " · Écart " +
          number(gap(here.position, d.position)) +
          " m"
        : busy
          ? "Connexion au serveur…"
          : "Au point de départ, active le suivi avant de marcher.");
    detail.textContent = active
      ? "Le serveur rejoue la marche, les arrêts et le sac. En cas d’imprévu, le suivi attend ta décision. Les secours arrêtent le suivi."
      : "Le serveur reçoit tes commandes et recalcule la sortie depuis un départ sans matériel. Les primes d’observation restent personnelles. Tout partage demande ton accord.";
    if (d?.disciplines) {
      const xp = d.disciplines;
      detail.textContent += " XP vérifiés · Trail " + number(xp.trail) + " · Trek " + number(xp.trek)
        + " · Escalade " + number(xp.climbing) + " · Alpinisme " + number(xp.alpinism) + ".";
    }
    actions.replaceChildren();
    function add(label, fn) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.disabled = busy;
      b.onclick = fn;
      actions.append(b);
    }
    if (active) add("Arrêter le suivi", controller.end);
    else if (!row || error) add("Actualiser", controller.read);
    else {
      if (d && gap(here.position, d.position) <= 35) add("Reprendre le suivi", () => controller.begin(false));
      else if (d) detail.textContent += " Rejoins la dernière position vérifiée pour reprendre.";
      if (here.line)
        add(d ? "Repartir sans matériel" : "Activer le suivi", () => {
          if (
            !d ||
            window.confirm(
              gameText("Recommencer le suivi vérifié sans matériel ? Le carnet personnel et les résultats acquis sont conservés."),
            )
          )
            controller.begin(true);
        });
    }
    if (row?.revision !== last && active && row?.accepted) void refresh();
    last = row?.revision;
  };
  render = draw;
  draw();
  if (!live.status().active) void live.read();
  return () => {
    if (render === draw) render = undefined;
  };
}

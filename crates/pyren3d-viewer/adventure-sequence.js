import { esc } from "./course.js";
import { product } from "./race-catalog.js";
import { actionButton, button } from "./adventure-ui.js";
import { impactNote } from "./adventure-alerts.js";

export const dilution = item => product(item.id)?.alimentation?.dilution_ml;
export const acceptsDose = (b, ml) => b.kind === "bottle" && !b.drinkName && b.capacityMl >= ml;
export const acceptsTablet = (b, pack) => (b.untreated || !b.waterMl) && !b.pendingTablet && pack.tablets;

export const powderImpact = "Une dose est consommée dès l’ajout, même à vide. Termine la boisson avant de déposer le contenant au coffre.";

export const batteryLamp = (spare, items) => items.find(i =>
  i.kind === "lamp" && i.qty && i.slot === "worn" && i.spare === spare.id);
export const fullyCharged = lamp => lamp.chargeFull ?? lamp.chargePct === 100;

export function useError(item) {
  if (item.handError) return item.handError;
  if (item.accessible !== false) return "";
  return item.kind === "battery" || item.id === "couverture" ? "Libère tes deux mains." : "Libère une main.";
}

export function batteryImpact(spare, items) {
  const lamp = spare?.qty && batteryLamp(spare, items);
  if (!lamp || fullyCharged(lamp)) return;
  const pct = lamp.chargeFull === false ? Math.min(99, lamp.chargePct) : lamp.chargePct;
  const cost = spare.qty === 1 ? "Tu utiliseras ton dernier rechange emporté." : "Tu utiliseras un rechange entier.";
  const loss = pct > 0 && pct < 100 ? " Tu perdras " + pct + " % de charge."
    : pct === 0 ? "" : " Toute charge restante sera perdue.";
  return { text: cost + loss, badge: pct > 0 && pct < 100 ? pct + " % perdus" : spare.qty === 1 ? "Dernier" : "" };
}

function interrupted(j) {
  return !j || j.guarded || j.room || j.camp || j.rest || j.distress || j.incident || j.waiting;
}

// Only the timed inventory commands can keep the pack open. For a mix,
// the buried ingredient takes precedence over the container (Pack::access_action).
export function packChoices({ status, pack }) {
  if (interrupted(status) || pack.busyS) return [];
  const items = pack.items.filter(i => i.qty);
  const actions = [];
  function add(op, item, label, bottle, error) {
    const source = item.retrieveS ? item : bottle;
    if (!source?.retrieveS) return;
    const count = item.portions?.find(p => p.slot === item.slot)?.qty ?? item.qty;
    const limit = op === "drink" && pack.sipMl ? Math.ceil(item.waterMl / pack.sipMl) : count;
    const reason = error || (bottle ? pack.handErrors?.fill : useError(item)) ||
      (pack.handActivity && "Attends la fin du passage.");
    actions.push({ op, id: item.id, bottle: bottle?.id, label, limit, slot: source.slot, seconds: source.retrieveS, reason });
  }
  for (const i of items) {
    if (i.kind === "food") {
      const ml = dilution(i);
      if (!ml) add("eat", i, "Manger · " + i.name);
      else for (const b of items.filter(b => acceptsDose(b, ml)))
        add("eat", i, "Mélanger · " + i.name + " → " + b.name, b);
    }
    if (i.kind === "bottle") {
      if (i.waterMl) add("drink", i, "Boire · " + i.name + (i.untreated ? " · risque de nausée" : ""));
      if (acceptsTablet(i, pack)) add("eat", { id: "pastille-eau", qty: pack.tablets }, "Purifier · " + i.name, i);
    }
    if (i.kind === "battery") {
      const lamp = batteryLamp(i, items);
      if (lamp) add("battery", i, "Remplacer la batterie · " + i.name, null, fullyCharged(lamp) && "La frontale est déjà chargée.");
    }
  }
  return actions;
}

// Validate each queued step against the actions that are still executable.
export function packActions(state) {
  return packChoices(state).filter(a => !a.reason);
}

export function canAdd(steps, action) {
  if (!action || steps.filter(s => s.id === action.id).length >= action.limit) return false;
  if (action.op === "battery") return !steps.some(s => s.op === "battery");
  if (action.bottle) return !steps.some(s => s.bottle === action.bottle &&
    (s.id === "pastille-eau") === (action.id === "pastille-eau"));
  return true;
}

export function sequenceEditor(state, steps = []) {
  const choices = packChoices(state);
  if (!choices.length || (choices.length === 1 && !canAdd(choices, choices[0]))) return "";
  // Keep the index stable when a spare becomes usable as the lamp drains.
  const buttons = choices.map((a, i) => actionButton("sequence-add", "+ " + a.label, String(i),
    a.reason || canAdd(steps, a) ? "" : "disabled", a.reason));
  const plan = steps.map((step, i) => `<li><span>${esc(step.label)}</span>${
    button("sequence-remove", "×", String(i), `aria-label="Retirer le geste ${i+1} · ${esc(step.label)}"`)
  }</li>`).join("");
  const total = steps.reduce((sum, step) => sum + step.seconds, 0);
  const count = steps.length + (steps.length === 1 ? " geste" : " gestes");
  const battery = steps.find(s => s.op === "battery");
  const mix = steps.some(s => s.bottle && s.id !== "pastille-eau");
  return `<section class="av-sequence" aria-labelledby="av-sequence-title">
    <h3 id="av-sequence-title">Enchaîner des actions du sac</h3>
    <p>Choisis les gestes dans l’ordre. Le sac reste ouvert et chaque geste garde sa durée.</p>
    <div>${buttons.join("")}</div>
    <ol>${plan}</ol>
    ${mix ? impactNote(powderImpact) : ""}
    ${battery ? impactNote(batteryImpact(state.pack.items.find(i => i.id === battery.id), state.pack.items)?.text) : ""}
    ${steps.length ? `<div aria-live="polite">${button("sequence-start", "Commencer · " + count + " · " +
      total + " s de jeu", "", 'class="av-primary"')}</div>` : ""}
  </section>`;
}

function stock(pack, step) {
  if (step.id === "pastille-eau") return pack.tablets;
  const item = pack.items.find(i => i.id === step.id);
  return (step.op === "drink" ? item?.waterMl : item?.qty) ?? 0;
}

function blocked(s) {
  return !s?.adventure || s.finished || s.paused || s.idlePaused || s.fall ||
    s.quick?.equipment?.handActivity || interrupted(s.journal);
}

// A draft never enters a save. Only send the next ordinary command once the
// previous access has finished in game time and actually consumed its stock.
export function packSequence(command, announce, refresh) {
  let pending;
  function send(steps, runId, previous) {
    const current = command("info", { view: "pack" });
    if (previous && stock(current.pack, previous.step) >= previous.before)
      throw Error("Le geste précédent n’a pas abouti.");
    const [step, next] = steps;
    const { op, id, bottle, slot, seconds } = step;
    if (!packActions(current).some(a => a.op === op && a.id === id && a.bottle === bottle &&
      a.slot === slot && a.seconds === seconds))
      throw Error("Geste indisponible · " + step.label);
    const before = stock(current.pack, step);
    const result = command(op, { id, bottle, chainPrev: !!previous, chainNext: !!next, chainSlot: next?.slot });
    if (!result.access) throw Error("Accès au sac interrompu.");
    pending = { steps: steps.slice(1), step, before, runId, total: previous?.total ?? steps.length };
    // The HUD snapshot still describes the end of the last access. Read
    // the new one before the next paint without re-entering the current tick.
    if (previous && refresh) queueMicrotask(refresh);
  }
  function stop(message) {
    if (!pending) return;
    const more = pending.steps.length;
    pending = null;
    if (more) announce(message || "Suite annulée · Le geste en cours se termine.");
  }
  return {
    get remaining() { return pending?.steps.length || 0; },
    get progress() {
      return pending?.total > 1 ? (pending.total - pending.steps.length) + "/" + pending.total : "";
    },
    stop,
    start(steps, s) {
      if (pending || !steps?.length || blocked(s)) throw Error("Reprends la marche pour enchaîner les gestes.");
      send(steps, s.runId);
    },
    update(s) {
      if (!pending) return;
      if (blocked(s) || pending.runId !== s.runId) return stop("Suite interrompue.");
      if (s.journal.packAccess) return;
      if (s.journal.busy) return stop("Suite interrompue.");
      const previous = pending;
      pending = null;
      if (!previous.steps.length) return;
      try { send(previous.steps, previous.runId, previous); }
      catch (error) { announce("Suite interrompue · " + error.message); }
    },
  };
}

import { esc } from "./course.js";
import { product } from "./race-catalog.js";
import { litres, num } from "./adventure-ui.js";
import { zoneAction, storageItems } from "./adventure-drag.js";

const kinds = { jacket: "Veste", shorts: "Short" };
export const bagLabel = (bag, fallback = "Sac") => bag?.capacityMl === 2000 ? "Ceinture" : fallback;
export const zoneLabel = (pack, slot) => pack?.storage?.flatMap(m => m.zones).find(z => z.slot === slot)?.label;
const itemLabel = i => i.name + (i.qty > 1 ? " ×" + i.qty : "");
const location = (pack, item) => zoneLabel(pack, item.slot) || "En main";
const access = z => z.quick ? "En marche" : z.seconds ? "Arrêt " + z.seconds + " s" : "Sac retiré";
const cargo = pack => storageItems(pack).filter(i => i.qty && i.slot !== "worn");

function selectedItem(items, stow) {
  if (!stow) return items[0];
  return items.find(i => i.id === stow.id && i.fromSlot === stow.fromSlot)
    || items.find(i => i.id === stow.id) || items[0];
}

// Access describes the destination on the trail. The move itself can take
// longer, e.g. retrieving a bar from the back before putting it in the short.
export function storageChoices(source, model) {
  return model.zones.map(zone => {
    const current = source?.slot === zone.slot;
    const result = source && !current && zoneAction(source, zone);
    const action = result?.op ? result : null;
    const reason = current ? "Emplacement actuel" : result?.error || "";
    return { zone, current, action, reason, seconds: action?.seconds || 0 };
  });
}

function zoneDetails(pack, zone, items) {
  const stocked = items.filter(i => i.slot === zone.slot);
  const used = zone.slot === "bag" ? pack.usedMl || 0 : stocked.reduce((n, i) => n + (i.volumeMl || 0) * i.qty, 0);
  const space = ["pocket", "flaskright"].includes(zone.slot) ? "Flasque uniquement · 500 ml max"
    : zone.slot === "strap" ? "Fixation extérieure"
    : stocked.length && zone.slot !== "bag" ? "Occupé" : litres(Math.max(0, zone.ml - used)) + " libre";
  return { stocked, space, description: [space, ...stocked.map(itemLabel)].join(" · ") };
}

function inventoryStats(pack) {
  const free = Math.max(0, pack.capacityMl - (pack.usedMl || 0));
  return `<div class="av-store-heading">
    <h3>Inventaire</h3>
    <div class="av-store-stats">
      <b aria-label="Charge portée · ${num(pack.massG)} g">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M8 7a4 4 0 1 1 8 0h3l3 14H2L5 7zm2 0a2 2 0 1 1 4 0z"/></svg>${num(pack.massG)} g</b>
      ${pack.capacityMl ? `<b aria-label="Volume utilisé · ${litres(pack.usedMl)} sur ${litres(pack.capacityMl)}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" d="M12 2 2 7v10l10 5 10-5V7zM2 7l10 5 10-5m-10 5v10"/></svg>
        ${num(pack.usedMl / 1000, 2)} / ${litres(pack.capacityMl)}</b>
        <span>${litres(free)} libres<br>${num(100 * free / pack.capacityMl)} % disponibles</span>` : "<span>Aucun sac porté</span>"}
    </div>
  </div>`;
}

function sourceTile(pack, item, art, selected) {
  const label = itemLabel(item) + " · " + location(pack, item);
  const badge = item.kind === "bottle" ? num(item.waterMl) + " ml" : item.qty > 1 ? "×" + num(item.qty) : "";
  return `<button data-av="stow" data-kind="${esc(item.kind)}" ${item.fromSlot ? `data-from="${esc(item.fromSlot)}"` : ""} data-id="${esc(item.id)}"
      aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${selected}">${art(item)}
      ${badge ? `<b>${badge}</b>` : ""}</button>`;
}

function storageDetail(pack, items, source, choices) {
  if (!source) return '<p>Aucun objet à ranger. Retrouve ta tenue et tes mains dans « Sur moi ».</p>';
  const carbs = source.carbsG ?? product(source.id)?.alimentation?.glucides_g;
  const facts = [
    source.kind === "bottle" && `${num(source.waterMl)} / ${num(source.capacityMl)} ml`,
    source.untreated && "Eau non traitée",
    carbs && num(carbs, 1) + " g de glucides",
    source.massG && num(source.massG) + " g",
    source.kind !== "bottle" && source.volumeMl && num(source.volumeMl) + " ml",
  ].filter(Boolean);
  const priority = choice => choice.current ? 0 : choice.action ? 1 : 2;
  const ordered = [...choices].sort((a,b) => priority(a) - priority(b));
  const rows = ordered.map(({zone, current, reason, action, seconds}) => {
    const {space, description} = zoneDetails(pack, zone, items);
    const desc = [description, reason].filter(Boolean).join(" · ");
    const hint = reason || space + (seconds && seconds !== zone.seconds ? " · Déplacement " + seconds + " s" : "");
    return `<button data-zone="${zone.slot}" data-quick="${zone.quick}" title="${esc(desc)}"
        aria-pressed="false" aria-disabled="${!action || !!pack.busyS}" ${current ? "data-current" : ""}>
      <i aria-hidden="true"></i><span>${esc(zone.label)}<small>${esc(hint)}</small></span>${action ? `<b>${access(zone)}</b>` : ""}
    </button>`;
  }).join("");
  return `<div class="av-store-item">
    <canvas width="240" height="240" aria-hidden="true"></canvas>
    <div aria-live="polite">
      <h3>${esc(itemLabel(source))}</h3>
      <span>${esc(facts.join(" · "))}</span>
      <small>Actuel · <b>${esc(location(pack, source))}</b>${source.fromSlot ? " · 1 portion par geste" : ""}</small>
    </div>
    <button data-av="pick" data-id="${esc(source.id)}" data-kind="${esc(source.kind)}">Fiche</button>
  </div>
  <div class="av-zone-heading"><b>Destination</b><span>${choices.length} zone${choices.length > 1 ? "s" : ""}</span></div>
  <div class="av-zones" role="group" aria-label="Destination">${rows}</div>`;
}

function transferLabel(choice, choices, busy) {
  if (busy) return "Action en cours";
  if (!choice) return choices.some(c => c.action) ? "Choisis une destination" : "Aucun déplacement possible";
  return "Déplacer vers " + choice.zone.label + (choice.seconds ? " · " + choice.seconds + " s" : "");
}

export function storagePanel(pack, model, art, name = "", ui = {}, wait = "") {
  const carrier = pack.items.find(i => i.id === model.id);
  const items = cargo(pack);
  const source = selectedItem(items, ui.stow);
  const choices = storageChoices(source, model);
  const slots = model.zones.map(zone => {
    const details = zoneDetails(pack, zone, items);
    // Multiple stacks share the main compartment. Pick one from the inventory.
    const held = details.stocked.length === 1 && details.stocked[0];
    const handle = held ? `data-equipped="${esc(held.id)}" ${held.fromSlot ? `data-from="${esc(held.fromSlot)}"` : ""}` : "";
    const water = held?.kind === "bottle" && num(held.waterMl) + " ml";
    const description = [zone.label, details.description, water,
      held && "Glisser pour déplacer " + held.name].filter(Boolean).join(" · ");
    let status = "Libre";
    if (held) status = water || itemLabel(held);
    else if (details.stocked.length) status = num(details.stocked.reduce((n, i) => n + i.qty, 0)) + " objets";
    return `<button data-zone="${zone.slot}" ${handle} title="${esc(description)}" aria-label="${esc(description)}">
      ${held ? art(held) : ""}<span>${esc(zone.label)}<small>${esc(status)}</small></span>
    </button>`;
  });
  // Use the disabled action's space for the timer. Removing a separate row
  // would resize the scrollable pockets just as the action completes.
  const label = wait || esc(transferLabel(null, choices, pack.busyS));
  const title = kinds[model.kind] || bagLabel(pack);
  const owner = name && (/^[aeiouyàâéèêëîïôùûü]/i.test(name) ? " d’" : " de ") + name;
  return `<section class="av-storage" data-inventory><div class="av-storage-content">
    <div class="av-storage-view" tabindex="-1" role="region" aria-labelledby="av-storage-name">
      <div class="av-storage-title"><h3 id="av-storage-name">${title}${esc(owner)}</h3><span>${esc(carrier.name)}</span></div>
      ${art(carrier, 480)}
      <div class="av-storage-slots" role="group" aria-label="Rangements">${slots.join("")}</div>
    </div>
    <div class="av-store">
      ${inventoryStats(pack)}
      <div class="av-drag-hint"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4"/></svg>Choisis une poche puis confirme, ou glisse l’objet directement.</div>
      <div class="av-list" role="group" aria-label="Objets à ranger">
        ${items.map(item => sourceTile(pack, item, art, source === item)).join("")}
        ${'<i aria-hidden="true"></i>'.repeat(Math.max(0, 10 - items.length))}
      </div>
      <div class="av-store-detail">${storageDetail(pack, items, source, choices)}</div>
    </div>
  </div>
    ${source ? `<button aria-live="${wait ? "off" : "polite"}" data-transfer disabled>${label}</button>` : wait}
  </section>`;
}

export function mountStorage(root, pack, ui, commit, notice, signal) {
  const model = pack.storage.find(m => m.id === ui.storage);
  const items = cargo(pack);
  const details = root.querySelector(".av-store-detail");
  const slots = root.querySelectorAll(".av-storage-slots [data-zone]");
  const transfer = root.querySelector("[data-transfer]");
  let source = selectedItem(items, ui.stow);
  // A pair of identical servings has only one row in the close-up.
  // Keep the hand explicitly selected on the outfit before zooming in.
  if (source?.fromSlot === "hand" && source.qty === 2 && ui.stow?.id === source.id && ui.stow.side)
    source = { ...source, side: ui.stow.side };
  let choices = storageChoices(source, model);
  let destination;
  function showOverflow() {
    const zones = details.querySelector(".av-zones");
    if (zones) zones.toggleAttribute("data-more", zones.scrollTop + zones.clientHeight < zones.scrollHeight - 1);
  }
  root.addEventListener("scroll", showOverflow, { capture: true, signal });
  if (root.isConnected) {
    const storageObserver = new ResizeObserver((_, observer) => {
      if (!root.isConnected) return observer.disconnect();
      showOverflow();
    });
    storageObserver.observe(details);
    signal?.addEventListener("abort", () => storageObserver.disconnect(), { once: true });
  }
  function highlight(choice) {
    destination = choice;
    for (const button of root.querySelectorAll("[data-zone]")) {
      button.setAttribute("aria-pressed", String(button.dataset.zone === choice?.zone.slot));
    }
    if (transfer && !pack.busyS) {
      transfer.textContent = transferLabel(choice, choices, pack.busyS);
      transfer.disabled = !choice || !!pack.busyS;
    }
    if (!choice) return;
    const zones = details.querySelector(".av-zones");
    if (zones.scrollHeight > zones.clientHeight)
      zones.querySelector("[aria-pressed=true]").scrollIntoView({ block: "nearest" });
  }
  function updateSlots() {
    highlight(null);
    const canvas = details.querySelector("canvas");
    if (canvas?.isConnected) import("./adventure-avatar.js").then(({thumbnail}) => {
      if (canvas.isConnected) thumbnail(canvas, source);
    });
    for (const [index, slot] of slots.entries()) {
      const choice = choices[index];
      slot.toggleAttribute("data-current", choice.current);
      slot.setAttribute("aria-disabled", String(!choice.action || !!pack.busyS));
      const action = choice.action ? access(choice.zone) + " · Choisir la destination" +
        (choice.seconds && choice.seconds !== choice.zone.seconds ? " · " + choice.seconds + " s" : "") : choice.reason;
      slot.setAttribute("aria-label", [slot.title, action].filter(Boolean).join(" · "));
    }
  }
  updateSlots();
  function select(button) {
    source = selectedItem(items, { id:button.dataset.id, fromSlot:button.dataset.from });
    ui.stow = { id:source.id, fromSlot:source.fromSlot, side:source.side };
    for (const b of root.querySelectorAll("[data-av=stow]")) b.setAttribute("aria-pressed", String(b === button));
    choices = storageChoices(source, model);
    details.innerHTML = storageDetail(pack, items, source, choices);
    showOverflow();
    updateSlots();
  }
  root.addEventListener("click", e => {
    const button = e.target.closest("button");
    if (!button) return;
    if (button.dataset.av === "stow") return select(button);
    if (button.dataset.av === "pick") {
      // The inventory filters may still exclude the item chosen in the bag.
      ui.query = ui.category = "";
      ui.stow = { id:source.id, fromSlot:source.fromSlot, side:source.side };
      return;
    }
    if (button !== transfer && !button.dataset.zone) return;
    if (pack.busyS) return notice("Action en cours.");
    if (button !== transfer) {
      const choice = choices.find(c => c.zone.slot === button.dataset.zone);
      if (!choice?.action) {
        highlight(null);
        return notice(choice?.reason || button.title);
      }
      return highlight(choice);
    }
    if (!destination) return;
    const { op, data, message } = destination.action;
    commit(op, data, message);
  }, { signal });
}

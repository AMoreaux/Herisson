import { bagLabel } from "./adventure-storage.js";
import { esc } from "./course.js";

export function illustratedRunner(label) {
  return `<canvas data-model="2d" role="img" aria-label="${esc(label)}" width="512" height="1536"></canvas>`;
}

const slots = [
  ["lamp", "Frontale", "light"], ["top", "Haut", "layers"],
  ["middle", "Isolation", "insulation"], ["shoes", "Pieds", "shoes"],
  ["bag", "Sac à dos", "bags"], ["jacket", "Veste", "jackets"], ["shorts", "Short", "shorts"],
];
const accessories = {
  crampons: "Crampons", harness: "Baudrier", helmet: "Casque", watch: "Montre",
  gps: "GPS", binoculars: "Jumelles", chart: "Carte", climbingShoes: "Chaussons",
};

// Show worn equipment here. Hands, flasks and pocket contents each have their
// own destinations in the inventory, even when the 3D model hides them.
export function outfit(s, ui, art) {
  const worn = (s.pack.items || []).filter(i => i.slot === "worn" && i.qty !== 0);
  const destination = ui.destination && s.pack.storage?.find(model =>
    model.zones.some(zone => zone.slot === ui.destination));
  const focus = ui.selected || destination?.id || ui.focusGear;
  const columns = [[], []];
  function anchor(item, kind, label, category) {
    const carrier = ["bag", "jacket", "shorts"].includes(kind);
    const column = carrier || (!category && columns[0].length > columns[1].length) ? 1 : 0;
    const action = !item ? "browse" : carrier ? "focus-gear" : "pick";
    const hint = item ? [label, item.name].filter(Boolean).join(" · ") : label + " · Voir dans le coffre";
    columns[column].push(`<button type="button" class="av-anchor" data-av="${action}" data-id="${esc(item?.id || category)}"
      data-kind="${esc(kind)}"${item ? ` data-equipped="${esc(item.id)}"` : ""}
      ${item && item.id === focus ? 'aria-current="true"' : ""} title="${esc(hint)}" aria-label="${esc(hint)}">
      ${art(item || { kind })}<span>${esc(label)}</span></button>`);
  }
  for (const [kind, label, category] of slots) {
    const item = worn.find(i => i.kind === kind);
    if (item || s.here?.guarded) anchor(item, kind, kind === "bag" ? bagLabel(s.pack, label) : label, category);
  }
  for (const item of worn) {
    if (!slots.some(([kind]) => kind === item.kind)) anchor(item, item.kind, accessories[item.kind] || item.name);
  }
  return `<section class="av-doll av-outfit" aria-label="Tenue portée">
    <strong>${esc(s.avatar?.name || "Ma tenue")}</strong>
    ${illustratedRunner("Ma tenue actuelle")}
    <canvas width="380" height="520" data-model="3d" hidden tabindex="0" aria-label="Tourner le personnage avec le doigt, la souris ou les flèches"></canvas>
    <div class="av-outfit-left">${columns[0].join("")}</div>
    <div class="av-outfit-right">${columns[1].join("")}</div>
    <div class="av-face" role="group" aria-label="Vue du personnage">
      <button type="button" data-av="outfit-view">Tenue 3D</button>
      <button type="button" data-angle="0">Face</button><button type="button" data-angle="1">Dos</button>
    </div>
  </section>`;
}

// Keep the orientation, focus and already rendered thumbnails on local updates.
export function syncOutfit(current, next) {
  const previous = current.querySelector(".av-outfit [aria-current]");
  const id = next.querySelector(".av-outfit [aria-current]")?.dataset.equipped;
  if (previous?.dataset.equipped === id) return;
  previous?.removeAttribute("aria-current");
  if (id) current.querySelector(`.av-outfit [data-equipped="${CSS.escape(id)}"]`)?.setAttribute("aria-current", "true");
}

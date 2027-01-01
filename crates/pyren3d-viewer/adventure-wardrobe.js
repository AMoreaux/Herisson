import { esc } from "./course.js";
import { art, slotNames } from "./adventure-inventory.js";
import { impactNote } from "./adventure-alerts.js";
import { fullyCharged, useError } from "./adventure-sequence.js";
import { ADVENTURE_SPEED, actionButton, button, clock, drops, lampError, metres, note, num, setText } from "./adventure-ui.js";

const worn = i => i.qty && i.slot === "worn";
const textiles = ["jacket", "top", "middle", "shorts"];
const realTime = seconds => clock(Math.ceil(seconds / ADVENTURE_SPEED)) + " en temps réel";

function moisture(item) {
  if (!Number.isFinite(item.wetPct)) return "Humidité inconnue";
  if (!item.wetPct) return item.kind === "shoes" ? "Sèches" : item.kind === "jacket" ? "Sèche" : "Sec";
  const time = item.dryS > 0 ? " · ≈ " + realTime(item.dryS) : "";
  return "Humidité " + num(item.wetPct) + " %" + time;
}

export function dryingSummary(items) {
  const monitored = items.filter(i => Number.isFinite(i.wetPct));
  if (!monitored.length) return "";
  const damp = monitored.filter(i => i.wetPct);
  if (damp.length) return "Séchage en cours · " + damp.map(i => i.name).join(", ");
  const shoes = monitored.some(i => i.kind === "shoes");
  return shoes && monitored.some(i => textiles.includes(i.kind)) ? "Vêtements et chaussures secs"
    : shoes ? "Chaussures sèches" : "Vêtements secs";
}

function move(item, slot, label, lock) {
  const move = item.moves?.find(m => m.slot === slot);
  const error = item.moveError || move?.error;
  if (!move) return "";
  return button("move", label, item.id, `data-slot="${slot}" ${lock || error ? "disabled" : ""}`) +
    (error ? note(error) : "");
}

function article(item, detail, controls) {
  return `<div class="av-rack-piece">
    <button data-av="manage" data-stock="${item.qty ? "pack" : "reserve"}" data-id="${esc(item.id)}"
      aria-label="Fiche · ${esc(item.name)}">${art(item)}</button>
    <div><b>${esc(item.name)}</b>${detail}</div>
    ${controls}</div>`;
}

function dryingPiece(item, lock) {
  const shoes = item.kind === "shoes";
  const place = !item.qty ? (shoes ? "Au casier" : "Sur le séchoir") : slotNames[item.slot];
  const detail = `<small>${esc(place)} · <span data-wet="${esc(item.id)}">${moisture(item)}</span></small>`;
  const takeOff = shoes ? (worn(item) ? "Se déchausser" : "Mettre au casier")
    : item.kind === "jacket" ? "Suspendre la veste" : "Suspendre";
  return article(item, detail, (item.qty ? move(item, "reserve", takeOff, lock) : "") +
    (worn(item) ? "" : move(item, "worn", shoes ? "Se rechausser" : "Enfiler", lock)));
}

const footCondition = effect => effect?.title === "Ampoule"
  ? "Ampoule · effet restant " + realTime(effect.remaining) : "Aucune ampoule signalée.";

function inspectFeet(s, lock) {
  const { items } = s.pack;
  if (items.some(i => i.kind === "shoes" && worn(i)))
    return note("Déchausse-toi pour examiner tes pieds.");
  const effect = s.status?.effect;
  const bandage = items.find(i => i.id === "pansement");
  const distance = Number.isFinite(s.distance) ? metres(s.distance) + " parcourus" : "";
  const legs = Number.isFinite(s.fatigue?.legs) ? num(100 * s.fatigue.legs) + " %" : "…";
  return `<section class="av-foot-check"><h4>État de mes pieds</h4>
    <p data-feet>${footCondition(effect)}</p>
    <small>${distance ? distance + " · " : ""}Fatigue des jambes <span data-rack-legs>${legs}</span></small>
    ${note("À partir de 3 km, la fatigue, la pluie et la marche pieds nus augmentent le risque d’ampoule.")}
    ${bandage?.qty ? note("Pansements emportés · " + num(bandage.qty)) : bandage?.reserve
      ? takeSpare(bandage, "Prendre un pansement", lock)
      : button("manage", "Voir les pansements", "pansement", 'data-stock="shop"')}
  </section>`;
}

function takeSpare(item, label, lock) {
  const choice = item.moves?.find(m => !m.error && m.slot !== "reserve");
  return choice ? move(item, choice.slot, label + " · " + slotNames[choice.slot], lock)
    : note(item.moves?.[0]?.error || "Libère une place dans ton sac.");
}

function batteryLabel(lamp) {
  const pct = lamp.chargeFull === false ? Math.min(99, lamp.chargePct) : lamp.chargePct;
  return num(pct) + " %" + (Number.isFinite(lamp.remainingRealS) ? " · " + clock(lamp.remainingRealS) + " réelles" : "");
}

function headlamp(s, lock) {
  const { items, light } = s.pack;
  const lamps = items.filter(i => i.kind === "lamp");
  const lamp = lamps.find(worn) || lamps[0];
  if (!lamp) return button("browse", "Choisir une frontale", "light");
  const detail = `<small data-charge="${esc(lamp.id)}">${batteryLabel(lamp)}</small>`;
  if (!worn(lamp)) return article(lamp, detail, move(lamp, "worn", "Mettre la frontale", lock));
  const off = light ? actionButton("light", "Éteindre", lamp.id, 'data-mode="0" ' + lock, !lock && lampError(s.pack, lamp, 0)) : "";
  const row = article(lamp, detail, off);
  if (fullyCharged(lamp) && !light) return row + note("Batterie pleine.");
  if (!lamp.spare) return row;
  const recharge = rechargeControl(s, lamp, lock);
  if (!fullyCharged(lamp)) return row + recharge;
  // The lamp keeps draining while this page is open.
  return row + `<p class="av-note" data-full>Batterie pleine.</p><div hidden data-recharge>${recharge}</div>`;
}

function rechargeControl(s, lamp, lock) {
  const spare = s.pack.items.find(i => i.id === lamp.spare);
  const name = lamp.spareName || spare?.name || "Rechange compatible";
  if (spare?.qty)
    return note("Coût · 1 × " + name + " · " + num(spare.qty) + " en stock.") +
      impactNote((spare.qty === 1 ? "Dernier rechange emporté. " : "") + "Toute charge restante sera perdue.") +
      actionButton("battery", "Recharger la frontale", spare.id, lock || 'class="av-primary"', !lock && useError(spare));
  if (spare?.reserve) return takeSpare(spare, "Prendre au coffre · " + name, lock);
  const price = s.journey?.guide ? "Offert" : lamp.sparePrice ? drops(lamp.sparePrice) : "";
  return button("manage", ["Voir en boutique", name, price].filter(Boolean).join(" · "), lamp.spare, 'data-stock="shop"');
}

export function wardrobe(s) {
  if (!s.here?.guarded) return note("Rejoins un refuge gardé pour utiliser le vestiaire.");
  const { items } = s.pack;
  const blocked = s.status?.incident ? "Règle l’imprévu pour continuer." :
    s.status?.rest ? "Repos en cours." : s.pack.busyS || s.status?.busy ? "Action en cours." : "";
  const lock = blocked ? "disabled" : "";
  const shoes = items.filter(i => i.kind === "shoes");
  const spikes = items.find(i => i.kind === "crampons" && worn(i));
  const clothes = items.filter(i => textiles.includes(i.kind))
    .sort((a,b) => textiles.indexOf(a.kind) - textiles.indexOf(b.kind) || Number(!!worn(b)) - Number(!!worn(a)));
  return `<div class="av-service av-wardrobe">
    <div class="av-hut-side">
      ${blocked ? note(blocked) : ""}
      <h3>Chaussures et pieds</h3>
      ${spikes ? move(spikes, "reserve", "Retirer les crampons", lock) : ""}
      ${shoes.map(i => dryingPiece(i, lock)).join("") || button("browse", "Choisir des chaussures", "shoes")}
      ${inspectFeet(s, lock)}
      <h3>Frontale</h3>${headlamp(s, lock)}
    </div>
    <div class="av-hut-main">
      <h3>Séchoir</h3>
      ${note("Les affaires déposées au coffre sèchent ici. Pense à les remettre avant de repartir.")}
      ${clothes.map(i => dryingPiece(i, lock)).join("") || note("Aucun vêtement à suspendre.")}
      <div class="av-actions">${button("bench", "Me reposer")}${button("pack", "Mon équipement")}</div>
    </div>
  </div>`;
}

// Preserve focus and scroll position while time passes.
export function refreshWardrobe(root, vitals, items, effect) {
  const feet = root.querySelector("[data-feet]");
  if (feet) setText(feet, footCondition(effect));
  const legs = root.querySelector("[data-rack-legs]");
  if (legs && Number.isFinite(vitals?.current?.legs)) setText(legs, num((1000 - vitals.current.legs) / 10) + " %");
  if (!items) return;
  for (const field of root.querySelectorAll("[data-wet], [data-charge]")) {
    const item = items.find(i => i.id === (field.dataset.wet || field.dataset.charge));
    if (!item) continue;
    setText(field, field.dataset.wet ? moisture(item) : batteryLabel(item));
    if (field.dataset.charge && !fullyCharged(item)) {
      root.querySelector("[data-full]")?.remove();
      root.querySelector("[data-recharge]")?.removeAttribute("hidden");
      if (!item.chargePct) {
        const off = root.querySelector(".av-wardrobe [data-av=light]");
        (off?.closest(".av-unavailable") || off)?.remove();
      }
    }
  }
}

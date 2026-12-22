import { esc } from "./course.js";
import { accessText, actions, button, clock, conditionsSource, drop, drops, main, metres, note, num } from "./adventure-ui.js";
import { art as productArt, routeKit, supplies, slotNames } from "./adventure-inventory.js";

const specialties = {
  "refuge:way/220270171": [
    "à la Rencluse",
    "Mange avant de dormir pour récupérer des glucides. Si le service chaud est fermé, la cuisine propose un petit-déjeuner froid.",
  ],
  "refuge:way/326817179": [
    "sur le versant du Portillon",
    "Inspecte chaque passage glaciaire et les places disponibles dans ta cordée.",
  ],
  "refuge:way/390374444": [
    "à Cap de Llauset",
    "Regarde tes réserves et la digestion en cours avant une longue marche.",
  ],
  "refuge:way/1190012180": [
    "à Vénasque",
    "Avant de rejoindre la Rencluse, mange et fais le plein. Emporte des barres pour la traversée si tu arrives après le service chaud.",
  ],
  "refuge:node/11190742937": [
    "au Maupas",
    "Le poids de tes affaires compte. Dépose le surplus dans le coffre avant de comparer tes temps.",
  ],
  "refuge:way/63820853": [
    "à l’Hospice de France",
    "Pense à garder une place pour la veste si tu dois la ranger après la montée.",
  ],
};
// The GPS preview runs the local simulator at the current effort and checks
// the actual path. A summit may have another open approach besides this one.
function displaySite(site) {
  if (site.kind === "sommet" && /^Sommet sans nom · \d+$/.test(site.name)) {
    const height = site.alt ? (site.estimated ? "≈ " : "") + num(site.alt) + " m" : "";
    site = { ...site, name: height ? "Sommet · " + height : "Sommet sans nom", alt: null };
  }
  return site;
}

function assessTrip(s, raw, command) {
  const site = displaySite(raw);
  let route;
  try {
    route = command?.("preview", { id: site.id, outing: true });
  } catch {
    // The local trail graph or terrain can be incomplete offline.
  }
  const access = route?.access;
  const afterDark = Number.isFinite(s.daylightS) ? route?.seconds > s.daylightS : s.sun < 0;
  let reason;
  if (!access || !(route.metres > 0) || !(route.seconds > 0) || !Number.isFinite(route.up)) {
    reason = "Trajet non vérifiable pour le moment.";
    route = null;
  } else if (access.firstBlock || access.reason) {
    const block = access.firstBlock;
    reason = block ? "Arrêt à " + metres(block.atM) + " · " + block.passage + " · " + block.reason : access.reason;
  } else if (access.closed || access.minimum > s.status.size) {
    reason = accessText(access);
  } else if (site.access?.closed || site.access?.minimum > s.status.size) {
    reason = accessText(site.access);
  } else if (site.access?.approaches === 0 || access.unresolvedM) {
    reason = "Approche non validée. Compare les voies avant de choisir.";
  }
  if (reason) return { site, route, reason, afterDark };
  if (access.advice || access.gear?.risk) {
    reason = access.advice || "Vérifie ton matériel avant de partir.";
  } else if (access.light && s.pack.light < access.light) {
    reason = "Vérifie la puissance de ta frontale.";
  } else if (afterDark && !s.pack.light) {
    reason =
      s.daylightS === 0 || s.sun < 0
        ? "Il fait nuit. Allume une frontale ou attends le jour."
        : "La nuit devrait tomber avant ton arrivée. Prépare une frontale ou pars plus tôt.";
  } else {
    const lamp = s.pack.items.find((i) => i.kind === "lamp" && i.slot === "worn");
    if (s.pack.light && lamp?.remainingRealS < route.seconds && (access.light || afterDark))
      reason = "La charge de ta frontale ne couvrira pas le trajet à cette puissance.";
  }
  return { site, route, reason, afterDark, advisory: !!reason };
}

const kinds = { loop: "Initiation", lac: "Lac", col: "Col", refuge: "Refuge", sommet: "Sommet" };
const art = kind => `<svg class="av-illustration" aria-hidden="true" viewBox="${kind === "gardien" ? "0 0 120 124" : "0 0 80 68"}"><use href="assets/refuge-quests.svg#${esc(kind === "loop" ? "refuge" : kind)}"/></svg>`;
function duration(sec) {
  if (sec < 60) return Math.ceil(sec) + " s";
  const minutes = Math.ceil(sec / 60);
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + " h" + (minutes % 60 ? " " + String(minutes % 60).padStart(2, "0") : "");
}
const tripLabel = (site, route) => route?.forecast?.round ? "Aller-retour" : site.kind === "loop" ? "Boucle" : "Aller";
const stats = route => route ? `${metres(route.metres)} · D+ ${num(route.up)} m · ≈ ${duration(route.seconds)}` : "Trajet indisponible";
const minParty = item => Math.max(item.route?.access.minimum || 1, item.site.access?.minimum || 1);
const held = s => !!(s.status.rest || s.status.busy || s.status.incident);

function trackedTotal(s, site, route) {
  if (site.paidToday) return 0;
  const base = site.visited ? site.repeatPrize ?? 0 : site.trackedPrize ?? Math.max(site.prize, site.kind === "refuge" ? s.journey.rewards.hut : 0);
  return base + (route?.forecast?.expedition?.bonus ?? 0);
}

function reward(s, site, route) {
  const value = trackedTotal(s, site, route);
  return value ? `<span class="av-prize" aria-label="${drops(value)}">${drop}${num(value)}</span>` : "";
}

function questReward(s, site, route) {
  const prize = reward(s, site, route);
  const optionalBonus = trackedTotal(s, site, route);
  if (!prize || s.journey.pin === site.id || (!site.goal && optionalBonus <= (site.visited ? site.repeatPrize : site.prize))) return prize;
  return `<span class="av-prize-if">Avec quête${prize}</span>`;
}

function challenges(s) {
  const list = [];
  if (!s.journey.animals?.some(a => a.id === "isard"))
    list.push({ id: "isard", name: "Observer un isard", prize: s.journey.rewards.isard, goal: "Première observation" });
  if (!s.journey.ascentPaid)
    list.push({ id: "dplus1500", name: "Cumuler 1 500 m de D+", prize: s.journey.rewards.ascent, goal: "En une seule sortie" });
  return list;
}

// Calculate each route once per snapshot, never on a list selection.
export function previewOffers(s, command) {
  return s.here?.guarded ? (s.offers || []).map(site => assessTrip(s, site, command)) : [];
}

function questRow(s, item, selected) {
  const { site, route, reason } = item;
  const hint = !reason || !route ? "" : route.access.closed || site.access?.closed ? "Voie fermée"
    : minParty(item) > s.status.size ? "Cordée requise" : route.access.firstBlock ? "Passage bloqué" : "À vérifier";
  const up = Math.floor(s.ascent || 0);
  const summary = site.id === "dplus1500"
    ? `<progress aria-label="Dénivelé de la sortie" max="1500" value="${up}"></progress>${num(up)} / 1 500 m D+`
    : site.goal || (route?.forecast?.round ? "A/R · " : "") + stats(route);

  return `<button class="av-quest-row" data-av="quest" data-id="${esc(site.id)}" ${selected ? 'aria-current="true"' : ""}>
    ${art(site.kind || site.id)}
    <span><b>${esc(site.name)}</b><small>${summary}</small>
      ${hint ? `<strong>${hint}</strong>` : ""}</span>
    ${questReward(s, site, route)}<span aria-hidden="true">›</span>
  </button>`;
}

function pin(s, site) {
  const active = s.journey.pin === site.id;
  const style = site.goal && !active ? 'class="av-primary"' : "";
  return button("pin", active ? "Retirer l’objectif" : s.journey.pin ? "Remplacer l’objectif" : "Définir comme objectif",
    active ? "" : site.id, held(s) ? "disabled" : style);
}

function partners() {
  return globalThis.navigator?.onLine === false
    ? note("Annonces indisponibles hors ligne.")
    : button("notices", "Trouver une cordée");
}

function questTitle(s, site, label, route) {
  return `<div class="av-quest-title">${art(site.kind || site.id)}<div>
    <h3>${esc(site.name)}</h3><span>${esc(label)}</span></div>${questReward(s, site, route)}</div>`;
}

function challengeDetail(s, site) {
  const isard = site.id === "isard";
  const up = Math.floor(s.ascent || 0);
  const active = s.journey.pin === site.id;
  const message = isard
    ? "Cherche l’isard dans les éboulis et garde-le en vue depuis le sol."
    : up >= 1500 ? "Seuil déjà franchi. Relève ce défi lors de ta prochaine sortie."
    : "Atteins 1 500 m de montée en une sortie, avant de dormir.";
  return `<div class="av-quest-detail" tabindex="-1">
    ${questTitle(s, site, active ? "Défi suivi" : "Défi")}
    <p>${message}</p>
    ${isard ? "" : `<progress aria-label="Dénivelé positif" max="1500" value="${up}"></progress><p>${num(up)} / 1 500 m D+</p>`}
    ${active ? "" : note(isard
      ? `${drops(s.journey.rewards.animal)} pour l’observation, ${num(site.prize)} si tu suis ce défi.`
      : `Suis ce défi avant de franchir le seuil pour gagner ${drops(site.prize)}.`)}
    ${actions(pin(s, site), button(isard ? "animals" : "athlete", isard ? "Voir la faune" : "Mes aptitudes"))}
  </div>`;
}

function daylight(s) {
  if (!Number.isFinite(s.daylightS)) return "Heure du coucher du soleil indisponible.";
  return s.daylightS > 0 ? "Temps de jour restant · " + clock(s.daylightS) : "Il fait nuit.";
}

function pause(s) {
  if (s.status.waiting) return "Attends que la cordée soit de nouveau réunie avant de partir.";
  if (s.status.rest) return "Repos en cours. Tu pourras repartir au réveil.";
  if (s.status.busy) return "Action en cours. Attends la fin pour repartir.";
  if (s.status.incident) return "Règle l’imprévu avant de repartir.";
  return Math.max(...Object.values(s.fatigue || {})) > 0.6 ? "Repose-toi avant de repartir." : "";
}

function water(s) {
  const bottles = s.pack.items.filter(i => i.kind === "bottle");
  if (!bottles.some(i => i.qty)) return bottles.some(i => i.reserve)
    ? "Ta flasque est dans le coffre." : "Prends une flasque pour boire en chemin.";
  return s.pack.waterMl ? "Tu emportes " + num(s.pack.waterMl) + " ml." : "Il reste à remplir ta flasque.";
}

function gps(s, item) {
  if (s.status.room) return main("gps", "Sortir et suivre l’itinéraire", item.site.id);
  return s.status.gps === false ? "" : main("gps", "Lancer le GPS", item.site.id);
}

function firstLoopAdvice(pack) {
  const worn = id => pack.items.some(item => item.id === id && item.slot === "worn");
  const tip = worn("kiprun-run-100-vent-h") && worn("ceinture-trail-2")
    ? note("S’il fait chaud, range ton coupe-vent dans ta ceinture avant de partir.") : "";
  return `<p><b>Premier kilomètre</b> · Le sentier passe par le parking et revient à la porte du refuge.
    À 1 km cumulé, tu débloques la polaire, le short thermique et le sac 5 L. Rentre pour les retirer gratuitement.</p>${tip}`;
}

const canFill = pack => pack.items.some(i => i.kind === "bottle" && i.qty && i.capacityMl > i.waterMl);

export function preparation(plan, pack) {
  if (!plan) return {};
  const controls = {};
  if (plan.needMl > plan.waterMl) {
    controls.water = canFill(pack) ? button("fill", "Remplir mes flasques") : button("prepare", "Trouver une flasque", "water");
  }
  if (plan.needG > plan.carbsG) controls.food = button("prepare", "Ajouter des glucides", "food");
  if (plan.deficitMl && pack.sipMl) controls.drink = button("cup", "Boire " + num(pack.sipMl) + " ml au refuge");
  return controls;
}

function markers(s, site) {
  if (site.kind === "loop") return "";
  const mapped = site.visited || site.known || s.journey.pin === site.id;
  const map = mapped ? '<span role="status">✓ Sur la carte</span>'
    : button("identify", "Ajouter à la carte", site.id, held(s) ? "disabled" : "");
  return `<div class="av-markers">${pin(s, site)}${map}</div>`;
}

const localArrival = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Madrid", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// The forecast samples equal distances. Keep the map north-up and the profile linear.
function routeSketch(f) {
  const points = f?.sketch;
  if (!points || points.length < 2) return "";
  const extent = axis => {
    const values = points.map(p => p[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  const [west, east] = extent(0);
  const [south, north] = extent(1);
  const [low, high] = extent(2);
  const scale = Math.min(88 / Math.max(1, east - west), 62 / Math.max(1, north - south));
  const map = points.map(([x, y]) => [54 + (x - (west + east) / 2) * scale, 40 - (y - (north + south) / 2) * scale]);
  const profile = points.map(([, , z], i) => [5 + 230 * i / (points.length - 1), 64 - (z - low) * 55 / Math.max(10, high - low)]);
  const line = path => path.map(([x, y]) => x.toFixed(1) + "," + y.toFixed(1)).join(" ");
  const target = f.round ? Math.floor(points.length / 2) : points.length - 1;
  const dot = ([x, y], color) => `<circle cx="${x}" cy="${y}" r="4" fill="${color}" stroke="#102434"/>`;
  return `<div class="av-route-sketch">
    <figure><svg role="img" aria-label="Tracé, nord en haut" viewBox="0 0 108 80">
      <polyline points="${line(map.slice(0, target + 1))}"/>
      ${dot(map[target], "#ff9957")}${dot(map[0], "#89e0cc")}
    </svg><figcaption>Tracé · N ↑</figcaption></figure>
    <figure><svg role="img" aria-label="Profil altimétrique" viewBox="0 0 240 80" preserveAspectRatio="none">
      <polygon fill="#73d4f42b" points="5,74 ${line(profile)} 235,74"/>
      <polyline points="${line(profile)}"/>
      ${dot(profile[0], "#89e0cc")}${dot(profile[target], "#ff9957")}
    </svg><figcaption>Altitude · ${num(low)} à ${num(high)} m</figcaption></figure>
  </div>`;
}

const finalFatigue = f => num(100 * Math.max(...Object.values(f.fatigue))) + " %";

function forecast(s, site, f) {
  if (!f) return "";
  const returning = f.round || site.kind === "loop";
  const thermal = [f.cold && "Froid", f.hot && "Chaleur"].filter(Boolean).join(" et ") || "Confort";
  const fatigue = finalFatigue(f);
  return `<section class="av-forecast">
    <strong>${returning ? "Retour prévu le" : "Arrivée prévue le"} ${localArrival.format(f.arrivalMs)}</strong>
    <div>Fatigue finale ≈ ${fatigue} · ${thermal}</div>
    ${note("Sans pause, à effort et météo constants." + (f.round ? " Même chemin au retour." : ""))}
    ${f.plan ? `<details><summary>Optimiser mon équipement</summary>
      ${note("Avec tes affaires et le coffre, sans achat. Vérifie le remplissage des flasques.")}
      <ul>${f.plan.changes.map(i => `<li>${esc(i.name)}${i.qty > 1 ? " ×" + i.qty : ""} · ${slotNames[i.slot]}</li>`).join("")}</ul>
      ${actions(button("equip-plan", "Appliquer et recalculer", site.id, held(s) ? "disabled" : 'class="av-primary"'))}
    </details>` : ""}
  </section>`;
}

// Use the same delivery slots and feasibility checks as the chest. A shortcut
// must never replace a worn item or deliver a purchase to storage silently.
function quickItem(i, op, label, slot = "") {
  const stat = i.kind === "food" && i.carbsG ? num(i.carbsG) + " g de glucides"
    : i.kind === "bottle" && i.capacityMl ? num(i.capacityMl) + " ml" : slotNames[slot || i.defaultSlot];
  return `<button class="av-quick-item" data-av="${op}" data-id="${esc(i.id)}" data-slot="${esc(slot)}">
    ${productArt(i)}<span>${esc(i.name)}<small>${esc(stat || "")}</small></span><b>${esc(label)}</b>
  </button>`;
}

function provisionsFor(s, stock, kind, slot) {
  const choices = [];
  for (const i of stock.items.filter(i => i.kind === kind)) {
    if (slot && i.qty && i.slot === slot) return "";
    if (slot && !i.qty && !i.reserve) continue;
    const move = i.moves?.find(m => !m.error && m.slot !== "reserve" &&
      (slot ? m.slot === slot : i.reserve && (!i.qty || m.slot === i.slot)));
    if (move) choices.push(quickItem(i, "move", slot ? "Équiper" : "Prendre", move.slot));
  }
  if (!choices.length) {
    for (const i of stock.shop || []) {
      if (i.kind !== kind || !i.available || i.owned || i.seller || i.replace || i.unlocked === false ||
          i.price > s.journey.drops || !i.defaultSlot || i.defaultSlot === "reserve") continue;
      choices.push(quickItem(i, "quest-buy", i.price ? "Acheter · " + drops(i.price) : "Retirer gratuitement"));
    }
  }
  return choices.slice(0, 3).join("");
}

function packing(s, stock, item, controls) {
  const { route, afterDark } = item;
  const gate = route.access;
  const water = controls.water && !canFill(stock);
  const bottles = water && provisionsFor(s, stock, "bottle");
  const food = controls.food && provisionsFor(s, stock, "food");
  const plans = (stock.plans || []).map(plan =>
    button("load", plan.name + " · " + num(plan.massG) + " g" + (plan.error ? " · " + plan.error : ""), "",
      `data-name="${esc(plan.name)}" ${plan.error ? "disabled" : ""}`)).join("");
  const tools = [
    (gate.crampons || gate.gear?.crampons) && provisionsFor(s, stock, "crampons", "worn"),
    (gate.axe || gate.gear?.axe) && provisionsFor(s, stock, "axe", "hand"),
    (gate.light || afterDark) && provisionsFor(s, stock, "lamp", "worn"),
    minParty(item) > 1 && provisionsFor(s, stock, "harness", "worn"),
  ].filter(Boolean).join("");
  return `<section class="av-provisioning">
    ${controls.drink || ""}
    ${bottles || controls.water || ""}
    ${food || controls.food || ""}
    ${tools ? "<h4>Matériel du trajet</h4>" + tools : ""}
    ${plans ? "<h4>Équiper un kit</h4>" + plans : ""}
  </section>`;
}

function checklist(item, s, missing, group, checks) {
  const plan = item.route.supplies;
  const needs = [];
  if (missing.water) needs.push(num(plan.needMl - plan.waterMl) + " ml d’eau");
  if (missing.food) needs.push(num(plan.needG - plan.carbsG) + " g de glucides");
  const dilute = plan?.mixMl > plan?.waterMl;
  const party = group > s.status.size;
  const warn = needs.length || dilute || item.reason || checks.length;
  const thermal = item.route.forecast;
  const exposure = [thermal?.cold && "Froid", thermal?.hot && "Chaleur"].filter(Boolean).join(" et ");
  return `<section class="av-ready${warn ? " av-attention" : ""}" role="status">
    <strong>${party ? "Cordée incomplète" : item.reason && !item.advisory ? "Passage à vérifier" :
      needs.length ? "Sac incomplet" : dilute || item.reason || checks.length ? "À vérifier" : plan ? "Provisions suffisantes" : "Préparation"}</strong>
    ${needs.length ? "<span>Manque " + needs.join(" et ") + "</span>" : ""}
    ${dilute ? "<span>Dilution · prévoir " + num(plan.mixMl) + " ml d’eau</span>" : ""}
    ${checks.length ? "<span>Matériel · " + esc(checks.join(", ")) + "</span>" : ""}
    ${exposure ? "<span>Exposition · " + exposure + "</span>" : ""}
    ${group > 1 ? "<span>Cordée · " + s.status.size + " sur " + group + " minimum</span>" : ""}
    ${item.reason ? "<span>" + esc(item.reason) + "</span>" : ""}
  </section>`;
}

function departure(s, item, editing, short) {
  const { site, route, reason, advisory } = item;
  const blocked = reason && !advisory;
  const partial = blocked && route.access.firstBlock;
  const party = minParty(item) > s.status.size;
  const other = s.journey.pin && s.journey.pin !== site.id;
  const activate = !blocked && site.kind !== "loop" && s.journey.pin !== site.id && !site.paidToday;
  let primary, secondary = "";
  if (editing) {
    primary = main("quest-ready", "Retour à l’expédition", site.id);
  } else if (party || short || blocked) {
    primary = party ? partners() : main("quest-pack", "Préparer mon sac", site.id);
    secondary = button("gps", partial ? "GPS jusqu’au passage" : "Partir quand même", site.id);
  } else if (activate) {
    primary = main("quest-start", other ? "Remplacer et partir" : "Activer et partir", site.id);
    secondary = button("gps", other ? "Partir sans changer" : "Partir sans objectif", site.id);
  } else primary = gps(s, item);
  const hint = editing ? "" : partial ? "Arrêt à " + metres(route.access.firstBlock.atM) :
    short && activate ? (other ? "Départ avec l’objectif actuel" : "Départ sans objectif") :
    other && activate ? "Une autre quête est active" : "";
  return `<div class="av-depart">${hint ? note(hint) : ""}<div class="av-launch">${primary}${secondary}</div></div>`;
}

function routeDetail(s, item, advice, alternative, stock) {
  const { site, route, reason, afterDark } = item;
  const loop = site.kind === "loop";
  const gate = route?.access || site.access;
  const group = minParty(item);
  const active = s.journey.pin === site.id;
  const stop = pause(s);
  const canStart = !held(s) && !s.status.waiting && route && !gate.closed && !site.access?.closed;
  const checks = [];
  const kit = gate && !gate.closed && !site.access?.closed
    ? routeKit({ ...gate, minimum: group }, route?.seconds, afterDark ? 0 : s.daylightS, s.pack, "Matériel conseillé", checks) : "";
  const altitude = site.alt && (site.estimated ? "≈ " : "") + num(site.alt) + " m";
  const label = [kinds[site.kind], altitude, active && "Objectif actif"].filter(Boolean).join(" · ");
  const fallback = alternative && !stop ? `<section class="av-fallback">
    <strong>Autre trajet possible maintenant</strong>
    <p>${esc(alternative.site.name)} · ${stats(alternative.route)}</p>
    ${alternative.route.access.gear?.optional ? note("Crampons facultatifs sur ce trajet.") : ""}
    ${actions(button("quest", "Voir le trajet", alternative.site.id), gps(s, alternative))}
  </section>` : "";
  const prepare = s.status.room && canStart ? preparation(route.supplies, s.pack) : {};
  const atHut = s.status.room && canStart;
  const editing = atHut && stock;
  const free = canStart && (!reason || item.advisory) && !(advice && stop);
  const approach = canStart && reason && !item.advisory && !advice;
  const short = !!(prepare.water || prepare.food || checks.length || route?.supplies?.mixMl > route?.supplies?.waterMl);
  const packInFooter = (free || approach) && group <= s.status.size && (short || approach);
  let footer = "";
  if (atHut && (free || approach || editing)) footer = departure(s, item, editing, short);
  else if (free) footer = gps(s, item);
  else if (approach && s.status.gps !== false)
    footer = button("gps", gate.firstBlock ? "GPS jusqu’au passage" : "Partir quand même", site.id);
  const scope = route?.forecast?.round ? "Provisions aller-retour" : loop ? "Provisions pour la boucle" : undefined;
  const heading = `<div class="av-quest-detail" tabindex="-1" data-target="${esc(site.id)}">
    ${questTitle(s, site, label, route)}
    ${route ? `<p class="av-path-stats"><span>${tripLabel(site, route)}</span> <b>${stats(route)}</b></p>` : ""}
    ${route?.forecast?.round ? note("Guidage à l’aller uniquement") : ""}
    ${stop && !advice ? note(stop) : ""}
    ${atHut && !editing ? checklist(item, s, prepare, group, checks) : reason ? `<p class="av-warning">${esc(reason)}</p>` : ""}
    `;
  const gearLinks = `<div class="av-gear-links">${button("pack", "Équipement")}${button("autonomy", "Autonomie du sac")}</div>`;
  if (editing) return `${heading}
    <div class="av-loadout"><b>Sac · ${num(stock.massG)} g</b><span>${num(stock.usedMl)} / ${num(stock.capacityMl)} ml</span></div>
    ${route.forecast ? note("Fatigue prévue · " + finalFatigue(route.forecast)) : ""}
    ${supplies(route.supplies, scope)}
    ${packing(s, stock, item, prepare)}${kit}
    ${forecast(s, site, route.forecast)}
    ${gearLinks}${footer}</div>`;
  return `${heading}
    ${atHut && !packInFooter ? button("quest-pack", "Préparer mon sac", site.id) : ""}
    ${markers(s, site)}
    ${route ? routeSketch(route.forecast) : ""}
    ${fallback}
    ${group > s.status.size && !held(s) && (!atHut || !approach) ? actions(partners()) : ""}
    ${site.paidToday ? note("Récompense déjà reçue aujourd’hui. Nouvelle prime demain dans le jeu.")
      : route?.forecast?.expedition ? note(`${route.forecast.expedition.level} · prime estimée de ${drops(route.forecast.expedition.bonus)} incluse dans le total. ${active ? "Objectif actif." : "Prime sur objectif actif."}`)
      : !site.visited && site.prize < trackedTotal(s, site, route) && !active
      ? note(`${drops(site.prize)} à l’arrivée, ${num(trackedTotal(s, site, route))} au total si tu en fais ton objectif.`) : ""}
    ${site.id === "hospice-loop" ? firstLoopAdvice(s.pack) : ""}
    ${route?.forecast?.badges.length ? `<div class="av-loot"><b>Succès possibles</b>${route.forecast.badges.map(b => `<span>${esc(b)}</span>`).join("")}</div>` : ""}
    ${forecast(s, site, route?.forecast)}
    ${!s.status.room && s.status.gps === false && !site.visited && !site.goal ? note("La boussole indique le cap vers ton objectif. Équipe un GPS pour lancer le guidage.") : ""}
    ${gate?.passage && !gate.firstBlock && reason !== accessText(gate) ? note(accessText(gate)) : ""}
    ${kit}
    ${gate?.crossingM ? note("Passage sur glace · " + metres(gate.crossingM)) : ""}
    ${advice && !route?.supplies ? note(water(s)) : ""}
    ${supplies(route?.supplies, scope, prepare)}
    ${gearLinks}
    <div class="av-quest-source">${s.weather ? note(s.weather) : ""}${s.weather && ["missing", "adventure"].includes(gate?.weatherState) ? "" : conditionsSource(gate, true)}</div>
    ${footer}
  </div>`;
}

function nextStep(s) {
  const has = badge => s.journey.achievements?.includes(badge);
  if (s.here.id === "refuge:way/63820853")
    return !has("1 km") ? "Fais la boucle de l’Hospice pour débloquer la polaire et le sac 5 L."
      : !has("3 km") ? "À 3 km cumulés, tu débloques les crampons et la veste de pluie. La boucle des prairies peut t’y amener."
      : !has("Premier sommet") ? "Retire tes crampons gratuitement et rejoins Vénasque pour préparer ton premier sommet." : "";
  if (!["refuge:way/1190012180", "refuge:way/220270171"].includes(s.here.id) || has("Premier 3 000")) return "";
  if (!has("Premier sommet"))
    return "Pour préparer l’Aneto, vise un premier sommet comme le pic de Sauvegarde depuis Vénasque. Tu débloqueras la corde, le baudrier et le piolet Ride.";
  return "Avant l’Aneto, pense à retirer corde, baudrier et piolet au refuge. Prévois un repas et une nuit à la Rencluse, puis forme ta cordée.";
}

function guardian(s, trips, choice, easy, detail) {
  const step = nextStep(s);
  const [where, tip] = specialties[s.here.id] || ["au refuge", "Vérifie ton équipement."];
  const suggestion = pause(s) || (choice?.site.kind === "loop" ? "Commence par une boucle autour de l’Hospice. Je te guide, même sans GPS."
    : !easy && choice?.advisory ? "Tu peux partir. Équipe-toi si possible avant de sortir."
    : !easy ? "Aucun trajet vérifié ne convient pour le moment."
    : choice.reason ? `Je te conseille plutôt de rejoindre ${easy.site.name}.`
    : s.journey.pin === choice.site.id ? `Tu peux rejoindre ${choice.site.name}.`
    : choice.route.supplies?.needMl > choice.route.supplies?.waterMl ? "Pense à prendre de l’eau pour l’aller et le retour."
    : `Je te propose ${choice.site.name}.`);
  const last = s.journey.last;
  const needParty = choice && minParty(choice) > s.status.size;
  const localLinks = needParty ? [] : [partners()];
  return `<div class="av-keeper">
    <div class="av-greeting">${art("gardien")}<div>
      <h3>${esc((s.here.meal ? "Bienvenue " : "Notes du gardien ") + where)}</h3>
      <p>${esc(suggestion)}</p></div></div>
    ${step ? note(step) : ""}
    ${note(daylight(s))}
    ${s.ambition ? actions(button("summit", (s.ambition.done ? "Sommet atteint · " : "Mon sommet · ") + s.ambition.name)) : ""}
    ${s.status.size > 1 ? note("Vous êtes " + s.status.size + " en cordée. Vérifiez le matériel de chacun.") : ""}
    ${trips.length ? `<label class="av-keeper-choice">Destination
      <select data-keeper-destination>${trips.map(({ site }) =>
        `<option value="${esc(site.id)}"${site === choice?.site ? " selected" : ""}>${esc(kinds[site.kind] || "Lieu")} · ${esc(site.name)}</option>`
      ).join("")}</select></label>` : ""}
    ${actions(button("board", "Expéditions"), button("passages", "Comparer les voies"))}
  </div>
  ${detail}
  <div class="av-local">
    <h4>Conseil du refuge</h4>
    <p>${esc(tip)}</p>
    ${localLinks.length ? actions(...localLinks) : ""}
    <h4>Progression</h4>
    ${note((last ? "Dernière sortie · " + num(last.ascentM) + " m de D+. " : "") + "Le D+ améliore ton aptitude en montée. Tes progrès s’appliquent après une nuit.")}
    ${actions(button("athlete", "Mes rangs"), button("animals", "Faune"))}
  </div>`;
}

export function expeditions(view, s, ui, command) {
  const advice = view === "advice";
  if (!s.here?.guarded || !s.offers)
    return note(advice ? "Rejoins un gardien pour en savoir plus." : "Ouvre le tableau dans un refuge gardé.");
  const trips = ui.trips || previewOffers(s, command);
  const open = trips.filter(item => !item.reason).sort((a, b) => a.route.seconds - b.route.seconds);
  const easy = open.find(item => item.site.kind !== "sommet") || open[0];
  const goals = challenges(s).map(site => ({ site }));
  const all = advice ? trips : [...trips, ...goals];
  const find = id => all.find(item => item.site.id === id);
  const selected = find(ui.quest);
  const loops = trips.filter(item => item.site.kind === "loop" && item.route && (!item.reason || item.advisory));
  const first = s.journey.achievements?.includes("3 km") ? null
    : loops.find(item => item.route.forecast?.badges.length) || loops[0];
  const practice = advice && s.here.id === "refuge:way/1190012180" && !s.journey.achievements?.includes("Premier sommet")
    && open.find(item => item.site.id === "sommet:node/1060153622");
  const choice = selected || find(s.journey.pin) || practice || first ||
    open.find(item => item.site.kind !== "loop" && item.site.kind !== "sommet") || easy || all[0];
  const pinned = find(s.journey.pin);
  const section = (title, items) => items.length
    ? `<h3>${title}</h3>${items.map(item => questRow(s, item, choice === item)).join("")}` : "";
  const objective = s.status.objective;
  const active = pinned ? section("Objectif actif", [pinned])
    : objective && objective.id === s.journey.pin ? `<h3>Objectif actif</h3><b>${esc(displaySite(objective).name)}</b>${note("Hors des itinéraires de ce refuge.")}` : "";
  const list = !advice && `<div class="av-quest-list" aria-label="Objectifs">
    ${active ? `<div class="av-pinned">${active}</div>` : ""}
    ${section("Expéditions", trips.filter(item => item !== pinned))}
    ${section("Défis", goals.filter(item => item !== pinned))}
    ${actions(button("passages", "Comparer les voies"), button("notices", "Annonces du refuge"))}
  </div>`;
  const detail = !choice ? `<div class="av-quest-detail">${note(advice ? "Aucune suggestion de trajet." : "Tous les objectifs sont terminés.")}</div>`
    : choice.site.goal ? challengeDetail(s, choice.site)
    : routeDetail(s, choice, advice, advice && choice.reason ? easy : null, ui.stock);
  return `<div class="av-quests" ${advice ? "data-guardian" : selected ? "data-chosen" : ""}>
    ${advice ? guardian(s, trips, choice, easy, detail) : list + detail}
  </div>`;
}

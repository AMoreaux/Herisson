import { esc } from "./course.js";
import { accessText, iceDistance, actionButton, actions, button, clock, conditionsSource, drop, drops, lampError, main, metres, note, num } from "./adventure-ui.js";
import { nextGoals } from "./adventure-feed.js";
import { art as productArt, daylightMargin, departureOutfit, optionalCrampons, routeKit, supplies, slotNames } from "./adventure-inventory.js";

const specialties = {
  "refuge:way/220270171": [
    "à la Rencluse",
    "Mange avant de dormir pour récupérer des glucides. Si le service chaud est fermé, la cuisine propose un petit-déjeuner froid.",
  ],
  "refuge:way/326817179": [
    "sur le versant du Portillon",
    "Vérifie les exigences de chaque glacier pour savoir si ta cordée peut passer.",
  ],
  "refuge:way/390374444": [
    "à Cap de Llauset",
    "Vérifie ta digestion pour éviter de manger trop tôt avant la marche.",
  ],
  "refuge:way/1190012180": [
    "à Vénasque",
    "Vérifie tes provisions pour la traversée, le service chaud peut être fermé à ton arrivée.",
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
function assessTrip(s, site, command) {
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
  if (access.partyAdvice || access.advice || access.gear?.risk) {
    reason = access.partyAdvice || access.advice || "Vérifie ton matériel avant de partir.";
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
  return `<span class="av-prize-if">Avec objectif${prize}</span>`;
}

export const ascentRule = "À la fin d’une nuit au refuge ou au bivouac, le défi repart à zéro, comme après les secours. En cas de sieste ou de réveil anticipé, tu gardes ton D+.";

export function challenges(s) {
  const list = [];
  if (!s.journey.animals?.some(a => a.id === "isard"))
    list.push({ id: "isard", name: "Observer un isard", prize: s.journey.rewards?.isard, goal: "Première observation" });
  if (!s.journey.ascentPaid)
    list.push({ id: "dplus1500", name: "Cumuler 1 500 m de D+", prize: s.journey.rewards?.ascent, goal: "En une seule étape" });
  return list;
}

// Rank the entire outing, including the return. The bonus only covers the outward leg.
function difficulty(route) {
  const effort = route.metres + 10 * route.up;
  const grade = Number(route.forecast?.grade?.slice(1)) || 0;
  const rank = Math.max(effort >= 15000 ? 3 : effort >= 10000 ? 2 : effort >= 5000 ? 1 : 0,
    grade >= 4 ? 3 : grade >= 3 || route.access.gear?.axe || route.access.axe ? 2 :
    route.access.crampons || (route.access.gear?.crampons && !route.access.gear.optional) ? 1 : 0);
  return { rank, effort, label: ["Facile", "Modéré", "Sportif", "Exigeant"][rank] };
}

function requirements(s, item) {
  const { route, site, reason, afterDark } = item;
  const gate = route?.access || site.access;
  const group = minParty(item);
  const checks = [];
  const closed = gate?.closed || site.access?.closed;
  const atHut = s.here?.guarded && s.status.room && !held(s) && !s.status.waiting;
  const kit = gate && !closed
    ? routeKit({ ...gate, minimum: group }, route?.seconds, afterDark ? 0 : s.daylightS, s.pack, "Matériel conseillé", checks, atHut) : "";
  const plan = route?.supplies;
  const needs = [];
  if (plan?.needMl > plan?.waterMl) needs.push(num(plan.needMl - plan.waterMl) + " ml d’eau");
  if (plan?.needG > plan?.carbsG) needs.push(num(plan.needG - plan.carbsG) + " g de glucides");
  const short = !!(checks.length || needs.length || plan?.mixMl > plan?.waterMl);
  const blocked = !route || closed || (reason && !item.advisory);
  const hint = !route ? "Non vérifié" : closed ? "Voie fermée" : group > s.status.size ? "Cordée requise"
    : gate.firstBlock ? "Passage bloqué" : checks.length ? "Matériel à compléter"
    : short ? "Sac incomplet" : reason || !plan ? "À vérifier" : "Sac prêt";
  return { checks, needs, kit, short, hint, priority: blocked ? 2 : short || reason || !plan ? 1 : 0 };
}

// Compute each player's own estimate at the refuge. Only the goal id is
// exchanged. The contents of the pack stay local.
export function groupBriefing(s, id, command) {
  const challenge = challenges(s).find(site => site.id === id);
  if (challenge) return { name: challenge.name, summary: id === "dplus1500" ? ascentRule : challenge.goal };
  const site = s.offers?.find(site => site.id === id && site.kind !== "loop");
  if (!site) return null;
  const item = assessTrip(s, site, command);
  const { route } = item;
  const { checks, hint, needs } = requirements(s, item);
  const plan = route?.supplies;
  if (plan?.mixMl > plan?.waterMl) needs.push("eau pour la dilution");
  if (checks.length) needs.push(...checks);
  return {
    name: item.site.name,
    summary: route ? tripLabel(site, route) + " · " + stats(route) : hint,
    difficulty: route && [difficulty(route).label, route.forecast?.grade].filter(Boolean).join(" · "),
    need: needs.length ? "Il te manque " + needs.join(", ") : "",
    warning: item.reason || (hint !== "Sac prêt" && !needs.length ? hint : ""),
    pack: !!route && !route.access.closed && !site.access?.closed,
  };
}

// Reuse the same checks for the list, the briefing and the departure action.
export function previewOffers(s, command) {
  return (s.offers || []).map(site => {
    const item = assessTrip(s, site, command);
    return { ...item, readiness: requirements(s, item), difficulty: item.route && difficulty(item.route) };
  });
}

function sortedTrips(s, trips, order) {
  const score = item => {
    if (!item.route) return Infinity;
    if (order === "duration") return item.route.seconds;
    if (order === "reward") return -trackedTotal(s, item.site, item.route);
    if (order === "difficulty") return item.difficulty.rank;
    return item.readiness.priority;
  };
  return [...trips].sort((a, b) => score(a) - score(b) ||
    (order === "difficulty" ? a.difficulty?.effort - b.difficulty?.effort : 0) ||
    a.route?.seconds - b.route?.seconds);
}

function questRow(s, item, selected) {
  const { site, route, readiness } = item;
  const hint = route && readiness ? `<span class="av-route-rank">
    <span>${item.difficulty.label}</span><strong data-priority="${readiness.priority}">${readiness.hint}</strong>
  </span>` : "";
  const up = Math.floor(s.ascent || 0);
  const summary = site.id === "dplus1500"
    ? `<progress aria-label="Dénivelé de l’étape" max="1500" value="${up}"></progress>${num(up)} / 1 500 m D+`
    : site.goal || (route?.forecast?.round ? "A/R · " : "") + stats(route);

  return `<button class="av-quest-row" data-av="quest" data-id="${esc(site.id)}" ${selected ? 'aria-current="true"' : ""}>
    ${art(site.kind || site.id)}
    <span><b>${esc(site.name)}</b><small>${summary}</small>
      ${hint}</span>
    ${questReward(s, site, route)}<span aria-hidden="true">›</span>
  </button>`;
}

function pin(s, site) {
  const active = s.journey.pin === site.id;
  if (!active && !s.here?.guarded) return "";
  if (s.preparingGoal === site.id) return button("group-return", "Voir le groupe");
  if (s.canPropose && !s.journey.pin && !held(s) && site.kind !== "loop")
    return button("pin", "En solo", site.id) + button("group-quest", "En groupe", site.id);
  const style = site.goal && !active ? 'class="av-primary"' : "";
  return button("pin", active ? "Abandonner l’expédition" : s.journey.pin ? "Remplacer l’objectif" : site.goal ? "Accepter le défi" : "Accepter sans partir",
    active ? "" : site.id, held(s) ? "disabled" : style);
}

function expeditionHint(s, site) {
  if (site.kind === "loop") return "";
  const recording = s.status.recording;
  if (s.journey.pin === site.id) {
    return note(recording
      ? "L’expédition continue si tu termines la sortie."
      : "Expédition en cours. Aucune sortie active.");
  }
  if (!s.here?.guarded) return "";
  if (s.preparingGoal === site.id) return note("Le groupe prépare cette expédition au refuge.");
  if (s.canPropose && !s.journey.pin && !held(s))
    return note("Démarrer en solo ou préparer le départ en groupe.");
  if (!recording) return note("Accepter lance aussi l’enregistrement de la sortie.");
  return note(recording.paused
    ? "Enregistrement en pause."
    : "Enregistrement en cours · Chrono conservé.");
}

function partners(destination = "") {
  return globalThis.navigator?.onLine === false
    ? note("Annonces indisponibles hors ligne.")
    : button("notices", "Trouver une cordée", destination);
}

function questTitle(s, site, label, route) {
  return `<div class="av-quest-title">${art(site.kind || site.id)}<div>
    <h3>${esc(site.name)}</h3><span>${esc(label)}</span></div>${questReward(s, site, route)}</div>`;
}

const isardHint = "Cherche l’isard dans les éboulis et garde-le en vue depuis le sol.";

function siteAltitude(site) {
  if (!site.alt || site.name === "Pointe " + Math.round(site.alt)) return "";
  return (site.estimated ? "≈ " : "") + num(site.alt) + " m";
}

function siteSummary(site) {
  const alt = siteAltitude(site);
  return [kinds[site.kind] || "Objectif", alt].filter(Boolean).join(" · ");
}

// The compass can target a nearby refuge door even with no active expedition.
export function trackedExpedition({ journey, status }) {
  const target = status?.objective;
  return journey.pin && target?.id === journey.pin ? target.name : "";
}

function ascentProgress(climbed) {
  return "D+ " + num(Math.floor(climbed)) + " / 1 500 m";
}

export function ascentLeft(climbed) {
  return "Encore " + num(Math.max(0, 1500 - Math.floor(climbed))) + " m D+";
}

export function ascentAtRisk({ quest, climbed } = {}) {
  return quest === "dplus1500" && climbed > 0 && climbed < 1500 ? ascentProgress(climbed) : "";
}

// Automatic badges have no explicit selection. Give them a confirmation once
// halfway on each requirement, while a pinned goal counts from the first metre.
export function sleepImpact({ status, journey, distance = 0, ascent = 0 }) {
  const lines = [ascentAtRisk(status)].filter(Boolean);
  for (const goal of journey.stageGoals || []) {
    const { distanceM = 0, ascentM = 0, z2S = 0 } = goal;
    const streak = status.z2S || 0;
    if (distance < distanceM / 2 || ascent < ascentM / 2 || streak < z2S / 2) continue;
    const progress = [];
    if (distanceM) progress.push(num(Math.floor(distance / 10) / 100, 2) + " / " + num(distanceM / 1000) + " km");
    if (ascentM) progress.push("D+ " + num(Math.floor(ascent)) + " / " + num(ascentM) + " m");
    if (z2S) progress.push(num(Math.floor(streak / 60)) + " / " + num(z2S / 60) + " min en Z2 continue");
    if (progress.length) lines.push(progress.join(" et ") + (goal.maxZone ? " sans dépasser Z" + goal.maxZone : ""));
  }
  if (!lines.length) return null;
  return {
    title: "Dormir et repartir à zéro ?",
    lines,
    hint: "Une nuit complète termine l’étape et remet ces compteurs à zéro. Tes totaux restent acquis. " +
      "Un réveil anticipé conserve la distance et le D+ de l’étape, comme une sieste." +
      (status.z2S && status.z2TargetS ? " Elle interrompt la série en Z2." : ""),
    confirm: "Dormir quand même",
  };
}

export function objectiveImpact(s, id, group) {
  const { pin, expeditionProgress: progress } = s.journey;
  if (!pin || pin === id) return null;
  const lines = [];
  if (pin === "dplus1500") {
    lines.push("Tu gardes ton D+ de l’étape. Pour gagner la prime, le défi doit être actif au passage des 1 500 m.");
  } else if (pin === "isard") {
    lines.push("Pour gagner la prime, le défi doit être actif à ta première observation d’un isard.");
  } else {
    const name = trackedExpedition(s);
    if (progress && (progress.distanceM > 0 || progress.ascentM > 0)) {
      lines.push("Depuis le départ de l’expédition · " + metres(progress.distanceM) + " · D+ " + num(Math.floor(progress.ascentM)) + " m");
    }
    lines.push("Le calcul de la prime" + (name ? " pour « " + name + " »" : "") + " repartira de zéro. Tes totaux restent acquis.");
  }
  if (group) lines.push(group);
  return { title: id ? "Remplacer l’objectif ?" : "Abandonner l’objectif ?", lines, confirm: id ? "Remplacer" : "Abandonner" };
}

export function expeditionProgress(j) {
  if (!j.quest && j.traverse) return "Étape " + (j.planStep + 1) + "/" + j.traverse.total + " · " + j.traverse.next;
  if (j.quest === "isard") return "Observer un isard";
  if (j.quest === "dplus1500") return ascentProgress(j.climbed);
  if (!j.quest || j.objective?.id !== j.quest) return "";
  return j.guidedQuest || j.suspendedQuest ? siteSummary(j.objective)
    : j.objective.name + " · " + metres(j.objective.distance) + " à vol d’oiseau";
}

// Fetch the briefing only on opening. Distance and ascent come from the live HUD.
export function expeditionCard(s, command) {
  const id = s.journey.pin;
  const challenge = challenges(s).find(site => site.id === id);
  const target = s.status.objective;
  if (!challenge && (!id || target?.id !== id)) return "";
  const { site, route } = challenge ? { site: challenge } : assessTrip(s, target, command);
  const ascent = id === "dplus1500";
  const hint = id === "isard" ? isardHint : ascent ? ascentRule
    : siteSummary(site);
  const prize = reward(s, site, route);
  const label = challenge ? "Récompense" : route?.forecast?.expedition ? "Gain estimé" : "Hors prime";
  return `<div class="av-brief">
    ${art(site.kind || id)}
    <div>
      <div class="av-gain">${prize ? label + prize : "Récompense déjà reçue"}</div>
      <span class="av-brief-hint">${esc(hint)}</span>
      ${ascent ? '<progress aria-label="Dénivelé cumulé" max="1500"></progress>' : ""}
    </div>
  </div>
  <div class="av-quest-actions">
    <button data-action="more">${id === "isard" ? "Voir la faune" : ascent ? "Compétences" : "Voir le trajet"}</button>
    <button data-action="abandon" aria-label="Abandonner l’expédition">Abandonner</button>
  </div>
  <p class="av-hold" role="status" hidden></p>
  <p class="av-group-warning" role="status" hidden></p>
  <div class="av-quest-actions" hidden>
    <button data-action="cancel">Annuler</button>
    <button data-action="confirm">Confirmer l’abandon</button>
  </div>`;
}

function challengeDetail(s, site) {
  const isard = site.id === "isard";
  const up = Math.floor(s.ascent || 0);
  const active = s.journey.pin === site.id;
  const message = isard
    ? isardHint
    : up >= 1500 ? "Seuil déjà franchi. Relève ce défi après une nuit complète."
    : ascentRule;
  return `<div class="av-quest-detail" tabindex="-1">
    ${questTitle(s, site, active ? "Défi suivi" : "Défi")}
    <p>${message}</p>
    ${isard ? "" : `<progress aria-label="Dénivelé positif" max="1500" value="${up}"></progress><p>${num(up)} / 1 500 m D+</p>`}
    ${active ? "" : note(isard
      ? `${drops(s.journey.rewards.animal)} pour l’observation, ${num(site.prize)} si tu suis ce défi.`
      : `Suis ce défi avant de franchir le seuil pour gagner ${drops(site.prize)}.`)}
    ${held(s) ? note(pause(s)) : expeditionHint(s, site)}
    ${actions(pin(s, site), button(isard ? "animals" : "athlete", isard ? "Voir la faune" : "Compétences"))}
  </div>`;
}

function daylight(s) {
  if (!Number.isFinite(s.daylightS)) return "Heure du coucher du soleil indisponible.";
  return s.daylightS > 0 ? "Temps de jour restant · " + clock(s.daylightS) : "Il fait nuit.";
}

const tired = s => Math.max(...Object.values(s.fatigue || {})) > 0.6;

function pause(s) {
  if (s.status.waiting) return "Attends que la cordée soit de nouveau réunie avant de partir.";
  if (s.status.rest) return "Repos en cours. Tu pourras repartir au réveil.";
  if (s.status.busy) return "Action en cours. Attends la fin pour repartir.";
  if (s.status.incident) return "Règle l’imprévu avant de repartir.";
  return tired(s) ? "Repose-toi avant de repartir pour récupérer de la fatigue accumulée." : "";
}

function water(s) {
  const bottles = s.pack.items.filter(i => i.kind === "bottle");
  if (!bottles.some(i => i.qty)) return bottles.some(i => i.reserve)
    ? "Ta flasque est dans le coffre." : "Prends une flasque pour boire en chemin.";
  return s.pack.waterMl ? "Vérifie ta réserve d’eau pour couvrir le retour." : "Remplis ta flasque pour pouvoir boire en chemin.";
}

function gps(s, item) {
  if (s.status.room) return main("gps", "Sortir et suivre l’itinéraire", item.site.id);
  return s.status.gps === false ? "" : main("gps", "Lancer le GPS", item.site.id);
}

function firstLoopAdvice(pack) {
  const worn = id => pack.items.some(item => item.id === id && item.slot === "worn");
  const tip = worn("kiprun-run-100-vent-h") && worn("ceinture-trail-2")
    ? note("S’il fait chaud, range ton coupe-vent dans ta ceinture pour éviter de surchauffer.") : "";
  return `<p><b>Premier kilomètre</b> · Le sentier passe par le parking et revient à la porte du refuge.
    Termine la boucle pour débloquer de nouveaux équipements à retirer au refuge.</p>${tip}`;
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
function routeSketch(route) {
  const f = route.forecast;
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
  const x = m => 5 + 230 * Math.min(1, Math.max(0, m / route.metres));
  const labels = [];
  const legend = (color, text) => labels.push(`<span style="--key:${color}">${esc(text)}</span>`);
  let marks = "";
  const areas = f.terrain || [];
  const sections = [null, ["#ffcb71", "Technique"], ["#f69472", "Crampons"], ["#ea90ca", "Crampons + piolet"]];
  const seen = new Set();
  for (let i = 0; i < areas.length; i++) {
    const code = areas[i];
    if (!sections[code]) continue;
    const start = i;
    while (areas[i + 1] === code) i++;
    const [color, label] = sections[code];
    const from = start / areas.length;
    marks += `<rect x="${5 + 230 * from}" y="69" width="${Math.max(2, 230 * (i + 1 - start) / areas.length)}" height="5" fill="${color}"/>`;
    if (!seen.has(code)) legend(color, label + " dès " + metres(route.metres * from));
    seen.add(code);
  }
  if (Number.isFinite(f.nightAtM)) {
    const at = x(f.nightAtM);
    marks += `<path d="M${at} 3V67" stroke="#c6a9ff" stroke-width="2" stroke-dasharray="4 3"/>`;
    legend("#c6a9ff", f.nightAtM ? "Nuit vers " + metres(f.nightAtM) : "Départ de nuit");
  }
  const springs = f.springs || [];
  for (const w of springs) {
    const at = x(w.atM);
    marks += `<path d="M${at} 6l4 6-4 4-4-4Z" fill="#6ef3e1" stroke="#102434"><title>${esc(w.name)} · ${metres(w.atM)}</title></path>`;
  }
  for (const filtered of [false, true]) {
    const group = springs.filter(w => !w.potable === filtered);
    if (!group.length) continue;
    const distances = group.slice(0, 3).map(w => metres(w.atM)).join(", ");
    legend("#6ef3e1", (filtered ? "Eau à filtrer" : "Eau") + " · " + distances + (group.length > 3 ? "…" : ""));
  }
  const block = route.access.firstBlock;
  if (block && Number.isFinite(block.atM)) {
    marks += `<path d="M${x(block.atM)} 3V67" stroke="#ff827c" stroke-width="2"/>`;
    legend("#ff827c", "Passage bloqué");
  }
  return `<div class="av-route-sketch">
    <figure><svg role="img" aria-label="Tracé, nord en haut" viewBox="0 0 108 80">
      <polyline points="${line(map.slice(0, target + 1))}"/>
      ${dot(map[target], "#ff9957")}${dot(map[0], "#89e0cc")}
    </svg><figcaption>Tracé · N ↑</figcaption></figure>
    <figure><svg role="img" aria-label="Profil altimétrique" viewBox="0 0 240 80" preserveAspectRatio="none">
      <polygon fill="#73d4f42b" points="5,74 ${line(profile)} 235,74"/>
      <polyline points="${line(profile.slice(0, target + 1))}"/>
      ${f.round ? `<polyline class="av-return-leg" points="${line(profile.slice(target))}"/>` : ""}
      ${marks}
      ${dot(profile[0], "#89e0cc")}${dot(profile[target], "#ff9957")}
    </svg><figcaption>${f.round ? '<span class="av-legs"><b>Aller</b><b>Retour</b></span>' : ""}Altitude · ${num(low)} à ${num(high)} m</figcaption></figure>
    ${labels.length ? `<div class="av-profile-key">${labels.join("")}</div>` : ""}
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
    ${f.plan ? `<section><h4>Optimiser mon équipement</h4>
      ${note("Avec tes affaires et le coffre, sans achat. Vérifie le remplissage des flasques.")}
      <ul>${f.plan.changes.map(i => `<li>${esc(i.name)}${i.qty > 1 ? " ×" + i.qty : ""} · ${slotNames[i.slot]}</li>`).join("")}</ul>
      ${actions(button("equip-plan", "Appliquer et recalculer", site.id, held(s) ? "disabled" : 'class="av-primary"'))}
    </section>` : ""}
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

function provisionsFor(s, stock, kind, slot, gear) {
  function compatible(i) {
    if (!gear) return true;
    if (gear.compatibleTools) return gear.compatibleTools.includes(i.id);
    return gear.items?.find(item => item.id === i.id)?.compatible === true;
  }
  const choices = [];
  for (const i of stock.items.filter(i => i.kind === kind)) {
    if (!compatible(i)) continue;
    if (slot && i.qty && i.slot === slot) return "";
    if (slot && !i.qty && !i.reserve) continue;
    const move = i.moves?.find(m => !m.error && m.slot !== "reserve" &&
      (slot ? m.slot === slot : i.reserve && (!i.qty || m.slot === i.slot)));
    if (move) choices.push(quickItem(i, "move", slot ? "Équiper" : "Prendre", move.slot));
  }
  if (!choices.length) {
    for (const i of stock.shop || []) {
      if (i.kind !== kind || !compatible(i) || !i.available || i.owned || i.seller || i.replace || i.unlocked === false ||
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
    (gate.crampons || gate.gear?.crampons) && provisionsFor(s, stock, "crampons", "worn", gate.gear),
    (gate.axe || gate.gear?.axe) && provisionsFor(s, stock, "axe", "hand", gate.gear),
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

function checklist(item, s, group) {
  const plan = item.route.supplies;
  const { needs, checks } = item.readiness;
  const dilute = plan?.mixMl > plan?.waterMl;
  const party = group > s.status.size;
  const outfit = s.pack?.items && departureOutfit(s.pack.items);
  const missing = outfit?.missing.length;
  const warn = needs.length || dilute || item.reason || checks.length || missing;
  const thermal = item.route.forecast;
  const exposure = [thermal?.cold && "Froid", thermal?.hot && "Chaleur"].filter(Boolean).join(" et ");
  if (!plan && !warn && !exposure && group <= 1) return "";
  return `<section class="av-ready${warn ? " av-attention" : ""}" role="status">
    <strong>${party ? "Cordée incomplète · " + s.status.size + " / " + group : item.reason && !item.advisory ? "Passage à vérifier" :
      needs.length ? "Sac incomplet" : dilute || item.reason || checks.length ? "À vérifier" : plan ? "Provisions suffisantes" : "Préparation"}</strong>
    ${needs.length ? "<span>Manque " + needs.join(" et ") + "</span>" : ""}
    ${dilute ? "<span>Dilution · prévoir " + num(plan.mixMl) + " ml d’eau</span>" : ""}
    ${checks.length ? "<span>Matériel · " + esc(checks.join(", ")) + "</span>" : ""}
    ${missing ? "<span>À enfiler · " + outfit.missing.join(", ") + "</span>" : ""}
    ${exposure ? "<span>Exposition · " + exposure + "</span>" : ""}
    ${group > 1 && !party ? "<span>Cordée · " + s.status.size + " sur " + group + " minimum</span>" : ""}
    ${item.reason ? "<span>" + esc(item.reason) + "</span>" : ""}
    ${missing ? button("check-outfit", "Vérifier ma tenue") : ""}
  </section>`;
}

function gpsLabel(s, site, partial) {
  if (partial) return "GPS jusqu’au passage";
  return site.kind !== "loop" && !s.journey.pin ? "GPS seul" : "Partir quand même";
}

// A lamp that's already worn can be switched on without leaving the itinerary.
function loopLight({ pack }, { route, afterDark }) {
  const mode = route.access.light || (afterDark ? 1 : 0);
  if (!mode || pack.light >= mode) return {};
  const lamp = pack.items.find(i => i.kind === "lamp" && i.qty && i.slot === "worn");
  if (!lamp) return {};
  const label = "Régler la frontale · " + (mode === 1 ? "Éco" : "Standard");
  const reason = lampError(pack, lamp, mode);
  const control = actionButton("light", label, lamp.id, `data-mode="${mode}"${reason ? "" : ' class="av-primary"'}`, reason);
  // Keep the pack shortcut in the footer when the lamp needs attention.
  return reason ? { blockedLight: control } : { light: control };
}

function launch(s, site, primary, secondary, canLeave) {
  const actions = `<div class="av-launch">${primary}${secondary}</div>`;
  if (!canLeave || site.kind !== "loop") return actions;
  const recording = s.status.recording;
  const paused = recording?.paused;
  if (recording && !paused) return note("Enregistrement en cours") + actions;
  const choices = button("gps", paused ? "Suivre et reprendre" : "Suivre et enregistrer", site.id,
    `class="av-primary" data-record="${paused ? "resume" : "start"}"`) +
    button("gps", paused ? "Suivre en gardant la pause" : "Suivre seulement", site.id);
  if (!secondary) return `<div class="av-launch">${choices}</div>`;
  return `<div class="av-launch">${primary}${button("loop-override", "Partir quand même", site.id)}</div>
    <div hidden data-override>${note("Départ malgré l’avertissement")}<div class="av-launch">${choices}</div></div>`;
}

function departure(s, item, editing, short, light) {
  const { site, route, reason, advisory } = item;
  const blocked = reason && !advisory;
  const partial = blocked && route.access.firstBlock;
  const party = minParty(item) > s.status.size;
  const other = s.journey.pin && s.journey.pin !== site.id;
  const activate = s.here?.guarded && !blocked && site.kind !== "loop" && s.journey.pin !== site.id && !site.paidToday;
  let primary, secondary = "";
  if (editing) {
    primary = s.preparingGoal === site.id ? main("group-return", "Retour au groupe", site.id)
      : main("quest-ready", "Retour à l’expédition", site.id);
  } else if (s.preparingGoal === site.id) {
    primary = main("quest-pack", "Préparer mon sac", site.id);
  } else if (party || short || blocked) {
    primary = party ? partners(site.id) : light || main("quest-pack", "Préparer mon sac", site.id);
    secondary = button("gps", gpsLabel(s, site, partial), site.id);
  } else if (activate && s.canPropose) {
    primary = button("gps", "GPS seul", site.id);
  } else if (activate) {
    primary = main("quest-start", other ? "Remplacer et partir" : "Accepter et partir", site.id);
    secondary = button("gps", other ? "Partir sans changer" : "GPS seul", site.id);
  } else primary = gps(s, item);
  const hint = editing || partial ? "" :
    short && activate ? (other ? "Départ avec l’objectif actuel" : "Départ sans objectif") :
    other && activate ? "Une autre quête est active" : "";
  const canLeave = !editing && s.preparingGoal !== site.id;
  return `<div class="av-depart">${hint ? note(hint) : ""}${launch(s, site, primary, secondary, canLeave)}</div>`;
}

function routeDetail(s, item, advice, alternative, stock) {
  const { site, route, reason, afterDark } = item;
  const loop = site.kind === "loop";
  const gate = route?.access || site.access;
  const group = minParty(item);
  const active = s.journey.pin === site.id;
  const stop = pause(s);
  const canStart = !held(s) && !s.status.waiting && route && !gate.closed && !site.access?.closed;
  const { kit, short } = item.readiness;
  const altitude = siteAltitude(site);
  const label = [kinds[site.kind], altitude, item.difficulty?.label, route?.forecast?.grade, active && "Objectif actif"].filter(Boolean).join(" · ");
  const fallback = advice && alternative && !stop ? `<section class="av-fallback">
    <strong>Autre trajet possible maintenant</strong>
    <p>${esc(alternative.site.name)} · ${stats(alternative.route)}</p>
    ${alternative.route.access.gear?.optional ? note(optionalCrampons(alternative.route.access.gear)) : ""}
    ${actions(button("quest", "Voir le trajet", alternative.site.id), gps(s, alternative))}
  </section>` : "";
  const prepare = s.status.room && canStart ? preparation(route.supplies, s.pack) : {};
  const atHut = s.status.room && canStart;
  const editing = atHut && stock;
  const free = canStart && (!reason || item.advisory) && !(advice && stop);
  const approach = canStart && reason && !item.advisory && !advice;
  const resting = s.status.room && tired(s) && !held(s) && !s.status.waiting;
  const suggest = s.status.room && !advice && !held(s) && !s.status.waiting && !editing &&
    (!canStart || (approach && !short && group <= s.status.size));
  const { light = "", blockedLight = "" } = atHut && loop ? loopLight(s, item) : {};
  const packInFooter = !light && !resting && !suggest && (free || approach) && group <= s.status.size && (short || approach);
  let footer = "";
  if (suggest || (resting && !editing && group <= s.status.size)) {
    const primary = suggest ? (alternative ? main("quest", "Voir " + alternative.site.name, alternative.site.id)
      : main("passages", "Comparer les voies")) : main("bench", "Se reposer");
    const secondary = canStart && !advice ? button("gps", gpsLabel(s, site, gate.firstBlock), site.id) : "";
    footer = `<div class="av-depart">${launch(s, site, primary, secondary, !!secondary)}</div>`;
  } else if (atHut && (free || approach || editing)) footer = departure(s, item, editing, short, light);
  else if (free) footer = gps(s, item);
  else if (approach && s.status.gps !== false)
    footer = button("gps", gpsLabel(s, site, gate.firstBlock), site.id);
  const scope = route?.forecast?.round ? "Provisions aller-retour" : loop ? "Provisions pour la boucle" : undefined;
  const milestones = nextGoals(s.journey).filter(g => g.badge && g.remaining <= (g.axis ? route?.up : route?.metres));
  const heading = `<div class="av-quest-detail" tabindex="-1" data-target="${esc(site.id)}">
    ${questTitle(s, site, label, route)}
    ${route ? `<p class="av-path-stats"><span>${tripLabel(site, route)}</span> <b>${stats(route)}</b></p>` : ""}
    ${route && (!reason || item.advisory) ? daylightMargin(route.seconds, s.daylightS) : ""}
    ${atHut && !editing && s.status.gps === false ? note("Le gardien fournit le guidage au départ du refuge, même sans GPS.") : ""}
    ${!advice && !editing && s.here?.guarded && ["sommet", "col", "refuge"].includes(site.kind) ? button("quest-scores", "Records", site.id) : ""}
    ${route?.forecast?.round ? note("Guidage à l’aller uniquement") : ""}
    ${stop && !advice ? note(stop) : ""}
    ${atHut && !editing ? checklist(item, s, group) : reason ? `<p class="av-warning">${esc(reason)}</p>` : ""}
    ${blockedLight}
    `;
  const gearLinks = `<div class="av-gear-links">${button("pack", "Équipement")}${button("autonomy", "Mon itinéraire")}</div>`;
  if (editing) return `${heading}
    <div class="av-loadout"><b>Sac · ${num(stock.massG)} g</b><span>${num(stock.usedMl)} / ${num(stock.capacityMl)} ml</span></div>
    ${route.forecast ? note("Fatigue prévue · " + finalFatigue(route.forecast)) : ""}
    ${supplies(route.supplies, scope)}
    ${light}${packing(s, stock, item, prepare)}${kit}
    ${forecast(s, site, route.forecast)}
    ${gearLinks}${footer}</div>`;
  return `${heading}
    ${atHut && !packInFooter && s.preparingGoal !== site.id ? button("quest-pack", "Préparer mon sac", site.id) : ""}
    ${expeditionHint(s, site)}
    ${markers(s, site)}
    ${route ? routeSketch(route) : ""}
    ${atHut && !loop && group <= s.status.size && !advice && !s.preparingGoal
      ? '<section class="av-find-party"><h4>Rencontres au refuge</h4>' + actions(partners(site.id)) + '</section>' : ""}
    ${fallback}
    ${group > s.status.size && !held(s) && (!atHut || !approach) ? actions(partners(site.id)) : ""}
    ${site.kind === "sommet" && trackedTotal(s, site, route) >= 5
      ? note("Retour autonome · +" + drops(Math.floor(trackedTotal(s, site, route) / 5)) + " estimées en entrant dans un refuge sans secours après ce sommet.") : ""}
    ${site.paidToday ? note("Récompense déjà reçue aujourd’hui. Nouvelle prime demain dans le jeu.")
      : route?.forecast?.expedition ? note(`${route.forecast.expedition.level} · prime estimée de ${drops(route.forecast.expedition.bonus)} incluse dans le total. ${active ? "Objectif actif." : "Prime sur objectif actif."}`)
      : !site.visited && site.prize < trackedTotal(s, site, route) && !active
      ? note(`${drops(site.prize)} à l’arrivée, ${num(trackedTotal(s, site, route))} au total si tu en fais ton objectif.`) : ""}
    ${site.id === "hospice-loop" ? firstLoopAdvice(s.pack) : ""}
    ${milestones.length ? `<div class="av-loot"><b>Paliers sur le trajet</b>${milestones.map(g => `<span>${esc(g.title)}</span>`).join("")}</div>` : ""}
    ${route?.forecast?.badges.length ? `<div class="av-loot"><b>Succès possibles</b>${route.forecast.badges.map(b => `<span>${esc(b)}</span>`).join("")}</div>` : ""}
    ${forecast(s, site, route?.forecast)}
    ${!s.status.room && s.status.gps === false && !site.visited && !site.goal ? note("La boussole indique le cap vers ton objectif. Équipe un GPS pour lancer le guidage.") : ""}
    ${gate?.passage && !gate.firstBlock && reason !== accessText(gate) ? note(accessText(gate)) : ""}
    ${kit}
    ${iceDistance(gate)}
    ${advice && !route?.supplies ? note(water(s)) : ""}
    ${supplies(route?.supplies, scope, prepare)}
    ${!atHut || s.journey.pin ? gearLinks : ""}
    <div class="av-quest-source">${s.weather ? note(s.weather) : ""}${s.weather && ["missing", "adventure"].includes(gate?.weatherState) ? "" : conditionsSource(gate, true)}</div>
    ${footer}
  </div>`;
}

function nextStep(s) {
  const has = badge => s.journey.achievements?.includes(badge);
  if (s.here.id === "refuge:way/63820853")
    return !has("1 km") ? "Fais la boucle de l’Hospice pour débloquer la polaire et le sac de trail."
      : !has("3 km") ? "Parcours la boucle des prairies pour progresser vers les crampons et la veste de pluie."
      : !has("Premier sommet") ? "Rejoins Vénasque pour préparer ton premier sommet. En cas de neige ou de verglas, tu peux récupérer des crampons gratuitement au refuge." : "";
  if (!["refuge:way/1190012180", "refuge:way/220270171"].includes(s.here.id) || has("Premier 3 000")) return "";
  if (!has("Premier sommet"))
    return "Pour préparer l’Aneto, vise un premier sommet comme le pic de Sauvegarde depuis Vénasque. Tu débloqueras la corde, le baudrier et le piolet Ride.";
  return "Avant l’Aneto, pense à retirer corde, baudrier et piolet au refuge. Prévois un repas et une nuit à la Rencluse, puis forme ta cordée.";
}

function climbingLoan(reserved) {
  return `<section class="av-school">
    <h4>Initiation à l’escalade · ${reserved ? "Kit réservé" : "Prêt gratuit"}</h4>
    <p>Sur la carte, cherche <strong>Le Rocher de la prairie</strong> sur la Boucle de l’Hospice pour ta première longueur, ou <strong>Le Mur école</strong> près de La Besurta pour découvrir le relais.</p>
    <p>Le matériel t’attend au pied de ces deux voies pour la montée et le rappel. Libère tes deux mains. La réservation prend fin au prochain refuge ou en cas de secours.</p>
    ${button("school-kit", reserved ? "Annuler la réservation" : "Emprunter le kit gratuitement")}
  </section>`;
}

function guardian(s, trips, choice, easy, detail, editing) {
  const step = nextStep(s);
  const [where, tip] = specialties[s.here.id] || ["au refuge", "Vérifie ton équipement pour éviter un demi-tour en chemin."];
  const stop = pause(s);
  const shortage = !stop && choice?.readiness.needs.length && (!choice.reason || choice.advisory);
  const suggestion = stop || (shortage ? `Il te manque ${choice.readiness.needs.join(" et ")} pour ce trajet.`
    : choice?.site.kind === "loop" ? "Commence par une boucle autour de l’Hospice. Je te guide, même sans GPS."
    : !easy && choice?.advisory ? "Tu peux partir. Équipe-toi si possible avant de sortir."
    : !easy ? "Aucun trajet vérifié ne convient pour le moment."
    : choice.reason ? `Rejoins plutôt ${easy.site.name} pour éviter la difficulté signalée.`
    : s.journey.pin === choice.site.id ? `Tu peux rejoindre ${choice.site.name}.`
    : `Je te propose ${choice.site.name}.`);
  const last = s.journey.lastStage ?? (s.journey.last?.restOnly ? null : s.journey.last);
  const needParty = choice && minParty(choice) > s.status.size;
  const localLinks = needParty ? [] : [partners(choice?.site.id)];
  return `<div class="av-keeper">
    <div class="av-greeting">${art("gardien")}<div>
      <h3>${esc((s.here.meal ? "Bienvenue " : "Notes du gardien ") + where)}</h3>
      <p>${esc(suggestion)}</p></div></div>
    ${shortage && s.status.room && !editing ? actions(button("quest-pack", "Compléter les provisions", choice.site.id)) : ""}
    ${step && !shortage ? note(step) : ""}
    ${note(daylight(s))}
    ${s.ambition ? actions(button("summit", (s.ambition.done ? "Sommet atteint · " : "Mon sommet · ") + s.ambition.name)) : ""}
    ${s.status.size > 1 ? note("Vérifiez le matériel de chacun pour que toute la cordée puisse passer.") : ""}
    ${trips.length ? `<label class="av-keeper-choice">Destination
      <select data-keeper-destination>${trips.map(({ site }) =>
        `<option value="${esc(site.id)}"${site === choice?.site ? " selected" : ""}>${esc(kinds[site.kind] || "Lieu")} · ${esc(site.name)}</option>`
      ).join("")}</select></label>` : ""}
    ${actions(button("board", "Expéditions"), button("passages", "Comparer les voies"))}
    ${choice?.route && s.status.room && !editing && !held(s) ? actions(button("plan-night", "Préparer le lendemain", choice.site.id)) : ""}
  </div>
  ${detail}
  <div class="av-local">
    <h4>Conseil du refuge</h4>
    <p>${esc(tip)}</p>
    ${localLinks.length ? actions(...localLinks) : ""}
    ${s.here.guarded ? climbingLoan(s.journey.schoolKit) : ""}
    ${s.here.guarded && !s.store ? `<section class="av-school">
      <h4>École de montagne · Alpinisme et parapente</h4>
      <p>Matériel fourni. Vole sur le massif ou mène une cordée sur un sommet fictif. Ton sac et tes succès restent inchangés.</p>
      ${actions(button("practice", "Alpinisme", "alpinisme"), button("practice", "Parapente", "parapente"))}
    </section>` : ""}
    <h4>Progression</h4>
    ${note((last ? "Dernière étape · " + num(last.ascentM) + " m de D+. " : "") + "Le D+ améliore ton aptitude en montée. Tes progrès s’appliquent après une nuit.")}
    ${actions(button("athlete", "Mes rangs"), button("animals", "Faune"))}
  </div>`;
}

export function traverseStages(trek) {
  return trek.stops.map(({ id }, i) => i + 1 === trek.stops.length ? id :
    { id, night: "refuge", stay: { service: "sleep", hours: 8 } });
}

const distanceSum = legs => legs.reduce((total, leg) => total + leg.metres, 0);
const nightsLabel = days => days + " jours · " + (days - 1) + (days === 2 ? " nuit" : " nuits");

function traverseRow(trek, selected) {
  const days = trek.stops.length;
  return `<button class="av-quest-row av-trek" data-av="quest" data-id="${esc(trek.id)}" ${selected ? 'aria-current="true"' : ""}>
    <span class="av-days">${days}<small>jours</small></span>
    <span><b>${esc(trek.stops.at(-1).name)}</b><small>${metres(distanceSum(trek.stops))} à vol d’oiseau</small></span>
    <span aria-hidden="true">›</span></button>`;
}

function traverseDetail(s, trek, estimate) {
  const { id, stops } = trek;
  const legs = estimate?.id === id && estimate.legs;
  const saved = s.savedPlan?.ids.length;
  const active = s.status.traverse;
  const stop = pause(s);
  const route = stops.map((site, i) => {
    const leg = legs?.[i];
    const access = leg?.access;
    const warning = access?.firstBlock?.reason || access?.reason ||
      (leg?.direct ? "Liaison hors réseau" : access?.closed || access?.minimum > s.status.size || access?.unresolvedM ? "Accès à vérifier" : "");
    const f = leg?.supplies;
    const lack = [f?.missingMl && "eau", f?.missingG && "vivres", f?.stay?.missing && "gouttes"].filter(Boolean);
    return `<li><span>J${i + 1}</span><div><b>${esc(site.name)}</b>
      <small>${leg ? stats(leg) : metres(site.metres) + " à vol d’oiseau"}${i + 1 < stops.length ? " · Nuit au refuge" : " · Arrivée"}</small>
      ${warning ? `<small class="av-warning">${esc(warning)}</small>` : ""}
      ${lack.length ? `<small class="av-warning">À prévoir · ${lack.join(", ")}</small>` : ""}
    </div></li>`;
  }).join("");
  return `<div class="av-quest-detail av-traverse" tabindex="-1">
    <h3>${esc(s.here.name)} → ${esc(stops.at(-1).name)}</h3>
    <p class="av-path-stats">${nightsLabel(stops.length)} · ${metres(distanceSum(legs || stops))}${legs ? " estimés" : " à vol d’oiseau"}</p>
    <ol>${route}</ol>
    ${note("Une étape par jour à ton rythme. Nuits de 8 h en refuge · " + drops(trek.cost) + " à payer sur place.")}
    ${!saved ? note(!s.verified ? "Pour être classé, chaque joueur doit activer le suivi vérifié au parking."
      : s.traverseTeam > 1 ? "Encordez-vous et lancez chacun cette traversée. Partez et rejoignez chaque refuge à moins d’une minute d’écart."
      : "Suivi actif · Tu pourras publier ton chrono solo dans le Carnet.") : ""}
    ${trek.times.length ? note("Record personnel · " + clock(trek.times[0].seconds) + " de marche en jeu") : ""}
    ${actions(!legs ? button("traverse-estimate", "Estimer les étapes", id) : "", button("quest-scores", "Records", id))}
    ${saved ? note(active ? "Traversée en cours." : "Tu as déjà un itinéraire. Efface-le avant de démarrer cette traversée.") +
      actions(button("autonomy", "Mon itinéraire", "", "data-plan-list"))
      : stop ? note(stop) : actions(main("traverse-start", "Démarrer la traversée", id))}
  </div>`;
}

export function expeditions(view, s, ui, command) {
  const advice = view === "advice";
  if ((advice && !s.here?.guarded) || !s.offers)
    return note(advice ? "Rejoins un gardien pour en savoir plus." : "Ouvre le tableau dans un refuge gardé.");
  if (!s.here?.guarded && !s.journey.pin) return note("Entre dans un refuge pour démarrer une expédition.");
  const trips = ui.trips || previewOffers(s, command);
  const open = trips.filter(item => !item.reason).sort((a, b) => a.route.seconds - b.route.seconds);
  const easy = open.find(item => item.site.kind !== "sommet") || open[0];
  const goals = challenges(s).map(site => ({ site }));
  if (!s.here?.guarded) {
    const current = [...trips, ...goals].find(item => item.site.id === s.journey.pin);
    if (!current) return note("Objectif indisponible.");
    const detail = current.site.goal ? challengeDetail(s, current.site) : routeDetail(s, current, false, null);
    return `<div class="av-quests" data-chosen>${detail}</div>`;
  }
  const all = advice ? trips : [...trips, ...goals];
  const find = id => all.find(item => item.site.id === id);
  const traverses = advice ? [] : s.traverses || [];
  const trek = traverses.find(t => t.id === ui.quest);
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
    ? `<h3>${title}</h3>${items.map(item => questRow(s, item, !trek && choice === item)).join("")}` : "";
  const objective = s.status.objective;
  const active = pinned ? section("Objectif actif", [pinned])
    : objective && objective.id === s.journey.pin ? `<h3>Objectif actif</h3><b>${esc(objective.name)}</b>${note("Hors des itinéraires de ce refuge.")}` : "";
  const routes = sortedTrips(s, trips.filter(item => item !== pinned), ui.order);
  const orders = [["ready","Sac prêt d’abord"], ["duration","Durée ↑"], ["difficulty","Difficulté ↑"], ["reward","Gouttes ↓"]];
  const sort = routes.length > 1 ? `<select data-quest-sort aria-label="Trier les expéditions">
    ${orders.map(([value, name]) => `<option value="${value}"${ui.order === value ? " selected" : ""}>${name}</option>`).join("")}
  </select>` : "";
  const list = !advice && `<div class="av-quest-list" aria-label="Objectifs">
    ${active ? `<div class="av-pinned">${active}</div>` : ""}
    ${traverses.length ? `<h3>Traversées</h3>${traverses.map(t => traverseRow(t, t === trek)).join("")}` : ""}
    ${routes.length ? `<div class="av-sort"><h3>Expéditions</h3>${sort}</div>
      ${routes.map(item => questRow(s, item, !trek && choice === item)).join("")}` : ""}
    <div class="av-challenges">${section("Défis", goals.filter(item => item !== pinned))}</div>
    ${actions(button("autonomy", "Mon itinéraire", "", 'data-plan-list'))}
    ${actions(button("passages", "Comparer les voies"), button("notices", "Annonces du refuge"))}
  </div>`;
  const alternative = advice ? easy : open.find(item => item !== choice && !item.readiness.short) || open.find(item => item !== choice);
  const detail = ui.scores?.id === ui.quest && (trek || selected) ? `<div class="av-quest-detail av-scores" tabindex="-1">
      ${button("quest", "Retour au parcours", ui.quest)}
      <div class="av-score-heading"><h3>Records</h3>
        ${trek ? `<select data-score-category aria-label="Classement de la traversée">
          ${[["solo", "Solo"], ["rope", "Cordées"], ["2", "Cordées de 2"], ["3", "Cordées de 3"], ["4", "Cordées de 4"]]
            .map(([value, name]) => `<option value="${value}"${value === ui.scores.category ? " selected" : ""}>${name}</option>`).join("")}
        </select>` : ""}</div>
      <div data-scores aria-live="polite">${ui.scores.html}</div>
      ${trek ? actions(button("records", "Suivi vérifié et partages")) : ""}</div>`
    : trek ? traverseDetail(s, trek, ui.estimate)
    : !choice ? `<div class="av-quest-detail">${note(advice ? "Aucune suggestion de trajet." : "Tous les objectifs sont terminés.")}</div>`
    : choice.site.goal ? challengeDetail(s, choice.site)
    : routeDetail(s, choice, advice, choice.reason ? alternative : null, ui.stock);
  return `<div class="av-quests" ${advice ? "data-guardian" : trek || selected ? "data-chosen" : ""}>
    ${advice ? guardian(s, trips, choice, easy, detail, ui.stock) : list + detail}
  </div>`;
}

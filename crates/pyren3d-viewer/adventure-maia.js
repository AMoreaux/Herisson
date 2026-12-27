import { button, clock, metres, num } from "./adventure-ui.js";

// A specialty is a local name for an existing dish. The kitchen still decides
// availability, nutrition and price. Local challenges use the expedition board.
export const localHuts = {
  "refuge:way/63820853": {
    meal: "soupe", specialty: "Soupe de l’Hospice",
    story: "Quand la brume cache les sommets, je repère le chemin du retour au toit de l’Hospice.",
    kinds: ["loop", "lac"], challenge: "Tour des prairies",
  },
  "refuge:way/1190012180": {
    meal: "repas-chaud", specialty: "Assiette des Boums",
    story: "Ici, on appelle les lacs les Boums. J’aime voir le pic de Sauvegarde se refléter dans l’eau.",
    kinds: ["sommet", "lac"], challenge: "Au-dessus des Boums",
  },
  "refuge:node/11190742937": {
    meal: "petit-dejeuner", specialty: "Petit-déjeuner du Maupas",
    story: "Au Maupas, on dort côte à côte sur les deux niveaux du dortoir. Je prépare mon sac la veille pour ne réveiller personne.",
    kinds: ["lac", "refuge"], challenge: "Les eaux du Maupas",
  },
  "refuge:way/326817179": {
    meal: "menu-montagnard", specialty: "Menu des 3 000",
    story: "Depuis le Portillon, j’essaie de reconnaître les sommets de plus de 3 000 m avant que les nuages remontent du lac.",
    kinds: ["refuge", "col"], challenge: "De refuge en refuge",
  },
  "refuge:way/220270171": {
    meal: "soupe", specialty: "Soupe de la Rencluse",
    story: "À la Rencluse, les premières frontales quittent souvent le refuge bien avant le jour en direction de l’Aneto.",
    kinds: ["col", "lac"], challenge: "Passage en altitude",
  },
  "refuge:way/390374444": {
    meal: "repas-chaud", specialty: "Assiette de Llauset",
    story: "Quand le vent tombe à Llauset, la crête se dédouble dans le lac. C’est mon endroit préféré pour faire une pause.",
    kinds: ["lac", "col"], challenge: "Reflets de Llauset",
  },
};

function weather(live) {
  const { label, temp } = live.weather || {};
  const outside = [label, Number.isFinite(temp) && num(temp) + " °C"].filter(Boolean);
  return outside.length ? outside.join(" · ") + ". " : "";
}

function concern(route, state) {
  const gate = route.access || {};
  if (gate.closed || gate.firstBlock || gate.reason)
    return gate.firstBlock?.reason || gate.reason || "Passage fermé.";
  if (gate.minimum > state.status?.size) return "Il faut une cordée de " + gate.minimum + " au minimum.";
  const plan = route.supplies;
  const needs = [];
  if (plan?.waterMl < plan?.needMl) needs.push(num(plan.needMl - plan.waterMl) + " ml d’eau");
  if (plan?.carbsG < plan?.needG) needs.push(num(plan.needG - plan.carbsG) + " g de glucides");
  if (needs.length) return "Il te manque " + needs.join(" et ") + ".";
  if (Number.isFinite(state.daylightS) && route.seconds > state.daylightS)
    return "Une partie du trajet se fera de nuit. Vérifie ta frontale.";
  return gate.partyAdvice || gate.advice || "";
}

function routeReply(site, state, command, mission) {
  let route;
  try {
    route = command?.("preview", { id: site.id, outing: true });
  } catch { /* The local route graph may be incomplete. */ }
  const link = button("maia-trip", mission ? "Voir le défi" : "Voir le trajet", site.id);
  if (!route?.seconds || !route.metres) return {
    text: site.name + " · Je n’ai pas pu vérifier le trajet avec le gardien.",
    actions: [link, button("passages", "Comparer les voies")],
  };
  const leg = site.kind === "loop" ? "boucle" : route.forecast?.round ? "aller-retour" : "aller";
  const issue = concern(route, state);
  const title = mission ? mission + " · " : "";
  const goal = mission && !issue ? site.kind === "loop" ? "Reviens au refuge par la boucle."
    : state.journey?.pin === site.id ? "C’est ton objectif en cours." : "Accepte l’expédition et rejoins ce lieu." : issue;
  return {
    text: title + site.name + " · " + leg + " de " + metres(route.metres) + " en ≈ " + clock(route.seconds) + ". " + goal,
    actions: [link, button("advice", "Voir le gardien")],
  };
}

// Never create a quest, claim a reward, or change the player's pin in a dialogue.
function localMission(local, state, command) {
  const offers = state.offers || [];
  for (const kind of local?.kinds || []) {
    const site = offers.find(o => o.kind === kind && !o.paidToday && !o.access?.closed &&
      !(o.access?.minimum > state.status?.size));
    if (site) return routeReply(site, state, command, local.challenge);
  }
  return { text: "Aucun défi local disponible pour le moment. Regarde les autres sorties au tableau.",
    actions: [button("board", "Expéditions")] };
}

function packReply(pack) {
  const items = pack?.items || [];
  const jacket = items.find(i => i.kind === "jacket" && i.qty);
  const wet = items.find(i => i.qty && i.wetPct > 0);
  const rain = wet ? wet.name + " · humidité " + num(wet.wetPct) + " %. Passe au vestiaire pour le séchage."
    : jacket?.slot === "worn" ? "Tu portes déjà ta veste. Vérifie sa protection contre la pluie."
    : jacket ? "Ta veste est rangée. Garde-la à portée de main en cas de pluie."
    : items.some(i => i.kind === "jacket" && i.reserve) ? "Ta veste est au coffre. Pense à la pluie."
    : "En cas de pluie, as-tu prévu une veste ?";
  const load = Number.isFinite(pack?.massG) ? num(pack.massG / 1000, 2) + " kg portés · " + num(pack.waterMl) + " ml d’eau. " : "";
  return { text: load + rain, actions: [button("wardrobe", "Vestiaire"), button("pack", "Mon équipement")] };
}

function conditionReply(state, live) {
  const { current, balanceMl, absorbingMl } = live.vitals || {};
  const fatigue = state.fatigue || {};
  const tired = Math.max(fatigue.mental || 0, fatigue.legs || 0) > .6;
  const short = balanceMl < 0 || current?.carbs < 300;
  const info = [
    Number.isFinite(fatigue.legs) && "Fatigue des jambes " + num(fatigue.legs * 100) + " %",
    Number.isFinite(current?.carbs) && "Glucides " + num(current.carbs / 10) + " %",
    balanceMl < 0 && "Déficit en eau " + num(-balanceMl) + " ml",
    absorbingMl > 0 && num(absorbingMl) + " ml à absorber",
  ].filter(Boolean);
  const tip = tired ? "Regarde ce qu’une pause pourrait t’apporter."
    : short ? "Fais le point en cuisine avant de repartir." : "Tu peux faire une pause ici aussi longtemps que tu veux.";
  return { text: info.length ? info.join(" · ") + ". " + tip : tip,
    actions: [button("bench", "Voir le repos"), button("kitchen", "Cuisine")] };
}

export function maiaReply(topic, live, state = {}, command, plan) {
  const local = localHuts[live.journal.room];
  if (topic === "mission") return localMission(local, state, command);
  if (topic === "self") return conditionReply(state, live);
  if (topic === "pack") return packReply(state.pack);
  if (topic === "path") {
    const offers = state.offers || [];
    const site = offers.find(o => o.id === state.journey?.pin) || offers.find(o => o.id === plan);
    const reply = site ? routeReply(site, state, command) : {
      text: "Le gardien peut te conseiller un trajet et vérifier les passages.",
      actions: [button("advice", "Voir le gardien"), button("board", "Expéditions")],
    };
    return { ...reply, text: weather(live) + reply.text };
  }
  const closed = state.here?.meal === false && local?.meal !== "petit-dejeuner";
  const dish = local ? " Spécialité · " + local.specialty + (closed ? " (service chaud fermé)." : ".") : "";
  return { text: (local?.story || "Viens t’asseoir un moment.") + dish, actions: [button("kitchen", "Voir le menu")] };
}

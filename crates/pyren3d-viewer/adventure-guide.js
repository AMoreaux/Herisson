import { reader } from "./adventure-ui.js";

export const advice = {
  slope: ["La pente se redresse", "Surveille ton effort, la montée sollicite davantage tes jambes."],
  hunger: ["Une fringale se prépare", "Prévois un encas avant de manquer d’énergie, la digestion prend du temps."],
  spring: ["De l’eau à portée de main", "Profite de la source pour refaire le plein avant le prochain passage à sec."],
  rain: ["La pluie arrive", "Choisis des appuis stables, la roche mouillée accroche moins."],
  night: ["La nuit est tombée", "Repère un abri sur la carte pour pouvoir te mettre à couvert dans le noir."],
  camp: ["Une nuit dehors", "Vérifie tes réserves au bivouac pour garder de quoi repartir demain."],
  snow: ["Neige et glace", "Consulte l’état des voies pour repérer les passages qui exigent un équipement particulier."],
  rock: ["En paroi", "Surveille tes bras pour savoir si tu as besoin de récupérer au prochain relais."],
  summit: ["Au sommet", "Vérifie tes réserves avant la descente, le retour demande encore de l’énergie."],
  people: ["Faire équipe", "Consulte Rencontres pour trouver des partenaires sur les passages en cordée."],
  incident: ["Un imprévu", "Compare les conséquences avant de choisir, certaines décisions mettent fin à ta sortie."],
};

// Use the simulator's recorded cause, never a diagnosis inferred from the
// final readings. A resolved incident can precede a completely unrelated SOS.
export function returnAdvice(report) {
  const interrupted = report.assisted || report.died;
  const incident = report.incidents?.at(-1);
  if (!interrupted && !incident) return null;
  const reason = interrupted ? report.cause : incident.title;
  switch (reason) {
    case "déficit hydrique persistant":
      return ["Remplis tes flasques avant le départ et repère une source sur le trajet.", "pack", "Vérifier mes flasques"];
    case "réserves et apports insuffisants":
      return ["Emporte de quoi manger et prends un encas avant la fringale. La digestion prend du temps.", "pack", "Vérifier mes provisions"];
    case "Troubles digestifs":
    case "troubles digestifs persistants":
      return ["Baisse la consigne d’intensité et attends le retour du confort digestif avant la prochaine portion.", "athlete", "Voir mes fatigues"];
    case "Froid":
    case "hypothermie sévère":
      return ["Vérifie l’isolation de ta tenue et prévois un coupe-vent pour les passages exposés.", "pack", "Vérifier ma tenue"];
    case "Coup de chaleur":
      return ["Allège ta tenue avant la montée et vérifie ta réserve d’eau.", "pack", "Vérifier ma tenue"];
    case "Ampoule":
      return ["Vérifie tes chaussures et emporte un pansement pour le prochain imprévu.", "pack", "Vérifier mon équipement"];
    case "Crampe":
    case "épuisement prolongé":
      return ["Choisis une étape avec moins de dénivelé et baisse la consigne en montée.", "autonomy", "Préparer une étape plus courte"];
    case "chute":
    case "Dévissage":
    case "Glissade sur glace":
    case "Cordée interrompue · repli impossible":
      return ["Compare les passages et vérifie le matériel et la taille de cordée requis avant de repartir.", "passages", "Comparer les voies"];
    default:
      return ["Repère un refuge plus proche et compare la durée du trajet à tes réserves.", "autonomy", "Préparer mon itinéraire"];
  }
}

export function effortPreview(s, value) {
  if (!s?.adventure || value === s.intensity) return "";
  const j = s.journal;
  if (s.actual === 2) {
    if (value > s.intensity && j?.z2DistanceM) return j.z2DistanceM / 1000 + " km · Z2 max";
    if (j?.z2TargetS && j.z2S > 0) return "Série · reste en Z2";
  }
  // ZoneControl.demand keeps a walking effort at the bottom of the slider.
  if (value < 30 && !s.swimming) return "Marche douce";
  return value > s.intensity ? "Risque de fatigue" : "Ménage tes réserves";
}

// The slider is a request, not a cardiac zone. Only use the live heart-rate
// reserve and the athlete's own boundaries to warn of an imminent transition.
export function zoneImpact(s, seen) {
  const j = s.journal;
  if (s.actual !== 2 || !s.thresholds || !j) return null;
  const high = s.effort >= s.thresholds[2] - 0.02;
  const distance = high && j.z2DistanceM && !seen.has("distance");
  const streak = j.z2TargetS && j.z2S >= j.z2TargetS / 2 && !seen.has("streak") &&
    (high || s.effort <= s.thresholds[1] + 0.02);
  if (!distance && !streak) return null;
  const goals = [];
  if (distance) goals.push("valider " + j.z2DistanceM / 1000 + " km sans dépasser la Z2");
  if (streak) goals.push("garder ta série de " + Math.floor(j.z2S / 60) + " min");
  return { distance, streak, name: (high ? "Z3 proche · Ralentis" : "Z1 proche · Reste en Z2") +
    " pour " + goals.join(" et ") + "." };
}

export function hungerAdvice(s) {
  const h = s.vitals?.hunger;
  if (h?.rest) return "Profite du repos imposé pour retrouver de l’énergie.";
  if (h?.critical) return "Abandon imminent, ménage tes dernières réserves.";
  if (s.vitals?.digestion && s.vitals.digestion !== "comfortable")
    return "Attends le retour du confort pour ménager ton estomac.";
  if (s.vitals?.digestingG) return "Digestion en cours, attends que ton dernier apport fasse effet.";
  if (h?.walking) return "Marche imposée pour économiser tes réserves.";
  if ((s.quick?.portions?.length ?? s.portions) === 0)
    return s.velocity === 0 ? "Reste au repos pour économiser tes réserves, tu n’as plus de portion."
      : "Prévois une halte pour économiser tes réserves, tu n’as plus de portion.";
  return "Prends un encas pour reconstituer tes réserves.";
}

export function tipText(id, s) {
  const gear = s.quick?.equipment;
  if (id === "hunger") return hungerAdvice(s);
  if (id === "night" && gear?.light) return "Surveille ta batterie pour garder de la lumière sur le chemin du retour.";
  if (id === "night" && gear?.items?.some(i => i.kind === "lamp" && i.chargePct > 0))
    return "Allume ta frontale pour mieux distinguer tes appuis.";
  if (id === "snow" && gear?.items?.some(i => i.kind === "crampons" && i.slot === "worn"))
    return "Vérifie la voie, certains passages exigent aussi un piolet ou une cordée.";
  if (id === "spring" && s.quick?.fill?.raw)
    return "Traite l’eau avant de boire pour éviter les nausées.";
  if (id === "people" && s.journal.size > 1)
    return "Surveille l’allure de tes partenaires pour éviter de distancer la cordée.";
  if (id === "slope" && s.velocity <= 1)
    return "Garde des pas courts pour ménager tes jambes dans la montée.";
  return advice[id][1];
}

export function cues(s, nearby = false) {
  const j = s.journal;
  return [
    (j.rock || j.sacs?.active) && "rock",
    s.vitals?.hunger && "hunger",
    s.ridge === "sommet" && "summit",
    j.camp && "camp",
    (nearby || j.size > 1 || j.partners?.length) && "people",
    s.quick?.fill?.allowed && !j.guarded && "spring",
    (s.quick?.glacier || /neige/i.test(s.weather?.label)) && "snow",
    /pluie|averse|bruine|orage/i.test(s.weather?.label) && "rain",
    Number.isFinite(s.daylightS) && s.daylightS <= 0 && "night",
    s.slope >= 0.1 && s.velocity > 0 && "slope",
  ].filter(Boolean);
}

// These suggestions open existing controls. The map only shows places
// disclosed by the simulation and never guarantees a route or a refuge.
export function fieldAdvice(s, book) {
  const j = s?.journal;
  if (!s?.adventure || !j || j.incident || j.distress || j.camp || j.rest || j.busy || j.sight ||
      j.waiting || j.campPreview || j.rock?.pitch || j.sacs?.active || s.fall) return null;
  const completed = book?.ambition?.done;
  if (!j.room) {
    if (/orage/i.test(s.weather?.label) || s.weather?.wind >= 50) return {
      title: /orage/i.test(s.weather?.label) ? "Orage" : "Vent fort",
      detail: "Compare les voies et repère les abris sur la carte avant de décider du repli.",
      actions: [["map", "Examiner le repli"], ["passages", "État des voies"]],
    };
    const fill = s.quick?.fill;
    if (fill?.allowed) return {
      title: fill.raw ? "Eau non traitée" : "Point d’eau",
      detail: fill.raw ? "Boire sans traitement risque de provoquer des nausées." : tipText("spring", s),
      actions: [["water", fill.raw || fill.tablet ? "Vérifier le traitement" : "Préparer le plein"]],
    };
    if (s.capacity > 0 && s.water <= 0.15 * s.capacity) return {
      title: s.water > 0 ? "Eau rare" : "Plus d’eau",
      detail: "Cherche un point d’eau connu ou un refuge gardé. Vérifie le traitement avant de boire.",
      actions: [["map", "Chercher de l’eau"], ["pack", "Voir mes réserves"]],
    };
    const dark = Number.isFinite(s.daylightS) && s.daylightS <= 0;
    const late = !s.walkPaused && s.walkRemaining > 0 && Number.isFinite(s.adventureEtaS) && s.adventureEtaS > s.daylightS;
    if (Number.isFinite(s.daylightS) && (late || s.daylightS <= 300) && (!j.lamp || j.lampPct <= 20)) {
      const lamp = j.lampPct != null || s.quick?.equipment?.items?.some(i => i.kind === "lamp");
      return {
        title: dark ? "Nuit" : late ? "Arrivée de nuit" : "Le jour baisse",
        detail: j.lampPct === 0 ? "La frontale est vide. Vérifie si tu as une batterie de rechange." : tipText("night", s),
        actions: lamp ? [["light", "Vérifier la frontale"], ["map", "Repérer un abri"]] :
          [["map", "Repérer un abri"], ["pack", "Vérifier le sac"]],
      };
    }
    if (book?.journey?.pendingReturn || s.ridge === "sommet") return {
      title: "Sommet atteint",
      detail: "Vérifie tes réserves et les conditions du retour. Tu peux aussi choisir un autre sommet.",
      actions: [["map", "Prévoir le retour"], ["summit", "Prochain sommet"]],
    };
  }
  if (completed && !j.quest && !j.traverse) return {
    title: "Sommet atteint", detail: "Choisis ton prochain sommet et consulte les étapes conseillées.",
    actions: [["summit", "Prochain sommet"]],
  };
  return null;
}

const topics = [
  ["Prendre les commandes", "chaussures", "En Drone ou Poursuite, glisse pour tourner et pince ou utilise la molette pour zoomer. Change de vue avec le sélecteur ou C. Avance au joystick, avec les flèches ou ZQSD. Pour revenir plus tard, choisis Pause puis Sauvegarder et quitter. Ton expédition et ta sortie restent en cours."],
  ["Carte et guidage", "col", "Ouvre la carte avec la boussole. Le triangle blanc donne la direction du regard, la flèche orange ton cap. Touche le sol pour avancer à vue. Une direction manuelle interrompt le guidage. La montre affiche la mini-carte, le GPS de randonnée calcule des trajets.", "map", "Voir la carte"],
  ["Jauges et intensité", "batons", "La consigne règle l’effort que tu demandes. Le pouls et les jauges montrent comment ton corps réagit. Sélectionne une jauge pour suivre son évolution. Sur téléphone, balaie les jauges vers le haut pour toutes les voir.", "athlete", "Compétences", ["slope"]],
  ["Sac, mains et poches", "sac", "Sélectionne un objet ou déplace-le sur ton personnage. Garde tes provisions en poche pour y accéder en marchant. Plus ton sac est lourd, plus tu dépenses d’énergie. Au refuge, dépose le surplus au coffre.", "pack", "Mon équipement"],
  ["Les services du refuge", "refuge", "Entre par la porte. Demande un itinéraire au gardien, passe en cuisine ou fais une sieste. La boutique vend des consommables contre des gouttes. Retire gratuitement le matériel débloqué dans le coffre.", "advice", "Voir le gardien"],
  ["Boire et manger", "flask", "Sélectionne la flasque pour boire ou la barre pour manger. À un refuge gardé, le plein d’eau est gratuit. Compare tes réserves aux besoins estimés avant le départ.", "pack", "Vérifier mes provisions", ["hunger", "spring"]],
  ["Météo et vêtements", "jacket", "Regarde la météo et le temps de jour restant. Ajuste tes couches avant d’avoir trop chaud ou trop froid. Une pause prolongée peut refroidir ton personnage.", "pack", "Voir ma tenue", ["rain", "night"]],
  ["Sorties et expéditions", "lac", "Une expédition fixe un objectif qui peut durer plusieurs sorties. Sur une boucle du refuge, choisis Suivre et enregistrer pour garder ton profil dès le départ. Tu peux aussi démarrer et suspendre ta sortie dans Activité et guidage. Sur téléphone, balaie deux fois vers la droite depuis les jauges. Pour la clôturer, ouvre le Journal et choisis Terminer et voir le bilan.", "outings", "Voir mon journal"],
  ["Bivouac et récupération", "rest", "La sieste te repose sans clôturer la sortie. Une nuit complète termine la sortie et applique ta progression. Au réveil, pense à compléter eau et nourriture.", "pack", "Consulter mon sac", ["camp"]],
  ["Alpinisme et escalade", "piolet", "Vérifie la voie, le matériel et la taille de cordée avant le départ. Ce sont les conditions simulées du jeu. Elles ne permettent pas de préparer une sortie réelle.", "passages", "État des voies", ["snow", "rock"]],
  ["Faune et découvertes", "isard", "Observe les animaux et laisse-les dans ton champ de vision. Cherche l’isard dans les éboulis. Le passeport garde tes visites. Seule la première découverte d’un lieu ou d’une espèce rapporte des gouttes.", "collections", "Mes collections"],
  ["Succès et progression", "sommet", "Dans Exploits, sélectionne une récompense pour voir sa condition. Les kilomètres se cumulent entre les sorties. À 1 km, tu peux notamment retirer un sac de 5 L. Tes aptitudes progressent aussi avec la pratique.", "feats", "Voir mes exploits", ["summit"]],
  ["Jouer en cordée", "crampons", "Sur un compte connecté, retrouve les joueurs proches dans Rencontres. Choisis qui suivre ou reprends la main. Certaines voies ont un nombre minimum de participants.", "people", "Rencontres", ["people"]],
  ["Records et fantômes", "dplus1500", "Active le suivi vérifié avant de marcher pour tenter un record avec un compte synchronisé. Une sortie locale seule ne publie aucun chrono. Un fantôme permet de comparer ta progression à une trace.", "records", "Records et fantômes"],
  ["Imprévus et secours", "lamp", "Surveille les alertes, adapte ton effort et fais demi-tour si nécessaire. Un secours interrompt la sortie et peut te faire perdre des gouttes.", null, null, ["incident"]],
];

export function fieldGuide(progress, guarded) {
  const { mode, tips, step } = progress;
  const ongoing = mode === "playing" || mode === "paused";
  const label = ongoing ? "Reprendre · " + step + "/10" : mode === "finished" ? "Rejouer le tutoriel" : "Commencer le tutoriel";
  const picture = id => ["col", "refuge", "lac", "isard", "sommet", "dplus1500"].includes(id)
    ? "refuge-quests" : "race-pack";
  return `<section class="trail-guide">
    <h3>Guide de l’aventurier</h3>
    <div class="trail-options">
      <button data-lesson="start" class="av-primary">${label}</button>
      ${ongoing ? '<button data-lesson="stop">Arrêter le tutoriel</button>' : ""}
      <button data-lesson="tips" aria-pressed="${tips}">Conseils en chemin · ${tips ? "Oui" : "Non"}</button>
    </div>
    <p>Les conseils apparaissent une fois par situation sur cet appareil. Tu peux tous les relire ici.</p>
    ${reader("Sujet du guide", topics.map(([title, art, text, page, action, notes = []]) => ({
      id: art,
      title,
      html: `<svg aria-hidden="true" viewBox="0 0 80 80"><use href="assets/${picture(art)}.svg#${art}"/></svg>
        <p>${text}</p>
        ${notes.map(id => `<p><b>${advice[id][0]}</b> ${advice[id][1]}</p>`).join("")}
        ${page && (page !== "advice" || guarded) ? `<button data-av="${page}">${action} ›</button>` : ""}`,
    })))}
  </section>`;
}

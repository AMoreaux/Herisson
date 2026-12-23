// The same advice is available on the trail and in the permanent field guide.
export const advice = {
  slope: ["La pente se redresse", "Baisse la consigne et observe ton effort réel. À intensité égale, tu avances moins vite en montée."],
  hunger: ["Une fringale se prépare", "Ralentis et prends un encas si tu en as. La digestion prend du temps. Sur une longue étape, mange avant la prochaine alerte."],
  spring: ["De l’eau à portée de main", "Remplis tes flasques ici. Si le jeu signale de l’eau non traitée, utilise un filtre ou ajoute une pastille dans le contenant."],
  rain: ["La pluie arrive", "Vérifie tes vêtements dans le sac. Enfile une veste de pluie si tu en as une et ralentis sur la roche mouillée."],
  night: ["La nuit est tombée", "Dans le sac, sélectionne ta frontale et choisis sa puissance. Surveille la batterie et repère un abri sur la carte."],
  camp: ["Une nuit dehors", "Depuis le sac, choisis un emplacement compatible avec ton abri. Une fois installé, vérifie le dîner, la réserve d’eau et le temps de sommeil."],
  snow: ["Neige et glace", "Consulte l’état des voies. Les crampons améliorent l’adhérence. Certains passages exigent aussi un piolet ou une cordée."],
  rock: ["En paroi", "Surveille tes bras. Au relais, récupère avant de continuer ou choisis la descente. Le rappel dépend du matériel et de la voie."],
  summit: ["Au sommet", "Retrouve ton tampon et tes gains dans le Carnet. Avant de redescendre, vérifie tes jambes, tes provisions et le temps de jour restant."],
  people: ["Faire équipe", "Dans Rencontres, invite un joueur disponible. En cordée, convenez d’un objectif commun et surveillez l’allure du groupe."],
  incident: ["Un imprévu", "Lis la cause et les conséquences de chaque décision. Si tu ne peux plus avancer, SOS indique le coût du retour avant confirmation."],
};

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

const topics = [
  ["Prendre les commandes", "chaussures", "En Drone ou Poursuite, glisse pour tourner et pince ou utilise la molette pour zoomer. Change de vue avec le sélecteur ou C. Avance au joystick, avec les flèches ou ZQSD. Pause fige la simulation."],
  ["Carte et guidage", "col", "Ouvre la carte avec la boussole. Le triangle blanc donne la direction du regard, la flèche orange ton cap. Touche le sol pour avancer à vue. Une direction manuelle interrompt le guidage. La montre affiche la mini-carte, le GPS de randonnée calcule des trajets.", "map", "Voir la carte"],
  ["Jauges et intensité", "batons", "La consigne règle l’effort que tu demandes. Le pouls et les jauges montrent comment ton corps réagit. Sélectionne une jauge pour suivre son évolution. Sur téléphone, balaie les jauges vers le haut pour toutes les voir.", "athlete", "Mes aptitudes", ["slope"]],
  ["Sac, mains et poches", "sac", "Sélectionne un objet ou déplace-le sur ton personnage. Garde tes provisions en poche pour y accéder en marchant. Plus ton sac est lourd, plus tu dépenses d’énergie. Au refuge, dépose le surplus au coffre.", "pack", "Mon équipement"],
  ["Les services du refuge", "refuge", "Entre par la porte. Demande un itinéraire au gardien, passe en cuisine ou fais une sieste. La boutique vend des consommables contre des gouttes. Retire gratuitement le matériel débloqué dans le coffre.", "advice", "Voir le gardien"],
  ["Boire et manger", "flask", "Sélectionne la flasque pour boire ou la barre pour manger. À un refuge gardé, le plein d’eau est gratuit. Compare tes réserves aux besoins estimés avant le départ.", "pack", "Vérifier mes provisions", ["hunger", "spring"]],
  ["Météo et vêtements", "jacket", "Regarde la météo et le temps de jour restant. Ajuste tes couches avant d’avoir trop chaud ou trop froid. Une pause prolongée peut refroidir ton personnage.", "pack", "Voir ma tenue", ["rain", "night"]],
  ["Sorties et expéditions", "lac", "Le guidage te fait marcher. Une expédition fixe un objectif qui peut durer plusieurs sorties. Pour enregistrer une trace et un profil, choisis Enregistrer ma sortie dans Activité et guidage, puis Terminer. Sur téléphone, balaie deux fois vers la droite depuis les jauges.", "outings", "Voir mon journal"],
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
    ${topics.map(([title, art, text, page, action, notes = []]) => `<details>
      <summary><svg aria-hidden="true" viewBox="0 0 80 80"><use href="assets/${picture(art)}.svg#${art}"/></svg>${title}</summary>
      <p>${text}</p>
      ${notes.map(id => `<p><b>${advice[id][0]}</b> ${advice[id][1]}</p>`).join("")}
      ${page && (page !== "advice" || guarded) ? `<button data-av="${page}">${action} ›</button>` : ""}
    </details>`).join("")}
  </section>`;
}

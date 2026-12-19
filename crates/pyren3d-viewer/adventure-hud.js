// The walker keeps the free navigation controls and reads the same committed
// effort as a race. The full breakdown is available under "Effort réel".
export const adventureVitals = `
  <dl id="rh-adventure" aria-label="Marche en aventure">
    <div><dt>Distance</dt><dd id="rh-adv-distance"></dd></div>
    <div><dt title="Dénivelé positif">D+</dt><dd id="rh-adv-ascent"></dd></div>
    <div><dt title="Fréquence cardiaque">FC</dt><dd id="rh-adv-hr"></dd></div>
    <div title="La plus élevée des six fatigues. Détail dans Effort réel."><dt>Fatigue</dt><dd id="rh-adv-fatigue"></dd></div>
  </dl>`;

export function paintAdventure(s, { set, read, num, pct }) {
  set("rh-adv-distance", read("rh-distance"));
  set("rh-adv-ascent", read("rh-climb"));
  set("rh-adv-hr", num(s.hr) + " bpm");
  set("rh-adv-fatigue", pct(Math.max(...Object.values(s.fatigue))));
  set("rh-current-pace", s.paused ? "En pause" : read("rh-velocity"));
}

export const adventureHelp = `
  <dl class="help-list help-adventure">
    <dt>Clic sur le terrain</dt><dd>Rejoindre un point à pied. Un autre clic remplace la destination.</dd>
    <dt>ZQSD ou flèches</dt><dd>Marcher en manuel et interrompre le guidage.</dd>
    <dt>Échap</dt><dd>Arrêter le trajet GPS.</dd>
    <dt>Espace</dt><dd>Mettre l’aventure en pause ou reprendre.</dd>
    <dt>J / K</dt><dd>Baisser ou augmenter l’intensité d’un point.</dd>
    <dt>État</dt><dd>Suivre les jauges de course. Sélectionne une jauge pour voir son évolution et ses effets.</dd>
    <dt>Effort réel</dt><dd>Voir comment le terrain et les six fatigues influencent ton effort.</dd>
    <dt>I</dt><dd>Activer ou couper le suivi des sentiers.</dd>
    <dt>C · M</dt><dd>Changer de caméra ou basculer entre carte et terrain.</dd>
    <dt>Maj + N</dt><dd>Ouvrir ou fermer le carnet naturaliste.</dd>
  </dl>`;

# Alpinisme et parapente

Dans la rubrique **Disciplines** de l’accueil, choisis **Alpinisme** (`/#alpinisme`) ou **Parapente** (`/#parapente`). En Aventure, tu retrouves ces deux activités dans **Gardien → École de montagne** dès l’Hospice de France.

L’école prête le matériel. Même après un incident, ton personnage reste au refuge avec son sac intact. Les essais ne font progresser ni le passeport ni le carnet de vol. Les records d’alpinisme et du défi de précision en parapente restent sur ce navigateur, par compte et par parcours. L’[escalade en grande paroi ou à l’école](escalade.md) suit ses propres règles.

## Alpinisme

Touche le nom du sommet pour choisir entre **Pic des Aiguilles**, **Crête du Levant** et **Pointe des Nuages**. La cordée part à 6 h. Tu as respectivement 4 h 25, 3 h 56 et 3 h 34 pour monter 605 m et revenir. Le temps de réflexion est libre.

- Compare les passages **A** et **B** sur la carte ou dans les fiches. Le jeu affiche la durée et l’énergie nécessaires avant que tu confirmes. Au clavier, choisis avec **A** ou **B**, puis valide avec **Entrée**.
- Surveille la prochaine évolution du ciel. La météo au départ du passage s’applique jusqu’à l’étape suivante. Les rafales pénalisent les arêtes exposées et la neige ralentit la progression sur neige ou glace.
- Changer d’équipement prend 3 min. L’allure soutenue coûte 4 points d’énergie supplémentaires. Ces effets sont déjà inclus dans les fiches. Deux pauses de 15 min permettent de récupérer jusqu’à 22 points chacune.
- Garde de l’énergie pour la descente. Reprendre le passage de la montée fait gagner 2 min. **Demi-tour** permet de se replier avant le sommet. Il faut guider la cordée jusqu’au refuge, même après un repli.

Seul un aller-retour par le sommet dans le délai peut améliorer ton temps.

## Parapente

Depuis l’accueil ou chez le gardien, choisis où et à quelle heure décoller sur la Maladeta. Tu peux longer une crête au lever du soleil, chercher une ascendance ou survoler la vallée en fin de journée. Le vol sur le massif n’a ni score ni parcours imposé.

### Choisir un départ

Pour un premier vol, essaie **La Renclusa**. Laisse la voile filer vers Villamuerta et compare le cap à ta route au sol. Les flèches à côté du nom passent d’un départ conseillé à l’autre. Chacun propose un pré où te poser. Tu restes libre de choisir un autre terrain.

| Départ conseillé | Pré proposé | Distance à vol d’oiseau | Date et heure par défaut |
| --- | --- | --- | --- |
| La Renclusa | Villamuerta | 1,3 km | 27 juin 2026 à 11 h |
| La Picada | Aigualluts | 2,7 km | 11 juin 2026 à 18 h |
| Sacroux | Hospice de France | 4 km | 11 août 2026 à 8 h |

Pour partir d’une autre pente, ouvre **Choisir sur la carte** ou appuie sur **M**.

1. Fais glisser la carte pour explorer le massif. Zoome avec **+** et **−**, la molette ou deux doigts. Le nord reste en haut.
2. Clique sur une pente ou touche-la pour choisir un **Point libre**. Tu gardes la date du scénario et tu choisis toi-même où te poser, sans cible. Les repères numérotés permettent de retrouver les trois départs conseillés.
3. Au clavier, utilise **Tab** pour atteindre la carte. Les flèches déplacent le point de 1 m et **Maj + flèche** de 10 m. Pour refermer la carte, choisis **Voir le départ** ou appuie sur **M**.

Le [moteur de vol](../crates/pyren3d-viewer/src/wing_sites.rs) cherche un cap compatible avec le vent et la pente au point choisi. Il vérifie aussi les obstacles, la place pour déployer la voile et les 20 m de course d’élan. La pluie, un orage, de fortes rafales ou une visibilité insuffisante peuvent fermer le départ.

Si **Décoller** reste indisponible, lis le motif affiché. Quand la météo le permet, **Chercher une pente proche** explore les environs dans un rayon de 1 200 m. Si le jeu trouve un autre point, il le sélectionne sans te faire décoller. Vérifie le nouvel emplacement et le cap avant de partir.

### Choisir l’heure de départ

Règle **Heure locale** à la minute dans le champ `hh:mm` ou avec le curseur. L’heure est celle du massif, dans le fuseau de Madrid. **Lever** et **Coucher** reprennent les [horaires du soleil](../crates/pyren3d-terrain/src/trail_mode/daylight.rs) pour la date affichée. Une crête peut encore masquer le soleil à l’heure du lever ou le cacher avant le coucher. Le jeu refuse le décollage quand le soleil se trouve à plus de 2° sous l’horizon.

Observe la lumière, la température et le vent en changeant d’heure. Le vent peut imposer un autre cap ou empêcher le départ. **Départ conseillé** rétablit le point et l’heure d’origine du scénario.

Le relief, la [physique de la voile](../crates/pyren3d-terrain/src/paraglider.rs) et le [climat](aventure-conditions.md#calendrier-et-climat-du-jeu) sont ceux d’Aventure. Le soleil et la météo évoluent au rythme du vol. La pause suspend aussi cette horloge. Tes choix de lieu et d’heure restent propres à cet essai, sans modifier l’expédition ni le calendrier commun d’Aventure.

### Piloter et se repérer

En 3D, le vol passe en style **Réaliste** et masque les tracés dans le paysage, sur ordinateur comme sur téléphone. Tu retrouves ton style en quittant le vol.

Dès le choix du départ, la caméra montre la voile étalée sur la pente. L’herbe, les pierres et le relief viennent du rendu d’Aventure. Sur ordinateur, l’école augmente temporairement le détail du sol si le réglage de départ est standard et que le mode Éco est inactif. Sur téléphone, elle conserve une végétation plus légère.

Au gonflage, regarde le centre se soulever avant les extrémités. Les suspentes se tendent et la voile peut dépasser le pilote avant de se stabiliser. En vol, après une brève pression sur une commande, le virage continue de se creuser un instant. Avec les deux freins, observe le balancement de la sellette sous la voile.

Une fois la pente dégagée, la caméra de poursuite descend pour montrer le profil de la voile. En vue pilote, lève les yeux pour suivre les suspentes jusqu’aux caissons. En virage, observe le bord de fuite du côté où le pilote tire la commande. Le bouton **Vue dégagée** ou la touche **H** masque les instruments.

Pendant le vol en 3D, touche la **boussole** ou appuie sur **M** pour consulter la carte. Répète le geste pour revenir au paysage. La carte garde le nord en haut. La trace orangée dessine ton trajet. Sur un départ conseillé, les pointillés relient la voile au pré. Si la 3D est indisponible, cette **carte 2D** reste affichée sous les instruments.

1. Choisis **Décoller**. Le gonflage et la course d’élan se font automatiquement. **Interrompre le décollage** reste disponible jusqu’à l’envol.
2. Maintiens **←** ou **→** au clavier ou à l’écran pour virer. Relâche pour redresser la voile. En 3D, glisse sur le paysage pour regarder autour de toi. **C** alterne entre **Vue pilote** et **Poursuite**.
3. Sur la boussole, le haut indique le cap de la voile. La flèche bleue montre d’où vient le vent. Le point blanc suit ta route au sol, décalée par le vent. Si tu vises le pré proposé, rapproche le point blanc du repère orange. La distance et les conseils de direction ne garantissent pas que tu franchiras le relief.
4. Compare la **hauteur** au-dessus du terrain à l’**altitude**. À l’approche d’une pente, tu peux perdre de la hauteur même si tu montes. La vitesse **Air** mesure le déplacement par rapport à l’air, la vitesse **Sol** inclut la dérive.
5. Pour te poser dans le jeu, cherche un terrain ouvert et peu incliné. Garde la voile à plat. Quand le conseil d’arrondi apparaît, vers 1,5 m de hauteur en descente, freine brièvement avec **↓** ou **Freiner**. Un freinage prolongé peut faire décrocher la voile.

Appuie sur **H** ou touche **Vue dégagée** pour masquer les instruments et profiter du paysage. Les alertes restent visibles. Répète le geste pour retrouver les indications. Ouvre la pause avec **Espace**, **Échap** ou **Pause**. Tu peux reprendre le vol, changer de départ ou revenir au refuge ou à l’accueil.

Appuie sur **R** ou touche **Secours** pour déployer le parachute de secours. L’ouverture prend trois secondes. La voile dérive ensuite au vent sans commande de direction. Ce choix est irréversible pour ce vol.

### Lire et écouter l’air

Le [vent local](../crates/pyren3d-terrain/src/paraglider/airflow.rs) change avec les rafales, les brises de vallée et le relief. Le versant exposé au vent peut te porter. Sur l’autre versant, surveille les turbulences. Le soleil chauffe les pentes et la couverture nuageuse atténue cet effet. En 3D, cherche les oiseaux qui tournent ou les petits cumulus pour repérer les thermiques. La température est calculée à ton altitude et le ressenti tient compte de l’humidité et de ta vitesse dans l’air.

L’indication **Thermique**, **Ascendance de pente** ou **Descendance** décrit le mouvement de l’air. Le **Vario** mesure ta propre montée ou descente en m/s. Une faible ascendance peut seulement ralentir ta chute. Quand tu gagnes de l’altitude, les bips deviennent plus aigus et se rapprochent à mesure que tu montes plus vite.

Écoute le tissu au gonflage et le souffle qui suit la vitesse dans l’air. Le sifflement des suspentes change quand tu tires les freins. Si une oreille se ferme, le tissu bat de ce côté puis claque en reprenant sa tension. Utilise **V** ou le haut-parleur pour couper ou réactiver ces sons et le variomètre. Le navigateur garde ce choix pour l’école et pour tes vols en Aventure.

Après le posé, compare la durée, la distance, l’altitude maximale, ta meilleure montée et le meilleur thermique. **Voler à nouveau** te ramène au choix du départ. Pour rejoindre une pente à pied avec ton matériel et conserver la trace dans le carnet, consulte [Marche et vol](aventure-marche.md#marche-et-vol-en-parapente).

**Les conditions sont simulées. Les départs et les prés du jeu ne sont pas des sites de vol vérifiés. Ces indications ne permettent pas de préparer un vol réel.**

### Exercice de précision

Au choix du départ, ouvre **?** puis **Exercice de précision** pour retrouver le défi des trois anneaux.

**Le grand pré** permet de travailler le posé face au vent. **Les lacets** et **La traverse** ajoutent du vent latéral, des changements de cap et des cibles plus petites. Les trois parcours utilisent le [modèle de vol d’Aventure](../crates/pyren3d-terrain/src/paraglider.rs) sur une pente d’exercice.

1. Choisis **Décoller** et laisse la voile se gonfler. La course d’élan est automatique. Freiner à ce stade interrompt le décollage.
2. Vise les trois anneaux avec **Gauche** et **Droite** ou les flèches du clavier. Relâche pour redresser la voile. Les indications de direction tiennent compte de la dérive au vent.
3. Aligne-toi avec le centre de la cible. Quand le jeu indique de freiner, vers 1,5 m de hauteur, maintiens **Freiner**, **↓** ou **Espace** jusqu’au posé. **Échap** met le vol en pause.

Chaque anneau vaut 150 points. Un posé en douceur rapporte 250 points et la précision jusqu’à 300 de plus, pour un maximum de 1 000. Seuls les posés en douceur peuvent établir un record.

## Modifier le parapente dans Blender

La [scène de vol](../tools/paraglider.py) réunit les 44 caissons de la voile, les faisceaux de suspentes, le [casque et la sellette](../tools/paraglider_kit.py) et un parachute de secours à 18 fuseaux. La collection du secours est masquée à l’ouverture. Le jeu y attache le personnage animé d’Aventure. La carte 2D et le petit exercice de précision conservent leurs propres représentations.

Depuis la racine du dépôt, ces commandes créent une [référence du pilote assis](../tools/paraglider_pilot.py), une scène éditable et le [maillage embarqué](../crates/pyren3d-viewer/src/blender/paraglider.mesh). Elles ont été vérifiées avec Blender 5.3.1.

```sh
PYREN3D_PILOT_JSON=/tmp/pilot.json cargo test --locked -p pyren3d-viewer --lib export_blender_pilot
blender -b --factory-startup --python-exit-code 1 -P tools/paraglider.py -- --pilot /tmp/pilot.json --save /tmp/Parapente.blend
```

Dans Cycles, les caméras **Ensemble** et **Pilote** montrent l’effet du soleil rasant, du ciel et du sol sur la toile et l’équipement. La caméra **Sous la voile** regarde vers le haut depuis la sellette. Pour contrôler le contre-jour, active-la et fais pivoter **Soleil** d’un côté à l’autre de la verticale. La collection **Nervures intérieures** contient les [43 cloisons ajourées](../tools/paraglider_ribs.py) qui séparent les caissons. Le mannequin reprend la pose du jeu avec une tenue simplifiée. Pour travailler sans lui, omets la première commande et l’option `--pilot /tmp/pilot.json`. Les deux méthodes produisent le même maillage.

Pour la toile, règle le nœud **Teinte** et le facteur du mélange **Transmission**. Sur les autres pièces, règle la couleur de base du Principled BSDF. L’export lit aussi la rugosité et le caractère métallique. Il calcule les ombres de proximité entre les pièces rigides d’un même ensemble, comme les boucles et les sangles. Garde la propriété `part` des objets et les suspentes en segments de courbe. Les dimensions sont en mètres, X en travers, Y vers l’avant et Z vers le haut. Les nervures partagent leur position avec les points d’attache. Après avoir déplacé un point, ajuste aussi son extrémité de suspente.

Enregistre les retouches puis réexporte la scène.

```sh
blender -b /tmp/Parapente.blend --python-exit-code 1 -P tools/paraglider.py -- --bake
cargo test --locked -p pyren3d-viewer --lib outfit::paraglider
```

### Lumière à travers la voile

En vue pilote, regarde au-dessus des élévateurs. Quand le soleil passe derrière la toile, les coutures restent en place, tandis que les ombres des nervures s’élargissent du côté opposé au soleil. La lumière traverse aussi les trois ouvertures de chaque cloison. L’éclat le plus intense reste dans la direction du soleil. Le relief et les nuages atténuent le faisceau direct.

Au chargement du [maillage](../crates/pyren3d-viewer/src/outfit/paraglider.rs), le jeu associe les points de l’intrados et de l’extrados à la même position sur la corde et l’envergure. Le [rendu en vol](../crates/pyren3d-viewer/src/runner.wgsl) déforme les deux points selon la pression, la torsion et les freins. Pour chaque pixel à contre-jour, il projette la direction solaire dans l’espace entre les deux peaux et atténue le faisceau à chaque cloison rencontrée. La toile diffuse la lumière tout en masquant le décor.

Le calcul temps réel approxime la courbure localement et suit jusqu’à trois cloisons. Il peut différer de Cycles en lumière rasante et dans les grands plis. Les triangles des nervures restent dans Blender. Si tu modifies les positions ou les dimensions des ouvertures dans le script, reporte-les aussi dans `rib_light`. L’ombre portée sur le pilote reste une approximation courbe de l’aile.

### Gonflage et déformation en vol

Le [modèle de la voile](../crates/pyren3d-terrain/src/paraglider/canopy.rs) suit la pression relative, la flexion et la torsion de 44 caissons. Chaque nervure garde sa vitesse de déplacement et de rotation. Les caissons voisins échangent de l’air et se transmettent la tension du tissu. Le vent traversier peut faire monter une moitié plus vite que l’autre.

Le remplissage et la montée se chevauchent. La course attend que la voile soit au-dessus du pilote et que sa pression relative moyenne atteigne 96 %. Sa vitesse de rotation se conserve au passage à la verticale. L’envol dépend ensuite de la vitesse dans l’air et de la portance disponible.

En l’air, un vent uniforme transporte le parapente. Une rafale, un tourbillon ou le bord d’un thermique déforme le profil. Le freinage se transmet progressivement aux différentes suspentes du bord de fuite. Le [moteur de vol](../crates/pyren3d-terrain/src/paraglider.rs) additionne la portance et la traînée le long de l’envergure. L’inclinaison modifie le cap. Le balancement avant-arrière agit sur le vent relatif, la vitesse et le taux de chute. Le moteur découpe chaque image en pas de 1/60 s au plus.

Le [rendu 3D](../crates/pyren3d-viewer/src/runner.wgsl) pose le tissu sur une grille de 104 hauteurs du terrain. Les deux faces du maillage Blender et les ancrages des suspentes suivent les mêmes caissons. L’ombre au sol utilise une approximation de l’arche de la voile. Si tu modifies son profil dans Blender, garde la même répartition des nervures dans le modèle et le rendu.

### Travaux scientifiques et limites

- [Da Cruz Lopes et coll., *Paragliders’ Launch Trajectory is Universal*](https://arxiv.org/pdf/2205.08411#page=2) distinguent le remplissage et la montée de la voile. Le jeu reprend pour la montée une échelle de temps proportionnelle à la racine carrée de la masse en mouvement multipliée par la longueur de suspension et divisée par la traction. Les essais portent sur des ailes monosurface. Le chevauchement des phases est plus marqué sur une double surface.
- [Giammichele et coll., essais en soufflerie](https://www.mdpi.com/2673-4117/6/4/70) montrent le lien entre la déformation du tissu et les efforts aérodynamiques sur un profil gonflable Clark Y. Le jeu applique ce principe aux caissons sans reprendre les coefficients de ce profil.
- [Heatwole, *Parametric Paraglider Modeling*, chapitre 6](https://pfheatwole.github.io/thesis/system_dynamics.html) étudie l’inertie apparente de l’air et la rotation relative de la charge suspendue. Le jeu utilise des oscillateurs amortis pour le tangage et le roulis. Il simplifie le mouvement de la sellette et la masse d’air entraînée.

Les coefficients sont réglés pour le jeu. Les tests comparent notamment les angles obtenus à 20, 30, 60 et 120 images par seconde. Ils vérifient la stabilité numérique. La réponse de cette aile aux commandes et aux fermetures reste à étalonner sur des mesures en vol réel. En multijoueur, les autres pilotes voient une animation simplifiée de ta voile. Le parachute de secours utilise son propre modèle d’ouverture.

## Vérifier les deux modes

Après la [préparation locale](../AGENTS.md#lancer-en-local), vérifie que les tuiles de Maladeta et Chromium pour Playwright sont disponibles. Depuis la racine du dépôt, lance les commandes suivantes.

```sh
cargo test --locked -p pyren3d-terrain --lib paraglider::
cargo test --locked -p pyren3d-viewer --bin wing-school
cargo test --locked -p pyren3d-viewer --lib wing_sites:: -- --include-ignored
node --test crates/pyren3d-viewer/{alpine,adventure-paraglider,wing,wing-audio,wing-map,wing-nav}.test.mjs
(cd crates/pyren3d-viewer && trunk build --release)
node scripts/test-sports.mjs
node scripts/test-wing-massif.mjs
WING_MAP=1 node scripts/test-wing-massif.mjs
```

Les tests Rust comparent aussi deux vols avec les mêmes commandes et le même vent, dont un avec une oreille dégonflée. Ils vérifient le gonflage par vent de travers, les freins, les rafales, la réouverture et la reprise après sauvegarde. Ils contrôlent les horaires du soleil, la recherche d’un cap au point choisi et les motifs de refus. Avec les tuiles, ils contrôlent les décollages au lever et au coucher du soleil, puis les trois approches aux horaires conseillés, sur plusieurs niveaux de détail.

`test-sports.mjs` vérifie la navigation depuis l’accueil et le gardien, l’alpinisme et l’exercice de précision. `test-wing-massif.mjs` pilote le moteur WebAssembly sur le relief du jeu, contrôle un posé près de Villamuerta et vérifie le retour au style et à la partie de départ. Il simule un compte local sur téléphone. Pour ces scripts, `CHROMIUM_PATH` permet de choisir un exécutable local.

Le test du moteur accélère le vol sans afficher les images WebGPU. `WING_MAP=1` le refait avec le moteur en 2D. Pour contrôler le paysage, la carte, les gestes et le son, complète ces essais avec la [recette sur ordinateur et téléphone](aventure-recette.md#parapente).

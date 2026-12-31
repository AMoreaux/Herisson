# Aventure, conditions et cordées

Ces règles décrivent un jeu. Elles ne permettent pas de choisir un itinéraire réel, d’évaluer un glacier sur le terrain ni d’interpréter un symptôme.

## Calendrier et climat du jeu

La marche, le sommeil, le soleil et la météo avancent au même rythme de **×3,25**. Dix minutes réelles valent 32 min 30 s de jeu. Une journée de 24 h dure environ 7 h 23 réelles et une année de 365 jours environ 112 jours et 7 h. Le calendrier est commun à tous les joueurs. Il avance même quand tu fermes le jeu. Les repas et l’affichage suivent l’heure locale du massif, changements d’heure compris.

Le 30 décembre 2026 à 21 h UTC réel correspond au 19 août 2026 à 6 h UTC dans le massif. Le [moteur](../crates/pyren3d-terrain/src/sortie/sim/aventure/climate.rs), le [relais](../crates/pyren3d-viewer/adventure-time.js) et la [migration de l’horloge des cordées](../supabase/migrations/20261230210000_adventure_shared_clock.sql) conservent l’ancien rythme de ×6 avant cet instant pour préserver les dates des rejeux. Une partie jouée sur une ancienne version après cette date retrouve l’heure commune à la mise à jour. Le soleil, la saison et les services peuvent alors changer. Les heures de sauvegarde et les délais de connexion restent en temps réel.

Le générateur commun donne le même temps au navigateur hors ligne et au rejeu pour une même seconde. Un décalage d’horloge sur l’appareil peut donc décaler les conditions. La date détermine le tirage journalier, puis l’heure module le vent, les nuages, les précipitations et la température. L’altitude intervient dans les conditions locales. Le jeu ne télécharge aucune prévision pour ce mode.

| Phénomène | Calage |
| --- | --- |
| Précipitations et température | Normales mensuelles 1994 à 2020 de [Luchon, Météo-France](https://donneespubliques.meteofrance.fr/FichesClim/FICHECLIM_31042012.pdf), environ 118 jours par an avec au moins 1 mm. |
| Ciel dégagé | Environ 84 jours par an selon la [référence régionale de Toulouse-Blagnac](https://www.haute-garonne.gouv.fr/sites/default/files/contenu/telechargement/55452/403825/file/I.%204%20PC11%20-%20Etude%20d%27impact%20sur%20l%27environnement%20partie%201.pdf#page=76). La répartition s’appuie sur les heures de soleil à [Tarbes](https://donneespubliques.meteofrance.fr/FichesClim/FICHECLIM_65344001.pdf). |
| Orages locaux | 37 jours par an parmi les jours humides, d’après la fourchette de 34 à 40 jours relevée dans [le secteur de Capvern](https://www.hautes-pyrenees.gouv.fr/contenu/telechargement/17597/124043/file/EnergieKontor_La_Lande_Capvern_EPA.pdf#page=23). Le jeu les concentre en été, l’après-midi. |

Les références régionales donnent des ordres de grandeur. Les horaires, les intensités et le vent sont des choix de simulation. Pour le spectacle, des éclairs lointains peuvent apparaître en fin de journée (42 % des jours) et des pluies d’étoiles filantes la nuit (45 % des nuits). Les nuages et la lumière peuvent masquer ces effets. Ils respectent la réduction des animations et ne modifient ni les précipitations ni les risques du parcours.

## Comment lire une voie

Le panneau des voies compare les approches des sommets repérés. Le réseau fournit 262 tronçons terminaux pour 101 des 428 sommets, dont les quatre approches nommées ci-dessous. Les 327 autres sommets gardent leurs contrôles locaux sans promesse de voie accessible. Sur toute destination, la prévisualisation GPS examine le trajet réellement calculé depuis le joueur et indique le premier arrêt. Le bouton de calcul ne promet pas de passer par la variante consultée. La distance glaciaire indique la longueur du tracé dans le contour conservé. Le jeu applique séparément les contraintes du matériel, de la lumière et de la cordée.

| Approche | Tronçon analysé | Dans le contour glaciaire | Pente maximale du versant | Axe OSM au-dessus de 50° |
| --- | ---: | ---: | ---: | ---: |
| Portillón Superior, Aneto | 2 612 m | 717 m | 34,4° | 0 m |
| Ibón del Salterillo, Aneto | 1 711 m | 675 m | 35,1° | 0 m |
| Coronas, Aneto | 771 m | 0 m | 44,0° | 10 m |
| Rimaya, Maladeta | 1 030 m | 453 m | 52,6° | 3 m |

[Montaña Segura](https://montanasegura.com/subir-al-aneto-con-seguridad/) distingue les trois approches de l’Aneto et le franchissement final du Puente de Mahoma. La [fiche du versant sud](https://visor.montanasegura.com/ruta/ficha/308) décrit une rampe de glace. La ligne de Coronas manque le polygone archivé. Le jeu conserve donc une zone technique distincte de 52 m de rayon autour du col. La voie de la Maladeta reprend le [couloir de la Rimaya et la crête](https://www.rutaspirineos.org/rutas/pico-maladeta-oriental-y-pico-abadias).

### Recalcul des données

Les lignes et les polygones proviennent de [trails.geojson](../crates/pyren3d-viewer/assets/trails.geojson) et [osm-areas.geojson](../crates/pyren3d-viewer/assets/osm-areas.geojson), © les contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright). La référence du 15 décembre 2026 correspond à leur version dans le dépôt, commit `84b4581`. La date de mesure des limites de glace reste inconnue.

À la racine du dépôt, après génération de `data/tiles/maladeta`, lancer la commande suivante.

```sh
python3 -B crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/extract.py
```

Le [script](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/extract.py) raccorde les voies à leurs nœuds OSM communs. Il écarte les via ferrata comme le GPS. Un segment peut entrer dans le rayon d’arrivée de 25 m sans y avoir de sommet de polyligne. Pour les approches numérotées, la recherche remonte chaque branche du graphe jusqu’au premier sommet de polyligne au-delà de 900 m ou à une extrémité. Elle écarte les fins de sentier de moins de 80 m et regroupe les variantes redondantes. Les quatre voies nommées restent découpées sur leurs nœuds documentés.

Les coordonnées sont projetées au centimètre. L’altitude est interpolée sur les tuiles les plus fines disponibles. Le jeu mesure la pente du versant sur 25 m et contrôle la pente dans le sens de marche avec la sonde de Trail à ±1 m. Une pente élevée dans le sens de la plus grande pente peut laisser un chemin praticable de biais.

| Diagnostic de pente sur le relief du jeu | Approches |
| --- | ---: |
| Axe sans dépassement de 50° | 166 |
| Dépassement et possibilité de lacet local sur chaque pas concerné | 89 |
| Au moins un pas sans solution locale vérifiée | 7 |

Un lacet d’essai décale le milieu du pas de 1, 2, 4 ou 6 m de chaque côté, le long de la courbe de niveau. La sonde vérifie les deux jambes à intervalles d’un mètre au plus. Cela ne crée aucun sentier. La manœuvre peut demander une reprise en manuel, notamment à Coronas et Rimaya. Le résultat ne garantit ni la navigation automatique intégrale, ni le franchissement avec tous les niveaux de détail. Les sept variantes incertaines apparaissent avec un avertissement. Le calcul du minimum d’accès les écarte et conserve au moins une variante étudiée pour chaque sommet desservi.

Le [chargeur commun](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions/terrain.rs) échantillonne chaque segment horizontal à intervalles d’un mètre au maximum. Chaque intervalle est attribué au terrain de son extrémité. La distance est donc une estimation à l’échelle du mètre aux limites des 19 emprises. Elle dépend du tracé dans le jeu. Aucun retrait annuel automatique des glaciers n’est extrapolé.

La fiche indique le total sur glace à venir. Si plusieurs passages se succèdent, elle précise aussi la plus longue traversée continue. En cours de traversée, cette dernière inclut les mètres déjà parcourus sur le même glacier. Le déplacement manuel, le GPS et le rejeu individuel consultent la même grille locale pour la pente, l’altitude et l’exposition. Les approches du carnet partent de leur propre point de départ.

Sur le glacier de l’Aneto, un trajet de 4 m demande deux joueurs même si une autre approche traverse 717 m. À 350 m exactement, deux joueurs suffisent encore. Au-delà, le contrôle passe à trois sur une cellule enneigée ou quand la météo est incertaine. Marcher en sens inverse ajoute des mètres. Une pause, une reconnexion ou un recalcul du GPS conserve la distance. Sortir de l’emprise, entrer sur un autre glacier ou terminer la sortie remet le compteur à zéro. Une sauvegarde antérieure démarre le compteur à sa première reprise. Un repli local sur les traces reste possible sans valider le passage.

Pour la validation collective, la [migration des traversées](../supabase/migrations/20261224120000_adventure_local_ice.sql) conserve la distance de chaque joueur avec sa dernière position dans la cordée. La base mesure les segments entre les positions reçues, dans la limite de 60 m par déplacement. Elle utilise l’enneigement saisonnier local et le moteur peut relever l’effectif pour neige récente ou météo incertaine. Une coupure qui fait expirer l’appartenance au groupe efface la mesure du groupe. La sauvegarde du joueur conserve sa propre progression. Les virages entre deux messages peuvent expliquer de petits écarts. Le [contrôle de la grille](../scripts/adventure_glacier_grid.py) compare la migration au relief embarqué, sans téléchargement.

Quand les expéditions utilisent Cloudflare, le [Worker](../multiplayer/passages.mjs) mesure les segments successifs à partir des positions de la cordée. Il reprend les contours et les cellules d’enneigement des migrations SQL. Après une modification de la grille, régénérer les données avec `node multiplayer/build-terrain.mjs` et les contrôler avec `node multiplayer/build-terrain.mjs --check`. Le déploiement du site ne met pas à jour le Worker. Voir le [guide du relais](aventure-relais.md).

La grille de jeu `relief.bin` contient 400 × 400 cellules de 50 m avec altitude par pas de 20 m, pente et exposition. Le script reconstruit aussi `massif.json` et le bloc de contours de la [migration des passages](../supabase/migrations/20261219125500_adventure_passages.sql). Pour remplacer un relevé après déploiement, créer une nouvelle migration et mettre à jour la date de référence. Les appareils et le moteur de classement partagent les mêmes fichiers embarqués.

Relief Copernicus DEM GLO-30. Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved.

### Diagnostic du terrain dans Aventure

Le [moteur de détection](../crates/pyren3d-terrain/src/sortie/sim/aventure/terrain.rs) décrit le sol et les passages techniques sans ouvrir de voie. Les réponses `info` des vues `advice` et `passages` comprennent une lecture `terrain` à la position du personnage, dans la direction où il regarde. Les plans GPS et les étapes d’expédition fournissent aussi un profil `technical` dans leurs données d’accès. Ces informations sont destinées au moteur et ne déclenchent aucune alerte à l’écran.

Le diagnostic mesure la pente locale signée en degrés, un mètre devant et un mètre derrière, dans l’axe du trajet. Une traversée de niveau peut donc longer un versant très incliné sans déclencher le seuil de pente. La [prévision GPS](../crates/pyren3d-terrain/src/sortie/sim/aventure/supplies/profile.rs) sonde cet angle au moins tous les mètres. Le sol, la neige et la cotation du sentier proviennent des échantillons de matériel espacés de 3 m au maximum. Les limites des sections restent approximatives.

| Priorité | Diagnostic dans le jeu |
| --- | --- |
| Eau | Aucune pente ni section technique pour la nage |
| Au-delà de 50° en valeur absolue | Dépassement de la limite de marche, quelle que soit la surface terrestre |
| Glacier ou sol gelé | Section technique même à faible pente |
| De 30° à 50° inclus, dans les deux sens | Pente raide, avec distinction du rocher et de la neige |
| Sentier coté T4, T5 ou T6 | Sentier technique si aucun des critères précédents ne s’applique |

Le seuil de 30° est une convention de jeu. Le sol reste décrit séparément, notamment pour distinguer éboulis et roche nue. Une absence de données de pente donne `slopeDeg: null`. Les autres indices connus restent utilisables. Aucune cotation d’escalade ne peut être déduite de ce diagnostic.

Le profil regroupe les portions contiguës par type et surface et sépare les montées des descentes pour les seuils de pente. Les 32 premières sections indiquent les distances horizontales depuis le départ (`fromM`, `toM`) et la lecture à la pente absolue maximale (`peak`). Même si `truncated` signale des sections supplémentaires, `firstBeyondWalkingM` donne la distance de la première sonde au-delà de 50° et `missingSlope` signale tout manque de relief terrestre. La pente lissée de l’effort, les refus locaux de déplacement et le premier contrôle bloquant `firstBlock` restent indépendants de ce profil.

### Escalade hors voie

En Aventure, un pas manuel qui dépasse les 50° de la marche peut se transformer en appui d’escalade. Le [contrôle commun au jeu et au rejeu](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/off_route.rs) applique ces règles à chaque pas.

- Les deux appuis doivent être sur de la roche nue cartographiée, hors eau, glacier ou éboulis. La pluie, le sol mouillé, la neige modélisée ou l’orage ferment le passage.
- Il faut deux mains libres et le kit personnel **Voie équipée** avec une corde d’au moins 40 m. Le prêt de l’école ne compte pas. Aux entrées des voies et du câble, les commandes et les exigences habituelles restent prioritaires.
- Le seuil initial est de 60°. Chaque palier de **Technique de corde** ajoute un degré, jusqu’à 64°. En descente, la vitesse de progression le long du rocher est réduite de 20 %. La distance sur la carte est sa projection horizontale.
- La charge sur les bras et les jambes, l’effort, la fatigue et le poids du sac suivent le modèle des longueurs. Le pas ne crée aucun relais et ne valide aucune voie. L’escalade cesse au retour sur une pente de marche.

Ces limites servent à régler le jeu. Le relief et la couverture du sol ne décrivent ni les prises réelles, ni la solidité de la roche, ni les possibilités d’assurage. Sur les sentiers **T1 à T4**, à moins de 60 cm de l’axe, le moteur projette les mesures de pente dans la direction du chemin. Le talus voisin ne déclenche ni marche en crabe, ni ralentissement, ni alerte de dévers. Le seuil de 50° reste valable dans le sens de la marche. Le T4 conserve sa cotation technique. Les règles de matériel et de cordée tiennent toujours compte du versant et de la neige.

En dehors de cette bande, les [appuis exposés](../crates/pyren3d-terrain/src/trail_mode/exposed.rs) limitent également l’allure sur une arête, une vire ou un dévers, y compris quand l’axe de marche reste horizontal. La pente, le déplacement et le dénivelé suivent le même relief de référence, en local et en suivi vérifié. Sur [tout le massif](mdt05.md#permanent-ridge-detail), les appuis et la simulation suivent les mêmes triangles de 4,88 m dès le départ, y compris hors sentier. Ce relief permet de rencontrer un ressaut trop raide en ligne droite alors que le guidage peut encore passer en lacets. Seul le paysage éloigné peut encore changer de résolution. Le pont de Mahomet possède aussi un tracé explicite pour préserver la posture d’équilibre.

### Progression sur une longueur d’escalade

Le moteur Rust `aventure::climbing::Pitch::advance` simule une seconde sur un segment droit défini par deux positions, une technique, une difficulté de jeu entre 0 et 1 et une exigence de corde. Le rocher équipé et le rappel demandent une longueur de corde explicite. Le rappel descend uniquement. La via ferrata et la glace raide utilisent leurs propres équipements. Ces réglages servent au jeu.

L’appelant doit avoir validé le passage, la cordée et les conditions. L’entrée sur la via ferrata de Sacs et les voies équipées est explicite. Le GPS ne déclenche aucune escalade. La limite de marche reste en vigueur. Un refus (équipement, pause, action en cours, position hors du segment ou longueur terminée) laisse la sortie et le sac intacts.

- Le dernier point enregistré dans la sortie suffit pour reprendre avec la même longueur. Le pas est borné au point final. L’appel consomme déjà la seconde de la sortie et du sac. L’horloge civile reste gérée par l’appelant comme en marche.
- La progression suit la distance en trois dimensions. Le carnet garde la distance horizontale. En escalade, y compris hors voie, il compte le gain et la perte d’altitude à chaque seconde simulée sans attendre le seuil de marche de 5 m. Sur une verticale, le temps actif et le dénivelé continuent sans ajouter de mètres horizontaux.
- L’effort choisi, le poids, la difficulté et les fatigues modulent la vitesse. Le moteur utilise le terrain technique pour le coût énergétique et remplace la charge musculaire de marche par celle de la technique. La fatigue immédiate des bras monte plus vite en prise. Les charges profondes et les dommages persistent avec les mêmes règles de récupération et de sauvegarde.
- Au relais, une seconde immobile ordinaire permet de récupérer. La pause du jeu fige la simulation.

### Essayer les décisions d’escalade

Dans **Équipement**, ouvre par exemple la fiche du casque. La rubrique **Matériel emporté pour l’escalade** affiche directement les kits complets et les éléments manquants. Un bouton **Essayer** apparaît pour chaque kit complet correspondant à la fiche, hors rappel. Range les bâtons et, sauf sur glace, le piolet. L’essai utilise une verticale fictive de 12 m. La voie équipée demande une corde de 40 m dans cet exercice.

- Au pied, choisis de grimper, de récupérer une minute ou de quitter la voie.
- En paroi, poursuis la montée ou désescalade depuis ta position. Les bras et les jambes continuent de travailler dans les deux sens.
- Au relais, récupère, désescalade ou termine la voie. Chaque déplacement dure au maximum une minute simulée et s’arrête à l’extrémité atteinte.

L’essai repart de tes jauges et du matériel porté. Il se ferme après 30 minutes simulées ou lorsque tu quittes la fiche. Il n’écrit ni position, ni fatigue, ni récompense dans ta partie. Fermer l’essai en paroi abandonne cette copie. Aucune action de cet essai ne part au serveur.

Le [moteur des décisions](../crates/pyren3d-terrain/src/sortie/sim/aventure/climbing/decisions.rs) déduit les choix des deux extrémités et du dernier point enregistré, même en cas de reprise depuis le haut. Il vérifie l’horloge, l’équipement et les interruptions à chaque seconde.

### Préparer une voie et progresser en paroi

Dans Aventure, la fiche du départ indique la longueur 3D, le dénivelé positif, le matériel et la durée de l’ascension seule. Le jeu tient compte de l’effort, de la charge, des aptitudes et de la fatigue actuelle. Une correction plafonnée estime le ralentissement progressif, pour éviter de simuler des milliers de secondes à chaque ouverture de fiche. L’approche, les pauses et les imprévus restent exclus de l’estimation. Les conditions sont contrôlées à nouveau sur place.

Avec un GPS équipé, **Approche GPS** mène au pied. **Contourner** cherche un chemin de marche vers la sortie en excluant les traversées de la paroi. Si le réseau ne fournit aucun détour compatible, le jeu refuse ce trajet. Les contrôles de terrain continuent à s’appliquer en marchant. Le GPS ne lance jamais l’escalade.

Dans **Personnage**, les quatre aptitudes en paroi et sur glacier ont cinq rangs et prennent effet immédiatement. Les mètres réels du personnage sur le câble ou le rocher améliorent l’économie des bras. La glace entraîne l’alpinisme, le rocher équipé et le rappel entraînent la technique de corde. Seuls les passages en paroi améliorent l’aisance dans le vide.

La marche sur un glacier cartographié entraîne aussi l’alpinisme. Pour 8 m horizontaux parcourus, le personnage gagne 1 m de pratique en terrain facile, 2 m quand la pente locale demande des crampons ou 4 m quand elle demande aussi un piolet. Ces coefficients de jeu donnent plus de poids à la glace raide en paroi, qui rapporte la longueur 3D complète une seule fois. L’équipement porté ne change pas le gain. Les seuils restent à 40, 120, 350 et 900 m de pratique. Chaque rang supplémentaire réduit de 3,5 % la charge de base des bras et des jambes en glace raide. Les sauvegardes conservent les fractions de mètre sans crédit rétroactif. L’essai du sac et la consultation de la carte ne modifient pas la progression.

### Décider pendant un incident en paroi

Les incidents ne sont jamais annoncés dans la préparation. En suivi vérifié, seul le serveur tire l’incident. Une seule décision peut être ouverte à la fois. Une fois l’incident survenu, tu peux t’arrêter pour récupérer sur place ou continuer avec un compromis propre au passage. Les secours restent accessibles. Le bilan conserve le choix, y compris un appel aux secours.

Les durées sont en secondes simulées. L’allure est relative à celle que tu aurais au même instant avec le même effort, la même fatigue et les mêmes conditions. Les pourcentages de charge modifient le travail musculaire ou mental à chaque seconde de grimpe. Ils ne retirent aucun point directement aux jauges.

| Incident | Arrêt | Si tu continues | Effet initial sur la charge |
| --- | ---: | --- | --- |
| Avant-bras tétanisés | 65 s | Reporter le poids sur les jambes à 55 % pendant 150 s | Bras −35 %, jambes +18 % |
| Prise instable | 35 s | Éviter la prise à 60 % pendant 90 s | Bras +15 % |
| Glissade | 45 s | Tester les appuis à 45 % pendant 120 s | Jambes +15 % |
| Chute de pierres | 60 s | Avancer à 40 % pendant 100 s | Mental +20 % |
| Corde coincée | 50 s | Libérer la corde en avançant à 50 % pendant 150 s | Bras +20 % |
| Rocher humide | 45 s | Passer de 35 à 100 % en 180 s | Bras +18 % |
| Blocage dans le vide | 55 s | Passer de 30 à 100 % en 160 s | Mental +35 % |
| Glissade retenue | 20 s | Passer de 70 à 100 % en 60 s | Jambes −10 % |

Dans les trois derniers cas, l’allure et la charge reviennent progressivement à la normale. Le décompte suit l’horloge de simulation, y compris à l’arrêt au relais. La pause du jeu le fige. La marche ne subit aucun de ces modificateurs. Une ancienne sauvegarde avec une décision de progression déjà prise conserve sa demi-vitesse sans charge supplémentaire. Les choix ne consomment aucun matériel et ne changent pas le tracé de la voie.

Sur les Dalles claires, le test impose un incident après la première seconde à 65 % d’effort pour isoler son effet. Au bout de 60 s, reporter le poids sur les jambes donne 1,87 m de progression, 9,4 % de fatigue des bras et 1,8 % de fatigue des jambes. L’ancienne réponse à mi-vitesse donne 1,68 m, 14,3 % et 1,5 %. Le test force la tétanie sur un personnage frais pour comparer les réponses. Il ne mesure pas sa probabilité d’apparition.

Pour comparer les effets sur la première longueur des Dalles claires et vérifier la reprise après sauvegarde, lancer `cargo test -p pyren3d-terrain --lib wall_decision_benchmark -- --nocapture`.

### Assurer au pied, au relais ou au sommet

Sur les cinq voies rocheuses, forme une cordée confirmée. Prépare le kit de voie équipée ou réserve le prêt sur une voie d’initiation. Chaque membre doit toujours avoir son baudrier pour la cordée. La corde de groupe et la corde d’escalade ont des usages distincts. Le kit personnel ne remplace pas l’encordement du groupe.

1. Au pied ou au sommet, place-toi à un mètre au plus du point de la voie, reste immobile avec les mains libres et ouvre la fiche de la voie. En paroi, ouvre **Relais · Choisir** à un relais intermédiaire.
2. Choisis **Assurer** puis le nom du voisin de corde. Dans une cordée de trois ou quatre, seuls les joueurs immédiatement avant ou après toi sont proposés. Chaque assureur prend en charge une personne à la fois. Le signal **Suis-moi** reste un message indépendant.
3. Vérifie la mention **Assurage en cours** au poste choisi. Ton partenaire voit **Assuré** pendant la grimpe ou la désescalade sur la longueur juste au-dessus ou au-dessous de ce poste. Seule une glissade sur cette longueur peut alors devenir une glissade retenue. La probabilité du tirage ne change pas.
4. Choisis **Arrêter d’assurer** ou quitte ton poste pour libérer la corde. Une interruption de la cordée suspend la protection. Vérifie les indications à la reconnexion et réactive l’assurage si nécessaire. Une décision déjà ouverte garde ses conséquences initiales.

À deux sur le Mur école, le second assure le premier depuis le pied. Au relais, le premier assure la montée du second. Ils échangent les rôles pour que le premier rejoigne le sommet. Depuis le sommet, le premier assure le second sur la dernière longueur. À chaque changement, attends la mention **Assuré · Grimper** ou **Assurage confirmé pour la montée** dans la fiche ouverte. Elle disparaît si la protection est retirée. Sur le Rocher de la prairie, les deux extrémités suffisent pour la longueur unique.

Le rappel ne donne pas droit à la retenue. Sur la via ferrata et la glace, les règles de groupe précédentes restent en vigueur. L’assurage n’ajoute ni dépense de matériel ni fatigue spécifique à l’assureur. La tension de corde continue de dépendre de la distance horizontale dans le jeu.

La [migration d’assurage](../supabase/migrations/20261223110000_adventure_belay.sql) doit être appliquée après celles du suivi et des expéditions pour activer les commandes. Elle vérifie la place, le voisinage, la position au relais et la présence récente dans le groupe. La [migration des relais rocheux](../supabase/migrations/20261223123000_adventure_rock_anchors.sql) ajoute ensuite le Mur école et l’Éperon des vents. La [migration de reprise](../supabase/migrations/20261223140000_adventure_belay_reconnect.sql) vient après celle des relais rocheux. Elle annule l’assurage de la cordée dès qu’un membre revient après au moins trois secondes sans mise à jour, même si personne n’a observé la pause. La place dans la cordée suit toujours son délai distinct de 180 secondes. Les clients à jour distinguent le choix **Assurer** du renouvellement automatique (`renewBelay`). Ce dernier ne peut prolonger qu’un accord encore actif au même relais, avec le même partenaire et la même composition de cordée. Les clients plus anciens ne transmettent pas cet indicateur et leurs demandes restent traitées comme des choix explicites.

Appliquer ensuite la [migration des extrémités](../supabase/migrations/20261223163000_adventure_belay_endpoints.sql). Elle complète la liste privée des six relais par les cinq pieds et les cinq sommets. Les positions et les droits des relais existants restent inchangés.

Le [test des relais](../scripts/test-adventure-belay.sql) présente chaque poste d’assurage rocheux du catalogue à la fonction de groupe dans une base locale. Sans suivi vérifié, le moteur local contrôle le kit et la position partagée reste déclarative.

En suivi vérifié, le serveur exige aussi un passage de l’assureur au même poste avec le kit prêt, confirmé par sa propre simulation dans les 15 dernières secondes réelles. Le délai de synchronisation peut retarder la confirmation. Le serveur ignore les pas antérieurs à l’activation et recontrôle le droit à la retenue avant l’écriture. Si l’assureur quitte son poste pendant le calcul, le lot est recalculé avec l’état actuel de la cordée. Les partenaires ne reçoivent ni inventaire privé ni tirage futur.


#### Vérifier le réglage du jeu

Lancer `cargo test --locked -p pyren3d-terrain --lib -- wall_benchmark wall_exposure_benchmark sacs_both_directions --nocapture`. Pour les profils de référence équipés, à effort constant et sans pause ni incident, le test tolère un écart de 15 % sur chaque montée. Les temps sont exprimés en secondes de simulation avant accélération.

| Voie | Estimation initiale sans fatigue progressive | Estimation corrigée | Montée simulée | Descente simulée |
| --- | ---: | ---: | ---: | ---: |
| Dalles claires | 529 | 783 | 745 | 312 en rappel |
| Pilier roux | 1 054 | 2 064 | 2 088 | 908 en rappel |
| Rideau bleu | 837 | 1 474 | 1 528 | 3 968 en désescalade |
| Sacs | 4 914 | 12 776 | 12 813 | 16 683 sur câble |

Sur les quatre voies ajoutées, le même test donne les durées suivantes en secondes. Les 56 variantes supplémentaires du test étendu restent sous 15 % d’écart. Le maximum est de 12,1 % à la deuxième montée de l’Éperon, sans repos après la descente.

| Voie | Prévision | Montée simulée | Descente simulée |
| --- | ---: | ---: | ---: |
| Rocher de la prairie | 281 | 266 | 96 en rappel |
| Mur école | 468 | 441 | 170 en rappel |
| Éperon des vents | 2 352 | 2 389 | 1 027 en rappel |
| Orgues de givre | 1 328 | 1 377 | 3 554 en désescalade |

Ces parcours servent à étalonner le calcul. L’écart peut varier avec les profils et les arrêts. Le test d’exposition isole dix minutes sur rocher à fatigue fixe avec 1 000 graines déterministes. Il relève 151 parties avec incident au sec et 294 sous la pluie. Ces chiffres décrivent le jeu uniquement.

#### Équilibrage après une marche d’approche

Sur les huit voies, une frontale limite le ralentissement lié au manque de visibilité. Le vent réduit progressivement l’allure entre 35 et 90 km/h de rafales. Les deux effets cumulés coûtent au plus 30 % de vitesse dans le jeu. Le froid et la pluie agissent déjà sur la physiologie et les risques. Au-dessus de 65 % d’effort, la moitié du supplément se traduit en vitesse, car la pose des appuis prend du temps. Le moteur physiologique reçoit toujours la consigne entière.

Sur le rocher comme sur la glace, un orage ou des rafales d’au moins 90 km/h ferment le départ et empêchent d’entamer la longueur suivante. En cours de longueur, le personnage peut finir ou revenir sur ses pas. À un relais intermédiaire, le repos et la retraite restent possibles. Le rappel reste réservé au rocher. Ces seuils décrivent uniquement les règles du jeu.

La fiche de préparation utilise la même allure que la simulation. À faible effort sur le rocher, elle réduit le surcoût prévu pour la fatigue des bras. Après la marche, elle tient compte de la fatigue des jambes et, sur glace, de celle des bras après le port du piolet. Cette correction est plafonnée à 20 % et s’atténue quand les bras sont déjà épuisés.

Lancer `cargo test --locked -p pyren3d-terrain --lib -- extended_wall --nocapture`. Le [test de cohérence](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/rock/tests/balance.rs) compare 111 ascensions sans tirage d’incident. Il couvre les efforts de 45, 55, 65 et 85 %, les rangs de départ et maximum, 3 040 g de matériel supplémentaire, deux heures de marche à 1 m/s, la nuit avec et sans éclairage, la pluie, le froid, les rafales et un scénario combiné. Sept remontées suivent immédiatement une descente. Sacs est exclue de ce dernier essai de longue durée.

Sur les 47 scénarios comparés à la version `6e93a789`, la moyenne des erreurs absolues relatives passe de 6,1 % à 4,1 %. Le dénominateur est la durée simulée dans chaque version. Les huit essais supplémentaires couvrent l’effort intermédiaire et la combinaison marche, charge, nuit et intempéries. Les 55 écarts du catalogue initial restent sous 15 %, avec un maximum de 14,0 % à Sacs à 45 % d’effort. Ce sont des contrôles de cohérence interne à météo fixe, sans validation terrain.

| Situation | Prévision avant / simulation avant (s) | Prévision après / simulation après (s) |
| --- | ---: | ---: |
| Pilier roux à 45 % | 3 624 / 2 514 | 2 529 / 2 514 |
| Rideau bleu après deux heures de marche | 1 726 / 2 095 | 1 996 / 2 095 |
| Pilier roux de nuit sans éclairage | 2 064 / 2 091 | 2 612 / 2 641 |
| Pilier roux à 85 % | 1 399 / 1 438 | 1 673 / 1 718 |

### Via ferrata de Sacs

Sur la carte 3D d’Aventure, sélectionne **Via ferrata de Sacs** puis **Indiquer le cap**. La boussole indique le départ à vol d’oiseau. Rejoins-le à pied. Le GPS de marche ne calcule aucun trajet sur le câble.

Dans le jeu, porte le casque et le baudrier, garde la longe de via ferrata dans le sac et range les bâtons et le piolet. À moins de 6 m de l’une des extrémités, avec au plus 15 m d’écart vertical, choisis **Sacs · Grimper** en bas ou **Sacs · Désescalader** en haut. Un orage ou de fortes rafales ferment l’entrée. La progression suit ensuite le tracé à l’effort choisi. **Demi-tour** inverse le sens à la prochaine seconde de simulation. La marche reprend à la sortie. Les commandes de déplacement libre, de changement de tenue et de bivouac sont indisponibles sur la voie.

Le [tracé de jeu](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/sacs.rs) reprend les 35 points du chemin 379620529 de [trails.geojson](../crates/pyren3d-viewer/assets/trails.geojson), © contributeurs OpenStreetMap, ODbL. Les coordonnées projetées restent fixes. Chaque altitude est arrondie au centimètre sur les triangles du [relief permanent](mdt05.md#permanent-ridge-detail). Le premier segment part de la position réelle du personnage. Entre les points de référence, le moteur mesure environ 351 m horizontaux, 333 m de D+ et 6 m de D−. Ce modèle simplifié sert uniquement au jeu.

La sauvegarde conserve le segment, le sens et le point d’entrée. En suivi vérifié, chaque ordre indique le sens et l’effort pour une seconde. Le serveur recalcule la position, les charges et les récompenses. Une reprise retrouve le même segment. Un secours termine le parcours. Pour vérifier le rejeu avec les tuiles générées, lancer `cargo test --locked -p pyren3d-terrain --bin adventure sacs -- --ignored`.

### Règles des passages

- En Aventure, un creux du relief peut retenir un névé si son altitude et son exposition le placent au-dessus de la [limite de neige du mois](../crates/pyren3d-terrain/src/sortie/sim/aventure/climate.rs). À 2 975 m en août, une nuit sèche à −1 °C ne suffit donc pas à déclencher le conseil de crampons ou à ralentir la marche. La neige récente, le gel sur sol humide et les glaciers cartographiés gardent leurs propres effets. La marche, le diagnostic du terrain, le profil GPS et le rejeu vérifié appliquent la même règle.
- En marchant, le conseil indique la surface rencontrée et l’inclinaison du versant en degrés à l’entrée du passage, après prise en compte de la longueur de corde. Le pourcentage du tableau de bord suit la direction de marche. En traversée, il peut donc rester faible sur un versant raide. Le conseil disparaît en quittant le passage si le matériel n’est plus nécessaire. Le [rendu de la neige](meteo.md#premières-neiges) donne un repère visuel à l’échelle du versant.
- Le GPS et le carnet précisent quel terrain justifie les crampons. L’altitude du sommet ne suffit pas à les ajouter à la liste de préparation. L’aperçu du trajet peut aussi signaler le premier risque de glissade, qui peut précéder le passage le plus exigeant.
- La [matrice de matériel](../crates/pyren3d-terrain/src/physio/materiel.rs) détermine le besoin de crampons et de piolet. Le conseil tient compte de la compatibilité du modèle porté avec le terrain, même en solo sur un névé. Les contrôles saisonniers du jeu hors glacier commencent à 2 500 m sur les versants d’au moins 20°. Les pas réels conservent aussi les contrôles physiques du simulateur.
- Sur les traversées glaciaires retenues, il faut au moins deux personnes. Il en faut trois après 350 m continus sur le même glacier si la cellule est enneigée ou la météo incertaine. Le jeu estime l’enneigement par mois du jeu, altitude, exposition et neige récente. L’état connu demeure en mémoire si la météo manque. Le carnet distingue les données récentes, le cache, l’absence de météo et les scénarios. L’horodatage indique le dernier téléchargement connu. Une réponse de repli ne lève pas une fermeture existante.
- Les zones finales de 80 m à l’Aneto et 105 m à la Maladeta nécessitent deux personnes toute l’année. Trois antécimes de l’Aneto, nœuds OSM 5003473125, 5003473130 et 5003473129, partagent cette obligation. Toutes leurs approches étudiées traversent la crête et chacune a un contrôle final de 35 m. Les zones recouvrent entièrement le rayon du tampon. Le col de Coronas demande du matériel même quand la traversée de glace cartographiée est nulle. Un orage ou des rafales à partir de 90 km/h ferment les passages contrôlés.
- L’éclairement combine le soleil du moteur, une approximation astronomique de la lune, la nébulosité et la réflexion de la neige. Sous 55 % de lumière ambiante, le jeu conseille une frontale en mode éco sur les passages techniques. Sous 20 %, il recommande le réglage standard. À découvert, la vitesse reste plafonnée en faible lumière. Le trajet initial vers La Rencluse n’exige aucune frontale.
- La [même évaluation](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/conditions.rs) contrôle les segments GPS et les déplacements manuels, même hors sentier. Les règles locales de pente et de terrain du simulateur s’appliquent en plus aux pas réels. Pour la marche et le rejeu individuel, le matériel reste un conseil. Les règles d’effectif et les fermetures météo continuent à bloquer le passage.

### Validation collective sur glace

Sur un glacier contrôlé ou au col de Coronas, chaque membre doit avoir des crampons chaussés et un piolet en main pour faire valider le passage en cordée. Les deux modèles doivent couvrir les usages « glacier » et « pente raide » du catalogue du jeu. La préparation, les raccourcis du refuge et la proposition de sac utilisent les mêmes compatibilités. Les équipements rangés ou laissés au coffre ne comptent pas.

Sur ces passages et les crêtes contrôlées, chaque membre doit allumer sa frontale quand le soleil descend sous −2° à l’Aneto dans le jeu. À −2° exactement, la frontale reste facultative. Ce seuil de jeu correspond à la moitié de la contribution solaire au calcul de la lumière. Il suit les saisons sans dépendre de la météo reçue sur chaque appareil, de la lune ou des ombres locales. Une frontale chargée et allumée en mode éco satisfait cette règle même si la visibilité justifie le mode standard. La fiche décrit les conditions du moment. Elles peuvent changer avant l’arrivée sur place.

Synchronise ton équipement avant d’entrer dans le passage. Le serveur lit chaque sauvegarde et peut refuser la validation même si tu as pu avancer. Si le jeu exige un retour, rejoins le dernier point confirmé avant de reprendre. Les autres membres ne reçoivent pas le détail de ton inventaire.

La [migration du matériel glaciaire](../supabase/migrations/20261224100000_adventure_glacier_gear.sql) recalcule la colonne des sauvegardes existantes. Elle requiert PostgreSQL 17 ou plus et un verrou de table pendant le recalcul. Le [test de cohérence](../scripts/test-adventure-glacier.sql), exécuté par `bash scripts/test-adventure-party.sh`, compare les couples du catalogue à la validation serveur. Lors d’un ajout de modèle compatible, actualiser la projection SQL dans une nouvelle migration.

## Imprévus et reprise

Le [journal des imprévus](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/events.rs) utilise la graine du départ, la seconde simulée et le type d’incident. Le moteur Course fournit les probabilités de base. Aventure ne sélectionne pas son ancien multiplicateur de difficulté. Un arrêt ne produit ni chute, ni ampoule, ni crampe.

Une chute exige **deux conditions simultanées**. Le personnage doit se trouver sur un terrain exposé et dépasser l’allure adaptée à ses appuis. Si une condition manque, le risque de chute est nul. Le moteur ne tire rien à l’arrêt.

| Terrain | Pente minimale dans le jeu |
| --- | --- |
| Descente sèche ordinaire | 35 % |
| Montée ou pente locale du versant, même en traversée | 50 % |
| Pierrier, neige, pluie, visibilité sous 40 % ou rafales dès 60 km/h | 25 % |
| Glacier sans crampons adaptés | 15 % |

Sur glacier, des crampons chaussés sans usage glacier ou sans usage pente raide quand la pente le demande donnent la même adhérence que des pieds sans crampons. L’alerte précise si le modèle est inadapté. Le piolet reste contrôlé séparément.

Le moteur retient la pente la plus forte entre le trajet et le relief local disponible. Il mesure la vitesse horizontale sur la dernière seconde simulée. La limite de base en m/s vaut 1,95 moins 1,6 fois la pente exprimée en fraction, bornée entre 0,75 et 1,55 m/s. La perte de capacité des jambes la réduit progressivement, jusqu’à 55 %. Le sol, la visibilité et les rafales peuvent encore la réduire. Une consigne élevée sans vitesse excessive ne suffit jamais.

Au-delà de la limite, l’excès de vitesse et la fatigue augmentent la probabilité et la gravité. Un même tirage détermine le niveau. Sauf sur glacier sans crampons adaptés, un dévissage demande au moins 45 % de pente. Le délai de protection après un incident empêche les incidents en chaîne, mais laisse les alertes d’allure actives. Le jeu conserve les circonstances et le conseil au moment du faux pas. Ces seuils sont des réglages de jeu.

En solo local, la glissade suit le gradient du relief avec friction, sans créditer de distance. Elle respecte les murs, l’eau et les limites des passages. En cordée ou sous contrôle du serveur, la position reste celle de la simulation partagée.

Le port de chaussures modifie le risque d’ampoule. La crampe utilise l’effort, les jambes, l’endurance et le dénivelé. Les troubles digestifs suivent le modèle nutritionnel. L’alerte d’altitude compare la montée récente et l’exposition prolongée, indépendamment de l’aptitude permanente.

Le coup de chaleur simulé demande 10 minutes consécutives avec au moins 40 points de chaleur de plus que de froid. Le curseur de la [jauge thermique](vetements.md#lire-la-jauge-thermique) se trouve alors à 70 % de la barre ou plus. Une tendance positive peut simplement indiquer que le personnage se réchauffe après avoir eu froid. Ni la tendance, ni la tenue, ni la température extérieure ne suffisent à déclencher cet incident. Une surcharge durable reste possible de nuit. Lorsque le soleil est sous l’horizon, seuls le ralentissement et l’arrêt sont proposés.

Les durées enregistrées avec l’ancienne règle vestimentaire repartent de zéro. Les anciennes questions de chaleur locales encore ouvertes sont écartées à la reprise. En suivi vérifié, le serveur conserve ses décisions déjà ouvertes.

Un dévissage ouvre le [décompte des secours](aventure-marche.md#appeler-les-secours-du-jeu). Pour les autres imprévus, une décision en attente suspend la progression. Sa réponse identifiée active une limite de vitesse ou un arrêt chronométré. Un objet emporté peut réduire cet arrêt à dix secondes. Les réponses sans achat restent disponibles. La sauvegarde inclut les compteurs d’exposition, la question, sa réponse, la durée et les consommations. Le bilan conserve les épisodes après le sommeil ou le secours.

## Exposition au froid

Le [moteur Aventure](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/cold.rs) lit la [charge thermique commune](../crates/pyren3d-terrain/src/physio/thermal_load.rs) à chaque seconde de jeu, y compris à l’arrêt. Les [seuils de jeu](aventure-marche.md#quand-le-personnage-a-froid) remplacent le choix imposé au bout de dix minutes, qui se répétait même avec une charge modérée. Les décisions déjà enregistrées par le serveur restent disponibles jusqu’à leur résolution.

La fatigue thermique modifie déjà le coût de l’effort. À partir des frissons, le surcoût de locomotion supplémentaire augmente linéairement jusqu’à 0,60. Au-delà de 65 %, le multiplicateur de risque de chute passe progressivement de 1 à 2. À 85 %, la marche s’arrête et le décompte des secours commence. Un retour par les secours ou après un décès interrompt le suivi vérifié. Le bilan conserve le motif de l’arrêt.

Au refuge, pendant le repos ou sous couverture, la cible de froid tombe à zéro et la récupération suit la courbe habituelle. La couverture expire après 900 secondes de simulation et deux protections ne se cumulent pas. La jauge de chaleur reste indépendante. Ces paramètres d’équilibrage ne changent pas les règles du mode Course.

## Fonctionnement d’une cordée

Sur la carte 3D, touche le nom bleu d’un joueur visible en extérieur puis **Rejoindre**. Le jeu recalcule le trajet depuis ta position à chaque déplacement signalé par le joueur. Le trajet doit emprunter le réseau de sentiers et rester entièrement sur ta carte, y compris les accès au départ et à l’arrivée. Les secteurs parcourus, observés ou couverts par tes cartes comptent. Si aucun chemin ne convient, le jeu conserve ton trajet actuel. Une fois en route, tu t’arrêtes si le joueur disparaît ou si son nouveau trajet sort de la zone connue. À moins de 30 m, le jeu passe automatiquement en mode **Suivre**, même si l’autre joueur attend sur place. Une commande manuelle annule aussi le rendez-vous.

À moins de 30 m, ouvre le volet **Activité et guidage** et touche le nom du joueur. Si plusieurs joueurs sont proches, la ligne indique leur nombre. Si tu fais déjà partie d’un groupe, touche **Voir le groupe** ou **Voir la cordée** pour accéder aux rencontres. Choisis **Inviter** pour envoyer une invitation valable 60 secondes ou **Suivre** pour marcher automatiquement derrière le joueur. Pour un membre du groupe, touche son nom puis **Suivre** sur sa fiche.

Le personnage suit les positions partagées à son propre rythme. Il garde environ deux mètres de recul sur le trajet, attend quand l’autre s’arrête et repart avec lui. La fréquence des positions et les obstacles peuvent le faire prendre du retard. La marche respecte le terrain, l’effort et les contraintes de cordée. Une touche de direction, une nouvelle destination sur le terrain ou **Ne plus suivre** te redonne la main. Le suivi s’arrête aussi si l’un de vous entre dans un refuge ou cesse d’être visible.

L’invitation publique transporte un identifiant temporaire. Chaque utilisateur connecté accepte de rejoindre le groupe sur place. Pour former une cordée, chaque membre confirme ensuite son encordement. Le serveur vérifie la place dans le massif et le personnage du compte, les baudriers, la présence de corde et la proximité. L’accès collectif exige deux à quatre personnes. Chaque corde apporte 30 m, répartis entre les membres voisins. Le moteur ralentit le joueur qui s’éloigne dans le dernier cinquième du brin et autorise son rapprochement. Le premier peut proposer sa place à un autre membre à l’arrêt.

Une [expédition de groupe](aventure-marche.md#partir-en-groupe) utilise ce même groupe. La [migration des expéditions](../supabase/migrations/20261222130000_adventure_expeditions.sql) vérifie la session et la place, puis coordonne les accords pour un objectif et un refuge donnés. L’aperçu privé contrôle le destinataire, l’émetteur, le refuge, le jeton et sa date d’expiration avant de transmettre l’identifiant de l’objectif. Le destinataire calcule localement le trajet et ses besoins. Un changement de proposition invalide les anciens accords. Le jeu de chaque participant contrôle le refuge et applique la commande habituelle de départ. Le serveur compare les réussites déclarées par chaque jeu au compteur individuel du départ. Le compteur et l’identifiant du dernier succès survivent au rechargement. Un abandon ne les modifie pas. Le joueur reste dans le groupe social et sort du décompte de l’expédition. La réussite exige encore au moins deux participants. Un membre qui quitte le groupe est retiré du décompte, avec la même règle d’effectif. Cet état privé sert au suivi collectif et ne délivre aucun reçu de sommet, droit de passage ou gain supplémentaire.

Le canal privé appelle la [fonction de groupe](../supabase/migrations/20261219122000_adventure_party.sql) toutes les 240 ms lorsqu’un groupe est actif. Le [banc réseau](aventure-reseau.md) mesure cette cadence avec dix comptes. Une coupure suspend les déplacements. La reconnexion avant 180 secondes réelles conserve la place. À expiration, le serveur réévalue les membres et le portage. La trace de repli remonte au dernier point hors contrôle. Le classement refuse un franchissement par repli, même si le jeu autorise ce retour. Une impossibilité de repli peut ouvrir un secours gratuit, toujours sur confirmation.

Le serveur conserve les 428 positions de référence, le franchissement des cinq zones finales et les heures d’arrivée. La même cordée doit atteindre le même sommet en 60 secondes réelles au plus. Une interruption ou un changement d’effectif remet la fenêtre à zéro. Un nouvel arrivant doit avoir lui-même franchi le contrôle. Le reçu collectif autorise le tampon. La première ascension encordée de chaque sommet rapporte 30 gouttes par personnage, en plus de la prime individuelle éventuelle.

En extérieur, un marcheur peut voir un autre boire, manger, s’équiper, remettre un objet, monter ou plier son camp. La présence utilise le même créneau que la marche et transmet uniquement la phase du geste et sa pause éventuelle. Le moteur rejoue la pose sur le squelette du partenaire. Le montage utilise les dimensions d’une tente de référence pour placer les mains. Le modèle du camp, son emplacement et le contenu du sac restent locaux. Les gestes de repos ne sont plus émis. Un partenaire utilisant une version antérieure peut encore en afficher. Une pose sans nouvelle confirmation expire après six secondes au plus. Les mouvements réduits masquent ces animations distantes.

En cas de fatigue, ouvre **Voir le groupe** ou **Voir la cordée** dans **Activité et guidage** et choisis **Demander un accompagnement**. Seuls les partenaires du groupe reçoivent la demande. Ils peuvent ouvrir **Aider** puis choisir **Rejoindre pour aider** par les sentiers connus, ou **Marcher à son rythme** à proximité. Le volontaire suit alors tes déplacements et s’arrête quand tu t’arrêtes. Chacun garde la main sur sa marche. La demande disparaît après 60 secondes, à la déconnexion ou avec **Merci, ça va**. **Ne plus suivre** arrête le suivi déjà lancé. Se reposer, boire et manger passent toujours par les actions habituelles. La demande seule ne change aucune jauge.

Sur la fiche d’un partenaire, choisis **Proposer une barre**, une autre ration ou **Proposer 150 ml d’eau**. Le destinataire choisit d’accepter ou de refuser. Pour l’eau, il indique sa flasque. Le jeu écarte les contenants avec de l’eau non traitée ou une pastille en attente et demande de terminer le mélange en cours. Le [contrôle des flasques](../supabase/migrations/20261227102600_adventure_water.sql) s’applique aussi aux inventaires vérifiés. Une remise confirmée peut déclencher un geste bref de la main. Aucun geste visible ne valide un transfert.

Les dons concernent une ration ou 150 ml d’eau. Si tu tiens une purée en main et que tu en as deux autres dans le sac, tu donnes celle que tu tiens. Les deux autres restent dans le sac.

Les trois modèles de corde permettent de s’encorder. Seule la corde classique de 30 m peut être prêtée. Les modèles Club et léger restent personnels. Les trois baudriers comptent uniquement lorsqu’ils sont portés. Les partenaires doivent être à l’arrêt, à 5 m maximum l’un de l’autre. Le serveur verrouille les deux sauvegardes dans le même ordre, contrôle les révisions et le stock, puis écrit le débit et le crédit dans une transaction. Une seconde livraison du même identifiant reste sans effet. La ration ou la corde arrive dans une main libre. L’eau exige une capacité disponible dans le contenant choisi. Le transfert laisse chaque flasque à son propriétaire. Une corde prêtée est indisponible chez son propriétaire et sa masse compte uniquement chez le porteur. Sa restitution la replace en réserve. Si un compte disparaît pendant le portage, la sauvegarde restante récupère sa corde ou retire celle qui ne lui appartient pas.

Le serveur contrôle chaque segment avec les 19 polygones archivés, la zone de Coronas, les crêtes finales, la saison du jeu à Madrid et les articles de la dernière sauvegarde. Pour la validation de nuit, [PostgreSQL](../supabase/migrations/20261224161600_adventure_daylight.sql) et le [Worker](../multiplayer/daylight.mjs) reprennent la [position solaire du moteur](../crates/pyren3d-terrain/src/sun.rs) à partir de leur propre horodatage converti en heure du jeu. Le passage est jugé au moment du contrôle. Un décalage entre la préparation et la réception du signal peut faire franchir le seuil. Les délais de présence et d’arrivée restent en temps réel. Les clients fournissent les positions, le contrôle du relief, la météo locale et la luminosité précise. Ils n’établissent pas de preuve indépendante d’une performance sportive. Les essais locaux ne mesurent ni la charge d’un massif public ni la latence de la connexion sur le terrain.

### Mise à jour des échanges d’eau et de rations

Sur une base de test Supabase, appliquer les [migrations Aventure](../scripts/adventure_migrations.py) dans l’ordre chronologique. Après [la reprise de session](../supabase/migrations/20261226115847_adventure_handoff.sql) viennent le [contrôle de l’eau](../supabase/migrations/20261227102600_adventure_water.sql) puis le [décompte des portions en main](../supabase/migrations/20261227131500_adventure_hand_portions.sql). Vérifier la chaîne dans une base jetable avec `bash scripts/test-adventure-party.sh --party-only` et PostgreSQL 17 ou supérieur.

Ces migrations conservent la signature de la fonction privée `adventure_transfer_pack` et les droits des clients. Cette fonction vérifie les flasques du donneur et du destinataire dans la transaction commune aux sauvegardes ordinaires et au suivi vérifié. Le serveur refuse l’eau non traitée et toute flasque avec une pastille en attente, qui doit rester vide. Les contrôles existants de capacité, mélange, révision, accord et unicité du transfert sont conservés. Les anciennes sauvegardes restent lisibles.

Sur Cloudflare, vérifier les échanges du [Worker](../multiplayer/supplies.mjs) avec `node --test multiplayer/supplies.test.mjs`. Mettre à jour le serveur d’échanges utilisé avant le site. Un ancien serveur peut compter toute la pile dans les mains ou perdre la répartition des portions lors d’un don.

## Contrôles locaux

```sh
cargo test --lib -p pyren3d-terrain aventure
cargo test --lib -p pyren3d-terrain race_events
node --test crates/pyren3d-viewer/adventure-party.test.mjs crates/pyren3d-viewer/adventure-conditions.test.mjs
bash scripts/test-adventure-party.sh
bash scripts/test-adventure-verified.sh
```

Le [scénario PostgreSQL](../scripts/test-adventure-party.sh) requiert les exécutables locaux de PostgreSQL. Il lance une base temporaire isolée, sans écoute TCP, et y applique les migrations de sauvegarde, d’admission, de cordée, de passages et d’expéditions. Les tests couvrent les accords au refuge, le rôle du chef, la dernière arrivée et l’interruption du groupe. Ils contrôlent aussi les accès de compte, les changements d’effectif, les seuils de 60 et 180 secondes, la dernière ration, le prêt d’une corde et la reprise depuis un ancien appareil.

### Mesurer dix sessions SQL

Le [banc de charge](../scripts/bench-adventure-party.py) utilise Python 3, la bibliothèque partagée `libpq` et les exécutables PostgreSQL `initdb` et `pg_ctl` dans le `PATH`. Si le système ne trouve pas la bibliothèque, rendre aussi `pg_config` accessible. Lancer sous un compte non privilégié sur un système disposant de sockets Unix.

```sh
python3 scripts/bench-adventure-party.py --short
python3 scripts/bench-adventure-party.py
```

Le script crée une base temporaire privée, désactive l’écoute TCP et applique les migrations de sauvegarde, d’admission, de cordée, de records, de passages et d’expéditions. Il ouvre dix connexions SQL indépendantes, vérifie le refus d’une onzième place et contrôle les droits de lecture. Les cordées de quatre, quatre et deux joueurs transmettent chacune une position par membre toutes les 400 ms. La période initiale dure 8 secondes en mode court ou 60 secondes par défaut. Le premier joueur perd ensuite sa connexion pendant 6 secondes. Le test vérifie l’arrêt de sa seule cordée, la récupération de sa place et une nouvelle confirmation commune au sommet.

Les percentiles et le maximum mesurent la durée des appels locaux à PostgreSQL via `libpq`, en millisecondes. Les comptes, positions et sauvegardes sont synthétiques. Le parcours court accélère les déplacements pour atteindre les zones de contrôle. Les mesures excluent le réseau, l’authentification distante, la diffusion Realtime et le rendu 3D. Une erreur de requête ou un contrôle non satisfait interrompt le test.

### Maintenir le catalogue des voies

Le [catalogue version 1](../crates/pyren3d-terrain/voies.v1.json) regroupe les parois fictives et le câble de Sacs. Les coordonnées sont des triplets en mètres dans le repère du jeu, est, nord puis altitude, sur la grille fine permanente. L’identifiant historique `maladeta-4` désigne la base commune du catalogue. Les départs du Mur école, de l’Éperon des vents et des Orgues de givre reprennent un point des chemins OpenStreetMap 444306945, 1214409735 et 398181690 respectivement. Le Rocher de la prairie part au bord du chemin OpenStreetMap 398306623. Le test `wall_anchors_follow_the_reference_relief` contrôle la proximité du sentier au départ et l’altitude de chaque point sur le terrain de référence. Le câble reprend le chemin OpenStreetMap 379620529, © les contributeurs OpenStreetMap, ODbL. Ses sommets décrivent les segments du câble, y compris les courtes descentes. Seuls les points intérieurs des parois sont des relais.

Le [compilateur du catalogue](../crates/pyren3d-terrain/voies.rs) produit les constantes Rust à la compilation. Le champ facultatif `school` autorise le prêt sur une voie rocheuse prévue pour une corde de 40 m. Il vaut faux par défaut. Le serveur et le navigateur embarquent les mêmes données, disponibles hors ligne. Une modification nécessite de reconstruire les deux exécutables. Le moteur conserve la responsabilité des règles de progression, de la météo, du matériel et des incidents.

Pour ajouter une paroi au jeu, renseigner dans `walls` un identifiant unique en lettres minuscules et tirets, un nom, une difficulté de 0 à 1 et les points dans l’ordre de montée. Utiliser `kind: "ice"` pour la glace. Pour `kind: "rock"`, indiquer dans `ropeM` une longueur de corde entière de 60 m maximum, au moins deux fois la longueur en trois dimensions du plus long rappel. Les accès doivent rester distincts.

Ajouter l’identifiant **à la fin** du [registre des sauvegardes](../crates/pyren3d-terrain/voies.ids.txt). Les trois premiers indices restent ceux des Dalles, du Pilier et du Rideau. Réordonner le JSON est permis. Réutiliser un indice ou déplacer un point peut invalider une partie en cours. Prévoir une migration des sauvegardes avant de modifier une géométrie existante. Sacs conserve son format de sauvegarde distinct.

Pour chaque voie rocheuse, prévoir une migration SQL qui reconnaît tous ses points et leurs clés `identifiant:numéro`. Le pied porte le numéro 0, les relais suivent dans l’ordre et le sommet porte le numéro de la dernière longueur. La base vérifie indépendamment la position de l’assureur. Le catalogue ne modifie aucune base au moment de la compilation.

- `cargo test --locked -p pyren3d-terrain --test voies` vérifie le format et la stabilité des indices.
- `cargo test --locked -p pyren3d-terrain --lib -- wall_benchmark sacs_both_directions` contrôle les temps et les trajets.
- Avec les tuiles de Maladeta, `cargo test --locked -p pyren3d-terrain --bin adventure camp_tests:: -- --ignored` rejoue les départs. Avec PostgreSQL local, `bash scripts/test-adventure-verified.sh` contrôle aussi les relais.

### S’entraîner au refuge

Dans un refuge gardé, consulte la rubrique **École de montagne** chez le gardien pour essayer [l’alpinisme et le parapente](sports-montagne.md). L’école prête le matériel dès l’Hospice de France. En parapente, tu peux choisir une pente sur la carte et [régler l’heure de départ](sports-montagne.md#choisir-lheure-de-départ). Essaie **Lever** et **Coucher** au même endroit pour comparer le vent et la lumière.

L’heure choisie vaut uniquement pour le vol. Le calendrier commun d’Aventure suit son cours et ton personnage reste au refuge avec son sac. Les essais ne valident aucun sommet et ne s’ajoutent pas au carnet de vol.

Pour décoller en cours d’expédition, suis les règles de [Marche et vol](aventure-marche.md#marche-et-vol-en-parapente). Il faut alors rejoindre la pente avec ton propre équipement et tenir compte des conditions du moment.

### Voies équipées et rappel

Les cinq voies rocheuses du [catalogue](../crates/pyren3d-terrain/voies.v1.json) sont fictives. Les repères, relais et exigences de matériel sont inventés pour le jeu. Ils ne donnent aucune indication sur les possibilités d’escalade sur place.

| Voie | Longueurs | Relais intermédiaires | Corde minimale dans le jeu |
| --- | ---: | ---: | ---: |
| Le Rocher de la prairie | 1 | 0 | 40 m |
| Le Mur école | 2 | 1 | 40 m |
| Les Dalles claires | 2 | 1 | 40 m |
| Le Pilier roux | 3 | 2 | 60 m |
| L’Éperon des vents | 3 | 2 | 60 m |

Dès l’Hospice de France, va chez le **Gardien** et choisis **Emprunter le kit gratuitement** sous **Initiation à l’escalade**. Sans sommet ni achat préalable, le jeu fournit sur place le matériel de montée et de descente pour deux voies. La réservation reste active à la reprise de la partie. Tu peux l’annuler auprès du gardien. Elle prend fin quand tu entres à nouveau dans un refuge, en cas de secours ou de décès.

Au pied du Rocher de la prairie en solo, la commande [Grimper prise par prise](escalade.md) te permet de contrôler les quatre appuis sur la voie d’initiation. La [fatigue des bras](escalade.md#lire-la-fatigue-des-bras) accumulée en Aventure se retrouve sur les deux jauges dès le départ.

Pendant cette montée manuelle, [l’adhérence des prises](escalade.md#choisir-ses-prises-selon-la-météo) suit les précipitations à ton altitude, l’humidité du rocher et la neige fraîche. Les pinces marquées d’une goutte demandent davantage d’effort que les gros bacs. La montée classique et le rappel conservent leurs règles habituelles.

Pour une première montée, cherche **Le Rocher de la prairie** sur la Boucle de l’Hospice, à environ 210 m à vol d’oiseau de la porte du refuge. Sa longueur unique monte de 11 m. Tu peux ensuite descendre en rappel ou désescalader. Tu peux assurer un partenaire depuis le pied ou le sommet.

Pour découvrir les relais, choisis **Le Mur école**, à environ 340 m à vol d’oiseau du parking de La Besurta et à 4,3 km de l’Hospice. Ses deux courtes longueurs offrent 16 m de dénivelé. **L’Éperon des vents**, plus à l’est, demande davantage d’endurance avec 42 m de dénivelé. La deuxième longueur dépasse 20 m en trois dimensions et impose la corde de 60 m pour le rappel dans le jeu.

Sur la carte, sélectionne la voie puis **Indiquer le cap**. Vérifie la réservation sur la fiche de la voie ou le kit **Voie équipée** dans ton sac, libère tes mains et rejoins le pied à moins de 4 m avec au plus 7 m d’écart vertical. Deux cordes courtes ne se cumulent pas. L’orage et les fortes rafales ferment l’entrée.

- **Grimper** engage une seule longueur. **Demi-tour** inverse la progression sur cette longueur.
- Au relais, le personnage s’arrête et récupère tant que la simulation avance. Tu peux rester sur place, grimper, désescalader ou descendre en rappel.
- Le rappel part du haut ou d’un relais et exige le kit **Rappel**. Une fois engagé, il va jusqu’au prochain relais ou au pied. Aux deux extrémités, la marche reprend.

Le suivi vérifié transmet uniquement l’action et l’effort par seconde. Le serveur retrouve la voie depuis la position et contrôle le matériel. La sauvegarde conserve le point d’entrée, la longueur et l’action en cours, y compris au repos. Avec les tuiles générées, lancer `cargo test --locked -p pyren3d-terrain --bin adventure rock_replay -- --ignored`.

### Cascade de glace en Aventure

**Le Rideau bleu** compte deux longueurs et un relais. **Les Orgues de givre** commencent à 2 400 m dans le jeu et proposent trois longueurs plus courtes avec deux relais. Ces cascades sont fictives. Les tracés et les conditions ci-dessous sont des règles de jeu. Ils ne décrivent ni un itinéraire ni la qualité de la glace sur le terrain.

Sur la carte, choisis une cascade puis **Indiquer le cap**. Dans le sac, vérifie le kit **Glace raide**. Le jeu exige le casque, le baudrier et les crampons compatibles équipés, le piolet compatible en main et les bâtons rangés. La descente se fait en désescalade. Le rappel reste réservé aux voies de rocher.

L’entrée aux deux extrémités est possible de décembre à février dans le calendrier du jeu. Le moteur vérifie la météo à jour, l’absence d’orage et de fortes rafales, ainsi que l’altitude du gel au niveau du pied de la cascade ou plus bas. Sur place, **Glace fermée** permet de consulter le motif.

Si les conditions changent en paroi, tu peux terminer la longueur ou faire demi-tour. Au relais, tu peux toujours récupérer ou redescendre. Avant de repartir vers le haut, le moteur vérifie à nouveau les conditions. La reprise et le suivi vérifié utilisent les mêmes règles. Le test `cargo test --locked -p pyren3d-terrain --bin adventure ice_replay -- --ignored` utilise le relief de Maladeta et la météo hivernale du jeu.

### Barre de passage

À l’entrée d’une voie ou de la via ferrata de Sacs, la barre propose **Ouvrir le sac** quand le moteur détecte un équipement incomplet ou des mains occupées. En paroi, elle indique la longueur, le matériel mobilisé et les mètres jusqu’au prochain relais ou ancrage dans le sens de marche. La jauge avance par longueur, à partir de la position sur le segment. Elle recule en redescendant. En rappel, le demi-tour est indisponible. Une fermeture au relais conserve les choix de retraite.

Sur ordinateur, ces commandes rejoignent les mains et les poches. Sur mobile, elles restent au-dessus des volets pendant le balayage. En terrain exposé sans voie définie, l’indication d’appui dure le temps où les mains sont mobilisées.

### Journal des passages en paroi

Dans **Carnet > Journal > Escalade**, le dernier passage est visible dès l’ouverture du journal. Si tu en as déjà effectué plusieurs, choisis un passage pour voir la date de départ dans le jeu, la durée totale et les distances parcourues en grimpe, en désescalade et en rappel. Le journal garde les 20 derniers passages. Si celui que tu consultes quitte la liste, la fiche du plus récent s’affiche. Le [journal](../crates/pyren3d-terrain/src/sortie/sim/aventure/journey/climb_log.rs) mesure les distances le long de la paroi. Le profil de sortie conserve sa distance horizontale habituelle. Sur la via ferrata, le sens du câble détermine la technique, même quand un segment redescend brièvement.

Le jeu conserve les 20 derniers passages terminés, du plus récent au plus ancien. L’historique est privé et fonctionne aussi en exploration libre, indépendamment du chronomètre de sortie. Les essais du sac et les tentatives d’entrée refusées ne créent aucune fiche.

- Atteindre l’autre extrémité termine une montée ou une descente. Revenir au point d’entrée indique un demi-tour. Un secours interrompt le passage.
- Les passages au relais comptent chaque arrivée, y compris au retour. Le temps passé au relais et les autres arrêts sont séparés du temps en mouvement. Une pause du jeu fige tous ces compteurs.
- Reprendre une partie en paroi poursuit la même fiche. Pour une sauvegarde antérieure au journal, seules les mesures depuis la reprise sont disponibles. La fiche signale ces données partielles.

## Progression alpine en jeu

Le carnet indique l’altitude du début du tronçon, son dénivelé positif cumulé sur les sommets de la trace et la distance avant la première emprise de glace. Les variantes Portillón Superior, Ibón del Salterillo, Coronas et Rimaya décrivent les tracés de référence. Le GPS recalcule son propre chemin depuis le personnage. Les conditions indiquées sont celles du jeu à la consultation. Le carnet ne révèle aucun tirage d’incident.

La pente du versant et celle du dernier pas distinguent les lacets, le dévers et la descente. Le joueur garde la direction. Le moteur estime la glace vive, la neige dure, fraîche, profonde, transformée ou humide et la croûte de regel selon le mois, l’exposition, le soleil, les précipitations et le niveau de gel. Le regel est une approximation instantanée, sans historique du manteau neigeux. Les estimations de surface modulent la marche et ne lèvent aucune obligation de cordée.

Les mollets en montée, les quadriceps en descente et les chevilles en dévers contribuent à la fatigue des jambes. Le piolet sollicite les bras et le glacier demande de la concentration. Chaque rang supplémentaire d’alpinisme ajoute 2 % au plafond de vitesse et retire 4 % à la surcharge alpine. Une cellule de 10 m de côté crédite au plus 20 m de marche par sortie, avant pondération. La mémoire conserve les 1 024 dernières cellules distinctes enregistrées. Les distances de passage restent intégrales.

Les accessoires du sac s’activent automatiquement en jeu. Les raquettes servent en neige profonde sous 18° hors glacier et hors rampe, sans crampons chaussés. Les guêtres complètent les chaussures, les bottes soulagent les chevilles. La sonde réduit les interruptions sur pont de neige, les broches sur glace vive avec piolet et le kit de mouflage en cordée avec baudrier porté. Les trois cordes de marche de 30 m et les piolets existants conservent leurs compatibilités. La réserve ne procure aucun effet.

Sur glacier, une fixation desserrée, une glissade, un pont fragile, une crevasse, un piolet échappé, le brouillard ou une rafale peuvent imposer une décision. Le choix entraîne un arrêt ou une limitation temporaire d’allure, inscrits au journal. Le tirage dépend des mètres parcourus et de la seconde simulée. La reprise conserve la question et une réponse ne peut être appliquée deux fois.

Le Worker et PostgreSQL tiennent compte du refus local en plus de leurs propres contrôles. Après un refus en mouvement, il faut se rapprocher du point de retour et revenir à moins de 3 m ou à 3 m exactement. Rester immobile ou se reconnecter ne suffit pas. Le serveur de groupe suit les segments entre positions reçues. Le rejeu individuel reste nécessaire pour valider la trace détaillée.

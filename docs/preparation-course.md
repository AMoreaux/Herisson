# Préparer une course

Pour organiser une [compétition sur la boucle de l’Aneto](competition-aneto.md), utiliser le serveur de jeu. Le guide ci-dessous couvre la préparation en solo.

## Accueil et navigation

Sur l’accueil, **Rejoindre La vallée** ouvre directement le mode Découverte à La Besurta, face à l’Aneto. Tu peux te déplacer librement, sans itinéraire ni fiche athlète. Sur téléphone, ce bouton ouvre l’atlas des sentiers. **Préparer une sortie** ouvre le choix du tracé sur ordinateur avec le parcours du jour présélectionné. Sur téléphone, le bouton ouvre le catalogue. Clique sur le **Parcours du jour** pour passer directement à sa météo.

Le **parcours du jour** change à minuit, heure de Paris. Le navigateur conserve la sélection de la journée et évite de proposer deux jours de suite la même boucle quand il connaît le choix de la veille.

La sélection privilégie les parcours dont le point haut ne dépasse pas 2 500 m en hiver et 3 000 m au printemps et en automne. En été, toutes les altitudes sont à égalité. Les prévisions [Open-Meteo](https://open-meteo.com/) au point haut de chaque boucle modulent ce choix. La neige, le gel et le vent fort défavorisent les parcours en altitude. La pluie et la chaleur favorisent les parcours courts. Les orages réduisent la priorité du parcours concerné.

Si les prévisions sont indisponibles ou incomplètes, la rotation suit la saison seule pour la journée. Cette suggestion concerne le jeu et ne permet pas d’évaluer la sécurité d’une sortie en montagne.

La carte météo du solo tient compte de l’heure de scène et de la position de départ. Sur les compétitions, la température dépend de l’altitude du parcours. Les scénarios secs de compétition restent fixes dans le temps. L’averse évolue pendant la course.

Dans **Itinéraire**, les quatre cartes illustrées et le catalogue donnent directement accès aux **Conditions météo** du parcours choisi. La sélection commune au solo et aux compétitions compte 150 tracés de 5 à 330 km, retour compris. Les quatre boucles illustrées en font partie. La recherche les retrouve aussi. Cherche un lieu ou filtre par distance, départ et type de trajet. Le filtre de distance trie les résultats du plus court au plus long. La liste présente 24 résultats par page et conserve les filtres au retour de la préparation. Les anciens liens comme `#preparer/aneto` ouvrent maintenant `#course/aneto`.

La sélection comprend 138 parcours de moins de 40 km et 12 grandes boucles d’environ 45, 50, 60, 72, 85, 100, 120, 145, 170, 205, 250 et 330 km. La **Grande ronde de la Maladeta** part du parking de l’Hospice de France. Elle vise la distance et le dénivelé du [TOR330](https://torxtrail.com/fr/tor330-tor-des-geants/) sur le réseau pyrénéen du jeu. Les étapes sont reliées par les sentiers du massif et le dénivelé est calculé sur le relief du jeu. Environ 107 km de la grande ronde réutilisent des tronçons déjà parcourus.

Sur ces 12 boucles, le jeu remplit les contenants et remplace les portions consommées tous les 5 km. Prévois donc de l’eau et des vivres dans ton sac de départ. Le temps de remplissage compte dans le chrono. Ces ravitaillements sont fictifs. La projection en solo peut durer jusqu’à 150 h simulées. Les parcours personnalisés conservent leurs propres limites.

**Compétitions** regroupe les courses privées et le partage de parcours.

**Athlète** réunit les mesures, les neuf aptitudes sur 100 et la frise des zones cardiaques. Modifie les valeurs sur place ou utilise les boutons Strava et COROS pour comparer les estimations de tes activités. Les modifications partagent un seul brouillon. « Enregistrer » et « Annuler » apparaissent dès qu’une valeur change et disparaissent si tu rétablis les valeurs de départ.

Sous la frise, **Sudation et estimations** affiche ta VO₂max en altitude et tes allures en zone 2. Laisse le taux de transpiration sur **Auto** si tu ne l’as jamais mesuré. Si tu saisis ton taux en litres par heure, précise la température ressentie et l’intensité de l’effort lors de cette mesure. Le jeu adapte ensuite les pertes en eau aux conditions de chaque sortie. Efface le taux pour revenir au calcul automatique.

À l’étape **Alimentation**, choisis ta réserve de glucides au départ. Le choix s’applique à la prévision et à la simulation de cette course. À la prochaine préparation, tu retrouves la valeur initiale de ton profil. Les vivres dans le sac se règlent séparément.

Avec ton accord, le compte synchronise aussi le sexe et les zones cardiaques. Les modes **Réserve**, **% FC max** et **Personnalisées** sont conservés avec les cinq limites en bpm pour le dernier mode. Pour reprendre d’anciens réglages locaux, ouvre la fiche sur l’appareil qui les possède. Les valeurs déjà enregistrées sur le compte restent prioritaires, y compris « Non renseigné » et « Réserve ». Ces données restent privées et ne figurent pas sur le dossard.

Le portrait et le personnage 3D sont déterminés automatiquement par le champ facultatif « Sexe », sans effet sur la simulation. « Non renseigné » conserve les apparences par défaut. Le jeu ignore les anciens réglages manuels. Dans la fiche Athlète, le pseudo et l’avatar de compétition sont modifiables à tout moment. Le compte Supabase les synchronise sur les appareils connectés. À la création du compte, le jeu réserve un pseudo unique. Si tu effaces ton pseudo, le jeu t’attribue un nom automatique disponible. Chaque nouveau dossard reprend ce choix à l’inscription et le conserve dans le classement. L’avatar illustré est indépendant du personnage 3D.

La migration `20261216210000_athlete_appearance.sql` ajoute les préférences d’apparence au profil privé. Sans consentement à la sauvegarde du profil ou sur une installation sans cette colonne, le choix reste local. Ces préférences ne sont pas diffusées aux autres joueurs.

Sur ordinateur, le sac se prépare avec l’itinéraire. Le dernier bilan disponible reste accessible depuis **Itinéraire**. Sur téléphone, choisis la météo puis copie le lien pour reprendre la préparation sur ordinateur. Les quatre boucles illustrées conservent leur carte et leur profil sans charger la 3D.

Les aperçus utilisent le relief complet et un temps de marche indicatif. Le configurateur recalcule les données à la résolution disponible et tient compte du profil. La sélection se trouve dans `crates/pyren3d-terrain/src/discover/selection.rs`. Après une modification, régénérer aussi [les données de compétition](competition-aneto.md). Pour actualiser les quatre boucles et le catalogue après un changement de relief ou de sentiers, depuis la racine avec les tuiles Maladeta détaillées en place, lancer les deux commandes suivantes.

```sh
cargo run -p pyren3d-terrain --example home_routes > crates/pyren3d-viewer/assets/home-routes.json
cargo run -p pyren3d-terrain --example home_routes -- --catalogue > crates/pyren3d-viewer/assets/itineraries.json
```

## Configurer une simulation

Sur ordinateur, sélectionne **Tracé** pour modifier le parcours. « Créer un itinéraire » ouvre directement le tracé sur mesure. « Filtres et tri » affine les résultats par durée, dénivelé, altitude, difficulté, matériel, type de destination ou accès à l’eau.

« Explorer en 3D » permet de courir librement depuis le départ du tracé sans fiche athlète. « Préparer » mène au choix de la météo, du matériel, de l’eau, de l’alimentation et de l’intensité. Les kits complètent le brouillon sans modifier les quantités déjà saisies. « Personnaliser dans le catalogue » donne accès aux articles individuels. Seul le lancement enregistre le sac.

### Vérifier la nuit et le sac au départ

À l’étape **Départ**, la projection utilise ton profil, le tracé et l’intensité choisie. Elle additionne les périodes entre coucher et lever du soleil à l’heure simulée du massif. Si la projection s’arrête avant l’arrivée, la durée de nuit reste inconnue. La luminosité de la vue 3D peut rester fixe pendant que l’horloge avance.

Avec les **Imprévus** activés, compare cette durée à l’autonomie de la frontale dans le mode choisi. Chaque rechange ajoute une charge complète. La frontale s’allume et s’éteint automatiquement au passage de la nuit et du jour. Vérifie aussi le remplacement des piles à la panne. La prévision ne tient pas compte des futurs incidents, des arrêts pour changer les piles ni des ralentissements dus à l’éclairage.

Les conseils tiennent compte de la météo échantillonnée chaque minute à l’altitude du coureur simulé. Selon les conditions, vérifie l’imperméable, le coupe-vent, la couche chaude et les réserves d’eau. Les descentes à partir de 8 % méritent une attention particulière si tu prévois un effort élevé. **Réaliste** et **Aventure** proposent les mêmes décisions. Seules les chutes et les ampoules deviennent plus fréquentes en Aventure. Ces conseils laissent le départ libre.

## Parcours de vérification

1. Dans **Itinéraire**, choisir le refuge de la Renclusa, rechercher « Paderna » et filtrer les boucles. Ouvrir Pico de Paderna et vérifier que la météo et le bon parcours apparaissent ensemble. Survoler le profil pour repérer les montées sur la carte.
2. Essayer « Sur mesure » avec le Collado de la Renclusa puis l’Ibón de Villamuerta. Inverser les étapes et désactiver le retour. Le chemin suit les sentiers. Un tronçon sans liaison, une étape consécutive identique ou un total supérieur à 40 km empêche le départ. La limite est de huit étapes.
3. Choisir la pluie, une veste portée, des bâtons, deux flasques pleines de 500 ml et trois Maurten Gel 100. Vérifier 1 L et 75 g de glucides. Les points d’eau sont numérotés sur la carte à l’étape Hydratation. Leur position est donnée au premier passage.
4. Compléter la fiche athlète. L’estimation de marche est remplacée par une estimation personnalisée à 65 % d’intensité. Les alertes restent indicatives.
5. Sélectionner une intensité et un multiplicateur de vitesse. Lancer la simulation. Vérifier le tracé, la météo, l’effort et les réserves. Le sac suit les règles de synchronisation habituelles du compte.
6. Terminer la sortie et consulter le bilan. Vérifier qu’il se rouvre dans **Athlète**. Refaire une préparation et revenir à la fiche avant le départ. Le sac enregistré et le mode météo initial doivent être conservés.

## Comparer deux stratégies

À l’étape Départ, cliquer sur « Garder cette prévision pour comparer » après une projection qui atteint l’arrivée. Modifier l’intensité ou le sac. Observer les écarts de temps, d’eau et de réserve par rapport à la référence. Un changement de tracé ou de profil efface la référence. Le terrain et les limites physiologiques peuvent réduire l’effort tenu. Le multiplicateur règle seulement la vitesse de lecture.

Le déroulé simule le parcours en gestion automatique avec le profil actif, le contenu du sac et la météo du scénario. Sélectionner une prise ou une alerte pour la situer sur la carte et sur le profil. Le bouton des alertes passe à la suivante. Selon la cause, un raccourci rouvre l’étape à modifier. En cas d’interruption, les chiffres correspondent au point d’arrêt.

Le plan alimentaire utilise la durée de référence à 65 % et le stock de glucides. La projection utilise l’intensité choisie et les règles de la sortie pour convertir le plan en portions. En mode « Me demander », les décisions peuvent modifier les temps, les stocks et les événements qui suivent.

## Tester une décision

Pendant une pause sur alerte, la fenêtre explique ce qui vient de se passer. L’encadré **Impact** précise l’effet dans la simulation ou le coût de l’action proposée. Les durées d’arrêt tiennent compte des contenants à remplir et des achats prévus au refuge. La lecture de l’alerte ne fait pas avancer le chrono.

1. Choisir la pluie, une veste imperméable dans le sac sans la porter et le mode « Me demander ». Quand il pleut, vérifier la proposition d’enfiler la veste et son coût de 30 secondes. Refuser ne doit pas déclencher une nouvelle proposition à chaque seconde de la même averse.
2. Pendant une pause, modifier la cible. Le chrono reste arrêté. Entrée active le choix sélectionné et Espace passe la proposition. En mouvement, changer la cible sur le tableau de bord.
3. Sur une boucle assez longue avec trois gels de 25 g, accepter une portion. Vérifier qu’il reste deux gels, soit 50 g. Les réserves de glycogène et les glucides encore en sac sont deux indicateurs distincts.
4. Dans un scénario froid, partir avec un maillot léger et sans couche de rechange. Après cinq minutes continues dans l’état « Froid », vérifier que l’alerte affiche le ralentissement réel de la recharge du souffle (jusqu’à 30 %). La fatigue accumulée diminue progressivement au retour au chaud.

## Vue immersive sur ordinateur

En survol, « Outils » donne accès aux traces, aux sentiers, aux joueurs et au profil. Le carnet naturaliste reste accessible avec Maj + N. Les préférences proposent deux styles visuels (Illustré et Photo) et trois niveaux de qualité (Automatique, Économie et Haute).

La météo se choisit pendant la préparation ou en exploration libre. En survol, ouvrir « Météo » à côté de « Réglages ». À pied en exploration, ouvrir « Commandes », cliquer sur la température puis sur « Modifier la météo ». En course, les conditions restent consultables. L’interface de course apparaît au démarrage effectif de la sortie en mode Réaliste.

| Commande | Effet |
| --- | --- |
| 3 et 4 | Boire une gorgée ou manger une portion du sac en course. |
| 5, 9 et 0 | Mettre ou retirer les trois premiers vêtements du sac. Chaque vêtement supplémentaire reste accessible au clic sous l’intensité. |
| 6, 7 et 8 | Utiliser les crampons, les bâtons ou le piolet. Seuls les objets emportés apparaissent. Une coche indique les objets portés et la progression s’affiche sur la case utilisée. |
| J et K | Diminuer ou augmenter l’intensité d’un point. |
| Auto | Lancer le suivi du tracé, mettre en pause ou reprendre. |
| Vitesse à côté du chrono | En solo, choisir de ×1 à ×50 en manuel ou en automatique. Reprendre la main ramène à ×1. Les compétitions restent en temps réel. |
| Tab depuis le terrain | Mettre en pause et projeter la suite du tracé. Quand une commande a le focus, Tab conserve la navigation au clavier. |
| B | Ouvrir ou fermer les actions du sac. Le temps simulé continue. |
| Espace | Mettre en pause, reprendre ou passer la proposition de la carte de décision. |
| Menu « … » | Choisir la gestion des décisions, passer en manuel ou changer de caméra. |

Les jauges au-dessus de « Mesures » se lisent de la même façon. Plus la barre est pleine, plus le coureur a de la marge. Ouvrir « Mesures » pour comparer son état aux stocks du sac.

- **Hydratation** mesure la marge avant le seuil de déshydratation du simulateur. La barre remonte à mesure que le coureur absorbe l’eau, si l’apport dépasse les pertes.
- **Glucides** suit le glycogène restant. Après digestion, un gel ralentit la consommation de cette réserve. Les quantités à absorber ou à digérer sont indiquées à côté des jauges.
- **Thermique** suit le froid et la chaleur accumulés. La tendance compare la même charge sur une minute. La légende précise la cause actuelle, le détail indique aussi le confort vestimentaire. Les degrés indiquent la température de l’air.
- **Fraîcheur** correspond à 100 % moins la fatigue la plus élevée parmi le cardio, les jambes, les bras, le mental et la digestion. Le facteur dominant apparaît à côté de la jauge.

Le profil affiche le dénivelé positif restant calculé sur les échantillons de la simulation. Les points d’eau et refuges sont des repères géographiques. La projection utilise la série météo chargée pour la sortie, le temps courant et le sac déjà entamé. Elle suppose une gestion automatique pour la suite, même si les décisions sont interactives. En manuel, l’état du sac reste disponible, sans heure d’arrivée projetée.

Pour contrôler l’isolation du calcul, lancer une sortie, consommer une portion, ouvrir Stratégie, essayer Z1 puis Z3 et fermer avec Échap. La cible initiale et le stock entamé sont conservés. Une course déjà en pause reste en pause. Refaire le test avec « Reprendre en Z3 » et vérifier la cible à la reprise. En cas de manque d’équipement, le point d’arrêt remplace l’arrivée estimée.

## Maintenance

Le module `course.js` dialogue avec `src/app_discover/course.rs`. Le moteur Rust reste responsable du réseau, des estimations, de la validation du sac et de la sortie. La carte et le profil dans `course-map.js` utilisent les coordonnées locales du massif. Le relief statique se régénère avec `tools/course-relief.mjs` après création des tuiles détaillées MDT05, selon la commande en tête du script. Les crédits figurent dans `assets/CREDITS.md`.

Les contrôles locaux couvrent notamment `cargo test --workspace` et `node --test crates/pyren3d-viewer/*.test.mjs`. Le test du parcours complet nécessite un navigateur de bureau avec WebGL2.

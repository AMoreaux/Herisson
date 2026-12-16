# Préparer une course

Pour organiser une [compétition privée sur la boucle de l’Aneto](competition-aneto.md), utiliser le serveur de jeu. Le guide ci-dessous couvre la préparation en solo.

## Accueil et navigation

Le **parcours du jour** change à minuit, heure de Paris. Le navigateur conserve la sélection de la journée et évite de proposer deux jours de suite la même boucle quand il connaît le choix de la veille.

La sélection privilégie les parcours dont le point haut ne dépasse pas 2 500 m en hiver et 3 000 m au printemps et en automne. En été, toutes les altitudes sont à égalité. Les prévisions [Open-Meteo](https://open-meteo.com/) au point haut de chaque boucle modulent ce choix. La neige, le gel et le vent fort défavorisent les parcours en altitude. La pluie et la chaleur favorisent les parcours courts. Les orages réduisent la priorité du parcours concerné.

Si les prévisions sont indisponibles ou incomplètes, la rotation suit la saison seule pour la journée. Cette suggestion concerne le jeu et ne permet pas d’évaluer la sécurité d’une sortie en montagne.

Depuis **Courses**, choisir un parcours pour consulter sa carte, son dénivelé et son profil altimétrique. Sur ordinateur, « Configurer la simulation » ouvre la préparation du parcours choisi.

« Partager le parcours » copie uniquement une adresse de la forme `#preparer/aneto`. Le lien ouvre directement la carte du parcours partagé. **Amis** donne également accès aux joueurs du monde ouvert sur ordinateur. **Athlète** ouvre le profil, le sac et le compte sur ordinateur. Sur téléphone, **Explorer** donne accès à la carte en relief et au profil altimétrique sans télécharger le moteur 3D.

Les aperçus utilisent le relief complet et un temps de marche indicatif. Le configurateur recalcule les données à la résolution disponible et tient compte du profil. Pour actualiser les quatre boucles après un changement de relief ou de sentiers, depuis la racine avec les tuiles Maladeta détaillées en place, lancer la commande suivante.

```sh
cargo run -p pyren3d-terrain --example home_routes > crates/pyren3d-viewer/assets/home-routes.json
```

## Configurer une simulation

Sur ordinateur, « Préparer ma course » puis « Configurer la simulation » sélectionne la boucle dans le configurateur. « Ma préparation » revient à sa carte. Pour partir d’un autre itinéraire, ouvrir « Créer une course » dans **Explorer** ou ajouter `#course` à l’adresse de l’application.
« Monde ouvert » rend la main au rendu 3D. Le brouillon du sac est local à l’écran et disparaît à la fermeture.
Le profil enregistré dans sa propre fenêtre reste disponible.

## Parcours de vérification

1. Choisir le refuge de la Renclusa, rechercher « Paderna » et filtrer les boucles. Survoler le profil pour repérer les montées sur la carte.
2. Essayer « Sur mesure » avec le Collado de la Renclusa puis l’Ibón de Villamuerta. Inverser les étapes et désactiver le retour. Le chemin suit les sentiers. Un tronçon sans liaison, une étape consécutive identique ou un total supérieur à 40 km empêche le départ. La limite est de huit étapes.
3. Choisir la pluie, une veste portée, des bâtons, deux flasques pleines de 500 ml et trois Maurten Gel 100. Vérifier 1 L et 75 g de glucides. Les points d’eau sont numérotés sur la carte à l’étape Hydratation. Leur position est donnée au premier passage.
4. Compléter le profil dans la fenêtre habituelle. La durée de marche de Tobler est remplacée par une estimation personnalisée à effort constant en Z2. Les alertes sont indicatives. La zone choisie à la dernière étape pilote la simulation dès le départ.
5. Sélectionner Z3 et ×5. Lancer la simulation. Vérifier le tracé, la météo, la zone, la vitesse et les réserves dans le mode Réaliste. Le sac est enregistré avec les règles de synchronisation habituelles du compte.
6. Refaire une préparation et sortir par « Monde ouvert » avant le lancement. Le sac précédent et le mode météo initial doivent être conservés.

## Comparer deux stratégies

À l’étape Départ, passer de Z2 à Z3 avec le même sac. Vérifier la plage de fréquence cardiaque ou de réserve de VO₂, la durée simulée, l’eau restante et les réserves de glycogène. La zone est une consigne. Le terrain et les limites physiologiques peuvent réduire l’effort tenu. Le multiplicateur ×1 à ×50 règle seulement la vitesse de lecture.

Le déroulé simule le parcours en gestion automatique avec le profil actif, le contenu du sac et la météo du scénario. Sélectionner une prise ou une alerte pour la situer sur la carte et sur le profil. Le bouton des alertes passe à la suivante. Selon la cause, un raccourci rouvre l’étape à modifier. En cas d’interruption, les chiffres correspondent au point d’arrêt.

Le plan alimentaire utilise la durée de référence en Z2 et le stock de glucides. La projection utilise la zone choisie et les règles de la sortie pour convertir le plan en portions. En mode « Me demander », les décisions peuvent modifier les temps, les stocks et les événements qui suivent.

## Tester une décision

1. Choisir la pluie, une veste imperméable dans le sac sans la porter et le mode « Me demander ». Quand il pleut, vérifier la proposition d’enfiler la veste et son coût de 30 secondes. Refuser ne doit pas déclencher une nouvelle proposition à chaque seconde de la même averse.
2. Pendant une pause, modifier la cible. Le chrono reste arrêté. Entrée active le choix sélectionné et Espace passe la proposition. En mouvement, changer la cible sur le tableau de bord.
3. Sur une boucle assez longue avec trois gels de 25 g, accepter une portion. Vérifier qu’il reste deux gels, soit 50 g. Les réserves de glycogène et les glucides encore en sac sont deux indicateurs distincts.

## Vue immersive sur ordinateur

En exploration, « Outils » donne accès aux traces, aux sentiers, aux joueurs et au profil. Le guide de prise en main conserve ses boutons visibles. L’interface de course apparaît au démarrage effectif de la sortie en mode Réaliste.

| Commande | Effet |
| --- | --- |
| 1 à 5 | Choisir la zone cible en course ou dans une décision. Dans la stratégie, essayer la zone sans l’appliquer. |
| Tab depuis le terrain | Mettre en pause et projeter la suite du tracé. Quand une commande a le focus, Tab conserve la navigation au clavier. |
| B | Ouvrir ou fermer les actions du sac. Le temps simulé continue. |
| Espace | Mettre en pause, reprendre ou passer la proposition de la carte de décision. |
| Menu « … » | Choisir la gestion des décisions, passer en manuel ou retrouver l’interface détaillée. |

Le profil affiche le dénivelé positif restant calculé sur les échantillons de la simulation. Les points d’eau et refuges sont des repères géographiques. La projection utilise la série météo chargée pour la sortie, le temps courant et le sac déjà entamé. Elle suppose une gestion automatique pour la suite, même si les décisions sont interactives. En manuel, l’état du sac reste disponible, sans heure d’arrivée projetée.

Pour contrôler l’isolation du calcul, lancer une sortie, consommer une portion, ouvrir Stratégie, essayer Z1 puis Z3 et fermer avec Échap. La cible initiale et le stock entamé sont conservés. Une course déjà en pause reste en pause. Refaire le test avec « Reprendre en Z3 » et vérifier la cible à la reprise. En cas de manque d’équipement, le point d’arrêt remplace l’arrivée estimée.

## Maintenance

Le module `course.js` dialogue avec `src/app_discover/course.rs`. Le moteur Rust reste responsable du réseau, des estimations, de la validation du sac et de la sortie. La carte et le profil dans `course-map.js` utilisent les coordonnées locales du massif. Le relief statique se régénère avec `tools/course-relief.mjs` après création des tuiles détaillées MDT05, selon la commande en tête du script. Les crédits figurent dans `assets/CREDITS.md`.

Les contrôles locaux couvrent notamment `cargo test --workspace` et `node --test crates/pyren3d-viewer/*.test.mjs`. Le test du parcours complet nécessite un navigateur de bureau avec WebGL2.

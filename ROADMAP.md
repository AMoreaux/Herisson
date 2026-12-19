# État du projet et questions ouvertes

Point de départ au commit `a38ee97` de main, après la PR #156. Cette page ne fixe ni calendrier ni ordre de priorité. Pour reprendre sur une branche plus récente, consulter `git log --oneline a38ee97..HEAD` et vérifier les changements qui concernent la tâche.

## Déjà disponible dans le code

- [Exploration et préparation](docs/preparation-course.md) avec accès libre à la vallée, sélection d’itinéraires et météo.
- [Aventure](docs/aventure-marche.md) avec expéditions, progression, équipement, refuges, passeport et reprise locale. Le compte, la présence, les cordées et les records partagés dépendent des migrations du jeu et des services configurés.
- [Simulation individuelle](docs/sortie.md) avec gestion de l’effort, du sac, des réserves et bilan. La [résistance en descente](docs/resistance-descente.md) et la [durabilité](docs/durabilite-15h.md) font partie du modèle.
- [Compétitions](docs/competition-aneto.md) avec suivi en direct, reprise sur un autre appareil et replay quand les données sont disponibles. La PR #156 restreint la suppression des courses et ajoute des indicateurs de chargement.
- [Compte joueur](docs/supabase-auth.md) avec Strava et COROS. Les changements récents concernent le rattachement au même compte (#152), l’accueil iPhone (#154) et l’unicité des noms (#155).

## Questions de validation encore ouvertes

Le [rapport de validation](docs/validation-trail.md) distingue les seuils de régression de la CI des objectifs de précision. Un contrôle vert ne suffit donc pas pour annoncer une précision individuelle.

| Question documentée | Prochaine vérification proposée |
| --- | --- |
| L’objectif individuel de 8 battements par minute est-il atteint ? | Définir la mesure d’erreur et comparer les prévisions à des observations individuelles autorisées, sur des sorties distinctes de la calibration. |
| Comment isoler l’effet de la pluie sur l’allure ? | Comparer les temps des mêmes coureurs sur des tronçons identiques avec la météo au moment du passage. Signaler les données manquantes avant de changer les coefficients. |

## Décisions produit à prendre

Avant une ouverture à dix joueurs, compléter la [recette Aventure](docs/aventure-recette.md) sur téléphones physiques et sur une instance de test avec dix comptes. Mesurer aussi la latence des cordées et la consommation réseau. Décider du périmètre des [tentatives vérifiées](docs/aventure-records.md) avant de connecter un service d’admission. Le [plan de livraison](https://github.com/AMoreaux/pyrenees-3d/blob/codex/spec-aventure-v1/docs/aventure-livraison.md) conserve les hypothèses initiales. Les mentions historiques de travaux futurs dans le README sont à confronter à la version actuelle, notamment sur mobile. Pour une nouvelle demande, préciser quel parcours doit évoluer, quel problème le joueur rencontre et comment constater sa résolution.

Lorsqu’une priorité est décidée, consigner ici le résultat attendu, le critère d’acceptation et la référence de la décision. Après livraison, déplacer le comportement détaillé dans le [guide concerné](docs/README.md) et actualiser cet état des lieux.

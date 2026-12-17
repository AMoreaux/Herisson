# Individualisation de l’allure sur les trails longs

La stratégie de course automatique utilise le profil déjà chargé en mémoire. Elle s’applique progressivement entre 30 et 80 km. Elle intervient dans la projection et dans le suivi automatique d’un itinéraire avec gestion automatique. Le mode manuel, les plans imposés des compétitions privées, la gestion « Me demander » et les distances jusqu’à 30 km conservent leurs règles. Le curseur du joueur conserve sa valeur.

## Pourquoi séparer effort et rendement

Sur la Western States 2024, le profil rapide arrivait 11,26 % après la médiane de son groupe. Dans un essai de développement augmentant uniquement la consigne jusqu’à six points selon l’altitude, le stress et les réserves, l’écart au troisième poste a baissé de 12,87 à 10,04 %. Le retard final est passé à 11,34 %. Demander davantage d’effort au départ ne suffit donc pas sur cette course.

Les résultats expérimentaux guident les variables retenues.

- [Déterminants de la performance selon la distance en trail](https://pubmed.ncbi.nlm.nih.gov/35213820/) et [étude sur 50, 80 et 160 km](https://pubmed.ncbi.nlm.nih.gov/33691287/) motivent l’utilisation de la capacité aérobie avec prudence sur les ultras.
- [Relation entre économie de course et VO₂max](https://pubmed.ncbi.nlm.nih.gov/25849090/) décrit une relation faible à modérée chez les coureurs entraînés. Le rendement individuel reste une entrée distincte.
- [Analyse de 16 épreuves](https://pubmed.ncbi.nlm.nih.gov/36412765/) et [déterminants en montée et en descente](https://pubmed.ncbi.nlm.nih.gov/32646746/) motivent le traitement distinct de la descente. Ces études ne donnent pas directement les coefficients du jeu.

## Calcul à chaque pas

Le moteur estime une vitesse équivalente au seuil sur le plat, en m/s, à l’altitude présente. Il utilise la même fraction de réserve au seuil que le calcul d’effort soutenable, bornée entre 0,72 et 0,88. Sans seuil fourni, la référence est 0,85. Les zones de FC affichées ne pilotent pas l’allure.

- Si le seuil est renseigné par son allure, la vitesse correspondante est adaptée au rapport des réserves aérobies locale et au niveau de la mer. Le rendement est déjà inclus dans cette allure.
- Sinon, la fraction au seuil multiplie la réserve aérobie locale. La conversion en vitesse utilise le coût de course sur le plat et le rendement du profil pour la discipline active. Une ancienne correction d’allure explicite garde la priorité sur le rendement du profil.
- La marge M augmente linéairement de 0 à 1 entre 4,1 et 4,9 m/s. Avant les pondérations communes du pilotage, l’écart de consigne en points vaut 40 × (fraction au seuil − 0,85) + 3 × M × (1 + départ). Le terme de départ décroît de 1 à 0 sur la première moitié. Un manque de glycogène, la chaleur et le stress digestif réduisent toute hausse de consigne. Les plafonds de puissance et d’équipement restent prioritaires.
- Sur sentier, une hypothèse de groupe permet de conserver une partie de la foulée perdue avec la difficulté du sol et le freinage. Le multiplicateur de foulée lié au terrain vaut au plus 1,0675. Le terme de ralentissement des descentes raides diminue au maximum de 20 %. Ces deux limites portent sur des termes différents. Les aptitudes faibles en technique et en descente, le stress et l’altitude atténuent cet effet. Son poids décroît continûment jusqu’à zéro lorsque le rendement trail s’écarte de 20 % de la référence. Une correction d’allure historique explicite le désactive.

La vitesse au seuil est un indicateur indirect. Les limites de vitesse, les pondérations et la réduction du freinage sont des hypothèses de simulation. Une bonne VO₂max ne prouve aucune compétence technique. Le gain de groupe découle en partie de l’hypothèse de foulée en terrain difficile. Les données disponibles ne permettent pas d’en identifier la cause physiologique exacte.

## Validation par niveau

La référence est le commit 0061098. Le fichier [levels_before.json](../scripts/validation/levels_before.json) conserve les secondes simulées au troisième poste et à l’arrivée, dans l’ordre rapide, intermédiaire, plus lent. Les deux versions utilisent les mêmes GPX, les mêmes heures météo et les mêmes profils synthétiques de VO₂max 65, 55 et 48, avec une intensité de départ de 48 %. Le scénario central utilise l’endurance 50. Les variantes 30 et 70 contrôlent la sensibilité de la fin de course.

Les résultats réels ne sont lus qu’au calcul des erreurs. Pour chaque niveau, on calcule la moyenne sur les éditions de la valeur absolue de (temps simulé / médiane observée − 1). Les trois éditions de contrôle Western States 2021, 2025 et 2026 comptent 655 arrivants retenus au total.

| Niveau | Effectif | Erreur au km 39 avant / après | Erreur à l’arrivée avant / après |
|---|---:|---:|---:|
| Rapide | 174 | 15,80 / 11,89 % | 13,71 / 9,05 % |
| Intermédiaire | 326 | 10,71 / 10,71 % | 1,90 / 1,86 % |
| Plus lent | 155 | 11,34 / 11,34 % | 3,89 / 3,89 % |

À l’arrivée, le profil rapide passe de 8,10 à 4,30 % d’erreur en 2021, de 15,56 à 11,08 % en 2025 et de 17,48 à 11,77 % en 2026. Il reste trop lent. L’erreur intermédiaire augmente de 0,09 point en 2021.

Sur les éditions de développement, l’erreur d’arrivée du profil rapide passe de 11,26 à 6,58 % sur Western States 2024 et de 2,58 à 2,42 % sur Hardrock 2026. Les corrections sont moindres à haute altitude.

Sur les trois contrôles, l’erreur globale à l’arrivée passe de 6,50 à 4,93 %, celle des tronçons du dernier tiers de 11,18 à 10,66 %. Deux réserves subsistent. En 2021, l’erreur du dernier tiers passe de 9,27 à 9,95 %. L’écart moyen de dispersion entre profils d’endurance passe de 3,99 à 4,13 points.

Les cohortes sont construites selon les pointages initiaux. Les fiches physiologiques individuelles de ces arrivants sont inconnues. Le banc mesure la correspondance aux médianes de groupe, sans établir la précision pour une personne ni valider les seuils importés. Les éditions ont déjà servi au suivi du modèle. La comparaison indépendante sur de nouvelles traces avec seuils mesurés reste à faire.

## Reproduction

Lancer les commandes suivantes à la racine du dépôt.

```sh
cargo test --workspace
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

[Le contrôle par niveau](../scripts/validation/levels.py) vérifie séparément le troisième poste et l’arrivée. Il exige un gain moyen pour le groupe rapide des trois contrôles et refuse toute dégradation supérieure à 0,5 point par niveau et par édition sur ces deux mesures. Le banc existant continue de surveiller l’énergie, les arrêts, la dispersion et les tronçons.

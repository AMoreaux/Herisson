# Glucides et lipides sur les efforts longs

Le moteur estime la quantité de glucides et de lipides oxydés à chaque pas. Il distingue le besoin théorique en glucides, la part réellement oxydée et les glucides encore en cours de digestion. Le bilan énergétique couvre la dépense métabolique totale, repos compris.

## Calcul

1. Le profil, l’altitude et l’effort demandé donnent une puissance cible. Le modèle limite la puissance avant de calculer la vitesse. Il utilise le glycogène mobilisable, les glucides déjà absorbés et une capacité d’oxydation lipidique. La part alimentaire reste soumise au plafond d’utilisation du modèle digestif. Une prise prévue ne donne aucun crédit immédiat.
2. Les contraintes du terrain peuvent encore abaisser l’effort. Pour une dépense effective de E kJ, la courbe de croisement existante propose D = E × f₍CHO₎(VO₂ / VO₂max locale) / 17 grammes de glucides. Les glucides alimentaires oxydés A sont prélevés sur le compartiment après absorption. Sa constante de temps est de 50 minutes et A est plafonné à 70 % de D.
3. Sur un pas de Δt secondes, le prélèvement endogène G vaut min(D − A, stock × min(1, Δt / 900)). Seul G diminue le stock. Les lipides oxydés représentent L = (E − 17 × (G + A)) / 40,8 grammes. Le moteur vérifie dans les rejeux que les sources expliquent la dépense intégrée et que les glucides alimentaires oxydés ne dépassent jamais la quantité absorbée.
4. La fatigue métabolique utilise G et un terme de substitution (D − A − G) pondéré par le taux d’utilisation de la capacité lipidique. Cette charge en équivalent glucides évite une récupération artificielle à stock nul. Le bilan des glucides consommés reste G + A.

Les sondes de mouvement lisent les flux disponibles sans modifier les réserves. Les courses utilisent des pas d’au plus une seconde. L’estimation de référence du catalogue recalcule les disponibilités au moins toutes les 60 secondes, même sur une trace clairsemée. Elle compare les sacs à travail identique pour son indicateur de ravitaillement.

## Ancrage expérimental et hypothèses

- [Romijn et al., 1993](https://pubmed.ncbi.nlm.nih.gov/8214047/) étudient la variation des sources d’énergie avec l’intensité et la durée. La courbe de croisement reste une approximation du simulateur.
- [Rauch et al., 2022](https://www.frontiersin.org/journals/physiology/articles/10.3389/fphys.2021.773054/full) fournissent les moyennes de trois groupes de coureurs, 28 hommes au total. Le contrôle utilise leurs masses et VO₂max moyennes à 60 % de VO₂max, avec leurs prises de 30, 25 ou 45 g toutes les 20, 20 ou 30 minutes. Seules les deux premières heures sont communes. Le banc simule 0,60 g/min de lipides contre 0,58 observé et 1,81 g/min de glucides contre 2,16 observés. Le seuil technique de 20 % par flux sert à détecter une dérive. La sous-estimation des glucides reste à étudier.
- [Volek et al., 2016](https://pubmed.ncbi.nlm.nih.gov/26892521/) observent en moyenne 0,76 g/min de lipides pendant trois heures à 64 % de VO₂max dans le groupe à alimentation riche en glucides. Le groupe adapté à une alimentation cétogène diffère fortement. Le modèle vise un profil mixte.
- La conversion lipidique de 40,8 kJ/g correspond à environ [9,75 kcal/g oxydé](https://researchonline.ljmu.ac.uk/id/eprint/23145/1/2024TaylorPhD.pdf#page=68). Le moteur conserve ses conversions de 17 kJ/g de glucides et 20,9 kJ/litre d’oxygène.

Le plafond lipidique de 41 % de la puissance aérobie maximale au niveau de la mer donne 0,81 g/min pour 70 kg et une VO₂max de 55. Ce plafond, sa mise à l’échelle selon le profil, les 900 secondes de mobilisation et la pondération de la fatigue sont des hypothèses. Les études ne mesurent pas ces coefficients individuels. Le contrôle sur tapis à réserves normales ne valide pas le plafond à épuisement.

Le modèle regroupe le glycogène musculaire et hépatique. Il ne suit ni néoglucogenèse, ni protéines, ni stock de graisse fini. À stock et apport nuls, la dépense résiduelle est attribuée aux lipides dans cette approximation à deux substrats. Il s’agit d’un modèle de jeu, sans valeur de prescription nutritionnelle.

## Comparaison des chronos

Même entrée que la révision 6522c4b, cinq éditions, trois niveaux aérobies, trois scores d’endurance, soit 45 rejeux. Les erreurs ci-dessous comparent les chronos des profils centraux aux médianes de groupe. Pour la Hardrock, les tronçons sont en temps de mouvement. L’arrivée inclut les arrêts sur toutes les éditions.

| Édition | Arrivants retenus | Erreur à l’arrivée avant / après | Erreur dernier tiers avant / après |
|---|---:|---:|---:|
| Western States 2024, réglage | 249 | 5,60 / 5,58 % | 11,75 / 11,73 % |
| Hardrock 2026 | 115 | 1,92 / 1,83 % | 4,74 / 4,80 % |
| Western States 2021 | 159 | 4,75 / 4,72 % | 9,28 / 9,27 % |
| Western States 2025 | 228 | 7,05 / 7,00 % | 12,48 / 12,40 % |
| Western States 2026 | 268 | 7,84 / 7,79 % | 11,93 / 11,86 % |

Sur les trois Western States de contrôle, l’erreur moyenne à l’arrivée passe de 6,55 à 6,50 % et celle du dernier tiers de 11,23 à 11,18 %. L’écart de dispersion reste à 3,99 points après arrondi. Sur la Hardrock il augmente de 6,06 à 6,51 points. Cette course reste un point faible. Les moyennes des éditions comptent à poids égal.

Ces éditions ont déjà servi au développement. Les faibles écarts ne démontrent pas un gain prédictif individuel. Les temps de passage réels ne donnent aucune mesure directe des substrats. Le banc conserve ses apports standardisés de 20 g toutes les 20 minutes et ne teste pas ici la stratégie complète d’hydratation et de sac.

## Reproduction

Lancer les commandes suivantes à la racine sur chaque révision à comparer. Les tableaux historiques de la CI ont leurs propres références plus anciennes. Comparer les colonnes courantes des deux exécutions.

```sh
cargo test --workspace
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

[Paramètres](../crates/pyren3d-terrain/src/physio/modele-physio.v1.json) · [Calcul](../crates/pyren3d-terrain/src/physio/model.rs) · [Fatigue](../crates/pyren3d-terrain/src/physio/session.rs) · [Rejeu instrumenté](../crates/pyren3d-terrain/examples/race_replay.rs)

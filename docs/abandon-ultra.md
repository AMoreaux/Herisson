# Pourquoi un ultra peut s'arrêter

Le curseur exprime une demande. Le moteur calcule la puissance réalisable avec le relief, les réserves, l'altitude et les fatigues du moment. Maintenir 100 % dans une descente qui limite déjà la vitesse ne suffit donc pas à déclencher un abandon. À l'inverse, réduire l'allure assez tôt peut permettre de finir.

## Les cinq mécanismes

1. **Dette d'effort prolongé.** La réserve de souffle suit déjà les efforts brefs. Une seconde mémoire cumule le temps passé près de la puissance soutenable avec peu de souffle. Elle décroît lentement sous le seuil. L'endurance réduit l'accumulation et la récupération accélère sa disparition.
2. **Perte de rendement et marche.** La dette peut ajouter jusqu'à 10 % au coût locomoteur de référence. Une difficulté persistante ajoute jusqu'à 18 % et peut imposer la marche. Les limites de vitesse plus strictes du terrain restent prioritaires.
3. **Digestion sous effort.** Le dernier effort réalisé ralentit le transit de l'eau et des aliments. La surcharge aiguë et la dette prolongée accentuent cet effet. La chaleur et le déficit hydrique modulent la charge alimentaire. Le volume d'eau en attente reste compté une seule fois dans cette charge.
4. **Récupération imposée.** Le modèle combine manque de glucides disponibles, déficit hydrique, troubles digestifs et épuisement musculaire. Il tient compte des apports absorbés récemment, de l'eau déjà bue et de l'amélioration du bilan hydrique. Des réserves internes basses peuvent rester compatibles avec la poursuite de l'effort.
5. **Abandon après échec de récupération.** Le moteur réduit l'allure, impose un arrêt de cinq minutes simulées et laisse du temps pour réagir. Si la difficulté persiste, la sortie se termine sans classement. Le motif dominant est une explication du simulateur réservée au joueur. Les autres voient le statut d'abandon.

```mermaid
flowchart LR
  A[Demande] --> B[Puissance réalisée]
  B --> C[Dette et fatigues]
  B --> D[Débit digestif]
  D --> E[Bilan hydrique et énergie]
  E --> B
  C --> F[Pression cumulée]
  E --> F
  F --> G[Marche]
  G --> H[Arrêt de 5 min]
  H --> I{Récupération}
  I -->|amélioration| B
  I -->|échec prolongé| J[Abandon]
```

## Calcul reproductible

Les seuils sont des hypothèses de jeu. Aucun ne constitue une limite médicale. Voir [resilience.rs](../crates/pyren3d-terrain/src/physio/resilience.rs), [session.rs](../crates/pyren3d-terrain/src/physio/session.rs) et [performance.rs](../crates/pyren3d-terrain/src/physio/performance.rs).

On note R(x,a,b) la rampe linéaire de 0 à 1 entre a et b, bornée aux deux extrémités. Le pas Δt est exprimé en secondes simulées. Les aptitudes e et r sont les biais normalisés d'endurance et de récupération. Le rapport i divise la fraction réalisée de réserve aérobie f par sa valeur soutenable. Au repos f vaut zéro.

- La charge q vaut R(i,0.90,1) × R(f,0.55,0.70) × (1 − √min(1,souffle/bande))². La bande est celle du limiteur de puissance.
- Le soulagement u vaut max(0,1 − i) × (1 + 0.35r). La dette en secondes évolue selon D′ = min(21600, D exp(−Δt u/14400) + Δt q (1 − 0.30e)). Son effet d vaut R(D,7200,18000).
- Le modèle applique au transit précédent un facteur 1 − R(f,0.78,1) × (0.18 + 0.17 surcharge) − 0.12d, avec un plancher final de 0.30.
- La faible disponibilité énergétique exige à la fois peu de glycogène et de faibles apports absorbés, lissés sur 30 minutes. Le déficit hydrique est corrigé de l'eau en transit. Sa contribution est quadratique entre 4,5 et 8 % et diminue si la situation s'améliore par rapport à la moyenne exponentielle sur 15 minutes. Les deux autres composantes sont la charge digestive et le produit de la dette élevée par l'usure périphérique.
- La sévérité vaut max(0, maximum + 0.45 × somme des trois autres − 0.10) × (1 + 0.35 fatigue thermique + 0.20 usure + 0.25d). La pression augmente de Δt × sévérité / [2700 × (1 + 0.20e + 0.15r)]. À sévérité nulle elle baisse de Δt × (0.35 + u) / 1800.
- La pression est bornée entre 0 et 1. La marche s'impose à 0,30, l'arrêt à 0,55 et l'abandon à 1 après l'arrêt. En dessous de 0,10, une nouvelle crise peut déclencher une nouvelle récupération. Une pause utilisateur gèle le temps. L'arrivée prime si elle coïncide avec l'abandon.

Ces règles concernent le trail à intensité continue. Les références historiques à zone fixe et la nage n'accumulent pas cette dette. La liste rapide d'itinéraires conserve un temps de mouvement indicatif du profil si la simulation simplifiée s'arrête. La projection complète signale le motif et la distance de l'arrêt.

## Ce que les recherches permettent de modéliser

- [Accumulation de travail intense](https://pubmed.ncbi.nlm.nih.gov/38604818/) et [coût de course après un trail](https://pubmed.ncbi.nlm.nih.gov/33666727/). Le premier travail concerne le cyclisme. Dans le second, la dégradation de l'économie dépend de la distance. Ces travaux motivent une mémoire de l'intensité, sans établir un surcoût universel.
- [Vidange gastrique à haute intensité](https://pubmed.ncbi.nlm.nih.gov/11474326/) et [symptômes digestifs en ultra](https://pubmed.ncbi.nlm.nih.gov/25716739/). Des arrivants éprouvent aussi des troubles digestifs. Le simulateur exige une difficulté durable.
- [Apports à la Western States](https://pubmed.ncbi.nlm.nih.gov/22331688/). Les apports moyens observés diffèrent entre arrivants et non-arrivants dans un petit échantillon de 16 personnes. L'arrêt de l'alimentation peut aussi être une conséquence des difficultés.
- [Hydratation sur 161 km](https://pubmed.ncbi.nlm.nih.gov/23135369/) et [enquête Western States et Vermont](https://pubmed.ncbi.nlm.nih.gov/21487147/). Une variation de poids ne suffit pas à diagnostiquer un trouble. Le modèle ne déduit aucune concentration sanguine et ne couvre pas toutes les causes de retrait.

## Validation des abandons dans la version d59b4bd

Les chiffres ci-dessous décrivent la version initiale. La [comparaison sur dix courses](validation-intensite.md) ajoute la perte transitoire de rendement, les nouveaux scénarios de sudation et la prévision du peloton.

Les [classeurs officiels](https://www.wser.org/splits/) fournissent 2 191 départs sur six éditions. On compte 448 dossards sans pointage final. Les neuf arrivées pointées en 30 h ou plus restent dans le groupe arrivé. Une absence de pointage peut aussi correspondre à une barrière horaire, une blessure, une décision personnelle ou une donnée manquante. Les fichiers ne donnent pas de motif exploitable.

Pour chaque poste, on compte les partants dont le dernier pointage précède ce poste, rapportés à tous les partants. Ce calcul évite de considérer un pointage intermédiaire manquant comme un abandon si un passage ultérieur existe. Le poste Ford's Bar est exclu de la comparaison en 2021 car la colonne est vide. On mesure l'écart absolu moyen entre les courbes cumulées, en points de pourcentage.

Le banc [race_replay](../crates/pyren3d-terrain/examples/race_replay.rs) utilise le [tracé de 2024](https://www.wser.org/wp-content/uploads/gpx/WSER2024.gpx) comme géométrie commune et la [réanalyse ERA5 via Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api) heure par heure sur cinq cellules par édition. Les variantes réelles du tracé et le microclimat local restent des limites.

Chaque édition croise trois profils de 70 kg, de VO₂max 48, 55 et 65, avec huit stratégies de même poids. Deux intensités de 48 et 65 % sont croisées avec 30, 45 et 60 g/h. S'y ajoutent 75 g/h à 48 % et 45 g/h à 65 % avec interruption de l'alimentation à mi-distance. Les coureurs disposent de 2 L au départ, avec remplissage aux postes intermédiaires, prises d'eau selon la soif toutes les 15 minutes et alimentation toutes les 20 minutes. Ces scénarios synthétiques ne sont ni des prescriptions ni les stratégies individuelles des inscrits.

| Édition | Sans pointage final | Simulation | Écart moyen aux postes |
|---|---:|---:|---:|
| 2021 | 107/315 (34,0 %) | 41,7 % | 4,37 pts |
| 2024 | 85/375 (22,7 %) | 12,5 % | 4,96 pts |
| 2025 | 80/369 (21,7 %) | 25,0 % | 3,55 pts |
| 2026 | 48/370 (13,0 %) | 12,5 % | 2,55 pts |
| 2022, contrôle | 78/383 (20,4 %) | 20,8 % | 3,02 pts |
| 2023, contrôle | 50/379 (13,2 %) | 12,5 % | 2,54 pts |

Les quatre premières éditions ont servi aux essais. Les effectifs 2022 et 2023 ont été consultés avant la dernière modification. Leurs simulations météo ont été exécutées après fixation du modèle. Ce contrôle rétrospectif reste limité à une seule épreuve. Un seul coureur représente 4,17 points dans la grille.

Le contrôle GitHub exige une amélioration par édition par rapport à une simulation sans abandon. Pour 2022 et 2023 réunies, il exige aussi de battre la courbe moyenne des quatre autres éditions, chacune pondérée à égalité. L'erreur moyenne passe de 6,04 à 0,58 point à l'arrivée, et de 2,95 à 2,78 points sur les postes. La moyenne historique reste meilleure aux postes de 2022. La simulation sous-estime particulièrement les retraits en 2024. Sans interruption d'apports, les scénarios concentrent les retraits sur le déficit hydrique. Il reste à diversifier les profils de sudation et à vérifier les motifs sur un échantillon documenté.

Un neuvième scénario à 100 % reste hors de la grille de population. Avec 60 g/h, on obtient 5 abandons sur 18 à 100 %, contre 2 sur 18 à 48 %. Sur les 13 paires où les deux terminent, 100 % prend 6,02 % de temps en plus en médiane. Ce résultat porte uniquement sur les arrivants communs. Les chronos des groupes réels restent évalués séparément avec les tolérances historiques du [banc de validation](validation-trail.md).

### Reproduction

Les données versionnées sont agrégées. Les tests fonctionnent hors ligne après installation des dépendances Rust.

```sh
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

La commande facultative `python3 -B scripts/validation/withdrawals_data.py` reconstruit les effectifs et les deux nouvelles séries météo avec NumPy, Pillow, curl et un accès réseau. Les empreintes SHA-256 des classeurs sont dans `withdrawals.json`. Aucun nom ni parcours individuel n'est enregistré.

## Fringale en jeu

Sous 8 % de glycogène, la fringale augmente progressivement et atteint son maximum à 1 % si le joueur ne mange pas. Le moteur suit les apports absorbés avec une constante de temps de 30 minutes. Leur effet protecteur commence à 8 g/h et devient complet à 32 g/h. Ces valeurs servent à régler le jeu.

En mouvement, la fringale entame le mental et accélère la progression vers la marche imposée, même à faible vitesse. Le repos suspend cette charge et permet de digérer. Si la pression atteint 75 %, le panneau signale le risque d’abandon. Une difficulté persistante peut mettre fin à la sortie après la récupération imposée. L’arrivée reste prioritaire sur le même pas de simulation.

Le panneau distingue le glycogène du sucre déjà absorbé encore disponible en grammes. Le joueur peut donc récupérer même à 0 % de glycogène. En aventure, le personnage se voûte, sa cadence devient irrégulière et son souffle s’entend. La réduction des animations désactive le changement de démarche. Le voile en bord d’écran suit l’intensité de la fringale.

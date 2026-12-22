# Résistance individuelle sur les ultras

Deux coureurs qui ont la même capacité aérobie peuvent se différencier par le moment
où leur efficacité commence à baisser et par l’ampleur de cette baisse. Cette distinction
suit [Maunder et al., 2021](https://pubmed.ncbi.nlm.nih.gov/33886100/).
Les mesures répétées pendant [24 h sur tapis](https://pubmed.ncbi.nlm.nih.gov/20167672/)
montrent une contribution centrale importante. Les mesures avant et après
[166 km en montagne](https://pubmed.ncbi.nlm.nih.gov/21364944/) montrent aussi
des altérations périphériques. Ces travaux motivent les mécanismes. Le choix de 15 h,
les coefficients et les courbes ci-dessous sont des hypothèses du simulateur.

## Calcul à chaque pas

Le [moteur](../crates/pyren3d-terrain/src/physio/endurance.rs) utilise les heures en
mouvement h, le score centré b = (endurance − 50)/50, la charge excentrique équivalente
E en mètres et les trois indices de fatigue C (centrale), P (périphérique) et M (métabolique).
S borne son argument entre 0 et 1. Le facteur g = 1 − |late| / 0,10 atténue les deux
ajouts lorsqu’une correction d’allure tardive a déjà été calibrée sur le coureur.

~~~text
x = S((h − 12 − 2b) / 6)
phase = x² (3 − 2x)
résistance = b (1 + 0,5 g phase)
gain = exposition × travail × (1 − 0,30 résistance)
~~~

La transition dure six heures, centrée sur 14 h 12 au score 30 et 15 h 48 au score 70.
À charge égale, sans correction personnelle, les multiplicateurs de gain passent
respectivement de 1,12 à 1,18 et de 0,88 à 0,82. Le gain s’applique à la part encore
disponible de chaque indice. La récupération reste séparée. Une pause ne fait pas
avancer cette horloge. La correction est neutre au score 50.

La [foulée](../crates/pyren3d-terrain/src/physio/performance.rs) conserve le terme
individuel progressif au-delà de six heures. La nouvelle phase module le poids du
freinage répété. Le cube réduit l’effet des charges modérées, tandis qu’à forte charge
le coût dépend davantage de la fatigue neuromusculaire. À partir de 24 h, la fatigue
centrale et métabolique participe aussi lorsque le freinage reste faible.

~~~text
B = S((E/h − 200) / 120)²
A = B + phase × (B³ × (1 + 0,35 (C + P)) − B)
D = (M + C) / 2 × S((h − 24) / 9)
R = g × 0,095 × S((h − 6) / 10) × S((E − 2400) / 4000)
    × (A + max(0, 1 − A) × D) × tanh(2b)
~~~

R est nul jusqu’à six heures et sans charge excentrique suffisante. Le gain de fatigue
peut néanmoins évoluer sur le plat. Aucun temps de passage observé n’entre dans le moteur.

## Comparaison aux pointages

Les [classeurs Western States](https://www.wser.org/year-by-year/) et les
[pointages Hardrock](https://www.opensplittime.org/events/hardrock-100-2026/spread)
fournissent 1 019 parcours complets après les [filtres existants](validation-trail.md).
On conserve les trois groupes d’allure au troisième poste et les mêmes simulations
avec GPX de référence, météo horaire, arrêts simulés et scores 30, 50, 70.
Les tracés peuvent varier entre éditions. Le GPX Western States 2024 sert de référence.

1. Interpoler linéairement la distance à 15 h entre deux pointages sur la même grille
   réelle et simulée. La Western States inclut les pauses, faute de durées systématiques.
   La Hardrock déduit le temps aux postes. Supprimer Ford’s Bar des deux séries en 2021.
2. S’arrêter au dernier poste situé à au moins 5 km de l’arrivée pour éviter la relance.
   Dix-huit passages trop précoces sont exclus. Diviser le temps par mètre depuis 15 h
   par celui du départ au troisième poste. Les portions très courtes sont sensibles
   à l’interpolation.
3. Dans chaque groupe, comparer 100 × (Q3 − Q1) / médiane des ratios observés à
   100 × (ratio₃₀ − ratio₇₀) / ratio₅₀. Les deux scores sont des scénarios de sensibilité.
   Les aptitudes réelles sont inconnues. Prendre l’écart absolu en points avant de
   moyenner à poids égal par niveau, puis par édition.

| Édition | Parcours retenus | Écart avant (04c7ac2) | Écart après |
|---|---:|---:|---:|
| Western States 2024, réglage | 243 | 1,99 | 0,81 |
| Hardrock 2026, réglage | 115 | 4,50 | 3,94 |
| Western States 2021, contrôle | 159 | 5,44 | 4,14 |
| Western States 2025, contrôle | 225 | 3,63 | 2,52 |
| Western States 2026, contrôle | 259 | 1,49 | 2,52 |
| **Contrôle, moyenne non pondérée** | **643** | **3,52** | **3,06** |

Sur le dernier tiers avec arrivée, l’erreur de dispersion de contrôle passe de 4,13
à 3,42 points. Les 15 simulations neutres restent identiques. La dispersion des rapides
est surestimée en 2026 à la Western States (19,0 % contre 14,6 %) et celle des plus
lents reste sous-estimée à la Hardrock (5,2 % contre 13,3 %). Le résultat porte sur
des groupes de finishers. Les écarts incluent aussi la stratégie, les conditions et
les arrêts. Les éditions de contrôle ont déjà été examinées pendant le développement.
Il reste à tester sur une course indépendante avec des profils individuels connus.

## Reproduction

Depuis la racine, lancer les contrôles hors ligne avec le toolchain Rust du projet.

~~~sh
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
~~~

Le contrôle exige une baisse de l’erreur moyenne après 15 h, l’ordre des trois scores
sur le ratio et à l’arrivée, et au plus 0,5 point de dégradation de l’erreur du chrono
neutre par niveau et édition. La référence figée conserve uniquement les tableaux
`times` et `breaks` des 45 rejeux de `pacing.replay` sur 04c7ac2.

Pour reconstruire les agrégats, fournir localement le tableau HTML Hardrock 2026
et un accès aux classeurs Western States. Le script vérifie les empreintes des
classeurs et les quartiles Hardrock déjà archivés. Seuls les effectifs et les quartiles
après filtrage sont ajoutés au dépôt.

~~~sh
python3 -B scripts/validation/long_efforts_data.py /chemin/hr2026.html
~~~

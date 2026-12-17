# Sommeil et allure en ultra-trail

## Comportement en course

Le moteur à intensité continue suit le temps écoulé, arrêts compris. La pause du jeu fige
tous les compteurs. Après 20 h, la carte d’un refuge gardé ouvert propose en manuel
une micro-sieste de 10 ou 20 minutes selon la somnolence. Une touche de direction
l’interrompt. Le journal de course indique sa durée effective. Le coureur peut ensuite
se ravitailler. Il faut huit heures après le réveil pour proposer une nouvelle sieste.

Avec la gestion automatique, le moteur choisit le repos à partir d’un indice de
somnolence de 0,55 et à au moins 14 km de l’arrivée. En mode « Me demander »,
le coureur peut repasser en manuel pour dormir. Les arrêts sans sommeil, les refuges
fermés et les refuges dont l’ouverture reste incertaine ne donnent aucun crédit.
Un arrêt combiné commence par le sommeil. Sa durée vaut le maximum entre le budget
habituel et la somme du sommeil et du service. Les minutes disponibles pendant le
repos prévu peuvent donc absorber une partie du coût de la sieste.

La digestion, le métabolisme de repos, les pertes hydriques et la météo continuent.
La sieste ne rend ni glycogène ni eau. La récupération des jambes reste celle d’un
arrêt de même durée. Le choix du sommeil agit sur la vigilance. Les limites existantes
de 12 h en compétition privée et de 24 h pour les fantômes sont inchangées.

## Hypothèses et recherche

Le [modèle à deux processus](https://pmc.ncbi.nlm.nih.gov/articles/PMC3963479/)
distingue la pression de sommeil accumulée pendant l’éveil et le signal circadien.
Les expériences sur la [zone de maintien de l’éveil](https://pubmed.ncbi.nlm.nih.gov/30030487/)
montrent une amélioration transitoire de certaines tâches en soirée.
L’[étude de terrain sur 52 finishers de l’UTMB](https://pubmed.ncbi.nlm.nih.gov/42497815/)
compare des occasions de dormir 20 minutes à des arrêts éveillés. Les auteurs décrivent
une baisse rapide de la somnolence ressentie et un bénéfice plus tardif aux tests de
vigilance. La décision de dormir était libre. Ces observations ne permettent pas
d’attribuer causalement un gain de vitesse à une sieste.

Le [module sommeil](../crates/pyren3d-terrain/src/physio/sleep.rs) transpose ces
mécanismes en indices de simulation. Les coefficients, les seuils de décision et le
passage à la vitesse restent des hypothèses. Le chronotype, le sommeil de la semaine
précédente, le délai d’endormissement et les phases de sommeil ne sont pas mesurés.

On note h le temps de course en heures, s le sommeil cumulé en heures, H l’heure locale
au départ augmentée de h et S la saturation dans [0, 1]. Le réveil initial est supposé
deux heures avant le départ. On conserve une horloge biologique continue en cas de
changement d’heure. Sans heure de départ, le moteur utilise la moyenne circadienne
sur 24 h (3/8) et omet le signal du soir.

~~~text
x = S((h − 20) / 2)
exposition = x² (3 − 2x)
pression = S((h + 2 − s − 16) / 20)
nuit = ((1 + cos(2π (H − 4) / 24)) / 2)²
charge = pression × (0,55 + 0,85 × nuit)
~~~

Pour la dernière sieste de d minutes, t heures après le réveil, le soulagement
ressenti est immédiat. La vigilance récupère plus progressivement.

~~~text
R = 0,40 × √(d / 20) × exp(−t / 4)
somnolence = exposition × S(charge × (1 − R))
perte de vigilance = exposition × S(charge × (1 − R × (1 − exp(−3t))))
~~~

Sans sieste, R vaut zéro. Une somnolence de 0,8 déclenche une durée de 20 min au lieu
de 10 min. Un arrêt interrompu ne crédite que le temps réellement écoulé.

En pilotage automatique, le signal du soir peut agir **avant 20 h** lorsque le temps
projeté dépasse 20 h. Il dépend uniquement de la progression observée. La pente des
sections restantes peut donc rendre cette projection imprécise.

~~~text
projection = h × distance totale / distance parcourue
soir = S((projection − 20) / 4) × S((h − 10) / 4) × max(0, cos(2π (H − 19) / 24))²
~~~

Le [calcul de performance](../crates/pyren3d-terrain/src/physio/performance.rs)
remplace une partie de la fatigue mentale générique pour limiter le double comptage.
La charge mentale utilisée au pas courant vaut
`min(1, fatigue mentale × (1 − 0,50 × max(exposition, soir)) + 0,40 × perte de vigilance)`.
Le moteur réduit également la pénalité résiduelle de temps sur les jambes de la fraction
« soir ». Les indices musculaires et le plafond aérobie restent séparés.

## Vérification sur les temps de passage

Le [banc de validation](../scripts/validation/sleep.py) compare le moteur à la référence
`9217ffa` avec les mêmes trois niveaux aérobies, le score d’endurance 50, les GPX de
référence, la météo horaire et des arrêts simulés. Le départ est à 5 h pour la
[Western States](https://www.wser.org/year-by-year/) et à 6 h pour la
[Hardrock](https://www.opensplittime.org/events/hardrock-100-2026/spread).
La sélection se fait sur les heures des pointages observés après 20 h de course,
entre minuit inclus et 6 h exclues, hors arrivée. Un pointage correspond à la médiane
d’un groupe à un poste. Chaque groupe est défini par son allure initiale.

Les erreurs absolues relatives sont moyennées par édition, puis les éditions de
contrôle reçoivent le même poids. Pour chaque tronçon, la cible est la médiane des
temps de ce tronçon. Les arrêts aux postes sont déduits à la Hardrock pour les
tronçons uniquement. Les postes manquants de 2021 sont retirés des deux grilles.
Le contrôle exige un progrès moyen sur les passages nocturnes et au plus 0,5 point
de dégradation sur l’arrivée pour chaque niveau et édition.

| Édition | Pointages | Temps cumulé (%) | Tronçons (%) | Arrivée (%) |
|---|---:|---:|---:|---:|
| Western States 2024 | 11 | 3,185 → 3,012 | 10,138 → 10,029 | 4,050 → 3,993 |
| Hardrock 2026 | 5 | 3,183 → 3,159 | 2,642 → 2,607 | 1,780 → 1,585 |
| Western States 2021 | 9 | 3,634 → 3,421 | 7,997 → 7,998 | 3,480 → 3,398 |
| Western States 2025 | 9 | 5,492 → 5,188 | 8,549 → 8,431 | 5,470 → 5,232 |
| Western States 2026 | 9 | 5,609 → 5,321 | 8,346 → 8,238 | 5,849 → 5,640 |
| Contrôle 2021, 2025 et 2026 | 27 | 4,911 → 4,644 | 8,297 → 8,223 | 4,933 → 4,757 |

L’amélioration porte sur le modèle complet, y compris le signal du soir. Les éditions
du banc ont été consultées pendant le développement. Le plus grand recul à l’arrivée
par groupe vaut 0,244 point pour les intermédiaires de 2021. Les scénarios équipés
de la Hardrock, à effort imposé, ont aussi été revérifiés. L’erreur sur le dernier tiers
y passe de 8,10 à 8,03 % par rapport à `9217ffa`.

Deux vérifications complémentaires hors CI emploient les classeurs publics de
[2022](https://www.wser.org/2022/) et [2023](https://www.wser.org/2023/), le tracé de
référence 2024 et les conditions horaires [ERA5 via Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api)
des 25 juin 2022 et 24 juin 2023. Les participants retrouvés par nom parmi les
finishers 2021 et 2024 à 2026 sont exclus puis les lignes complètes de 2023 sont
traitées avant 2022. En 2022, Ford’s Bar et Auburn Lake Trails sont retirés des deux
grilles à cause de passages manquants.

| Édition | Parcours | Pointages | Temps cumulé (%) | Tronçons (%) | Arrivée (%) |
|---|---:|---:|---:|---:|---:|
| 2022 | 199 | 8 | 3,414 → 3,121 | 7,121 → 7,146 | 2,959 → 2,884 |
| 2023 | 275 | 8 | 6,889 → 6,594 | 6,703 → 6,620 | 10,836 → 10,624 |

Le modèle garde une erreur de 21,08 % à l’arrivée pour le groupe rapide en 2023.
Le profil synthétique, les conditions, le tracé et les arrêts restent des sources
possibles d’écart. Ces éditions supplémentaires portent sur la même épreuve.

## Ce que l’on peut conclure des siestes

Sur les quatre grands postes Hardrock utilisés dans les rejeux, on autorise une
sieste quand la règle automatique le permet. Dix minutes au minimum sont réservées
au service, hors sommeil. Chaque profil neutre dort dix minutes une fois. À parcours
et météo identiques, l’écart de chrono par rapport au même profil maintenu éveillé
est de +33 s pour le groupe rapide, −45 s pour le groupe intermédiaire et −59 s pour
le groupe lent. La Western States n’a pas de poste de sommeil explicitement identifié
dans le banc. Les pointages ne disent pas qui a dormi. Cette comparaison mesure une
sensibilité du modèle, sans valider le gain individuel d’une sieste.

Pour reproduire les contrôles automatisés depuis la racine du dépôt, exécuter
`python3 -B scripts/validation/test_score.py` puis `python3 -B scripts/validation/score.py`.
Le fichier `sleep_before.json` fige les tableaux `times` et `breaks` des quinze profils
neutres rejoués par `pacing.replay` sur `9217ffa`.

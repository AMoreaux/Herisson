# Validation du moteur de trail

Le [banc de descente](resistance-descente.md) compare cinq historiques de D−
sur six courses et contrôle cinq tronçons chronométrés.

Le [banc de 21 à 161 km](validation-intensite.md) compare les consignes
de 90 et 100 %, les temps de passage et la prévision des abandons par course.
À Pikes Peak et Afton, tous les scénarios de rejeu utilisent les mêmes
[profils interpolés](validation-intensite.md#profils-des-courses-courtes)
à pas de 25 m au plus. Le contrôle distinct du ratio descente/montée
de Pikes Peak conserve son profil simplifié.

Le [contrôle des abandons](abandon-ultra.md) compare les derniers pointages
de six éditions de la Western States et les scénarios à intensité maximale.

À chaque push et à chaque PR, le contrôle **Public trail benchmarks** publie
les résultats dans le résumé GitHub Actions. Un échec du job `check` bloque
le déploiement. La CI utilise des agrégats versionnés et lance le vrai moteur
`Realiste` à pas d'au plus une seconde. Seule la géométrie des tronçons est
transmise au binaire. Les temps de course restent dans le programme de mesure.

Pour rejouer les contrôles depuis la racine avec Python 3.10+ et Rust, lancer

```sh
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

## Ce que les mesures signifient

Le tableau compare le moteur du commit `c229008` au moteur courant. Chaque
écart de durée est calculé par rapport à une médiane observée, puis les
erreurs absolues en pourcentage sont moyennées à poids égal entre groupes
et, le cas échéant, entre tronçons. Une erreur de 5 % sur ces médianes ne
donne aucune garantie de précision pour un athlète. Les paramètres du
simulateur restent des hypothèses de jeu.

### Western States

Les [pointages](https://www.wser.org/splits/) sont officieux, arrêts compris.
Les [résultats](https://www.wser.org/results/) permettent de vérifier les
effectifs classés. On retient les temps strictement croissants aux 19 postes
communs et à l'arrivée, sous 30 h. Le rapprochement par prénom et nom normalisés
conserve la première apparition complète. Il peut confondre des homonymes
ou manquer des variantes. Les abandons et les dossiers incomplets sont exclus.

| Éditions | Classés | Complets | Après rapprochement | Usage |
|---|---:|---:|---:|---|
| 2023 et 2024 | 614 | 568 | 554 | Mise au point |
| 2025 et 2026 | 607 | 520 | 496 | Test chronologique |

Le [GPX de 2024](https://www.wser.org/wp-content/uploads/gpx/WSER2024.gpx)
sert de tracé commun. Les altitudes proviennent de [Terrain Tiles, Mapzen et contributeurs](https://registry.opendata.aws/terrain-tiles/)
en [format Terrarium](https://github.com/tilezen/joerd/blob/master/docs/formats.md).
On échantillonne à environ 150 m, après lissage sur 120 m. Longueur obtenue
160,26 km, D+ estimé 5 547 m. Les variantes annuelles, le sol précis, la météo
réelle et les temps aux postes ne sont pas connus dans ce test.

Dans chaque édition on distingue trois groupes au passage à Duncan Canyon
(39,04 km sur notre profil), avant 5 h, entre 5 et 6 h et à partir de 6 h.
Les profils synthétiques ont respectivement une VO₂max de 65, 55 et 48,
une masse de 70 kg, une FC de repos de 50 et un maximum de 190. Ces valeurs
ne sont pas des mesures des participants. Intensité fixe 48 %, technicité
1,15 et apport simulé de 20 g toutes les 20 min, sans météo ni arrêt.

* **Durée par profil type** compare les temps bruts des profils aux médianes
  des groupes. Le choix du groupe dépend déjà du premier quart de course.
* **Arrivée après pointage** multiplie les temps simulés par le rapport
  observé/simulé au km 39. Aucune donnée ultérieure ne fixe ce rapport.
* **Montées et descentes** utilisent ensuite les durées médianes de chaque
  tronçon de pente nette absolue ≥ 3 %, calculées avant agrégation.
* **Après Foresthill** évalue le temps restant après environ 99 km, avec
  le même facteur qu'au km 39. Les arrêts, la nuit et la stratégie peuvent
  expliquer une partie du ralentissement attribué à la durée.

### Autre parcours et réponse à la pente

Le [marathon de Pikes Peak 2023](https://results.pikespeakmarathon.org/2023/PPM/)
est réservé à un contrôle externe sur 609 paires de chronos après rapprochement.
On compare la médiane des rapports individuels descente/montée (0,63506)
à la médiane des trois profils à 60 %. Le [profil simplifié](https://www.pikespeakmarathon.org/course-info.html)
suit les distances et altitudes des principaux repères, avec un retour
raccourci et une altitude finale estimée à 6 400 pieds. L'altitude dépasse
la plage de référence du moteur (2 800 m). Ce contrôle ne valide pas
séparément la réponse à l'hypoxie.

[L'étude de Liège](https://orbi.uliege.be/handle/2268/343566) porte sur
517 coureurs et 20 trails. Son maximum de vitesse autour de −8 % sert de
repère pour un balayage de −20 % à +20 % par pas de 1 point, aux intensités
45, 60 et 75 %. Les données individuelles de l'étude ne sont pas utilisées.
Le freinage progressif entre −5 % et −16 %, le ralentissement entre 3 et
13 h de mouvement et son interaction avec la fatigue sont des hypothèses
du simulateur. La [littérature sur l'allure en ultra](https://www.mdpi.com/2411-5142/7/4/103)
motive la distinction entre fatigue en montée et en descente.

### Fréquence cardiaque et environnement

[FitRec, UC San Diego](https://cseweb.ucsd.edu/~jmcauley/datasets/fitrec.html)
fournit les enregistrements Endomondo. Sur les 253 020 activités brutes,
1 428 courses à pied de 285 comptes satisfont les filtres de durée, régularité,
relief et qualité dans `fitrec.py`. Les fenêtres 10–20 min et 45–55 min
doivent avoir des vitesses moyennes à 3 % près. On calcule la médiane des
variations de FC par compte, puis entre comptes. Un découpage déterministe
par empreinte du compte réserve 92 comptes (444 courses) au test.
Les identités ne sont pas rapprochées entre FitRec et les classements.

On compare cette dérive à la médiane simulée à 2,5, 2,75 et 3 m/s sur le plat.
Ce contrôle ne mesure ni la FC absolue individuelle ni la dérive au-delà de
55 min. Le plafonnement progressif de la dérive de base à 12 % en mode continu
évite une extrapolation linéaire indéfinie. Les effets thermiques et hydriques
s'appliquent ensuite. Les tests de sensibilité à la chaleur, à l'humidité,
au vent et à l'altitude contrôlent le sens des effets à conditions comparables.
Leur amplitude n'a pas été validée sur des courses avec météo mesurée.

## Garde-fous et reproductibilité

Les objectifs de 10 %, 12 % et 15 % concernent respectivement le chrono,
les montées et les descentes. L'objectif individuel de 8 bpm reste à évaluer.
Les plafonds de régression dans `score.py` sont distincts des objectifs.
Ils couvrent aussi le profil brut, la fin de course, le ratio de Pikes Peak,
la pente optimale et la dérive. Les tests négatifs vérifient que l'ancien
moteur échoue et qu'une donnée non finie ne peut pas valider le calcul.
Les éditions réservées deviennent des contrôles de régression après ce premier
bilan. Pour une nouvelle évaluation indépendante, conserver de nouvelles courses
hors de la mise au point.

Les agrégats suffisent en CI. Pour les régénérer ponctuellement dans un
environnement Python isolé, utiliser NumPy et Pillow (versions testées
2.5.5 et 13.0.0). Prévoir environ 2 Go de transfert. Les fichiers sources
contenant des noms, coordonnées ou identifiants sont lus en mémoire.
Vérifier les différences et les empreintes des sources avant de publier.
Ne jamais ajouter les relevés individuels au dépôt.

```sh
python3 scripts/validation/western.py
curl -fsSL https://mcauleylab.ucsd.edu/public_datasets/gdrive/fitrec/endomondoHR.json.gz \
  | python3 scripts/validation/fitrec.py > /tmp/fitrec-summary.json
diff -u scripts/validation/fitrec.json /tmp/fitrec-summary.json
```

Pour auditer la référence, lancer le pilote actuel avec la bibliothèque
terrain du commit `c229008` et les mêmes entrées. Le fichier `reference.json`
contient uniquement ses sorties simulées. Ne pas le régénérer avec le modèle
courant pour faire passer une régression.

## Physiologie sur tapis

Le même job lance `examples/physiology.rs` hors ligne. Les moyennes publiées
restent côté Python. Les limites de `scripts/validation/physiology.py` sont
des garde-fous de régression choisis sur les essais de développement.
Une moyenne hors limite ou une condition isolée au-delà de 2,5 fois la
limite fait échouer le contrôle. Le calcul vérifie aussi l'ordre des deux
protocoles de glucose. Les études de groupe ont servi au réglage, donc les
écarts ne constituent pas une estimation indépendante de précision en trail.

### Fréquence cardiaque

Mongin D., García Romero J. et Alvero Cruz J. R. (2021),
[Treadmill Maximal Exercise Tests, université de Málaga, v1.0.0](https://doi.org/10.13026/de8x-qg95),
PhysioNet. Les moyennes transformées de `malaga.json` sont diffusées sous
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
Aucun fichier individuel ni identifiant ne fait partie du dépôt.

Pour reproduire les agrégats, télécharger `subject-info.csv` et
`test_measure.csv` depuis [PhysioNet](https://physionet.org/content/treadmill-exercise-cardioresp/1.0.0/)
dans un dossier extérieur au dépôt. Dans un environnement Python avec
NumPy et pandas, depuis la racine du dépôt, exécuter

```sh
python3 -B scripts/validation/malaga.py /chemin/vers/les/csv > /tmp/malaga.json
diff -u scripts/validation/malaga.json /tmp/malaga.json
```

Le script vérifie les empreintes des CSV. Il filtre les adultes et les
tests progressifs suffisamment longs, interpole à la seconde jusqu'au
premier maximum de vitesse et calcule les pics glissants sur 30 s pour
la VO₂ et 10 s pour la FC. Après 2 min, les fenêtres de 30 s à au moins
7 km/h sont réparties en cinq tranches de 40 à 90 % de réserve de VO₂.
Les pics sont observés sur le test entier. La FC de repos supposée vaut
55 bpm et la VO₂ de repos 3,5 mL/kg/min. Les mesures d'une même personne
sont regroupées avant le calcul des moyennes.

- Le hachage de l'identifiant sépare 422 adultes pour le réglage de 238
  adultes pour le test, toutes leurs séances restant dans le même lot.
- Le script local calcule une erreur absolue par personne et par tranche,
  puis moyenne les tranches de chaque personne et enfin les personnes.
  Sur le lot test, l'erreur passe de 8,37 à 7,31 bpm. La référence est la
  relation linéaire entre réserves cardiaque et d'oxygène.
- La CI compare uniquement cinq moyennes par lot. Sur le lot test, son
  erreur passe de 5,22 à 1,30 bpm. Les écarts individuels se compensent
  dans cette mesure. Le test porte sur la cible cardiaque à effort connu.
  La dérive dans la durée reste contrôlée séparément par FitRec.
- La correction de population est maximale à 45 % de réserve, s'annule
  aux extrémités et laisse la priorité au biais cardiaque personnel non nul.
  Sa dépendance à la FC de repos reste une hypothèse. Les limites des
  zones importées et les valeurs de FC maximale sont conservées.

### Pertes sudorales et chaleur

- [Essai à 31 °C, tableau 1](https://pmc.ncbi.nlm.nih.gov/articles/PMC5079215/).
  Onze coureurs, 60 min à 70 % de VO₂max, humidités relatives de 23 à 71 %.
  On multiplie chaque débit en g/min par 30 min puis on additionne les
  deux périodes, avec 1 kg ≈ 1 L. Le profil de 72 kg a une VO₂max de 61
  et la ventilation est estimée à 3,5 m/s. La correction atténue la hausse
  de sudation par forte température ressentie. Un taux personnel déplace la
  référence et conserve cette réponse à la température, y compris au froid.
- [Autre protocole à 30 °C](https://pmc.ncbi.nlm.nih.gov/articles/PMC10405772/).
  Neuf hommes, 53 % d'humidité, ventilation de 12 km/h. Sur 45 min on
  utilise 3,581 L/min de VO₂ pour 80 kg et un pic de 60 mL/kg/min.
  Les 15 dernières minutes sont estimées à 80 % du pic. Le modèle reste
  trop haut à 1,53 L contre 1,30 ± 0,17 L. Les deux essais évaluent la
  perte de sueur. Ils ne valident ni la soif, ni l'absorption d'eau, ni
  les besoins en électrolytes.
- [Comparaison à 13 et 32 °C](https://pmc.ncbi.nlm.nih.gov/articles/PMC5605161/).
  Les vitesses aux deux seuils lactiques de 17 coureurs passent de 12,3 à
  11,7 et de 14,4 à 13,7 km/h. Le moteur compare 50 et 60 % d'humidité à
  intensités fixes de 70 et 80 %, avec un vent supposé de 1 m/s et une
  moyenne sur la dernière minute de 15 min à plat. Cette approximation
  contrôle l'ordre de grandeur du ralentissement initial. La constante
  de la chaleur ambiante est de 35 min, celle du surhabillage de 15 min. Il reste à
  mesurer les effets prolongés, le froid, la pluie et le vent en extérieur.

### Comparaison thermique

Pour isoler l'effet du modèle, exécuter la même sonde dans les deux versions
puis apparier les lignes par les dix premières colonnes. Pour la référence
`45907e7` (même physiologie que `06371ea`), copier au préalable le nouvel
exemple `crates/pyren3d-terrain/examples/thermal_sweep.rs` dans un worktree
secondaire de cette version.

```sh
mkdir -p target
cargo run --locked --release -p pyren3d-terrain --example thermal_sweep > target/thermal-sweep.csv
```

Chaque version simule 1 494 courses d'une heure et produit 4 482 relevés à
15, 30 et 60 min. Le coureur de 70 kg (VO₂max 50, FC de repos 50 et maximale
190) avance sur le plat à 1 500 m, sans boire ni manger, par pas de 1 s.
La charge thermique est une fraction de fatigue du jeu. Elle ne représente
ni une température corporelle ni un risque médical.

- 1 170 essais combinent six tenues, trois consignes (35, 45 et 60 %) et
  65 températures. Le balayage de −20 à 40 °C par degré inclut quatre
  points supplémentaires autour de 10 °C dans l'air et 21 °C apparents.
  L'air est à 50 % d'humidité, sans pluie, avec un vent transversal de 2 m/s.
- 324 essais à 60 % font varier vent, pluie, humidité, aptitude à la chaleur
  ou sudation renseignée. Les cas « vide » et « rangée » ont la même masse
  transportée pour isoler l'effet d'une veste laissée dans le sac.

Avec le maillot long et le short (250 g) à 60 % après une heure au sec,
on mesure les écarts suivants. Les distances sont arrondies au mètre.

| Air | Charge avant | Charge après | Distance avant | Distance après |
| --- | ---: | ---: | ---: | ---: |
| −10 °C | 42,9 % | 43,0 % | 8 429 m | 8 425 m |
| 0 °C | 0 % | 5,7 % | 8 761 m | 8 708 m |
| 10 °C | 0 % | 0 % | 8 761 m | 8 761 m |
| 22 °C | 0 % | 1,3 % | 8 761 m | 8 754 m |
| 34 °C | 67,7 % | 64,4 % | 8 169 m | 8 190 m |
| 40 °C | 67,7 % | 74,8 % | 8 169 m | 8 126 m |

À 35 %, passer de 10 à 10,01 °C avec la même tenue donnait 35,02 m de plus.
L'écart est désormais nul au millimètre près. À 60 % avec la veste portée
en plus, passer de 20,99 à 21,01 °C apparents donnait 104,39 m de plus.
L'écart passe à −0,045 m. Ces contrôles vérifient la continuité et la
sensibilité du jeu. Ils ne valident pas les coefficients sur le terrain.
À masse égale, laisser une veste dans le sac ou partir sans veste donne
la même distance dans tous les cas appariés. À −10 °C et 60 %, la différence
était de 447,65 m en une heure. Saisir la référence de sudation par défaut
(1 L/h à 20 °C en zone 2) conserve aussi la même perte d'eau simulée.

Le réglage a été vérifié avec `python3 -B scripts/validation/score.py`.
L'erreur sur le ralentissement à 32 °C passe de 0,939 à 0,599 point.
Sur les trois Western States de contrôle, l'écart absolu moyen aux médianes
passe de 6,52 à 6,53 % pour un départ à 95 %, et de 6,94 à 6,92 % avec
récupération. À la Hardrock, l'erreur à l'arrivée pour le groupe le plus lent
augmente de 2,56 à 2,67 %. Ces comparaisons ont servi au réglage. Une
validation indépendante demanderait de nouvelles courses.

Voir aussi [les stratégies en montagne](evenements-course.md#effet-thermique-et-comparaison-des-stratégies).

### Glucides

Les publications mesurent l'oxydation exogène par traceur. On compare donc
les grammes effectivement utilisés par minute. La masse ingérée, le transit
gastrique, l'absorption et l'oxydation restent distincts.

- [Glucose seul](https://pubmed.ncbi.nlm.nih.gov/32168107/). Douze hommes,
  100 min à 70 % du pic, 20 g toutes les 20 min ou 5 g toutes les 5 min.
  Le modèle surestime encore les deux valeurs (0,48 et 0,42 g/min contre
  0,38 et 0,31) et reproduit le sens de l'écart.
- [Glucose et fructose](https://pubmed.ncbi.nlm.nih.gov/20543747/). À environ
  60 % de VO₂max, le mélange 2 pour 1 fournit 90 g/h pendant 120 min.
  Les prises simulées de 22,5 g toutes les 15 min sont une hypothèse.
  L'oxydation sur la deuxième heure atteint 1,16 g/min contre 1,14 mesuré.

La constante de temps commune de 50 min est un compromis parmi les durées
testées sur ces deux protocoles et les montées de la Western States.
Le plafond du mélange s'applique après le transit. La règle des 2 h 30
s'applique toujours à la planification automatique. Ces scénarios servent
uniquement à tester le simulateur.

## Pluie, vent et froid en montagne

Le job lance aussi `examples/mountain_weather.rs`. Les observations de
terrain restent dans `scripts/validation/mountain_weather.py`. Les deux
courses fournissent des ordres de grandeur. Les données publiées ne
permettent pas d'isoler un effet causal par degré, par mm de pluie ou par
km/h de vent. Le banc affiche les écarts absolus et relatifs, y compris
lorsque le modèle se trompe sur leur sens.

### OCC du Mont-Blanc

[Étude des éditions 2017 à 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC9962197/),
méthodes pour la météo et tableau 1 pour les temps. Les quatre effectifs
du tableau totalisent 5 656 arrivées. Le texte en indique une de moins.
Ces arrivées peuvent inclure plusieurs participations d'une même personne.

| Année | Arrivées | Température | Humidité | Pluie du jour | Moyenne des arrivées |
|---|---:|---:|---:|---:|---:|
| 2017 | 1 429 | 14,2 °C | 95 % | 16,3 mm | 10 h 17 min 38 s |
| 2018 | 1 473 | 16,3 °C | 76 % | 0 mm | 10 h 26 min 19 s |
| 2019 | 1 414 | 18,5 °C | 78 % | 1,8 mm | 10 h 25 min 05 s |
| 2021 | 1 340 | 17,1 °C | 71 % | 0 mm | 10 h 12 min 35 s |

Les 56,3 km et 3 460 m de montée sont répartis sur quatre montées et
quatre descentes régulières. Hypothèses communes aux quatre éditions pour
limiter les variables libres, sentier T2 avec 25 % de rocher, météo de
référence à 1 000 m, pluie répartie sur 24 h, vent inconnu mis à zéro,
tenue non imperméable de 0,26 clo, VO₂max de 55, intensité de 48 %,
aucun arrêt. Les temps simulés restent environ 18 à 20 % trop rapides.
En 2017 le moteur donne +1,5 % par rapport aux années sèches, contre
−0,3 % observé. Il reste à obtenir les temps des mêmes coureurs sur des
tronçons identiques et la météo à leur passage pour distinguer l'impact
du terrain, de la pluie et des changements de peloton.

### Lysá hora en hiver

[Étude de janvier 2014](https://pmc.ncbi.nlm.nih.gov/articles/PMC6527803/),
section météo et tableau 1. Les 20 participants étudiés ont parcouru
78,7 ± 26,8 km en 24 h. Le parcours alterne montée et descente sur une
boucle de 11,4 km et 764 m de D+. Le banc utilise −19 °C au sommet à
1 323 m et 88,5 % d'humidité, puis applique le gradient du moteur.
La station rapporte un refroidissement éolien jusqu'à −28,9 °C.
La vitesse de vent de 5 m/s est une hypothèse. La simulation suppose
un aller-retour nord-sud sur neige, 1,3 clo imperméable, 10 min d'arrêt
à chaque tour, une intensité de 48 % et trois VO₂max de 45, 50 et 55.
Les profils des deux courses pèsent 76 kg et reçoivent 20 g de glucides
toutes les 20 min. Les ravitaillements en eau ne sont pas simulés.

Seuls les tours terminés comptent au classement simulé. Les trois profils
terminent huit tours (91,2 km), avec 94,3 à 102,5 km en comptant la boucle
inachevée. La dispersion entre coureurs ne mesure pas l'incertitude sur
la moyenne. Les garde-fous du banc sont un écart maximal de 25 % sur les
temps OCC, de 5 points sur les variations entre éditions et d'un écart
type sur les distances hivernales. Ces seuils larges signalent les grosses
régressions. Ils ne certifient pas la précision individuelle.

### Contrôles de mécanismes

- [Essai en soufflerie](https://pubmed.ncbi.nlm.nih.gov/38867667/).
  À 21,5 km/h d'air relatif, les auteurs estiment +2,2 % de VO₂ de face
  et −3,1 % de dos. Le moteur approxime la traînée dans l'axe du déplacement
  et retire celle déjà présente sans vent. Le vent au corps vaut 67 % du
  vent à 10 m. Le surcoût est borné entre −6 et +12 % par hypothèse.
  Le vent relatif sert aussi au bilan thermique. La CI vérifie l'ordre des
  distances de face, de travers et de dos à 12 °C, toutes choses égales.
- [Essai de course à 10 °C](https://pubmed.ncbi.nlm.nih.gov/39225023/).
  Onze hommes ont couru une heure avec ou sans 10 mm/h de pluie et 3 m/s
  de vent. La CI compare le sens de variation de la VO₂ à allure maintenue
  proche de 3 m/s. La direction transversale et cette allure sont supposées.
  L'essai original fixait la charge à 70 % de la VO₂max. Il ne fournit
  pas de coefficient de pénalité indépendant pour chaque facteur.
- La saturation progressive d'une couche exposée suit une constante de
  600 s divisée par le débit en mm/h borné entre 0,25 et 5. Au maximum
  elle perd 50 % de son isolation. Le séchage a une constante de 30 min
  à l'air et 90 min à couvert. Le déficit d'isolation et le refroidissement
  des vêtements mouillés alimentent la fatigue thermique par leur maximum.
  Ces paramètres restent des hypothèses. Les tests comparent à tenue égale
  la pluie, une protection imperméable, le temps sec et le grand froid.

## Rejeux GPX avec météo horaire

Ce banc complète les contrôles simplifiés. La Western States 2024 sert au
réglage, 2025 et 2026 au contrôle temporel, et la Hardrock 2026 à un contrôle
sur un autre parcours. Le banc précédent utilisait déjà les agrégats de la
Western States. Seule la Hardrock est une nouvelle course pour le moteur.

| Édition | Départ UTC | Points GPX | Postes, arrivée comprise | Dossiers retenus |
|---|---|---:|---:|---:|
| Western States 2024 | 29 juin à 12 h | 15 315 | 20 | 249 |
| Western States 2025 | 28 juin à 12 h | 15 315 | 20 | 228 |
| Western States 2026 | 27 juin à 12 h | 15 315 | 20 | 268 |
| Hardrock 2026 | 10 juillet à 12 h | 5 347 | 14 | 115 |

### Géométrie

- Le [GPX Western States 2024](https://www.wser.org/wp-content/uploads/gpx/WSER2024.gpx)
  sert aussi pour les deux éditions suivantes. L'[historique des variantes](https://www.wser.org/course-variations-1974-present/)
  indique le même parcours général de 2017 à 2026. Aucune garantie point par
  point pour 2025 et 2026. Le nouveau parcours de 2027 est exclu.
- Pour la [Hardrock](https://www.hardrock100.com/hardrock-course.php), on
  utilise le [GPX de juillet 2026](https://www.hardrock100.com/files/course/HR100-Course-Clockwise.gpx)
  au sens des aiguilles d'une montre, déviation de Sydney Basin incluse.
  Le [tableau des postes](https://www.hardrock100.com/files/course/HR100-2026-Course-Aid-Stations.pdf)
  donne les coordonnées. L'arrivée de la boucle est forcée au dernier sommet
  du tracé. Tous les postes des deux épreuves sont à moins de 60 m d'un
  point du GPX et leur ordre est vérifié.
- Les empreintes SHA-256 des GPX sont épinglées dans `race_data.py`. Chaque
  point est conservé dans l'ordre sous forme de distance cumulée horizontale
  au centimètre, altitude au décimètre, azimut au dixième de degré et numéro
  de maille. Les segments de longueur nulle ne consomment aucun temps.
  Longueurs calculées de 160,26 km et 158,89 km, sans étirement à la distance
  annoncée par les organisateurs.
- Les GPX ne contiennent pas d'altitudes. Interpolation bilinéaire des
  [Terrain Tiles de Mapzen et contributeurs](https://registry.opendata.aws/terrain-tiles/)
  au zoom 13, moyenne mobile sur 100 m puis pente centrée sur 50 m.
  Les D+ reconstruits atteignent environ 6 118 et 10 033 m. La résolution
  du relief, le lissage et les lacets très serrés restent sources d'écart.

### Météo, départ et pointages

[ERA5 via Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api)
([attribution CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)),
données Copernicus modifiées. Les quatre jours UTC incluent les douze
heures avant le départ. On conserve 96 heures par maille, sur cinq mailles
pour la Western States et quatre pour la Hardrock. Les sept champs sont
température, humidité relative, précipitations, vitesse et provenance du vent,
neige et nébulosité. Le moteur interpole dans le temps sur la maille ERA5 la
plus proche, à 0,25°, applique son gradient d'altitude et projette le vent
selon l'azimut du segment. À chaque changement de maille le sol est réinitialisé
avec l'historique local. Un trou ou un dépassement de l'archive invalide le
rejeu. La réanalyse ne restitue pas tous les microclimats de vallée et de crête.

La Western States réutilise les médianes de [ses pointages](https://www.wser.org/splits/)
déjà vérifiées dans `western.json`, selon le filtrage décrit plus haut.
Les [passages de la Hardrock](https://www.opensplittime.org/events/hardrock-100-2026/spread)
donnent entrées et sorties à la minute et arrivée à la seconde. Sur 116
arrivées, une est incomplète. Les trois groupes sont définis à Telluride
(avant 8 h, de 8 h à moins de 9 h 30 et à partir de 9 h 30). On calcule
séparément les médianes des temps cumulés, des pauses et des tronçons sans
arrêt. La somme des médianes peut différer de la médiane des sommes.
Aucun nom ni numéro de dossard dans les données de CI. Les 860 dossiers
ne représentent pas nécessairement 860 personnes distinctes.

### Lecture des erreurs

Les journées indépendantes sont simulées en parallèle dans la limite des
processeurs disponibles. Chaque journée conserve l’ordre des trois profils
et le rapport JSON reste trié par clé pour faciliter les comparaisons.

`examples/race_replay.rs` utilise les mêmes profils types que le premier
banc Western States, une tenue de 0,26 clo et 400 g, une technicité de 1,15
avec supplément d'adhérence dégradée selon l'humidité du sol. Le modèle
applique les effets thermiques, le coût du vent, la fatigue et les apports.
Pas de déficit hydrique imposé. L'intensité, la tenue et la nourriture sont
des hypothèses communes aux courses. Chaque pas dure une seconde au maximum
et se termine au plus tard au prochain sommet du GPX.

1. Le rejeu principal ignore les chronos et les arrêts. Les trois profils
   passent sur chaque tracé. L'association aux groupes utilise le troisième
   poste. Les temps d'arrivée bruts sont comparés aux temps écoulés officiels,
   arrêts compris. Les erreurs des tronçons commencent après le troisième poste.
2. Le recalage multiplie les temps par le ratio observé/simulé au troisième
   poste. Aucun poste ultérieur ne modifie ce ratio. C'est une correction
   des chronos a posteriori, la météo du rejeu reste à l'heure simulée.
3. Un second rejeu Hardrock impose les arrêts médians pour étudier leur
   effet, récupération et décalage de météo compris. Il est exclu du score
   prédictif. L'erreur brute d'arrivée augmente de 4,15 à 7,20 %. Une partie
   de l'accord initial vient donc d'erreurs qui se compensent.

La CI montre les erreurs absolues relatives moyennes, en donnant le même
poids à chaque groupe puis à chaque tronçon. `races_before.json` contient
les sorties du moteur de `63188de` sur les mêmes entrées. Une dégradation
supérieure à 0,5 point sur une métrique d'une édition déclenche une alerte
bloquante. Ce seuil est une tolérance de développement.

Sur la Western States 2024, le moteur surestimait notamment la durée de
la montée vers Michigan Bluff par temps chaud. La pénalité supplémentaire
sur la foulée devient progressive sur les cinq premiers degrés au-dessus
du seuil et sature à 4 % pour une aptitude moyenne. Le surcoût métabolique
et la pénalité liée à des vêtements trop chauds restent distincts.
L'erreur brute sur les tronçons diminue surtout en 2025, de 16,76 à 16,27 %.
L'arrivée recalée se dégrade sur cette édition, de 2,16 à 2,29 %. Il reste
trop peu de pluie rencontrée pour ajuster un coefficient d'adhérence.

### Reproduction

Le contrôle GitHub est entièrement hors ligne après installation des outils.
Pour régénérer les données à partir des sources, avec Python, NumPy et Pillow,
depuis la racine du dépôt, choisir un cache en dehors du dépôt.

```sh
python3 -B scripts/validation/race_data.py /chemin/vers/cache-externe
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

Le cache inclut la page de résultats publique de la Hardrock. Les archives
météo peuvent être révisées et les organisateurs peuvent remplacer le GPX.
En cas de changement d'empreinte, utiliser l'archive de l'édition concernée.

## Dynamique d'effort et remontées après une descente

### Ce que calcule la simulation

En intensité continue, le moteur distingue la fatigue immédiate des jambes
et l'usure qui persiste pendant la sortie. Une pente montante plus forte
que la pente récente entraîne un surcroît d'effort qui s'atténue avec la
moyenne glissante sur 60 s. Une fois la pente stabilisée, il disparaît.
La récupération des jambes dépend de l'effort réellement fourni, des
aptitudes et des autres fatigues. Une pause du jeu fige la simulation.

En descente, la vitesse retenue est celle que le terrain et le matériel
permettent d'atteindre. Le freinage sollicite les jambes, même à faible
demande aérobie. Chaque mètre de descente pondéré par l'allure, la pente,
les bâtons et l'aptitude en descente reçoit un facteur supplémentaire
`(0,60 + 0,45 × min(v / 3,2, 1,5)²) × (1 + min(charge / masse, 0,40))`,
avec v en m/s. La perte de contrôle en pente raide dépend à la fois de
la fatigue immédiate et de cette usure. Celle-ci augmente aussi le coût
des remontées. La nage ne crée aucun dénivelé de freinage.

La [revue de Bontemps et coll.](https://pubmed.ncbi.nlm.nih.gov/33037592/)
motive la prise en compte de la pente, de la vitesse et de la durée.
Les coefficients restent des hypothèses de jeu. Les résultats publiés
sur le coût énergétique varient selon le protocole et l'habitude de descendre,
comme dans [cette étude de descentes répétées](https://pubmed.ncbi.nlm.nih.gov/34098176/).

### Comparaison au moteur précédent

`races_f83851f.json` conserve uniquement les temps de passage simulés par
`race_replay` sur le commit `f83851f` avec les entrées de `replays.inputs`.
La CI garde les contrôles antérieurs et signale aussi une hausse de plus
de 0,5 point par édition sur l'arrivée brute, les tronçons bruts ou les
remontées. Après le troisième poste, on retient tous les tronçons de
dénivelé net positif précédés d'un tronçon de dénivelé net négatif.
Il s'agit de cinq remontées par Western States et de trois à la Hardrock.
Les tronçons peuvent contenir des contre-pentes. Les temps sont les
médianes de trois groupes par édition. Chaque édition pèse autant.

| Édition | Arrivée brute (%) | Tronçons bruts (%) | Remontées (%) |
|---|---:|---:|---:|
| Western States 2024 | 8,11 → 7,01 | 13,41 → 12,65 | 17,07 → 16,33 |
| Western States 2025 | 11,14 → 10,02 | 16,27 → 15,36 | 20,46 → 19,41 |
| Western States 2026 | 11,45 → 10,27 | 15,76 → 14,88 | 17,66 → 16,72 |
| Hardrock 2026 | 4,15 → 2,49 | 13,75 → 12,12 | 19,89 → 18,04 |

Les résultats des quatre éditions ont été consultés pendant la sélection
du modèle. Il reste à le tester sur une course indépendante. Les pointages
ne mesurent pas la fatigue musculaire individuelle. L'erreur d'arrivée
après recalage au troisième poste augmente de 2,84 à 2,97 % en moyenne.
Sur le profil simplifié de Pikes Peak, l'erreur du rapport des durées de
descente et de montée augmente de 6,83 à 9,29 %.

Le test Rust `same_descent_faster_braking_carries_into_the_next_climb`
isole un changement de consigne. Sur 10 km à −10 % puis 6 km à +15 %,
passer de 48 à 75 % en descente porte la fatigue immédiate des jambes
de 34 à 50 % au pied de la montée. À 55 % sur la remontée, le temps passe
de 1 h 28 min 33 s à 1 h 30 min 47 s. Ce test synthétique contrôle aussi
la stabilité du résultat quand le pas de simulation est divisé par quatre.

## Fatigue sur les efforts longs

Le modèle à intensité continue suit trois indices normalisés. La fatigue
centrale dépend de la demande aérobie réelle et de la contrainte thermique.
La fatigue périphérique suit le travail des jambes, y compris le freinage
en descente et le soulagement dû aux bâtons. La fatigue métabolique suit
le besoin en glucides rapporté au stock de départ, après déduction des
glucides alimentaires effectivement oxydés. Quand le stock baisse, la
même demande pèse davantage. Un gel encore dans l'estomac ne donne donc
aucun crédit immédiat.

Ces choix s'inspirent des travaux sur la [fatigue centrale en trail](https://pubmed.ncbi.nlm.nih.gov/33428289/),
les [mécanismes neuromusculaires en ultra de montagne](https://doi.org/10.1371/journal.pone.0017059)
et la [disponibilité des glucides](https://pubmed.ncbi.nlm.nih.gov/20726621/).
Les coefficients du jeu ne sont pas des mesures de force musculaire ni des
prédictions médicales. Les changements de coût énergétique varient selon
le terrain et le protocole, comme l'illustre [Vernillo et coll.](https://pubmed.ncbi.nlm.nih.gov/25751128/).

Les indices montent progressivement à partir de 15 minutes en mouvement.
Chaque pas intègre une charge et une récupération bornées. Ralentir assez
ou s'arrêter en course permet une récupération partielle. L'indice
périphérique redescend plus lentement que l'indice central. La pause du
jeu gèle tout. La composante d'usure excentrique déjà acquise reste distincte.
Le plafond d'effort peut perdre jusqu'à 32 % de la réserve aérobie et
la distance par foulée jusqu'à 10,5 % à puissance égale, avec au plus
0,6 % de perte supplémentaire liée au temps sur les jambes. Les limites
de terrain, de matériel et de réserves restent prioritaires si plus strictes.
La fiche d'effort et les courbes du bilan présentent ces indices.

### Rejeu et contrôle chronologique

Le contrôle GitHub compare chaque édition à la version `deaf253`. Pour le
dernier tiers, on retient tous les tronçons après le poste le plus proche
des deux tiers de la distance calculée sur le GPX. Chaque erreur utilise
la durée du tronçon pour ne pas reporter un retard du début de course.
Une dégradation de plus de 0,5 point sur l'arrivée brute, les tronçons
ou le dernier tiers d'une édition fait échouer le contrôle.

Les 860 dossiers des quatre éditions déjà étudiées ont servi à comparer les
variantes. Sur ces éditions à poids égal, l'erreur brute d'arrivée passe
de 7,45 à 6,01 %, celle des tronçons de 13,75 à 12,29 % et celle du dernier
tiers de 11,00 à 10,57 %. L'erreur d'arrivée après recalage au troisième
poste augmente de 2,97 à 3,10 %. Sur le profil simplifié de Pikes Peak,
l'erreur du rapport descente/montée passe de 9,29 à 9,53 %.

La [Western States du 26 juin 2021](https://www.wser.org/year-by-year/)
sert de contrôle après choix des coefficients. Les [pointages de l'organisateur](https://www.wser.org/wp-content/uploads/stats/wser2021.xlsx)
sont officieux. Le classeur contient 208 arrivées sous 30 h. Le poste
Ford's Bar ne fournit aucun passage exploitable. On le retire des deux
séries sans raccourcir le trajet. Pour une paire entrée-sortie on utilise
l'entrée. Sur 191 dossiers complets, 159 restent après exclusion des noms
déjà rencontrés parmi les arrivants de 2022 à 2026 et des doublons.
Les groupes de 34, 96 et 29 dossiers donnent les erreurs suivantes.

| Mesure sur les médianes de groupe | Avant | Après |
|---|---:|---:|
| Arrivée brute | 6,47 % | 4,76 % |
| Tronçons bruts | 11,29 % | 9,98 % |
| Dernier tiers | 10,36 % | 9,86 % |

La météo ERA5 correspond à 2021 et le tracé commun reste celui de 2024.
Les variantes de parcours, les pauses et la sélection des seuls arrivants
limitent ce contrôle. Il ne valide ni une mesure individuelle de fatigue
ni la généralisation à une autre montagne.

Pour régénérer `scripts/validation/endurance.json`, compiler `race_replay`
en mode release au commit `deaf253`, conserver le binaire à part, puis lancer
depuis le dépôt actuel avec NumPy et Pillow installés.

```sh
python3 -B scripts/validation/endurance_data.py /chemin/cache /chemin/race_replay-deaf253
```

Le fichier conserve les médianes, les effectifs, la météo, les empreintes des
classeurs et les temps du moteur de référence. Les noms restent en mémoire
durant la génération. Seuls le parcours et la météo sont fournis au simulateur.

## Calibration expérimentale du matériel

Voir le [banc des équipements](validation-equipements.md) pour les protocoles, les données ouvertes et les comparaisons par scénario.

## Allure des ultras, arrêts et endurance individuelle

L’[analyse des Western States de 2006 à 2023](https://www.nature.com/articles/s41598-025-92141-2)
motive une comparaison des rythmes selon la progression et le niveau.
Une [étude de 90 minutes chez des trailers](https://pubmed.ncbi.nlm.nih.gov/41130463/)
montre aussi que la perte de performance dépend du terrain. Les coefficients
ci-dessous sont des hypothèses de simulation ajustées sur les passages.
Aucune de ces études ne mesure directement ces coefficients sur 160 km.

### Ce que décide le moteur

* En pilotage automatique sur itinéraire, l'ajustement est nul jusqu’à
  30 km et croît linéairement jusqu’à 80 km. À chaque seconde, la consigne
  effective part du curseur. La modulation maximale au départ vaut +4 points
  sur le plat et −8 à 20 % de pente. Le surcroît initial disparaît à 35 %
  du parcours. La retenue en montée décroît avec la distance restante.
  La charge neuromusculaire et métabolique retire jusqu’à un point.
  Le stress thermique ou digestif retire jusqu’à quatre points et limite
  la relance progressive des 10 derniers pour cent (+8 au maximum).
  Les plafonds physiologiques s'appliquent ensuite.
* La modulation s'atténue au voisinage de la marche et du maximum. Le
  curseur reste intact. Le pilotage manuel, « Me demander », la relance
  explicite, la nage, les anciens fantômes par zone et les consignes
  de compétition gardent la main. Les fantômes automatiques à intensité
  continue utilisent la même politique que la sortie solo.
* En refuge ouvert, seuls les arrêts automatiques déjà nécessaires sont
  concernés. Le temps simulé est le maximum du service et du budget, avec
  l'attente avant le service. Le budget, borné à 30 minutes, dépend du
  rythme moyen en mouvement depuis le début de l’itinéraire, de la distance
  depuis le dernier poste utilisé, de la progression, du type d’achat et
  de l’aptitude de récupération. Un changement d'itinéraire recale les
  distances et le temps de référence. Une pause du jeu fige le moteur.
* À un arrêt réel de la simulation, la fraction des indices central et
  périphérique supérieure à 0,30 décroît avec une constante de temps de
  7,5 minutes à récupération nominale, en plus de la récupération lente.
  Un déficit d’isolation au froid réduit cette récupération rapide.
  Ce mécanisme évite de surestimer le bénéfice des arrêts hivernaux.
  Les dommages excentriques restent acquis et le glycogène ne remonte pas.
* Soit b = (endurance − 50)/50. À profil sans correction historique,
  l’effet sur la foulée atteint 0,05 b à trois heures puis 0,11 b à vingt
  heures de mouvement. Auparavant le maximum s'appliquait dès trois heures.
  La perte de foulée liée à la fatigue lente est multipliée par 1 − 0,35 b.
  Ces deux changements s’atténuent linéairement avec la valeur absolue de
  la correction personnelle tardive, jusqu'à s'annuler pour ±10 %.
  L’endurance ne se déduit pas de la VO₂max.

### Protocole reproductible

Les commandes habituelles de validation exécutent aussi `pacing.py`.
`pacing_before.json` conserve les passages de `race_replay` à db77adf,
intensité 48, sans arrêt imposé. On conserve les trois profils, leur
endurance neutre à 50, les mêmes GPX, l'alimentation et la météo horaire.
Les passages et les durées réelles ne sont pas fournis au moteur.
Chaque poste intermédiaire est une occasion d’arrêt dans ce scénario
organisé. À la Hardrock, Telluride, Ouray, Grouse et Sherman sont modélisés
comme des ravitaillements importants. Les autres sont des arrêts simples.
Les services commerciaux des refuges du jeu ne sont pas imposés aux postes
de course. Aucun arrêt n’est ajouté après la ligne.

Les arrivées incluent tous les arrêts. Les tronçons Hardrock retranchent
l’arrêt au poste précédent pour respecter le format entrée/sortie.
Western States ne sépare pas les deux horloges. Chaque édition et chaque
groupe ont le même poids. Le dernier tiers débute au poste le plus proche
des deux tiers de la distance. Western States 2024 et Hardrock 2026 ont
été examinées pendant le développement. Les éditions Western States
2021, 2025 et 2026 contrôlent le réglage sur le même parcours. Les tests
exigent un gain moyen à l’arrivée et sur les tronçons de contrôle et
refusent une dégradation de plus de 0,50 point par édition et par mesure.
Cette tolérance pratique ne constitue pas un test de significativité.

Les pointages publics de la Hardrock proviennent d’OpenSplitTime
([2024](https://www.opensplittime.org/events/hardrock-100-2024/spread),
[2025](https://www.opensplittime.org/events/hardrock-100-2025/spread),
[2026](https://www.opensplittime.org/events/hardrock-100-2026/spread)).
Pour reconstruire `stops.json`, conserver les trois pages dans un cache
externe sous les noms `hr2024.html`, `hr2025.html`, `hr2026.html`, puis lancer
`python3 -B scripts/validation/stop_data.py "$CACHE" > scripts/validation/stops.json`.
Seuls les agrégats des arrivants aux pointages complets et monotones sont
versionnés. Les entrées et sorties sont à la minute près.

1. Pour isoler la durée d’arrêt, on fournit au modèle le temps médian déjà
   passé en mouvement à l’entrée de chaque poste. Les groupes sont les
   tiers du classement au troisième poste. La référence constante est la
   médiane des médianes de poste de 2024. Le parcours de 2025 est inversé.
   Cette mesure conditionnelle évalue une décision en cours de route.
2. Pour l’endurance, en sens horaire uniquement, on rapporte le temps de
   mouvement de Burrows à l’arrivée à celui du départ à Telluride, par
   arrivant. On compare l’écart interquartile divisé par la médiane dans
   chaque groupe de passage à Telluride (avant 8 h, de 8 h à 9 h 30,
   puis au-delà) à la variation entre les aptitudes 30 et 70 divisée par
   la simulation à 50, à VO₂max identique. Ce contrôle vérifie la sensibilité.
   Les scores individuels sont inconnus et les différences observées
   comprennent aussi le terrain, la météo, la stratégie et les incidents.
   Les abandons ne sont pas représentés.

### Variabilité entre coureurs et gestion du dernier tiers

Le modèle distingue le coût durable du freinage de la capacité à relancer.
Les [résultats sur quatre parcours d’ultra](https://pubmed.ncbi.nlm.nih.gov/36412765/)
motivent une attention particulière aux descentes tardives. Une
[étude de terrain en montagne](https://pubmed.ncbi.nlm.nih.gov/26691599/)
rapporte une reprise de vitesse dans les 10 derniers pour cent. Cette
réponse varie selon le terrain et les personnes. Les fonctions suivantes
sont des choix de simulation. Leurs coefficients ne proviennent pas
directement de ces publications.

**Foulée individuelle avant le recalibrage des efforts longs.** La
[formule actuelle et sa validation après 15 h](durabilite-15h.md) remplacent
le calcul historique ci-dessous. On note h les heures en mouvement, E la charge
excentrique équivalente en mètres (freinage et durée sous charge), M la
fatigue métabolique et b l’endurance centrée entre −1 et +1. Soit S la
saturation dans [0, 1]. Après six heures en mouvement, le terme individuel
ajouté avant la saturation de la foulée est donné par

```text
B = S((E/h − 200) / 120)²
D = M × S((h − 24) / 12)
R = 0,095 × S((h − 6) / 10) × S((E − 2400) / 4000)
    × (B + (1 − B) × D / 2) × tanh(2b)
```

Le terme est nul pour un profil neutre, même en fin d’ultra. Le calcul
dépend de la charge effectivement accumulée. Les bâtons, la technique,
la vitesse, la masse portée et les apports peuvent donc influer sur sa
valeur. Comme pour la redistribution sur vingt heures, le coefficient
générique est réduit par 1 − |late| / 0,10. La correction personnelle
`late` provient désormais directement du coureur. Les modificateurs
reconstruits à chaque seconde pouvaient auparavant masquer ce réglage.

**Pilotage automatique.** De 55 à 75 % du parcours, la retenue en descente
augmente progressivement, selon la pente, E et la fatigue périphérique.
Elle s'atténue pendant les 10 derniers pour cent. Sur les 5 derniers pour
cent, au maximum 5 km, la disponibilité de la réserve d’effort et le confort
thermique et digestif modulent la relance. Au maximum, la composante centrale
du coût de foulée baisse de 75 % et le coût mental de 70 % pendant le pas.
Les indices de fatigue ne sont pas effacés. Les plafonds de glycogène,
d’hydratation et de vitesse technique s’appliquent toujours. La relance
automatique ne modifie ni une consigne manuelle ni une consigne de compétition.

**Validation appariée.** La référence `durability_before.json` est le
rejeu à 851c1a7 des cinq éditions aux scores 30, 50 et 70 pour chacun des
trois profils aérobies, soit 45 simulations. Le protocole est identique
après modification. Les pointages individuels des
[Western States](https://www.wser.org/year-by-year/) sont agrégés par
`python3 -B scripts/validation/durability_data.py` en reprenant les mêmes
exclusions et les mêmes groupes que précédemment. Pour chaque arrivant,
on divise la durée de Peachstone à l’arrivée par celle du départ à Duncan
Canyon. La Hardrock utilise Burrows et Telluride, hors arrêts. L’absence
de Ford’s Bar en 2021 ne change aucune des deux bornes.

Pour chaque groupe, la largeur réelle est 100 × (Q3 − Q1) / médiane de
ces ratios individuels. La largeur simulée vaut 100 × (ratio à 30 − ratio
à 70) / ratio à 50. On prend la valeur absolue de la différence **avant**
la moyenne des trois groupes. Un écart réduit indique une variabilité plus
proche de celle observée. Les aptitudes 30 et 70 sont des scénarios de
sensibilité, sans correspondance démontrée avec les quartiles des athlètes.
Les erreurs de temps utilisent le profil neutre et les médianes de groupe.

| Édition | Arrivants | Écart de dispersion (points) | Erreur des tronçons du dernier tiers | Erreur à l’arrivée |
|---|---:|---:|---:|---:|
| Western States 2024, réglage | 249 | 5,91 → 2,32 | 12,06 → 11,75 % | 5,61 → 5,60 % |
| Hardrock 2026, réglage | 115 | 8,50 → 6,06 | 4,76 → 4,74 % | 1,93 → 1,92 % |
| Western States 2021 | 159 | 9,40 → 5,82 | 9,60 → 9,28 % | 4,76 → 4,75 % |
| Western States 2025 | 228 | 6,28 → 3,84 | 12,84 → 12,48 % | 7,10 → 7,05 % |
| Western States 2026 | 268 | 7,04 → 2,29 | 12,30 → 11,93 % | 7,89 → 7,84 % |

GitHub exige une baisse moyenne de l’écart de dispersion et de l’erreur
sur les tronçons du dernier tiers des éditions de contrôle 2021, 2025 et
2026, équipondérées. La garde de 0,50 point sur les temps reste active
pour chaque édition. Les trois contrôles partagent un même parcours, déjà
utilisé pour des versions antérieures du moteur. À la Hardrock, la largeur
simulée reste de 8,67 % contre 14,72 % observés. On ne peut pas attribuer
toute la dispersion réelle à la résistance à la fatigue, ni en déduire
qu’un chrono personnel progressera dans les mêmes proportions.

Le [bilan glucidique et lipidique](metabolisme-ultra.md) détaille les équations, le contrôle sur tapis et la comparaison avant et après sur cinq éditions.

Le [contrôle de l’allure par niveau](allure-individuelle.md) compare séparément les profils rapides, intermédiaires et plus lents au troisième poste et à l’arrivée.

## Vigilance en ultra-trail

La [validation du sommeil et du rythme circadien](sommeil-ultra.md) détaille les
mesures nocturnes, les scénarios avec et sans sieste et les limites des pointages.

## Intensité et stratégie

Le [contrôle de la gestion d’effort](intensite-allure.md) compare six stratégies
sur cinq éditions, avec la même météo historique et les mêmes profils.

## Forme au départ et prévisions entre éditions

Le banc ajoute 54 simulations appariées, trois profils sur six épreuves
(Pikes Peak Ascent et Marathon, Afton 25 et 50 km, Western States 2023
et 2024). Chaque scénario change une seule variable face au témoin.
Une fatigue initiale de 60/100 doit ralentir la médiane, cinq points
d’endurance ou de récupération supplémentaires doivent l’accélérer.
Les limites sur les chronos et les tronçons publics restent contrôlées
dans `scripts/validation/readiness.py`. Ces courses ne fournissent pas
les mesures de sommeil ou de récupération des participants.

Un test distinct porte sur les temps officiels de deux éditions successives
de [Pikes Peak Marathon](https://results.pikespeakmarathon.org/2023/PPM/)
et de la [Western States](https://www.wser.org/splits/). La commande
`python3 -B scripts/validation/repeat_data.py` reconstruit les agrégats
hors CI et affiche les erreurs individuelles moyennes. Elle rapproche en
mémoire les noms normalisés uniques, le sexe et l’âge à un an d’écart.
Les homonymes, changements de nom et abandons limitent cette méthode.
Les 193 paires ne correspondent pas forcément à 193 personnes différentes.

La CI utilise les médianes de groupes d’au moins cinq arrivants classés
sur le seul temps antérieur. Elle teste le repère historique de l’application
avec la médiane du peloton précédent comme référence générique.
L’erreur absolue relative moyenne sur les groupes de Western States 2025
et 2026 doit diminuer en moyenne face à cette référence. Ces petits groupes
surreprésentent les coureurs rapides. La reprise directe du chrono antérieur
fait encore mieux sur ces parcours répétés. Ce test isole le repère historique,
sans reconstruire la physiologie de chaque participant. Les contrôles de
vitesse à FC connue sur la fiche restent distincts de cette prévision.

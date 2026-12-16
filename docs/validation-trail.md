# Validation du moteur de trail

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
  de sudation par forte température ressentie sur les profils sans mesure.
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
  d'accumulation thermique passe de 15 à 35 min en chaleur. Il reste à
  mesurer les effets prolongés, le froid, la pluie et le vent en extérieur.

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

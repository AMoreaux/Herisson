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

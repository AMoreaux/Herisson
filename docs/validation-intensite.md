# Que change une consigne de 100 % au lieu de 90 % ?

Le [modèle de départ rapide](depart-rapide.md) prolonge ce calcul avec deux états et remplace le surcoût transitoire décrit ci-dessous. La section [Profils des courses courtes](#profils-des-courses-courtes) détaille la correction du banc. Les résultats historiques en fin de page documentent la version `516ce37`.

Deux questions appellent deux mesures. Pour le jeu, on peut comparer deux simulations du même profil dans des conditions identiques. Pour le réalisme, les classements publics renseignent les temps et les arrivées manquantes. Ils ne donnent ni la consigne du coureur ni le motif de chaque abandon.

## Effort réalisé et perte de rendement

Les [temps limites à différentes vitesses relatives](https://pubmed.ncbi.nlm.nih.gov/11258638/) dépendent de la proximité de la vitesse critique et du coureur. La [composante lente de la consommation d’oxygène](https://pubmed.ncbi.nlm.nih.gov/21552162/) motive une dégradation progressive du rendement lors d’un exercice sévère. Le curseur du jeu ne représente ni un pourcentage de vitesse à VO₂max ni un pourcentage de FC maximale. Les coefficients ci-dessous sont des hypothèses de simulation.

On reprend les notations du [modèle de récupération](abandon-ultra.md#calcul-reproductible). Pour une fraction aérobie réalisée f, une fraction soutenable c et la charge q au voisinage du seuil sur réserve épuisée, on calcule

    x = borne((f − c) / (1 − c), 0, 1)
    cible = max(x⁶, q⁶)
    S(t + Δt) = cible + (S(t) − cible) exp(−Δt / τ)

Le maximum évite d’additionner deux descriptions du même effort. La puissance six accentue les écarts près du plafond. Le surcoût relatif vaut 0,035 S², soit au plus 3,5 %. Le carré laisse un effort bref coûter moins qu’une sollicitation prolongée. La constante τ vaut 420 × (1 + 0,25 e) secondes à la hausse et 900 / (0,50 + u) à la baisse. Une récupération active facile ou un arrêt simulé allègent la charge. Une pause du jeu fige le temps. Le terrain peut limiter f malgré une consigne maximale.

## Quelles courses ?

| Course et résultats | Arrivées | Abandons déclarés | Médiane des arrivées |
|---|---:|---:|---:|
| [Pikes Peak Ascent 2023](https://results.pikespeakmarathon.org/2023/PPA/) | 1 378 | 71 | 4 h 43 min 49 s |
| [Pikes Peak Marathon 2023](https://results.pikespeakmarathon.org/2023/PPM/) | 617 | 55 | 7 h 25 min 27 s |
| [Afton 25 km 2024](https://www.aftontrailrun.com/25km-results/) | 506 | 1 | 3 h 06 min 11 s |
| [Afton 50 km 2024](https://www.aftontrailrun.com/50km-results/) | 259 | 32 | 6 h 20 min 44 s |

Les [effectifs d’Afton](https://www.aftontrailrun.com/afton-2024-recap/) excluent les non-partants. À Pikes Peak, on garde les arrivées chronométrées hors délai (24 et 1), on écarte les disqualifications (5 et 1) et on utilise le classement général une seule fois par dossard. À la [Western States](https://www.wser.org/splits/), on mesure l’absence de pointage final parmi 2 191 départs de 2021 à 2026. Le dernier poste enregistré ne donne pas le lieu exact du retrait.

Les [points du parcours de Pikes Peak](https://www.pikespeakmarathon.org/course-info.html) permettent de comparer une montée et une montée suivie d’une descente. Le [profil d’Afton](https://www.aftontrailrun.com/maps-and-data/) est répété sur deux tours pour le 50 km, avec 2 335 pieds de montée par tour. Ces profils interpolés simplifient les pentes et la technicité. Ce sont des approximations des parcours. La [biomécanique en trail court](https://pubmed.ncbi.nlm.nih.gov/31114511/) invite notamment à séparer les performances en montée et en descente.

Les courses courtes utilisent une cellule horaire [ERA5 via Open-Meteo](https://open-meteo.com/en/docs/historical-weather-api) par site. Les heures de départ locales sont 7 h à Pikes Peak, 7 h 30 et 6 h 30 à Afton. Sans trace orientée, aucune direction de course n’est supposée. La Western States réutilise le [protocole de rejeu sur trace](validation-trail.md).

## Profils des courses courtes

Le [rejeu](../crates/pyren3d-terrain/examples/race_replay.rs) calcule la pente sur 25 m de part et d’autre de chaque point et la conserve jusqu’au suivant. Au sommet du marathon de Pikes Peak, la pente centrée est presque nulle. L’ancien profil la prolongeait sur 4,99 km où le parcours perd 624,8 m.

Le [profil commun](../scripts/validation/short_trail.py) interpole maintenant les segments tous les 25 m au plus pour les tests d’intensité, d’abandon, de départ, de descente et de forme. Les sommets, les postes et leurs altitudes sont conservés. Le contrôle de descente exige un écart de 2 % au plus entre le D− cumulé par le moteur et celui du profil initial. Sur la montée seule, le D− doit rester nul. La pente centrée lisse les creux et les sommets, surtout à Afton.

Pour isoler l’effet du tracé, on rejoue les deux géométries avec le même moteur, sans historique de descente, à 48 % et 60 g/h. Les durées sont les médianes de trois profils simulés. Le D− du profil vient des points publiés et interpolés. Les chronos réels servent uniquement à calculer l’erreur.

| Course | D− du profil (m) | D− simulé avant → après (m) | Temps simulé avant → après (s) | Médiane réelle (s) | Erreur absolue avant → après |
|---|---:|---:|---:|---:|---:|
| Pikes Peak Ascent | 0 | 0 → 0 | 16 480 → 17 132 | 17 029 | 3,23 → 0,60 % |
| Pikes Peak Marathon | 2 331,7 | 1 753,1 → 2 329,6 | 26 358 → 27 254 | 26 727 | 1,38 → 1,97 % |
| Afton 25 km | 711,7 | 628,9 → 699,8 | 11 783 → 12 367 | 11 171 | 5,48 → 10,70 % |
| Afton 50 km | 1 423,4 | 1 234,3 → 1 399,0 | 23 837 → 25 158 | 22 844 | 4,35 → 10,13 % |

À Pikes Peak, la descente du sommet à l’arrivée passe de 9 698 à 9 906 s, pour une [médiane de 10 412 s](resistance-descente.md) sur 616 arrivants. L’écart à l’arrivée du marathon augmente légèrement et les deux formats d’Afton restent trop lents d’environ 10 %. Aucune consigne ni aucun coefficient physiologique n’a été ajusté à ces observations.

## Prévision de peloton

Les [différences de sudation](https://pubmed.ncbi.nlm.nih.gov/28332116/) justifient un test de sensibilité. Les [facteurs psychosociaux](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0206498) rappellent que les causes de retrait dépassent la physiologie. Le banc ne tire aucun abandon au hasard et ne modifie aucun profil du joueur.

1. Rejouer les huit [stratégies d’apport](../scripts/validation/withdrawals.py) sur trois profils de 70 kg, de VO₂max 65, 55 et 48, avec deux litres au départ. Chaque combinaison compte une fois. Refaire le calcul en multipliant le débit de sudation initial par 0,85 puis 1,15. Cette plage explore la sensibilité du modèle. Elle ne représente pas un intervalle de confiance.
2. Pour chaque édition, noter p le taux final brut et A l’amplitude entre les trois taux finaux. Le poids historique vaut A / (A + p). Si aucune interruption n’est simulée au débit nominal, on revient entièrement à l’historique. Une courbe simulée stable et non nulle conserve son poids entier.
3. À chaque poste, utiliser le même poids pour combiner la courbe nominale et la courbe historique. Les taux cumulés restent croissants. Pour la Western States, regrouper les 1 107 départs de 2017 à 2019. Pour les formats courts, utiliser uniquement l’édition précédente du même format, [montée](https://results.pikespeakmarathon.org/2022/PPA/), [marathon](https://results.pikespeakmarathon.org/2022/PPM/) ou [Afton](https://www.aftontrailrun.com/afton-2023-recap/). Huit hors-délais du marathon 2022 sans temps final sont exclus des deux catégories.

Cette règle empirique sert au banc hors ligne. Elle ne prédit pas le risque individuel. Les choix de modèle ont été comparés sur ces éditions. Même les éditions déjà utilisées comme contrôles par les bancs précédents ne constituent donc pas une validation prospective indépendante.

## Résultats historiques de 516ce37 face à d59b4bd

Chaque édition a le même poids dans l’erreur absolue moyenne, exprimée en points de pourcentage. Le calcul par poste exclut Ford’s Bar sur toutes les éditions pour conserver 19 postes communs. Les deux consignes élevées restent hors de la grille des abandons. On compare à apport identique de 60 g/h les paires ayant terminé aux deux intensités dans les deux versions.

| Mesure | Avant | Après |
|---|---:|---:|
| Surtemps médian à 100 % par rapport à 90 %, 12 paires de 21 à 50 km | 1,04 % | 2,25 % |
| Même mesure sur 13 paires Western States parmi 18 | 0,78 % | 1,05 % |
| Erreur finale sur les quatre formats courts | 3,99 | 1,83 |
| Erreur finale sur les six Western States | 3,80 | 1,98 |
| Erreur sur les postes des six Western States | 3,50 | 2,38 |
| Erreur sur les postes de 2024 | 5,01 | 2,12 |

Sur les 375 départs de la Western States 2024, 85 n’ont aucun pointage final (22,67 %). La grille nominale donne toujours 3 sur 24 (12,50 %). La prévision du peloton atteint 18,86 %. Le gain vient de l’analyse de sensibilité et des éditions antérieures. L’historique seul (21,59 %) est plus proche cette année-là, mais son erreur moyenne sur les six éditions atteint 5,30 points. Le résultat varie selon l’année. En 2021 l’erreur aux postes monte de 4,37 à 5,12 points, et en 2022 la prévision finale passe de 20,83 à 21,37 % pour 20,37 % observés.

Sur les formats courts, l’historique seul fait légèrement mieux (1,68 point). Les deux Pikes Peak et le 25 km d’Afton n’ont aucun abandon simulé sur la grille nominale. Leur prévision repose donc entièrement sur l’édition antérieure. Le 25 km d’Afton reste surestimé avec 1,57 % prévus pour 0,20 % observés. Sur le 50 km, le modèle prévoit 8,33 % pour 11,00 % observés.

À 48 et 65 %, les médianes simulées des quatre formats courts sont inchangées à la seconde près. Les écarts absolus aux arrivées restent compris entre 1,38 et 5,48 % à 48 %, et entre 4,11 et 12,19 % à 65 %. Au pointage intermédiaire de Barr Camp, le modèle à 48 % reste trop lent de 9,93 % sur la montée et de 16,62 % sur le marathon. Les écarts entre 90 et 100 % mesurent une sensibilité du simulateur. Les données publiques ne permettent pas d’en valider directement l’amplitude.

## Reproduction

Lancer depuis la racine du dépôt les commandes suivantes.

```sh
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

Le contrôle GitHub rejoue les scénarios hors ligne. Les médianes et les effectifs réels restent côté Python. Les valeurs nulles de `short_before.json` désignent des abandons. Pour reconstruire les agrégats publics, exécuter `python3 -B scripts/validation/short_trail_data.py` avec accès réseau et les dépendances de l’importeur météo. Les empreintes des pages peuvent varier avec le contenu dynamique.

### Références simulées hors CI

Les contrôles conservent leurs seuils et comparent les moteurs à géométrie identique. Pour reconstruire `short_before.json` et `starts_before.json`, utiliser les moteurs `d59b4bd` et `8eb1a34` avec les lecteurs de scénarios de `516ce37` et `681c7c0`. Seules deux sorties de télémétrie indisponibles dans `8eb1a34` sont mises à zéro. Les chronos n’en dépendent pas.

Depuis la racine, avec ces révisions Git et les dépendances Cargo en cache, le [script](../scripts/validation/short_references.py) vérifie d’abord les anciennes simulations contre `45907e7`. Il recalcule les quatre courses courtes sur les profils corrigés et recopie les références Western States sans changement. La CI lit directement les fichiers versionnés.

```sh
mkdir -p target
tmp=$(mktemp -d "$PWD/target/references.XXXXXXXX")
driver=crates/pyren3d-terrain/examples/race_replay.rs
for rev in d59b4bd 8eb1a34
do
  mkdir "$tmp/$rev"
  git archive "$rev" Cargo.toml Cargo.lock LICENSE crates | tar -xf - -C "$tmp/$rev"
  reader=516ce37
  if [ "$rev" = 8eb1a34 ]; then reader=681c7c0; fi
  git show "$reader:$driver" | sed -E 's/r\.resilience\.(damage|gut_drag)/0./g' > "$tmp/$rev/$driver"
  cargo build --offline --locked --release -p pyren3d-terrain --example race_replay \
    --manifest-path "$tmp/$rev/Cargo.toml" --target-dir "$tmp/$rev/target"
done
python3 -B scripts/validation/short_references.py \
  "$tmp/d59b4bd/target/release/examples/race_replay" \
  "$tmp/8eb1a34/target/release/examples/race_replay" "$tmp/results"
diff -u scripts/validation/short_before.json "$tmp/results/short_before.json"
diff -u scripts/validation/starts_before.json "$tmp/results/starts_before.json"
```

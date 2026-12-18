# Résistance musculaire à la descente

Dans la fiche athlète, ouvrir **Aptitudes trail**, puis **Résistance en descente**. Dans la fenêtre de profil, l’option figure dans **Calibrer avec mes sorties**. Choisir la source, autoriser l’analyse, puis sélectionner **Utiliser ce D− dans cet onglet**. La commande **Désactiver le D−** retire l’effet pour les prochains départs. Le profil de la sortie en cours reste figé.

## Ce qui change

Deux personnes de même niveau technique peuvent accumuler des charges musculaires différentes en freinant dans la pente. L’exposition passée atténue le coût des descentes. Une forte séance récente peut aussi laisser une fatigue qui gêne dès le départ, y compris en montée. Le modèle général reste identique en l’absence d’activation.

[Khassetarash et coll.](https://pmc.ncbi.nlm.nih.gov/articles/PMC9189713/) ont fait réaliser à dix hommes deux descentes de 30 min à 2,8 m/s et −20 %, à trois semaines d’intervalle. La baisse immédiate de force maximale volontaire passe de 16,5 % à 8,4 %. La force reste diminuée jusqu’à 48 h après le premier effort. Le rapport 8,4/16,5 sert de point d’ancrage pour la réponse musculaire.

Une [revue sur l’adaptation à la descente](https://pubmed.ncbi.nlm.nih.gov/33037592/) et une [étude exploratoire chez des trailers](https://www.mdpi.com/2075-4663/14/1/12) motivent le choix d’un entraînement spécifique. Ces travaux ne chiffrent pas le gain de temps sur un ultra. La forme des courbes et le transfert vers l’allure restent des hypothèses de simulation.

## De la montre à la charge

Les lectures utilisent le consentement et les connecteurs existants, au maximum 36 activités par service. Les enregistrements qui se chevauchent sont dédoublonnés. Pour chaque fenêtre valide de durée nominale 180 s, la perte estimée vaut −180 × vitesse en m/s × pente signée. On garde les pentes de −40 à −2 %, les vitesses de 0,45 à 7 m/s et au moins 8 m de perte. On ignore les fenêtres futures, hors période ou superposées. Les pentes de −10 % ou plus raides comptent comme fortes.

Cet échantillon peut manquer des descentes, en particulier les enchaînements courts. Le calcul n’extrapole pas les trous et ne déduit rien du D+. Il ne mesure ni les séances de renforcement ni la technique de pose du pied.

Seuls les cumuls journaliers alimentent ce réglage. Ils restent en mémoire, rattachés au compte et réévalués chaque jour. Une nouvelle activation les remplace. Recharger la page, changer de compte ou révoquer la synchronisation du profil efface le réglage. Aucune nouvelle permission, aucune colonne de profil. Le serveur des compétitions privées n’utilise pas cet historique. Le module compact ne demande aucune météo. La calibration complète conserve son fonctionnement et son consentement météo habituels.

## Équations du moteur

Pour chaque tranche de 24 h d’âge a compris entre 0 et 83 jours, D est le D− observé et S sa partie forte en mètres. On note c(x) la saturation entre 0 et 1.

```text
L = 0,75 D + 0,25 S
T = somme min(L, 2000) × c((a−1)/4) × c((84−a)/14) × exp(−a/42)
P = T / (T + 630)
B = 1 − 0,42 P
F = somme pour a < 7 de L × exp(−a/2)
R = 1 − exp(−F × (1 − 0,5 P) / 1600)
```

Le plafond journalier privilégie la répétition. La protection P arrive progressivement puis décroît. Avec 1 008 m de perte nominale forte à J−21, 1−P vaut 0,507 contre 0,509 pour le rapport expérimental. C’est une calibration sur un point, pas une validation indépendante. Seule une fraction de P agit sur le freinage. B multiplie la charge excentrique de pente et le freinage qui contribue à la fatigue des jambes, à la fatigue périphérique et aux dommages d’effort intense. Il se combine avec le matériel et les aptitudes. La distance verticale parcourue et la charge liée à la seule durée ne bénéficient d’aucune remise directe.

Pour la lecture de performance à t secondes simulées, la fatigue de jambes q devient q + (1−q) × 0,45 × R × exp(−t/172800). Cette correction transitoire agit sur la contrainte et le coût de foulée sans se réinjecter à chaque pas. La nage est exclue.

## Essais appariés

Le banc exécute 90 simulations, avec trois VO₂max (48, 55 et 65), une consigne de 48 %, un apport de 60 g/h, cinq historiques et six épreuves. Chaque journée d’entraînement représente 1 200 m de D− dont 800 m forts. La colonne régulière comporte huit séances hebdomadaires de J−56 à J−7. Les écarts à l’arrivée sont les médianes des différences individuelles face au même profil sans historique, en secondes. Une valeur négative indique un gain.

| Épreuve | Une séance à J−21 | Régulière | J−1 seul | Régulière et J−1 |
|---|---:|---:|---:|---:|
| Pikes Peak Ascent 2023 | 0 | 0 | +139 | +73 |
| Afton 25 km 2024 | −4 | −7 | +83 | +45 |
| Pikes Peak Marathon 2023 | −27 | −46 | +225 | +95 |
| Afton 50 km 2024 | −41 | −63 | +169 | +36 |
| Western States 2023 | −703 | −1 328 | +806 | −826 |
| Western States 2024 | −714 | −1 383 | +757 | −855 |

Les [parcours et conditions horaires](validation-intensite.md) restent communs à chaque paire. Pour ces essais sur les distances courtes, les profils publiés sont interpolés tous les 25 m au plus afin de calculer la pente centrée sur 50 m sans étendre une crête à un tronçon entier. Cette opération ne recrée pas les détails absents du tracé. Les contrôles historiques restent séparés et gardent leurs seuils.

## Confrontation aux données publiques

Temps de tronçon en secondes, calculés parmi les arrivants aux pointages exploitables de [Pikes Peak](https://results.pikespeakmarathon.org/2023/PPM/) et de la [Western States](https://www.wser.org/splits/). Le second tronçon de la Western States comprend aussi des remontées. Les effectifs se recoupent entre tronçons.

| Tronçon | n | Médiane observée [Q1, Q3] | Témoin | Régulière | J−1 seul |
|---|---:|---:|---:|---:|---:|
| Pikes Peak, sommet à arrivée | 616 | 10 412 [8 645, 12 320] | 9 906 | 9 860 | 10 009 |
| WS 2023, Devil’s Thumb à El Dorado Creek | 329 | 4 336 [3 663, 4 839] | 4 187 | 4 027 | 4 212 |
| WS 2023, Foresthill à Rucky Chucky | 327 | 15 676 [12 825, 17 228] | 16 041 | 15 573 | 16 325 |
| WS 2024, Devil’s Thumb à El Dorado Creek | 290 | 4 419 [3 678, 4 956] | 4 301 | 4 168 | 4 331 |
| WS 2024, Foresthill à Rucky Chucky | 285 | 15 558 [12 853, 17 860] | 16 306 | 15 796 | 16 522 |

Les trois scénarios restent dans l’intervalle interquartile sur les cinq tronçons. L’historique régulier rapproche les deux passages tardifs des médianes, mais éloigne les trois autres. À [Afton](https://www.aftontrailrun.com/afton-2024-recap/), seules les arrivées sont disponibles. Le témoin reste trop lent d’environ 11 % au 25 km et 10 % au 50 km (12 367 contre 11 171 s et 25 158 contre 22 844 s). Ces écarts dépassent l’effet simulé du D−.

Les résultats publics ne renseignent pas l’historique musculaire des participants. Les comparaisons vérifient la plausibilité des chronos. Mesurer un gain de précision individuel demanderait des historiques antérieurs aux départs et des pointages de ces mêmes athlètes sur des courses réservées au contrôle.

## Reproduction

```sh
python3 -B scripts/validation/downhill_data.py  # facultatif, reconstruit les agrégats publics
cargo test --locked -p pyren3d-terrain downhill
cargo test --locked -p pyren3d-terrain training_only
node --test crates/pyren3d-viewer/calibration.test.mjs
python3 -B scripts/validation/test_score.py
python3 -B scripts/validation/score.py
```

Les fichiers de pointage sont agrégés en mémoire. Seuls les effectifs, quantiles et empreintes des sources sont versionnés. Le banc GitHub contrôle les chronos, l’ordre des effets par profil, la fatigue résiduelle et l’absence de bonus sur la montée pure.

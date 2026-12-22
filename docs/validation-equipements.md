# Calibration des bâtons, des chaussures et de la charge

Le [banc hors ligne](../scripts/validation/equipment.py) distingue la réponse physiologique à une intervention connue et la précision d'un chrono quand le matériel réel est inconnu. Les mesures de terrain disponibles ne permettent pas de classer les produits par marque.

## Reproduire les expériences

Depuis la racine, exécuter `python3 -B scripts/validation/test_score.py` puis `python3 -B scripts/validation/score.py`. Le contrôle GitHub « Public trail benchmarks » exécute ces commandes et publie les résultats dans son résumé. Aucun téléchargement de données ni compte sportif requis. Les fichiers `equipment_lab_before.json` et `equipment_before.json` contiennent les prédictions figées du moteur `bb0a407`, obtenues avec les mêmes sondes et scénarios avant modification des coefficients. Les anciennes prédictions servent de référence, jamais de cible expérimentale.

Le [protocole Rust](../crates/pyren3d-terrain/examples/equipment.rs) cherche par dichotomie la demande d'effort qui maintient la vitesse horizontale prescrite à altitude nulle. Il interroge la même fonction que le déplacement en course. Une vitesse inaccessible invalide l'essai. Pour les deux conditions A et B, la variation est `100 × (VO₂_B / VO₂_A − 1)`. Le coût brut inclut le repos. On suppose le même équivalent énergétique de l'oxygène, faute de quotient respiratoire simulé. La vitesse étant fixée, le rapport de consommation estime celui des coûts par mètre. Ces pourcentages ne s'appliquent pas directement au chrono.

### Chaussures et masse au pied

À 3,5 m/s, [Hoogkamer et coll.](https://pubmed.ncbi.nlm.nih.gov/27327023/) trouvent une hausse de coût de 1,11 % pour 100 g supplémentaires **par chaussure**. L'intervalle de confiance à 95 % va de 0,88 à 1,35 %. La simulation passe de 0,91 à 1,11 %. Le contrôle à 300 g dérivé de la même droite ne compte pas comme observation indépendante.

Le coût net ajouté vaut `0,061 × (masse de la paire en kg − 0,56)` jusqu'à 600 g supplémentaires, puis le surplus suit le coût ordinaire par kg. Le moteur garde la masse physique dans le sac. La référence de 560 g déjà implicite dans la foulée ne crée aucune seconde charge pour le freinage ou la fatigue longue. Cette calibration concerne la masse. Le comportement de la mousse, des crampons de semelle et de l'amorti sur terrain irrégulier reste hypothétique.

Le contrôle indépendant reprend [Coifman, Riemer et Kram, version 2](https://doi.org/10.17632/b92bpvp4xd.2) et [l'article associé](https://doi.org/10.1016/j.apergo.2023.104109). Le classeur contient 14 essais au pied à 300 g par côté à 3 m/s. La variation moyenne mesurée est de 3,97 %, contre 2,73 % avant et 3,29 % après. L'erreur absolue moyenne sur les 14 observations descend de 1,73 à 1,54 point. Le modèle utilise un profil commun, sans inférer une réponse personnelle de cette moyenne. Les charges de 600 et 900 g par pied dépassent le domaine de calibration des chaussures.

### Charge du sac

Le [tableau 2 de l'étude de charge proximale](https://pmc.ncbi.nlm.nih.gov/articles/PMC7523889/) donne les coûts moyens de 36 participants. Le protocole emploie la masse et la vitesse moyennes de 65,7 kg et 11,9 km/h. La charge est répartie sur le torse. L'expérience ne mesure ni le ballottement d'un gilet ni le coût de sa capacité en litres.

Pour la fraction x de masse portée hors chaussures divisée par la masse corporelle, le surcoût net est continu. Sa pente vaut 1,06 jusqu'à 2,4 % du poids du corps, 0,70 jusqu'à 4,9 %, puis 1. Les bornes proviennent des deux charges extrêmes. L'essai intermédiaire de 2,4 kg sert au contrôle. Son estimation se dégrade de 3,31 % à 3,10 % pour une mesure de 3,34 %. L'erreur moyenne des trois charges baisse de 0,24 à 0,09 point. Le transfert à la marche et aux pentes reste à valider.

### Bâtons et fatigue

- [Giovanelli et coll., 2019](https://pubmed.ncbi.nlm.nih.gov/31020400/) comparent la marche avec et sans bâtons. Le banc mesure la réduction par rapport à la marche sans bâtons sur trois angles publiés. Il suppose une paire de 350 g et une vitesse verticale commune de 0,296 m/s.
- [Giovanelli et coll., 2023](https://pubmed.ncbi.nlm.nih.gov/37392255/) mesurent les forces moyennes aux pieds. Les baisses de 2,6 et 5,21 % en extérieur ont servi de repères au transfert initial de charge des jambes vers les bras. La relation avec la fatigue est une hypothèse. La descente reste distincte.
- [Protocole avant et après effort](https://pubmed.ncbi.nlm.nih.gov/40622586/) à 18,6°, avec des bâtons instrumentés de 298 g chacun. Le banc reproduit 80 % de la vitesse verticale moyenne au point de compensation respiratoire. Il approche la préfatigue par 15 933 s de montées et descentes à 13,5 %, intensité 65 %, sans bâtons. Ce parcours synthétique ne reproduit pas chaque virage des 31,2 km de l'étude. Le contraste publié mesure le surcoût **sans** bâtons par rapport à la marche avec bâtons. Le résultat initial non significatif ne fournit pas de cible nulle certaine.

Le coût du balancement, le soutien mécanique et le gain énergétique ont des termes séparés. En montée, le gain frais augmente surtout entre 34 et 48 % de pente. La fatigue des jambes ajoute jusqu'à 2,6 points, le total avant modulation est plafonné à 4,2 %. Taille des bâtons, technique et fatigue des bras pondèrent le résultat. Ces courbes et leurs seuils sont des choix du simulateur. À 18,6°, l'écart avant fatigue passe de 0,78 à 0,09 %. Après effort, il passe de 2,53 à 2,40 % pour 2,50 % observés. La moyenne des erreurs sur les quatre cibles quantitatives passe de 0,52 à 0,27 point.

### Données ouvertes et traçabilité

Les deux classeurs sont sous [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Pour régénérer les données dérivées, exécuter `python3 -B scripts/validation/equipment_data.py data.xlsx Metabolic.xlsx`. L'extracteur contrôle les empreintes SHA-256 puis conserve uniquement les mesures nécessaires.

- [Brill et Kram](https://doi.org/10.5281/zenodo.4397482), fichier `data.xlsx`, feuille 2, vitesse préférée de transition marche-course de 10 participants à 0°, 5°, 10° et 15°. La comparaison reconvertit le déplacement horizontal en vitesse du tapis. Un ajustement de la transition sur tapis a dégradé les quatre éditions de développement. La transition reste donc un contrôle et la règle du moteur est conservée.
- [Coifman, Riemer et Kram](https://data.mendeley.com/datasets/b92bpvp4xd/2), fichier `Processed Data/Metabolic.xlsx`, lignes FT de 0,3 kg, colonne J convertie en écart relatif et triée. Aucun identifiant n'est repris.

## Contrôle sur courses réelles

Le banc conserve les [rejeux historiques](validation-trail.md) sans modifier leurs seuils. En plus, il croise chaque édition avec deux paires du catalogue (Pulsar 4 ou Speedcross 6) et trois charges de contenu constantes (0,6, 1,6 ou 3,2 kg), hors tenue et matériel. Les gilets sont les ADV Skin 5 pour les deux premières charges et 12 pour la dernière. La Hardrock est aussi rejouée avec les bâtons Kiprun Carbone 120 dès 12 % de pente absolue. La Western States est simulée sans bâtons par convention. Les manipulations sont exclues pour isoler l'effet physiologique. Les 36 scénarios avec trois profils donnent 108 rejeux par moteur.

La géométrie GPX et la météo horaire sont identiques dans chaque paire. Les profils sont inchangés. Le moteur ne reçoit aucun pointage. Le score compare aux médianes de groupe de 1 019 dossiers complets. Les trois groupes, puis les scénarios d'une édition, puis les cinq éditions reçoivent chacun le même poids à leur niveau. Les tronçons après le troisième poste sont classés selon leur dénivelé net. Seules les prévisions dites recalées réutilisent le rapport des temps observé et simulé au troisième poste. Le contrôle 2021 est séparé du réglage initial, mais le benchmark historique a déjà servi au développement. Les quatre éditions de Western States partagent un parcours.

| Erreur absolue moyenne | Avant | Après |
|---|---:|---:|
| Arrivée brute | 7,65 % | 7,80 % |
| Tronçons bruts | 13,54 % | 13,58 % |
| Montées | 15,98 % | 16,01 % |
| Descentes | 12,15 % | 12,20 % |
| Dernier tiers | 11,55 % | 11,64 % |
| Arrivée recalée | 2,75 % | 2,88 % |
| Tronçons recalés | 9,59 % | 9,48 % |

Les tronçons recalés progressent sur les cinq éditions. L'erreur d'arrivée augmente sur les cinq. Seules 2 des 15 médianes d'arrivée se trouvent entre les scénarios extrêmes, avant comme après. Cette plage reflète uniquement la sensibilité aux équipements choisis. Elle est trop étroite pour prédire l'incertitude d'un chrono individuel.

Le contrôle échoue si une mesure de terrain se dégrade de plus de 0,5 point sur une édition, si une série manque, si les tolérances expérimentales sont dépassées ou si l'une des trois familles ne progresse plus en moyenne par rapport au moteur gelé. La marge de 0,5 point est un seuil pratique du projet. Elle ne constitue pas un test de significativité statistique. Les données de course ne permettent pas d'identifier le matériel effectivement porté, le niveau de chaque athlète ou les arrêts individuels.

## Fatigue des jambes à distance égale

Exécuter `cargo test -p pyren3d-terrain --lib pole_routes -- --nocapture`. Le même coureur porte les mêmes bâtons dans les deux essais, rangés puis utilisés sur tout le trajet. Chaque tronçon couvre 3 km horizontaux à une consigne de 65 %, avec une altitude de calcul fixée à 1 500 m et une technicité de 1,2. La vitesse évolue avec la fatigue. Le parcours mixte enchaîne montée, plat et descente sans pause.

Les valeurs ci-dessous donnent les charges finales des jambes sur une échelle de 0 à 100, dans l’ordre **rangés → utilisés**. Ce sont des sorties du modèle après rééquilibrage de la montée, distinctes de la réserve globale affichée.

| Parcours | Durée (s) | Fatigue aiguë | Fatigue profonde | Dommages |
| --- | ---: | ---: | ---: | ---: |
| Plat | 1 335 → 1 351 | 13,70 → 13,90 | 0,01 → 0,01 | 0 → 0 |
| Montée +25 % | 3 614 → 3 694 | 66,10 → 61,17 | 0,91 → 0,89 | 0,01 → 0,01 |
| Descente −25 % | 1 159 → 1 154 | 27,51 → 21,67 | 0,01 → 0,01 | 4,95 → 0 |
| Mixte 9 km | 6 550 → 6 649 | 64,73 → 58,26 | 3,01 → 2,78 | 3,34 → 0,01 |

### Soutien mécanique en montée

Pour des bras frais, des bâtons ajustés et une maîtrise de 75/100, le transfert vaut 0, 2, 5, 8, 12, 15 et 20 % aux pentes respectives de 0, 5, 10, 15, 20, 25 et 35 %. Le moteur interpole entre ces points puis maintient le dernier niveau. La maîtrise, le réglage et la fatigue des bras modulent le transfert. Le coût énergétique des bâtons et le freinage en descente gardent leurs propres formules. Ces valeurs sont un choix de jeu pour préserver les jambes en montée. Elles dépassent les repères de force aux pieds cités plus haut et ne constituent pas une mesure physiologique.

Les tests comparent aussi la fatigue profonde sur la montée et le parcours mixte. Avec le profil standard de maîtrise 50, sur la montée à 25 %, les bâtons ramènent la fatigue aiguë de 65,26 à 61,17 et la fatigue profonde de 0,95 à 0,89 par rapport à la version 7a1da2d avec bâtons. Le temps passe de 3 720 à 3 694 s et reste supérieur de 80 s au temps bâtons rangés. Sur le parcours mixte, la fatigue aiguë avec bâtons passe de 59,25 à 58,26. Les essais isolés sur plat et en descente sont inchangés. Les résultats dépendent du profil du coureur et de la durée du parcours.

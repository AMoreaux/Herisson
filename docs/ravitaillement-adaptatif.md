# Ravitaillement en simulation

Le moteur estime les effets de l’eau et de l’alimentation sur le coureur virtuel.
Les coefficients de réponse, seuils et délais sont des hypothèses de jeu.
Aucune valeur ne constitue un conseil de ravitaillement ou une mesure clinique.

## Glucides et digestion en course

En solo ou en compétition, ouvre **Glucides** ou **Digestion**. Les deux jauges donnent accès au même conseil. La course continue pendant la lecture. Le conseil ne change ni l’effort ni le plan.

- **Glucides** indique le pourcentage du glycogène de départ encore disponible. Plus la barre est pleine, plus tu as de réserve. Sous 25 %, le jeu réduit progressivement l’effort maximal possible.
- Les **grammes à digérer** correspondent aux glucides présents dans l’estomac et l’intestin, en attente d’absorption. Un gel de 25 g ajoute d’abord 25 g à ce total. Une fois absorbés, les glucides sont utilisés progressivement. Ils économisent le glycogène sans le recharger.
- **Digestion** indique la charge digestive. Elle augmente avec les apports et l’effort, entre autres, et évolue avec un délai. Une barre vide avec 25 g à digérer signifie que le coureur tolère bien la prise. La mention **Confort** peut donc coexister avec l’événement **Glucides en attente** du journal, déclenché au-delà de 80 g. Dans le bilan, la **fatigue digestive** mesure l’effet accumulé au fil de la course.

| Ce que tu vois | Comment réagir dans le jeu |
| --- | --- |
| Confort, réserve en baisse, prise en cours de digestion | Garde le rythme prévu. Ajouter un gel pour faire remonter le pourcentage ne fonctionne pas. |
| Réserve basse, digestion confortable | Baisse l’effort cible. Si rien ne reste à digérer, vérifie la prochaine prise et les portions disponibles dans le sac. |
| Beaucoup de glucides en attente ou ballonnements | Ralentis et espace les prises, même si la réserve est basse. |
| Nausées ou récupération après vomissement | Ralentis et attends le retour du confort avant de reprendre les aliments. |

En solo, le moteur peut différer une prise automatique. En compétition, les prises programmées peuvent continuer. Si une décision digestive est proposée, **Suspendre les prises prévues** saute les aliments concernés et maintient les boissons. **Faire une pause de 5 min** laisse avancer le chrono et la digestion. Mettre la simulation solo en pause fige les deux.

### Exemple sur l’Aneto

Quatre coureurs partent avec le même sac en mode Stratégie. Leur effort cible est fixé à 70 %, le temps est chaud et sec et les imprévus sont désactivés. Chacun emporte quatre gels de 25 g et deux flasques de 500 ml. Chacun boit 150 ml à 12 min 30, 25 min et 37 min 30, puis 50 ml à 50 min. Les gels sont pris à partir de la 10e minute, à une minute d’intervalle pour provoquer une surcharge dans le jeu.

| Gels pris | Réserve à 20 min | À digérer à 20 min | Charge à 20 min | État à 20 min | Réserve à 1 h |
| ---: | ---: | ---: | ---: | --- | ---: |
| 0 | 90,3 % | 0 g | 0 % | Confort | 75,3 % |
| 1 | 90,3 % | 24 g | 0 % | Confort | 77,2 % |
| 3 | 90,3 % | 75 g | 48,6 % | Ballonnements | 78,5 % |
| 4 | 90,3 % | 100 g | 80,8 % | Nausées | 78,3 % |

À 10 min, juste après la première prise, les quatre réserves indiquent 95,0 %. L’écart apparaît plus tard. À 1 h les distances parcourues diffèrent aussi. Ce scénario illustre le délai entre la prise et son effet sur la réserve.

Les [jauges du direct](../crates/pyren3d-viewer/race-vitals.js) lisent les [mesures privées](../crates/pyren3d-terrain/src/sortie/vitals.rs). Le moteur distingue le [transit des aliments](../crates/pyren3d-terrain/src/physio/sac.rs), les [symptômes digestifs](../crates/pyren3d-terrain/src/physio/nutrition.rs) et la [consommation du glycogène](../crates/pyren3d-terrain/src/physio/model.rs).

## Postes et public dans la scène 3D

En course solo, en compétition et en replay, une tente bleu nuit au bandeau ivoire « RAVITO » signale le poste organisé. Deux bénévoles tendent des gobelets. Les spectateurs se tiennent au bord de la piste et applaudissent ou saluent le coureur. Le réglage de réduction des animations les garde immobiles.

Le stand reste en place pendant la pause, même quand le coureur passe sans consigne de ravitaillement. Sa présence ne modifie ni les stocks ni le temps de course. Les points d’eau naturels et les [refuges](refuges.md) gardent leur fonctionnement propre. Il n’y a pas de stand en exploration libre.

Le [rendu](../crates/pyren3d-viewer/src/buildings/aid.rs) suit la distance officielle du poste. La boucle de l’Aneto propose un arrêt à 3,5 km avec des fruits, le Pico de Paderna un arrêt à 6,5 km avec de l’eau. Les circuits matérialisent également les renouvellements tous les 5 km, hors arrivée. En compétition, le public de l’arche remplace celui du stand si le dernier renouvellement se trouve à moins de 26 m de la ligne. Le ravitaillement reste comptabilisé. La [diffusion](../crates/pyren3d-viewer/broadcast.js) utilise le même tracé que les dossards. Quand une course repasse au même endroit, la progression du coureur suivi distingue les passages.

Le bandeau avec le hérisson des montagnes, la nappe et le fanion partagent la [texture des arches](../crates/pyren3d-viewer/race-shot.js). Les impressions occupent le quart inférieur droit de cette image. Elles apparaissent dès que le logo et la police sont prêts et s’effacent avec la tente quand celle-ci masque le coureur.

Les installations sont fictives. Leur orientation dépend du sentier avant le poste et du relief de chaque côté. Les spectateurs et les quatre plots en bois suivent les tuiles affichées. La plateforme reste de niveau, même si le côté aval est surélevé. Pour vérifier le rendu, approcher le poste en caméra Immersion, passer en Drone et observer le même passage dans le replay.

## Données pour Map et Menu

Après le premier pas, lire `nutrition` dans le JSON de `pyren3dPhysioInfo()`.
Le bilan conserve le dernier état dans `PhysioBilan.nutrition`. Les anciens bilans
sans ce champ se désérialisent avec des valeurs par défaut. Ne pas interpréter ces
zéros comme des mesures historiques. Les pauses figent les compteurs.

| Champs JSON | Sens |
| --- | --- |
| `balanceL`, `surplusMaxL`, `urineL` | Litres absorbés moins sueur et élimination, maximum positif, élimination du seul excédent |
| `thirst`, `dilutionRisk`, `dilutionMax` | Soif, indice de dilution par excès d’eau, maximum. Échelles de 0 à 1 sans interprétation probabiliste |
| `sodiumBalanceMg`, `potassiumBalanceMg` | Bilan partiel de chaque ion, apports connus absorbés moins pertes sudorales |
| `sodiumAbsorbedMg`, `potassiumAbsorbedMg`, `sodiumSweatMg`, `potassiumSweatMg` | Cumuls en mg, aucune concentration sanguine |
| `gutLoad`, `gutState` | Charge de 0 à 1 et état `comfortable`, `bloating`, `nausea`, `vomiting` ou `recovering` |
| `bloatingS`, `nauseaS`, `vomitingCount`, `recoveryS` | Durées cumulées, nombre d’épisodes et récupération restante. Utiliser le compteur pour les événements en accéléré |
| `expelledWaterL`, `expelledCarbsG`, `limitedS` | Eau et glucides expulsés, secondes de contrainte supplémentaire supérieure à 1 %. Cette durée ne mesure pas un retard à l’arrivée |

## Hypothèses et sources

- Une gorgée retire immédiatement l’eau du sac. Le transit plafonne à 0,9 L/h et
  ralentit à forte intensité, dans la chaleur ou en cas de troubles digestifs.
  L’excédent absorbé s’élimine progressivement, avec un plafond qui décroît de
  0,55 à 0,15 L/h selon l’effort. Le modèle ignore la diurèse basale.
  La dilution dépend d’un excédent persistant et peut être amplifiée par le
  déficit de sodium. Le sel ne neutralise jamais l’excès d’eau.
  Voir le [consensus sur l’hyponatrémie d’effort](https://bjsm.bmj.com/content/49/22/1432).
- Pour tous les profils, un effort soutenu atténue l’effet du froid sur la
  sueur. La charge passe de 0 à 1 entre 30 et 55 % de VO₂R, avec une constante
  de temps de 20 min. Elle comble au plus 60 % de l’écart entre le facteur
  thermique et 0,70 quand il est inférieur à cette valeur. À chaud, la hausse
  s’atténue au-delà de 1,2 et tend vers 1,4. Ces corrections conservent le
  facteur 1 à la température personnelle de référence. Une [série de terrain,
  tableau 3](https://www.mdpi.com/2072-6643/13/6/1807) montre des moyennes
  individuelles de 0,48 à 0,87 L/h sous 10 °C WBGT. Les disciplines sont
  mixtes et le WBGT diffère de la température ressentie du jeu.
- `Realiste.strategy` fixe pour la sortie les concentrations en mg/L.
  La sueur utilise par défaut 920 mg/L de sodium et 156 mg/L de potassium.
  Ces valeurs de scénario varient en réalité selon les individus et le contexte
  ([sodium](https://pmc.ncbi.nlm.nih.gov/articles/PMC5371639/),
  [potassium](https://pmc.ncbi.nlm.nih.gov/articles/PMC7892530/)).
  Les flasques contiennent par défaut de l’eau seule. Seules les portions
  identifiées, inchangées et de même révision que le catalogue fournissent
  leur sodium déclaré, au prorata des glucides absorbés. Quatre références
  renseignent le sodium, aucune le potassium. Les apports inconnus ne reçoivent
  aucun crédit. Les poudres ne créent pas d’eau. Les pertes urinaires d’ions
  ne sont pas estimées.
- La forme module le transit des glucides. Les multiplicateurs sont 1,15 pour
  la boisson, 1 pour un gel ou une forme inconnue, 0,9 pour une purée et 0,75
  pour un solide. La charge dépend des glucides en attente, du volume gastrique,
  de l’intensité, de la chaleur, du déficit hydrique et de l’aptitude digestive.
  Après 120 s de surcharge sévère, un épisode peut expulser la moitié du contenu
  gastrique encore disponible. Rien de déjà passé ou absorbé ne disparaît.
  La récupération dure 10 min. Les symptômes aigus et la dilution augmentent
  le coût de déplacement et freinent la récupération. Les [observations sur
  161 km](https://pubmed.ncbi.nlm.nih.gov/23006626/) et la [revue sur
  l’entraînement digestif](https://pubmed.ncbi.nlm.nih.gov/37061651/) motivent
  ces interactions sans établir les coefficients ni la fréquence des épisodes.

## Décisions

Le mode automatique, les propositions à confirmer et les prévisions partagent
le même calcul de budget. Par défaut, le moteur réévalue la soif toutes les
15 minutes. Il déduit l’eau déjà dans l’estomac, tolère un décalage quand
la soif est basse et limite la quantité selon la place et les symptômes.
Il suspend la boisson automatique en cas de dilution marquée ou pendant les
deux premières minutes de récupération. Les actions manuelles restent possibles.

Le plan en g/h respecte le stock, les plafonds existants et l’intervalle minimum
de `strategy.food_interval_s` (10 minutes par défaut). Le moteur peut avancer
une prise de deux minutes avant une montée, préfère les portions légères en
effort intense et suspend les prises en cas de surcharge. Le sodium peut
départager des portions déjà dues. Il ne déclenche aucune prise supplémentaire.

La cible cumulée ajoute le débit de chaque intervalle multiplié par sa
durée en heures. Les prévisions par tronçon scindent l’intervalle à 2 h 30
s’il traverse ce seuil. Les pauses du jeu figent le cumul. Un changement
de plan ou de stock ne modifie que les intervalles suivants. Pour décider
de la prochaine prise, le moteur retranche les grammes déjà ingérés et
ceux explicitement sautés pendant une suspension digestive.

Dans le jeu, le plafond passe de 60 à 90 g/h après 2 h 30 si le plan le
permet et qu’une portion mixte avec des glucides reste disponible pour
l’automatisme. Les produits caféinés restent à la main du joueur. Une
poudre exige assez d’eau et aucune autre boisson préparée en attente.
Le plafond des circuits à recharges périodiques reste à 60 g/h.

Exemple de régression avec un plan de 90 g/h et des portions de 15 g.
À 4 h, le coureur a pris la dernière des 19 portions mixtes. Le cumul de
285 g reste acquis. Avec du glucose seul ensuite, la prochaine portion
est due à 4 h 15 si les autres conditions le permettent. L’ancien calcul
ramenait la cible passée à 240 g et attendait 5 h.

## Reproduction et limites

Lancer depuis la racine du dépôt.

```sh
cargo test -p pyren3d-terrain --lib nutrition::tests -- --nocapture
cargo test -p pyren3d-terrain --lib sortie::tests::food_plan_
```

GitHub exécute ces tests via `cargo test --workspace`. Les scénarios utilisent
des données publiées retranscrites dans les tests. La durée est imposée, les
prises sont régulièrement espacées, l’effort est approximé, les parcours ne
sont pas rejoués en GPS. Les scénarios avec stratégie libre disposent d’un
stock virtuel suffisant. Les seuils de régression portent sur des écarts moyens.

### Texel, 120 km

[Cinq dossiers complets, tableau 1, figure 1 et tableau 4](https://www.frontiersin.org/journals/nutrition/articles/10.3389/fnut.2018.00032/full).
Parcours mixte plage et route, 7 °C, 67 % d’humidité, vent de 5 m/s.
La vitesse moyenne donne une intensité sur terrain plat avec VO₂max supposée
de 60. Ce petit échantillon a servi au réglage, sans validation indépendante.

| Comparaison | Résultat |
| --- | --- |
| Sueur cumulée, prises observées, erreur absolue moyenne | 3,64 L avant puis 1,93 L après correction du froid. Écart individuel maximal proche de 5 L |
| Eau nette avec contenu gastrique comparée à la variation de masse | Écart moyen de 2,10 kg en assimilant 1 L à 1 kg |
| Volume bu automatiquement, profil par défaut | Écart moyen de 102 ml/h |
| Volume bu avec débit de référence tiré de la sueur publiée | À pertes simulées identiques, écart de 156 ml/h avec l’ancienne règle, 127 ml/h avec la nouvelle |
| Prises regroupées à moins d’une minute, scénario individualisé | 267 contre 188 observées, avec un plan hypothétique de 45 g/h par portions de 25 g |
| Nausées pendant la course, prises observées | 0 sur 5 simulée, 1 sur 5 signalée |

La sueur publiée est elle-même estimée par bilan de masse. La comparaison
conditionnelle réutilise donc indirectement les apports et ne constitue pas
une prévision à l’aveugle. Le poids dépend aussi des aliments, des urines et
du métabolisme. La fréquence des prises et les symptômes restent mal reproduits.

### Olympus, 44 km en montagne

[Tableaux 2 et 3](https://pmc.ncbi.nlm.nih.gov/articles/PMC7230381/).
Deux moyennes de groupes, 57 et 5 participants, avec durée, masse de départ,
eau, glucides et sodium publiés. Hypothèses de 11 prises, 15 °C ressentis et
50 % d’intensité. L’eau nette rapportée à la masse vaut −3,32 % et −3,79 %
contre des variations de poids de −2,4 % et −3,0 %. L’indice de dilution reste
nul dans les deux groupes, y compris celui avec hyponatrémie mesurée.
Il ne peut donc pas servir à détecter une hyponatrémie, notamment avec perte
de poids, situation aussi décrite [sur 161 km](https://pubmed.ncbi.nlm.nih.gov/23135369/).
Les données ne valident ni la balance ionique individuelle ni une probabilité
de vomissement ni le coût chronométrique des symptômes.

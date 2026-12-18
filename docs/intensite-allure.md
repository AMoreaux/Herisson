# Intensité, puissance et fatigue en trail

Le curseur exprime une intention. Une relance à 100 % peut faire gagner du temps
dans l’immédiat et coûter plusieurs minutes plus tard. Pour distinguer ces deux
effets, le moteur conserve une réserve rapide et une charge lente. Le détail de
la jauge d’effort affiche cette dernière lorsqu’elle atteint 1 %.

## Ce que mesurent les études

- [Skiba et coll.](https://pubmed.ncbi.nlm.nih.gov/22382171/) et leurs
  [essais intermittents](https://pubmed.ncbi.nlm.nih.gov/24492634/) relient la
  reconstitution de la capacité de travail au-dessus de la puissance critique
  à l’intensité et à la durée de récupération. Le simulateur utilise une
  réserve adimensionnelle inspirée de W′. Aucune mesure individuelle de W′ en
  joules ne peut être déduite du curseur.
- [Les essais après deux heures à vélo](https://pubmed.ncbi.nlm.nih.gov/29521722/)
  et la [revue de Jones](https://pubmed.ncbi.nlm.nih.gov/37606604/) motivent
  un seuil qui évolue avec la fatigue. Le transfert au trail reste une hypothèse.
- [En descente à 15 % sur tapis](https://pubmed.ncbi.nlm.nih.gov/33191845/),
  huit trailers entraînés ont montré une baisse de force des extenseurs lors de
  la condition rapide. La [revue de Bontemps et coll.](https://pubmed.ncbi.nlm.nih.gov/33037592/)
  décrit le rôle des contractions excentriques. Le score de jambes du jeu
  ne mesure pas une perte de force en pourcentage.
- Les travaux sur la [Western States](https://pubmed.ncbi.nlm.nih.gov/40087377/)
  et [l’allure en montagne](https://pubmed.ncbi.nlm.nih.gov/26691599/) motivent
  la comparaison par portions et par niveau. Les coefficients ci-dessous sont
  des paramètres de simulation. Les articles ne donnent ni réglage optimal
  du curseur ni probabilité de chute.

## Calcul à chaque pas

Le [contrôle](../crates/pyren3d-terrain/src/physio/session.rs) transforme les
valeurs de 0 à 30 en fractions de réserve aérobie de 0,18 à 0,30 pour la marche.
Au-dessus de 30, il divise la consigne par 100. En pilotage automatique,
[l’allure](../crates/pyren3d-terrain/src/physio/pacing.rs) peut d’abord adapter
la consigne au profil du parcours. La pente, le terrain, le vent, la charge,
l’altitude et la fatigue modulent ensuite la demande d.

### Réserve rapide

Dans le [moteur](../crates/pyren3d-terrain/src/physio/model.rs), T désigne la
fraction soutenable de VO₂ de réserve, R le souffle restant entre 0 et 1.
Le seuil tient compte de l’athlète, de la dérive, du glycogène, de la charge
physiologique et de la capacité de recrutement restante.

Pour R ≥ 0,30 ou d ≤ 0,82 T, la demande reste inchangée. Sinon, le moteur
comprime la partie haute de la plage de puissance.

```text
k = 0,82 T
C = T + (1 − T) √(R / 0,30)
demande ajustée = k + (d − k) (C − k) / (1 − k)
```

À réserve nulle, le maximum vaut T et la pente reste positive. Les limites
d’endurance, de carburant, d’hydratation, de terrain et du matériel restent
prioritaires. Le mode historique à zones fixes et la nage gardent leur propre
limiteur. Après épuisement, la relance au clavier se débloque à 30 %.

La dépense utilise la fraction effectivement produite f après plafonnement.
La VO₂ vaut VO₂repos + f × (VO₂max corrigée de l’altitude − VO₂repos).
La puissance métabolique brute en W/kg vaut VO₂ × 20,9 / 60 avec la VO₂ en
ml/kg/min. La vitesse découle ensuite du coût du déplacement. Au-dessus du
seuil, R perd (f − T) / 54 par seconde. En dessous, la recharge exponentielle
dépend de la marge sous le seuil, des aptitudes, de la fatigue et du froid.

### Fatigue des efforts intenses

La charge lente L démarre à zéro. Les rapports entre crochets sont bornés
entre 0 et 1. Le temps est en secondes.

```text
excès = [(f − T) / (1 − T)]
intensité élevée = [(f − 0,65) / 0,15]
a = (excès² / 1800 + intensité élevée × (1 − R)³ / 12000) × (1 − allègement endurance)
b = [(T − f) / T] × (1 + bonus récupération) × (1 − 0,65 × contrainte globale) / 5400
dL/dt = a (1 − L) − b L
```

À coefficients constants sur le pas, L tend exponentiellement vers a / (a + b)
avec une constante de temps de 1 / (a + b). Si les deux taux sont nuls, L reste
stable. Le second terme de charge utilise une intensité absolue sur l’échelle
de VO₂ de réserve. Un seuil déjà abaissé après de longues heures ne suffit
donc plus à qualifier une allure modérée d’effort intense.

Le seuil perd jusqu’à 0,06 L avant bornage. La pénalité de foulée liée à la
récupération vaut (0,08 × (1 − R) + 0,05 L) × (1 − 0,75 × aptitude centrée)
avant saturation avec les autres effets. Un arrêt simulé permet de récupérer,
la pause du jeu fige l’état. Le bilan termine la sortie et réinitialise L.

### Descentes

Dans [le calcul de la foulée](../crates/pyren3d-terrain/src/physio/performance.rs),
l’engagement croît linéairement de 55 à 100 % de commande effective. Il libère
jusqu’à 40 % du freinage volontaire et 20 % de la réduction de foulée.
Atteindre le plafond plus élevé exige ainsi davantage de puissance.
La vitesse effective au carré intervient dans la dose de freinage par mètre
descendu. Les limites du matériel restent actives.

Pour les [courses avec règles de blessure](../crates/pyren3d-terrain/src/race_events/injury.rs),
dès 8 % de descente, le multiplicateur de risque par mètre passe de 1 à 65 %
à 1,25 à 80 % et 1,58 à 100 %. Les événements aléatoires sont exclus du banc
d’allure afin d’isoler le coût physiologique.

## Validation

Le [rejeu](../crates/pyren3d-terrain/examples/race_replay.rs) croise cinq éditions,
trois profils (VO₂max de 65, 55 et 48, masse de 70 kg, endurance de 50/100)
et six stratégies. Dans les 90 simulations, le pilotage adaptatif, les règles
d’arrêt et les apports de 20 g toutes les 20 minutes sont communs. La météo
ERA5 est lue à l’heure de passage simulée. Les chronos des participants
n’entrent jamais dans le moteur.

Les [données et leurs limites](validation-trail.md) couvrent 1 019 arrivées
avec pointages exploitables. Le GPX de la Western States 2024 sert aussi pour
2021, 2025 et 2026. La Hardrock 2026 a son propre tracé. Les éditions de contrôle
sont trois éditions de la même épreuve, avec 655 arrivées. Les comparaisons
portent sur neuf médianes de groupe pondérées également. Les scénarios sont
hypothétiques et ces contrôles réutilisés au fil des versions.

Les valeurs suivantes donnent l’écart moyen en minutes face au pilotage à 48 %
sur les trois éditions de contrôle. Une valeur négative signifie du temps gagné.
Le dernier tiers est chronométré séparément. La consigne revient à 48 % hors
des portions indiquées.

| Consigne | À 10 % | Dernier tiers | Arrivée avant | Arrivée après |
|---|---:|---:|---:|---:|
| 75 % sur le premier dixième | −18,94 | +5,67 | +20,72 | +23,77 |
| 95 % sur le premier dixième | −14,63 | +6,25 | +25,94 | +33,47 |
| Même attaque puis 38 % jusqu’à 16 % | −14,63 | +5,90 | +34,45 | +39,62 |
| 43 % au premier quart et 55 % au dernier | +12,02 | −6,41 | +12,25 | +12,18 |
| 85 % dès 8 % de descente | −5,81 | +2,77 | +5,18 | −4,47 |

Une récupération imposée améliore ici le dernier tiers d’environ 21 secondes,
sans compenser les minutes concédées. À 95 %, les coureurs simulés passent
en moyenne 143 minutes en mouvement avec moins de 10 % de souffle, contre
111 minutes à 75 %. Un départ agressif peut donc perdre son avantage avant
même le premier dixième de la distance.

L’erreur absolue relative moyenne à l’arrivée du scénario régulier passe de
4,76 à 4,75 %. L’écart du scénario à 95 % aux mêmes médianes augmente de
6,04 à 6,43 %. Les profils réels n’ont pas déclaré leur consigne. Ces résultats
testent la sensibilité et la stabilité des chronos de référence. Ils ne prouvent
pas que la stratégie la plus rapide en simulation soit optimale sur le terrain.

### Reproduire le contrôle

Exécuter `python3 -B scripts/validation/test_score.py` puis
`python3 -B scripts/validation/score.py`. Le [contrôle](../scripts/validation/strategies.py)
compare les résultats à [la référence](../scripts/validation/strategies_before.json)
produite avec le moteur cdf1d1d et le même exemple de rejeu instrumenté.
Chaque triplet contient le temps à 10 %, la durée du dernier tiers et le
chrono final en secondes arrondies. Les profils sont dans l’ordre 65, 55, 48.
La tolérance d’erreur est de 0,5 point par groupe en allure régulière et
par scénario en moyenne sur les contrôles. Les autres contrôles historiques
restent actifs, y compris les équipements sur la Hardrock.

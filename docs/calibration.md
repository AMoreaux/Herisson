# Calibrer une suggestion d’intensité avec ses activités FIT

Dans **Course → Départ → Utiliser mon historique de course**, importe un profil
JSON produit par l’outil local ci-dessous. Le fichier reste en mémoire pendant
la préparation. Vérifie la proposition, puis clique sur **Utiliser** pour régler
le curseur. Tu peux reprendre la main immédiatement. Retirer le fichier
conserve le dernier réglage du curseur.

L’intensité correspond à une consigne du simulateur. Elle ne représente
ni un pourcentage de FC maximale ni un objectif d’entraînement. Les
capacités physiologiques de la fiche restent inchangées.

## Produire le fichier sur ordinateur

Cette première version exige Python 3.11 ou supérieur et la chaîne Rust du
dépôt. Place au moins sept fichiers FIT de course à pied distincts, un par
activité, dans un répertoire privé hors du dépôt. Choisis des activités
comparables à celles que tu veux simuler. Mélanger course, randonnée,
fractionné et arrêts prolongés dégrade les estimations.

Crée à côté un fichier `athlete.json` avec les mêmes paramètres que dans ta
fiche. Voici un exemple fictif. La masse est en kg et le seuil en secondes
par kilomètre. Le seuil est facultatif. Pour un test rétrospectif, privilégie
des valeurs connues avant les courses à tester.

```json
{"mass_kg":70,"vo2max":50,"hr_max":190,"hr_rest":55,"threshold_pace_s_per_km":285}
```

Depuis la racine du dépôt, sur macOS ou Linux, adapte les chemins puis lance
les commandes suivantes. Le nom de fichier donné à `--export` doit être libre.

```sh
umask 077
python3 -m venv ~/calibration-trail-env
source ~/calibration-trail-env/bin/activate
python -m pip install fitdecode==0.11.0 numpy
cargo build --release -p pyren3d-terrain --example calibration
python scripts/calibrate.py ~/activites-fit ~/athlete.json \
  --export ~/intensite.json > ~/comparaisons.json
```

Importe **intensite.json** dans l’écran de départ. Le fichier contient
distance, D+, altitude moyenne et consigne par activité de calibration.
Le fichier séparé **comparaisons.json** contient aussi des durées et des
FC. Conserve les deux fichiers en privé. Le calcul se fait en local,
sans connexion au compte sportif.

## Interpréter le test

- Le script vérifie le CRC, une seule session de course par fichier,
  une distance continue et la couverture de l’altitude. Il refuse les
  doublons de date et heure de départ et les activités de moins de 1 km.
- Les 20 % les plus récents, arrondis au supérieur, sont réservés au test.
  La partie antérieure sert à la calibration. Pour chaque sortie antérieure,
  le moteur essaie les intensités impaires de 25 à 85 %. Il retient la
  consigne constante qui reproduit au mieux le temps en mouvement.
- La suggestion est la médiane des cinq parcours les plus proches.
  La distance entre parcours additionne le rapport logarithmique absolu
  des km-effort (km + D+/100), la différence de D+ par km divisée par
  35 et celle d’altitude moyenne divisée par 1 500. L’interface masque
  une proposition si le troisième voisin dépasse 1,5 et signale une
  dispersion interquartile supérieure à 12 points. Ces seuils sont empiriques.
- Le rapport conserve toutes les estimations brutes pour analyser les erreurs,
  même si le parcours serait trop différent pour afficher la suggestion.
  Pour les lignes `test: true`, compare `baseline.seconds` (65 %) et
  `personal.seconds` à `seconds` (montre en mouvement). La colonne
  `elapsed` inclut les arrêts. Le champ `hr` donne la FC moyenne en mouvement
  si elle couvre au moins 80 % du temps. Dans `by_grade`, les trois temps
  correspondent à la montée (≥ 5 %), au terrain intermédiaire et à la
  descente (≤ −5 %). Les lignes de calibration excluent chacune leur propre
  activité de la recherche des voisins. Elles constituent un diagnostic
  distinct du test chronologique.
- Le moteur reçoit uniquement le profil, l’altitude lissée par sections
  d’environ 50 m et une technicité approximative selon le D+ par km.
  L’allure, la FC et les pauses réelles de la sortie cible ne lui sont
  jamais envoyées. Les mesures de la montre servent à reconstruire le
  parcours, ce qui diffère d’une prévision sur un tracé cartographique.
  Les intervalles de plus de 5 s et les vitesses sous 0,2 m/s sont exclus
  du temps en mouvement.
- Météo, équipement, ravitaillement et état de forme du jour restent
  inconnus. Le test standardisé ne simule aucun apport. La réserve peut
  donc s’épuiser sur les longues distances. La simulation complète de
  l’application tient ensuite compte de ta préparation et peut différer.

## Tests locaux

```sh
python -B scripts/test_calibrate.py
cargo test -p pyren3d-terrain --example calibration
node --test crates/pyren3d-viewer/course.test.mjs
```

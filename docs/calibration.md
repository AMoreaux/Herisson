# Calibration individuelle des aptitudes

Depuis **Athlète**, relie Strava ou COROS à ton compte et complète ta fiche.
Dans **Mes services**, **Saisie manuelle** te ramène aux mesures. Au clavier,
tu peux saisir directement ton poids. Sur écran tactile, touche le champ à modifier.

Les réglages de calibration sont visibles dans **Aptitudes trail**, sur la fiche ou dans le profil en jeu.
Dans **Calibrer avec mes sorties**, choisis Strava, COROS ou les deux.
Les activités proviennent uniquement des services reliés.
Lis les conditions de l’analyse et coche l’accord. Clique sur **Analyser**.
**Actualiser** relit les sorties tant que cet accord reste actif.

Le tableau compare l’erreur de vitesse avant et après calibration sur les
sorties récentes réservées au contrôle. **Appliquer le rendement** conserve
tes notes manuelles. **Appliquer rendement et aptitudes** remplace aussi les
notes estimables. Un terrain sans estimation conserve son ancien rendement.
**Réinitialiser le rendement** remet les deux coefficients à 100 %.
Ces changements restent dans le brouillon jusqu’à **Enregistrer**.

Après analyse, chaque estimation apparaît sous son curseur avec la méthode, les dates
de calcul en UTC, le nombre de sorties et la confiance. Clique sur **Appliquer**
pour changer cette seule note dans le brouillon, puis **Enregistrer**.
Les corrections manuelles sont conservées tant que tu ne choisis pas de les
remplacer. Une valeur modifiée quitte la sélection de synchronisation habituelle.
Le calcul personnel ne participe pas à la vérification des dossards privés.

### Données utilisées

- L’action facultative `calibrate` exige une session, une liaison valide et un
  accord explicite. L’import habituel et les courses privées gardent leur
  lecture sur 90 jours. Aucun changement de droits OAuth.
- Historique sur 365 jours, jusqu’à 36 activités par service après accord
  explicite (18 pour les clients précédents). Chaque discipline reçoit la
  moitié des places et cède celles qui restent libres. Les sorties de chaque
  type sont réparties sur l’année. [COROS](https://github.com/coroslab/COROS-MCP/blob/main/docs/en/tools.md#downloadactivityfitfiles)
  fournit des FIT avec un quota partagé de 50 téléchargements ou liens sur 24 h.
  On interroge cinq périodes de 90 jours maximum, avec au plus 40 résultats chacune.
  [Strava](https://developers.strava.com/docs/reference/#api-Streams-getActivityStreams)
  fournit temps, altitude, distance, FC, position et mouvement, après filtrage de
  trois pages de 100 activités maximum. Les activités privées Strava sont exclues.
  Un fichier illisible ou une série incomplète peut réduire la couverture.
- Les fonctions Supabase traitent les séries en mémoire et renvoient des
  fenêtres de trois minutes avec date, pente, altitude, vitesse, FC et, si
  disponibles, direction et un point GPS représentatif. Les fenêtres avec pause, trou
  de plus de 15 s ou données incohérentes sont rejetées. Les enregistrements
  qui se chevauchent comptent une seule fois, le plus complet est retenu.
- Le navigateur cherche le sentier OpenStreetMap classé le plus proche à
  20 m maximum sur la carte embarquée. Hors couverture, la position est
  arrondie au dixième de degré dès le découpage. Le champ **Terrain** du
  questionnaire permet de renseigner la surface dominante d’une sortie.
  Un terrain inconnu conserve un coût de référence et ne sert pas de preuve
  de technicité.
- Si tu coches séparément la météo, pour chaque sortie géolocalisée, le navigateur envoie directement à
  [Open-Meteo](https://open-meteo.com/en/docs/historical-forecast-api) une zone
  arrondie à 0,1° et les jours UTC concernés. Il lit les prévisions archivées
  heure par heure. Température ajustée à l’altitude, humidité, pluie, vent,
  orientation et rayonnement influencent la référence. La météo réelle
  locale peut être différente. Si cette lecture échoue, l’analyse reste
  possible, sans preuve concernant la chaleur pour cette sortie.
- Les points sont retirés après le rapprochement. L’application ne stocke
  ni trace, ni réponses au questionnaire, ni historique de calibration.
  Fermer la fiche efface les résultats détaillés. Les notes appliquées suivent
  le mode d’enregistrement de la fiche.

### Analyse approfondie et forme du jour

**Analyse approfondie** réserve jusqu’à 18 places aux sorties récentes et
18 aux plus longues d’au moins 90 min parmi les autres. Le reste couvre les
deux disciplines. Maximum de 50 FIT COROS et 60 activités Strava, en fonction
des quotas disponibles et du délai de réponse. Les demandes de détail
cessent après 42 secondes par service, une fois le lot en cours terminé.
L’analyse reste possible sur un historique partiel. Les fenêtres incluent
alors le temps actif même si la FC manquait plus tôt, et la cadence quand
elle couvre au moins deux minutes. Aucune valeur absolue de cadence n’est
récompensée. Une forte variation peut indiquer un changement de foulée.

La case sommeil autorise séparément la lecture de 14 jours de sommeil et
de la récupération actuelle via [COROS](https://github.com/coroslab/COROS-MCP/blob/main/docs/en/tools.md#health).
Seuls les totaux de sommeil reconnus et datés sont admis. La fonction renvoie
la dernière durée récente, la médiane des autres nuits si au moins cinq sont
lisibles, et le pourcentage de récupération disponible. Une donnée absente
ne fournit aucun signal. Aucun accès santé n’est demandé à Strava.

**Simuler avec ma forme du jour** active une fatigue initiale pour les
prochains départs locaux. On peut revenir à la forme optimale depuis le
même panneau. L’indice disparaît au rechargement, au changement de compte
ou après 12 h. La course commencée garde son état initial. Ni la fiche
enregistrée ni le classement privé ne reçoivent cet indice.

- Chaque fenêtre passée de trois minutes vaut trois fois la fraction de
  réserve cardiaque au carré. La charge des 72 dernières heures est pondérée
  par une exponentielle de constante deux jours. On en retranche 1,55 fois
  la charge quotidienne moyenne observée sur les 25 jours précédents ou
  35 unités si moins de cinq jours sont représentés. L’excès entre 0 et
  95 unités donne une pénalité de 0 à 65. L’échantillon ignore les autres sports.
- La récupération COROS de 85 à 5 % donne une pénalité de 0 à 75. On garde
  le maximum B entre cette pénalité et la charge pour limiter le double compte.
- Le sommeil est comparé à la médiane personnelle bornée entre 6 et 9 h
  ou, par défaut, à 7 h 30. Un déficit de 30 à 240 min donne S de 0 à 60.
  La fatigue F vaut B + (1 − B/100) × S. Les pénalités sont plafonnées.
- L’effet F/100 décroît exponentiellement en course avec une constante de
  12 h. Il s’applique à 22 % de la marge de fatigue cardiaque restante et
  25 % de la marge mentale, sans réaddition à chaque pas.

Les travaux sur [le sommeil et l’endurance](https://pubmed.ncbi.nlm.nih.gov/36472094/)
motivent le sens de l’effet. Les coefficients sont des hypothèses de jeu.
La forme réelle ne se déduit pas de ces seules observations.

### Calcul et limites

Le moteur estime la vitesse à partir de la réserve cardiaque, avec correction
thermique, de la physiologie du brouillon et des conditions de chaque fenêtre.
Les deux rendements et les neuf aptitudes repartent de valeurs neutres.
Le découpage chronologique et les fenêtres admises sont fixés avant le calcul.

1. Le terrain précisé manuellement prime sur la carte, puis sur le type
   déclaré (trail COROS 102 ou Strava TrailRun, autres courses classées route
   par approximation).
   Les portions sans information ne fixent aucun rendement.
2. Sur les 90 premières minutes utiles, chaque sortie apporte par terrain
   la médiane des logarithmes des rapports de vitesse observée / neutre
   dès trois fenêtres. On prend la médiane par jour, puis entre jours.
   Pour au moins trois jours distincts, le facteur vaut
   `exp(médiane × jours / (jours + 2))`, borné entre 0,65 et 1,20.
   Ces limites et le rappel vers 1 sont des choix de simulation.
3. Le moteur rejoue les fenêtres avec ces coefficients, puis calcule les
   aptitudes sur les écarts restants. Le contrôle utilise les mêmes fenêtres
   pour comparer profil neutre, rendement seul et rendement avec notes.
4. En simulation, les sentiers cotés, sols accidentés et passages hors sentier
   utilisent le rendement trail. Les liaisons lisses non cotées utilisent le
   rendement route. Le choix reste indépendant de la pluie. Les plafonds du
   matériel restent prioritaires. La nage est exclue. Une correction d’allure
   explicitement choisie pour une course remplace le rendement de la fiche.

Les deux facteurs sont conservés dans le profil local ou la colonne
`profil_physio.efficiency` du compte. Ils ne changent pas la compétition.

Les écarts de pente et d’endurance sont recalculés après avoir appliqué les
notes disponibles de technicité, de chaleur et d’altitude. Chaque date UTC
compte une fois. La plage autour de la note dépend de la dispersion absolue
médiane et du nombre de jours. Elle décrit une sensibilité empirique.

L’endurance compare le rendement entre les minutes 5 et 45 et trois périodes
ultérieures, de 90 min à 4 h, de 4 à 8 h et au-delà. Il faut deux références
comparables de la sortie et trois observations dans une période. On compare
à effort, pente, terrain et conditions proches, avec une tolérance de dérive
logarithmique de 0,025 par heure après 45 min, plafonnée à 0,16. La confiance
reste prudente sans données longues. Voir les [travaux sur le découplage
effort et vitesse](https://pubmed.ncbi.nlm.nih.gov/35511416/).

Après au moins 50 s à 2 m/s ou plus et un ralentissement sous 1,4 m/s, on
observe la chute de FC vers 30, 60 et si possible 120 s. Les deux premiers
points sont requis. Une reprise ou une interruption de mesure invalide la
suite. La chute est divisée par la différence entre le pic et la FC de repos.
Les repères de jeu sont 11, 21 et 32 %. En l’absence de séquence exploitable,
l’ancien indicateur sur une minute reste disponible avec confiance faible.
La [récupération cardiaque](https://www.sciencedirect.com/science/article/pii/S1566070219300463)
dépend du protocole et ne mesure pas directement la récupération musculaire.

Sous les résultats, **Préciser mes sorties** permet de renseigner le terrain, les bâtons, les glucides
par heure, la gêne digestive et la fatigue au départ si tu les connais.
Les bâtons exigent des montées avec et sans bâtons. La digestion est un indice
déclaratif sur au moins 90 min utiles avec dose et tolérance renseignées.
Une forte fatigue initiale déclarée exclut la sortie.

À partir de cinq jours exploitables, les 20 % de jours les plus récents
(arrondis au supérieur) restent hors du calcul des notes. Le contrôle
compare les erreurs absolues relatives de vitesse, médiane des fenêtres
puis médiane des sorties, face à la même référence avec les notes proposées.
Ce contrôle des aptitudes évalue la vitesse à FC connue. Le chrono complet possède son propre banc de validation. Il ne valide
pas directement les indices déclaratifs, le maniement des bâtons ou la
récupération. Si la comparaison se dégrade, la fiche le signale.

Il faut trois jours distincts de calcul par aptitude. Le moteur rapproche
les petits échantillons et les mesures dispersées de 50. La confiance dépend
de la répétition, de la dispersion, de la couverture et de la cohérence des
jours réservés. Sans contrôle possible, elle reste faible. Seules la montée,
la descente et l’endurance peuvent atteindre une confiance élevée.
Les seuils sont des hypothèses de simulation. Une note sur 100 ne garantit
pas une précision physiologique au point près.

### Barème commun aux neuf aptitudes

Dans `supabase/functions/_shared/coros/ratings.js`, chaque aptitude reçoit des
signaux journaliers bornés entre −1 et 1. Avec au moins trois jours,
soient m leur médiane, d la médiane des écarts absolus à m et n le nombre
de jours. Le poids vaut n/(n+3) × max(0,35, 1−d), multiplié par 0,65 si
l’information est partielle. La note arrondie vaut 50 + 50 × m × poids
+ a priori × (1−poids), bornée à [0,100]. Pour la récupération, le signal
est atténué de 25 % car la baisse de FC reste un indicateur indirect.
L’intervalle affiché décrit l’incertitude du jeu. Il n’a pas de couverture statistique garantie.

Les centiles 1, 10, 25, 50, 75, 90 et 99 des **résultats** servent de repères
à 5, 25, 37, 50, 63, 75 et 95 points avant pondération. La note finale ne
donne ni un rang de population ni un statut professionnel.

| Source publique | Référence | Contrôle indépendant par édition | Grandeur utilisée |
| --- | ---: | ---: | --- |
| [Pikes Peak Marathon](https://results.pikespeakmarathon.org/2023/PPM/) | 616 en 2023 | 603 en 2022 | Logarithmes des vitesses verticales de montée et de descente sur 2 362 m nets. Rapport logarithmique des temps avant et après Barr Camp à la montée. |
| [Western States](https://www.wser.org/splits/) | 326 en 2023 | 281 en 2024 | Logarithme du rapport des durées avant et après Foresthill chez les arrivants sous 30 h. |

La comparaison entre éditions porte sur les distributions, sans dédoublonner
les participants présents plusieurs années. Elle exclut les abandons.
Le relief, les arrêts, la météo et la stratégie affectent les rapports.
Celui de Barr Camp ne mesure pas isolément la tolérance à l’altitude.
Celui de Foresthill renseigne sur la tenue de l’allure. Le contrôle
automatisé vérifie l’ordre, la dispersion et la position des médianes.
Il ne mesure pas la justesse physiologique individuelle des neuf notes.

L’import rapide compare les meilleurs tours ou séquences aux vitesses
verticales de course avec une confiance faible. L’analyse détaillée traite
des écarts déjà corrigés par le simulateur. Elle conserve les échelles
résiduelles du moteur (0,16 en pente, 0,10 en altitude et
(0,14 + 0,04 × période)/0,65 pour les trois périodes d’endurance numérotées
de 0 à 2) et applique la forme de la distribution de chaque côté de la
médiane, jusqu’aux centiles 1 et 99. La technique, la chaleur, les bâtons,
la digestion et la récupération gardent leurs propres observations et
hypothèses. Les temps de passage publics ne permettent pas de les isoler.
Sans indices suffisants, aucune note détaillée n’est proposée.

Seule l’endurance reçoit un a priori de volume. Sur douze périodes de sept
jours UTC, on limite les kilomètres observés à 50 par jour et 150 par semaine
pour réduire le poids des épreuves isolées. Dès trois semaines actives,
l’a priori vaut 8 × fraction de semaines actives × (km hebdomadaires moyens
− 26,5)/(61 − 26,5), avec ce dernier rapport borné à [−1,1].
L’import rapide n’a que cet indice, donc sa note ne dépasse pas 58.
La fenêtre détaillée s’arrête au dernier jour d’apprentissage.
Une sélection incomplète ou le plafond de sorties des connecteurs peut
sous-estimer le volume. Les pondérations et les plafonds sont des choix de simulation.

Les repères viennent de [coureurs loisirs](https://pmc.ncbi.nlm.nih.gov/articles/PMC7037891/)
et des [préparations de l’UTMB et de la Western States observées par Strava](https://www.outsideonline.com/running/strava-data-utmb/)
(environ 61 et 80 km/semaine). Les blocs spécifiques de
[Kilian Jornet](https://mtnath.com/training2024/) (140 à 220 km/semaine
sur deux préparations de trails courts) et de
[Jim Walmsley](https://www.rei.com/blog/uncategorized/jim-walmsley-transforming-trail-running)
(environ 193 km/semaine avant JFK) illustrent des périodes de pointe.
Ces exemples individuels ne fixent aucun seuil de niveau.

À la prochaine lecture d’une fiche connectée avec consentement, le client
demande une lecture standard uniquement pour les anciens champs montée,
descente et endurance encore rattachés à une seule liaison. Chaque champ
effectivement recalculé est marqué dans `population_v2` de la synchronisation.
Une modification concurrente, un lien différent, un échec du service ou
une origine incertaine empêchent le remplacement. Une correction manuelle
enregistrée retire la synchronisation de ce champ. L’analyse détaillée reste
facultative. Aucun historique de course ni ticket n’est réécrit.

Les agrégats et empreintes des sources se régénèrent avec
`python3 -B scripts/validation/population_data.py`. Le test hors ligne
`node --test crates/pyren3d-viewer/population.test.mjs` est inclus dans la CI.

## Chrono complet au départ

Après l’analyse dans le profil en jeu, sous **Aptitudes trail**, clique sur **Utiliser
les chronos dans Course**. Dans **Course → Départ**, la prévision personnalisée
détaille le temps en mouvement et les pauses. Tu peux aussi
lancer l’analyse depuis **Estimer avec mes sorties**. **Retirer les chronos**
efface ces données de l’onglet. Seuls le type de sortie, la distance, le D+ et
les durées sont gardés en mémoire pour ce calcul. Le rechargement de la page
les efface. Les coefficients de rendement et les notes restent indépendants.

Le fantôme continue de simuler la course seconde par seconde, avec l’intensité,
la météo, le matériel et le sac choisis. Si le fantôme ne peut pas finir, aucun
chrono d’arrivée n’est annoncé. La prévision personnalisée reste distincte
du temps simulé. Elle ne modifie ni les réserves ni la vitesse du coureur.

Dans **Préciser mes sorties**, vérifie l’objectif proposé pour chaque sortie
et corrige-le si nécessaire avant de réactiver les chronos. Les arrêts longs
peuvent aussi concerner une compétition.

- Un choix manuel prime sur la catégorie Strava. Pour les courses à pied,
  le [champ workout_type](https://communityhub.strava.com/developers-api-7/identifying-workouts-from-summaryactivity-object-2001)
  vaut 1 pour une compétition, 2 pour une sortie longue, 3 pour un entraînement.
  Ces deux derniers types sont regroupés en entraînement. Le code 0 ne donne
  aucune indication. Les doublons COROS et Strava comptent une seule fois.
  Si départ, distance et durée concordent, on garde les temps de la montre
  et la catégorie Strava.
- Faute d’indication, le modèle propose une compétition pour un effort
  soutenu sans arrêt long avec au moins 30 min de mouvement. Les fenêtres
  cardiaques doivent couvrir au moins 75 % du temps en mouvement et au moins
  75 % de ces fenêtres doivent atteindre 85 % de la réserve cardiaque, ou
  80 % à partir de 90 min. Sinon, l’objectif par défaut est l’entraînement.
  Une séance intense ou un ultra peuvent être mal classés.
- Au départ, le mode automatique suppose un objectif de compétition à
  partir de 85 % d’intensité **choisie**. Sous le chrono, tu peux modifier
  cette hypothèse ou prévoir de longues pauses. Le réglage ne s’applique
  qu’à la prévision. Il ne planifie aucun arrêt dans le simulateur.

- On sépare les activités trail ou à partir de 35 m de montée par km des
  autres courses. Un sentier coté dans la préparation correspond au trail.
- Le modèle cherche trois sorties antérieures ayant duré en mouvement entre
  la moitié et le double du temps de déplacement simulé. Il compare les
  distances en km-effort (1 km ajouté par 100 m de montée) et le D+ par km.
  Une différence d’objectif augmente la distance entre deux sorties de
  0,7 point, ou de 0,35 si la compétition est déduite de l’effort.
  Faute de trois références assez proches, un objectif compétition sans
  pause longue peut utiliser une compétition confirmée à 5 % de distance
  et 10 % de D+ près (tolérance minimale de 50 m). Le temps est ajusté au
  rapport des kilomètres-effort à la puissance 1,06 et combiné au temps
  simulé par moyenne géométrique pondérée. Le poids historique est de 40 %
  avec une référence, 55 % avec plusieurs et 75 % si toutes les distances
  sont à 1 % et les D+ à 2 % près (minimum 20 m). Seul un temps total est
  alors annoncé. Sans référence adéquate, la simulation reste seule.
- Il transpose les temps en mouvement au nouveau km-effort avec un exposant
  de 1,06 et mélange leur médiane avec le temps simulé. La correction est
  bornée et pèse moins lorsque les références sont éloignées.
- Les arrêts sont considérés comme longs dès 10 minutes cumulées de
  chronomètre suspendu dans le FIT, 45 minutes d’immobilité cumulée ou
  15 minutes représentant au moins 10 % du temps total. Parmi les trois
  références, seules celles du même type d’arrêt servent à calculer la
  médiane des rapports arrêt / mouvement, plafonnés à 50 %. Sans exemple
  d’arrêt long demandé, on garde les pauses ordinaires. Si les trois
  références ont des arrêts longs alors que le départ n’en prévoit pas,
  on retient le plus faible rapport, plafonné à 25 %. Le rapport est
  pondéré par la racine carrée de la proximité des références.
  Il garde le maximum entre les pauses simulées et celles estimées.
  Ces paramètres sont des hypothèses de modélisation.
- Les FIT utilisent le temps écoulé de la session entière. Le mouvement est
  estimé sur les pas de 5 s ou moins à partir de 0,2 m/s. Les interruptions de
  mesure peuvent être prises pour des pauses. Strava fournit ses deux durées.
  Une longue pause exceptionnelle ou une séance de fractionné peut dégrader
  l’estimation.

### Rejouer un contrôle chronologique local

Depuis la racine, avec un dossier privé de fichiers FIT de course à pied
(une sortie par jour UTC) et un profil physiologique JSON du simulateur,
réserve par exemple les 21 premières sorties à l’apprentissage.

```sh
cargo build --release -p pyren3d-terrain --example chrono
node scripts/validate-chrono.mjs "$FIT_FOLDER" "$PROFILE_JSON" 21
```

Le script fige les réglages avant la première sortie de contrôle. Seules
les sorties antérieures servent à calibrer les aptitudes et le rendement.
Le fantôme de contrôle reçoit le profil, le type et le relief reconstruit
tous les 50 m depuis la montre. Il part à 65 %, avec un sac vide et sans
météo observée. Le terrain est supposé normal, T2 pour le trail et non coté
sinon. Ni la FC, ni la vitesse, ni les arrêts, ni les temps de passage réels
du contrôle ne sont envoyés au moteur. Le chrono est mesuré du départ à
l’arrivée. Les sorties sans correction restent dans les métriques. Les
résultats locaux contiennent des durées privées et ne doivent pas être
ajoutés au dépôt.

## Réglages facultatifs propres à une course

Dans **Course → Départ**, les réglages proposés sont facultatifs. Coche les
effets à inclure dans la prévision détaillée et dans cette course. La liste
des parcours garde ses estimations de référence. Les réglages sont séparés
du curseur d’intensité et ne modifient ni la fiche ni les autres coureurs.

**COROS**. Connecte ou actualise COROS depuis ta fiche dans le même onglet.
Sur les six sorties déjà lues (trail en priorité), chaque activité fournit au
plus un échantillon par type de pente, plus deux pour la durée. La réponse
privée contient seulement vitesse, pente nette et FC moyennes arrondies
pour ces échantillons, sans date, identifiant de sortie ou GPS. Les mesures
restent en mémoire dans cet onglet. Une nouvelle lecture incomplète,
une déconnexion ou un changement de compte invalide les suggestions.

Le moteur compare la vitesse à effort estimé par la réserve cardiaque sur les
pentes d’au moins 5 %, et la FC à vitesse comparable sur le plat (±1 %).
Pour les sorties d’au moins 90 min, il compare aussi les premiers et derniers
tiers sur le plat à effort proche. Il suppose un sol régulier au niveau de la
mer. Les tours ne donnent ni l’altitude exacte ni la technicité du terrain.
La médiane est réduite par n/(n+5) et limitée à 10 % en montée, 16 % en
descente, 5 % pour la durée et 8 bpm. Il faut trois activités distinctes
exploitables par effet. Aucune valeur n’est proposée en dessous de ce seuil.

L’intensité correspond à une consigne du simulateur. Elle ne représente
ni un pourcentage de FC maximale ni un objectif d’entraînement. Les
capacités physiologiques de la fiche restent inchangées.

## Évaluer le modèle hors ligne

Cet outil de développement produit un rapport local indépendant du jeu.
La fiche et la préparation de course ne permettent pas d’importer ce rapport.

Le script exige Python 3.11 ou supérieur et la chaîne Rust du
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

Le fichier **intensite.json** contient
distance, D+, altitude moyenne et consigne par activité de calibration,
ainsi que des corrections agrégées de vitesse et de FC.
Le fichier séparé **comparaisons.json** contient aussi des durées et des
FC. Conserve les deux fichiers en privé. Le calcul se fait en local,
sans connexion au compte sportif.

## Réglages issus des fichiers FIT

Pour chaque activité d’apprentissage, on compare le modèle au chrono ajusté
avec la montre. On mesure la différence de FC et le rapport entre temps
simulé et observé par pente (au moins cinq minutes observées). À partir de
90 minutes, on compare aussi ce rapport entre les deux moitiés de distance
sur des classes de pente représentées au moins dix minutes de chaque côté.
Les parcours sont regroupés selon le D+ par km, inférieur à 15 m ou non.
Par groupe et par effet, on retient la médiane de trois activités au minimum,
atténuée par n/(n+2). Les limites sont de 20 % en montée, 32 % en descente,
10 % pour la durée et 15 bpm. Ce sont des hypothèses de simulation.

Les effets de pente sont progressifs jusqu’à 10 %. Ils agissent sur la foulée,
la transition marche-course en montée et le freinage en descente. Les limites
du matériel restent prioritaires. L’effet de durée augmente entre 1 h et 3 h
en mouvement. La correction cardiaque s’atténue aux extrêmes de l’effort.
Le champ `v3` teste tous les réglages disponibles ensemble. Compare-le à
`personal` (intensité seule). Un gain sur une personne ne valide pas le
modèle pour d’autres athlètes. Le test FIT ne mesure pas la qualité de la
méthode COROS par tours.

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
  35 et celle d’altitude moyenne divisée par 1 500. Ces pondérations sont empiriques.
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

Le [banc de validation public](validation-trail.md) évalue le moteur commun séparément de ces réglages personnels. Après une évolution du moteur, relance le test pour comparer les résultats.

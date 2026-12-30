# Moteur d’événements de course

Le moteur observe la compétition et les sorties solo activées à chaque seconde simulée. La simulation
calcule les effets physiques du terrain et de la météo. Les épisodes donnent
au coureur la possibilité d’adapter son effort, son équipement ou ses prises.

## Configuration

À la création d’une compétition, le champ facultatif `eventMode` est indépendant
du mode de jeu `mode`. Le sélecteur **Imprévus de course** le règle avant le départ.

| Valeur | Comportement |
| --- | --- |
| `off` ou champ absent | Simulation sans imprévus de course |
| `realiste` | Épisodes actifs et seuils de risque du mode réaliste |
| `aventure` | Épisodes actifs avec les seuils du réglage Imprévus renforcés |

Les deux modes actifs suivent la même météo et la même physiologie digestive.
Le réglage Imprévus renforcés augmente les risques de blessure légère et de crampe. La réponse
`digestDecisions` indique si la compétition propose les décisions digestives.
Les courses créées avec le premier journal météo conservent leurs règles
d’origine, même si on les rejoint avec une nouvelle version du jeu.

Exemple de requête de création, avec `start` exprimé en millisecondes Unix.

```js
const course = {
  op: "create",
  start: Date.now() + 600_000,
  mode: "strategie",
  route: "aneto",
  weather: "storm",
  eventMode: "realiste",
};
```

Le serveur renvoie le mode actif dans `eventMode`. Il génère une graine une
seule fois et la conserve dans le journal privé de la compétition. Une
inscription ou un changement de stratégie ne peut pas la remplacer.

## Journal en course

Le journal reste disponible même avec les imprévus désactivés. Sur la carte,
choisis **Priorité** pour suivre un événement, **Récents** pour en suivre
quatre ou **Historique** pour parcourir le fil complet. Une décision en
attente ou une alerte critique passe en tête des deux premières vues.
L’onglet **Journal** donne directement accès à l’historique. En compétition,
la consultation ne suspend jamais le chrono.

- **Course** réunit les événements publics de `feed`, dont le départ,
  les dépassements, les ravitaillements, les encouragements et les arrivées.
  Les spectateurs voient uniquement ce fil.
- **Moi** regroupe les événements publics qui me concernent, les actions
  réalisées et les changements de classement de `me.state.feed`, ainsi que
  mes épisodes de `me.state.raceEvents` quand les imprévus sont actifs.
- **Actions** détaille les changements d’effort, de mode d’éclairage et de
  consignes au ravito, les boissons, les aliments, l’équipement et les arrêts.
  Une prise suspendue sur consigne digestive se distingue d’une action impossible.
- **Décisions** regroupe chaque épisode, la réponse manuelle ou automatique et
  sa fin. Une alerte de frontale donne accès aux commandes tant qu’elle reste
  active. Charge faible, panne, début et fin du remplacement ont chacun leur
  entrée, même si la panne et le remplacement surviennent à la même seconde.
- **Rivaux** permet de suivre un dossard. Les positions sont échantillonnées
  toutes les 15 secondes. Les écarts ne sont connus qu’après le passage des
  deux coureurs au même point de contrôle. Un `gapS` positif indique un retard.
- **Météo** regroupe les averses, les éclaircies, les rafales et les décisions du dossard.

Après reconnexion, le client remplace sa liste par le journal du serveur.
Les anciennes courses terminées peuvent manquer d’actions privées. Si les
traces sont disponibles, le journal permet de revenir à un moment du rejeu.

En solo, ouvre l’onglet **Journal**. Les raccourcis utilisent
le contenu réel du sac et restent proposés pendant deux minutes simulées au
maximum après une alerte. Le bilan permet de retrouver les événements conservés
sur le profil de la sortie, au point de mesure disponible à partir de leur heure.

### Incidents simultanés

Les plans de compétition créés dans l’interface utilisent `manualDecisions: true`.
Une question reste ouverte pendant l’épisode, sans réponse automatique.
Les plans à consignes de secours et les sorties solo conservent le délai de
120 secondes simulées. La reconnexion ne le relance pas.

Si des incidents se chevauchent, les décisions avec une échéance passent
en premier, puis les autres dans l’ordre du journal. Les raccourcis donnent
accès aux réponses et aux commandes de frontale. Les décisions déjà prises
restent consultables dans le journal.

Dans l’état privé, `paceCapEpisode` identifie la source du plafond le plus
strict. À plafond égal, le premier épisode prévaut. La cible du joueur reste
inchangée. À l’arrêt, `stopEpisode` donne la priorité à la première demande
couvrant la seconde en cours. Un arrêt en file d’attente n’est pas encore
actif. Le bilan ne compte chaque seconde d’arrêt qu’une seule fois.

## Sortie solo

À l’étape **Départ**, choisir **Imprévus** puis **Réaliste** ou **Imprévus renforcés**. La valeur interne `aventure` reste compatible avec les replays et les courses existantes.
Le réglage par défaut est **Désactivés** pour chaque nouvelle sortie. En
mode Course, on peut aussi ouvrir **Options de course > Imprévus de course**
avant de partir ou après le départ. Les mesures commencent à l’activation.
Les consignes, le niveau de risque et le matériel restent fixés pour la sortie.

- En **Automatique**, ouvrir la décision depuis le journal ou le bouton
  d’alerte. Sans intervention, la consigne s’applique après 120 secondes
  simulées, quelle que soit la vitesse de lecture.
- Avec **Me demander**, le panneau s’ouvre quand une décision est disponible.
  Le chrono s’arrête pendant la consultation. Fermer le panneau reprend
  uniquement une sortie que le panneau a lui-même mise en pause.
- La météo de la sortie, l’état digestif, la pente et les mètres réellement
  parcourus alimentent les règles communes. Le pilotage manuel et le suivi
  d’itinéraire utilisent la même horloge. Les blessures légères reprennent
  les seuils de la compétition. La veste dépend des couches imperméables
  présentes dans le sac.
- Le plan alimentaire solo calcule les portions dues à partir de la cible
  en g/h. Suspendre les prises déduit les portions sautées de cette cible
  cumulée sans toucher au stock. L’eau reste disponible.
- Choisir une frontale du catalogue et jusqu’à trois rechanges compatibles.
  Leur masse s’ajoute à la charge de la sortie. La lampe s’allume au
  crépuscule et s’éteint à l’aube selon l’heure simulée et la position
  du massif. **Imprévus et frontale** permet aussi de régler le mode,
  d’allumer, d’éteindre ou de remplacer les piles. Sans éclairage de nuit,
  le coureur marche.

Le journal rassemble les actions habituelles et les épisodes. Le bilan
conserve les choix et les compteurs dans le champ facultatif `incidents`
de `StoredBilan`. Une sauvegarde intermédiaire marque les épisodes en cours
comme interrompus dans la copie, sans les fermer dans le moteur. Le bouton
**Voir sur le profil** sélectionne la première mesure disponible à partir de
l’heure de l’événement. Les anciennes sorties restent lisibles.

### Prévision avant le départ en solo

Avec un profil et un tracé, **Départ** simule une copie de la sortie. Changer
la frontale, les rechanges ou les consignes relance le calcul. Le sac enregistré
et le journal de la sortie restent intacts. Les imprévus désactivés conservent
la projection classique.

Avec les imprévus actifs, le moteur simule la charge portée, la lumière du
massif, les changements d’allure, les arrêts, la météo et la digestion. Le
**Déroulé simulé** conserve les ravitaillements, les alertes de stock et le
matériel requis. Les symptômes, les alertes de batterie et les décisions ne
sont révélés qu’en course. En pause, la météo indique une tendance sans heure
ni distance. Même avec **Me demander**,
la prévision suppose que tu laisses les consignes s’appliquer. Elle ne tire
aucune nouvelle blessure ni crampe. Une projection lancée en pause conserve toutefois
les épisodes déjà survenus.

La marge compare la nuit à couvrir avec toutes les piles du sac. Un changement
automatique prend 30 s sur le chrono, sans consommer de charge pendant ces
30 s. Si **Remplacer à la panne** est décoché, les rechanges restent dans le
sac pendant la simulation. Tu peux donc avoir assez de piles et voir une
durée de marche sans éclairage. Une projection interrompue ne donne aucune
marge à l’arrivée.

Pour reproduire les contrôles, lancer
`cargo test -p pyren3d-terrain --lib solo_forecast`. Les 24 comparaisons
avec la course automatique croisent trois horaires (jour, aube et nuit),
deux météos et quatre éclairages (sans frontale et trois puissances) sur un
tracé synthétique de 14 km. Elles vérifient le chrono, les réserves finales
et le journal avec une graine sans blessure. Les autres tests couvrent les
rechanges manuels, les consignes digestives, la veste et la reprise en pause.

## Comparer le plan de départ et la course

À l’arrivée, **Ton plan de départ** compare la simulation initiale aux mesures
du moteur. Le tableau est personnel. Chaque écart vaut **réalisé moins prévu**.
Un chrono négatif dans la colonne **Écart** indique donc une arrivée en avance.

- En compétition, le serveur simule la dernière préparation enregistrée à
  l’inscription ou avant le départ. Il utilise le profil commun en Stratégie
  et celui du dossard en Réaliste. Un essai sans enregistrement ne change
  rien. Le comparatif reste accessible à la reconnexion dans
  `me.state.comparison`, hors du classement public.
- En solo, la référence est la projection terminée au moment de lancer la
  sortie. Les changements d’allure et les simulations en pause ne la remplacent
  pas. Le tableau est conservé dans `analysis.comparison` du bilan sauvegardé.

Les durées sont affichées en minutes et secondes ou en heures, minutes et
secondes. Les arrêts comptent les secondes sans déplacement. Une progression
lente reste du mouvement. Les durées d’effort limité et de déplacement sans
éclairage peuvent se chevaucher. La prévision suit les consignes automatiques,
sans tirage de blessure ou de crampe. Ces mesures ne suffisent donc pas à attribuer un
retard à une décision précise.

La charge de la pile installée et le glycogène restant se comparent en points
de pourcentage. Les rechanges sont comptés à part. Les apports comprennent
le volume bu, les glucides ingérés et les portions consommées. Le détail des
gels du sac dépend des références identifiées dans le catalogue.

Seules les mesures disponibles des deux côtés apparaissent. Une préparation
sans projection complète, une sortie interrompue ou un ancien bilan sans
référence conserve son récapitulatif habituel.

### Temps par secteur

En solo, choisis **Secteurs** dans l’analyse du bilan. En compétition, le
tableau **Temps par secteur** suit directement **Ton plan de départ**.
Il compare les durées entre deux repères. **Écart** mesure le gain (−) ou le retard (+)
sur ce seul secteur. **Cumul** compare les temps de passage depuis le départ.
Par exemple, après 5 min 31 s de retard, reprendre 4 min 33 s sur le secteur
suivant ramène le retard à 58 s. Le dernier cumul correspond à l’écart final.

En compétition, les repères suivent les limites d’effort de la préparation
enregistrée, y compris si deux secteurs ont la même intensité. Sans découpage
personnel, le moteur reprend les secteurs du parcours. En solo, un repère
marque chaque kilomètre. Au-delà de 30 km, le pas augmente par kilomètres
entiers pour garder au plus 30 secteurs. L’arrivée clôt le dernier secteur,
même si sa longueur est inférieure au pas.

Le moteur enregistre la seconde du premier franchissement et la distance
en mètres dans les tableaux privés `planned.splits` et `actual.splits`
(`{ m, at }`). Les arrêts comptent dans le secteur en cours. Un arrêt après
le franchissement fait donc partie du secteur suivant. Le dernier passage
utilise le chrono d’arrivée, même si la distance affichée est arrondie.

Le détail nécessite au moins deux secteurs identiques des deux côtés.
Un changement de parcours en solo, un repère sauté lors d’un détour manuel
ou un ancien bilan sans passages laisse le bilan global disponible.

### Relire le journal d’un secteur

Sous les temps du secteur, **Journal** ouvre une fenêtre consacrée à ce
secteur. **Fermer** ou **Échap** te ramène à la même ligne du tableau.
Seuls les événements du secteur choisi sont chargés dans la fenêtre pour
garder le tableau facile à parcourir sur les longues sorties. Tu y retrouves
les actions, les alertes, les décisions et les faits de course qui te concernent
dans l’ordre du chrono. Une alerte et sa réponse automatique peuvent partager
la même seconde. Le journal affiche alors l’alerte en premier. Un épisode
déjà en cours à l’entrée du secteur est rappelé avec son heure de début
si sa durée est connue. Il ne compte pas comme un nouvel événement.

- En compétition, **Revoir ce moment** positionne le rejeu à la seconde
  de l’événement quand les traces sont disponibles. Les faits publics qui
  concernent uniquement d’autres dossards restent dans le journal général.
- En solo, **Voir sur le profil** sélectionne la première mesure sauvegardée
  à partir de cette seconde. Le profil peut donc indiquer une heure légèrement
  plus tardive que le journal.

Le regroupement utilise les temps de passage réels, arrêts compris. Une
action à la seconde du passage ouvre le secteur suivant. Le point haut et
les écarts déjà connus à un point de contrôle clôturent le secteur précédent.
Si un rival passe plus tard, l’écart apparaît au moment où il devient connu.
Les événements à la seconde d’arrivée restent dans le dernier secteur.
Les informations reçues après l’arrivée restent dans le journal général.

Ce rapprochement utilise uniquement les entrées conservées dans le bilan
ou reçues pour ce dossard. Il ne reconstitue pas les événements manquants
et ne chiffre pas le temps perdu à cause d’une décision.

## Bilan personnel en compétition

Le bilan réunit les choix du dossard et leurs conséquences observées. Le moteur
reconstruit les compteurs privés de `me.state.impact` au rejeu des commandes.
Les anciennes arrivées sans ces compteurs conservent leurs récapitulatifs.

| Champ | Mesure en secondes simulées |
| --- | --- |
| `stoppedS` | Immobilité tous motifs confondus, ravitaillement inclus |
| `cappedS` | Temps en mouvement où un imprévu abaisse effectivement la cible d’effort |
| `unlitS` | Temps en mouvement dans l’obscurité sans éclairage, même si la frontale est éteinte volontairement |
| `episodes[id]` | Détail par épisode, absent si aucun compteur ne progresse |

Dans le détail, `pendingS` isole la limitation avant réponse à une blessure ou à une crampe.
Le total `cappedS` additionne les `pendingS` et les `cappedS` des épisodes.
Le plafond le plus strict prime, puis le plus ancien en cas d’égalité.
Les arrêts simultanés sont attribués à la première demande active. Un arrêt
interrompu compte jusqu’à la dernière seconde effectivement simulée.
Seules les secondes de nuit avec une frontale demandée mais indisponible
sont attribuées à une panne. Le déplacement sans éclairage peut coïncider
avec un effort limité. Ces durées ne permettent pas de déduire une perte
de temps à l’arrivée.

## Journal du dossard

Chaque participant retrouve ses propres épisodes dans `me.state.raceEvents`.
Une liste vide signifie qu’aucun épisode n’a encore eu lieu. Le champ est
absent lorsque le moteur est désactivé. Les spectateurs ne reçoivent ni cette
liste ni la graine.

| Champ | Sens |
| --- | --- |
| `truncated` | Vrai si la fin de course a fermé un épisode encore actif |
| `id` | Numéro de l’épisode dans le journal du dossard, à partir de 1 |
| `kind` | Type de l’épisode, `precipitation`, `clearing`, `storm`, `digestion`, `blister`, `fall`, `cramp` ou `headlamp` |
| `start.at`, `start.m` | Seconde depuis le départ et distance en mètres au début |
| `end.at`, `end.m` | Fin de l’exposition ou de la course, absente tant que l’épisode est actif |

La pluie peut commencer en même temps pour deux dossards à des distances
différentes. Les actions planifiées par kilomètre restent dans `plan.timeline.events`.
Le journal personnel est reconstruit avec les commandes lors d’une reprise,
puis conservé dans l’état final quand le serveur retire les commandes.

## Réagir à la météo

Les nouvelles compétitions avec imprévus actifs et météo évolutive renvoient
`weatherDecisions: true`. **Averse orageuse** (`storm`) garde son horaire.
**Averse à horaire variable** (`variable`) décale toute la série météo de
0 à 30 min selon la graine de course. La pluie commence alors entre la 17e et
la 47e minute environ. Le briefing, les dossards et le rejeu partagent le même
décalage. Les scénarios secs et les anciennes courses gardent leurs règles.

En course, les décisions météo sont indépendantes. Les anciens plans
à consignes automatiques utilisent `plan.weatherPolicy`. Par défaut,
`continue` conserve le plan et la tenue. Les sorties solo avec imprévus ont
les mêmes choix dans **Consignes automatiques**. En solo, la consigne initiale
pour les rafales est de ralentir.

| Consigne | Déclencheur | Autres réponses |
| --- | --- | --- |
| `rain` | Début des précipitations | `slow` plafonne l’effort à 60 % jusqu’à l’éclaircie. `jacket` enfile la veste imperméable du sac. |
| `clearing` | Fin des précipitations avec imperméable porté | `continue` garde la veste. `remove` la range dans le sac. |
| `gust` | Rafales à partir de 30 km/h | `slow` plafonne l’effort à 50 % jusqu’au retour sous 26 km/h. `rest` arrête le coureur 120 s pendant que le chrono et la météo avancent. |

Un coupe-vent peut être mis ou retiré manuellement, y compris sous la pluie.
Seul un imperméable permet de choisir « Enfiler la veste » sous la pluie. La veste du
sac générique est imperméable. Le serveur vérifie la référence du catalogue.

Une éclaircie propose un choix une seule fois, même si le coureur avait déjà
mis sa veste avant l’averse. Si la pluie reprend ou que la veste a été retirée,
la question expire. Chaque changement effectif coûte 30 s et attend la fin
d’un arrêt en cours. Un changement météo en attente est annulé si la situation
s’inverse. En solo, la gestion automatique des couches laisse la priorité à
l’imperméable choisi pendant la pluie, puis respecte le délai habituel de cinq
minutes après la décision avant de proposer un autre changement.
Si plusieurs plafonds se chevauchent, y compris en cas de nausées, le plus bas
s’applique. Le coureur retrouve ensuite sa dernière cible d’effort.

Pour `precipitation`, `clearing` ou `storm`, répondre tant que l’épisode est actif.
Envoyer `action: "weather"` avec `episode`, `choice` et la révision courante.
Si une échéance `weather.deadline` existe, le moteur y applique `weather.fallback` si l’épisode est
toujours actif et sans réponse, y compris hors connexion. Le journal privé
conserve `weather.decision` avec `at`, `choice` et `automatic`. Pour les rafales,
`weather.peakGustKmh` indique le maximum observé pendant l’épisode.

Les compétitions créées avec `shellDecisions: true` enregistrent la consigne
`clearing` dans le plan. Les anciennes gardent leurs règles de sélection de
veste et de chaleur sans ajouter d’épisode ni décaler les identifiants du rejeu.

### Effet thermique et comparaison des stratégies

Dans une sortie solo avec imprévus ou une compétition avec cette nouvelle
consigne, la pluie fraîche atténue la surchauffe sous l’imperméable. La
correction de jeu réduit l’excès d’isolation de 0 à 0,10 clo, sans changer
l’isolation contre le froid, le vent ni le séchage des sous-couches.
Elle croît linéairement de 0,1 à 1,6 mm/h de précipitations et diminue
linéairement de 10 à 20 °C. Elle est nulle au sec ou à partir de 20 °C.
Il s’agit d’une hypothèse d’équilibrage, sans mesure fabricant.

Après `cargo build --locked --release --bin aneto`, exécuter
`node scripts/validation/race-weather.mjs`. Le script compare les sept
vestes sur l’Aneto et Paderna, au froid, au chaud et sous une averse avec
rafales. La colonne `packed` donne le chrono en secondes avec la veste dans
le sac. Les colonnes de stratégie indiquent l’écart en secondes, arrêts compris.
Pour reproduire la référence, compiler aussi `bash scripts/build-aneto-171.sh`
puis ajouter `--legacy-thermal` à la commande Node. Les deux séries utilisent
la même règle de marche. Les nouvelles compétitions enregistrent le moteur
180 dans `room.simulation`. Les anciennes conservent leur version.

- `manual` enfile la couche à la première seconde au sec ou à la seconde
  1 115 pour les coupe-vent sous la pluie.
- `legacy` et `keep` enfilent l’imperméable à la première décision automatique
  et le gardent. La colonne `legacy` désactive la consigne d’éclaircie et
  le refroidissement de la veste sous la pluie. Ce choix est indépendant
  de la version du modèle thermique.
- `remove` le range à l’échéance de l’éclaircie et le reprend à l’averse suivante.
- `gusts` attend la fin du délai de réponse aux rafales pour enfiler la veste
  et la range à l’éclaircie. Sur Paderna, l’arrivée précède celle-ci.
- `delay` mesure l’attente supplémentaire pour une action manuelle
  (`manual` ou `gusts`) quand le coureur est déjà occupé. Sur l’Aneto,
  la Kiprun pluie peut être enfilée dès l’échéance à 6 008 s avec les deux moteurs.

Les 102 simulations utilisent la graine 2, le mode Réaliste et une cible de
62 % en montée et 68 % en descente. Elles comparent des stratégies de jeu
à équipement identique dans chaque série. Elles ne permettent pas de prédire
une perte de temps pour un autre parcours ou un autre coureur.

Pour la Kiprun Run 900 pluie homme sous l’averse orageuse, on obtient les
écarts suivants par rapport à la même veste laissée dans le sac.

| Parcours et modèle | Sans éclaircie | Garder | Retirer à l’éclaircie | Attendre les rafales puis retirer à l’éclaircie |
| --- | ---: | ---: | ---: | ---: |
| Aneto avant | +1 656 s | +1 022 s | +899 s | +51 s |
| Aneto après | +1 696 s | +1 055 s | +933 s | +61 s |
| Paderna avant | +657 s | +469 s | +469 s | +13 s |
| Paderna après | +659 s | +470 s | +470 s | +13 s |

Les références avec la veste dans le sac passent de 16 265 à 16 239 s
sur l’Aneto et de 9 421 à 9 426 s sur Paderna. Par temps sec, le coupe-vent
Houdini porté dès la première seconde fait gagner 237 s dans le froid sur
l’Aneto (309 s avant), mais coûte 57 s sur Paderna (80 s avant). Dans la
chaleur, il coûte respectivement 952 et 341 s (889 et 323 s avant).
Le profil et la durée du parcours changent donc le résultat.

## Réagir aux troubles digestifs

Le premier état de nausée ou de vomissement ouvre un épisode. Un simple
ballonnement ne le déclenche pas. Pendant la récupération et tant que
`Nutrition::hold_food()` est vrai, le moteur conserve le même épisode.
Il se termine quand la gêne repasse sous ce seuil ou quand la course se
termine. La physiologie calcule déjà la gêne et les pertes éventuelles.
Le moteur d’événements ne les applique jamais une seconde fois.

Les anciens plans à consigne automatique utilisent `plan.digestPolicy`
avec `slow` par défaut. Les choix sont disponibles en course.

| Choix | Effet dans la simulation |
| --- | --- |
| `slow` | Limite l’effort à 55 % sans relever une cible inférieure. Les changements de secteur et d’effort continuent de mettre à jour la cible. La limite disparaît à la fin de l’épisode. |
| `hold` | Ignore les aliments et les préparations de poudre programmés, y compris la banane du ravito. Les stocks du sac restent disponibles. Les boissons et les prises manuelles restent possibles. Aucune prise ignorée n’est rattrapée automatiquement. |
| `rest` | Ajoute 300 secondes d’arrêt, avec poursuite du métabolisme et du chrono. Cet arrêt est indépendant de la durée du trouble. |
| `continue` | Conserve le plan en cours. |

Le serveur accepte une réponse pour le dossard connecté, avec la révision
courante, tant que l’épisode est actif et avant `digestion.deadline` si
cette échéance existe. Exemple de commande pour maintenir le plan.

```js
const response = {
  op: "act",
  id: race.id,
  revision: race.me.revision,
  action: "digestion",
  episode: event.id,
  choice: "continue",
};
```

Si le problème disparaît avant la réponse, le panneau se ferme. Avec une
consigne automatique, à l’échéance, le moteur applique une seule fois la consigne `digestion.fallback`,
même lors d’un rejeu après déconnexion. Une réponse manuelle reçue à cette
seconde est déjà trop tardive. Le journal conserve la réponse
`digestion.decision` avec `at`, `choice` et `automatic`, la présence d’un
vomissement dans `vomited` et le nombre de prises ignorées dans `skipped`.
La cible `pace` reste modifiable pendant le plafonnement `paceCap`.

En mode Essentiel ou Immersif, une notification générique peut signaler une
décision en attente. Elle ouvre le panneau correspondant sans faire de choix.
Le bilan des épisodes reste réservé au titulaire du dossard.

## Gérer la frontale

Les nouvelles compétitions avec imprévus activés renvoient `lighting: true`.
Sans ce champ, la frontale classique de 90 g conserve son autonomie illimitée.
Les références Crêtes du
[catalogue de compétition](../crates/pyren3d-viewer/race-catalog.js) sont
fictives. Leurs valeurs servent uniquement au jeu.

| Frontale chargée | Éco | Standard | Puissant | Rechange compatible |
| --- | ---: | ---: | ---: | --- |
| Compacte, 90 g | 12 h | 4 h | 1 h | Jeu de 3 piles AAA, 36 g |
| Endurance, 125 g | 24 h | 8 h | 2 h | Batterie Endurance, 55 g |

Le sac contient une seule frontale et jusqu’à trois rechanges compatibles.
La première charge est incluse. Le coureur garde le poids des piles usagées.
Le serveur conserve les caractéristiques du modèle dans `me.plan.light`
à l’inscription ou à la dernière modification du sac. Le plan du joueur
indique `lampMode` (0, 1 par défaut, 2) et `autoSwap` (désactivé par défaut).
Le serveur déduit la masse, les autonomies et le stock des références du sac.

La frontale démarre éteinte. Les consignes `lampOn` et `lampOff` ou l’action
`lamp` commandent l’interrupteur. Chaque seconde allumée consomme de la charge,
y compris le jour et pendant un arrêt. Une seconde en Standard consomme trois
secondes d’Éco, une seconde en Puissant en consomme douze. L’action
`lampMode` choisit le mode par `value` sans remettre la charge à zéro.

De 20 h à 7 h, heure des Pyrénées, la vitesse maximale vaut 1,8 m/s en Éco
et 3 m/s en Standard. Puissant conserve la vitesse que permet le terrain.
Sans lumière, le coureur marche à 1,5 m/s au maximum. Les restrictions plus
sévères du terrain restent prioritaires. Le jour, le mode ne limite pas la vitesse.

Le dossard affiche `me.state.headlamp` avec `percent`, `remainingS` au mode
courant, `mode`, `spares`, `auto` et `swappingS`. À 20 % de charge restante,
un épisode privé `headlamp` s’ouvre. L’action `swapBattery` consomme un
rechange et immobilise le coureur 30 s. La charge résiduelle est perdue.
À zéro, l’éclairage s’éteint. Avec `autoSwap` et un rechange, le remplacement
démarre aussi hors connexion. Après les 30 s, le mode reste sélectionné et
l’éclairage reprend si l’interrupteur est resté allumé.

Le détail de l’épisode contient `emptyAt` en cas de panne, puis `swapAt`
et `automatic` si un remplacement commence. Ces temps sont en secondes
depuis le départ. L’épisode se termine à la reprise ou à la fin de course.

## Réagir à une crampe musculaire

Une crampe peut survenir en solo et dans les nouvelles compétitions avec
imprévus (`crampDecisions: true`). Une ancienne compétition conserve son
déroulement. Avant le départ, les simulations ne tirent aucune crampe.
Seul le coureur concerné voit le détail de l’épisode.

Le moteur fait un tirage par seconde de déplacement à partir de 20 minutes
de course et de 3 km parcourus. Le risque dépend des mètres parcourus, de
la fatigue des jambes, de la pente en montée comme en descente, de l’effort
et de l’endurance du profil. Le réglage renforcé multiplie le risque par trois.
Une crampe est indépendante du quota de chutes et d’ampoules.

Les nouvelles courses enregistrent les paramètres `crampRules` à la création.
En attendant une réponse, la cible est limitée à 40 %. En compétition manuelle,
la gêne disparaît après 5 minutes sans intervention. Aucune réponse n’est
inventée. Une récidive reste possible avec le même risque qu’en continuant.
En solo et avec les anciens clients à consigne automatique, la consigne
s’applique après 120 secondes simulées. Par défaut, le coureur ralentit.

| Choix | Effet à partir de la réponse | Facteur de risque pour la récidive |
| --- | --- | --- |
| Ralentir (`slow`) | Effort limité à 45 % pendant 2 min 30 s | × 2 |
| Marcher (`walk`) | Marche uniquement pendant 1 min 30 s, au plus 2 m/s | × 1 |
| S’arrêter (`rest`) | Arrêt de 45 s, chrono en marche | × 0,5 |
| Continuer (`continue`) | Effort limité à 50 % pendant 5 min | × 8 |

Chaque plafond respecte les limites plus strictes déjà en vigueur. La dernière
cible d’effort est conservée. Après récupération, le moteur attend 10 minutes
avant qu’une seule récidive soit possible. Ces valeurs servent à équilibrer le jeu.
Les compétitions créées sous #136 sans `crampRules` conservent les valeurs
initiales (attente à 55 % sans fin spontanée, ralentissement de 4 min, arrêt de
60 s et poursuite à 65 % pendant 6 min).

En compétition, la commande `act` utilise `action: "cramp"`, `episode` et
`choice`. Le journal personnel conserve le début, la réponse et la fin. Le
bilan sépare les secondes réellement limitées avant et après le choix des
secondes d’arrêt. Les secteurs traversés permettent de retrouver l’épisode
sans lui attribuer tout l’écart au plan.

Pour vérifier l’équilibrage, lancer `node scripts/validation/race-events.mjs --cramps`
après `cargo build --release --bin aneto`. Le test compare les mêmes 120 graines
dans chaque mode, de jour par temps froid, sur l’Aneto à 55/55, 62/68 et 75/85 %
et sur Paderna à 62/68 %. Il rejoue chaque choix une seconde après la crampe,
puis à nouveau en cas de récidive. Le chrono sans intervention est comparé à
la meilleure des quatre réponses, égalités comprises.

Sur ces 960 courses et 229 premières crampes, « Continuer » obtient seul le
meilleur chrono 57 fois contre 154 avant ce réglage. Marcher arrive en tête
77 fois, ralentir 66 fois et s’arrêter 17 fois. Il reste 12 égalités. À 55 %
sur l’Aneto, sans intervention, une course sur 38 égale ou bat la meilleure
réponse. Sur l’ensemble des quatre configurations, ce cas survient 15 fois.
Ces résultats dépendent du parcours, du profil et de la météo.

## Réagir à une blessure légère

Avec les imprévus activés, les nouvelles compétitions renvoient
`injuryDecisions: true`. Chaque dossard peut connaître au maximum une blessure
par course. Les anciennes compétitions conservent leurs réglages.

Le moteur fait un tirage par seconde de déplacement. Il utilise la distance
parcourue pendant cette seconde, la graine de course, le dossard et le type
d’incident. S’arrêter ne crée aucun risque supplémentaire. Voici les
coefficients de jeu retenus pour cette version.

- **Chute légère** (`fall`) en descente à partir de 8 % de pente. Le risque
  de base vaut 1 sur 250 000 par mètre. Il double de nuit sans éclairage.
  Le moteur tient compte de la cible d’effort après application des autres
  plafonds. Le facteur vaut 0,75 à 50 % ou moins, 1 à 65 % et 1,25 à 80 %
  ou plus. Entre ces valeurs il varie linéairement.
- **Ampoule au pied** (`blister`) à partir du km 3. Le risque de base vaut
  1 sur 350 000 par mètre.
- La pluie multiplie les deux risques par 1,5. La fatigue des jambes applique
  un facteur de 1 à 2. Le réglage renforcé multiplie les probabilités par 3. La chute
  est évaluée en premier si les deux incidents sont possibles.

L’effort est plafonné à 60 % en attendant la réponse. Pour les anciens
plans à consigne automatique, `plan.injuryPolicy` fixe la consigne pour une chute et
`plan.blisterPolicy` celle pour une ampoule. Le choix initial est `slow`.
Si le client omet `blisterPolicy`, la consigne de chute vaut aussi pour les ampoules.
À `injury.deadline`, le serveur applique la consigne en l’absence de réponse,
y compris hors connexion.

| Choix | Chute légère | Ampoule |
| --- | --- | --- |
| `slow` | 42 % maximum pendant 6 min | 45 % maximum pendant 4 min |
| `steady` | 52 % maximum pendant 18 min | 51 % maximum pendant 12 min |
| `rest` | Arrêt de 50 s | Arrêt de 30 s |

Le serveur enregistre les réglages `injuryRules` à la création de la course.
Les options de la blessure figurent dans `injury.options` pour le direct, le journal et le bilan.
Les compétitions créées sous #110 sans ces réglages gardent le facteur
renforcé de 4, un risque indépendant de la cible d’effort et les anciens choix
(45 % pendant 8 min, 60 % pendant 25 min ou arrêt de 2 min).

Seul le titulaire du dossard peut envoyer `action: "injury"` avec `episode`,
`choice` et la révision courante. Une seule réponse est acceptée par épisode actif, avant
l’échéance éventuelle. Le journal privé conserve la consigne de secours si
elle existe et la réponse dans
`injury.decision` avec `at`, `choice`, `automatic` et `until` (fin prévue en
secondes depuis le départ). Le chrono avance pendant les arrêts. Le plus
bas des plafonds actifs prévaut et la cible du joueur reste modifiable.
Une fin de course clôt l’épisode même si le délai n’est pas écoulé.

### Vérifier l’équilibrage

Après avoir compilé `aneto` avec `cargo build --release --bin aneto`, lancer
`node scripts/validation/race-events.mjs` depuis la racine du dépôt.
Le [script](../scripts/validation/race-events.mjs) exécute les anciennes
et les nouvelles règles avec les mêmes graines de 1 à 120. Il utilise
le dossard 1, deux flasques, six gels, une veste dans le sac, sans bâtons
ni frontale, avec plein au ravitaillement et maintien du plan sous la pluie
et les rafales. Pour chaque blessure, il rejoue les trois choix une seconde
après le début de l’épisode et compare les chronos à l’arrivée.

Sur l’Aneto de nuit avec averse en Aventure, les trois profils d’effort
(montée/descente de 55/55, 62/68 et 75/85 %) donnent 149 blessures avant
réglage et 121 après. Pour isoler l’effet des réponses, les colonnes
`pairedLegacy` et `pairedCurrent` retiennent les 109 incidents communs
à graine, profil, type, seconde et mètre identiques.

| Meilleur chrono parmi les trois choix | Avant | Après |
| --- | ---: | ---: |
| Ralentissement court | 23 | 24 |
| Ralentissement prolongé | 80 | 52 |
| Arrêt | 0 | 25 |
| Égalité en tête | 6 | 8 |

Avec le profil 62/68, le nombre de dossards touchés sur 120 évolue ainsi.

| Scénario | Réaliste avant / après | Imprévus renforcés avant / après |
| --- | ---: | ---: |
| Aneto, averse, nuit | 8 / 10 | 49 / 42 |
| Aneto, averse, jour | 8 / 8 | 32 / 25 |
| Paderna, beau froid, jour | 8 / 8 | 43 / 31 |

Ces chiffres décrivent ces scénarios de jeu uniquement. Un coureur déjà
sous le plafond proposé peut conserver sa cible. L’arrêt est donc surtout
intéressant quand la cible est élevée et que la distance restante permet
de profiter du retour à cette cible.

## Ajouter une règle

Dans [race_events](../crates/pyren3d-terrain/src/race_events/mod.rs), garder
les identifiants numériques des types stables. Appeler `observe` avec l’état
de la condition à chaque seconde, y compris lorsqu’elle disparaît. Le délai
avant un nouvel épisode du même type commence à sa clôture.

Utiliser `check_risk` seulement pour les incidents qui nécessitent un tirage.
Les probabilités sont données par seconde pour chacun des deux modes. Le
tirage dépend de la graine de course, du type et de la seconde simulée. Une
règle individuelle inclut aussi le numéro de dossard. Ni la fréquence de
lecture, ni l’ajout d’un tirage pour une autre règle ne décalent la séquence.

## Vérification locale

```sh
cargo test -p pyren3d-terrain --lib race_events
cargo build --release --bin aneto
node --test server/*.test.mjs crates/pyren3d-viewer/*.test.mjs
```

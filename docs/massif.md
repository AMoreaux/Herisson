# Explorer la Maladeta au sol

[Le prototype autonome](../tools/massif/) couvre le rectangle de la carte, de
0,50 à 0,73° E et de 42,57 à 42,75° N, soit environ 377 km². Il utilise
Three.js et WebGL 2. Il fonctionne séparément du jeu Rust et des prototypes
de La Renclusa. Standard, Ultra et Cinématique règlent la qualité du rendu réaliste.

## Jouer dans le moteur WebGPU

Le jeu principal intègre les données de ce prototype dans **Réglages > Style visuel > Réaliste**.
Il utilise son propre moteur, ses sentiers, sa météo et son éclairage. Il n’ouvre pas la page
Three.js. Sur le site et avec une compilation standard, les 23 dalles publiques de
La Besurta à La Renclusa sont livrées dans `assets/renclusa/`. Elles sont chargées
à la demande en Réaliste, hors du téléchargement hors ligne initial. Elles couvrent
le tracé public et ses abords. Ailleurs, le jeu utilise le relief régional.
[Ouvrir le point pilote sur le site](https://pyrenees-3d.vercel.app/?vue=sol&qualite=high&style=realiste&detail=cinema&meteo=chaud&sun=matin#cam=0.65317557,42.67443683,1952.1,171,0).

Pour étendre la couverture en local avec les données préparées ci-dessous,
lancer le serveur Python
sur le port 8142 puis, dans un autre terminal depuis la racine du même worktree, lancer le jeu.

```sh
cd crates/pyren3d-viewer
HERISSON_LIDAR=1 trunk serve --release --address 127.0.0.1 --port 8143 \
  --proxy-backend http://127.0.0.1:8142/hd/ --proxy-rewrite /hd/
```

[Rejoindre le point pilote à 1 380 m de La Besurta](http://127.0.0.1:8143/?paysage&vue=sol&qualite=high&style=realiste&detail=cinema&meteo=chaud&sun=matin#cam=0.65317557,42.67443683,1952.1,171,0).
Le lien demande une vue au sol au point 0,65317557° E, 42,67443683° N,
cap 171°, regard à l’horizontale. La dernière valeur de `#cam` règle l’inclinaison
en degrés en vue au sol. L’œil suit le relief de marche. Les paramètres du lien s’appliquent
à l’ouverture sans modifier les préférences enregistrées. On peut aussi entrer
par [l’accueil du jeu](http://127.0.0.1:8143/) et choisir le style dans les réglages.

Le réglage **Au sol** est indépendant des cinq niveaux de qualité générale.
Il détermine le rayon de raffinement, l’espacement visé des sommets et le plafond
de blocs additionnels. Le budget partagé de la végétation reste prioritaire.

| Au sol | Rayon | Espacement cible | Blocs au maximum |
| --- | ---: | ---: | ---: |
| Standard | 18 m | 75 cm | 650 |
| Ultra | 28 m | 50 cm | 2 100 |
| Cinématique | 36 m | 25 cm | 4 800 |

En Cinématique, les conifères du premier plan reprennent la forme des branches du
prototype. Les touffes ont 22 brins courbés et cinq épis. Un gravier plus fin se
concentre sur le passage, les gros blocs restent sur les bords. La position des
arbres et l’éclairage restent ceux du jeu. Les ombres des houppiers sont estimées.
Le rendu peut donc différer du prototype Three.js. Le régulateur réduit la portée
des détails proches en cas de ralentissement. Le détail de l’herbe nécessite que
la végétation soit activée et que la qualité générale soit au-dessus du minimum.

Pour comparer les trois niveaux, garder la même caméra et changer uniquement
**Au sol**. Dans `pyren3dVegetationInfo()`, `instances.grass` compte les touffes et
`instances.pebbles` les petits cailloux inclus dans `instances.blocks`. Ce sont les
instances envoyées au GPU. Certaines sont hors champ ou occultées. Se reporter
au [guide de végétation](vegetation.md#rendering) pour les limites du rendu.

Le service renvoie un carré de 256 m avec une mesure tous les 50 cm, du nord au sud.
Une requête `/hd/3072/-1664?v=2` correspond au point pilote. Le jeu inverse le signe
de la coordonnée nord pour les requêtes. Les altitudes occupent 513 × 513 entiers
non signés de 16 bits en décimètres, octet faible en premier. Viennent ensuite
513 × 513 octets de provenance et de couverture du sol. Le jeu limite les requêtes
à deux en vol et conserve quatre fenêtres. Il renouvelle au plus un maillage par image.

Le jeu ajoute les variations locales de hauteur par rapport aux voisins à 1,5 m,
bornées entre −26 cm et +35 cm pour respecter la topographie jouable. Il conserve
les triangles spéciaux du pas de Mahomet, les jupes et les bords non partagés.
Les gros blocs restent à l’écart du centre des sentiers. Un réglage graphique
ne doit changer ni difficulté, ni appuis simulés, ni dénivelé. Pour les seuls
contacts visuels, `App::rendered_surface(x, z)` renvoie une hauteur et une normale
en coordonnées du jeu (est, haut, nord). À défaut de maillage raffiné, il utilise
la surface affichée puis le terrain régional. Les pierres décoratives sont exclues.

La variable de compilation `HERISSON_LIDAR=1` remplace les fichiers statiques
par les requêtes vers le service local. Si une dalle est absente, indisponible
ou incomplète, le relief régional reste affiché. Les lacunes ont le code source
zéro et ne produisent aucune correction. Le paquet
du jeu ne contient ni LAZ ni GeoTIFF. Dans la console, `pyren3dReliefInfo()`
expose la source `lidar`, le nombre de triangles supplémentaires `lidarTriangles`
et les pierres ajoutées `lidarStones`. Vérifier le retour à zéro après passage
à Illustré ou Diorama et l’absence de nouvelles requêtes HD dans ces styles.

## Essayer la carte autonome

Une fois les données préparées, lancer le serveur depuis la racine du worktree avec
l’environnement Python actif.

```sh
python tools/massif/server.py
```

- [Ouvrir la carte](http://127.0.0.1:8142/?map=1), choisir un repère ou toucher le terrain.
  La molette, les boutons de zoom et le glisser permettent de préciser la sélection.
  Le point bleu indique la position initiale, le vert la destination.
- **Explorer ici** démarre en marche libre. Faire glisser le paysage pour changer
  de direction, utiliser les flèches haut et bas ou le bouton de marche. Les vitesses
  disponibles sont 1×, 3× et 8×. **Rejoindre un sentier** cherche une ligne à moins de 200 m.
- **Sentier** sur la carte rejoint le tracé le plus proche à moins de 150 m.
  Le profil est calculé sur le relief simplifié. Une ligne s’arrête à son extrémité,
  sans calcul d’itinéraire aux bifurcations. Le parcours
  [La Besurta → La Renclusa](http://127.0.0.1:8142/?mode=cinema&m=1380)
  réunit cinq lignes. Il s’arrête près du refuge.
- Les touches 1, 2 et 3 changent la qualité. **C** compare deux rendus pour la
  même caméra. Échap quitte la comparaison. L’URL conserve la position à la pause.
  Le mode par défaut est Standard sur petit écran et Ultra à partir de 700 pixels.

## Comment les données arrivent

Le navigateur reçoit au départ un relief sur une grille de 25 m, une mosaïque
aérienne au zoom 14 et les tracés. Cela représente environ 11 Mo avant compression
HTTP, hors moteur. Le serveur lit les données fines par fenêtre et les convertit
en grilles d’altitudes en décimètres. Les fichiers LAZ restent hors du navigateur.

| Zone | Données chargées | Renouvellement |
| --- | --- | --- |
| 2 km de côté | Grille régionale de 5 m | Centre arrondi à 100 m |
| 256 m de côté | Grille à 50 cm, origine de l’altitude et occupation du sol | Centre arrondi à 128 m |
| Autour du regard | Mosaïque de 3 × 3 orthophotos au zoom 17 | Changement de tuile centrale |
| 72 m de côté | Relief rapproché, végétation et blocs instanciés | Déplacement de plus de 8 m ou arrivée de données |

Les zones se recouvrent pour raccorder les niveaux de détail. Le client conserve
les cinq dernières grilles de chaque niveau et trois mosaïques proches. Il annule
les requêtes obsolètes et ignore les décodages tardifs. Le serveur conserve sur
disque les photos et les fenêtres IGN France déjà consultées. Une photo indisponible
peut être remplacée par un extrait de son niveau parent. Le relief régional reste
utilisable si le réseau ou une mesure manque. Une première visite en France
demande une connexion pour le terrain fin.

L’indication près de l’altitude correspond à la source à la position courante.
La priorité va au MDT50cm espagnol, puis aux retours sol PNOA, au modèle catalan
et au modèle IGN France. Les lacunes sont raccordées au relief régional sur 11 m.
Au droit d’un bâtiment, par exemple, les retours sol peuvent manquer.
La maille de rendu de 25 cm ou 12,5 cm est interpolée. Les reliefs locaux et
les photos suggèrent les blocs. Leur position exacte, leur volume, les petites
pierres et la végétation restent simulés. Les polygones d’eau et de glacier
OpenStreetMap excluent les objets dispersés. Les refuges sont des repères.
Il n’y a ni collision ni garantie de praticabilité. Ne pas utiliser pour naviguer.

## Reconstituer le jeu de données

Avec Node 24, Python 3 et les [tuiles du massif](../README.md#generate-the-maladeta-tiles)
incluant [MDT05 niveau 6](mdt05.md), exécuter depuis la racine du worktree secondaire.

```sh
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix tools/massif
python3 -m venv /tmp/herisson-massif-venv
. /tmp/herisson-massif-venv/bin/activate
python -m pip install -r tools/massif/requirements.txt
python tools/massif/prepare.py
```

La préparation produit les fichiers de base dans `tools/massif/data/`, interroge
le catalogue IGN France et crée `data/hd/` à la racine. Pour le détail espagnol,
ajouter les sources souhaitées avant de lancer le serveur.

1. Copier dans `data/hd/` les GeoTIFF [MDT50cm](https://centrodedescargas.cnig.es/CentroDescargas/modelo-digital-terreno-mdt50cm)
   des feuilles 0148 et 0180 qui intersectent la carte, en ETRS89 UTM 31N, EPSG 25831.
2. Pour compléter les zones vides avec [PNOA 3e couverture](https://centrodedescargas.cnig.es/CentroDescargas/lidar-tercera-cobertura),
   passer les chemins des LAZ de 1 km dans la même projection en arguments de
   `python tools/massif/prepare.py`. Seuls les points de classe 2 alimentent le terrain.
   Le corridor initial utilise les dalles 306-4729, 307-4729, 307-4728 et 307-4727.
3. Exécuter `python tools/massif/catalonia.py` pour compléter l’est avec le
   [modèle de terrain catalan](https://www.icgc.cat/ca/Geoinformacio-i-mapes/Dades-i-productes/Elevacions/Elevacions-territorial/Models-delevacions).
   Les requêtes HTTP partielles lisent uniquement les fenêtres utiles dans le GeoTIFF.
4. Redémarrer le serveur après remplacement de données et recharger la page sans cache.
   Les données et dépendances sont locales et ignorées par Git. Prévoir plusieurs Go.

Le jeu local testé comprend 35 MDT50cm, 33 grilles dérivées des LAZ et 94 extraits
ICGC. Le contrôle par pas de 100 m donne 30 370 points sur 37 800 en haute résolution
locale, 7 050 autres dans les emprises du catalogue français et 380 sans ces sources,
surtout au sud-est. Cette estimation ne vérifie pas chaque pixel ni la disponibilité
du service distant. Les contrôles hors ligne ci-dessous doivent être lancés après
préparation pour inclure les tests sur données réelles.

```sh
node --test tools/massif/*.test.mjs
(cd tools/massif && python -m unittest test_massif)
python tools/massif/audit_terrain.py
```

## Actualiser les dalles du site

Une fois les données locales préparées, exécuter depuis la racine
`python tools/massif/export_renclusa.py /tmp/renclusa-export` en choisissant un
dossier neuf. L’export utilise uniquement la première ligne publique du réseau
OSM et une marge de 11 m pour la sélection des fenêtres. Vérifier la provenance
et le nombre de dalles, puis remplacer ensemble les binaires et `tiles.txt` dans
`crates/pyren3d-viewer/assets/renclusa/`. La compilation inclut l’index dans le
moteur. Le paquet de production contrôle les tailles et empreintes des fichiers.
La dalle `3072_-1664.bin` contient le point pilote. Les données de la carte
autonome et les sources brutes restent locales.

## Crédits

Obra derivada de LiDAR-PNOA-cob3 2022-2025 CC-BY 4.0 scne.es, MDT50cm,
MDT05 y ortofotos PNOA © Instituto Geográfico Nacional / CNIG.
Modèle de terrain LiDAR de Catalogne 2021-2023 © Institut Cartogràfic i Geològic
de Catalunya, CC BY 4.0, extraits reprojetés et interpolés. LiDAR HD et BD ORTHO
© IGN France, Licence Ouverte 2.0. Tracés, repères et surfaces © contributeurs
OpenStreetMap, ODbL 1.0. Produced using Copernicus WorldDEM-30 © DLR e.V.
2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under
COPERNICUS by the European Union and ESA, all rights reserved.

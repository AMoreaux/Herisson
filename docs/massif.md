# Explorer la Maladeta au sol

[Le prototype autonome](../tools/massif/) couvre le rectangle de la carte, de
0,50 à 0,73° E et de 42,57 à 42,75° N, soit environ 377 km². Il utilise
Three.js et WebGL 2. Il fonctionne séparément du jeu Rust et des prototypes
de La Renclusa. Standard, Ultra et Cinématique règlent la qualité du rendu réaliste.

Dans le prototype, ouvre **Sources et commandes** avec le bouton **i**. Les données et crédits figurent après les commandes. Dans le jeu, le bouton des crédits en bas à droite affiche les sources dans une fenêtre. Pendant la lecture, les touches **J** et **K** ne modifient plus ton effort. **Fermer** ou **Échap** te ramène à la vue du massif et réactive les raccourcis.

## Jouer dans le moteur WebGPU

Sur l’accueil, le menu **Rendu** à côté de **Modes de jeu** mémorise ton choix dans ce navigateur.

- **Auto** vérifie si WebGPU est disponible et passe à la carte si le navigateur ne propose pas de périphérique adapté.
- **3D** demande au moteur d’essayer la 3D, avec le même secours en cas d’échec.
- **2D** ouvre directement la carte sans demander de périphérique graphique pour le massif.

Choisis le rendu avant d’ouvrir le massif. Si le jeu a déjà démarré, termine ta sortie et utilise **Recharger en 2D** ou **Réessayer la 3D** sur l’accueil pour changer de rendu. Modifier le choix seul ne recharge jamais la page. Un lien avec `rendu=2d` ouvre la carte en priorité. Choisir **Auto** ou **3D** dans le menu retire ce paramètre du lien.

En Aventure sur la Maladeta, la marche, le dénivelé et le GPS utilisent la même [grille de relief](mdt05.md#permanent-ridge-detail) espacée de 4,88 m, du mode Économe au mode Ultra. Dans les 80 m autour du personnage, la 3D conserve ce détail et désactive les déformations décoratives. Au loin, le niveau de détail peut varier avec le réglage choisi.

Si la 3D ne démarre pas ou si le navigateur perd le périphérique graphique, le jeu passe en **carte 2D**. En Aventure, touche la carte pour marcher et fais-la glisser pour explorer les alentours. Les règles de découverte et de déplacement restent les mêmes. En course, le tracé, la position, les commandes d’effort et le ravitaillement restent accessibles. Les directs et les bilans conservent leur carte. Les récits de Parenthèses et l’exploration libre en 3D nécessitent WebGPU.

Quand la 3D est indisponible, **Parenthèses** le signale dès l’accueil et propose d’ouvrir directement **Aventure** ou de choisir une course. Les entraînements d’escalade, d’alpinisme et de parapente restent accessibles depuis **Disciplines**.

La bascule conserve la partie en mémoire. Si le moteur WebAssembly s’est lui-même arrêté, **Redémarrer en 2D** recharge la page à ta demande. Ce secours ponctuel conserve ton choix de rendu et le lien de l’Aventure hors ligne. La partie en cours sera interrompue et l’Aventure repartira de la dernière sauvegarde disponible. L’accueil permet aussi de reprendre une sortie solo sauvegardée.

Le jeu principal intègre les données de ce prototype dans **Réglages > Style visuel > Réaliste**.
Il utilise son propre moteur, ses sentiers, sa météo et son éclairage. Il n’ouvre pas la page
Three.js. Le paquet complet couvre les 377 km² avec 5 925 fenêtres en deux résolutions.
Il est produit hors de Git. Trunk le détecte dans `data/lidar/` à la compilation.
Sans ce paquet ni serveur configuré, la version légère inclut seulement les 23
dalles du parcours La Besurta → La Renclusa dans `assets/renclusa/`.
Aucune de ces dalles ne fait partie du téléchargement hors ligne initial.

[Ouvrir le point pilote sur le site](https://pyrenees-3d.vercel.app/?vue=sol&qualite=high&style=realiste&detail=cinema&meteo=chaud&sun=matin#cam=0.65317557,42.67443683,1952.1,171,0).

Pour essayer le paquet complet, suivre la [préparation](#préparer-le-paquet-complet)
puis exécuter `(cd crates/pyren3d-viewer && trunk serve --release)`. Le jeu charge
les dalles sur le même serveur que la page. Pour travailler directement sur les
relevés bruts sans export, lancer à la place le serveur Python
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

| Au sol sur ordinateur | Rayon | Espacement cible | Blocs au maximum |
| --- | ---: | ---: | ---: |
| Standard | 18 m | 75 cm | 650 |
| Ultra | 34 m | 50 cm | 2 600 |
| Cinématique | 28 à 100 m | 25 cm | 4 000 à 7 600 |

Le choix du style Réaliste dans les réglages est réservé à la version ordinateur. Sur mobile, un lien
`style=realiste` conserve le style compatible enregistré. Une ancienne
préférence Réaliste ouvre Illustré sans modifier la préférence sur disque.
En [Parapente](sports-montagne.md#parapente) et en [Marche et vol](aventure-marche.md#marche-et-vol-en-parapente),
la 3D active temporairement Réaliste, même sur téléphone. En vol, touche la boussole ou appuie
sur **M** pour passer du paysage à la carte orientée au nord et inversement. Si la 3D est indisponible,
la carte 2D reste affichée sous les instruments.
Le jeu mobile ne demande pas les fenêtres LiDAR.

Au palier 3 du régulateur, le rayon et le plafond reviennent à 28 m et
2 100 blocs en Ultra.

### Distance d’affichage en Cinématique

Sur ordinateur, ouvrir **Réglages > Réaliste > Au sol > Cinématique**.
Le curseur règle la portée de référence des gros blocs. Les autres portées
suivent leur taille à l'écran. Les valeurs sont des cibles, dans la limite
du budget d’instances, du champ de vision et des données disponibles.

| Distance | Relief fin | Herbe | Gravier | Pins détaillés | Pins simplifiés | Forêt lointaine |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 m | 28 m | 10 m | 30 m | 25 m | 75 m | 400 m |
| 125 m | 40 m | 25 m | 45 m | 62,5 m | 187,5 m | 1 km |
| 500 m | 100 m | 100 m | 120 m | 250 m | 750 m | 4 km |

**Automatique** est coché par défaut. Le réglage commence à 125 m.
Au sol, il vise environ 60 images par seconde. Sur une fenêtre de 2,5 s,
plus de 20 % des images au-delà de 20 ms font baisser la portée de 50 m.
Deux fenêtres consécutives à 5 % ou moins la font monter de 25 m.
Décocher la case permet de choisir une valeur par pas de 25 m. Le navigateur
mémorise le choix dans `pyren3d.cinemaDistance`. La qualité graphique globale
et les plafonds de végétation restent indépendants. Une distance élevée
peut ralentir les déplacements et le chargement du premier plan.

Les [matériaux de sol](../crates/pyren3d-viewer/assets/CREDITS.md)
sont chargés par couches en Cinématique. Le relief reste visible en attendant.
Le [feuillage](vegetation.md) passe en premier, suivi des neuf textures de
sol et du granite du chemin d’approche. Le feuillage et le granite ajoutent
ensemble environ 10,7 Mio en mémoire graphique avec leurs niveaux de détail.
Le jeu utilise le manifeste des ressources publiques en production et les
chemins locaux dans une compilation autonome. Si une texture du sol échoue
deux fois, il conserve les jeux complets et arrête le chargement du sol.

Sur les versants photographiés, le mode Cinématique compare l’altitude
avec celle de quatre points distants de 60 m. Les éperons ressortent,
les creux prennent une teinte plus froide. L’effet est maximal de 300 m
à 2,6 km et disparaît au-delà de 5,6 km. Il laisse les zones enneigées
et la glace intactes. Dans les ombres les plus sombres des pentes boisées,
le jeu mêle à la photo un peu de litière et de mousse jusqu’à 450 m.
Ce détail est une estimation visuelle. Les altitudes restent inchangées.

En Cinématique, sur les parois et les éboulis, le moteur projette la texture
de roche sur trois plans selon l’orientation de la pente. Deux échelles de
texture, 137 m et 18 m, restituent les cassures et le grain. Le filtrage
anisotrope 4× tient compte des deux dimensions d’un pixel sur chaque plan.
Il préserve ainsi les détails encore visibles en vue rasante, y compris
sur les blocs au premier plan. Le relief de surface suit la lumière même
sans carte d’ombres. Les détails s’atténuent avec la distance.

La carte de couverture du sol distingue les éboulis et la roche nue,
même sous la limite des pelouses alpines. Sur les pentes modérées, le
gravier se mêle à la roche. À partir de 2 040 m, les couleurs peu saturées
de la photo peuvent aussi indiquer un sol minéral hors des bois. Cet indice
peut confondre une pelouse sèche et un éboulis.
La couleur vient de la photo aérienne quand elle est disponible. La glace
cartographiée, la neige fraîche et les surfaces très claires de la photo
limitent l’effet. Cette détection peut aussi atténuer la roche claire.
Entre 32° et 59° de pente, des joints obliques atténuent progressivement
l’étirement des photos sur la roche. Ils s’effacent entre 1,4 et 4,1 km.
En vue rasante, le moteur atténue les joints fins tout en conservant
la couleur de la paroi d’un triangle à l’autre.
Dans les fenêtres LiDAR, le maillage proche des dalles et des éboulis
se creuse au niveau des joints. Le déplacement vertical reste compris
entre −11,5 et +5,5 cm et respecte les limites du relief fin. Les fissures
sont décoratives. Elles ne renseignent pas sur les prises d’escalade et ne
modifient ni les relevés ni la simulation.

Dans les 95 premiers mètres, le moteur mélange le sous-bois, le gravier
et la roche selon la pente, l’altitude, le passage et la couverture du sol.
En Cinématique, le granite du chemin d’approche en escalade recouvre
les éboulis cartographiés et, plus discrètement, les sentiers. Deux échelles
de texture alternent pour limiter les répétitions. La lumière du terrain
éclaire l’ensemble, les ombres entre les pierres sont intégrées à la texture.
Cet effet s’efface entre 18 et 48 m, ou plus tôt selon la taille des pixels.
Il ne change ni le maillage ni les appuis. Si la texture manque, le sol
conserve les matériaux précédents.

Les gros blocs et les pierres des cairns utilisent trois maillages de
granite. [Le générateur Blender](../tools/granite-blocks.py) coupe le volume
par des plans de fracture puis émousse les arêtes. Depuis la racine,
`blender -b --factory-startup --python-exit-code 1 -P tools/granite-blocks.py`
régénère les trois fichiers de `crates/pyren3d-viewer/src/granite`.
Le navigateur les réutilise sans exécuter Blender. Leur géométrie est
décorative et ne décrit pas les prises d’escalade.

En Cinématique, les branches proches fléchissent davantage aux extrémités.
Le mouvement secondaire disparaît entre 35 et 95 m. La carte de contact
sert aussi à atténuer la lumière au pied des objets et à décaler leur ombre
à l’opposé du soleil. Cette approximation locale ignore les surplombs.

Aux limites du manteau neigeux, des plaques laissent apparaître le terrain.
Sur les névés, la lumière dessine de larges ondulations et de petits creux
de fonte. Leur emplacement dépend de la pente, de son exposition au nord
et des zones claires de la photo quand elle est disponible. La neige fraîche
les recouvre. Ce relief est décoratif et ne change ni l’altitude ni les appuis.

En lumière rasante, la neige prend la teinte du ciel et la glace reflète
davantage la lumière ambiante. Les vaguelettes modulent la couleur du fond
près des rives. Ce calcul ne déplace pas les objets sous l’eau.

En Cinématique, les lacs reflètent les crêtes et le ciel. Le vent ride la
surface et les reflets du relief s’atténuent entre 850 m et 2,1 km. La
transparence varie avec la proximité de la rive et l’angle de vue. Le reflet
se fond dans le ciel près des crêtes, en fonction du vent et de la distance.
Près du marcheur, des galets dessinent une bande humide au bord de l’eau.
Les rides courtes s’effacent avec la distance. La couleur
de l’eau ne donne aucune indication fiable sur la profondeur. Dans les torrents,
le lit apparaît par endroits sous les eaux calmes. L’écume suit les rapides
et les cascades projettent des embruns.

En Cinématique, deux mesures de densité vers le soleil estiment la lumière
qui traverse le volume nuageux. Les bords fins s’éclairent à contre-jour.
La diffusion bleutée des versants varie avec l’angle du soleil et s’atténue
au couchant.

La brume des vallées s’éclaire selon la position du soleil, le relief et le
passage des nuages. Le vent déplace les nappes basses. Par temps couvert,
des nuages s’accrochent aux crêtes selon l’altitude du relief. Sous la pluie,
des rideaux d’averse se détachent devant les versants lointains. Ces effets
ne déterminent pas la météo éprouvée par le marcheur.

Sur les glaciers cartographiés, des fissures bleutées
s’estompent sous la neige fraîche. Ces détails sont décoratifs et ne
localisent aucune crevasse réelle.

Sur un sentier OpenStreetMap coté **T1 à T4**, le jeu aménage une bande
de 1,20 m de large. À hauteur égale le long du chemin, les deux bords
prennent l’altitude de l’axe. Le sentier conserve donc ses montées et
ses descentes quand il traverse un versant raide. Le maillage creuse
le talus amont et relève le bord aval, puis rejoint progressivement le
relief naturel sur 55 cm de chaque côté. Dans un lacet serré ou à une
intersection, un petit replat permet de pivoter. Des branches parallèles
gardent chacune leur altitude.

Le [profil du sentier](../crates/pyren3d-terrain/src/trail_mode/tread.rs)
utilise le tracé d’origine, même si le calque est masqué ou si le guidage
est désactivé. Les T5, T6 et chemins non cotés gardent le dévers naturel,
comme le hors-sentier. Un itinéraire GPS ne crée aucun chemin. Les eaux,
les glaciers et les ouvrages de franchissement conservent leurs appuis.

Près du marcheur, sur ordinateur et téléphone, la 3D affine les triangles
qui bordent le sentier. La correction visuelle s’atténue aux limites du
maillage. Les chaussures suivent les triangles affichés et les pierres
peuvent encore modifier un appui. En Aventure, le jeu local et le suivi
vérifié calculent la marche et le dénivelé sur le relief permanent avec
le même profil de sentier, indépendamment de la caméra et de la qualité
graphique. La largeur et les talus sont des conventions de jeu.

En exploration, le dessin du réseau sur le versant devient transparent
à 900 m du personnage, en distance horizontale. Le moteur conserve les
tronçons qui peuvent entrer dans ce rayon pendant les 48 m de déplacement
suivants. Il inclut les traversées dont les deux extrémités sont plus
loin. La carte et le GPS gardent les tracés complets. Cette sélection
ne change ni le relief sous les pieds ni le calcul du dénivelé.

Pour placer la végétation, le moteur conserve l’emprise horizontale de
chaque chemin, même masqué. Si la carte de la canopée indique une tuile sans
arbres, le moteur saute les calculs de plantation. Il traite les rochers
et les autres éléments de la tuile séparément.

Sur ordinateur, cocher **Vue immersive** sous **Au sol > Cinématique** pour
masquer les lignes et les repères en vol ou en Trail libre. Le guidage GPS
reste visible. La carte et les courses gardent leurs indications. Décocher
la case rétablit les calques choisis. Pour essayer ce réglage sans changer
la préférence enregistrée, ajouter `immersion=1` aux paramètres de l’URL.

La neige modifie le maillage proche sur les zones couvertes. Le jeu conserve
les mesures du parcours et ses règles de déplacement. Les pierres et les arbres
restent des reconstructions visuelles. Les matériaux des bâtiments et les reflets
du ciel sont simulés. Les nuages sont échantillonnés dans une couche de volume.

Une carte d’ombres locale de 64 m de large complète les ombres du relief pour
les objets en mouvement. Le traitement d’image ajoute une occlusion à partir
de la profondeur visible, un filtrage temporel avec reprojection et une
adaptation de l’exposition. Un léger flou de profondeur apparaît quand la
caméra au sol reste immobile hors course. Les effets à l’écran ignorent les
surfaces masquées et peuvent laisser de petits artefacts en mouvement.

En Cinématique, chaque image utilise la position réelle de la caméra.
L’ancien décalage sur huit images faisait scintiller les aiguilles et les
graviers, même à l’arrêt. À caméra fixe, le filtre relit le même pixel de
l’image précédente. En mouvement, il suit le relief par reprojection et
renforce le lissage des détails fins et contrastés à partir des huit pixels
voisins. Le vent reste actif. La portée et la densité sont indépendantes
de ce filtre.

Pour vérifier la stabilité sur ordinateur, régler la portée à 500 m et
observer les sapins de La Renclusa avec les animations réduites. Attendre
la fin du chargement et de l’adaptation de la mise au point, faire pivoter
la vue puis la relâcher. Sur les deux vues fixes, observer au moins 24
images consécutives. Les silhouettes doivent rester stables sans motif
périodique toutes les huit images.

En Ultra et Cinématique, les conifères du premier plan reprennent la forme des branches du
prototype. Le pas de placement est de 50 cm en Ultra et de 25 cm en Cinématique.
Les touffes ont 22 brins courbés et cinq épis. Un gravier plus fin se
concentre sur le passage, les gros blocs restent sur les bords. La position des
arbres et l’éclairage restent ceux du jeu. Les ombres lointaines des houppiers sont estimées.
Le rendu peut donc différer du prototype Three.js. Le régulateur réduit la portée
des détails proches en cas de ralentissement. Le détail de l’herbe nécessite que
la végétation soit activée et que la qualité générale soit au-dessus du minimum.

Pour comparer les trois niveaux, garder la même caméra et changer uniquement
**Au sol**. Dans `pyren3dVegetationInfo()`, `instances.grass` compte les touffes et
`instances.pebbles` les petits cailloux inclus dans `instances.blocks`. Ce sont les
instances envoyées au GPU. Certaines sont hors champ ou occultées. Se reporter
au [guide de végétation](vegetation.md#rendering) pour les limites du rendu.

Le paquet complet utilise un pas de 256 m entre centres et une emprise de
336 m. Le jeu commence par la fenêtre de la caméra en Réaliste à moins de 65 m
du sol, en dehors de la carte. En Cinématique au-delà de 40 m de relief, il
charge aussi les fenêtres voisines nécessaires, diagonale comprise. Une fenêtre
absente laisse le relief régional en place. Le pas de dessin de 25 cm repose
sur une interpolation des mesures et ne change pas leur précision. En mouvement, il anticipe une fenêtre dans la
direction de marche à 30 m du bord. Une seule
requête est en vol. Le changement de destination annule une requête qui bloque
la fenêtre courante. Une requête expire après 12 s. En cas d’échec, la reprise
est possible après 15 s. Le jeu garde cinq fenêtres décodées et libère le cache en quittant la vue rapprochée.

Le format `HLD1` est compressé avec zlib. L’en-tête de 13 octets contient la
signature, puis les centres est et sud en mètres signés sur 32 bits, octet faible
en premier, et le pas en demi-mètres sur un octet. Suivent deux grilles de
673 × 673 échantillons sur ordinateur (`.h`, 50 cm), 337 × 337 pour le format compact historique
(`.m`, 1 m). La première contient les écarts locaux signés par pas de 2,5 cm,
la seconde code la source dans les trois bits faibles et le type de sol
dans les bits hauts. Une même mesure produit le même écart aux échantillons
communs. Le jeu ne transforme pas une interpolation en nouvelle mesure.

Le service Python de développement renvoie un carré de 256 m avec une mesure tous les 50 cm, du nord au sud.
Une requête `/hd/3072/-1664?v=2` correspond au point pilote. Le jeu inverse le signe
de la coordonnée nord pour les requêtes. Les altitudes occupent 513 × 513 entiers
non signés de 16 bits en décimètres, octet faible en premier. Viennent ensuite
513 × 513 octets de provenance et de couverture du sol. Le jeu renouvelle au plus un maillage par image.

Le jeu ajoute les variations locales de hauteur par rapport aux voisins à 1,5 m,
bornées entre −26 cm et +35 cm pour respecter la topographie jouable. Il conserve
les triangles spéciaux du pas de Mahomet, les jupes et les bords non partagés.
Les gros blocs restent à l’écart du centre des sentiers. Un réglage graphique
ne doit changer ni difficulté, ni appuis simulés, ni dénivelé. Pour les seuls
contacts visuels, `App::rendered_surface(x, z)` renvoie une hauteur et une normale
en coordonnées du jeu (est, haut, nord). À défaut de maillage raffiné, il utilise
la surface affichée puis le terrain régional. Les pierres décoratives sont exclues.

Pour l’éclairage du relief LiDAR, le jeu interpole les normales de chaque
triangle d’origine puis les incline selon les écarts de hauteur ajoutés.
Les cellules voisines partagent les mêmes mesures de pente et les bords
libres retrouvent l’éclairage du terrain régional. Les appuis visuels
continuent à suivre les triangles dessinés.

La variable de compilation `HERISSON_LIDAR=1` remplace les fichiers statiques
par les requêtes vers le service local. Si une dalle est absente, indisponible
ou incomplète, le relief régional reste affiché. Les lacunes ont le code source
zéro et ne produisent aucune correction. Le paquet
du jeu ne contient ni LAZ ni GeoTIFF. Dans la console, `pyren3dReliefInfo()`
expose la source `lidar`, le nombre de triangles supplémentaires `lidarTriangles`
et les pierres ajoutées `lidarStones`. Vérifier le retour à zéro après passage
à Illustré ou Diorama et l’absence de nouvelles requêtes HD dans ces styles.

### Sentiers en bord de lac

Au Portillon, à l’Estany Cap de Anglios, à la Montagnette et aux Ibones de
Coronas, six portions de sentier recoupaient la surface de l’eau. Le guidage
faisait alors nager le personnage. Le jeu ajuste douze sommets des contours
de ces lacs pour garder les chemins et leurs jonctions sur la terre ferme.
Ces ajustements représentent la rive dans le jeu. La position réelle de la
berge peut varier avec le niveau du lac.

Pour vérifier la carte, suivre la HRP du Portillon, le GR 11 à Anglios,
le sentier de la Montagnette et la rive ouest de l’ibón de Coronas concerné.
Le personnage doit rester à pied sur le tracé et nager en entrant dans
l’eau. La [génération des surfaces](vegetation.md#how-to-regenerate-osm-areasgeojson)
applique ces ajustements à la carte, au rendu et aux déplacements vérifiés.

### Barrages et passerelles

Le [relevé de la Maladeta](../crates/pyren3d-viewer/assets/crossings.json) compte
10 barrages et 158 tabliers de ponts et passerelles. Il comprend les ponts
routiers ouverts aux piétons. Les gués et les seuils de rivière restent dans
l’eau. La carte ne garantit ni l’accès ni les dimensions sur le terrain réel.

Le jeu dessine les barrages dans un rayon horizontal de 2 km et les ponts
à 750 m. Les détails apparaissent à 160 m. Les culées suivent les deux rives.
Les largeurs et matériaux absents d’OpenStreetMap sont estimés. Pour faciliter
la marche, le passage mesure au moins 2,2 m sur un pont et 3 m sur un barrage.

Au lac Bleu, suivre le sentier sur le barrage Honorine, de 0,56429° E,
42,71038° N à 0,56352° E, 42,71054° N. La passerelle métallique franchit
le déversoir. Vérifier dans les deux sens que le personnage marche sur le
tablier et que le GPS poursuit le guidage. Les garde-corps sont visuels.
En quittant le tablier côté lac, le personnage se met à nager.

Pour actualiser les ouvrages, réunir les [extraits OSM de la carte](vegetation.md#how-to-regenerate-osm-areasgeojson)
dans `osmmap/`, puis exécuter depuis la racine du dépôt avec Python 3.

```sh
python3 -B tools/extract_crossings.py osmmap/ > crates/pyren3d-viewer/assets/crossings.json
python3 -B tools/test_extract_crossings.py
```

Le [script](../tools/extract_crossings.py) reprend les axes des chemins et des
routes du jeu. Pour les barrages décrits par un polygone, vérifier les points
de la crête et les raccords aux chemins. Un nouveau polygone sans repères
interrompt la génération. Les 10 barrages et 148 tabliers issus des
[contributeurs OpenStreetMap](https://www.openstreetmap.org/copyright)
sont sous licence ODbL 1.0.

Dix ouvrages supplémentaires ont un champ `source` et une référence `ref`.
Le script utilise deux repères par ouvrage et conserve les virages de la voie
`path` entre les deux. Il interrompt la génération si un repère s’écarte de
plus de 10 cm du tracé du jeu. Si OSM découpe ou déplace une voie, revoir les
repères et retirer les doublons éventuels avant de publier une nouvelle carte.

- Huit ouvrages en service, dont deux passerelles près du lac Vert et deux à
  la Glère, proviennent de la [BD TOPO](https://geoservices.ign.fr/bdtopo)
  © IGN France, Licence Ouverte 2.0, consultation du 27 décembre 2026.
  La référence est le suffixe numérique de `CONSLINE` dans
  `construction_lineaire`. Les axes sont adaptés aux voies du jeu.
- En Catalogne, géométries adaptées du [Referencial Topogràfic Territorial](https://www.icgc.cat/es/Geoinformacion-y-mapas/Datos-y-productos/Geoinformacion-cartografica/Referencial-Topografico-Territorial)
  de l’Institut Cartogràfic i Geològic de Catalunya (ICGC),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Le pont du
  Barranc de Satronca suit la chaussée à Artiga de Lin (objet WMS 299468).
  Repères adaptés à partir du [franchissement de l’IGN espagnol](https://api-features.idee.es/collections/crossing/items/ES091HYCRSL0000001452035?f=json).
  Obra derivada de IGR-HY 2019 [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/)
  [scne.es](https://www.scne.es/).
  La passerelle de l’Estanh de Cap deth Plan (objet vectoriel 10414)
  longe la rive ouest. On conserve son axe propre, à environ 30 m du sentier.
  Il n’y a pas de raccord GPS artificiel entre les deux.

### Mesurer le rendu sur son appareil

Ajouter `mesures=rendu` aux paramètres de l’URL. Par exemple, ouvrir
[les Gorgas de Alba en Cinématique](https://pyrenees-3d.vercel.app/?mesures=rendu&style=realiste&detail=cinema&immersion=1&vue=sol&qualite=detailed&meteo=chaud&sun=matin#cam=0.58695,42.67036,1593,234,0).
Le panneau **Mesurer le rendu** reste visible. Attendre le chargement du premier plan avant de choisir une mesure.
Le navigateur effectue les deux mesures séparément pour que la lecture
des pixels ne ralentisse pas le test de fluidité.

- **Fluidité** mesure le temps entre les images présentées par le moteur pendant
  20 secondes de déplacement. Comparer les images par seconde, le 95ᵉ
  percentile et les intervalles de plus de 50 ms pour un même trajet.
  Le JSON indique toutes les demi-secondes la taille du rendu, la classe
  du processeur graphique, le niveau de terrain, les triangles, la portée
  et le nombre d’arbres envoyés à chaque niveau de détail. Une variation
  de ces nombres peut aussi venir du cadrage ou du chargement des tuiles.
- **Stabilité** compare 24 images à caméra fixe. Le relevé compte les
  pixels qui s’éclaircissent puis s’assombrissent, ou l’inverse, d’au moins
  12 niveaux sur 255 à chaque étape. Le calcul se fait sur une copie de
  256 pixels de large. Il peut manquer les détails les plus fins. Le vent,
  le passage d’un animal et le changement de lumière peuvent aussi créer
  ces variations. Réduire les animations pour isoler le scintillement.

Le relevé JSON reste local et ne contient aucune image. Masquer l’onglet
interrompt le test. La classe `Software` désigne un rendu logiciel.
Pour vérifier les performances sur carte graphique, refaire le trajet sur
l’appareil visé et garder sa résolution et ses réglages d’origine.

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

## Préparer le paquet complet

Une fois les rasters espagnols et catalans préparés, exécuter depuis la racine
avec le même environnement Python. Les fenêtres françaises IGN sont mises en cache
au premier passage. Avec les fichiers déjà en cache, ajouter `--offline` à
l’export pour empêcher les accès au service français.

```sh
python tools/massif/export_massif.py data/lidar --jobs 2
python tools/massif/audit_pack.py data/lidar
(cd tools/massif && python -m unittest test_export test_massif)
(cd crates/pyren3d-viewer && trunk build --release)
```

L’export reprend les blocs complets existants. Utiliser `--refresh` après mise
à jour des sources. Les marges communes sont alignées avant la génération de
`index.json`. Le script de compilation vérifie l’empreinte sur les 11 850 fichiers
et les copie dans `lidar/<empreinte>/`. Pour servir les fichiers depuis un stockage
externe, les placer dans un répertoire nommé d’après cette empreinte, autoriser
la lecture GET sans identifiants depuis le domaine du jeu et fournir son URL
HTTPS sans barre finale dans `HERISSON_LIDAR_URL` au moment du build. Cette option
a priorité sur la copie locale. Aucun envoi vers un hébergeur n’est automatique.

Sur l’export local contrôlé, le paquet occupe 1,80 Go. La médiane est de 242 ko
par fenêtre sur ordinateur et 67 ko sur mobile. L’audit vérifie 11 696 raccords et échantillonne à 8 m
hors recouvrement. Sur les 5 895 000 positions, 225 reviennent au modèle régional.
Le contrôle mesure la disponibilité des sources, pas leur précision. Il inclut
60 196 positions couvertes par le modèle catalan à 2 m de 2008-2011 (code 5)
en complément du relevé 2021-2023. Aucune fenêtre échantillonnée n’est entièrement
vide. Les résultats varient avec les données disponibles localement.

Pour contrôler l’extension, essayer `#cam=0.644,42.718,1551,170,0` en France et
`#cam=0.7141575,42.6078371,2087.6,170,0` au sud-est, avec les paramètres de
la vue au sol du point pilote. Vérifier la source dans les réglages, puis
simuler une erreur réseau sur une dalle et observer le repli et la reprise.
Sur téléphone, vérifier que le même lien affiche un style compatible et que le réseau ne demande aucune fenêtre LiDAR.

## Livrer le massif en production

La CI utilise `HERISSON_LIDAR=cloudfront`. Le paquet public contient 11 850
dalles sur `https://d32bwtbv445ml9.cloudfront.net/lidar/<empreinte>/`.
Le mode Réaliste sur ordinateur charge directement les dalles `.h`.
Les variantes légères `.m` restent disponibles pour les clients compatibles.
Le jeu actuel ne demande pas le LiDAR sur téléphone. L’empreinte provient de
[l’index vérifié](../server/lidar-index.json). Le paquet de 1,80 Go reste hors
du site Vercel et du téléchargement hors ligne. En cas d’échec, le jeu affiche
le modèle régional et réessaie sans interrompre la marche.

Le bucket privé `herisson-lidar-29edf1d1-eu-west-1` est en Irlande. La
[pile CloudFormation](../infra/lidar.yaml) `herisson-lidar` dans `us-east-1`
gère la distribution, son accès signé en lecture seule aux fichiers publics, le pare-feu,
les en-têtes CORS et le forfait CloudFront Free. La fonction de réponse ajoute
le même en-tête pour tous les lecteurs, y compris sans en-tête Origin.
Le navigateur ne reçoit aucun identifiant AWS. Le forfait inclut
un crédit de 5 Go de stockage S3 Standard. Les requêtes S3 restent facturables.
L’alerte mensuelle `Herisson-S3` surveille les dépenses S3 de tout le compte
au-delà de 0,10 USD avant crédits. Elle ne bloque pas la consommation.

Pour publier une version autorisée après mise à jour de l’index, utiliser une
session AWS CLI avec accès au bucket. Depuis la racine du dépôt, exécuter
`node scripts/publish-lidar.mjs data/lidar`. Le script vérifie la taille et le
SHA-256 de chaque fenêtre, puis l’empreinte du paquet avant tout envoi.
Il copie uniquement les dalles validées dans un dossier temporaire et
synchronise les objets manquants sans écraser les versions existantes.
Le cache est immuable pendant un an. Surveiller le stockage cumulé avant
chaque nouvelle version.

Pour vérifier la livraison depuis la racine, lancer les commandes suivantes.

```sh
(cd crates/pyren3d-viewer && HERISSON_LIDAR=cloudfront trunk build --release)
node scripts/check-lidar-cdn.mjs crates/pyren3d-viewer/dist/index.html
```

La CI teste le lien du HTML, les en-têtes et le contenu d’une dalle par
résolution avant de préparer le site. Pour revenir au circuit précédent,
rétablir `HERISSON_LIDAR: release` dans le [workflow](../.github/workflows/ci.yml)
puis reconstruire le jeu. La fonction Vercel `/api/lidar` reste disponible pour
les pages déjà ouvertes. Elle vérifie les plages et les empreintes des
[79 rangées sur GitHub Releases](https://github.com/AMoreaux/Herisson/releases/tag/lidar-29edf1d13f17c3ac).

Pour préparer un autre jeu de données, après l’audit du paquet complet, lancer
`python tools/massif/release.py data/lidar /tmp/massif-rows` avec un dossier
de destination neuf. Les fenêtres sont ordonnées d’ouest en est, version
ordinateur puis mobile. Chaque entrée de `lidar-index.json` indique la longueur
et l’empreinte de la fenêtre. Le nom de version GitHub prend le préfixe
`lidar-` et les 16 premiers caractères de l’empreinte du paquet. Une publication
autorisée doit conserver les crédits, inclure les 79 fichiers et leur index,
puis vérifier leur intégrité avant de remplacer `server/lidar-index.json`.
Conserver les versions déjà référencées par les clients. Le script de préparation
n’envoie aucun fichier. Les tests de la fonction se lancent avec
`node --test server/lidar.test.mjs`.

## Actualiser les dalles du site pilote

Une fois les données locales préparées, exécuter depuis la racine
`python tools/massif/export_renclusa.py /tmp/renclusa-export` en choisissant un
dossier neuf. L’export utilise uniquement la première ligne publique du réseau
OSM et une marge de 11 m pour la sélection des fenêtres. Vérifier la provenance
et le nombre de dalles, puis remplacer ensemble les binaires et `tiles.txt` dans
`crates/pyren3d-viewer/assets/renclusa/`. La compilation inclut l’index dans le
moteur. Le paquet de production contrôle les tailles et empreintes des fichiers.
La dalle `3072_-1664.bin` contient le point pilote. Les données de la carte
autonome et les sources brutes restent locales.

## Photos aériennes de la Maladeta

Le mode Réaliste charge les photos des zooms 13 à 18 depuis le même bucket
privé que le LiDAR, via CloudFront. Les [JPEG espagnols](pnoa.md) restent
prioritaires. Le jeu complète leurs zones vides avec les [photos de l’IGN
France](ign-france.md). Les vues d’ensemble aux zooms 9 à 12, dont les
images satellite, restent sur les services d’origine.

La version du 30 décembre 2026 contient 42 770 JPEG espagnols et 15 054
JPEG français, soit 764 291 345 octets dans 531 fichiers. Les 6 560 réponses
françaises sans données ne prennent aucune place dans ces fichiers. Les
crédits du jeu indiquent le millésime PNOA 2024 et la révision du catalogue
BD ORTHO du 21 décembre 2026.

Chaque fichier `public/<sha256>/assets/ortho/<es|fr>/<zoom>/<ligne>.bin`
contient les JPEG d’une rangée, d’ouest en est, sans réencodage.
[L’index](../crates/pyren3d-viewer/assets/ortho-index.json) indique la
première colonne, les tailles en octets et le SHA-256 de la rangée. Une
taille nulle correspond à une absence de données confirmée par l’IGN France.
Le navigateur ne charge l’index qu’à la première demande de photo. Une
requête HTTP `Range` lit ensuite uniquement les octets du JPEG voulu.
La [sélection des images](../crates/pyren3d-viewer/src/ortho_archive.rs)
conserve les mêmes coordonnées que les services WMTS.

Si l’index ou une plage est indisponible, le navigateur utilise le service
d’origine. Il rejette une rangée entière renvoyée par erreur à la place du
JPEG demandé. Les photos et leur index restent hors du téléchargement
hors ligne. Dans une vue fixe du massif, vérifier dans la console que
`JSON.parse(window.pyren3dOrthoInfo())` indique une hausse de `cdnLoaded`,
puis que `missing`, `fallback`, `pending` et `frenchPending` retombent à zéro.

### Actualiser les photos

Utiliser Python 3 dans un environnement virtuel avec `Pillow>=10,<14`,
`aiohttp>=3.9,<4` et une version de `boto3[crt]` compatible avec la session
AWS. Le [script de préparation](../scripts/prepare-ortho.py) lit le terrain
`data/tiles/maladeta/index.json` et couvre sa racine carrée avec la marge
d’un pixel du moteur. Il limite les requêtes simultanées à cinq en Espagne
et quatre en France. Conserver le cache pour reprendre une collecte
interrompue. Pour un nouveau millésime, utiliser un nouveau cache et un
nouveau dossier de sortie. Sans `--fetch`, la préparation reste locale.

```sh
python3 -B scripts/prepare-ortho.py data/ortho-cache data/ortho-pack --fetch
AWS_PROFILE=herisson python3 -B scripts/publish-ortho.py data/ortho-pack
```

La deuxième commande compare le paquet avec S3 en lecture seule. Elle
contrôle les empreintes, les chemins, la taille et la limite totale de
4,8 Go. Après autorisation de la publication, ajouter les rangées manquantes
et vérifier un JPEG de chaque source à chaque zoom sur CloudFront.

```sh
AWS_PROFILE=herisson python3 -B scripts/publish-ortho.py data/ortho-pack --upload
python3 -B scripts/publish-ortho.py data/ortho-pack --verify-only
cp data/ortho-pack/ortho-index.json crates/pyren3d-viewer/assets/ortho-index.json
```

Le [script de publication](../scripts/publish-ortho.py) n’écrase aucune
rangée. Le contrôle `--verify-only` compare le corps des réponses HTTP 206,
la plage, le type, les en-têtes CORS et le cache immuable. Il fonctionne sans
session AWS. Pour les tests sans réseau, lancer les commandes suivantes.

```sh
python3 -B scripts/test_prepare_ortho.py
python3 -B scripts/test_publish_ortho.py
python3 -B scripts/test_publish_assets.py
cargo test -p pyren3d-viewer --lib ortho_archive
```

Vérifier ensemble l’index et les crédits avant chaque mise à jour.
Le déploiement du site versionne le petit index avec les autres ressources
publiques et vérifie la présence et la taille des rangées dans S3. Les
rangées ne sont pas incluses dans le paquet Vercel. Pour revenir au jeu
précédent, rétablir son index et ses crédits. Lors d’un nettoyage du bucket,
préserver les rangées référencées par les versions encore utilisées, même
si leurs adresses ne figurent pas directement dans le HTML.

## Crédits

Obra derivada de LiDAR-PNOA-cob3 2022-2025 CC-BY 4.0 scne.es, MDT50cm,
MDT05 y ortofotos PNOA © Instituto Geográfico Nacional / CNIG.
Modèles de terrain LiDAR de Catalogne 2008-2011 et 2021-2023 © Institut Cartogràfic i Geològic
de Catalunya, CC BY 4.0, extraits reprojetés et interpolés. LiDAR HD et BD ORTHO
© IGN France, Licence Ouverte 2.0. Tracés, repères et surfaces © contributeurs
OpenStreetMap, ODbL 1.0. Produced using Copernicus WorldDEM-30 © DLR e.V.
2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under
COPERNICUS by the European Union and ESA, all rights reserved.

## Ressources publiques du jeu

Avec `HERISSON_ASSETS=cloudfront`, [la préparation du site](../scripts/public-assets.mjs)
attribue une URL sous `public/<sha256>/` à chaque ressource publique.
Les 4 501 tuiles partagent une empreinte calculée sur leurs chemins et leur contenu.
Changer une tuile republie donc l’arbre entier. Le reste du terrain, les cartes,
les tracés, les images, les polices, les sons et les modèles sont versionnés
séparément. Le HTML, les styles et le jeu utilisent directement ces URL.
Les anciennes adresses Vercel redirigent vers CloudFront.

Vercel conserve le code, le WebAssembly, les API, les icônes de l’application,
les symboles SVG partagés et le catalogue de secours. Les fonctions conservent
les données nécessaires à leur exécution. Le cache Aventure télécharge et
vérifie les ressources essentielles par leur empreinte avant de valider la version.
Les données des comptes restent sur Supabase.

La [pile de publication](../infra/assets-publisher.yaml) dans `us-east-1` fournit
le rôle `ASSETS_PUBLISHER_ARN` à l’environnement GitHub `vercel-production`.
Seul le déploiement de `main` obtient une session AWS de 15 minutes par OIDC.
[Le script](../scripts/publish-assets.py) inventorie le bucket privé et refuse
tout envoi qui porterait son contenu au-delà de 4,8 Go, LiDAR et anciennes
versions compris. Le rôle peut ajouter des objets sous `public/` sans écraser
ni supprimer les précédents. La CI vérifie ensuite sur CloudFront les octets,
les types de contenu, le cache et CORS avant de publier sur Vercel.

Le forfait Free inclut 100 Go de transfert et un million de requêtes par mois.
Le contrôle du stockage ne limite ni le trafic ni les requêtes S3. En cas de
dépassement du seuil de stockage, garder la version en ligne et examiner les
anciennes versions avant toute suppression. Pour revenir à un site autonome,
retirer le mode `HERISSON_ASSETS`, le dossier de publication et les étapes AWS
du workflow, puis rétablir les contrôles des tuiles dans le dossier statique.
Le [mode local](../README.md#deploy-to-vercel) ne nécessite aucun accès AWS.

# Ravitaillement aux refuges (US-36)

Fill the flasks and, in an open guarded refuge, take carbohydrates, in
addition to the 58 OSM water points. No refuge of the area carries
`drinking_water=yes` in OSM, so the US-29 rule « refuges if
`drinking_water=yes` » produced no water point: US-36 replaces it with rules
per US-20 type, sourced guarding seasons and service hours. The tag is still
read by the US-29 extract if a contributor adds it one day, but the opening
state prevails (D36-9).

No new physiological constant: the water follows US-29 (containers,
`carried_kg`), the carbohydrates the US-28 absorption (15 min delay,
availability caps). Radius, stops, the 75 % threshold and the hours are
named designer hypotheses in `modele-physio.v1.json`, section `refuges`
(`notes.refuges_*`).

Code: `crates/pyren3d-terrain/src/ravitaillement/` (pure, native tests),
the run's step `sortie/sim/refuges.rs`, the viewer
`crates/pyren3d-viewer/src/app_ravitaillement.rs`.

## Bâtiments dans la scène 3D

La recherche d’un refuge cadre le bâtiment du côté de sa façade. À l’Hospice de France, elle regarde la terrasse et la façade en bois. Le repère et la fiche restent accessibles au-dessus du toit. En course, le ravitaillement garde les coordonnées et les distances décrites plus bas. Les murs s’effacent quand ils cachent le coureur à la caméra de suivi. Dans les Parenthèses, la caméra peut passer derrière un refuge sans rendre ses murs transparents. Le rendu calcule la différence de profondeur avant la projection pour éviter que les fenêtres et les panneaux du toit ne clignotent à distance. En déplacement libre et en Aventure, ils bloquent le coureur même en accéléré. Le GPS contourne les ailes des bâtiments et place une destination intérieure à l’extérieur, au pied de la façade. Le personnage prend appui sur les marches et les terrasses. En Aventure, devant un refuge gardé, le bouton **Entrer au refuge** se place sur la porte visible en vue Trail. Il reste près du Carnet sur la carte ou si la porte sort du champ.

### La Renclusa dans Blender

Les [vues du parvis et du côté de l’approche](https://www.refuges.info/point/5620/), la [façade principale](https://commons.wikimedia.org/wiki/File:Benasque_-_Refugio_de_la_Renclusa_01.jpg) et le [gros plan du porche](https://commons.wikimedia.org/wiki/File:Refugio_de_la_Renclusa_20170710_160941.jpg) ont servi de références. L’inscription « LA RENCLUSA 2140 mt » reprend l’enseigne photographiée. Elle ne modifie pas l’altitude utilisée par le jeu.

Les marches mènent sous une charpente ouverte entre deux murets. Le passage est praticable jusqu’à la porte en retrait. La cible du GPS et le bouton d’entrée restent à l’avant du porche. Les volets verts en biais encadrent des fenêtres à linteau cintré. Les bancs suivent les murs. Le bloc rocheux et les plantes à droite des marches restent décoratifs, sans collision ni valeur de guidage. Les capteurs du pignon et de l’aile basse, la disposition des ouvertures et les matériaux sont des approximations. Les détails apparaissent à moins de 380 m.

En mode Éco, le relief simplifié pouvait traverser la terrasse. Le jeu échantillonne maintenant neuf points sous le dallage sur les triangles affichés. Si nécessaire, il relève le bâtiment entier pour laisser 8 cm sous le dessus du dallage aux points contrôlés. Le seuil, les sols praticables et le repère suivent la même correction. La volée extérieure se prolonge dans le terrain pour rejoindre une pente plus basse. Une bosse entre les points de contrôle peut encore dépasser.

Pour les retravailler depuis la racine du dépôt avec Blender 4.3, lancer la première commande, modifier les collections du fichier enregistré puis lancer la seconde. La première commande régénère les pièces et remplace les exports existants.

```sh
blender -b --factory-startup --python-exit-code 1 -P tools/renclusa.py -- --save /tmp/pilote.blend
blender -b /tmp/pilote.blend --python-exit-code 1 -P tools/renclusa.py -- --bake
cargo test -p pyren3d-viewer --lib
```

Le [générateur](../tools/renclusa.py) travaille en mètres. Dans Blender, X longe la façade, Y pointe vers la terrasse et Z indique la hauteur. Le porche est dans le repère du site. La fenêtre, le banc et le rocher fleuri ont chacun une origine locale pour les placer dans [renclusa.rs](../crates/pyren3d-viewer/src/buildings/sites/renclusa.rs). La collection `pack` utilise le repère du [coureur](trail.md) au repos. Chaque matériau porte une propriété entière `surface` de 0 à 4 et une couleur diffuse.

Les [fichiers intégrés au programme](../crates/pyren3d-viewer/src/blender/) sont en petit-boutiste. Un entier u16 donne le nombre de sommets, suivis des positions XYZ en millimètres (trois i16 par sommet). Chaque triangle occupe ensuite dix octets (trois indices u16, trois composantes sRGB et une surface). Le [lecteur](../crates/pyren3d-viewer/src/blender.rs) reconstruit les triangles lors de la création du bâtiment ou du changement de tenue. Le site se compile sans Blender. Conserver les fichiers générés avec les modifications du script.

### Hospice de France

La géométrie des six volumes est une restitution simplifiée des relevés © IGN, [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). La [dalle LiDAR HD 0507-6184](https://data.geopf.fr/telechargement/download/LiDARHD-NUALID/NUALHD_1-0__LAZ_LAMB93_HR_2025-04-18/LHD_FXX_0507_6184_PTS_LAMB93_IGN69.copc.laz) du 20 août 2021 donne les profils des toits. L’emprise vient de la BD TOPO, bâtiment `BATIMENT0000000347507074`. Le repère du jeu correspond au point OSM, à 507 717,66 m est et 6 183 028,10 m nord en Lambert 93. L’axe de façade tourne de 29,4° vers le sud depuis l’est dans la scène. Les trois faîtages principaux culminent à environ 7,6, 10,1 et 11,1 m au-dessus de la terrasse.

Le parking et sa voie d’accès suivent [l’orthophoto IGN](https://data.geopf.fr/wms-r?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=ORTHOIMAGERY.ORTHOPHOTOS&FORMAT=image/jpeg&STYLES=&CRS=EPSG:2154&BBOX=507540,6182940,507780,6183180&WIDTH=1080&HEIGHT=1080). Le sol suit le relief simplifié du jeu. Les ouvertures et les volets sont modélisés d’après les [photos de la façade](https://onvqf.over-blog.com/2015/12/balade-hospice-de-france-a-la-cabane-du-pesson-a.html). Les véhicules sont fictifs. Le fourgon orange et crème avec une galerie en bois sert de repère au départ de l’aventure. Le jeu ne charge ni photos ni nuage de points.

### Refuge du Maupas

Depuis le sentier, l’escalier en pierre débouche sur la terrasse sous les volets rouges. Le dallage tourne à l’angle du bâtiment et rejoint la porte. Côté amont, un escalier plus court et évasé dessert directement la façade de la porte rouge.

Les garde-corps en bois bordent les deux escaliers et la terrasse. Ils bloquent le passage en marche libre et guident le GPS vers les marches. Même si vous choisissez **Vers la porte** avant la bifurcation, le personnage contourne le mur de soutènement et monte les marches une à une. Le trajet inverse emprunte aussi les escaliers. La cible du GPS et le point d’entrée restent inchangés.

Les dimensions des marches du [modèle extérieur](../crates/pyren3d-viewer/src/buildings/sites.rs) sont estimées pour la pente du jeu. Le sol masque les marches basses selon le niveau de détail du relief. La caméra de suivi tient compte du débord du toit quand elle longe la façade. Si elle passe dans le refuge pendant la descente, les murs s’effacent mais les marches, la terrasse et les garde-corps restent visibles sous les pieds du personnage.

### Ensemble des refuges

Les six refuges gardés proposent **Vers la porte**, puis **Entrer au refuge**. À la Renclusa, les garde-corps du parvis guident la marche vers l’escalier central. Au Portillon, deux volées longent la façade et rejoignent le palier de la porte. L’escalier métallique à étages sur le pignon reste un élément de décor.

Les cabanes et le gîte se visitent de l’extérieur. À Molières, on monte sur le balcon par ses deux extrémités. À Pomero, les marches commencent au bord du palier de la porte rouge. À Cap de la Vall, le modèle ne comporte pas de porte identifiée.

La pente varie selon la précision du terrain. Les marches basses se prolongent dans le sol et les marches des perrons font le tour des angles pour permettre une arrivée de biais. Quand le relief recouvre le bas d’une rampe, le personnage peut passer au-dessus de la partie enterrée. Le jeu utilise le même relief pour l’affichage et les appuis du personnage. La disposition des escaliers et les hauteurs de marche sont adaptées au jeu.

Les 16 bâtiments reprennent les points de [refuges.geojson](../crates/pyren3d-viewer/assets/refuges.geojson). Les emprises simplifiées et orientées viennent des contours [OpenStreetMap](https://www.openstreetmap.org/copyright) (© les contributeurs OpenStreetMap, ODbL). Chaque point de type `way` porte l’identifiant du contour. Pour le Maupas, le point `node/11190742937` reste la référence du jeu et le [bâtiment voisin](https://www.openstreetmap.org/way/267028254) donne les dimensions. Les orthophotos [PNOA](pnoa.md) et [IGN](ign-france.md) ont servi à vérifier l’orientation des toits.

Les hauteurs, ouvertures et couleurs sont estimées à partir de vues extérieures. Les photos prises au sol ont permis de comparer quinze des seize refuges. Pour **Cap de la Vall**, la fiche de la cabane était inaccessible. Les [orthophotos du PNOA](pnoa.md) (niveau 20, colonne 526320, lignes 386836 et 386837) montrent la direction du faîtage et une couverture gris vert foncé. Les ouvertures reprennent la disposition du modèle précédent. Leur encadrement reste une interprétation. La Renclusa utilise les pièces Blender. Les autres bâtiments utilisent les formes paramétrées du jeu. Les photos servent de références visuelles. Les matériaux sont calculés dans le [shader](../crates/pyren3d-viewer/src/buildings.wgsl) sans télécharger de texture supplémentaire.

En mode Illustré, de larges nuances de teinte remplacent le dessin de chaque pierre ou nervure. Les angles des façades et les bords des toits sont adoucis, les capteurs solaires regroupés en bandes. Les volets, pignons, porches et formes de toit restent propres à chaque refuge. Le mode Photo garde un relief visuel plus fin sur les matériaux à courte distance.

Au crépuscule, les vitres prennent une teinte ambrée. Quand la distance simplifie la façade, une ou deux lueurs restent visibles à la place des fenêtres, jusqu’à 3,2 km par temps clair. Ces lumières décoratives ne renseignent ni sur la présence d’un gardien ni sur la disponibilité du ravitaillement.

En Découverte, des groupes de frontales apparaissent sur certains sentiers longs entre 90 m et 2,25 km, hors vue Carte. Ces marcheurs fictifs avancent à allure normale même quand le soleil accélère. Le relief masque les points lumineux et le brouillard atténue leur éclat. La préférence de réduction des animations immobilise les frontales.

| Référence visuelle | Repères retenus |
| --- | --- |
| [Renclusa](https://commons.wikimedia.org/wiki/File:Benasque_-_Refugio_de_la_Renclusa_01.jpg) | Pignons à redents, capteurs, [porche ouvert](https://commons.wikimedia.org/wiki/File:Refugio_de_la_Renclusa_20170710_160941.jpg), volets verts et bancs |
| [Cap de Llauset](https://aragondocumenta.com/inauguracion-de-cap-de-llauset/) | Deux volumes en V, châssis de toit décalés et bandeau vitré à montants |
| [Vénasque](https://www.refuges.info/point/8640/) et [fiche du projet](https://www.panoramabois.fr/projets/7679) | Grande baie en trois parties sur le pignon en schiste, capteurs sur une partie du toit |
| [Portillon](https://www.komandokroketa.org/Spijeoles/Spijeoles-Portillon.html) | Lucarnes rampantes, bardage sombre, paliers et garde-corps métalliques de l’escalier extérieur |
| [Artiga de Lin](https://www.refuges.info/point/8649/) et [vue d’ensemble](https://commons.wikimedia.org/wiki/File:Refugi_Artiga_de_Lin.jpg) | Pignon en bois et grandes baies côté terrasse, bardage métallique et volets décalés à l’opposé |
| [Hospice de France](https://commons.wikimedia.org/wiki/File:Hospice_de_France_2011.jpg) | Corps étagés, pergola en bois, croupes et volets bleus |
| [Maupas](https://destination-commingespyrenees.com/hebergement/refuge-du-maupas-HLOMID031V501VQF/) | Toit peu pentu, bandeau de volets bordeaux et porte vitrée |
| [Besurta](https://www.refuges.info/point/5853/) et [Ardonés](https://www.refuges.info/point/5851/) | Voûtes métalliques, porte grillagée de La Besurta et tôle claire d’Ardonés |
| [Coronas](https://www.xiruca.com/blog/travesia-circular-benasque-senarta-coronas-araguells-y-creguena) | Auvent profond à trois piliers de pierre, enduit vert pâle |
| [Molières](https://www.refuges.info/point/5393/) | Parois blanches à bande rouge, joints des panneaux, évent et balcon |
| [Lliterola](https://www.refuges.info/point/5847/), [Santa Ana](https://www.refuges.info/point/5874/) et [Pomero](https://www.refuges.info/point/4965/) | Linteau sombre de Lliterola, trappe de Santa Ana et garde-corps de Pomero |
| [Angliós](https://www.refuges.info/point/5878/) et [Cap de la Vall](https://www.pyrenees-refuges.com/cabane/xalet-particular-de-salenques-cap-de-la-vall-1475) | Charpente en bois d’Angliós et toit à forte pente de Cap de la Vall |

Les [modèles](../crates/pyren3d-viewer/src/buildings/sites.rs) sont définis en mètres autour du point du jeu. Les angles des ailes se mesurent de l’est vers le nord. L’altitude suit le maillage effectivement affiché. Le soubassement descend dans le terrain, qui peut masquer une partie de la façade ou laisser apparaître davantage de fondations sur les fortes pentes. Les détails sont visibles à moins de 380 m, les volumes principaux jusqu’à 3,2 km. Un point sans modèle conserve son pictogramme.

Pour vérifier la scène en exploration, ouvrir la recherche avec `/`, choisir un refuge et fermer sa fiche pour observer les façades. La console permet aussi de lancer le survol avec `pyren3dFlyToRefuge("way/220270171")` ou de consulter les identifiants avec `JSON.parse(pyren3dRefugesInfo()).markers`.

## Intérieurs du mode Aventure

Le [parcours en salle](aventure-marche.md#se-déplacer-dans-le-refuge) utilise six modèles Blender. Les photos publiques servent à reconnaître le mobilier et les finitions. Le comptoir, le banc et le matériel restent des repères communs. Les quatre bâtiments à étage ont un escalier et une chambre témoin. Les deux autres relient les tables au dortoir de plain-pied. La circulation et les dimensions sont adaptées aux contrôles tactiles. Le plan et les horaires du jeu ne décrivent pas les conditions réelles d’accueil.

À **l’Hospice**, le [dossier de la mairie de Luchon](https://www.mairie-luchon.fr/2026/12/08/appel-a-candidatures-relatif-a-lexploitation-de-lauberge-de-lhospice-de-france/) contient les plans du permis modificatif de juin 2009, A&A Architectes, [annexe 1 de la consultation 2026-006](https://www.achatpublic.com/sdm/ent2/gen/ficheCsl.action?PCSLID=CSL_2026_TZoWBQEY-v&v=1&selected=0). Le restaurant s’étend à gauche du hall, avec ses portes-fenêtres, deux poteaux distants de 6,40 m et la cuisine au fond. L’escalier à droite monte à +2,90 m. Le jeu simplifie l’escalier en une volée droite et conserve une seule aile. La distribution actuelle des dortoirs reste incertaine. Le [site de l’auberge](https://www.hospice-de-france.fr/hebergement/) annonce deux dortoirs de six places et un de neuf.

À **la Renclusa**, les [casiers](https://renclusa.com/wp-content/uploads/taquillas.jpg), le [passe-plat](https://renclusa.com/wp-content/uploads/comedor_3.jpg) et les [lits sous les rampants](https://renclusa.com/el-refugio/) sont tirés des vues de l’exploitant. Les positions relatives des pièces, l’escalier et la hauteur du palier sont des choix de conception. La [préparation matinale](https://renclusa.com/reservas/) inspire la carte que Maïa lit à la frontale entre 5 h et 7 h. Les gestes du gardien évoluent également avec l’heure locale du jeu. Ces animations ne déclenchent aucune transaction.

À **Cap de Llauset**, la [figure 66, page 58 du mémoire de Javier Vallés Benlloch](https://riunet.upv.es/server/api/core/bitstreams/42fcf2f5-7de7-4ba3-9f13-3d7d6f6a085f/content#page=58) reproduit les plans de 2016, avant l’achèvement des travaux. Les deux réfectoires et la cuisine professionnelle se trouvent du côté de l’accueil. Le vestiaire, l’escalier et la cuisine libre sont dans l’autre aile. La [liaison à l’étage](https://aragondocumenta.com/inauguracion-de-cap-de-llauset/) et le [mobilier](https://www.guiarepsol.com/es/dormir/como-en-casa/refugio-cap-llauset-montanuy-huesca/) sont documentés après l’ouverture. Le [modèle](../tools/hut_llauset.py) redresse les ailes, laisse la séparation des réfectoires ouverte et montre une seule chambre de six places. Les locaux de service et la cuisine libre ne se visitent pas.

À **Vénasque**, le [projet d’aménagement](https://www.panoramabois.fr/projets/7812) place la salle commune au centre. Les deux [angles](https://cdt31.media.tourinsoft.eu/upload/Refectoire--Refuge-de-Venasque.JPG) de la [salle](https://globefreelancers.com/wp-content/uploads/2023/06/venasque-sauvegarde-182-scaled.jpg) montrent la porte double et les suspensions. Le [Département](https://espace-presse.haute-garonne.fr/pose-de-la-premiere-pierre-et-lancement-des-travaux-du-refuge-de-venasque-samedi-2-octobre-a-8h45-bagneres-de-luchon/) annonçait trois dortoirs de douze places. Le [modèle](../tools/hut_venasque.py) représente un dortoir avec trois alcôves de quatre places et les [couettes bleues](https://cdt31.media.tourinsoft.eu/upload/Dortoir--Refuge-de-Venasque.jpg). La table centrale est raccourcie pour le passage.

Au **Portillon**, les vues de Jan Novak, collection FFCAM, documentent le [claustra et les tables](https://cdt31.media.tourinsoft.eu/upload/SALLE-A-MANGER-DU-REFUGE-DU-PORTILLON-Jan-NOVAK---Collection-FFCAM-42-1900px.JPG) et [l’ardoise au-dessus des guides](https://cdt31.media.tourinsoft.eu/upload/SALLE-COMMUNE-DU-REFUGE-DU-PORTILLON-Jan-NOVAK---Collection-FFCAM-1092-1900px.JPG). Le [modèle](../tools/hut_portillon.py) réunit les deux vues dans une salle continue. L’organisation de l’étage, la liaison avec l’accès d’hiver et les lits restent des interprétations. La porte d’hiver est décorative.

Au **Maupas**, les photos de Jan Novak, collection FFCAM, montrent la [salle en 2018](https://cdt31.media.tourinsoft.eu/upload/SALLE-A-MANGER-DU-REFUGE-DU-MAUPAS-Jan-NOVAK---Collection-FFCAM-1523-1900px.JPG) et les [bat-flancs numérotés](https://cdt31.media.tourinsoft.eu/upload/DORTOIR-DU-REFUGE-DU-MAUPAS-Jan-NOVAK---Collection-FFCAM-2066-1900px.JPG). Les [fanions](https://igertu.blogspot.com/2011/01/20110120-acceso-al-refugio-de-maupas.html) et le [rideau rouge](https://www.camptocamp.org/images/719089/fr/couverture-a-gogo) proviennent de vues d’hiver. Le [modèle](../tools/hut_maupas.py) retient les trois plateformes de dix couchages de la [fiche touristique](https://destination-commingespyrenees.com/hebergement/refuge-du-maupas-HLOMID031V501VQF/). La porte vers le dortoir et l’écartement des tables sont adaptés au jeu.

### Lumière et matières des salles

La salle reprend le **Style visuel** actif à l’entrée. **Illustré** privilégie le bois miel, le bleu des ombres et la lumière chaude des lampes. **Diorama** marque davantage les facettes, simplifie le grain et accentue les couleurs. **Réaliste** conserve les détails des planches, de la pierre et des tissus. Le choix reste celui du paysage, y compris quand le téléphone revient à Illustré. Les intérieurs utilisent des textures locales dans les trois styles.

La fenêtre au-dessus du banc éclaire l’entrée. Les ombres des croisillons, des meubles et de la vaisselle sont précalculées dans Blender sur le sol, le comptoir et les tables. Leur intensité suit la clarté et la météo du jeu. Leur direction reste fixe. Les personnages reçoivent la lumière sans projeter d’ombre mobile. La fenêtre, la bouilloire, la lanterne et le bouquet sont des choix de décor. Le tapis reprend la couleur du refuge et laisse le sol praticable. À Vénasque, la table centrale garde sa place sans tapis.

**Vie du refuge en Aventure**

Le paysage reste visible pendant le chargement. Un fondu relie la vue extérieure au perron de la salle WebGL. La caméra suit le personnage à travers la porte, passe devant le banc et rejoint la position de marche. Le trajet inverse commence depuis la position où le joueur lance la sortie. Les deux moteurs conservent leurs propres coordonnées et leurs modèles du bâtiment.

Au comptoir, le gardien soulève le couvercle, remue la soupe, remplit le bol et essuie le bois. Quand un repas est accepté, le service précède la dégustation. Passer la scène laisse le repas acquis. De jour, Noé entre et échange quelques mots avec Maïa avant de repartir. Leurs répliques apparaissent quand on regarde la table. Les places de la table opposée restent réservées aux visiteurs dont la présence est partagée.

Les animations suivent l’heure locale du jeu. Un voisin occupe une couchette de 20 h à 7 h et un second de 22 h à 6 h. Pendant le sommeil accéléré, les voisins restent dans le champ jusqu’au réveil collectif. La couchette basse près de la cloison reste libre pour le joueur. S’il pleut ou neige, les vêtements suspendus près du poêle s’éclaircissent progressivement en 24 minutes de jeu. Ces horaires et le temps de séchage sont des choix de mise en scène. Ils ne modifient ni les services, ni les affaires du joueur, ni sa récupération.

Les gestes d’ambiance sont échantillonnés au plus huit fois par seconde. La réduction des animations laisse les poses fixes et passe directement aux interactions. La liste 2D et les commandes de repos restent disponibles. Pour contrôler le parcours, lancer `node --test crates/pyren3d-viewer/refuge-*.test.mjs`, puis `node scripts/test-adventure-room.mjs` avec Chromium installé.


Les fenêtres donnent sur un panorama à 360° calculé à la position de chaque refuge. Le relief provient des tuiles de la Maladeta et les contours des lacs proches d’OpenStreetMap. Les arbres, les rochers au premier plan et les couleurs du sol sont des interprétations. La perspective tourne avec le regard, sans parallaxe entre deux fenêtres. Le ciel et les précipitations suivent la lumière et la météo de la partie.

| Photos de référence | Éléments repris |
| --- | --- |
| [Hospice de France](https://www.hospice-de-france.fr/) | Chaises en bois, nappes et rideaux à carreaux, vaisselle, suspensions, carrelage sombre, liseuses et couvertures ocre |
| [La Renclusa](https://renclusa.com/el-refugio/) | Lambris au plafond, sommets gris sur fond blanc, tables de bois et lits anthracite |
| [Cap de Llauset](https://refugiodellauset.es/galeria/) et [couchages](https://refugiodellauset.es/galeria-habitas/) | Pans coupés, bois clair, baies successives, éclairage linéaire et matelas turquoise |
| [Vénasque](https://destination-commingespyrenees.com/hebergement/refuge-de-venasque-hiv-HLOMID031V512PPW/) | Plafond à deux pans, suspensions noires, pin clair et literie bleue |
| [Portillon](https://destination-commingespyrenees.com/hebergement/refuge-du-portillon-hiv-HLOMID031V512PPV/) | Poutres, lambris, bancs, suspensions plates et carrelage gris |
| [Maupas](https://destination-commingespyrenees.com/hebergement/refuge-du-maupas-HLOMID031V501VQF/) | Soubassement moutarde, porte rose et nappes rouges à pois |

### Régénérer les salles

Depuis la racine du dépôt, ces commandes régénèrent les maillages et les cartes d’ombre du jeu. Elles enregistrent aussi trois fichiers modifiables. Retirer les arguments à partir de `--` pour produire uniquement les ressources du jeu. Génération vérifiée avec Blender 5.3.1.

```sh
blender -b --factory-startup --python-exit-code 1 -P tools/huts.py -- /tmp/refuges.blend
blender -b --factory-startup --python-exit-code 1 -P tools/hut_keeper.py -- --save /tmp/gardien.blend
blender -b --factory-startup --python-exit-code 1 -P tools/hut_hikers.py -- --save /tmp/marcheurs.blend
```

Le [buste du gardien](../tools/hut_keeper.py) réunit visage, barbe, bonnet en jacquard, foulard et tablier. Les bras restent animés à partir des appuis sur le comptoir. Si le buste manque, un gardien simplifié assure les mêmes services en 3D. Les [mèches et le col](../tools/hut_hikers.py) suivent les articulations du modèle du sentier. Les mèches apparaissent sur les coiffures sans casquette, le col sur les vestes et les polaires. Pour réexporter les retouches des personnages, ouvrir le fichier avec `blender -b /tmp/gardien.blend --python-exit-code 1 -P tools/hut_keeper.py -- --bake` ou `blender -b /tmp/marcheurs.blend --python-exit-code 1 -P tools/hut_hikers.py -- --bake`.

Dans Blender, laisser la collection `common` visible et activer une seule autre collection à la fois. Pour modifier durablement une pièce, changer [le générateur](../tools/huts.py), [le mobilier commun](../tools/hut_furniture.py), [les objets du panneau et du poêle](../tools/hut_details.py), [le hall](../tools/hut_hall.py), [les salles à manger](../tools/hut_dining.py) ou [les étages](../tools/hut_upper.py) puis régénérer. X va vers la droite en entrant, Y vers le comptoir et Z vers le plafond. Reporter les changements de circulation, les cibles et les points d’approche dans [refuge-layout.js](../crates/pyren3d-viewer/refuge-layout.js). Le plan conserve une marge autour des meubles. L’étage est déplié à l’est pour qu’une position en plan corresponde à une seule hauteur. La caméra suit la pente continue des 17 marches entre X = 1,60 et 6 m, sans secousse à chaque marche. Les deux pièces restent chargées pendant la visite. La première intersection du rayon avec le sol ou un nez de marche fournit la destination exacte.

Pour recalculer les [panoramas](../tools/hut_views.py), installer les [tuiles de la Maladeta](../README.md#generate-the-maladeta-tiles), puis lancer la commande suivante. Ajouter `-- hospice` à la fin pour limiter le calcul à l’Hospice de France. Chaque visite en 3D charge uniquement le panorama de la salle ouverte.

```sh
blender -b --factory-startup --python-exit-code 1 -P tools/hut_views.py
```

Dans [assets/huts](../crates/pyren3d-viewer/assets/huts/), chaque maillage contient un nombre de sommets u16, les sommets (XYZ en millimètres i16, teinte RVB et matériau sur quatre octets), puis les triangles (trois indices u16), en petit-boutiste. L’occlusion ambiante est précalculée sur le mobilier et dans les textures du bâtiment. Chaque lieu charge sa propre texture `shade-<nom>.webp` de 768 × 704 pixels, ou de 832 × 704 pour la galerie allongée de Llauset. Le rouge et le vert portent l’occlusion ambiante, le bleu la part de lumière directe. Les 64 dernières lignes sont réservées au comptoir et aux tables. Le [dessin des enseignes, du tapis et du registre](../crates/pyren3d-viewer/refuge-textures.js) est calculé une fois à l’entrée. Les cartes postales utilisent le panorama local. Ces éléments et l’éclairage final sont visibles en jeu. Le [rendu WebGL 2](../crates/pyren3d-viewer/refuge-scene.js) applique les [textures photographiques](../crates/pyren3d-viewer/assets/CREDITS.md#intérieurs-des-refuges), les enseignes et l’éclairage. Le site se compile sans Blender. Le cache Aventure comprend toutes les variantes.

Un toucher lance un rayon depuis la caméra. Le premier triangle rencontré dans les maillages Blender ou sur le gardien détermine l’action. Une table peut donc masquer un sac. Pour déplacer un meuble interactif, adapter aussi les limites de `roomGeometry` dans [refuge-scene.js](../crates/pyren3d-viewer/refuge-scene.js). Le rendu et la sélection partagent les mêmes tableaux de sommets et d’indices. La recherche ne se fait qu’au toucher ou au clic.

Comparer de jour et de nuit le seuil, les mains du gardien, les tissus à table et les couchettes. Vérifier les trajets et la sélection dans les six salles avec `node --test crates/pyren3d-viewer/refuge-*.test.mjs`. Après installation de Chromium via Playwright, lancer les deux parcours sans compte depuis la racine du dépôt.

- `node scripts/test-adventure-room.mjs` vérifie les déplacements, les gestes à deux doigts, les repères, le tutoriel, les verrouillages et la liste de secours.
- `node scripts/test-refuge-services.mjs` simule les réponses du moteur et teste l’entrée, les huit panneaux, le retour dans la salle et la sortie sans décor 3D.

## Rules per US-20 type (D36-1)

| Type | Water | Food | Conditions |
| --- | --- | --- | --- |
| Refuge gardé | yes | « au refuge » articles of the Sac | in season and 7 h – 21 h, simulated date and time |
| Gîte | yes | yes | same, its own season line |
| Refuge non gardé, cabane | no; pointer to a US-29 point ≤ 100 m (« Source à 60 m · potabilité non garantie ») | no | all year |
| Guarded, closed or out of hours | no | no | « Fermé · gardé … » / « Hors horaires · ouvre à 7 h » |

## Seasons: `refuges-saisons.v1.json` (D36-2)

Embedded verbatim (`ravitaillement/refuges-saisons.v1.json`, `include_str!`).
Every line cites its official source and its consultation date; nothing is
invented. A native test checks it parses and that every `osm_id` exists in
`assets/refuges.geojson` (and every guarded refuge / gîte of the extract has
a line or is listed under `non_verifies`).

| Refuge | Rule | Source (consulted 12 Dec 2026) |
| --- | --- | --- |
| Refugio de la Renclusa | `toute_annee` | renclusa.com, FAM |
| Refugio Cap de Llauset | `toute_annee` | FAM, refugiodellauset.es |
| Refuge du Portillon | `periodes` 2026-05-14 → 2026-10-18 (inclusive), years covered [2026] | refugeduportillon.ffcam.fr |
| Refuge de Vénasque | `enveloppe_approx` 06-01 → 10-15 (« selon conditions ») | refugedevenasque.ffcam.fr |
| Hospice de France and Refuge de Maupas | none (`non_verifies`) | No verified dates in the northern extract |
| Refugi dera Artiga de Lin | none (`non_verifies`) | artigadelin.com publishes no period |

States (`saisons::Etat`, at the Europe/Paris wall clock of the simulated
second):

* `toute_annee`: in season every day;
* `periodes`: inside a period → in season; a covered year outside every
  period → « Fermé · gardé du 14 mai au 18 octobre 2026 »; a year not
  covered (2027) → « Ouverture non vérifiée »;
* `enveloppe_approx`: inside the envelope (any year) → « Ouverture non
  vérifiée », never « ouvert »; outside → « Fermé · gardé de début juin à fin
  septembre/début octobre (selon conditions) »;
* no line → « Ouverture non vérifiée » (treated like a source without a
  potability tag);
* in season: « Gardé · ouvert jusqu'à 21 h » from 7:00:00 to 20:59:59,
  « Hors horaires · ouvre à 7 h » from 21:00:00 (D36-3; the file carries the
  same hypothesis, a test checks they agree). An unverified refuge has no
  hours (its opening is unknown).

In December 2026: Renclusa and Llauset open 7 – 21 h, Portillon and Vénasque
closed, Artiga de Lin « Ouverture non vérifiée ».

Determinism: the state depends only on the simulated date and time and on
this versioned file; its version is part of the « entrées identiques » of
the ghost (US-32), like the weather scenario version. The card shows the
source: « saison : refuges-saisons.v1.json · source : Refugio de la Renclusa
(site officiel), consulté le 12 déc. 2026 ».

## By hand (Trail Réaliste)

* Radius 30 m around the OSM point (the extract stores the node, or the
  centre of the building); the proposal disappears beyond 40 m (hysteresis,
  D36-4). Markers within 500 m, Réaliste only: the US-20 pictogram and a cyan
  « eau » dot when open.
* The card (glass, top centre under the pill, `#rv-host`): name, type, state
  pill, distance, service hours hypothesis and season source, water bar
  (« 0,2 L sur 1,0 L · 2 contenants à remplir »), the « au refuge » articles
  planned here with their mode, energy and fluid balance; buttons « Remplir
  l'eau · 2 min 40 », « Eau et ravitaillement · 10 min 40 », « Ignorer »
  (Échap). Not a pause, not a lock: leaving the radius closes it. Mouse, Tab
  and Entrée; no new key.
* Unverified: the same card with « Ouverture non vérifiée · vous pouvez vous
  ravitailler quand même » (amber pill). Closed / out of hours: an
  information pill only. Non-guarded / cabane: « ni eau ni nourriture
  garanties » and the US-29 point within 100 m (distance, potability).
* Stop (D36-5): 120 s access + 20 s per container to fill (the US-32 value,
  `hydratation.remplissage_s_par_contenant`, not copied), + 480 s for the
  resupply. Immobile (`Realiste::standing_still`), in the total time, not in
  the moving time. A progress bar replaces the card; Space pauses (the run's
  pause); a direction key interrupts it: each container is filled at the end
  of its 20 s (water poured is kept), the purchases are made at the very end
  (not made when interrupted).
* Once per passage in the radius: used or ignored, the proposal comes back
  only after leaving beyond 40 m. A run started inside a radius (« Départ :
  refuge gardé · eau disponible » in the Sac) offers nothing at « Prête » nor
  until the runner leaves; it reappears at the return of a loop.

## Resupply effects

« consommé sur place »: the portions enter the US-28 gut pool at once
(counted with the other intakes, « apports par article »); « emporté »: the
article joins the run's stock with its mass (`carried_kg`) and is eaten by
hand or by the plan later. The ghost works on a copy: the Sac is never
consumed (US-32).

## Autoplay (US-32) and ghost (D36-7, D36-8)

The route profile (D32-16) lists the refuges within 30 m of the route, one
entry per passage (30 m in, 40 m out), at its nearest metre — no detour —,
with their type (`RouteProfile::enrich_refuges`). Their state is computed in
the step at the simulated second: a refuge closes at 21:00:00 during a run,
identically at ×1, ×50 and in the ghost.

| Domain | Automatique | Pause on alert |
| --- | --- | --- |
| Remplir au refuge | open, water left < 75 % of the capacity: full refill, 2 min + 20 s per container | unverified: « Refuge : ouverture non vérifiée · se ravitailler ? » |
| Se ravitailler | « au refuge » articles for this refuge or « premier refuge gardé ouvert »: + 8 min, once per refuge per passage | closed where purchases were planned: « Refuge fermé · achats prévus impossibles » |

« Me demander »: each opportunity is an alert (« Refuge ouvert · remplir et
se ravitailler ? »). The ghost gives the default resolution (nothing taken)
and lists « 1:10 · Refugi dera Artiga de Lin · ouverture non vérifiée · non
utilisé » and « 2:05 · Refuge de Vénasque fermé · achats prévus non faits ».
Its stops are immobile timestamped `<trkpt>` (one per simulated second, like
every second of a ghost); the GPX description adds nothing from the profile.

## Counters and bilans (D36-9)

* Sac, Eau: « Points d'eau sur l'itinéraire : 3 · 2 sources, 1 refuge », then
  « dont 1 source « potabilité non garantie » · 1 refuge à ouverture non
  vérifiée »; a refuge closed at the estimated passage (start + US-27
  estimate spread along the route) is not counted and listed apart
  (« Refuge de Vénasque : fermé à 16 h 10 »).
* Bilan, Hydratation: « 2 remplissages · source à 1:12 · Refugio de la
  Renclusa à 2:05 (2 min 40) » and « à proximité, non utilisés » with the
  refuges. Alimentation: « Ravitaillement au refuge : 1 · 60 g · Refugio de la
  Renclusa à 2:05 (8 min) ». Events « Refuge · eau », « Refuge ·
  ravitaillement », « Refuge fermé », « Ouverture non vérifiée ». Totals equal
  the sum of the events (`bilan::RefugesBilan`, stored with the bilan).
* Ghost mini-summary: the Déshydratation line mentions « remplissage au
  refuge : … à 2:05 »; refuge alerts listed with their time.
* Découvrir (US-27): the filter « Point d'eau sur le parcours » counts the
  refuges open at the estimated passage; badge « Ravitaillement possible :
  Refugio de la Renclusa ».
* Sac hourly band (US-35): the guarded refuges are stops of the plan.

## « Au refuge » in the Sac (choice 36.1 C)

Sub-section of the Alimentation column: name, carbohydrates per portion,
type (glucose / glucose + fructose), mass, quantity, mode (« consommé sur
place » / « emporté ») and target (a guarded refuge or gîte, or « premier
refuge gardé ouvert »). « + Ajouter au refuge… » offers « Personnalisé »
(blank, nothing filled in), the Sac's own articles (their typed values
copied) and the « Catalogue » group: since US-38 it lists the Alimentation
entries of the catalogue of real products
(`crates/pyren3d-viewer/donnees/catalogue-equipements.v1.json`, fetched at
runtime; verified entries only, not retired, decision 38.2 A; see
[`catalogue.md`](catalogue.md)), a choice copying its values (name,
carbohydrates, type — `non_precise` read as glucose only —, mass). The
interim empty hook `catalogue-aliments.v1.json` of US-36 is removed; the
picker hides the group while the catalogue is not loaded. Stored under its
own local key `pyren3d.sac.au_refuge.v1` and the
nullable column `public.sac.au_refuge` (migration
`supabase/migrations/20261212120000_au_refuge.sql`, additive and idempotent,
owner-only RLS of `public.sac`, nothing granted to `anon`); an account whose
table predates it keeps the articles on this device with a discreet message.

## Hooks

* `pyren3dRefugeInfo()`: seasons file, sites, near refuge (state, pill,
  distance, handled, departure), card kind / text / buttons, stop, water,
  intake, carried mass, the route's refuges, the refuge events, unused.
* `pyren3dRefugeSet({ teleport: { refuge, distanceM }, time:
  "2026-12-12T20:59", action: "water" | "supply" | "ignore" | "interrupt" })`
  — `time` sets the simulated time of a started run, else the start of the
  next one (`null` clears).
* `pyren3dSacSet({ auRefuge: [...], auRefugePreset: "perso" | "sac:0" |
  "cat:<id>" })`, `pyren3dSacInfo().auRefuge`, `.routeWaterLines`,
  `.refugeDepart`.

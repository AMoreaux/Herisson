# Végétation et rochers (US-21)

Le [guide du relief rapproché](massif.md#jouer-dans-le-moteur-webgpu) décrit les dalles LiDAR et les pierres supplémentaires du style Réaliste.

Illustré and Diorama share the illustrated vegetation rules. Réaliste uses the
photo rules below. Changing between the two rule sets regenerates nearby
vegetation. All styles use mapped crowns on the Maladeta.
All three styles draw snow directly on the terrain. The raised névé patches
described below are reserved for the legacy Relief rule. They obscured the
photographed ice and left a visible stipple on distant slopes.


Procedural 3D elements near the ground: trees (pin à crochets, sapin
pectiné, hêtre, pin sylvestre, three variants each, and snags), blocks,
scree clasts and névés. They serve the views close to the terrain and fade
out in a high Carte view, so the massif is not bristled and the forest
already on the orthophoto is not drawn twice.

| Part | Where |
|---|---|
| Every number of the spec (grids, jitter, z_eff, densities, exclusions, LOD, fades, mode factors, heights, regulator, range rule, storage keys) | `crates/pyren3d-terrain/src/vegetation/spec.rs` |
| Switch, density, V key, seeded random numbers, smoothstep, z_eff | `vegetation/mod.rs` |
| Orthophoto classification | `vegetation/photo.rs` |
| Placement, exclusion corridors | `vegetation/place.rs` |
| LOD bands, crossing weights, hysteresis, mode factors, height visibility | `vegetation/lod.rs` |
| Frame-time p90, regulator, 1 500 ↔ 3 000 m range | `vegetation/regulator.rs` |
| Procedural meshes | `vegetation/mesh.rs`, `vegetation/mesh/branches.rs` |
| OSM areas (water, glacier, scree, rock, forest, roads) | `crates/pyren3d-terrain/src/osm_areas.rs` |
| Frame loop: plan, generation, snapping, LOD lists, draws, info hook | `crates/pyren3d-viewer/src/app_vegetation.rs` |
| Pipeline, instance buffer | `vegetation_gpu.rs`, `vegetation.wgsl` |
| Quality presets, density, `window` hooks | `graphics.rs`, `vegetation.rs`, `relief.css`, `index.html` |
| Classification hook on the composited photo | `ortho_gpu.rs` (`place`, `classify_pending`) |
| Understory tint | `shader.wgsl` (`canopy_weight`, `frame.veg`) |

Everything in `pyren3d-terrain` is pure and tested natively (`cargo test -p
pyren3d-terrain vegetation osm_areas mesh_height`).

## Arbres de la Maladeta

Les styles Illustré, Diorama et Réaliste utilisent le même [index des couronnes](../crates/pyren3d-terrain/src/vegetation/maladeta.bin).
Il couvre le carré du terrain, soit 20 km de côté autour de 0,615° E et
42,66° N. Ce carré inclut la marge latérale du rectangle jouable de 377 km².
Les positions et les hauteurs sont arrondies au mètre. Une cime détectée
peut réunir plusieurs arbres ou correspondre à une branche. Les cartes forestières
décrivent la composition des peuplements. L’affectation d’une essence à une
cime précise et la forme de sa couronne restent des estimations.

La première passe utilise le masque [ESA WorldCover 2021 v200](https://esa-worldcover.org/en/data-access)
et retient la classe 10 (arbres), soit 32,25 % du carré. Sa résolution d’environ
10 m peut masquer les arbres isolés et les petites trouées. La
[seconde passe](#arbres-hors-du-masque-forestier) recherche les cimes omises.
Les deux passes utilisent les mêmes hauteurs reprojetées sur la grille du jeu
par la méthode du plus proche voisin.
En cas de recouvrement, la première source valide du tableau l’emporte.
Une hauteur mesurée de zéro préserve une clairière, même si le satellite y
prédit de la végétation.

| Source de hauteur | Surface retenue | Sommets de couronnes |
| --- | ---: | ---: |
| IGN LiDAR HD, France | 102,2951 km² | 213 283 |
| ICGC, Catalogne | 71,1886 km² | 193 199 |
| IGEAR, Aragon | 225,6357 km² | 585 879 |
| Estimation satellite Meta/WRI | 0,8782 km² | 2 687 |
| Sans hauteur, hors masque arboré | 0,0025 km² | 0 |

Sur les 400 km², 399,12 km² (99,78 %) disposent de données LiDAR.
Sur 995 048 cimes détectées, 992 361 proviennent de ces relevés et 2 687
de l’estimation satellite. La hauteur médiane est de 15 m.

En se limitant au rectangle jouable de `tiles/index.json` (0,50° à 0,73° E,
42,57° à 42,75° N), on obtient 930 893 cimes, dont 928 514 issues du LiDAR.
Les cellules de 1 m dont le centre tombe dans ce rectangle couvrent
377,08 km². Le LiDAR en couvre 99,79 %.

Les surfaces incluent l’eau, les rochers et les prairies. Les statistiques
de détection, de peuplement et de diamètre portent sur les 995 048 cimes de
la première passe, avant le contrôle photo et les exclusions du jeu.

Le modèle français de hauteur inclut aussi des objets non végétaux. L’ICGC fournit les hauteurs de végétation
et la couverture du sol. En Aragon, on soustrait au retour de végétation
le plus haut (classes 3 à 5) la moyenne locale pondérée des points de sol
(classe 2, rayon de 5 m). La pente, la rareté des points de sol sous les
arbres et les dates différentes des acquisitions limitent la précision.

Le détecteur écarte les hauteurs supérieures à 45 m et les estimations satellite
inférieures à 5 m. Dans chaque voisinage de 7 × 7 m, il recherche un maximum
de la somme des hauteurs sur 3 × 3 m. Les ex æquo sont départagés par la
position dans la grille. Le centre doit atteindre 4 m, avec au moins un voisin
non nul et une moyenne d’au moins 3 m. On garde le point le plus haut du même
fournisseur dans ce carré de 3 × 3 m. Au-dessus de 2 450 m sur le GLO-30, le
risque de confondre un ressaut rocheux et un arbre justifie un retrait par
précaution. Ces seuils sont des choix de rendu.

### Essences et peuplements

Le [croisement géographique](../tools/massif/forest_stands.py) utilise le centre
de la cellule de chaque cime. Les 513 polygones français et les 391 peuplements
espagnols couvrent 947 422 cimes (95,21 %). Le MFE25 prime pour les 180 cimes
couvertes par les deux pays au voisinage de la frontière. Les cartes des
peuplements et les sources de hauteur ont des limites différentes.

| Information retenue pour le rendu | Carré de 400 km² | Rectangle jouable |
| --- | ---: | ---: |
| Une seule essence indiquée dans le peuplement | 143 125 | 137 160 |
| Essence répartie dans un peuplement mélangé | 627 284 | 579 497 |
| Groupe seulement, par exemple sapin ou épicéa | 177 013 | 169 626 |
| Estimation hors peuplement cartographié | 47 626 | 44 610 |

En France, la [BD Forêt V2](../tools/massif/stands_fr.py) décrit les formations.
La version de 1996 précise certains groupes compatibles à plus de 25 m des
anciennes limites. Pour les mélanges à dominance comprise entre 50 et 75 %,
le rendu utilise le milieu de classe (62,5 %). Il répartit à parts égales
les mélanges sans proportion connue. En Espagne, le [MFE25](../tools/massif/stands_es.py)
donne jusqu’à trois essences par peuplement. Le jeu normalise leurs parts de
couvert pour approximer la fréquence des arbres. Il regroupe les stades de
développement d’une même essence. Le tirage dépend des coordonnées de la
cime et reste stable dans les trois styles. Pour éviter des arbustes de 30 m,
le genévrier commun et le noisetier sont limités respectivement à 10 et 12 m.

Hors polygone, 37 750 cimes empruntent la composition du peuplement de la cime
cartographiée la plus proche à moins de 150 m, en comptant double le dénivelé
dans la distance euclidienne. Les 9 876 restantes utilisent les quatre
familles d’altitude du jeu sur le GLO-30. Ces deux cas sont marqués comme
extrapolés. Les cimes extrapolées ne servent jamais de référence aux suivantes.

### Diamètre horizontal et rendu

Pour chaque sommet LiDAR, [le calcul du diamètre](../tools/massif/crown_width.py)
suit 16 directions sur la grille de hauteur de 1 m, jusqu’à 12 m de rayon.
Le lissage gaussien (écart type de 0,9 m, rayon de 2 m) conserve les zéros
mesurés et sépare chaque fournisseur. Un rayon s’arrête quand la hauteur
lissée descend à la moitié de celle du centre (minimum 1,5 m), ou quand
une autre cime devient plus proche. Les rayons qui sortent du relevé ou
n’atteignent aucune limite sont écartés. Le diamètre est la médiane des
paires opposées valides. Il faut au moins quatre paires sur huit et un centre
suffisamment marqué. Les traitements par bandes se recouvrent de 26 m pour
inclure les cimes voisines.

Sur les 995 048 cimes, 983 587 diamètres (98,85 %) proviennent de ces profils,
dont 921 393 sur le rectangle jouable. Pour 8 774 profils insuffisants et
2 687 cimes satellite, le jeu utilise la médiane des diamètres LiDAR pour
des hauteurs à ±1 m. La médiane globale vaut 8 m. La quantification à
25 cm est un choix de stockage. La densité des retours, la concurrence entre
cimes et les limites du masque de végétation affectent la précision.

Les 20 essences et les 8 groupes de la palette ont chacun une teinte et un
[port](../crates/pyren3d-terrain/src/vegetation/canopy.rs). Deux coefficients
règlent la hauteur de départ des branches et le relèvement ou la retombée
de leurs extrémités. Par exemple, le noisetier se ramifie bas, le peuplier
noir se redresse et le bouleau verruqueux retombe. Ces choix de dessin
sont des approximations. Le LiDAR ne mesure pas le port de chaque sujet.

Les [maillages](../crates/pyren3d-terrain/src/vegetation/mesh/branches.rs)
partagent quatre structures à trois variantes. Les pins à crochets ont une
flèche courbe et des rameaux ascendants, les sapins des branches étagées
et retombantes. Les pins sylvestres portent des bouquets aplatis en haut
du tronc. Les feuillus gardent leurs fourches quand les feuilles tombent.
Le modèle proche ajoute les rameaux secondaires. Le modèle intermédiaire
garde les axes principaux du houppier.

En Réaliste, les conifères des niveaux Ultra et Cinématique partagent 36
branches principales entre les deux premiers niveaux de détail. Neuf étages
irréguliers reprennent le port de l’essence. Le sapin porte ses branches
basses près du sol, le pin sylvestre les porte plus haut et le pin à
crochets redresse les extrémités. De près, le moteur ajoute 23 branches
et 116 rameaux qui partent à différentes distances du tronc. Deux plans
croisés par bouquet portent des groupes d’aiguilles de longueur variable.
Ils se fondent progressivement dans la silhouette quand le groupe devient
trop petit à l’écran. Les bouquets suivent le mouvement de leur branche.
Les petits jours entre rameaux restent une approximation visuelle.

En Réaliste avec le détail Cinématique, les feuillus portent des groupes
de feuilles orientés dans plusieurs directions autour de chaque fourche.
Les trois variantes reprennent les branches du modèle de base. Le feuillage
proche suit aussi les rameaux secondaires. À moyenne distance, cinq plans
par branche principale suffisent à garder une couronne ajourée, y compris
en survol. Le jeu charge ces maillages à la première utilisation du mode.
En Cinématique, [Blender](../tools/forest-canopy.py) produit une
[texture de feuillage](../crates/pyren3d-viewer/assets/forest-canopy.webp)
de 1 024 × 1 024 pixels. Les deux motifs du haut représentent des rameaux
de feuillu et de résineux. Le [shader](../crates/pyren3d-viewer/src/vegetation.wgsl)
les découpe sur les branches en mouvement et dans les ombres proches.
Les quatre silhouettes du bas remplacent les contours pleins des arbres
lointains. Deux variantes par famille et leur orientation dépendent de
l’arbre. Les trous entre les feuilles laissent apparaître le versant.
Le rouge indique la couverture, le vert la lumière relative et le bleu
les parties ligneuses. La saison et le soleil restent calculés en jeu.

Depuis la racine, `blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/forest-canopy.py`
régénère la texture. La vérifier en été à l’Hospice de France avec
`?paysage&vue=sol&style=realiste&detail=cinema&sun=matin#cam=0.655306,42.719994,1400,184,14`.
Contrôler les trouées, le raccord des branches et le retour des fourches
nues en hiver. Si le téléchargement échoue, le jeu conserve les silhouettes
procédurales et charge les matériaux du sol.

Les silhouettes partagent le diamètre et le port des arbres proches.
La forme exacte des rameaux peut encore changer au passage d’un niveau
à l’autre, surtout en mouvement. Les arbres très éloignés restent moins
nombreux pour limiter le coût du rendu.

Le jeu transmet ces deux coefficients avec chaque arbre sans ajouter
d’appel de dessin. À une hauteur relative `h`, la déformation verticale
vaut `4 h (1 − h) (insertion + port × r²)` où `r` est la distance à l’axe
en rayons de couronne, plafonnée à 1. Le pied et la cime restent fixes.
La silhouette lointaine applique la formule inverse dans le plan de vue.
Le shader transmet l’identifiant du modèle sans interpolation pour qu’un
arrondi à la limite entre deux familles ne change pas la teinte de certains
pixels du feuillage.

Le [calibrage](../crates/pyren3d-viewer/src/crown.rs)
évalue l’envergure moyenne du feuillage dans 16 orientations pour chaque
variante et niveau de détail. Le shader redimensionne le feuillage et les
branches en conservant la hauteur et l’épaisseur du tronc. Le diamètre suit
aussi les vues lointaines, les ombres proches, la visibilité des animaux et
le dégagement visuel des abris. Les obstacles de bivouac au sol restent basés
sur le tronc. Les cimes cartographiées ne deviennent plus des arbres morts
par tirage aléatoire.

### Contrôle des cimes sur les orthophotos

Avant d’écrire l’index, [le contrôle photo](../tools/massif/canopy_photo.py)
compare les 995 048 cimes à la BD ORTHO de l’IGN France pour les hauteurs IGN
et au PNOA espagnol pour les autres sources. Le calcul intervient après
l’attribution des essences et des diamètres pour préserver les arbres voisins.

1. Un carré de 2 km avec 20 m de marge de chaque côté fournit des pixels
   de 68 cm. Autour du centre de la cellule de 1 m, on échantillonne la moyenne
   RVB dans deux disques de rayons 5,44 et 10,2 m. Le cinquième centile doit
   dépasser 110 puis 85 sur 255 et l’écart type rester sous 18 puis 26.
   Le disque intérieur doit aussi avoir un écart type supérieur à 1,6 et une
   moyenne inférieure à 220 pour écarter les aplats et les zones surexposées.
2. Chaque candidat déclenche une seconde lecture centrée sur la cime, demandée
   à 20 cm par pixel. Les carrés de 8 et 14 m doivent rester clairs. Le seuil
   central est plus bas sur les surfaces peu vertes pour tenir compte de la
   texture du rocher. Les zones sombres ou ambiguës conservent leurs arbres.

Sur 88 candidats, 58 sont retirés (45 IGN, 13 IGEAR), dont un déjà masqué par
une route. Les 30 autres restent dans l’index. Les deux lectures utilisent
les mêmes services à des échelles différentes. Les ombres, l’âge des prises
de vue, la perspective et les décalages de terrain limitent la détection.
Ces seuils privilégient les sols dégagés et ne mesurent pas un taux d’erreur.

### Arbres hors du masque forestier

Une rangée entre deux prés ou un petit bosquet peut être entièrement classé
en prairie. La [recherche hors forêt](../tools/massif/canopy_open.py) reprend
les hauteurs LiDAR sur le carré de 20 km de côté, y compris les secteurs
sans arbres dans le premier index. Elle recherche les maxima avant de
consulter WorldCover. Une hauteur satellite seule ne déclenche aucun ajout.

1. Garder les sommets de 7 à 45 m sur arbustes, herbe ou cultures (classes
   20, 30, 40), à 12 m au moins de toutes les cimes de la première passe,
   y compris les 58 cimes retirées. La hauteur moyenne doit atteindre 4 m
   dans le meilleur carré de 3 × 3 m contenant le pic et 2,2 m dans les
   7 × 7 m centrés sur lui. Pour le modèle de surface français, qui inclut
   les bâtiments, ces seuils passent à 5,5 et 3 m. Dans les 15 × 15 m, la
   moyenne doit rester sous 80 % du pic. Seul le même relevé contribue.
2. Écarter les altitudes au-dessus de 2 450 m, les pentes de 40° ou plus
   et les bords sans contexte de mesure. Les [exclusions statiques](../tools/massif/canopy_exclusions.py)
   protègent les sentiers (6 m), routes (9 m), refuges (40 m), eaux (10 m),
   glaciers, pâturages du jeu, rochers et éboulis cartographiés. Un rayon
   de 6 m préserve aussi 19 sites où la relecture des photos a montré un
   doute ou un faux positif probable. Réexaminer ces réserves avec les
   prochaines prises de vue.
3. Sur les orthophotos à 68 cm par pixel, vérifier une dominante verte sur
   9 × 9 pixels et des ombres avec contraste sur 23 × 23 pixels. Le centre
   et au moins 12 des 25 cellules d’un carré de 5 × 5 m doivent satisfaire
   le test. Huit doivent aussi passer des seuils renforcés. Une fenêtre
   avec plus de 5 % de pixels presque noirs ou blancs ne compte pas.
4. Traiter les candidats par hauteur décroissante et écarter les suivants
   à 4 m ou moins d’un ajout déjà retenu. Mesurer les nouveaux diamètres
   sur le LiDAR sans masque. Les diamètres et les peuplements de référence
   de la première passe restent inchangés.

Sur 20 352 candidats LiDAR, 11 679 passent le contrôle photo et 11 468
restent après espacement. Les ajouts se répartissent entre IGN France
(388), ICGC (999) et IGEAR (10 081). Leur hauteur médiane vaut 10 m.
Le rectangle jouable en contient 10 256. Ces nombres comptent des sommets
de couronnes, sans garantir une correspondance exacte avec les troncs.
Les ombres, les décalages entre relevés et les exclusions prudentes des
terrains rocheux peuvent encore masquer des arbres ou produire des
faux positifs. Les 994 990 cimes de l’index précédent conservent leurs
coordonnées, hauteurs, sources, essences et diamètres.

### Index embarqué

Le [lecteur Rust](../crates/pyren3d-terrain/src/vegetation/canopy.rs) lit
la signature `CHM2`, le nombre de taxons sur un octet puis la palette
(famille et trois composantes sRGB par entrée). Viennent ensuite les 6 401
décalages en nombre de couronnes (u32 little-endian). Les 80 × 80 tuiles
de 256 m vont du sud au nord, puis d’ouest en est dans chaque rangée.
Chaque couronne occupe cinq octets.

| Octet | Valeur |
| --- | --- |
| 1 et 2 | Coordonnées est et nord de la cellule de 1 m dans la tuile |
| 3 | Source sur deux bits hauts (0 satellite, 1 IGN, 2 ICGC, 3 IGEAR) et hauteur en mètres sur six bits |
| 4 | Origine sur deux bits hauts (0 extrapolation, 1 groupe, 2 mélange, 3 une essence) et indice de palette sur six bits |
| 5 | Repli statistique sur le bit haut et diamètre en quarts de mètre sur sept bits |

Le moteur embarque 1 006 458 cimes (5 058 011 octets), dont 941 091 dans le
rectangle jouable. Leur chargement ne nécessite aucune requête supplémentaire.
Le rendu traite jusqu’à 32 couronnes par étape. Les chemins, les routes, les
refuges, l’eau, les glaciers et les pâturages gardent leurs exclusions.
Les photos chargées en cours de jeu nuancent les couleurs. Elles ne changent
ni la position ni la hauteur. La densité graphique masque une partie des
couronnes sans en ajouter. Les [obstacles de bivouac](aventure-records.md)
utilisent le même index indépendamment des préférences d’affichage.

### Régénérer les couronnes

Le fichier binaire est versionné. Sa régénération est indépendante de la
compilation du jeu. Conserver le [GLO-30](../README.md#generate-the-maladeta-tiles)
dans `data/cache/` et générer les [tuiles MDT05](../README.md#fine-terrain-mdt05-us-15)
dans `data/tiles/maladeta/`. La pente des ajouts utilise les niveaux 4 et 6.
Prévoir environ 9 Go de téléchargements et plusieurs Go de mémoire.
Depuis la racine, avec Python 3 dans un environnement virtuel, exécuter les commandes suivantes.

```sh
python -m pip install -r tools/massif/requirements.txt
bash tools/massif/fetch-canopy.sh
python -B tools/massif/canopy_fr.py
python -B tools/massif/canopy_es.py --jobs 3
python -B tools/massif/stands_fr.py
python -B tools/massif/stands_es.py
python -B -m unittest discover -s tools/massif -p 'test_*.py'
python -B tools/massif/canopy.py
cargo test -p pyren3d-terrain --lib -- vegetation:: trees_and_blocks_prevent_setup
cargo test -p pyren3d-terrain --bin adventure camp_tests:: -- --ignored
```

Le contrôle conserve dans `data/hd/ortho/` les 95 vues larges utilisées par
les deux passes et les 88 détails de la première passe. Seuls les secteurs
avec des candidats nécessitent une photo. Ces JPEG permettent de rejouer le
contrôle hors ligne. Une requête en échec ou une taille incorrecte interrompt
la génération avant l’écriture de l’index. Pour actualiser les photos, utiliser
un dossier de cache neuf et comparer les retraits avant de publier.

Les GeoJSON des peuplements, les rasters et `canopy-sources.tif` restent dans `data/hd/`. La carte des sources conserve la source de chaque mètre carré, y compris les zéros
(255 pour une donnée absente). Pour actualiser un relevé, repartir d’un
cache distinct. Contrôler les surfaces, la hauteur médiane et les nombres
par source avant de remplacer la version du jeu.

### Crédits des couronnes

- [BD ORTHO](https://data.geopf.fr/wms-r?SERVICE=WMS&REQUEST=GetCapabilities) © IGN France, Licence Ouverte 2.0.
- [PNOA](https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&REQUEST=GetCapabilities) © Instituto Geográfico Nacional de España, CC BY 4.0.

- Source IGN – [BD Forêt version 2](https://inventaire-forestier.ign.fr/spip.php?article646), Haute-Garonne, édition 2019. Source IGN – [BD Forêt version 1](https://inventaire-forestier.ign.fr/spip.php?article647), année 1996. Licence Ouverte Etalab 2.0. Polygones recoupés et classes forestières regroupées.
- Mapa Forestal de España 1:25.000 (MFE25), [Aragón 2023](https://www.miteco.gob.es/es/cartografia-y-sig/ide/descargas/biodiversidad/mfe_aragon.html) et [Cataluña 2016](https://www.miteco.gob.es/es/cartografia-y-sig/ide/descargas/biodiversidad/mfe_catalunia.html). Fuente: © Ministerio para la Transición Ecológica y el Reto Demográfico. Parts de couvert normalisées pour la simulation.
- ESA WorldCover 2021 © ESA WorldCover Consortium, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- LiDAR HD, modèle numérique de hauteur © IGN France, acquisitions 2021–2022, [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/).
- Model d’alçàries de vegetació et model d’elevacions del terreny LiDAR Catalunya 2021–2023 © Institut Cartogràfic i Geològic de Catalunya, CC BY 4.0.
- Fuente: Gobierno de Aragón, IGEAR, LiDAR 2.ª cobertura, vuelo 2021, publicación 2022. Alturas derivadas. La [politique de réutilisation](https://icearagon.aragon.es/portal/politica-privacidad.jsp) indique CC BY 4.0 par défaut. Les métadonnées XML des dalles comportent à la fois `noConditionsApply` et une mention ambiguë sur l’usage commercial externe. Clarifier ce point avant une diffusion commerciale.
- Meta and World Resources Institute (WRI), 2024. [High Resolution Canopy Height Maps](https://registry.opendata.aws/dataforgood-fb-forests/), v6. Source imagery © 2016 Maxar, CC BY 4.0. Hauteurs extraites, filtrées et arrondies.
- Relief Copernicus GLO-30, mêmes crédits que le terrain du jeu.

## Placement procédural

The procedural tree rules below apply to synthetic worlds without the Maladeta index. Rocks and snow still use these rules on the massif.

* Fixed 256 m tiles of the local frame (column = ⌊x / 256⌋, row = ⌊y / 256⌋,
  x east and y north from the projection centre, which never moves). Seed =
  hash(column, row, type, generator version `GENERATOR_VERSION`).
* Candidate grids: trees 3 m, blocks 6 m, clasts 1.2 m (two draws per cell:
  0.8 / m² needs more than one per 1.44 m²), névés 5 m. Each candidate moves
  by up to ±45 % of the step on each axis. It is kept when its rank `u`
  (in [0, 1[) is below `p(x)`; the stored `key = u / p` is compared with the
  density at draw time, which is exactly `u < p × density`. Lowering the
  density therefore only removes elements and never moves one; the
  elements of a tile are sorted by key, so a density is a prefix.
* Effective altitude `z_eff = z + Δ · n · smoothstep(5°, 20°, θ)` (n = +1 on
  a north-facing slope, −1 south; Δ = 120 m trees, 250 m névés, 0 blocks).
  All transitions are smoothsteps.
* Trees: dense forest fades like the Relief palette (2 100 m ± 75 m, slope
  35° ± 4°); isolated pines to z_eff 2 230 m ± 60 m (≈ 2 350 m on the south,
  ≈ 2 110 m on the north). With Photo: `p = canopy
  cover × model envelope × 0.7`; zero on photographed grass, snow or water,
  even inside an OSM forest polygon; half the Relief rule in an undetermined
  cell (confidence < 0.6) or a shadow. Relief, or no photo yet: OSM
  forest/wood polygons (60 %), model forest elsewhere (25 %), isolated pines
  (5 %), × 0.15 on OSM scree or bare rock. Species by z_eff (beech and Scots
  pine low, fir in the middle, hook pine up to the tree line); 3 % of the
  pines above 2 100 m are snags.
* Blocks: 4 / ha background, 60 / ha in a mineral zone (photo rock or
  mineral; Relief: OSM scree / bare rock or the palette's rock weight), 120 /
  ha at the foot of a cliff (ground rising faster than tan 45–55° within
  25 m), none above 40–50° of slope.
* Scree: slope 22–42° (smooth edges), 0.8 clast / m² on sure scree, generated
  in 64 m sub-tiles within 120 m of the camera.
* In the illustrated style, high mineral slopes have clusters of larger
  blocks aligned roughly along the contours, with scattered chips in between.
  Each scree instance draws a split slab and a chip in 20 triangles. Nearby
  fragments vary in size together. The trail exclusion still limits block
  size. These are visual features shared by the illustrated views and do
  not change collision, GPS routes or the elevation model. The granite
  shading fades under snow and as the facets become smaller than a pixel.
* Névés (decision 17): in Photo only on sure snow (class snow
  ≥ 0.7 confidence, patch ≥ 50 m²); in Relief, and on any tile without photo
  (Relief fallback), from z_eff (Δ = 250 m, limit 2 800 m ± 100 m), slope
  (35–50°) and concavity (ground below the mean of its neighbours at 15 m);
  never on an OSM glacier; thickness 0.3–1.2 m; not affected by the density.
* The analysis of the terrain (altitude, slope, aspect, cliffs, hollows)
  reads only the GLO-30 base levels, which are loaded at start and never
  leave: placement does not depend on which MDT05 tiles happened to be
  loaded. The drawn height comes from the drawn mesh (see LOD).
* Generation runs on the main thread, row by row, within a shared budget of
  about 1 ms per frame (`GENERATION_BUDGET_MS`) together with the photo
  classification. **Deviation**: the spec plans a worker; the app has none.
  A 256 m tree tile costs ≈ 1.3 ms natively.
* Each type is generated only where it can show: trees out to the tree
  range, blocks to 300 m, névés to their draped range, scree to 120 m (each
  with its own seed, so the result is the same as a whole tile). Trees are
  kept on the CPU nearest first, up to twice the instance budget; farther
  tiles wait. No persistent instance cache (decision 20).

## Classification of the orthophoto

The placement reads the same photo the terrain shows. When `ortho_gpu.rs`
writes a WMTS tile into its layer (PNOA, or the PNOA + BD ORTHO composite of
US-17b), zooms 13 to 17 are queued and classified a few rows per frame into a
`PhotoGrid`: cells of about 2 m (2 × 2 px at z17), each with a class (canopy,
grass, rock, mineral, snow, water, shadow), a confidence and a canopy weight,
plus a 16 × 16 mean colour. No GPU read-back. A cell is classified on its
mean colour; separate starting thresholds for PNOA and BD ORTHO
(`PNOA_THRESHOLDS`, `BDORTHO_THRESHOLDS`; a cell takes BD ORTHO where PNOA had
no coverage before the composite). Below 0.6 the cell is undetermined and
the density there is halved. Sure-snow patches of ≥ 50 m² are flagged per
tile (a patch cut by the tile edge only counts its part: safe side).

Placement reads the finest classified zoom ≤ 17 (finer zooms are ignored so a
tile does not change as the camera comes closer). A tile placed without
photo uses the Relief rules and is placed again 600 ms after a photo (or a
finer one) arrives over it, later while the camera is within 150 m.

## Sources and priority

Outside the mapped tree layer, the ortho decides the nature (vegetation, mineral, snow, water). OSM decides
the sub-type (scree or rock, forest) and the water and glacier outlines. The
model (altitude, slope, aspect) is the fallback. In Relief: OSM, then the
model, no photo understory.

## Exclusions

Void, then a smoothstep ramp of the keep probability:

| Object | Void | Ramp |
|---|---:|---:|
| Trail (US-19), also when hidden with L | 2.0 m | 6.0 m |
| Road or track (trails extract non-path ways, `osm-areas` roads) | 5 m | 9 m |
| Refuge (US-20) | 25 m | 40 m |
| Lake (OSM outline; nothing inside) | 4 m | 10 m |
| Photo point | 6 m | 12 m |
| GPX track, while loaded | 1.5 m | 4 m |

A change of the exclusions (trails or areas loaded, a photo or a track added
or removed) regenerates the
tiles, nearest first, the old elements staying until replaced.

## LOD, fades and visibility

| | Au sol (× 1.0) |
|---|---|
| Trees | full mesh 0–80 m (≤ 1 500 triangles), simplified 80–250 m (≤ 120), impostor to the range, off beyond |
| Snags | full 0–80 m, simplified to 250 m |
| Blocks | ≥ 2 m to 300 m, smaller to 150 m |
| Clasts | volume to 70 m, then draped (flattened) to 120 m |
| Névés | volume to 500 m, then draped to 1 500 m |

* Vol × 0.8 and Carte × 0.7 scale every distance. Each transition spans
  10 % of the threshold (at least 5 m) with ±3 % hysteresis. A stable value
  derived from each tree’s orientation selects one whole tree or snag across
  adjacent bands. Both bands use the same value and complementary comparisons.
  This prevents the dotted outlines left by the former screen-space mask where
  the two meshes did not overlap. Individual switches can be visible in motion.
  Meadow plants shrink toward their roots at the range limit.
* In Réaliste, stones and scree shrink toward their anchors as whole objects.
  Their estimated diameter in render pixels accounts for distance, vertical
  field of view, render height and the flattening of distant scree. Below
  8 pixels they taper off. The shader removes the whole stone when its
  reduced diameter falls below 3 pixels. This avoids isolated dark specks
  and holes through nearby gravel. Small stones may disappear before the
  configured range. Illustrated rocks and legacy snow patches retain their
  4 × 4 Bayer mask.
* Near the camera elements fade between 2.0 m and 0.8 m (no collision,
  decision 16). They are invisible to picking and to « Voler jusqu'ici »
  (both read the heightmap).
* Carte and Vol: by height above ground, trees 400–1 200 m, rocks 150–500 m,
  névés 800–1 500 m (whole instances thin out, stable per instance); from
  1 500 m nothing is drawn and the terrain is untouched: identical images
  with the switch on or off.
* Elements stand on the drawn terrain: their height is the drawn mesh's
  (same triangles, `mesh_height`), re-snapped when the drawn tiles change;
  trunks go 6 % of their height into the ground, stones and slabs follow the
  slope.

## Rendering

* One instanced pipeline; per draw a 256-byte uniform (dynamic offset); all
  instance lists in one vertex buffer bound with a byte offset. One draw per model × LOD: 12 tree
  models × 2 meshes + 1 impostor draw + 2 snag + 3 block + 1 clast + 1 névé
  plus up to five draws for meadow plants, cliffs and gravel, for a total of
  **40 draw calls at most**. At most 45 000 instances, nearest
  tiles first.
* Lit like the terrain (sun, sky, bounce, US-18 haze), no hillshade. Elements
  **receive** the US-18 cast shadows (trees within 150 m, blocks within 60 m,
  × 0.5 at regulator step 1). **Deviation**: they do not cast into the
  US-18 shadow map. That map covers every drawn tile (10 m and more per
  texel) and is only redrawn when the sun or the tiles change; a tree would
  be about one texel and would force a redraw on every move.
* **Deviation**: the impostor is one camera-facing quad per tree with an
  analytic silhouette per species and a rounded, lit normal, not an 8-view
  lit billboard atlas (no texture baking at run time).
* Crowns sway slightly, off with `prefers-reduced-motion`.
* Photo: an element's tint is 60 % the photo under it (16 m mean)
  and 40 % its base colour. Under the 3D trees the photographed canopy is
  darkened × 0.55 and desaturated × 0.6, weighted by the trees' opacity
  (height visibility × density), out to the drawn tree range, and nothing
  beyond it (`frame.veg`, `canopy_weight` with the PNOA thresholds). Relief:
  base colours, no photo understory.

### Cinematic foreground in Réaliste

Near the ground, `src/cinema.rs` in the viewer adapts the shapes and proportions
from `tools/massif/alpine.mjs` and `world.mjs`. The conifers retain their
original tree positions and sunlight. The [branch geometry](#diamètre-horizontal-et-rendu)
shares its main axes across detail levels.
Grass and gravel use a 50 cm lattice in Ultra and a 25 cm lattice in Cinematic.
Grass has shorter blades near the path. Small gravel
uses the low polygon count of the clast mesh. Fractured granite uses face normals.
A local 32 m contact map stores stone occlusion in red and an approximate canopy
footprint in green. A pattern of gaps sampled on a 75 cm grid relative to
each trunk lets light through without shifting when the map recentres. The
core stays dense and the footprint uses the measured crown diameter where
available. Sampling along the sun direction produces soft shadows on the
ground, grass and rocks. This is separate from the terrain shadow map.

En Ultra sur ordinateur près du sol, les vues Sol et Trail utilisent les
seuils de 90 m et 275 m aux deux premiers paliers du régulateur. L’herbe
porte alors à 21 m.

En Cinématique, sous 45 m de hauteur hors mode Carte, le
[réglage de distance](../crates/pyren3d-viewer/src/cinema_range.rs)
pilote les seuils des arbres. Pour une distance de référence D, le jeu passe
au modèle intermédiaire vers 0,5 × D, à la silhouette vers 1,5 × D et arrête
le dessin à 8 × D au plus. Par exemple, à 150 m, les seuils sont 75 m, 225 m
et 1 200 m. L’herbe porte à 0,2 × D et se raréfie progressivement après
15 m. Le réglage automatique ajuste D selon les temps de rendu.
Les limites de densité et le budget commun des instances restent actifs.
Ces changements visuels ne modifient ni les collisions ni les itinéraires.

### Desktop detail in Réaliste

Open the game with `?style=realiste&detail=cinema&vue=sol` and use the Trail
button to inspect the runner. The desktop wardrobe adds attachments in bind
space when the outfit changes. The pack follows the existing stride phase.
In free run the cosmetic vest carries two flasks. In Aventure and timed runs
the visible kit continues to follow the selected equipment.
Fabric grain, dirt, breathing and moisture are visual effects. The character
keeps the original skeleton and the player’s equipment choices. Nearby animals
use additional volumes for ears, hooves and feathers. Their visual pose samples
the loaded LiDAR triangles where available. Sightings and movement still use
the original simulation. Water, glass, stone and canvas react to light in
their existing passes.

Ultra and Cinematic use five [CC0 models](../crates/pyren3d-viewer/assets/CREDITS.md).
Two decimated rock shapes replace a subset of blocks at least 25 cm wide
within the current refinement radius. Pine roots share the closest tree mesh. Dead wood with fern
fronds, flowers and occasional painted posts with cairns replace grass
candidates outside the tread. These placements and markings are fictional
and give no directions. The original slot budget of 40 is retained by sharing
the flower and shrub slots with other styles. Distant trees and small gravel
retain their simpler models.

On desktop, the full-detail trees also supply a one-metre grid of crown
cover. It uses the crown diameters already loaded for drawing. Grass grows
shorter and darker under these crowns. Below 2,140 m, ferns, mossy broken
stumps and fallen logs replace a few grass clumps on suitable slopes, clear
of trails. Their positions are procedural. The shared fern and stump mesh
uses slot 31, available because the photo style paints snow on the ground.
`vegetation.instances.understory` counts fern clumps including those with
a stump. These details add no collision objects.

In Cinematic, nearby sheep and cattle lower their heads in loose groups.
Bells follow the stride, mammals blink, alert isards and marmots turn their
muzzles, and the outer feathers of soaring raptors flex. All motions use
the existing animation clock and pause with it. The simulated animal
positions, habitat boundaries and part counts stay the same.

The little-endian `.mesh` files in `crates/pyren3d-viewer/src/nature/` contain a u16
vertex count, 18 bytes per vertex (three f32 positions, three signed normal
bytes and three sRGB bytes) and triangle indices as u16. Colours come from
the source diffuse UVs before simplification. The meshes ship with the
viewer, with no external model or texture requests during play. Terrain,
LiDAR and imagery still stream separately.

## Regulator and tree range

* Regulator (decision 18), on the p90 of the frame times of the last 2 s:
  above 18.5 ms it steps down, one step per fresh 2 s window: 1 shorter
  element shadows (× 0.5), 2 LOD × 0.75, 3 density × 0.7, 4 impostors capped
  at 750 m, 5 no full mesh. At step 5, still slow: elements kept to 400 m and
  nothing more (≈ 45 fps accepted). It never switches the layer off; the
  panel shows « Simplifié automatiquement pour garder la fluidité ». Not in
  the spec: after 15 s under 14 ms it climbs back one step, so a one-off
  stall does not degrade for good. Frames over 1 s (hidden tab) are ignored.
  Written for any layer; US-18 keeps its own shadow guard.
* Tree range (decision 19): 1 500 m; 3 000 m after 15 s on foot at step 0
  with the p90 under 14 ms for 15 s; back to 1 500 m as soon as the regulator
  leaves step 0 or the p90 exceeds 16.7 ms for 2 s; after a fall, 20 s under
  the rise conditions before a new rise. Vol × 0.8, Carte × 0.7.

## Graphics quality

**Qualité graphique** sets vegetation density together with terrain detail.
Économe uses Léger (35 %), Équilibré uses Moyen (65 %) and Détaillé,
Haute and Ultra use Complet (100 %). Automatique
selects Léger, Moyen (65 %) or Complet as the effective terrain level
changes. Only the preset is stored, under `pyren3d.graphicsQuality`.
A diagnostic override lasts until the next level update or reload.
The OSM credit (`#credit-osm`) shows while the layer is on.

## Debug hooks

* `window.pyren3dVegetationInfo()` → JSON: `enabled`, `density`, `habillage`,
  `rule`, `mode`, `heightAboveGroundM`, `visible`, `instances` (trees full /
  simplified / impostor, snags, blocks, clasts, neves, total, stored),
  `drawCalls`, `triangles`, `tiles` (generated, byKind, pending,
  regenerating, resnapPending), `treeRangeM`, `treeRangeExtended`,
  `distances`, `regulator` (step, p90Ms, floor400, message), `understory`,
  `photoGrids`, `classifyBacklog`, `osmAreas`, `gpuBytes`, `cpuMsAvg`.
* `window.pyren3dSetVegetation(on, densite?)`: `on` true / false (or
  `null` to keep it), `densite` `leger` / `moyen` / `complet`. Returns
  false on a bad argument.

## OSM areas (decision 29)

`crates/pyren3d-viewer/assets/osm-areas.geojson` (≈ 1.01 MB):
1 526 features including 349 water (`natural=water`, incl. lakes, reservoirs,
ponds, lagoons), 19 glaciers, 165 scree, 50 bare rock, 111 `landuse=forest`,
27 `natural=wood` polygons (multipolygon relations assembled, holes kept),
and 805 road and track centre lines (`highway=*` other than the path-like
values, minus the ways already in `trails.geojson`). Header as
`trails.geojson`: `source`, `license: ODbL-1.0`, `attribution: © les
contributeurs OpenStreetMap`, `bbox`.

It is fetched at run time with the US-19 trails, in the same batch
(`trails::load`), under the same credit, and kept in
`TrailState::areas` (`Rc<OsmAreas>`) for US-22: `in_water(x, y)`,
`in_glacier(x, y)`, `shore_distance_m(x, y, max)`, `flags_at`, `rasterize`,
`roads`.

### How to regenerate osm-areas.geojson

Download the raw OSM `/api/0.6/map` tiles (`*.osm`) for the bbox
`0.50,42.57,0.73,42.75`. The API caps one request at 0.25 square degree and
50 000 nodes, so use 20 tiles. Split at longitudes 0.5575, 0.615 and 0.6725
and latitudes 42.605, 42.64, 42.675 and 42.71. Save all tiles in one directory.
For example, fetch the southwestern tile with
`curl -fL -o osmmap/0.50_42.57.osm "https://api.openstreetmap.org/api/0.6/map?bbox=0.50,42.57,0.5575,42.605"`.

Add the complete Garonne relation to that directory before extracting.
The map tiles omit parts of both banks outside the box. Closing them
separately floods the northern approaches to Pònt des Bòrdes and the
Sapertega track in the game. Run from the repository root with Python 3
and its standard library.

```sh
curl -fL -o osmmap/6033472.osm https://api.openstreetmap.org/api/0.6/relation/6033472/full
python3 tools/extract_osm_areas.py osmmap/ \
    crates/pyren3d-viewer/assets/trails.geojson \
    crates/pyren3d-viewer/assets/osm-areas.geojson
```

The script assembles the multipolygon rings, closes any remaining gaps
with straight segments, clips to the bbox plus 0.004°, simplifies with
Douglas-Peucker in metres (lakes 1.5 m, glaciers 3 m, others 4–5 m, roads
1.5 m), drops slivers, and rounds to 5 decimals.

After rounding, `SHORE_EDITS` adjusts the outer rings of [four lakes](massif.md#sentiers-en-bord-de-lac)
where the mapped trail crossed the water. Each entry uses the OSM type,
ID and original coordinates. If an anchor changes, check the new shoreline
against the trail before updating or removing the entry. Keep the inner
rings and the other outer rings of the Montagnette relation intact.
Run `cargo test -p pyren3d-terrain --lib lakeside_paths_stay_on_dry_ground`
to check the trail segments and swimming in the adjacent water.

## Licence

OpenStreetMap data © les contributeurs OpenStreetMap, ODbL 1.0
(<https://www.openstreetmap.org/copyright>). The placement also reads the
PNOA (CC BY 4.0 scne.es) and BD ORTHO (Licence Ouverte 2.0) photos already
credited by US-17 and US-17b.

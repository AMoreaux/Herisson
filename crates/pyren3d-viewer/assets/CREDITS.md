# Asset credits

| File | Source | Author | Licence |
| --- | --- | --- | --- |
| [Forest canopy](forest-canopy.webp) | [Blender foliage and tree silhouettes](../../../tools/forest-canopy.py) | Hérisson | Project assets |
| [Articulated WebGL climber](../climbing/rig-data.js), `climbing/scree.webp` | Original [Blender rig](../../../tools/cliff-rig.py), [face](../../../tools/cliff-face.py) and [scree](../../../tools/cliff-scree.py). | Hérisson | Project assets |
| `climbing/three.js`, `climbing/three.core.js` | [Three.js](https://github.com/mrdoob/three.js) v0.188.0. Trunk copies the licence into `three-license.txt`. | © 2010-2026 three.js authors | [MIT](https://github.com/mrdoob/three.js/blob/r188/LICENSE) |
| [David mesh](../climbing/wall-mesh-data.js), [sky panorama](../../../tools/cliff-sky.py), `climbing/drone-zirben.webp` | [Aerial Blender scene](../../../tools/cliff-drone-zirben.py), reconstructed from the [Rocktopo](https://doi.org/10.5281/zenodo.13838949) survey. Original lighting and surrounding landscape. | C. Bottaro, L.-Y. Chang, D. Thomas, S. Jai, A. Kedich and J. Doornbos, 2024. Adaptation by Hérisson. | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `climbing/drone-elcap.webp`, `climbing/drone-pyrenees.webp` | [El Capitan](../../../tools/cliff-drone-elcap.py) uses the [USGS laser survey](https://doi.org/10.5066/P1YT5RK3) credited below with a synthetic valley. The [Pyrenean wall](../../../tools/cliff-drone-pyrenees.py) is fictional. | Hérisson | Original renders. [CC0](https://creativecommons.org/publicdomain/zero/1.0/) for the USGS data. |
| `climbing/map-*.webp`, [spot heights](../climbing/map-data.js) | [Shaded relief and contours](../../../tools/cliff-maps.py) produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved. | Copernicus | [GLO-30 licence and attribution](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM). The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30. |
| `climbing/climber.webp`, `climbing/head.webp`, `climbing/quickdraw.webp` | Original Blender Cycles renders of the [articulated climber and head turns](../../../tools/cliff-climber.py) and [quickdraw](../../../tools/cliff-quickdraw.py). | Hérisson | Project assets |
| `climbing/kit*.webp`, `climbing/pack*.webp`, `climbing/granite.webp`, `climbing/valley.webp` | Original Blender Cycles renders of the [climbing equipment](../../../tools/cliff-kit.py), [granite](../../../tools/cliff-granite.py) and [mountain landscape](../../../tools/cliff-valley.py). | Hérisson | Project assets |
| `climbing/zirben-*.webp`, [route data](../climbing/zirben-data.js), [surface samples](../climbing/contact-data.js) | [Rocktopo Sensing Mountains Summer School 2024](https://doi.org/10.5281/zenodo.13838949), v1. Cropped aligned laser and photogrammetry data, projected mesh, relighting, adapted route lines and estimated contacts. | C. Bottaro, L.-Y. Chang, D. Thomas, S. Jai, A. Kedich and J. Doornbos, 2024 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| `climbing/elcap*.webp`, [route data](../climbing/elcap-data.js), [surface samples](../climbing/contact-data.js) | [USGS laser survey of the southeast face of El Capitan, May 4, 2022](https://doi.org/10.5066/P1YT5RK3). Gridded surface, interpolated gaps, synthetic shading and fictional climbing line. | S. C. Corbett, B. D. Collins and A. L. Helfrich, 2025 | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `renclusa/*.bin` | Resampled elevations and land cover, La Besurta to La Renclusa | Obra derivada de LiDAR-PNOA-cob3 2022-2025 CC-BY 4.0 scne.es, MDT50cm © IGN/CNIG. Land cover © OpenStreetMap contributors | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for terrain, [ODbL](https://www.openstreetmap.org/copyright) for land cover |
| `adventure-*.webp` | Mountain scenery, cabin and technique illustrations generated for the character, skills and inventory views with OpenAI ImageGen. | Hérisson | Project assets |
| `runner-base.webp`, `runner-trail.webp`, `runner-shell.webp`, `runner-vest.webp`, `runner-alpine.webp`, `runner-tools.webp` | Original full-length illustrations and equipment sprites generated with OpenAI ImageGen from the game portraits and art direction. The [2D renderer](../runner-portrait.js) combines the layers in the inventory. | Hérisson | Project assets |
| `runner-{top,middle,jacket,shorts,shoes}-{m,f}.webp` | [Blender Cycles garment renders](../../../tools/build_runner_clothes.mjs) from the illustrated fabrics and studio shoe meshes for the two inventory poses. | Hérisson | Project assets |
| `runner-gear.webp` | [Transparent cutouts](../../../tools/build_runner_layers.mjs) from the game’s Blender equipment recipes and pole geometry. | Hérisson | Project assets |
| `adventure-studio.bin` | Original [Blender turntables](../../../tools/studio.py) for the dressing room, trail belt, hydration vests and alpine packs. | Hérisson | Project assets |
| `gear-clothes.bin`, `gear-supplies.bin`, `gear-alpine.bin`, `gear-camp.bin` | Original [Blender models](../../../tools/studio_catalog.py) for inventory close-ups. Stylised packaging, equipment and decorative map graphics. | Hérisson | Project assets |
| `app/` | The Hérisson mountain logo was adapted with OpenAI ImageGen from the supplied artwork. The compact mark and installed icons use the illustration above the wordmark. Run `sh tools/render-app.sh` from the repository root to regenerate the web assets, icons and launch screens from `tools/brand/herisson-logo.png` and `app/dawn.svg`. | Hérisson | Project assets |
| `athlete-cretes.webp`, `athlete-sommet.webp` | Original illustrated portraits for the game menus, generated with OpenAI ImageGen. Route charts and maps use the terrain data separately. | Hérisson | Project assets |
| `src/blender/*.mesh`, `gear-parts.js` | Original [refuge details and trail vest](../../../tools/renclusa.py) and [runner, camping and aid station equipment](../../../tools/trail.py) generated with Blender. [Refuge footprint and references](../../../docs/refuges.md) | Hérisson | Project assets |
| `runner.glb` | « Universal Animation Library » (Standard), `Unreal-Godot/UAL1_Standard.glb`, trimmed by `tools/build_runner_glb.mjs`, which also adds a cap and bakes the trail outfit's vertex colours (authored in the script, no other asset) — <https://quaternius.itch.io/universal-animation-library>, <https://quaternius.com/packs/universalanimationlibrary.html> | Quaternius | CC0 1.0 (<https://creativecommons.org/publicdomain/zero/1.0/>) |
| `waterways.json` (built by `tools/extract_waterways.py`), `trails.geojson`, `osm-areas.geojson`, `discover-places.geojson` (built by `tools/extract_discover_places.py`), `water-points.geojson` (US-29, built by `tools/extract_water_points.py`) | OpenStreetMap | © les contributeurs OpenStreetMap | ODbL 1.0 |
| `style-realiste.webp` | Capture du moteur Hérisson, versant espagnol de la Maladeta. Obra derivada de PNOA y MDT05 © Instituto Geográfico Nacional / CNIG. Relief Copernicus et données OpenStreetMap comme ci-dessus. | IGN / CNIG, Copernicus, contributeurs OpenStreetMap | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), crédits du relief dans `tiles/index.json`, ODbL 1.0 |
| `relief.webp`, rendered by `tools/course-relief.mjs` | Obra derivada de MDT05 (1.ª cobertura PNOA-LiDAR) © Instituto Geográfico Nacional / CNIG. Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved. | IGN / CNIG, Copernicus | See terrain tile credits in `tiles/index.json` |
| Weather (US-30): live forecast (`api.open-meteo.com`, fetched by the browser) and the five scenarios of `crates/pyren3d-terrain/src/weather/scenario.rs` (hourly rows of the Historical Weather API, `archive-api.open-meteo.com`, fetched once on 11 Dec. 2026) | Open-Meteo — <https://open-meteo.com/> | Open-Meteo.com | CC BY 4.0 (<https://creativecommons.org/licenses/by/4.0/>), free non-commercial tier (choice 6.9 A) |

CC0 needs no attribution; the runner is credited anyway (US-22, decision 28):
in the Trail dock (« Coureur : Quaternius (CC0) »), in `docs/trail.md` and in
the README.

Open-Meteo requires attribution wherever a value shows (US-30): « Données
météo : Open-Meteo.com (CC BY 4.0) », linked, in the Météo block of
Habillage, under the Réaliste weather pill and in the credits line.

## Bruitages du massif

[sons/massif.mp3](sons/massif.mp3) contient 46 extraits générés pour Hérisson avec OpenAI Sound, découpés, fondus et mixés en mono pour le placement dans la scène. Les chants et les cloches évoquent une ambiance de montagne. Ils ne servent pas à identifier une espèce. Les trois cris du carnet ci-dessous conservent leurs sources et licences propres.

## Carnet naturaliste · sons

Enregistrements de Wikimedia Commons, convertis en MP3 mono avec filtre passe-haut et fondu. Les adaptations audio restent sous les licences indiquées.

* [2006, Murmeldjur BHW 2006](https://commons.wikimedia.org/wiki/File:2006,_Murmeldjur_BHW_2006.ogg), Holger.Ellgaard, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Extrait des 2,45 premières secondes dans `faune/marmotte.mp3`.
* [Mudchute cow 1](https://commons.wikimedia.org/wiki/File:Mudchute_cow_1.ogg), Secretlondon, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/), `faune/vache.mp3`.
* [Sheep bleat](https://commons.wikimedia.org/wiki/File:Sheep_bleat.ogg), Eviatar Bach, [CC0](https://creativecommons.org/publicdomain/zero/1.0/), `faune/mouton.mp3`.

## Accueil

- `home-desktop.webp`, `home-mobile.webp`, `cretes-panorama.webp`, `route-*.webp`, `maladeta.webp` et `tempestades.webp` sont des illustrations de Valentin générées avec Midjourney pour Hérisson.
- `navigation.svg` reprend des icônes Tabler 3.35.0 © Paweł Kuna ([licence MIT](Tabler-LICENSE.txt)).
- `home-routes.json`, `itineraries.json`, `race-trails.json` et `race-archive.json` sont calculés avec les sentiers OpenStreetMap et le relief IGN / CNIG et Copernicus crédités ci-dessus.

## Décor rapproché en mode Réaliste

Modèles [Poly Haven](https://polyhaven.com/) sous [CC0](https://creativecommons.org/publicdomain/zero/1.0/), simplifiés et colorés par sommet dans `src/nature/`.

* [Boulder 01](https://polyhaven.com/a/boulder_01) et [Rock 09](https://polyhaven.com/a/rock_09)
* [Pine Roots](https://polyhaven.com/a/pine_roots) et [Dead Tree Trunk 02](https://polyhaven.com/a/dead_tree_trunk_02)
* [Flower Ursinia](https://polyhaven.com/a/flower_ursinia) utilisée comme modèle générique de fleurs.

### Sol du mode Cinématique

Textures 1K de Poly Haven sous [CC0](https://polyhaven.com/license), couleur, normale OpenGL et occlusion/rugosité/métal.

* [Rocky Terrain 02](https://polyhaven.com/a/rocky_terrain_02) (`cinema/grit-*`)
* [Forest Floor](https://polyhaven.com/a/forest_floor) (`cinema/floor-*`)
* [Rock Face](https://polyhaven.com/a/rock_face) (`cinema/stone-*`)

## Intérieurs des refuges

- `huts/*.bin` et `huts/shade-*.webp` · modèles et ombres créés pour Hérisson dans Blender. Voir [les références photographiques et le générateur](../../../docs/refuges.md#intérieurs-du-mode-aventure).
- `huts/view-*.webp` · [panoramas Blender](../../../tools/hut_views.py) issus du relief du jeu et des rives © les [contributeurs OpenStreetMap](https://www.openstreetmap.org/copyright). Obra derivada de MDT05 (1.ª cobertura PNOA-LiDAR) © Instituto Geográfico Nacional / CNIG. Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved.
- `huts/aneto.webp` · [Glaciar del Aneto desde el Plan d’Aigualluts](https://commons.wikimedia.org/wiki/File:GLACIAR_DEL_ANETO_DESDE_EL_PLAN_D%C2%B4AIGUALLUTS_-_panoramio.jpg), © Manuel Velazquez, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Photo redimensionnée en WebP pour l’aperçu des fenêtres dans le fichier Blender.
- `huts/map.webp` · réduction de la carte `atlas.webp` du jeu pour le panneau mural. Crédits du relief et de la carte dans le jeu.
- `huts/oak_wood_planks.webp`, `huts/rustic_stone_wall.webp` et `huts/brown_floor_tiles.webp` · textures diffuses 1K de Poly Haven converties en WebP, [Oak Wood Planks](https://polyhaven.com/a/oak_wood_planks), [Rustic Stone Wall](https://polyhaven.com/a/rustic_stone_wall) et [Brown Floor Tiles](https://polyhaven.com/a/brown_floor_tiles), [CC0](https://polyhaven.com/license).

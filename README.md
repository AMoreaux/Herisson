# Hérisson

A browser view of the Pyrenees. This repository is the Maladeta massif MVP: a native tool that turns one Copernicus DEM tile (and, near the camera, the IGN MDT05) into a static heightmap quadtree, and a WebGPU viewer that renders it.

The viewer keeps the canvas, the flight controls, ground walking, summit labels, the summit card, desktop search, saved tracks, account sync, and the Copernicus credit.

On desktop, choose **Parcours** then **Tous les itinéraires** to [prepare a trail simulation](docs/preparation-course.md). Compare forecasts before starting and reopen the latest run report from **Athlète**.

For private multiplayer races on the Aneto loop, see [Compétitions entre amis](docs/competition-aneto.md). The race server runs alongside the local viewer and uses the native Rust simulation.

## License

Copyright © 2026 Antoine Moreaux. All rights reserved.

Hérisson is proprietary. Reusing the code, in whole or in part, requires
prior written permission from Antoine Moreaux, including for non-commercial
projects. See [LICENSE](LICENSE) for the full terms and exceptions, and
[asset credits](crates/pyren3d-viewer/assets/CREDITS.md) for third-party licenses.

## Illustré

Terrain detail uses camera clearance above the local elevation range of each available tile. Within a tile, neighbouring elevations guide the mesh diagonal across ridges and gullies. This keeps the same triangle count and uses the existing elevation data. The mobile detail caps still apply.

Under **Réglages → Style visuel**, choose **Illustré** (default), **Diorama** or **Réaliste**. Only Réaliste streams [aerial imagery](docs/pnoa.md). The setting also applies to Parenthèses and is independent of graphics quality. For progressive ground detail in Réaliste, see the [LiDAR pilot and local setup](docs/massif.md#jouer-dans-le-moteur-webgpu).

Illustré estimates terrain occlusion from eight horizon rays per cell, sampled once at startup from the continuous base elevation grid. The four filtered sectors fit in a 256 × 256 RGBA8 texture (256 KiB for Maladeta). One filtered lookup on the terrain estimates sky obstruction and the light returned by the opposite slopes. The reflected colour follows sunlight, cloud cover and snow. This is a landscape-scale approximation, so it does not resolve individual stones or trace light paths. The atlas view keeps its contour colours.

The sun depth map uses only surface triangles, including locally refined ridges. Skirts do not cast shadows. When the graphics governor turns the depth map off, the stored horizon still gives soft directional terrain shadows. Compare `?style=cretes&sun=doree#cam=0.632,42.654,3030,22,-15` with the same view at `sun=matin` and `sun=midi`.

In Illustré, compare `?style=cretes&sun=matin`, `?style=cretes&sun=midi` and `?style=cretes&sun=doree`. The solar direction blends lavender and peach at dawn, turquoise at noon and coral at sunset. Overcast skies mute the contrast between sunlit slopes and cool shadows. The first 85 m stay free of the illustrated haze. Weather fog remains independent. The Rust viewer computes the palette once per frame for both graphics backends, without another render pass.

On mobile, the viewer targets 30 FPS. While moving, the 3D canvas uses at most 1.5 device pixels per CSS pixel. With a steady camera and healthy frame times it can step up to 1.75 after 2.5 seconds and 2 after 5 seconds. The extra resolution is limited to 1.5 million pixels and the screen density. Auto at detail level 1 stops at 1.75. Eco and race broadcasts skip the boost. Motion cancels it, and an overloaded still view waits 30 seconds before retrying.

Trail edges, dashes and dots use fractional pixel coverage. A five-sample screen filter softens diagonal steps and sharpens local detail on both backends. It runs after the 3D overlays and leaves HTML labels alone. Level 0, render ratios below 1 and targets over 4.2 million pixels skip the extra pass. To check the resolution on a phone, compare the width of `#viewport` with its CSS width while panning and after holding still for five seconds.

For a summit view, open `/?style=cretes&meteo=beau-froid&sun=doree#cam=0.6565,42.631,3440,305,-10`. Compare with `sun=midi`. Rounded cloud banks drift with the wind and fade at night or under thick cloud. For backlit edges and shafts of light, try `/?meteo=vent-fort&sun=doree#cam=0.6565,42.631,3440,305,-2`. The sky and distant slopes share directional scattering and highlight compression in their existing passes. The nearest 60 metres stay clear. Sunset warms exposed peaks while a distance and altitude gradient softens lower slopes. This veil is separate from the weather simulation and fades on the contour map. Both renderers use the existing sky and terrain passes.

For a cloud crossing, compare `/?meteo=vent-fort&sun=doree#cam=0.6565,42.631,3440,305,-16` from above with `/?meteo=vent-fort&sun=doree#cam=0.64110,42.69276,2476,145,-9` at Vénasque. A wind-driven upper layer wraps the ridges above the valley inversion. Its altitude stays fixed as the camera climbs. The shader integrates up to four slices on lighter profiles or seven at full shadow quality and low pixel ratios. A single terrain shadow probe lights the upper layer. Clear midday skies skip this layer. The effect is illustrative and does not predict actual visibility.

On desktop open the illustrated planner with `?style=cretes&sun=doree&depart=Moli%C3%A8res#course` on the running viewer. Above the terrain the illustration blends into a contour atlas. The sun follows the selected preset or the actual solar position in real-time mode. The same weather drives exposure, clouds, haze, wet surfaces and precipitation. Fresh snow cover is a visual approximation from moisture and the freezing level, layered over the permanent high-altitude snow pattern.

For a fixed comparison at La Renclusa, use `?style=cretes&sun=midi&meteo=pluie#course`. Replace `pluie` with `beau-froid`, `neige` or `live`. The query does not save a weather preference.

Select a route and choose **Explorer en 3D** for a free run from the planner in flight mode. Use ↑ / ↓ to move and ← / → to turn, Shift to run, left-drag to steer and R to return to flight. **Commandes** restores the full HUD. **Préparer** keeps the standard simulation workflow. Reduced motion skips the animated descent.

Illustré uses the existing OpenStreetMap extract for forest, scree, rock and glacier masks. On first use it rasterizes the areas into a 1024 × 1024 RGBA texture (4 MiB). Material colours and snow vary over the unchanged DEM. Moving cloud shadows use the same wind and cloud pattern as the sky. Reduced motion stops cloud drift and grass sway.

For a moving light comparison, try `/?style=cretes&meteo=vent-fort&sun=midi#cam=0.64110,42.69276,2476,145,-15` and hold the camera still for 20 seconds. Sunlit breaks warm the slopes while sheltered faces stay blue. With detailed shadows off, one broad noise layer still projects the cloud sheet onto the terrain. The sky fades the pattern near the horizon to limit shimmer. These are stylised openings, not a volumetric simulation. Clear and uniformly overcast skies have no moving patches.

The illustrated palette computes face contrast and low-sun warmth once per frame. Terrain, granite blocks and vegetation share the same highlight compression before haze and local lights. The effect fades out at night, under solid cloud and in the contour atlas. It uses existing uniforms and adds no render pass or texture.

At the Pas de Mahomet, use `?style=cretes&sun=doree#cam=0.65644,42.63156,3415,159,-89` and enter Trail. The local visual mesh follows OpenStreetMap way 451568261. Adventure uses a [permanent 4.88 m grid](docs/mdt05.md#permanent-ridge-detail) across the entire massif, including the northern extension. Terrain underfoot follows that grid at every graphics setting. The tapered flanks are a game approximation shared by the rendered triangles and the Adventure simulation. Illustré adds broken granite blocks with vegetation enabled.

Above 1,800 m, the third-person Trail camera samples both flanks at 7 and 18 m. A sustained drop on both sides raises the viewpoint by up to 4.4 m and pulls back by up to 5.2 m, with additional ground clearance as needed. The camera returns more slowly. The automatic lift preserves the saved zoom and eases away during manual input and is disabled with reduced motion.

At the Port de Vénasque, try `?style=cretes&sun=doree#cam=0.64110,42.69276,2453,145,-80` with vegetation enabled. The illustrated pass adds fractured walls and scree within 180 m. The existing rock LOD can hide individual stones sooner. These are artistic additions to the visible surface. They do not change navigation, elevation profiles or collision geometry.

For indirect light, try `/?meteo=beau-froid&sun=doree#cam=0.6565,42.631,3440,305,-12`. The horizon texture stores the height of the blocking terrain in four directions (256 KiB extra). The shader estimates snow or granite from elevation and weather, colours the reflected light and deepens ambient occlusion in enclosed terrain without a second render pass.

For wind in the meadows, compare `/?meteo=vent-fort&sun=midi#cam=0.6519,42.6689,2230,155,-58` with `meteo=beau-froid`. The same wind displacement drives the grass highlights, stem bend and treetops. On bare winter grass the wave is subtler. Try `/?meteo=vent-fort&sun=doree#cam=0.6565,42.631,3440,305,-12` for blowing snow. Only snowy, cold crests can emit plumes. These visual effects respect reduced motion and do not alter the walking simulation.

For a forest view, open `/?style=cretes&meteo=beau-froid&sun=midi#cam=0.6483,42.684,2059,180,-18`. Hook pines have broader, more wind-bent crowns than firs. Six illustrated profiles keep the same leader position in the full and simplified meshes, with at most 132 and 36 triangles respectively. Farther away, two-triangle camera-facing trees approximate the crown width and first branch height. They cannot reproduce each branch or its orientation. Lower trees at clearing edges reuse the same placement candidates. The size variation is artistic and does not model actual forest age.

To inspect the alpine meadow, open `/?style=cretes&meteo=beau-froid&sun=midi#cam=0.6519,42.6689,2230,155,-89` and enter Trail. Illustrated grass, small flowering clumps and low shrubs share a jittered metre grid anchored to the ground. Flowers group by colour below 2,400 m and fade towards winter. Shrubs occupy gentler slopes below 2,220 m. These are stylised habitat rules, not surveyed species. Water, path, rock and snow masks can hide plants after placement.

The viewer uses the remaining instance budget and at most two additional instanced draws for flowers and shrubs. At regulator steps 0, 1 and 2 the grass range is 16, 14 and 11 m respectively. Step 2 also thins plants and stops wind animation. Step 3 and above or relief level 0 disable the layer. The grass, flowers and shrubs counters in `pyren3dVegetationInfo()` count submitted clumps before shader masks and distance fading.

For a ground-level material check, enter Trail at the Vénasque camera above with `sun=midi&meteo=beau-froid`. Look for quartz seams crossing the terrain and blocks, smaller fragments along the edges of the path, and patches of bare stone around outcrops. Each illustrated scree instance contains one slab and two chips within the existing 20 triangles. The smaller gravel, grass strokes and snow ridges are surface shading only. They fade with pixel size and disappear by 44 m. Quartz on large blocks fades by 75 m. Move back to the panorama to check that distant slopes stay quiet.

To add another passage, define a `Pass` in `crates/pyren3d-viewer/src/proximity.rs` with a geographic anchor, a local centreline (east, north in metres), rock stations and a stable seed. Vénasque follows the local OpenStreetMap ways 1245189413 and 398733243. The viewer checks the loaded trail network before placing blocks, samples the visible triangles and shares the existing instance budget. Group consecutive stations by side. A shared mesh joins neighbours 0.5 to 9 m apart, skipping connections near trails. Vénasque adds at most 16 such spans of 48 triangles in one extra instanced draw. In Trail mode the illustrated path has a compact centre and broken gravel edges. Gravel fades by 15 m and the soil pattern by 24 m. The regulator retains the wall candidates and reduces loose stones from 144 to 80 or 32.

Terrain normals use a weighted 3 by 3 height stencil and one-sided slopes at grid edges or missing samples. Illustré blends in the visible triangle normal on steep faces and filters inclined fractures by pixel footprint. Attached slabs share the existing rock instance budget and cliff mesh. They appear on exposed slopes from 50 to 78 degrees outside mapped water, ice, forest and path clearings. With Détaillé or higher, Illustré adds small rock shelves on steep faces of the selected 5 or 10 m terrain grid. The cache uses a 72 m radius around its last viewpoint, tapering from 42 m, refreshed after 16 m of movement with at most one tile upload per frame. Eligible neighbouring triangles share raised edge midpoints. Each becomes at most four triangles with unchanged patch boundaries. Mapped paths have clearance and the custom Mahomet mesh is left intact. The extra height (up to 45 cm) is artistic. Camera grounding, route elevations and collision queries still use the original surface, so off-path feet can intersect a shelf. Check `nearTriangles` in `pyren3dReliefInfo()` for the additional cached triangle count. Lower quality and distant views keep the standard mesh.

Nearby illustrated rocks share a 256 × 256 two-channel contact mask (128 KiB). It follows the instance lists on a half-metre world grid. The core anchors each block, overlapping margins darken crevices, and a short offset follows the sun. The effect fades within the existing rock shadow budget (at most 58 m). It approximates contact on the ground, so stacked surfaces and overhangs are not resolved independently. Inspect `?style=cretes&sun=matin#cam=0.64110,42.69276,2462,65,-32` with rocks enabled.

Snow collects in sheltered pockets beside rocks using the existing contact mask. Fresh snow follows the local weather line or adventure snowpack. High ledges retain alpine snow, and their outer vertices extend under the cap while buried vertices stay put. Blue ice and filtered fissures follow the mapped glacier mask. The fissures fade with distance and snowfall. These effects do not change navigation, collision geometry or actual glacier outlines. Compare `?meteo=beau-froid&sun=midi#cam=0.65644,42.63156,3390,159,-64` and `?meteo=neige&sun=midi#cam=0.65644,42.63156,3390,159,-64`.

Slabs use five cross sections and a recessed face below a projecting lip (48 triangles per instance). On steep exposed rock, some anchors grow overlapping courses of up to five slabs along the contour. Generation stops at drainage cuts, abrupt turns, excluded zones and tile edges. A shared world-space fold aligns the open channels and shaded grooves. At Vénasque and Mahomet, additional authored courses use the same instanced mesh, contact mask and trail clearance checks. The secondary row drops out as the vegetation budget decreases. Broad drainage grooves interrupt the rock layers and darken with surface moisture. This stylized erosion leaves elevation, routes and collisions unchanged. Neither the fractures nor the slabs are surveyed geology. Compare the morning view at `?style=cretes&sun=matin#cam=0.64110,42.69276,2500,65,4` with the distant ridges at `?style=cretes&sun=doree#cam=0.632,42.654,3030,22,-15`.

Illustré places groves and fractured granite procedurally. Their locations are illustrative. The terrain heights still come from the DEM and mapped water, glaciers and trail clearances constrain placement. Each granite cluster uses 44 or 60 triangles in the existing block draws. Conifers keep their stepped crowns at medium distance, then use the existing billboards. The terrain shader paints snow directly on the ground in this style so raised snow patches cannot bury the runner.

Grass in Trail is one instanced draw within 16 m. It gets shorter and sparser with altitude and exposure. It takes the remaining vegetation budget and drops out on the lowest relief setting or from vegetation degradation tier 2. Try `?style=cretes&sun=matin&meteo=vent-fort#course` for moving light. The illustrated renderer skips orthophoto requests and procedural rock bump mapping. It reuses the terrain shadow map when direct light and the quality setting allow it, except in the full atlas view. Both **Explorer en 3D** and **Lancer la simulation** paint the selected route onto the ground near the runner and use the existing ribbon for distant guidance. With no route selected, visible nearby OpenStreetMap trails supply the paths. The viewer keeps the internal key `cretes` for saved preferences and shared links. The atlas image is only requested by this planner style. To regenerate it after a DEM change, run from the root with both height sources installed:

```sh
node tools/course-relief.mjs data/tiles/maladeta --atlas | magick ppm:- -resize 2560 -quality 85 crates/pyren3d-viewer/assets/atlas.webp
```

## Layout

| Crate | Role |
| --- | --- |
| `pyren3d-terrain` | Projection, quadtree, encoding, LOD, mesh, and the pure logic of the viewer (labels, cards, ground mode, GPX tracks). Shared by the CLI and the viewer. |
| `pyren3d-dem` | CLI. Reads a GLO-30 GeoTIFF and writes the quadtree (`tile`), adds the MDT05 levels 5 and 6 (`detail`), lists the WCS requests that fetch MDT05 (`wcs-plan`). |
| `pyren3d-viewer` | Trunk + wasm-bindgen app. wgpu on WebGPU. |

Rust 1.87 or newer. `rust-toolchain.toml` selects stable and the `wasm32-unknown-unknown` target.

## Heightmap format

Tiles are raw little-endian `u16` decimetres (`round(metres × 10)`), absolute rather than normalised per tile. `65535` is nodata. The range covers 0 m to 6553.4 m, which is the whole of the Pyrenees and leaves the sentinel free.

A 16-bit PNG would need an image decoder in the wasm viewer and would not be bit-exact without extra care. `f32` metres would double the download for precision the 30 m DEM does not have: a decimetre is finer than GLO-30's vertical accuracy, and an integer metre such as 3404 m round-trips exactly.

Each tile stores `segments + 1` samples on a side (65 by default). Neighbouring tiles of the same level therefore share their edge posts after quantisation. The viewer builds a vertical skirt from that edge at mesh time, so a coarser neighbour does not show a gap. File row 0 is the northern edge. Tile `x` increases east and tile `y` increases north.

`index.json` records the format name and version, the WGS 84 bounds, the local projection, the root size, the level count, the sample count, the elevation range, the nodata value, and the URL pattern `{level}/{x}/{y}.u16`.

Levels 5 and 6 (US-15, MDT05) use the same tile format, 65 × 65 samples and 8 450 bytes, as separate files. Only the tiles that touch the MDT05 box exist, and `index.json` lists them in a `detail` block. See [Fine terrain](#fine-terrain-mdt05-us-15).

## Projection

The quadtree is a square in a local equirectangular frame centred on the bounding box. Scale is the WGS 84 meridional radius and the parallel radius at that centre. X is east and Y is north, in metres. The viewer uses the same X, stores height in Y, and stores north in Z.

Web Mercator stretches this latitude, and a UTM library is more than the 20 km box needs. Across the Maladeta bounds the parallel radius changes by about 0.2 percent, below one GLO-30 posting.

Heights are orthometric metres on the DEM vertical datum (EGM2008 for WorldDEM-30), not ellipsoidal heights. The source GeoTIFF is pixel-is-area: the tiepoint is the north-west corner of the north-west pixel. The CLI samples it with bilinear interpolation. The root square is centred on the requested box and sized to the longer side, so the box is covered and the tree stays square. For the default Maladeta box that square still lies inside the single 1° source tile.

## Generate the Maladeta tiles

The default box is longitude 0.50°E to 0.73°E, latitude 42.57°N to 42.75°N. Output goes to `data/tiles/maladeta`, which is gitignored. Regenerate it locally; do not commit it.

The source is the public Cloud Optimized GeoTIFF `Copernicus_DSM_COG_10_N42_00_E000_00_DEM`. Passing `--input` reads a file you already have. Omitting it downloads the tile into `data/cache` (also gitignored) from the AWS open-data bucket.

```sh
cargo run -p pyren3d-dem --release -- tile \
  --input /path/to/Copernicus_DSM_COG_10_N42_00_E000_00_DEM.tif
```

```sh
cargo run -p pyren3d-dem --release -- tile
```

Leaf level is chosen so the posting is at most `--target-spacing-m` (default 30 m). `--segments` defaults to 64. `--max-level` overrides the automatic depth.

The CLI prints a sample near Pico de Aneto. GLO-30 posts about 30 m, so the 3404 m summit is rounded off; a reading a little above 3360 m on that posting is expected.

The northern extension to the Luchonnais uses GLO-30. The optional Spanish MDT05 strip requests still stop at 42.71° N. After changing the base bounds, rebuild the fine levels, render the planner image with the command in `tools/course-relief.mjs`, and bump `TERRAIN_REVISION` in the viewer to invalidate cached heights.

## Fine terrain: MDT05 (US-15)

Levels 5 and 6 of the quadtree (posts every 9.8 m and 4.9 m) come from the IGN / CNIG MDT05, 5 m, 1.ª cobertura PNOA-LiDAR, fetched from the public INSPIRE WCS (no CNIG account). Levels 0 to 4 stay GLO-30 and are never rewritten. Source, licence, sheets, the vertical-datum measurement and the blend are in [`docs/mdt05.md`](docs/mdt05.md).

```sh
cargo run -p pyren3d-dem --release -- tile      # levels 0 to 4, as above
scripts/fetch-mdt05.sh --tile                   # fetch the WCS strips, then add levels 5 and 6
```

`scripts/fetch-mdt05.sh` uses `curl`. The WCS refuses rasters wider or taller than 4096 px, so the box is fetched in overlapping strips (`pyren3d-dem wcs-plan` prints them as `name<TAB>url`) into `data/cache/mdt05`; without `--tile` it stops there and prints the `detail` command. With files already on disk, integer or float, one mosaic or several strips:

```sh
cargo run -p pyren3d-dem --release -- detail --mdt05 west.tif --mdt05 east.tif
```

`detail` reads `data/tiles/maladeta` (`--tiles`), joins the strips in Rust, writes `5/` and `6/` beside `0/` to `4/`, and updates `index.json`: `max_level` becomes 6 and a `detail` block records the source, coverage id, licence, MTN50 sheets 180 and 148, the vertical-datum note, the raster extent, the blend width and the tiles that exist. For the Maladeta box that is 832 + 3 328 = 4 160 tiles, 35 152 000 bytes (33.5 MiB). They are gitignored with the rest of `data/`. `pyren3d-dem tile` deletes them (it rebuilds the base): run `detail` after it. Projected rasters (the UTM sheets of the Centro de Descargas) are refused with a message rather than misplaced.

**Heights.** MDT05 is orthometric on REDNAP, GLO-30 on EGM2008. Measured over the box, MDT05 minus GLO-30 has mean +0.07 m, median +0.44 m and std 9.6 m, which is the 30 m against 5 m difference of the terrain, not a stable datum offset. **No offset is applied.** Within 50 m (`--feather-m`) of the edge of the MDT05 raster the fine heights are blended toward the GLO-30 parent, so the terrain does not step where the coverage ends.

**Credit.** While levels 5 and 6 can be shown, the page adds `Obra derivada de MDT05 (1.ª cobertura PNOA-LiDAR) © Instituto Geográfico Nacional / CNIG.` under the Copernicus credit.

### « Qualité graphique »

**Préférences** and the settings button in **Parenthèses** share one slider for terrain and vegetation. Moving the slider switches from **Automatique** to manual selection. Re-enable the checkbox to let the device choose again.

| Step | Deepest level | Base split distance | Fine split distance | Mesh |
| --- | --- | --- | --- | --- |
| Économe | 4 (GLO-30) | 2.8 × tile | none | every other post |
| Équilibré | 4 (GLO-30) | 4 × tile | none | every post |
| Détaillé | 5 (9.8 m) | 4 × tile | 2 × tile | every post |
| Haute | 6 (4.9 m) | 4 × tile | 2.5 × tile | every post |
| Ultra | 6 (4.9 m) | 5.5 × tile | 3.2 × tile | every post |

- Ultra keeps the existing fine elevation samples visible farther away. In Illustré it adds shaded rock faces anchored in world coordinates. These are visual details only. Trails and feet still use the same height data.
- The viewer stores the preset under `pyren3d.graphicsQuality`. Old `pyren3d.reliefDetail` values 0 and 3 select Économe and Haute. Intermediate legacy values and new visits use Automatique.
- Automatique starts at Économe for software rendering, Équilibré for integrated or unknown GPUs and Détaillé for discrete GPUs. When frames average over 45 ms for 3 s, it drops one step. Mobile also lowers manual detail after 3 s below 25 fps. The slider follows the active level.
- On high-density screens, Économe caps the 3D canvas at 1.5 device pixels per CSS pixel. Automatique uses native resolution at level 2 and caps the ratio at 1.5 at level 1 and 1 at level 0. HTML controls and labels always use the screen resolution.
- Levels 5 and 6 are fetched near the camera or ahead of [a story](docs/decouverte.md#parenthèses) with at most 10 concurrent requests and a cache of 420 fine tiles. A fine tile is drawn only when all four siblings are loaded. Missing data leaves the GLO-30 parent in place. Without a `detail` block all steps stop at the base dataset.

Dev hooks for screenshots include `window.pyren3dSetReliefDetail(level)` (0 to 4, session only), `window.pyren3dReliefDetail()` (the current step) and `window.pyren3dReliefInfo()` (JSON with the step, deepest level, mesh stride, fine tiles loaded / drawn / wanted / pending / failed, renderer string and GPU class).

### Re-draping trails and tracks on fine tiles (US-23)

OSM trails (US-19) follow the triangles on screen, including the active mesh stride. They update when visible tiles split or merge. GPX tracks (US-11) follow the loaded height tiles and update on arrival or eviction. For both, each line is cut into spans of 16 segments that remember the coarsest and finest quadtree level behind their heights, the spans a tile makes stale are queued, and at most `REDRAPE_POINTS_PER_FRAME` (1 024) height samples are taken per frame (`pyren3d-terrain/src/redrape.rs`, unit-tested; frame side `app_redrape.rs`). Only the re-draped trails' segments are rewritten in the GPU buffer; the replay's metre samples follow without moving the playhead. A track's statistics and profile stay those of its first drape, so the figures do not jitter while tiles stream. `window.pyren3dTrailsInfo().redrape` exposes the counters: re-draped segments, pending spans, and the largest |line − ground| (`maxGapM`, without the 0.6 m ribbon lift) on up to 2 000 evenly spread points, for trails and tracks.

## Orthophotos PNOA (US-17)

In Réaliste the browser streams the original Spanish and French JPEGs at zooms 13 to 18 from [private S3 storage through CloudFront](docs/massif.md#photos-aériennes-de-la-maladeta). It reads one JPEG per byte range using a versioned row index. The official WMTS endpoints serve overviews, areas outside the archive and failed CDN requests. See [the rendering guide](docs/pnoa.md).

- Endpoint `https://www.ign.es/wmts/pnoa-ma` (KVP only), layer `OI.OrthoimageCoverage`, style `default`, JPEG, tile matrix set `GoogleMapsCompatible` (EPSG:3857, 256 px). URL: `…/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&FORMAT=image/jpeg&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`. CORS `*`, cached a year by the browser.
- Licence CC BY 4.0 scne.es. While a photo is on screen the credits add `PNOA 2024 CC-BY 4.0 scne.es · © Instituto Geográfico Nacional de España / CNIG` (`lang="es"`); hidden when no photo shows.
- Zoom per terrain tile: texels no larger than the tile's mesh spacing nor a screen pixel at its distance, capped at z18 (≈ 0.44 m/px) and at a 6 × 6 grid of WMTS tiles, with hysteresis; zooms drop globally if the visible set would not fit the cache. A loaded coarser parent is drawn while the wanted zoom loads.
- French side: the olive/khaki placeholder (large flat olive blocks, black border line) is detected per tile and becomes zero coverage, feathered over 16 px; the IGN France photo fills it (below), and the stylised relief shows only where neither service has a photo. Failures retry with back-off (2 s, 8 s, 30 s, then 15 min) and a breaker pauses fetching after 8 failures in a row.
- The texture cache uses 64 MiB (32 MiB on weak GPUs or narrow screens). It reserves slots for visible requests first, then protects nearby transition images. Hidden terrain releases its slots. Six requests can run at once, and camera movement cancels obsolete requests.

## Orthophotos IGN France (US-17b)

North of the border, IGN France orthophotos (BD ORTHO) fill gaps in PNOA coverage. A provisional layer can reload both images when the player returns after an interrupted request. Details in [`docs/ign-france.md`](docs/ign-france.md).

- Endpoint `https://data.geopf.fr/wmts` (KVP), layer `ORTHOIMAGERY.ORTHOPHOTOS`, style `normal`, JPEG, tile matrix set `PM_0_19`: the same Web Mercator grid as PNOA's `GoogleMapsCompatible`, so one (z, col, row) is the same ground in both. CORS `*`. Requested only for tiles reaching north of 42.66° N, at the zoom PNOA uses (≤ z18).
- Outside its coverage the service answers 404 (« no French photo », not a failure); outside France but inside its coverage it draws pure white, detected per tile (whole-white tiles, or large edge-connected pure-white areas cut by a straight line; snowfields keep their photo).
- Border rule: **PNOA wins wherever it has photo**, IGN France fills only what PNOA lacks (`w_fr = cov_fr × (1 − cov_pnoa)`), composited on the CPU into the tile's one texture layer; the PNOA 16 px feather softens the seam.
- Separate retries and breaker: IGN France failures or 404s never pause PNOA. If IGN France is down, the French side shows the relief as before.
- Licence Ouverte / Open Licence Etalab 2.0. While a French photo is on screen the credits add `BD ORTHO® © IGN France · Révision du 21/12/2026 · Licence Ouverte 2.0` (`#credit-ign-fr`, `lang="fr"`). `window.pyren3dOrthoInfo()` adds `frenchLoaded`, `frenchNoData`, `frenchFailed`, `frenchOnScreen`, ….

## Végétation et rochers (US-21)

Procedural trees (pin à crochets, sapin, hêtre, pin sylvestre, snags), blocks, scree and névés near the ground, placed deterministically per 256 m tile from the orthophoto the terrain shows (classified in 2 m cells), OSM areas and an altitude / slope / aspect model. Details in [`docs/vegetation.md`](docs/vegetation.md).

- Vegetation follows **Qualité graphique**. The four internal terrain steps use 35 %, 65 %, 100 % and 100 % density respectively.
- LOD: trees full to 80 m, simplified to 250 m, impostors to 1 500 m (3 000 m when the frame budget holds); Vol × 0.8, Carte × 0.7; dithered fades with hysteresis; nothing at all from 1 500 m above ground. At most 32 draw calls and 45 000 instances; an automatic regulator simplifies (never switches off) when frames get slow.
- OSM water, glacier, scree, rock, forest and road outlines: `assets/osm-areas.geojson`, loaded with the trails under the same ODbL credit and kept for US-22. Built by `tools/extract_osm_areas.py` (see the doc).
- Dev hooks: `window.pyren3dVegetationInfo()`, `window.pyren3dSetVegetation(on, densite?)`.

## Mode Trail (US-22)

Choose **Trail** with **2**. In Aventure, click the terrain to run to a destination. Desktop starts in Poursuite. **C** cycles through Poursuite, Libre, Immersive and Orbitale. In Orbitale, drag to orbit around the runner and scroll to zoom. **M** switches between Carte and Trail without interrupting the run. On the map, click to change the destination, pan to explore or press the crosshair to resume following. **Space** pauses or resumes GPS navigation and **Escape** cancels it. See [the Trail mechanics](docs/trail.md).

- **Rejeu** replays a visible track at its recorded pace (Space, J / K for 0.5× to 64×, ← / → by 1 %, Home), or at Tobler × 2 when it has no timestamps (« Allure estimée »); stops over 60 s are played in 2 s from 2×; the sun follows the track's time within daylight. « Rejouer » ▶ on the track rows and card opens it.
- **Découverte**: ZQSD / WASD to move and strafe, ↑ / ↓ to move forward or back, ← / → to turn, Shift to run. Pace follows Tobler × 2 (2.8 m/s on the flat, Shift × 1.5 up to 5 m/s, × 0.7 on glaciers). Swim across mapped lakes. Explore without a pack, including on steep slopes and ice. Only the map boundary and missing terrain data limit movement. **I** toggles guidance within 0.9 m of an OSM trail. Hold forward through bends and tap left or right at forks. Drag with the left button to steer off the trail or with the right to look around while moving. Au sol is unchanged.
- Chase camera (right-drag to orbit, wheel or + / − for 3 to 15 m), trees fading around the runner, a shared Trail HUD, settings in `localStorage` (`pyrenees3d.trail`). Dev hooks: `window.pyren3dTrailInfo()`, `window.pyren3dTrailSet({...})`.
- **Strava** can refresh selected trail skills and observed peak heart rate from recent runs. [Connection, setup and scoring](docs/strava.md).
- **COROS** in the athlete profile supports one-off imports and an optional Supabase connection to refresh selected fields in one click. [Setup, data handling and scoring](docs/coros.md).
- **Course** uses the athlete profile, terrain, weather and equipment to simulate performance. Set intensity from 0 to 100% with the slider or J / K. Actual effort determines the displayed zone. Open the race pack with B or O. Without a profile the « Mon profil » form opens (also in the account row of the Traces panel). Model, sources and every hypothesis: `crates/pyren3d-terrain/src/physio/` and `modele-physio.v1.json`; storage and consent: [`docs/supabase-auth.md`](docs/supabase-auth.md), section 9. Dev hooks: `window.pyren3dProfilInfo()`, `window.pyren3dProfilOpen()`, `window.pyren3dProfilSet({...})`, `window.pyren3dTrailSubmode()`; `?profil=dev-compte` (dev only) emulates an account with an in-memory server.
- Runner: « Universal Animation Library » by Quaternius (CC0 1.0), trimmed to `assets/runner.glb` (7 136 triangles, 25 joints, 4 clips, 427 KB) by `tools/build_runner_glb.mjs`, which also adds a cap and bakes the trail outfit's colours (authored in the script; still CC0, no other asset). Credits in [`crates/pyren3d-viewer/assets/CREDITS.md`](crates/pyren3d-viewer/assets/CREDITS.md).

## Météo (US-30)

Choose live weather from Open-Meteo (CC BY 4.0, free non-commercial tier) or one of nine scenarios in race preparation or free exploration. In a race you can view the conditions. The viewer remembers the choice in `pyren3d.meteo.choix.v1` and defaults to « Du jour ». Details in [`docs/meteo.md`](docs/meteo.md).

- The browser asks `api.open-meteo.com` directly (no key, CORS), one request per 0.1° cell, cached 1 h in `localStorage` (`pyren3d.meteo.cache.v1`), throttled; offline: last cache with its age, else « Beau froid » and a message.
- Scene: cloud cover dims and greys the US-18 light (the sun stays where the hour puts it), denser haze, rain or snow around the camera, wind in the trees (off at the vegetation regulator's tier 2).
- Model: temperature at altitude by 6.5 °C/km; wet rock and scree +0.05 on the technicity, fresh snow above the 0 °C isotherm counted as snow (Réaliste and Découvrir); heat raises the cardiac drift (displayed HR only, Ḗ unchanged); wind chill « ressenti » is an indicator. Constants: `crates/pyren3d-terrain/src/weather/meteo.v1.json`.
- Credit « Données météo : Open-Meteo.com (CC BY 4.0) » wherever a value shows. Dev hooks: `window.pyren3dMeteoInfo()`, `window.pyren3dMeteoSet({ mode, scenario, offline, inject, clearCache, series, reducedMotion })`.

## Sac et alimentation (US-28)

**O** (`KeyO`, outside Découverte, ignored in a field and with Ctrl, Alt or Meta) opens or closes the Sac: forecast banner at the reference altitude with the Open-Meteo credit, then Vêtements (US-31) / Alimentation / Eau (US-29), « Masse du sac », « Apport prévu » against the published landmark (30–60 g/h, up to 90 g/h with glucose + fructose beyond 2 h 30) and « Partir en Réaliste ». Details in [`docs/sac.md`](docs/sac.md).

- Articles typed by the user from the packaging (name, carbohydrates per portion, glucose or glucose + fructose, mass, quantity), or copied from the US-38 catalogue; no default value. The bag has a local copy and a `public.sac` row (owner-only RLS, `supabase/migrations/20261211170000_sac.sql`); the local copy keeps working when the table or the network is missing.
- Réaliste: « Manger » takes one portion of the run's stock; after 15 min it is absorbed at most at 60 g/h (90 g/h for glucose + fructose after 2,5 h) and spares the glycogen 1 for 1, never above the use of the moment; hatched zone in Énergie for the grams being absorbed; reminder after 45 min without carbohydrates (can be turned off); « Réserves basses (25 %) · Sac : O »; « Glucides pris » in the bilan. Découvrir's « Ravitaillement nécessaire » counts the packed carbohydrates (times unchanged).
- Dev hooks: `window.pyren3dSacInfo()`, `window.pyren3dSacOpen(bool)`, `window.pyren3dSacSet({ articles, rappel, duree_h, clear })`, `window.pyren3dSacEat(index)`, `window.pyren3dRealisteSet({ advance_s, moving })`; `?sac=dev-compte` / `?sac=dev-sans-table` (dev only) emulate an account with an in-memory or a missing table.

## Hydratation (US-29)

No new key: the Eau column of the Sac (**O**) lists the containers typed by the user (« Flasque × 2 · 0,5 L chacun · pleins au départ », capacity, quantity, optional empty mass); water (1 kg/L) and empty containers count in « Masse du sac » and, in the Réaliste, the live carried mass (food left + water left + containers) feeds the Minetti load. Details in [`docs/hydratation.md`](docs/hydratation.md).

- Sweat `taux × g_T × g_I × g_V`: the profile's optional rate (0,3–3,0 L/h, its apparent temperature and zone; empty: 1,0 L/h « à mesurer », PO 6.10), factors equal to 1 in the measured conditions, piecewise linear and recalibrable in `modele-physio.v1.json`; `g_V` from the clothing (US-31: above 1 only when over-dressed).
- Fluid balance in the Réaliste (pauses excluded): drift ×1 (all replaced) to ×2 (nothing drunk), Hamilton et al. 1991, on top of the weather's factor; beyond −2 % of body mass the intensity cap loses 3 % of VO2R per point (hypothesis). HUD « Eau 0,6 L » and « Hydratation −0,8 % »; pills « Déshydratation … », « Point d'eau · Remplir : O », « Flasques vides »; « Eau bue » and the sweat loss in the bilan.
- Water points (`assets/water-points.geojson`, `tools/extract_water_points.py`, © OpenStreetMap ODbL): springs, taps, refuges with `drinking_water=yes`; shown only in the Trail Réaliste within 500 m; « Remplir » at 15 m (20 s per container); a spring without the tag is « potabilité non garantie ». Découvrir: « Point d'eau sur le parcours » (15 m).
- Account: `public.sac.contenants` and `public.profil_physio.sweat_*` (`supabase/migrations/20261211200000_hydratation.sql`); the app keeps working without them.
- Dev hooks: `pyren3dSacSet({ contenants })`, `pyren3dSacDrink()`, `pyren3dSacRefill()`, `pyren3dWaterInfo()`, `pyren3dRealisteSet({ goto_water, offset_m })`, `pyren3dDecouvrirSet({ filters: { water } })`, `pyren3dProfilSet({ fields: { sweat_rate, sweat_temp, sweat_zone } })`; `pyren3dSacInfo()` reports the run's water.

## Vêtements et bilan thermique (US-31)

No new key: the Vêtements column of the Sac (**O**) lists the layers typed by the user (name, type, mass, « Imperméable », optional clo, worn at the start via a switch); « clo indicatif · à confirmer (ISO 9920) » — the defaults per type are ASHRAE garment values, named hypotheses in `modele-physio.v1.json`. Every layer, worn or packed, counts in « Masse du sac » and in the live carried mass of the Réaliste. Details in [`docs/vetements.md`](docs/vetements.md).

- Thermal balance (simplified v1, hypothesis): effective insulation of the worn layers (plain sum, wetted by rain unless a waterproof layer is worn, corrected for wind and speed, ISO 7933 / 9920 program) against IREQ_min / IREQ_neutral of ISO 11079 (Holmér's program) at the US-25 metabolism and the US-30 weather; domain ≤ +10 °C. States Froid / Confort / Chaud with a 30 s dwell.
- Effects (page, « volontairement doux »): Froid → Souffle recharging 30 % slower, « Vous avez froid » (HR and cap unchanged); Chaud → `g_V` up to 1,5 on the US-29 sweat (stronger drift through the water balance only).
- Réaliste: « Thermique : confort / froid / chaud » next to Eau; « Mettre / Retirer » in the Sac stands the runner 30 s (one at a time, not in pause); the bilan adds time in Froid / Confort / Chaud and the layer changes. Sac bar « Isolation portée vs requise (ISO 11079) · à l'effort prévu » (zone 2, the forecast's most demanding hour) or « hors domaine IREQ (> 10 °C) ». Clothing never changes the US-24 outfit colour and is never broadcast (PO 6.11).
- Account: `public.sac.vetements` (`supabase/migrations/20261211220000_vetements.sql`, nullable); the app keeps working without it.
- Dev hooks: `pyren3dSacSet({ vetements })`, `pyren3dSacLayer(index)`; `pyren3dSacInfo()` reports `vetements`, `clothing` and `isolationBar`; `pyren3dRealisteInfo().physio.thermal`.

## Sortie, autoplay, bilan et fantôme GPX (US-32)

From the main menu, prepare an itinerary to start a solo race. The runner follows the route automatically. The simulation uses one-second steps at all solo speeds, from ×1 to ×50. **Space** pauses or resumes the run and **X** asks for confirmation before ending it. Closing the final report returns to the main menu. Automatic policies (Sac plan, drinks ≤ loss every 15 min, refills at potable points, layers after 5 min) with pauses on alert, or « Me demander ». End-of-run bilan screen (six figures, zones, altitude / HR / energy chart, nutrition, water, thermal, events, Découvrir estimate, « Comparer à cette trace »), one `localStorage` slot (≤ 500 points), nothing in the account. « Générer un fantôme (GPX) » (Découvrir card, Sac) and « Exporter le fantôme (GPX) » (bilan) write a marked GPX 1.1 (one point per simulated second, optional `gpxtpx:hr`) for a GPS watch. Beyond ×1 the multiplayer freezes the runner (« Trail · Autoplay »). Details in [`docs/sortie.md`](docs/sortie.md) and [`docs/fantome.md`](docs/fantome.md).

## Matériel d'alpinisme (US-34)

No new key: the Sac (**O**) adds « Matériel technique » under Vêtements — crampons, piolet, bâtons, each « Emporté » with a typed mass (0,90 / 0,50 / 0,40 kg proposed, hypotheses), counted in `carried_kg` to the gram (« Masse du sac 3,9 kg dont matériel 1,8 kg »). In Trail Réaliste, glacier (OSM), snow and the model's névés (US-21 Relief rule) and frozen ground (T ≤ 0 °C and snow or wet ground) are read with θ, the steepest terrain slope over 25 m: without the gear the runner slows (+0,30 / +0,40, 0,6 m/s), then the step is refused (glacier > 10°, frozen > 15°, snow > 30° without crampons; > 30° / > 40° without piolet; the US-22 50° rule stays first); in crampons, walking at 1,2 m/s at most. Gestures by buttons (chausser 2 min, déchausser 1 min, piolet / bâtons 15 s, standing still); the autoplay and the ghost put the gear on and take it off themselves (150 m / 300 m hysteresis), pause on alert or stop « Partiel » when it is missing; bilan grandeur « Matériel », GPX « Matériel : … » and `<p3d:materiel>`; Découvrir badges « Crampons », « Crampons + piolet », « Crampons selon météo », filter and « Matériel manquant dans le Sac ». Bâtons: mass only (PO 34.1 A). Account: `public.sac.materiel` (`supabase/migrations/20261212100000_materiel.sql`); the app keeps working without it. Details in [`docs/materiel.md`](docs/materiel.md).

## Météo évolutive en cours de sortie (US-35)

During a run (by hand, autoplay ×1 … ×50, ghost) the weather evolves hour by hour from a series frozen at the start (PO 35.1 A: by hand too, no call during a run): the cached Open-Meteo forecast (now 12 past + 48 hours per cell, bilinear between cached cells) or one of nine scenarios from real days (`scenarios-meteo.v2.json`: the five US-30 ones on 48 h and « Averse orageuse d'après-midi », « Crête : vent et neige », « Éclaircie matinale et dégel », « Pluie puis regel » at the Renclusa cell). Interpolated in f64 inside the shared 1 s step (wind by the shortest arc, precipitation centred on its hour), phase snow / rain at 0 / 2 °C at the runner, soil humidity H (grip +0,05 × H, drying 3 h / 8 h / none), fresh snow (1 mm in 6 h), the US-34 frozen state appearing during the run; scene by uniforms (cloud light, Koschmieder haze, particle mix limited to 10 %/s, wet ground, lightning ≤ 1 per 8 s for live storm codes, none with reduced motion); pill with a 60 min trend, « Orage annoncé dans 30 min », the Sac's hourly band (start → arrival + 2 h, crampons pictogram, « Gel prévu au-dessus de … »), bilan « Météo rencontrée », ghost « Météo » line, GPX sentence with the issue time or the source day, `p3d:meteo` and `p3d:prevision`. Details in [`docs/meteo.md`](docs/meteo.md).


## Ravitaillement aux refuges (US-36)

Water and carbohydrates at the US-20 refuges in the Trail Réaliste, by type, sourced guarding season (`refuges-saisons.v1.json`: Renclusa and Cap de Llauset all year, Portillon 14 May – 18 Oct 2026, Vénasque « selon conditions » → « Ouverture non vérifiée », Artiga de Lin not verified) and service hours 7 h – 21 h (designer hypothesis) at the simulated date and time. Card in the 30 m radius (40 m hysteresis): « Remplir l'eau · 2 min 40 », « Eau et ravitaillement · 10 min 40 », « Ignorer » (Échap), progress bar, immobile stops; non-guarded huts point to a source within 100 m. The Sac's « Au refuge » articles (consumed on site → US-28 absorption, carried → `carried_kg`), autoplay and ghost policies (refill under 75 %, resupply when planned, alerts for unverified or closed refuges), counters and bilans that keep sources and refuges apart, Découvrir badge « Ravitaillement possible ». Details in [`docs/refuges.md`](docs/refuges.md).
## Destination au clic et panneau d'actions (US-37)

In Découverte, click or tap to navigate via nearby paths. Movement keys or Escape cancel the current destination. On a prepared route or in competition, camera changes leave the runner on the course. Use the action bar for effort, supplies and equipment.

## Catalogue d'équipements et de ravitaillement (US-38)

Real products (26 verified entries: gels, drink mix, purée, bar, flasks, reservoir, Katadyn filters, jackets, base layer, crampons, ice axes, poles) in a static versioned file `crates/pyren3d-viewer/donnees/catalogue-equipements.v1.json`, fetched at runtime (never compiled into the wasm, never in Supabase), checked by `npm run catalogue:verifier` and by `cargo test`. Every « + Ajouter » of the Sac opens the Catalogue drawer (state « Prête » only): case- and accent-insensitive search by word start, category and brand chips, « − n + » counters (caps 99 / 9, 5 s undo), « Récents » in `localStorage`, « + Personnalisé (saisie manuelle) », tooltips with the source as text; no logo, link, price or ranking. Each line of the Sac is a copy (`origine`, `reference`, `modifie`) with « Appliquer · Garder » when a newer revision changed its entry. A filter in the Sac makes « Remplir et filtrer » at an untagged source (PO 38.1 A, autoplay and ghost too); gear counts on its usages only (crampons without « pente raide » do not lift the US-34 refusal). Details and the procedure to add an article in [`docs/catalogue.md`](docs/catalogue.md).

## Run the viewer

Install [Trunk 0.22](https://trunkrs.dev/) (the CI workflow uses 0.22.2) and put it on `PATH`. From the viewer crate:

```sh
cd crates/pyren3d-viewer
trunk serve
```

Open the URL Trunk prints. A `post_build` hook copies `data/tiles/maladeta` to `dist/tiles` when that directory exists, so `trunk build` still succeeds before any tiles have been generated. Without them the page reports that `tiles/index.json` is missing.

With Node on PATH the hook also packs the base tiles into `dist/terrain-v2.bin` in level, row, column order. After the `PYR2` header, each tile stores lossless two-dimensional differences as zigzag-encoded 16-bit integers, low bytes then high bytes for HTTP compression. The viewer downloads it alongside the index and falls back to individual tiles if the pack is missing or has the wrong header or length. Fine tiles still load on demand. The Vercel packaging step checks the pack against the source tiles byte for byte.

```sh
trunk build --release
```

The athlete sheet and account controls can start with just the `athlete-profile` WebAssembly module. Opening the world from this session reloads the destination once to release the account listeners. An already running viewer serves the sheet itself. The planner uses a dedicated `route-times` worker for profile estimates and falls back to incremental work on the page if the worker fails. Deploy the three modules and their matching JavaScript loaders together.

The 3D viewer requires WebGPU on desktop and mobile. Serve it over HTTPS or localhost. A plain HTTP LAN address on a phone can leave WebGPU unavailable. If the browser cannot provide an adapter or device, or loses the device during play, the game switches to a 2D map. Adventure and solo keep the same simulation running. Live races and replays keep their map controls. The 3D-only views offer a way back to those modes.

Check `document.querySelector("#viewport").dataset.backend` for `webgpu` or `2d` after loading. Open `/?rendu=2d#aventure` to test the map directly. With a local Trunk release, the terrain pack and Playwright Chromium installed, run `node scripts/test-webgpu.mjs` from the repository root. The test starts a trial run without WebGPU, then starts another in WebGPU and destroys the device in the middle of the run. It uses a local test identity and intercepts all requests.

The Copernicus credit is in the page from the start.

> Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved.

### Camera

The opening view is 42.712°N, 0.660°E, 4100 m, heading 185° (0 is north, 90 is east), pitch −10°, field of view 55°. It looks south from the north side of the Besurta toward the Aneto. Since US-16 it opens in **Map** mode (see below); `#cam=lon,lat,height,heading,pitch` still poses the camera, as a map camera (a pitch above −10° is brought to −20°).

The table below is **Carte** (free flight). Keys are physical positions (`KeyboardEvent.code`), so the same keys work on AZERTY and QWERTY.

| Key | Action |
| --- | --- |
| W / S, or up / down | Fly along the view direction |
| A / D, or left / right | Strafe |
| E or Space / Q or C | Up / down |
| Shift / Alt | ×3 / ×0.25 speed |
| H | Return to the opening view |
| Left drag | Pan the terrain |
| Alt + left drag | Look around |
| Right drag, or Shift + left drag | Orbit the terrain under the pointer |
| Alt + right drag | Slide sideways and up / down |
| Wheel | Zoom at the pointer. Hold Alt to move along the sightline. |
| Double-click | Fly to the terrain point |
| G or R | Switch between Carte (1) and Trail (2) |
| N, or the compass | Back to north |
| T | Open or close the Mes traces panel |

Speed is `clamp(0.5 × height above ground, 20, 1200)` metres per second. The camera stays at least 25 m above the loaded terrain and at most 7000 m above the local origin. Which tiles are drawn depends on distance to each tile, including height above a reference elevation, so a high viewpoint stays on a coarse level. Every tile is still downloaded up front; the selection only changes the draw set.

### Wildlife and field guide

In **Carte** or **Trail**, keep a nearby animal in view for three observation ticks. **Shift + N** opens the local field guide, also available in **Outils**, **Commandes** and the race menu. During a live realistic run the guide pauses the simulation, resuming only if the runner was moving through simulated time when it opened.

- This is a fictional local population of one brown bear, 50 marmots, 30 Pyrenean chamois, two bearded vultures, 12 griffon vultures, two flocks of sheep (162 animals) and three cattle herds (37 animals). No live tracking. Locations and counts are gameplay choices.
- The journal keeps counts, first and last 12 encounters per species. Repeat observations of a group require 90 seconds away. The journal, volume and bear position stay in local browser storage. The race summary includes encounter counts.
- Atmospheric conditions, daylight, nearby motion and wind influence the simulation. Occlusion checks use terrain and approximate tree volumes. Animal poses and movement are procedural. The sounds combine [credited recordings](crates/pyren3d-viewer/assets/CREDITS.md) with synthesised bells and movement. A click or keypress enables browser audio.

Snow in the shader is decorative and on by default. It is not a glacier map.

## Lacs, rivières et cascades

Pour comparer les reflets en caméra libre, ouvrir `/?meteo=beau-froid&sun=midi#cam=0.638,42.6983,2261,155,-14`, puis essayer `sun=doree` ou `meteo=vent-fort`. Les reflets utilisent le relief du modèle numérique et les couleurs du ciel. Près des berges, le fond apparaît à travers l’eau selon l’angle de vue et la proximité de la rive. Cette profondeur est une estimation visuelle tirée des contours OpenStreetMap. Elle ne modifie ni la nage ni les traversées.

Le courant suit les tracés OpenStreetMap. Les rivières et leur écume s’interrompent aux berges des lacs, de près comme à distance. Pour un aperçu, ouvrir le visualiseur avec le fragment `#cam=0.666795,42.66682,2045,172,-32` au Salto d’Aiguallut. Le son démarre après un clic ou une touche. Régler **Son des cours d’eau** dans les préférences, indépendamment de la faune.

Les largeurs manquantes sont estimées par type de cours d’eau. Les chutes suivent la pente du relief disponible à proximité de chaque repère. Le débit est illustratif, y compris pour les torrents intermittents. Les tracés ajoutés ne déclenchent ni nage ni pénalité de traversée.

En course solo, à moins de 15 m d’une berge et avec au plus 3 m de dénivelé, **Remplir les flasques** apparaît si au moins un contenant est entamé. L’arrêt dure 20 s par contenant à compléter. Le sac propose **Remplir et filtrer** si un filtre est emporté. La potabilité de la rivière reste non garantie. Le choix reste manuel même en suivi automatique. Les points d’eau existants à portée gardent la priorité. Les compétitions conservent leurs ravitaillements officiels.

Pour régénérer `waterways.json` avec les [mêmes tuiles XML OpenStreetMap que la végétation](docs/vegetation.md#how-to-regenerate-osm-areasgeojson), lancer depuis la racine du dépôt

```sh
python3 tools/extract_waterways.py osmmap/ > crates/pyren3d-viewer/assets/waterways.json
```

## Nager en Trail

[Essayer la nage aux Boums du Port](https://pyrenees-3d.vercel.app/?sun=13#nage) ou avancer depuis une berge en Découverte. La brasse démarre dans les surfaces d’eau cartographiées. Les flèches ou ZQSD donnent la direction, Maj accélère. Relâcher les touches pour nager sur place. L’accrochage aux sentiers reprend en sortant de l’eau.

Les paramètres de nage sont des hypothèses de jeu. Le modèle ne simule ni la température de l’eau, ni le courant, ni la profondeur. Les parcours automatiques ne proposent pas de traversée en nage.

## Courir ensemble

Dans le monde ouvert, cliquez sur **En ligne** ou appuyez sur **P**. En course, utilisez **… → Courir ensemble**. Un compte est nécessaire pour rejoindre le canal. Le lien `?ensemble=1` ouvre ce panneau sans transmettre d’identité, de session ni de parcours.

- **Rejoindre** demande à partir à côté d’un joueur en Trail. **Inviter** propose au partenaire de vous rejoindre. Si vous êtes tous les deux en vue Carte, **Courir ensemble** propose un départ au centre de la vue du joueur qui accepte.
- L’invitation expire après 45 secondes. Une sortie en cours ou en pause ne peut pas être déplacée. Pour accueillir un partenaire, repassez à vitesse normale. Le rejeu et l’accéléré ne sont pas disponibles en duo.
- Chaque coureur reste maître de ses déplacements, de son effort et de sa propre simulation. Le repère indique la direction relative à la caméra, l’écart horizontal et l’allure estimée du partenaire en mouvement. Quitter le duo conserve les positions et les sorties individuelles.
- **Rester invisible** coupe la diffusion et termine le duo. Les messages éphémères `duo` passent sur le canal partagé du monde. Les participants y voient les identifiants techniques, un identifiant aléatoire de demande et le type de réponse. Le client filtre le destinataire et ignore les invitations hors contexte. Ce canal ne constitue pas un échange confidentiel ni une preuve d’identité. Aucune mesure physiologique ni donnée de sac n’est échangée.

Pour tester localement, ouvrir `?mp=local&mp_as=Camille` et `?mp=local&mp_as=Alex&ensemble=1` sur la même origine dans deux fenêtres visibles du même navigateur.

## Navigation dans le monde ouvert

En Aventure, la vue de départ est **Poursuite** sur ordinateur et **Carte** sur mobile. En vue **Orbitale**, les flèches gauche et droite font pivoter le personnage sur place sans tourner la caméra. Le sélecteur **Carte / Trail** reste en haut à droite dans les deux vues. Les touches physiques **1** et **2** choisissent respectivement **Carte** et **Trail**, y compris sur un clavier AZERTY. **G** ou **R** bascule entre les deux.

- Depuis l’accueil, choisissez **Explorer la vallée** pour diriger le coureur librement. Recherchez un sommet ou un refuge avec /, Ctrl + K ou ⌘ K.
- **Préparer une course** lance la configuration d’un itinéraire. Le coureur suit automatiquement le tracé en solo et en compétition. Revenez à l’accueil pour changer de type de sortie. Les estimations de référence compensent la dérive cardiaque. La VO₂max du profil reste prise en compte.


| Geste | Carte | Trail |
| --- | --- | --- |
| Glisser | Déplacer le relief | Regarder autour du coureur |
| Clic droit ou Maj + glisser | Tourner autour du point saisi | |
| Molette ou + / − | Zoomer vers le point visé | Rapprocher ou éloigner la caméra, jusqu’à hauteur des yeux |
| C | Descendre | Basculer entre le suivi et la première personne |
| ZQSD / WASD | Voler | Avancer en Découverte |
| Maj + N | Ouvrir le carnet naturaliste | Ouvrir le carnet naturaliste |

- **Double-clic** : vol animé (accélère puis ralentit), jamais un saut ; durée `clamp(0,8 + 0,22 × √distance_km, 0,8, 1,5)` s, soit 0,8 à 1,5 s (0,2 s avec `prefers-reduced-motion`). Le point arrive au centre, deux fois plus près. La collision (5 m, crêtes) s’applique à chaque image. Tout geste de navigation (appui, clic, molette, ZQSD, flèches, + / −, N, G, 1 / 2 / 3, H, Espace, C, Échap) arrête le vol sur place.
- **Zoom** : multiplicatif (`distance × exp(molette)`), entre 30 m et 40 km du point visé. Les `deltaMode` lignes (×33 px) et pages (×hauteur) sont ramenés en pixels, chaque événement est borné, et Ctrl + molette (pincement dans Chrome et Firefox) zoome la carte sans zoomer la page.
- **Inertie** : après un déplacement, une rotation ou un coup de molette, le mouvement continue et s’amortit (constante de temps 0,2 s) ; il s’arrête toujours avant 1 s. Un nouvel appui l’arrête.
- **Clic droit** : pas de menu contextuel sur le relief ; le clic du milieu ne lance pas le défilement automatique.
- **Collision** : l’œil reste au moins 5 m au-dessus du relief, et le segment œil → point saisi ne traverse pas de crête (la caméra est relevée, ou inclinée vers la vue de dessus pendant une rotation). Le pivot est toujours un point du relief. La contrainte (avec le plafond de 8 000 m) s’applique après chaque geste, pas d’inertie, zoom, animation et changement de mode. Exception : pendant le retour au nord, seuls les 5 m et le plafond sont vérifiés, pour garder l’inclinaison et l’altitude.
- **Boussole** : en haut à droite, verre comme le reste de l’interface ; l’aiguille montre le nord. Elle se décale à gauche quand une fiche est ouverte à droite. Un clic ou `N` revient au nord en 600 ms (ease-out cubique `1 − (1 − t)³`, 300 ms avec `prefers-reduced-motion`) sans changer le point visé, l’inclinaison ni l’altitude.
- **Commandes** : le bouton « ? » sous la boussole, ou la touche `?`, ouvre l’aide, en français, avec les gestes du mode actif. Elle s’affiche seule à la première visite (`localStorage` `pyrenees3d.commandes.vuee`) et se ferme avec ×, Échap ou un clic à côté.
Les calculs de navigation sont dans `pyren3d-terrain/src/map_camera.rs`. Les fichiers `app_map.rs` et `app_trail.rs` appliquent les gestes à chaque vue.

## Account and sync

Register by email and password, confirm the address, then sign in. **Strava** and **COROS** are optional alternatives. To use both with the same game account, sign in with the first service and link the other in **Athlète → Connexion au jeu**. A recent COROS login can be used for a one-off import on request. Persistent imports require separate permission. Follow the [Supabase setup](docs/supabase-auth.md) before deploying.

The app verifies the session before loading the home screen or 3D viewer. Sign-out returns to the sign-in screen. Saved tracks use account-specific IndexedDB storage and sync with `public.tracks` under owner-only policies. Existing unscoped browser data stays separate.

The [competition server](docs/competition.md) checks the player's session on API requests. Open the same invitation with the same account on another device to take over the same runner.

## Deploy to Vercel

Production uses [CloudFront and private S3 storage](docs/massif.md#ressources-publiques-du-jeu) for terrain and public media. Vercel serves the application, offline catalogue and API. The deploy job uses the environment variable `ASSETS_PUBLISHER_ARN` to obtain temporary AWS credentials, uploads missing objects and checks their delivery before switching the application. No AWS credentials are needed to build or test a PR.

GitHub Actions owns delivery to [pyrenees-3d.vercel.app](https://pyrenees-3d.vercel.app). The [CI workflow](.github/workflows/ci.yml) runs JavaScript and Rust checks, builds the viewer, and verifies the terrain before packaging a Vercel Build Output API v3 directory. The terrain cache includes the Copernicus base and the two partial MDT05 levels. The package check requires all 4,501 tiles and the northern extension.

Pushes to `main` run the full suite and update the Rust caches. On pull requests, [the selector](scripts/ci_jobs.py) combines checks for every changed path, including both sides of renames. New revisions cancel older runs of the same PR.

| Changed files | Jobs selected on a PR |
| --- | --- |
| Root project guides and Markdown under `docs/` | Selection and final check only |
| Viewer `*.test.mjs` at the crate root | `tests` and `browsers` |
| Viewer CSS, HTML, JS at the crate root and Rust under its `src/` | `tests`, `browsers` and the site pipeline below |
| Viewer JS shared with the server, or `server/` | Same jobs plus `competition` |
| `scripts/validation/` | `benchmarks` |
| Anything else, including terrain, assets, dependencies and CI | Full suite |

The `tests` job runs the catalogue, JavaScript and Rust checks while `browsers` runs the viewer controls, mobile interactions and multiplayer tests in Chromium and WebKit. Both jobs run together so that viewer-only changes still exercise the browser tests.

The site pipeline starts the ARM64 build (`workers`) and terrain lookup (`terrain`) independently. With the same Maladeta tiles, three jobs then run in parallel.

- `camps` replays bivouacs and checks party behaviour and reconnections.
- `adventure` verifies expeditions and checks inventory budgets with the native release build.
- `viewer` builds the WebAssembly site with Trunk.

The `gameplay` job runs the [local Chromium scenarios](docs/aventure-recette.md#contrôles-de-non-régression) against the release archive from `viewer`. It covers touch controls, sports, adventure objectives, climbing, solo recovery and loss of the WebGPU device. The final check waits for these scenarios before deployment.

On a cache miss, `terrain` generates the tiles once and shares an archive. The `site` job combines the ARM64 executables and the viewer from the same run, uses the viewer’s tiles for the API, validates the package and only then caches new tiles. Intermediate archives expire after three days. Rerun the whole workflow if an archive or cache has expired.

The [replay action](.github/actions/aneto-replays/action.yml) caches the Aneto 140 and 171 executables separately for native tests and ARM64 deployment. The exact key covers the target, compiler and both build scripts, including their pinned commits and patches. Only pushes to `main` populate this cache. On a miss, the action checks out both revisions and builds them. The current workers are always built from the revision under test.

The final `check` requires successful selection and every selected job to pass. When adding viewer imports to the server, update `SHARED` and run `python3 -B scripts/test_ci_jobs.py`.

Only a push to `main` can publish. The deploy job downloads the artifact from that same run, checks that the commit is still current, deploys it with `vercel deploy --prebuilt --prod`, then compares the live HTML, tile index and a level 6 tile against the build. If the post-deploy check fails, inspect the Vercel deployment before deciding whether to roll back. The workflow never runs Supabase migrations.

The GitHub environment `vercel-production` is restricted to the `main` branch. Its variables are `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` and `VERCEL_POLICY_ID`. The [Vercel CLI OIDC policy](https://vercel.com/docs/cli/oidc-policies) named `herisson-main` grants the deploy command on this project for the GitHub Actions issuer. It requires the GitHub owner URL as audience, the repository name and numeric ID, a push on `refs/heads/main`, the production environment and the exact workflow reference. Update that policy if renaming the workflow, environment or repository. No long-lived Vercel credential is stored in GitHub.

Keep native Vercel Git deployments disconnected while this workflow is in use. The standalone `scripts/vercel-build.sh` produces only the base terrain. To reproduce the full static package on Linux in a clean checkout with Rust, the WASM target, Node 24 and Trunk 0.22.2 installed, run

```sh
bash scripts/ci-terrain.sh
(cd crates/pyren3d-viewer && trunk build --release)
node scripts/pack-vercel.mjs
```

The output goes to a new `.vercel/output` directory. The packager reads cache and content headers from `vercel.json`. This local build keeps terrain on the same origin. To reproduce the production split, set `HERISSON_LIDAR=cloudfront HERISSON_ASSETS=cloudfront` on the Trunk command and use `node scripts/pack-vercel.mjs crates/pyren3d-viewer/dist .vercel/output public-assets` with fresh output directories. Packaging does not upload files.

## Tests

```sh
cargo test --workspace
node --test crates/pyren3d-viewer/auth.test.mjs   # the JS bridge, against a fake supabase-js (no network)
npm run catalogue:verifier                          # US-38: the shipped catalogue against its schema and id registry
node --test crates/pyren3d-viewer/catalogue.test.mjs
```

The account logic (saved view lifetime, last write wins, storage paths, sign-out, status transitions, row mapping) is unit-tested in `pyren3d-terrain`; nothing in the tests calls the live project.

The GeoTIFF integration test runs only when `PYREN3D_DEM` points at the N42 E000 tile. CI does not download that tile.

```sh
PYREN3D_DEM=/path/to/Copernicus_DSM_COG_10_N42_00_E000_00_DEM.tif cargo test -p pyren3d-dem --lib
```

## Summits

Summit labels are drawn over this terrain. The official Spanish name comes first, with the UIAA altitude, and the local Aragonese or Catalan name underneath. The catalogue and the name overrides are in `data/ALTITUDES.md`. The marker sits on the heightfield (the highest sample within 45 m of the OSM point, plus 4 m), not at the official altitude. A ridge between the camera and that anchor ghosts a tier-A label and hides a tier-C one. Clicking a marker or its label dispatches `pyren3d-peak-selected` on `window`, updates `selectedPeak()`, and opens the summit card. The selected label turns orange (`#FF7A3D`, ink `#1A1206`) and the terrain draws an orange ring at the summit.

The card is the glass panel on the right. The title is the official Spanish name, with the local name underneath when it differs. The large figure is the UIAA altitude. The OSM `ele` sits under it. When the two altitudes differ, the row shows the gap in metres (`écart`). When they are equal, it reads `concordante avec UIAA`. Each figure names its source (the December 1995 UIAA bulletin, or the OpenStreetMap `ele` tag), and the OSM node links to openstreetmap.org. Escape (`KeyboardEvent.code`), the close button, or a click on empty terrain closes the card and leaves the camera where it is. Clicking another summit switches the card. Flight keys keep working while it is open.

A glass search field at the top left (hidden on narrow viewports) matches `data/peaks.geojson` on the Spanish name and the local name, ignoring case and accents. A short list opens under the field; each row's second line ends with the horizontal distance and 8-point direction from the camera eye (`Tuca d'el Mich · 8,2 km S`, metres to the nearest 10 m under 1 km), kept current while the list is open. A query with no match shows « Aucun sommet ne correspond à « … ». Le catalogue compte 15 sommets. Essayez : Aneto, Maladeta, Mulleres. » and the view does not move. Choosing a match flies the camera to that summit and selects it, which opens the card. Escape clears the query, or leaves the field when it is already empty. Keys typed in the field do not fly the camera; `KeyboardEvent.code` flight keys are unchanged outside it.

## Saved tracks and GPX export

Use **T** to manage saved tracks in **Mes traces**. The simulation and the run report can still [export a ghost GPX](docs/fantome.md) for a watch. The viewer no longer accepts GPX files.

## Not in this pass

The heading tape and minimap of the designed HUD, and touch controls come later. Planned improvements for saved tracks include the dashed pass for hidden parts, direction chevrons, hover widening and the hover tooltip on the 3D track (with the matching profile cursor), duplicate detection, changing a track's colour, summits marked on the profile.

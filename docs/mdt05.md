# MDT05, the fine terrain of the « Détail du relief » (US-15)

Levels 5 and 6 of the Maladeta quadtree come from the IGN / CNIG **MDT05**
(Modelo Digital del Terreno, 5 m, 1.ª cobertura PNOA-LiDAR). Levels 0 to 4 stay
the Copernicus GLO-30 base. This file records where the data comes from, what
was decided about heights, and how to rebuild it.

## Source

| | |
| --- | --- |
| Product | MDT05, 1.ª cobertura PNOA-LiDAR, 5 m |
| Served by | public INSPIRE WCS 2.0.1, `https://servicios.idee.es/wcs-inspire/mdt` |
| Coverage | `CoverageId=Elevacion4258_5`, `format=image/tiff` |
| Capabilities | `https://servicios.idee.es/wcs-inspire/mdt?request=GetCapabilities&service=WCS&version=2.0.1` |
| Raster | signed 16-bit integer metres, tagged EPSG:4326 (the coverage name says ETRS89 / 4258; horizontally the two agree to centimetres and no shift is applied) |
| Grid | 1/22 200° (4.5045…e-05°, 5.00 m of latitude at 111 km/°). `wcs-plan` snaps subsets to this grid so strips share pixel edges |
| MTN50 sheets | 180 « Benasque » (32-09), E 0°28′45″–0°48′45″ / N 42°30′–42°40′; 148 « Vielha » (32-08), same longitudes, N 42°40′–42°50′ (the fringe north of 42.667°) |
| Official sheet files | `PNOA_MDT05_ETRS89_HU31_0180_LID.TIF` and `…_0148_LID.TIF` at <https://centrodedescargas.cnig.es/CentroDescargas/modelo-digital-terreno-mdt05-primera-cobertura>. They are UTM 31N, which the CLI refuses (it reads geographic rasters). The WCS was used instead because it needs no account |
| Licence | Orden FOM/2807/2015, IGN data policy (<https://www.ign.es/web/ign/portal/politica-datos>): compatible with CC-BY 4.0, attribution required, « Obra derivada de » for a derived work |
| Credit shown | `Obra derivada de MDT05 (1.ª cobertura PNOA-LiDAR) © Instituto Geográfico Nacional / CNIG.` |

The WCS refuses a raster wider or taller than 4096 px. The box 0.50–0.73° E,
42.57–42.71° N is 5 106 × 3 108 px, so it is fetched in two longitude strips
that overlap by 0.005° (111 columns). Subset edges are snapped to the native
grid (an odd overlap is split 55 / 56 px, never on a half-pixel); otherwise
the service stretches each strip and they will not join. The overlap is
pixel-identical (largest difference 0 m), and the CLI joins the strips in
memory. The planning is `pyren3d-dem wcs-plan`; the download is
`scripts/fetch-mdt05.sh`.

## Rebuild

```sh
cargo run -p pyren3d-dem --release -- tile        # GLO-30, levels 0 to 4 (as before)
scripts/fetch-mdt05.sh --tile                     # fetch the strips, then add levels 5 and 6
```

Or, with files already on disk (one mosaic, or the strips; integer or float):

```sh
cargo run -p pyren3d-dem --release -- detail --mdt05 mdt05-maladeta.tif
cargo run -p pyren3d-dem --release -- detail --mdt05 west.tif --mdt05 east.tif
```

`detail` never rewrites levels 0 to 4. It deletes any previous level 5 and up,
writes the new ones, and updates `index.json` (`max_level`, the elevation
range, and a `detail` block: source, coverage id, licence, sheets, vertical
datum note, raster extent, blend width, and the tiles that exist per level).
Running `pyren3d-dem tile` again rebuilds the base and **deletes** levels 5
and 6; run `detail` after it.

## Two isolated depressions in the source

At Crabioules and Lézat, two 7 × 4 pixel patches drop hundreds of metres
below their immediate neighbours. The [repair](../crates/pyren3d-dem/src/detail/repair.rs)
runs on the joined raster before either fine level is sampled. It requires
the known centre values near each location and a complete, high perimeter.
If the signature disappears on a new download, it leaves that area alone.

The repair estimates heights inside each patch by harmonic interpolation
from the fixed perimeter, accounting for the different pixel dimensions.
It never lowers a sample. These heights are estimates for the game. The
original GeoTIFFs, the base terrain and the 50° walking limit are unchanged.

## Crossing a partially loaded area

Outside Adventure, movement measures both ends of a slope on the finest grid available at
both points. A missing child or parent falls back to the next common level.
The same rule applies to testing local switchbacks. A change of grid starts
a new rolling grade window, so the offset between the two DEMs does not
count as a sudden climb. In the other walking modes the viewer
holds neighbouring meshes within 30 m of the walker at a shared detail
level while the next tiles load. This does not delay network requests.

## Permanent ridge detail

At the Crabioules crossing the summit moves horizontally between the two
DEMs. Between 6.8 and 12 m along the initial bearing of 292.27053° from
(−6858.14, 4676.91), the regional DEM climbs 5.63 m while the fine mesh
descends 5.62 m. A constant altitude correction cannot fix the direction.

Adventure uses a [permanent grid](../crates/pyren3d-terrain/src/ridges.rs)
over the complete game area, on or off trails. All 4,096 tiles use the same
4.88 m spacing and decimetre heights. The native worker and the offline
viewer include [the same bytes](../crates/pyren3d-terrain/src/ridges.bin).
Slope, GPS guidance, player movement and ascent use the same triangles,
including the shaping at Mahomet. On [T1 to T4 paths](massif.md), the
height probe moves to the centre line across the walking surface. The
original grid still supplies the hillside slope for equipment checks.
These are game surfaces. Neither the
spacing nor the precision of the encoding measures real-world accuracy.

The 49 southern rows use the repaired level 6 files unchanged. The
[northern extension](../scripts/relief_nord.py) covers the other 15 rows.
It samples the IGN France LiDAR HD terrain model on a 5 m Lambert-93 grid
from [Géoplateforme](https://data.geopf.fr/wms-r) and MDT05 in the east.
Credit for the French model is **MNT LiDAR HD © IGN France, Licence Ouverte
2.0**, retrieved 30 December 2026. The Spanish and Copernicus credits above
and below also apply. The layers overlap between 0.6502 and 0.6522° E.
The linear blend with the original southern tiles runs from 5,410 to
5,500 m north of the origin, before the feather of the old raster.
The two surveys have different dates and vertical references. The overlap
reduces steps at their edges. The outer borders of the original southern
tiles retain their Copernicus blend. All shared tile edges must be identical.

The 8,901,992 byte pack uses independently indexed rANS streams. Each tile
selects one of eight frequency tables. A predictor estimates the next
decimetre value from its neighbours. Residuals are exact and the escape
symbol stores the original u16. The decoder expands each visited tile once,
up to 33.1 MiB if the entire square is visited. A native regression test
checks all 17,305,600 decoded samples including duplicate borders against
the original uncompressed grid checksum. Repacking requires checking the
worker's compressed terrain fingerprint even if this checksum is unchanged.

The viewer loads all 341 regional height grids up front. It computes
elevation bounds including skirts before selecting which regional meshes
to upload for the current view. At a stride change the viewer keeps the
fine contact meshes and rebuilds the other visible ones as needed. Each
tile has one GPU index buffer. Regular tiles use 16-bit indices. Meshes
with more than 65,536 vertices retain 32-bit indices. The shadow pass
uses the complete surface, and the distant Diorama view shares the same
skirt indices with the full mesh.

In Adventure, complete groups touching the
80 m neighbourhood of the player are immediately available at level 6,
even in Eco and before any detail requests complete. Outside that area
the distant landscape can still change with the quality setting. Local
cosmetic mesh displacements are disabled in Adventure. Other modes keep
their own streamed detail and local refinements. Level 6 skirts extend at
least 160 m below the edge to hide gaps against coarser neighbours, including
the measured 145 m difference near Aiguille Morin. Vertical skirts are
excluded from the walkable surface.

To rebuild from the repository root, first generate the ordinary Maladeta
tiles as above. The [extractor](../scripts/ridge-terrain.py) uses Python 3
with NumPy, rasterio, pyproj and curl. It caches the four northern GeoTIFFs
in the ignored directory `data/cache/adventure/`. Keep those originals to
repeat a build if the providers revise the surveys.

```sh
python3 -B scripts/ridge-terrain.py
cargo test -p pyren3d-terrain --lib ridges:: -- --include-ignored
```

Check the [terrain and guidance tests](aventure-recette.md#traverser-les-crabioules-et-un-raccord-en-cours-de-chargement)
and [private replay compatibility](aventure-recette.md#contrôles-de-non-régression).
The terrain fingerprint includes the extract. Updating the bytes requires
review of the [supported terrain versions](../crates/pyren3d-terrain/src/bin/adventure/version.rs),
the route anchor heights and the altitude migration for saved walks.
The following layout describes only the original streamed tiles.

## Layout and size

With the northern extension to 42.75° N the root spans 19 995.50 m.
Each tile stores 65 × 65 samples, 8 450 bytes, in `u16` decimetres,
65535 = nodata. Level 5 posts every 9.76 m, level 6 every 4.88 m.

| Level | Tiles written | Of a full square |
| --- | --- | --- |
| 5 | 832 (x 0–31, y 0–25) | 1 024 |
| 6 | 3 328 (x 0–63, y 0–51) | 4 096 |
| Total | 4 160 tiles, 35 152 000 bytes (33.5 MiB) | 5 120 tiles, 43 264 000 bytes |

The MDT05 strips still stop at 42.71° N. Every written level-5 tile has its four
level-6 children, and every level-4 tile touching the box has its four level-5
children, so the viewer can split a tile without leaving a hole. Tiles are
static files `tiles/{level}/{x}/{y}.u16`. The `terrain-v2.bin` pack contains
only the base levels.

## Vertical datum: no offset applied

- GLO-30 (levels 0 to 4): orthometric heights on **EGM2008**.
- MDT05 (levels 5 and 6): IGN calls them « alturas ortométricas »; the Spanish
  official vertical datum is **REDNAP** (mean sea level at Alicante). The
  product pages read for this work do not name a geoid model inside the WCS
  payload, so none is claimed here.

MDT05 minus GLO-30 was measured over the box (GLO-30 sampled bilinearly,
25 296 points every 25 MDT05 pixels, `datum-stats.json` of the preparation):

| Sample | n | mean | median | std |
| --- | --- | --- | --- | --- |
| all | 25 296 | +0.07 m | +0.44 m | 9.6 m |
| gentle 3 × 3 patches (range < 15 m) | 23 648 | −0.19 m | +0.41 m | 8.0 m |

By altitude: valleys below 1800 m, mean −6.0 m; 1800–2500 m, +0.2 m; above
2500 m, +3.7 m. The scatter of several metres and its slope-dependent pattern
are what a 30 m grid against a 5 m one gives (a ridge is lower on the coarse
grid, a valley floor higher). It is not a stable geoid offset of a few
decimetres, so **no constant offset is applied**.

## Where the two meet

- **Edge of the MDT05 raster.** Inside the raster, within 50 m (`--feather-m`)
  of its edge, each post is the MDT05 height pulled toward the GLO-30 parent
  (the level-4 tile at that position) with a smoothstep weight: exactly the
  parent at the edge, exactly MDT05 from 50 m inward. Outside the raster, and
  wherever MDT05 has no value, the post is the parent height. Nothing is added.
  The same function of position gives the same value on both sides of a tile
  edge, so tiles of one level still share their edge posts.
  The [quadtree](../crates/pyren3d-terrain/src/quadtree.rs) computes both
  the posts and the parent boundaries from the root origin. Rounding each
  tile origin separately could leave a whole column without heights on
  the way to Maupas, creating a gap and a false slope. For older local
  datasets, rerun `scripts/fetch-mdt05.sh --tile` from the repository root
  and rebuild the viewer. This keeps the original GLO-30 levels.
- **Between levels while flying.** A level-5 or 6 tile next to a coarser tile
  differs by the few metres above. The viewer's vertical skirts close the gap
  as for any level change; the heights are not blended there.

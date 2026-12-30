# PNOA orthophotos on the terrain (US-17)

In Réaliste the relief is draped with IGN Spain imagery. The browser requests
the Maladeta orthophotos at zooms 13 to 18 from CloudFront. Each image is an
unmodified JPEG from the official WMTS. The original WMTS serves satellite
overviews, areas outside the archive and requests that fail on CloudFront.
See the [publication guide](massif.md#photos-aériennes-de-la-maladeta) for the
index, the storage budget and the procedure for updating the archive.
Where there is no
photo (the service fails or a tile is not loaded yet), the stylised relief
shading stays, with no holes and soft seams. On the French side, outside PNOA,
the IGN France orthophotos fill the gap (US-17b, [`ign-france.md`](ign-france.md));
the relief shows there only when neither service has a photo.

Pure logic (Web Mercator, tile choice, the no-data detector, the slot cache,
retries, « Habillage ») is in `crates/pyren3d-terrain/src/ortho.rs` and is
unit-tested natively. The browser side is `crates/pyren3d-viewer/src/ortho_gpu.rs`
(fetch, texture array, bind groups), `ortho.rs` (the control, `localStorage`,
the credit, the hooks), `app_ortho.rs` (per-frame hook) and `shader.wgsl`
(`ortho_photo` in `fs_realistic`).

## Service

| | |
| --- | --- |
| Capabilities | `https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetCapabilities&VERSION=1.0.0` |
| Encoding | KVP only (the RESTful paths answer 400) |
| Layer | `OI.OrthoimageCoverage` « Imágenes de satélite Sentinel y ortofotos PNOA »: Sentinel-2 at scales smaller than 1:70 000, PNOA orthophotos above |
| Style / format | `default`, `image/jpeg` (PNG also exists; JPEG is used) |
| Tile matrix set | `GoogleMapsCompatible` (EPSG:3857, spherical Web Mercator, R = 6 378 137 m), levels 0–20, 256 × 256 px, top-left corner (−20 037 508.342789244, 20 037 508.342789244); `TILECOL` grows east, `TILEROW` grows south |
| CORS | `access-control-allow-origin: *`, `cache-control: public, max-age=31536000` |
| Licence | CC BY 4.0 scne.es (Orden FOM/2807/2015); fees: none |

Tile URL:

```
https://www.ign.es/wmts/pnoa-ma?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=OI.OrthoimageCoverage&STYLE=default&FORMAT=image/jpeg&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}
```

Check values (unit-tested): Aneto (0.6567° E, 42.6311° N) is z16 (32887, 24172),
z17 (65775, 48345), z18 (131550, 96690); Port de Vénasque (0.6355° E,
42.7045° N) is z16 (32883, 24154). Ground resolution at 42.64° N: z14 ≈ 7.0 m/px,
z15 ≈ 3.5, z16 ≈ 1.76, z17 ≈ 0.88, z18 ≈ 0.44.

## Attribution

While a photo contributes to the image (habillage above 0 and at least one
loaded photo tile on a visible terrain tile), the credits show, in Spanish
(`lang="es"`):

> PNOA 2024 CC-BY 4.0 scne.es · © Instituto Geográfico Nacional de España / CNIG

The [official mosaic table](https://pnoa.ign.es/pnoa-imagen/estado-del-proyecto)
dates Aragón Norte and Cataluña Interior to 2024. The catalogue year applies
to the archived aerial photographs. No satellite overview is republished.
The image credit is hidden when no Spanish imagery contributes to the scene.

## Mapping onto the terrain

The terrain frame is East-Up-North (X east, Y up, Z north) on the
equirectangular `LocalProjection` centred 0.615° E 42.66° N. Every drawn
terrain tile gets its own group-1 bind group: a uniform and the shared texture
array. The uniform maps the world position to a pixel of the tile's WMTS grid:

- x: `ref.x + dx · sx` (Mercator x is linear in longitude);
- y: `ref.y + dz · (c1 + dz · (c2 + dz · c3))`, the cubic Taylor expansion of
  the Mercator ordinate around the tile's south-west corner.

The constants are computed in f64 on the CPU from a per-tile reference, so f32
only ever sees deltas of a few kilometres: the shader matches the f64 Mercator
to better than 0.1 px at z18 (tested). Sampling uses the gradients of the
continuous grid position (`textureSampleGrad`), so cell borders have no mip
seam.

## Zoom selection

For each drawn terrain tile:

1. Target ground size = min(mesh spacing of the tile, one screen pixel at the
   distance from the camera to the tile's box). Screen pixel =
   `distance · 2 · tan(fov/2) / viewport height px`.
2. Continuous zoom = the zoom whose ground resolution at 42.64° N equals the
   target; integer zoom = its ceiling, clamped to **9 … 18** (never above z18,
   ≈ 0.44 m/px).
3. Hysteresis: a tile keeps its zoom while the continuous zoom stays within
   0.35 of the band that zoom owns.
4. Grid cap: the WMTS tiles covering the terrain tile (with a one-texel margin)
   must fit **6 × 6**; otherwise the zoom drops until they do.
5. If the visible grids need more than 70 % of the cache, the planner lowers
   the target zooms together until the grids fit. The `bias` counter records
   this initial reduction. The other 30 % keeps existing images available
   during transitions.
6. The planner uses spare slots within that 70 % to restore one zoom level
   in the foreground. Starting at the camera, it tries each 32 m distance
   band as a whole and stops at the first one that would exceed the budget.
   Nearby tiles can exchange places within a band without exchanging detail
   levels. Shared WMTS images count once. The original zoom targets still
   control hysteresis on the next frame.
7. Fetch order: nearest visible terrain tile first. The renderer and the cache
   use the same mesh bounds, including skirts. Hidden tiles retain their zoom
   history while their texture slots can be reused. Nothing is fetched in « Relief ».

While a cell's own tile is not loaded, the nearest loaded ancestor (up to 5
zooms coarser) is drawn instead, so a zoom-in shows a coarser photo rather than
flashing the relief. On a zoom-out the finer grid stays until the coarser one
is complete. A newly arrived tile fades in over 300 ms over what was there.

## No-data detection (French side)

North of the border (around 42.709° N near 0.615° E) the high-zoom PNOA tiles
show a placeholder: large rectangles of near-constant olive or khaki, sometimes
with a thick black border line. Each decoded tile is checked before upload and
its photo coverage is written into the alpha channel:

1. 4 × 4 px blocks that are flat (mean channel std < 2) and olive
   (20 ≤ G − B ≤ 60, mean < 175) are candidates.
2. Only large connected groups are no data: at least 64 blocks (32 when the
   group touches the tile edge), with a mean std under 1.1. Real meadows,
   lakes and scree make small or less flat groups and stay photo.
3. The mask is dilated by one block, small enclosed photo islands (< 256
   blocks) are filled, and the black border line next to it (blocks ≥ 25 %
   near-black) is added.
4. Coverage ramps from 0 to 1 over 16 px away from the mask.

That coverage is also where the IGN France photo of the same tile is
composited in (PNOA wins where it has photo; see [`ign-france.md`](ign-france.md)).

Mipmaps are built on the CPU with coverage-weighted colours, so the olive never
bleeds into the photo at a distance. On the probe tiles (`probe_samples_report`,
ignored test, see the test's doc comment): 94 Spanish tiles, 0 % flagged; 14
tiles north of 42.73° N, 10 flagged (70 % of their pixels), the four kept being
real imagery of the Val d'Aran.

To rerun it, dump 256 × 256 tiles as raw RGBA (`*.rgba`) into `fr/` and `es/`
under one directory, then:

```sh
PYREN3D_ORTHO_SAMPLES=/path/to/dir cargo test -p pyren3d-terrain probe_samples_report -- --ignored --nocapture
```

## Cache and network limits

- One `Rgba8Unorm` texture array of 256 px layers with full mip chains (about
  341 KiB per layer). Each layer is a whole texture: with clamp-to-edge and
  linear filtering nothing bleeds between tiles, so no gutter is needed.
- Byte budget 64 MiB (192 layers) on desktop GPUs, 32 MiB (96 layers) on
  integrated or software renderers and narrow screens; at most 256 entries and
  never more than the device's array-layer limit.
- The cache reserves slots for all requested images, even those still in
  flight. Visible transitions and coarser ancestors use the remaining slots,
  nearest first. The least recently used unprotected layer is recycled.
  The renderer resolves bindings after uploads and ignores bindings from
  earlier frames. A full cache can therefore replace a blurry ancestor even
  after a long flight across the map.
- At most six photo requests run concurrently. At most four uploads occur
  per frame. Leaving the view aborts the request and its fallback.
- The first photographic request starts one shared index download. The
  viewer requests a single HTTP byte range per JPEG. It requires status 206,
  the indexed length and a decodable 256 × 256 image. On a network error,
  a rejected response or a 2.5 s timeout it retries via the source WMTS
  with a separate 10 s deadline. A failed index is retried after 30 s
  on the next photo request.
- Failed tiles back off for 2 s, 8 s, 30 s, then 15 min. Eight consecutive
  failures pause that service for 60 s. The two countries have independent
  retry state, and WMTS-only overviews cannot pause the hosted photographs.

## « Style visuel »

In Réglages or Parenthèses, select **Réaliste** to stream aerial imagery.
The browser saves the choice in `pyren3d.landscape` (`illustre`, `diorama`,
`realiste`). First visits use Illustré. A previous `pyren3d.diorama=true`
is honoured until a new style is selected. Switching back to either illustrated
style stops requests. Tiles may stay in the bounded cache.

The two terrain fragment entry points share meshes and shadow data. Keeping
them separate limits Metal compilation cost. The photographic pass softens
cast shadows because some are already in the image. Valley light, sky haze,
snow and rock detail are simulated. Close steep faces blend into procedural
rock. The underlying terrain resolution and collisions are unchanged.

To verify, open `/?meteo=chaud&sun=matin#cam=0.635,42.656,3650,146,-15`
on desktop, select Réaliste and check that `photoOnScreen` becomes true.
Switch to Diorama, then Illustré. Check `wanted` and `pending` return to zero,
the credits disappear, and the camera and quality setting stay in place.

Dev hooks:

- `window.pyren3dSetHabillage(mode)` checks the active renderer without changing it (`"photo"` for Réaliste, `"cretes"` otherwise).
- `window.pyren3dHabillage()` returns the current style key.
- `window.pyren3dOrthoInfo()`: JSON counters (`loaded`, `pending`, `failed`,
  `givenUp`, `paused`, `aborted`, `evictions`, `atlasBytes`, `capacity`,
  `wanted`, `bias`, `noDataTiles`, `photoOnScreen`, `factor`, `zooms` histogram
  of recent grids, `lastError`…), refreshed every 15 frames.
- In a stationary view with all images available, `missing` (requested keys
  absent from the GPU) and `fallback` (visible keys using an ancestor) should
  both return to zero. `pinned` counts resident protected slots. `cdnLoaded`
  and `cdnFailed` count successful JPEG reads and failed CDN attempts,
  including index failures. Confirm `cdnLoaded` rises and no French requests
  remain pending after crossing the border.

"""Join crown centres to forest stands and sample the published mixtures."""

import json

import numpy as np
from rasterio.features import rasterize
from scipy.spatial import cKDTree

# The order is part of the index. Four mesh families share their geometry
# across related taxa. Summer colours are art direction, not survey values.
HOOK, FIR, LEAF, SCOTS = range(4)
TAXA = {
    # These first four entries also serve the altitude-only fallback.
    "Pinus uncinata": (HOOK, "32462e", "Pin à crochets"),
    "Abies alba": (FIR, "243a2a", "Sapin pectiné"),
    "Fagus sylvatica": (LEAF, "446230", "Hêtre commun"),
    "Pinus sylvestris": (SCOTS, "384e32", "Pin sylvestre"),
    "Betula alba": (LEAF, "658438", "Bouleau blanc"),
    "Juniperus communis": (HOOK, "435b4c", "Genévrier commun"),
    "Corylus avellana": (LEAF, "577539", "Noisetier"),
    "Fraxinus excelsior": (LEAF, "597433", "Frêne commun"),
    "Populus nigra": (LEAF, "476b42", "Peuplier noir"),
    "Quercus humilis": (LEAF, "596438", "Chêne pubescent"),
    "Quercus petraea": (LEAF, "515e2d", "Chêne sessile"),
    "Sorbus aucuparia": (LEAF, "536a36", "Sorbier des oiseleurs"),
    "Populus tremula": (LEAF, "668348", "Tremble"),
    "Acer platanoides": (LEAF, "4c7132", "Érable plane"),
    "Salix caprea": (LEAF, "697f4e", "Saule marsault"),
    "Ulmus glabra": (LEAF, "4c683c", "Orme de montagne"),
    "Tilia cordata": (LEAF, "637736", "Tilleul à petites feuilles"),
    "Quercus faginea": (LEAF, "5c6537", "Chêne faginé"),
    "Betula pendula": (LEAF, "728d45", "Bouleau verruqueux"),
    "Populus x canadensis": (LEAF, "527148", "Peuplier du Canada"),
    # A genus, pair of genera or leaf type is deliberately kept as such.
    "Betula sp.": (LEAF, "658438", "Bouleau"),
    "Salix sp.": (LEAF, "607744", "Saule"),
    "Abies spp.": (FIR, "2a4134", "Sapin"),
    "Abies / Picea": (FIR, "304d3d", "Sapin ou épicéa"),
    "Pinus spp.": (SCOTS, "385036", "Pin"),
    "Quercus spp.": (LEAF, "4f6031", "Chêne"),
    "broadleaf": (LEAF, "50703a", "Feuillu indéterminé"),
    "conifer": (FIR, "365242", "Résineux indéterminé"),
}
TAXON_ID = {s: i for i, s in enumerate(TAXA)}
# High bits of the taxon byte. The attributes describe a stand, never a
# botanical identification of the stem underneath the LiDAR peak.
ESTIMATE, GROUP, MIXTURE, SINGLE = range(4)
GROUPS = {
    "Betula sp.",
    "Salix sp.",
    "Abies spp.",
    "Abies / Picea",
    "Pinus spp.",
    "Quercus spp.",
    "broadleaf",
    "conifer",
}
MAX_HEIGHT = {"Juniperus communis": 10, "Corylus avellana": 12}


def palette():
    if len(TAXA) > 64:
        raise ValueError("Taxon table exceeds six bits")
    return b"".join(
        bytes([model]) + bytes.fromhex(rgb) for model, rgb, _ in TAXA.values()
    )


def stands_at(paths, grid, shape, row, col):
    stands = []
    for path in paths:
        features = json.loads(path.read_bytes())["features"]
        if not features:
            raise ValueError(f"No stands in {path}")
        stands.extend(features)
    # Burn at the same cell centres as the height grid. Never dilate a
    # stand into a gap or ignore interior holes.
    polygons = [(s["geometry"], i) for i, s in enumerate(stands, 1)]
    ids = rasterize(polygons, out_shape=shape, transform=grid, dtype="uint16")
    return [s["properties"]["species"] for s in stands], ids[row, col]


def variates(x, y):
    """Stable draw per metre cell, independent of order and render settings."""
    v = (x.astype("u4") * np.uint32(0x9E3779B1)) ^ (
        y.astype("u4") * np.uint32(0x85EBCA77)
    )
    v ^= v >> 16
    v *= np.uint32(0x7FEB352D)
    v ^= v >> 15
    v *= np.uint32(0x846CA68B)
    v ^= v >> 16
    return v / 2**32


def sample(mix, heights, draws):
    """Relative cover is a proxy for frequency, constrained by stature."""
    names = sorted(mix)
    if not names or not all(n in TAXA and 0 < mix[n] < np.inf for n in names):
        raise ValueError(f"Unknown or invalid stand composition {mix}")
    weights = np.array([mix[n] for n in names], float)
    eligible = heights[:, None] <= [MAX_HEIGHT.get(n, 45) for n in names]
    cumulative = np.cumsum(weights * eligible, axis=1)
    if np.any(cumulative[:, -1] == 0):
        raise ValueError(f"No eligible taxon in {mix}")
    choice = (draws[:, None] * cumulative[:, -1:] >= cumulative).sum(axis=1)
    taxa = np.array([TAXON_ID[n] for n in names], dtype="u1")[choice]
    kind = np.array(
        [
            GROUP if n in GROUPS else MIXTURE if len(names) > 1 else SINGLE
            for n in names
        ],
        dtype="u1",
    )[choice]
    return taxa | (kind << 6)


def classify(points, ground, mixtures, direct, forest_count=None):
    x, y, height, _ = points.T
    draws = variates(x, y)
    ids = direct.copy()
    # Only borrow the mixture of a nearby surveyed stand at similar altitude.
    # A 75 m altitude change costs as much as 150 m horizontal separation.
    missing = ids == 0
    known = ~missing
    # Isolated trees can inherit a nearby stand but cannot redefine it.
    if forest_count is not None:
        known[forest_count:] = False
    if missing.any() and known.any():
        space = np.column_stack((x, y, 2 * ground))
        # A canonical input order also settles equidistant ties consistently.
        anchors = np.flatnonzero(known)
        anchors = anchors[np.lexsort((x[anchors], y[anchors]))]
        index = cKDTree(space[anchors])
        dist, neighbour = index.query(space[missing], distance_upper_bound=150)
        ok = np.isfinite(dist)
        ids[np.flatnonzero(missing)[ok]] = ids[anchors[neighbour[ok]]]

    result = np.empty(x.size, "u1")
    remote = ids == 0
    result[remote] = by_elevation(ground[remote], draws[remote])
    order = np.argsort(ids, kind="stable")
    offsets = np.bincount(ids, minlength=len(mixtures) + 1).cumsum()
    for i, mix in enumerate(mixtures):
        at = order[offsets[i] : offsets[i + 1]]
        if at.size:
            result[at] = sample(mix, height[at], draws[at])
    result[missing] &= 63
    return result, ids


def by_elevation(ground, draws):
    # Far from a survey, retain the game's four elevation bands. Freeze
    # the choice against GLO-30, so terrain LOD cannot change a taxon.
    def ramp(a, b):
        t = ((ground - a) / (b - a)).clip(0, 1)
        return t * t * (3 - 2 * t)

    weights = np.column_stack(
        (
            ramp(1650, 1900),
            ramp(1200, 1450) * (1 - ramp(1700, 1950)),
            1 - ramp(1500, 1750),
            0.6 * (1 - ramp(1650, 1850)),
        )
    )
    cumulative = weights.cumsum(axis=1)
    return (draws[:, None] * cumulative[:, -1:] >= cumulative).sum(axis=1).clip(0, 3)

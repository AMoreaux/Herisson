"""French stands from IGN BD Forêt V2 (D031, 2019 edition) and V1 (1996).

Source IGN – BD Forêt version 2. Source IGN – BD Forêt version 1.
Licence Ouverte Etalab 2.0. https://www.data.gouv.fr/datasets/bd-foret-r
Classes: https://inventaire-forestier.ign.fr/IMG/pdf/dc_bdforet_2-0.pdf
"""

import json
from pathlib import Path

import numpy as np
import requests
from pyproj import Transformer
from shapely import box, get_parts, transform
from shapely.geometry import mapping, shape

HD = Path(__file__).resolve().parents[2] / "data/hd"
CACHE = HD / "stands-fr-work"
OUTPUT = HD / "stands-fr.geojson"
SOURCE = "Source IGN – BD Forêt version 2. Source IGN – BD Forêt version 1."
EXTENT = box(0.4929, 42.5699, 0.7371, 42.7501)
WFS = "https://data.geopf.fr/wfs/ows"
LAYERS = {
    1: "LANDCOVER.FORESTINVENTORY.V1:resu_bdv1_shape",
    2: "LANDCOVER.FORESTINVENTORY.V2:formation_vegetale",
}
WGS84 = Transformer.from_crs(2154, 4326, always_xy=True)

# The V2 majority class has 50 to <75% relative cover. Use the midpoint
# (5:3), not a measured proportion. Other unspecified mixtures split evenly.
BEECH, FIR, FIR_SPRUCE = "Fagus sylvatica", "Abies spp.", "Abies / Picea"
STANDS = {
    "FF1-09-09": {BEECH: 1},
    "FF1G01-01": {"Quercus spp.": 1},  # Deciduous oaks
    "FF1-49-49": {"broadleaf": 1},  # Other pure broadleaf
    "FF1-00": {"broadleaf": 1},
    "FF1-00-00": {"broadleaf": 1},
    "FF2G61-61": {FIR_SPRUCE: 1},
    "FF2-00": {"conifer": 1},
    "FF2-00-00": {"Pinus spp.": 1, "conifer": 1},  # Pine and non-pine conifers
    "FF31": {"broadleaf": 5, "conifer": 3},
    "FF32": {"broadleaf": 3, "conifer": 5},
    "FO1": {"broadleaf": 1},
    "FO2": {"conifer": 1},
    "FO3": {"broadleaf": 1, "conifer": 1},
}


def load(version):
    path = CACHE / f"v{version}.json"
    if path.exists():
        raw = path.read_bytes()
    else:
        r = requests.get(
            WFS,
            params={
                "SERVICE": "WFS",
                "VERSION": "2.0.0",
                "REQUEST": "GetFeature",
                "TYPENAMES": LAYERS[version],
                "BBOX": "493000,6164500,516000,6188000,EPSG:2154",
                "outputFormat": "application/json",
                "srsName": "EPSG:2154",
                "COUNT": 5000,
            },
            timeout=90,
        )
        r.raise_for_status()
        raw = r.content
    data = json.loads(raw)
    if not data["features"] or len(data["features"]) != data["numberMatched"]:
        raise ValueError(f"Incomplete IGN BD Forêt V{version} extract")
    if not data["crs"]["properties"]["name"].endswith(":2154"):
        raise ValueError("Expected Lambert-93 stand coordinates")
    if not path.exists():
        path.write_bytes(raw)
    for feature in data["features"]:
        yield feature["properties"], shape(feature["geometry"])


def historical():
    # The V1 codes are departmental. Only transfer a named genus or species
    # to a compatible component of a V2 stand. Stay 25 m away from the old
    # boundaries, the approximate positional accuracy published by IGN.
    for props, polygon in load(1):
        if props["dep"] != "31" or props["anref"] != "1996":
            raise ValueError("Check BD Forêt V1 departmental classification")
        code = props["tfifn"]
        if code in {"AH", "CU", "FU1", "FU2", "FU9"}:
            core = polygon.buffer(-25)
            if not core.is_empty:
                label = f"V1 {code} {props['libelle']}"
                yield label, BEECH if code == "AH" else FIR, core


def refine(code, stand, species):
    if species == FIR and code == "FF2G61-61":
        return {FIR: 1}
    if species == BEECH and code == "FF1-00-00":
        return {BEECH: 1, "broadleaf": 1}
    if code in {"FF31", "FF32", "FO3"}:
        group = "broadleaf" if species == BEECH else "conifer"
        return {species if k == group else k: v for k, v in stand.items()}
    return None


def split(history):
    for props, geom in load(2):
        code = props["code_tfv"]
        if code in {"LA4", "LA6", "FF0", "FO0"}:
            continue  # Heath, grass or no tree cover
        stand = STANDS[code]
        label = f"V2 {code} {props['tfv']}"
        for old_label, species, core in history:
            detail = refine(code, stand, species)
            if detail and geom.intersects(core):
                yield f"{label} + {old_label}", detail, geom.intersection(core)
                geom = geom.difference(core)
        yield label, stand, geom


def build():
    CACHE.mkdir(parents=True, exist_ok=True)
    features = []
    for label, stand, geom in split(list(historical())):
        geographic = transform(geom, lambda xy: np.column_stack(WGS84.transform(*xy.T)))
        for polygon in get_parts(geographic.intersection(EXTENT)):
            if not polygon.area:
                continue
            if polygon.geom_type != "Polygon" or not polygon.is_valid:
                raise ValueError(f"Invalid stand: {label}")
            features.append(
                {
                    "type": "Feature",
                    "properties": {"label": label, "species": stand},
                    "geometry": mapping(polygon),
                }
            )
    if not features:
        raise ValueError("No French stands in the game area")
    result = {"type": "FeatureCollection", "source": SOURCE, "features": features}
    OUTPUT.write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    print(f"{len(features)} polygons in {OUTPUT}")


if __name__ == "__main__":
    build()

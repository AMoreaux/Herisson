"""Extract Spanish forest stands from MITECO's MFE25 (IFN4, 1:25,000).

Published updates: Aragón 2023, Catalonia 2016.
https://www.miteco.gob.es/es/cartografia-y-sig/ide/descargas/biodiversidad/mfe.html
Free reuse with attribution. Fuente: © Ministerio para la Transición Ecológica
y el Reto Demográfico.
"""

import json
from pathlib import Path

import requests
from shapely.geometry import box, mapping, shape

HD = Path(__file__).resolve().parents[2] / "data/hd"
CACHE = HD / "stands-es-work/mfe25.json"
OUTPUT = HD / "stands-es.geojson"
WFS = "https://iepnb.gob.es/geoserver/mfe25/wfs"
LAYER = "mfe25:mfe25_form_arbolada"
REGION = box(0.4929, 42.5699, 0.7371, 42.7501)


def survey():
    params = {
        "service": "WFS",
        "version": "2.0.0",
        "request": "GetFeature",
        "typeNames": LAYER,
        "outputFormat": "application/json",
        "srsName": "EPSG:4326",
        "bbox": ",".join(map(str, REGION.bounds)) + ",EPSG:4326",
        "propertyName": (
            "geom,poligon,origen,descr_forarb,id_sp1,nom_sp1,nm_o1,"
            "id_sp2,nom_sp2,nm_o2,id_sp3,nom_sp3,nm_o3"
        ),
    }
    if CACHE.exists():
        raw = CACHE.read_bytes()
    else:
        response = requests.get(WFS, params=params, timeout=90)
        response.raise_for_status()
        raw = response.content
    data = json.loads(raw)
    features = data["features"]
    if not features or len(features) != data["numberMatched"]:
        raise ValueError("Incomplete MFE25 response")
    if not data["crs"]["properties"]["name"].endswith(":4326"):
        raise ValueError("Expected WGS84 stand coordinates")
    if not CACHE.exists():
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        CACHE.write_bytes(raw)
    return sorted(features, key=lambda f: f["properties"]["poligon"])


def composition(stand):
    # The MFE25 dictionary gives up to three occupation scores in tenths.
    # A species can occur twice with different growth stages. Add its scores
    # and keep the relative weights: the published total can be 8, 9 or 10.
    # Codes 57 (Salix sp.) and 73 (Betula sp.) identify only a genus.
    weights = {}
    for i in range(1, 4):
        if not stand[f"id_sp{i}"]:
            continue
        name = stand[f"nom_sp{i}"]
        score = stand[f"nm_o{i}"] or 0
        weights[name] = weights.get(name, 0) + score
    if any(score <= 0 for score in weights.values()):
        return dict.fromkeys(weights, 1)
    return weights


def extract(features):
    for feature in features:
        props = feature["properties"]
        if props["origen"] != "mfe25":
            raise ValueError(f"Unexpected forest map: {props['origen']}")
        species = composition(props)
        if not species:
            continue
        polygon = shape(feature["geometry"]).intersection(REGION)
        if polygon.area == 0:
            continue
        if not polygon.is_valid or polygon.geom_type not in ("Polygon", "MultiPolygon"):
            raise ValueError(f"Bad geometry for MFE25 polygon {props['poligon']}")
        yield {
            "type": "Feature",
            "id": int(props["poligon"]),
            "properties": {"label": props["descr_forarb"], "species": species},
            "geometry": mapping(polygon),
        }


if __name__ == "__main__":
    stands = list(extract(survey()))
    if not stands or len({f["id"] for f in stands}) != len(stands):
        raise ValueError("Empty or duplicate MFE25 stands")
    result = {
        "type": "FeatureCollection",
        "source": "MFE25. Fuente: © Ministerio para la Transición Ecológica y el Reto Demográfico",
        "features": stands,
    }
    HD.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    print(f"{len(stands)} stands in {OUTPUT}")

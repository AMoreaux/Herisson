"""Rebuild derived race fixtures in an external cache. See docs/validation-trail.md."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from statistics import median
import subprocess
import sys
from urllib.parse import urlencode
from xml.etree import ElementTree as ET

import numpy as np
from PIL import Image

import western

HERE = Path(__file__).resolve().parent
GPX = {
    "ws": (western.ROOT + "gpx/WSER2024.gpx",
           "7bf8e9b5c4f02838f0202d204ba18990a901ea9ccdcd1203023510460f9aeccf"),
    "hr": ("https://www.hardrock100.com/files/course/HR100-Course-Clockwise.gpx",
           "4d20183432cb9aa875123c94804abc4366d128917520046f3e432730632e9f9e"),
}
SPREAD = "https://www.opensplittime.org/events/hardrock-100-2026/spread"
# Race starts are both at noon UTC. The archive uses UTC throughout.
DATES = {"ws24": "2024-06-29", "ws25": "2025-06-28", "ws26": "2026-06-27", "hr26": "2026-07-10"}
FIELDS = "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_direction_10m,snowfall,cloud_cover"
# Aid station table dated 2026, clockwise with the Sydney Basin detour.
HR = [
    ("Kamm Traverse", 37.7890, -107.7972), ("Chapman", 37.8556, -107.8044),
    ("Telluride", 37.9353, -107.8071), ("Kroger", 37.9616, -107.7717),
    ("Governor", 37.9774, -107.7571), ("Ouray", 38.0283, -107.6731),
    ("Engineer", 37.9858, -107.6041), ("Grouse", 37.9177, -107.5582),
    ("Burrows", 37.9370, -107.4610), ("Sherman", 37.9007, -107.4331),
    ("Pole Creek", 37.8061, -107.4669), ("Maggie", 37.8134, -107.5360),
    ("Cunningham", 37.7932, -107.5777), ("Finish", 37.8123, -107.6655),
]


def fetch(cache, name, url):
    path = cache / name
    if not path.exists():
        data = subprocess.check_output(["curl", "-fsSL", "--retry", "3", "--max-time", "75", url])
        path.write_bytes(data)
    return path.read_bytes()


def weather(cache, key, grid):
    start = datetime.fromisoformat(DATES[key]).replace(tzinfo=timezone.utc)
    params = dict(latitude=",".join(str(a) for a, _ in grid),
                  longitude=",".join(str(b) for _, b in grid),
                  elevation=",".join(["nan"] * len(grid)), models="era5",
                  start_date=DATES[key], end_date=str(start.date() + timedelta(days=3)),
                  hourly=FIELDS)
    url = "https://archive-api.open-meteo.com/v1/archive?" + urlencode(params, safe=",")
    answer = json.loads(fetch(cache, key + ".wx", url))
    series = []
    for (lat, lon), cell in zip(grid, answer, strict=True):
        data = cell["hourly"]
        expected = [(start + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(96)]
        if (cell["latitude"], cell["longitude"]) != (lat, lon) or data["time"] != expected:
            raise ValueError(f"{key} grid or timestamp mismatch")
        hours = list(zip(*(data[k] for k in FIELDS.split(",")), strict=True))
        if len(hours) != 96 or not np.isfinite(np.array(hours, dtype=float)).all():
            raise ValueError("Missing hour")
        series.append(dict(elevation=cell["elevation"], hours=hours))
    return dict(start=int(start.timestamp()) + 43200, cells=series)


def elevations(cache, lat, lon):
    # Bilinear Terrarium interpolation at each vertex, including tile boundaries.
    scale = 2 ** 20  # zoom 13, 256 pixels per tile
    px = (1 + lon / np.pi) * scale - 0.5
    py = (1 - np.arcsinh(np.tan(lat)) / np.pi) * scale - 0.5
    x, y = px.astype(int), py.astype(int)
    offsets = [(0, 0), (1, 0), (0, 1), (1, 1)]
    keys = {(a, b) for dx, dy in offsets for a, b in zip((x+dx)//256, (y+dy)//256)}

    def tile(key):
        a, b = key
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/13/{a}/{b}.png"
        img = np.array(Image.open(BytesIO(fetch(cache, f"{a}-{b}.png", url))), dtype=float)
        return key, img[:, :, 0]*256 + img[:, :, 1] + img[:, :, 2]/256 - 32768

    with ThreadPoolExecutor(5) as pool:
        tiles = dict(pool.map(tile, sorted(keys)))
    heights = np.zeros(len(x))
    for dx, dy in offsets:
        z = np.array([tiles[a//256, b//256][b % 256, a % 256] for a, b in zip(x+dx, y+dy)])
        heights += z * (1-abs(px-x-dx)) * (1-abs(py-y-dy))
    return heights


def track(cache, course):
    url, digest = GPX[course]
    raw = fetch(cache, "hr.gpx" if course == "hr" else "w2024.gpx", url)
    if sha256(raw).hexdigest() != digest:
        raise ValueError(f"Check the edition of {url}")
    root = ET.fromstring(raw)
    points = np.array([(float(p.get("lat")), float(p.get("lon"))) for p in root.findall(".//{*}trkpt")])
    lat, lon = np.radians(points).T
    east = np.diff(lon) * np.cos((lat[1:] + lat[:-1])/2)
    north = np.diff(lat)
    metres = np.r_[0, np.cumsum(6371000 * np.hypot(east, north))]
    heading = np.r_[np.degrees(np.arctan2(east, north)), 0.]
    grid, indices = np.unique(np.round(points*4)/4, axis=0, return_inverse=True)
    for key in DATES:
        if key.startswith(course):
            weather(cache, key, grid)
    h = elevations(cache, lat, lon)
    # Smooth altitude only. Keep the original chainage and all bearings.
    z = np.mean([np.interp(metres + shift, metres, h) for shift in range(-50, 51, 5)], axis=0)
    samples = np.stack((metres*100, z*10, heading*10, indices.ravel()), axis=1).round().astype(int)
    return root, points, metres, grid, samples


def stations(kind, root, points):
    if kind == "hr":
        locations = HR
    else:
        locations = [(p.findtext("{*}name"), float(p.get("lat")), float(p.get("lon")))
                     for p in root.findall(".//{*}wpt")
                     if p.findtext("{*}name") not in ("DARDANELLES (CAL 1)", "OLYMPIC VALLEY")]
    stops = []
    for name, lat, lon in locations:
        gap = np.linalg.norm((points - [lat, lon])*[111100, 111100*np.cos(np.radians(lat))], axis=1)
        i = len(points)-1 if name in ("Finish", "PLACER HS") else int(gap.argmin())
        if gap[i] > 60:
            raise ValueError(f"{name} outside GPX by {gap[i]:.0f} m")
        stops.append((i, name))
    if kind == "ws":
        stops.sort()
        names = ["LY0N RIDGE", "RED STAR RIDGE", "DUNCAN CANYON", "ROBINSON FLAT",
                 "MILLER'S DEFEAT", "DUSTY CORNERS", "LAST CHANCE", "DEVILS THUMB",
                 "EL DORADO", "MICHIGAN BLUFF", "FORESTHILL", "PEACHSTONE (CAL 2)",
                 "FORDS BAR (CAL 3)", "RUCKY CHUCKY", "GREEN GATE", "AUBURN LAKE TRAILS",
                 "QUARRY RD", "POINTED ROCKS", "ROBIE POINT", "PLACER HS"]
        if [name for _, name in stops] != names:
            raise ValueError("Recheck Western States station order")
        stops = list(zip([i for i, _ in stops], western.STATIONS))
    return stops


def hardrock(cache):
    # Only read status and split columns. Drop incomplete or non-monotone rows.
    page = fetch(cache, "spread2026.html", SPREAD).decode()
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S)
    groups = [[], [], []]
    for index, row in enumerate(rows):
        cols = re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S)[6:]
        values = [" ".join(re.sub("<.*?>", " ", c, flags=re.S).split()) for c in cols]
        if index == 0:
            if len(values) != 15 or any(not v.startswith(name+" ") for v, (name, _, _) in zip(values[1:], HR)):
                raise ValueError("Check Hardrock station order")
            continue
        if values[0] != "Finished" or any("--" in v for v in values):
            continue
        parts = [v.split(" / ") for v in values[1:-1]]
        ins = [western.seconds(a + ":00") for a, _ in parts] + [western.seconds(values[-1])]
        outs = [western.seconds(b + ":00") for _, b in parts] + [ins[-1]]
        if len(ins) != 14 or not all(t0 < a <= b for t0, a, b in zip([0]+outs, ins, outs)):
            continue
        groups[int(ins[2] >= 8*3600) + int(ins[2] >= 9.5*3600)].append((ins, outs))

    def aggregate(group):
        def med(rows):
            return [round(median(col)) for col in zip(*rows)]
        return dict(n=len(group), elapsed=med(a for a, _ in group),
                    stops=med([y-x for x, y in zip(a, b)] for a, b in group),
                    splits=med([y-x for x, y in zip([0]+b, a)] for a, b in group))
    return [aggregate(g) for g in groups]


def build(cache):
    cache.mkdir(parents=True, exist_ok=True)
    old = json.loads((HERE / "western.json").read_text())
    output = {"courses": {}, "editions": {}}
    for kind in GPX:
        root, points, _, grid, samples = track(cache, kind)
        stops = stations(kind, root, points)
        output["courses"][kind] = dict(grid=grid.tolist(), samples=samples.tolist(),
                                        stops=stops, sha256=GPX[kind][1])
        for key in DATES:
            if key.startswith(kind):
                groups = (next(c["groups"] for c in old["cohorts"] if str(c["year"])[2:] == key[2:])
                          if kind == "ws" else hardrock(cache))
                output["editions"][key] = dict(weather=weather(cache, key, grid), groups=groups)
    return output


if __name__ == "__main__":
    data = build(Path(sys.argv[1]))
    (HERE / "races.json").write_text(json.dumps(data, separators=(",", ":"), allow_nan=False)+"\n")

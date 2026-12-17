"""Rebuild the public aggregates outside CI, never write runner records."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from statistics import median
import subprocess
import unicodedata
from xml.etree import ElementTree as ET
from zipfile import ZipFile


SOURCES = {}
ROOT = "https://www.wser.org/wp-content/uploads/"
COLUMNS = "O Q S U W Y AA AC AE AG AI AM AO AQ AS AU AW AY BA BC".split()
STATIONS = ["Lyon Ridge", "Red Star Ridge", "Duncan Canyon", "Robinson Flat",
            "Miller's Defeat", "Dusty Corners", "Last Chance", "Devil's Thumb",
            "El Dorado Creek", "Michigan Bluff", "Foresthill", "Peachstone (Cal-2)",
            "Ford's Bar (Cal-3)", "Rucky Chucky", "Green Gate", "Auburn Lake Trails",
            "Quarry Road", "Pointed Rocks", "Robie Point", "Finish"]


def fetch(url):
    raw = subprocess.check_output(["curl", "-fsSL", "--retry", "2", url])
    SOURCES[url] = sha256(raw).hexdigest()
    return raw


def route():
    import numpy as np
    from PIL import Image
    root = ET.fromstring(fetch(ROOT + "gpx/WSER2024.gpx"))
    def coords(x):
        return float(x.get("lon")), float(x.get("lat"))
    xy = np.array([coords(x) for x in root.findall(".//{*}trkpt")])
    lon, lat = np.radians(xy).T
    ds = 6371000 * np.hypot(np.diff(lon)*np.cos(lat[1:]), np.diff(lat))
    d = np.r_[0, np.cumsum(ds)]
    stations = []
    for x in root.findall(".//{*}wpt"):
        if x.findtext("{*}name") in ("DARDANELLES (CAL 1)", "OLYMPIC VALLEY"):
            continue
        gap = np.linalg.norm((xy-coords(x))*[86500, 111100], axis=1)
        if gap.min() > 60:
            raise ValueError("Unmatched station")
        stations.append(round(d[gap.argmin()]))
    stations.sort()
    if len(stations) != len(STATIONS) or abs(stations[-1]-d[-1]) > 50:
        raise ValueError("Course changed")
    # Mapzen Terrarium at zoom 12. About 30 m per pixel at this latitude.
    tx = ((1+lon/np.pi)*2**19).astype(int)
    ty = ((1-np.arcsinh(np.tan(lat))/np.pi)*2**19).astype(int)
    def tile(key):
        x, y = key
        raw = fetch(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/{x}/{y}.png")
        a = np.array(Image.open(BytesIO(raw)), dtype=float)
        return key, a[:,:,0]*256+a[:,:,1]+a[:,:,2]/256-32768
    with ThreadPoolExecutor(4) as pool:
        tiles = dict(pool.map(tile, set(zip(tx//256, ty//256))))
    h = np.array([tiles[x//256,y//256][y%256,x%256] for x,y in zip(tx,ty)])
    # Keep only an elevation profile. Equal spacing per leg, no GPS coordinates.
    legs = []
    start = 0
    for end, name in zip(stations, STATIONS):
        edges = np.linspace(start, end, round((end-start)/150)+1)
        heights = [round(float(np.median(np.interp(x+np.arange(-60,61,10), d, h)))) for x in edges]
        legs.append(dict(name=name, metres=end-start, heights=heights))
        start = end
    return legs


def rows(year):
    book = ZipFile(BytesIO(fetch(ROOT + f"stats/wser{year}.xlsx")))
    def strings(x):
        return "".join(t.text or "" for t in x.findall(".//{*}t"))
    shared = []
    if "xl/sharedStrings.xml" in book.namelist():
        shared = [strings(x) for x in ET.fromstring(book.read("xl/sharedStrings.xml"))]
    for row in ET.fromstring(book.read("xl/worksheets/sheet1.xml")).findall(".//{*}row"):
        data = {}
        for cell in row.findall("{*}c"):
            v = cell.findtext("{*}v")
            if cell.get("t") == "inlineStr":
                v = strings(cell)
            if v is not None:
                key = re.sub("[0-9]+", "", cell.get("r"))
                data[key] = shared[int(v)] if cell.get("t") == "s" else v
        yield data


def seconds(x):
    if not x or x == "--:--":
        return 0
    if ":" in x:
        h, m, s = map(int, x.split(":"))
        return h*3600 + m*60 + s
    return round(float(x)*86400)


def identity(first, last):
    return "|".join(re.sub("[^a-z]", "", unicodedata.normalize("NFKD", name.casefold()))
                    for name in (first, last))


def pikes_peak(seen):
    # The results page embeds a JS array with trailing commas and non-JSON
    # escapes. Extract only the required fields, without running any code.
    page = fetch("https://results.pikespeakmarathon.org/2023/PPM/").decode()
    data = page.split("var resultsData = ", 1)[1]
    ratios = []
    for row in re.split(r'"bib":', data)[1:]:
        def field(name):
            m = re.search(r'"' + name + r'":\s*"([^"]+)"', row)
            return m[1] if m else ""
        key = identity(field("first_name"), field("last_name"))
        times = dict(re.findall(r'"segment_([12])":\s*\{\s*"display":\s*"(\d+:\d+:\d+)"', row))
        if key.strip("|") and key not in seen and len(times) == 2:
            up, down = seconds(times["2"]), seconds(times["1"])
            if up > 0 and down > 0:
                ratios.append(down/up)
                seen.add(key)
    if len(ratios) < 100:
        raise ValueError("Check Pikes Peak timing format")
    return dict(n=len(ratios), ratio=round(median(ratios), 5))


def sample(year, seen, *, include_spread=False, summary_fn=None):
    records = rows(year)
    header = next(row for row in records if row.get("BC") == "Finish")
    if [header[c] for c in COLUMNS] != STATIONS:
        raise ValueError(f"Different station layout in {year}")
    return aggregate(year, seen, records, COLUMNS, include_spread=include_spread, summary_fn=summary_fn)


def aggregate(year, seen, records, columns, *, include_spread=False, summary_fn=None):
    # The pace groups use the third checkpoint. The late split starts
    # at Foresthill (index 10), also present in the 2021 workbook.
    groups = [[], [], []]
    finishers = complete = 0
    for row in records:
        if not 0 < seconds(row.get("B")) < 108000:
            continue
        finishers += 1
        times = [seconds(row.get(c)) for c in columns]
        if not all(b > a for a,b in zip([0]+times, times)):
            continue
        complete += 1
        # Conservative proxy for repeat entrants across editions. In memory only.
        key = identity(row["D"], row["E"])
        if key in seen or not key.strip("|"):
            continue
        seen.add(key)
        # Only the first ~39 km determine the pace stratum.
        groups[int(times[2] >= 18000)+int(times[2] >= 21600)].append(times)
    def summary(group):
        if len(group) < 10:
            raise ValueError("Insufficient sample")
        if summary_fn:
            return summary_fn(group)
        splits = [[b-a for a,b in zip([0]+r,r)] for r in group]
        if include_spread:
            from statistics import quantiles
            ratios = [(r[-1] - r[11]) / r[2] for r in group]
            return dict(n=len(group), quartiles=[round(x, 5) for x in
                         quantiles(ratios, n=4, method="inclusive")])
        return dict(n=len(group), elapsed=[round(median(v)) for v in zip(*group)],
                    splits=[round(median(v)) for v in zip(*splits)],
                    last=round(median(r[-1]-r[10] for r in group)))
    return dict(year=year, finishers=finishers, complete=complete, groups=list(map(summary,groups)))


if __name__ == "__main__":
    seen = set()
    cohorts = [sample(year, seen) for year in range(2023, 2027)]
    data = dict(legs=route(), cohorts=cohorts, pikes=pikes_peak(seen), sha256=dict(sorted(SOURCES.items())))
    Path(__file__).with_name("western.json").write_text(json.dumps(data, ensure_ascii=False)+"\n")

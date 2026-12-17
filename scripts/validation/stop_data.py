"""Rebuild anonymous station medians from cached OpenSplitTime spreads."""
import json
from pathlib import Path
import re
from statistics import median, quantiles
import sys


def seconds(value):
    h, m, *s = map(int, value.split(":"))
    return 3600*h + 60*m + (s[0] if s else 0)


def edition(path, *, summary_fn=None):
    # Skip identity columns, discard incomplete and inconsistent passages.
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", path.read_text(), re.S)
    observations = []
    for i, row in enumerate(rows):
        cols = re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S)[6:]
        values = [" ".join(re.sub("<.*?>", " ", c, flags=re.S).split()) for c in cols]
        if i == 0:
            miles = [float(re.search(r"Mile ([0-9.]+)", v)[1]) for v in values[1:]]
            major = [j for j, v in enumerate(values[1:-1])
                     if v.startswith(("Sherman ", "Telluride ", "Animas Forks ", "Ouray "))]
            continue
        if not values or values[0] != "Finished" or any("--" in v for v in values):
            continue
        times = [tuple(map(seconds, v.split(" / "))) for v in values[1:-1]]
        if len(times) != len(miles)-1 or times[-1][1] >= seconds(values[-1]):
            continue
        last = moving = 0
        record = []
        for arrival, departure in times:
            if not last < arrival <= departure:
                break
            moving += arrival - last
            record.append((moving, departure-arrival))
            last = departure
        else:
            finish = moving + seconds(values[-1]) - last
            observations.append((times[2][0], record, finish))
    # Thirds defined by early passage, never by finish. The course reverses.
    observations.sort(key=lambda x: x[0])
    n = len(observations)
    groups = []
    for rank in range(3):
        part = observations[rank*n//3:(rank+1)*n//3]
        stations = list(zip(*(row for _, row, _ in part), strict=True))
        groups.append(dict(n=len(part), moving=[median(a for a, _ in s) for s in stations],
                           stops=[median(b for _, b in s) for s in stations]))
    output = dict(metres=[round(v*1609.344) for v in miles], major=major, groups=groups)
    if "Telluride" in rows[0] and 2 in major:
        # Clockwise only. Hold the pace band fixed at Telluride.
        if not (43_000 < output["metres"][2] < 46_000 and 108_000 < output["metres"][8] < 111_000):
            raise ValueError("Check Telluride and Burrows")
        ratios = [[], [], []]
        passages = [[], [], []]
        for t, record, finish in observations:
            group = int(t >= 8*3600) + int(t >= 9.5*3600)
            ratios[group].append((finish-record[8][0])/record[2][0])
            if summary_fn:
                passages[group].append([s for s, _ in record] + [finish])
        if summary_fn:
            return [summary_fn(group) for group in passages]
        output["durability"] = [
            dict(n=len(v), quartiles=[round(q, 5) for q in quantiles(v, n=4, method="inclusive")])
            for v in ratios]
    return output


if __name__ == "__main__":
    cache = Path(sys.argv[1])
    fixtures = {year: edition(cache / f"hr{year}.html") for year in (2024, 2025)}
    fixtures[2026] = {"durability": edition(cache / "hr2026.html")["durability"]}
    print(json.dumps(fixtures, indent=2))

"""Rebuild aggregate downhill splits from public timing sheets outside CI."""
import json
from pathlib import Path
from statistics import median, quantiles

import western
from short_trail_data import pikes_rows


def summarize(rows):
    times = [b-a for a, b, finish in rows if 0 < a < b <= finish]
    if len(times) < 100:
        raise ValueError("Check downhill timing coverage")
    low, _, high = quantiles(times, method="inclusive")
    return dict(n=len(times), median_s=median(times), q1_s=low, q3_s=high)


def wser(year):
    data = list(western.rows(year))
    header = next(row for row in data if "Finish" in row.values())
    cols = [next(c for c, name in header.items() if name == station)
            for station in western.STATIONS]
    return [summarize(tuple(western.seconds(row.get(cols[i])) for i in (start, end, -1))
                      for row in data if row.get("A", "").isdigit())
            for start, end in ((7, 8), (10, 13))]


if __name__ == "__main__":
    pm = summarize((s.get(6, 0), s.get(10, 0), s.get(10, 0))
                   for status, s in pikes_rows("PPM", 2023) if status.isdigit())
    races = dict(pm=[pm], ws23=wser(2023), ws24=wser(2024))
    Path(__file__).with_name("downhill.json").write_text(
        json.dumps(dict(races=races, sources=western.SOURCES), indent=2)+"\n")

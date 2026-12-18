"""Aggregate public splits for finishers. No identity or row-level data saved."""
import json
from pathlib import Path
from statistics import median, quantiles

import western
from short_trail_data import pikes_rows


def summarize(rows):
    # First checkpoint, following segment, remaining race. Compare within
    # similar middle times without using the final result to form groups.
    rows = sorted((b-a, a, end-b) for a, b, end in rows if 0 < a < b < end)
    if len(rows) < 100:
        raise ValueError("Check timing coverage")
    bands = []
    for i in range(10):
        group = sorted(rows[i*len(rows)//10:(i+1)*len(rows)//10], key=lambda x: x[1])
        n = len(group)//3
        fast, slow = group[:n], group[-n:]
        bands.append([round(100*(median(x[j] for x in fast)/median(x[j] for x in slow)-1), 3)
                      for j in (1, 0, 2)])
    shares = [a/(a+b+c) for b, a, c in rows]
    return dict(n=len(rows), opening_pct=[round(100*x, 3) for x in quantiles(shares, n=4)],
                bands_pct=bands)


def pikes(code):
    result = []
    for status, stamps in pikes_rows(code, 2023):
        if status in ("DQ", "DNF"):
            continue
        if status != "OCO" and not status.isdigit():
            raise ValueError("Unknown race status")
        # No Name, Barr Camp, finish.
        result.append(tuple(stamps.get(i, 0) for i in (2, 3, 6 if code == "PPA" else 10)))
    return summarize(result)


def wser(year):
    data = western.rows(year)
    header = next(row for row in data if "Finish" in row.values())
    cols = [next(c for c, name in header.items() if name == station)
            for station in ("Lyon Ridge", "Duncan Canyon", "Finish")]
    return summarize(tuple(western.seconds(row.get(c)) for c in cols)
                     for row in data if row.get("A", "").isdigit())


if __name__ == "__main__":
    races = dict(pa=pikes("PPA"), pm=pikes("PPM"), ws23=wser(2023), ws24=wser(2024))
    Path(__file__).with_name("starts.json").write_text(
        json.dumps(dict(races=races, sources=western.SOURCES), indent=2)+"\n")

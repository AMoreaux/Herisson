"""Offline preparation only. Stream UCSD FitRec, retain no route or identifier."""
import collections
import gzip
import hashlib
import json
import re
import sys
import numpy as np


def measurement(line):
    # Raw FitRec is Python-like text. Never execute it or evaluate expressions.
    arrays = {}
    for key in ("timestamp", "latitude", "longitude", "heart_rate", "altitude"):
        match = re.search(rb"""['"]""" + key.encode() + rb"""['"]:\s*\[([^\]]+)\]""", line)
        if not match or not re.fullmatch(rb"[\d., +Ee\-]+", match[1]):
            return
        arrays[key] = np.fromstring(match[1], sep=",")
    t, lat, lon, hr, z = arrays.values()
    if any(len(x) != 500 or not np.isfinite(x).all() for x in arrays.values()):
        return
    t -= t[0]
    if not 3300 <= t[-1] <= 6000 or min(np.diff(t)) <= 0 or max(np.diff(t)) > 30:
        return
    lat, lon = np.radians(lat), np.radians(lon)
    d = 6371000 * np.hypot(np.diff(lat), np.cos(lat[1:]) * np.diff(lon))
    if (d / np.diff(t)).max() > 9:
        return
    dist = np.r_[0, d.cumsum()]
    def window(start):
        edges = np.arange(start, start + 601, 60)
        v = np.diff(np.interp(edges, t, dist)) / 60
        heights = np.interp(edges, t, z)
        pulse = np.interp(np.arange(start, start+600), t, hr)
        if (min(v) < 1.8 or max(v) > 5 or np.std(v) > 0.25 or
                np.ptp(heights) > 15 or abs(heights[-1]-heights[0]) > 5 or
                min(pulse) < 90 or max(pulse) > 205):
            return
        return v.mean(), pulse.mean()
    a, b = window(600), window(2700)
    if a and b and abs(a[0]/b[0]-1) <= 0.03:
        return float(b[1]-a[1])


def main():
    athletes = collections.defaultdict(list)
    n = 0
    with gzip.GzipFile(fileobj=sys.stdin.buffer) as stream:
        for line in stream:
            n += 1
            if n % 25000 == 0:
                print(n, len(athletes), file=sys.stderr, flush=True)
            if not re.search(rb"""['"]sport['"]:\s*['"]run['"]""", line):
                continue
            uid = re.search(rb"""['"]userId['"]:\s*(\d+)""", line)
            if uid and (value := measurement(line)) is not None:
                athletes[hashlib.sha256(uid[1]).digest()].append(value)
    if n != 253020:
        raise ValueError(f"Unexpected FitRec count {n}")
    result = {}
    for group, test in [('development', False), ('test', True)]:
        sample = [v for k, v in athletes.items() if (k[0] < 85) == test]
        if len(sample) < 10:
            raise ValueError("Not enough distinct athletes")
        result[group] = dict(users=len(sample), runs=sum(map(len, sample)),
                             drift_bpm=round(float(np.median([np.median(v) for v in sample])), 2))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()

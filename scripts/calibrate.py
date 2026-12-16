"""Local FIT experiment for the Pyrénées 3D engine. See docs/calibration.md."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import math
from pathlib import Path
from statistics import median
import subprocess

import fitdecode
import numpy as np


def read_fit(path):
    rows, sessions = [], []
    with fitdecode.FitReader(path, check_crc=fitdecode.CrcCheck.RAISE) as reader:
        for msg in reader:
            if msg.frame_type != fitdecode.FIT_FRAME_DATA or msg.name not in ("record", "session"):
                continue
            fields = {field.name: field.value for field in msg.fields}
            if msg.name == "session":
                sessions.append(fields)
            elif fields.get("timestamp") is not None:
                rows.append([fields["timestamp"].timestamp(), fields.get("distance"),
                             fields.get("enhanced_altitude", fields.get("altitude")),
                             fields.get("heart_rate"), fields.get("enhanced_speed", fields.get("speed"))])
    if len(sessions) != 1 or len(rows) < 120 or sessions[0].get("sport") != "running":
        raise ValueError("Expected one continuous running activity")
    s = sessions[0]
    return activity(np.array(rows, dtype=float), s["start_time"].timestamp(),
                    s["total_elapsed_time"], s["total_ascent"])


def activity(samples, start, elapsed, ascent):
    t, d, h, hr, v = samples.T
    valid = np.isfinite(t) & np.isfinite(d) & np.isfinite(h)
    if len(samples) < 120 or not np.isfinite(t).all() or valid.mean() < .9 or np.any(np.diff(t) < 0):
        raise ValueError("Missing or non-monotone watch data")
    if not isinstance(ascent,(int,float)) or not 0 <= ascent <= 30000 or not 60 <= elapsed <= 172800:
        raise ValueError("Invalid total ascent or elapsed time")
    distance_valid = np.isfinite(d)
    d = np.interp(t, t[distance_valid], d[distance_valid])
    if not 1000 <= d[-1]-d[0] <= 350000 or np.diff(d).min() < -5 or np.diff(d).max() > 250:
        raise ValueError("Short or discontinuous recording")
    d = np.maximum.accumulate(d)
    d -= d[0]
    dist = d[-1]
    # Boundaries every ~50 horizontal metres. Median height around each
    # boundary suppresses sensor noise. Route inputs have no timestamps.
    edges = np.linspace(0, dist, round(dist / 50) + 1)
    left = np.searchsorted(d, edges - 12)
    right = np.searchsorted(d, edges + 12, side="right")
    z = np.interp(edges, d[valid], h[valid])
    for i, (a, b) in enumerate(zip(left, right)):
        if a < b and valid[a:b].any():
            z[i] = np.nanmedian(h[a:b])
    slopes = np.diff(z) / np.diff(edges)
    if abs(slopes).max() > 1:
        raise ValueError("Implausible elevation jump")
    # Keep the watch outcomes separate. Elapsed time includes watch pauses.
    dt = np.diff(t, prepend=t[0])
    velocity = np.where(np.isfinite(v), v, np.diff(d, prepend=0) / np.maximum(dt, .01))
    moving = (dt > 0) & (dt <= 5) & (velocity >= .2)
    weights = np.where(moving, dt, 0)
    seconds = float(weights.sum())
    if seconds < 60 or seconds > elapsed + 5:
        raise ValueError("Invalid moving time")
    observed = moving & (hr >= 30) & (hr <= 235)
    mean_hr = (float(np.average(hr[observed], weights=dt[observed]))
               if weights[observed].sum() >= .8 * seconds else None)
    indices = np.searchsorted(edges[1:-1], d)
    classes = np.where(slopes >= .05, 0, np.where(slopes <= -.05, 2, 1))
    by_grade = np.bincount(classes[indices], weights=weights, minlength=3)
    halves = [np.bincount(classes[indices], weights=weights * mask, minlength=3).tolist()
              for mask in (d < dist/2, d >= dist/2)]
    density = ascent * 1000 / dist
    terrain = 1. if density < 15 else 1.1 if density < 60 else 1.25
    return dict(start=start, km=dist/1000, ascent=ascent, density=density, altitude=float(np.mean(z)),
                points=np.column_stack([edges, z]).tolist(), terrain=terrain,
                seconds=seconds, elapsed=elapsed, hr=mean_hr, halves=halves, by_grade=by_grade.tolist())


def simulate(binary, profile, route, levels, personal=None):
    payload = dict(profile=profile, personal=personal or {}, points=route["points"], terrain=route["terrain"], intensities=levels)
    execution = subprocess.run([binary], input=json.dumps(payload, allow_nan=False)+"\n",
                               capture_output=True, text=True, check=True)
    return dict(zip(levels, json.loads(execution.stdout), strict=True))


def proximity(a, b):
    # All features are available from the route before the start.
    def effort(q):
        return q["km"] + q["ascent"] / 100
    return (abs(math.log(effort(a)/effort(b))) + abs(a["density"]-b["density"])/35
            + abs(a["altitude"]-b["altitude"])/1500)


def forecast(training, route):
    near = sorted(training, key=lambda a: proximity(a, route))[:5]
    return int(median(a["level"] for a in near)), [a["id"] for a in near]


def residuals(run):
    model = run["grid"][run["level"]]
    result = {}
    if run["hr"] is not None and "hr" in model:
        result["hr"] = run["hr"] - model["hr"]
    for index, key in [(0, "climb"), (2, "descent")]:
        if run["by_grade"] and run["by_grade"][index] >= 300:
            result[key] = model["by_grade"][index] / run["by_grade"][index] - 1
    # Compare like grades, never the first climb to the last descent.
    if run["seconds"] >= 5400 and "halves" in model:
        early, late = run["halves"]
        a, b = model["halves"]
        ratios = [(b[i]/late[i]) / (a[i]/early[i]) - 1 for i in range(3)
                  if min(early[i], late[i]) >= 600 and a[i] > 0]
        if ratios:
            result["late"] = median(ratios)
    return result


def adjustments(training, hills):
    pool = [r["residuals"] for r in training if (r["density"] >= 15) == hills]
    output = {}
    for key, limit in dict(climb=.20, descent=.32, hr=15, late=.10).items():
        values = [r[key] for r in pool if key in r]
        n = len(values)
        if n >= 3:
            delta = median(values) * n / (n + 2)
            output[key] = round(max(-limit, min(limit, delta)), 4)
    return output


def calibrate(routes, profile, binary):
    if len(routes) < 7:
        raise ValueError("At least seven distinct runs required")
    routes = sorted(routes, key=lambda a: a["start"])
    if len({r["start"] for r in routes}) != len(routes):
        raise ValueError("Duplicate activity")
    for n, r in enumerate(routes, 1):
        r["id"] = n
    train = routes[:int(len(routes)*.8)]
    def fit(r):
        r["grid"] = simulate(binary, profile, r, list(range(25, 86, 2)))
        r["level"] = min(r["grid"], key=lambda i: abs(math.log(r["grid"][i]["seconds"]/r["seconds"])))
        r["residuals"] = residuals(r)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(fit, train))
    def predict(r):
        prior = r["id"] <= len(train)
        # Exclude the current run from the secondary cross-validation.
        others = [a for a in train if a is not r]
        level, neighbours = forecast(others, r)
        factors = adjustments(others, r["density"] >= 15)
        corrected = simulate(binary, profile, r, [level], factors)[level]
        grid = r["grid"] if prior else simulate(binary, profile, r, sorted({65, level}))
        summary = {k:r[k] for k in ("id","km","ascent","density","altitude","terrain","seconds","elapsed","hr","by_grade")}
        return dict(**summary, test=not prior, intensity=level, neighbours=neighbours,
                    residuals=r.get("residuals"), factors=factors, v3=corrected,
                    fitted=r.get("level"), baseline=grid[65], personal=grid[level])
    return [predict(r) for r in routes]


def export_profile(rows):
    # The protected test set is never included in the exported settings.
    # No identifiers, timestamps, HR, coordinates or raw measurements.
    train = [r for r in rows if not r["test"]]
    return {"format": "pyrenees-intensity-1",
            "adjustments": {"flat": adjustments(train, False), "hills": adjustments(train, True)},
            "routes": [
        [round(r["km"], 3), round(r["ascent"]), round(r["altitude"]), r["fitted"]]
        for r in rows if not r["test"]
    ]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("profile", type=Path)
    parser.add_argument("--binary", default="target/release/examples/calibration")
    parser.add_argument("--export", type=Path, help="New personal file to use in race preparation")
    args = parser.parse_args()
    profile = json.loads(args.profile.read_text())
    files = sorted(p for p in args.folder.iterdir() if p.suffix.lower() == ".fit")
    result = calibrate([read_fit(path) for path in files], profile, args.binary)
    if args.export:
        with args.export.open("x", encoding="utf-8") as file:
            json.dump(export_profile(result), file, allow_nan=False)
    print(json.dumps(result, allow_nan=False))


if __name__ == "__main__":
    main()

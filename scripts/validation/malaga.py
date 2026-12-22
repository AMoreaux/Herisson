"""Reproduce the public HR aggregates offline. Only group means leave memory."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

import numpy as np
import pandas as pd

FILES = {
    "subject-info.csv": "e9ca5ba20eb1272df56c11d3e584ec3997d5484454812bd94966e58082415f16",
    "test_measure.csv": "3b5ed5586dc7412ccdfb26f804e29c06482a2a1df2060399c2731ebc68d4613d",
}


def windows(person, samples):
    if not (person.Age >= 18 and 40 <= person.Weight <= 150):
        return
    g = samples.dropna(subset=["time", "VO2", "HR", "Speed"])
    g = g[(g.time >= 0) & (g.HR >= 45) & (g.HR < 225) & (g.VO2 > 200)]
    if len(g) < 200:
        return
    g = g.groupby("time").mean(numeric_only=True)
    end = g.Speed.idxmax()
    if g.Speed.max() < 12 or end < 480:
        return
    seconds = np.arange(0, end + 1)
    o2 = np.interp(seconds, g.index, g.VO2) / person.Weight
    pulse = np.interp(seconds, g.index, g.HR)
    speed = np.interp(seconds, g.index, g.Speed)
    peak = np.convolve(o2, np.ones(30) / 30, "valid").max()
    maxhr = np.convolve(pulse, np.ones(10) / 10, "valid").max()
    if not (30 <= peak <= 90 and 150 <= maxhr <= 220):
        return
    user = int(person.ID)
    split = "test" if hashlib.sha256(str(user).encode()).digest()[0] < 85 else "dev"
    for start in range(120, len(seconds) - 30, 30):
        block = slice(start, start + 30)
        reserve = ((o2[block] - 3.5) / (peak - 3.5)).mean()
        if speed[block].min() >= 7 and 0.40 <= reserve < 0.90:
            yield user, split, int(reserve * 10), reserve, maxhr, pulse[block].mean()


def main(directory):
    for filename, digest in FILES.items():
        if hashlib.sha256((directory / filename).read_bytes()).hexdigest() != digest:
            raise ValueError(filename)
    people = pd.read_csv(directory / "subject-info.csv").set_index("ID_test")
    tests = pd.read_csv(directory / "test_measure.csv")
    records = [row for key, g in tests.groupby("ID_test") for row in windows(people.loc[key], g)]
    frame = pd.DataFrame(records, columns=["user", "split", "band", "reserve", "peak", "hr"])
    rows = frame.groupby(["user", "split", "band"]).mean().reset_index()
    points = rows[["reserve", "peak"]].values.tolist()
    result = subprocess.check_output(
        ["cargo", "run", "--locked", "-p", "pyren3d-terrain", "--example", "physiology", "--", "--pulse"],
        cwd=Path(__file__).resolve().parents[2], input=json.dumps(points), text=True)
    rows["before"] = (55 + rows.reserve * (rows.peak - 55) - rows.hr).abs()
    rows["after"] = (json.loads(result) - rows.hr).abs()
    summary = {}
    for split, group in rows.groupby("split"):
        scores = group.groupby("user")[["before", "after"]].mean().mean()
        print(split, "MAE (bpm)", scores.round(3).to_dict(), file=sys.stderr)
        summary[split] = {
            "people": group.user.nunique(),
            "bands": group.groupby("band").agg(
                n=("user", "size"), reserve=("reserve", "mean"),
                peak=("peak", "mean"), hr=("hr", "mean")
            ).round(6).to_dict(orient="records"),
        }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1]))

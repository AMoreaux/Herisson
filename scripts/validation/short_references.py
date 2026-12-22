"""Reproduce the two short-course baselines offline, outside the CI job."""
import argparse
import json
from pathlib import Path
import subprocess

from replays import require
from score import read
import short_trail
import starts
import withdrawals as ws


def intensity(results):
    rows = {}
    for key in short_trail.RACES:
        runs = [r for policy in ws.PLANS for r in results[ws.tag(key, policy)]]
        row = dict(last=ws.histogram(runs, len(short_trail.landmarks(key)["stops"])))
        for effort in (48, 65, 90, 100):
            group = results[ws.tag(key, (effort, 60, 1.))]
            row[str(effort)] = [r["time"] if r["cause"] is None else None for r in group]
            if key.startswith("p") and effort == 48:
                row["barr"] = [r["times"][1] for r in group]
        rows[key] = row
    return rows


def opening(results):
    return {tag: [[r["times"][0], r["times"][-1], round(r["late"], 3)] for r in runs]
            for tag, runs in results.items()}


def reproduce(request, binary, filename, tags, aggregate):
    raw = subprocess.check_output(["git", "show", f"45907e7:scripts/validation/{filename}"],
                                  cwd=Path(__file__).parent)
    baseline = json.loads(raw)
    inputs = {field: {tag: request[field][tag] for tag in tags} for field in ("plans", "days")}

    def replay(courses):
        data = json.dumps(dict(inputs, courses=courses))
        runs = json.loads(subprocess.check_output([binary], input=data, text=True))
        require(set(runs) == set(tags), f"Scénarios incomplets pour {filename}")
        return aggregate(runs)

    # Check the unmodified historical outputs before changing just the geometry.
    original = replay({key: short_trail.landmarks(key) for key in short_trail.RACES})
    require(all(baseline[k] == row for k, row in original.items()), f"Référence différente pour {filename}")
    baseline.update(replay(request["courses"]))
    return json.dumps(baseline, indent=2) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("efforts", metavar="d59b4bd", type=Path)
    parser.add_argument("openings", metavar="8eb1a34", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    request = dict(courses={}, days={}, plans={})
    short_trail.add(request, read("short_trail.json"), western=())
    starts.add(request, keys=short_trail.RACES)
    policies = [*ws.PLANS, ws.STRESS, short_trail.REFERENCE]
    efforts = [ws.tag(k, policy) for k in short_trail.RACES for policy in policies]
    openings = [f"{k}/start/{level}" for k in short_trail.RACES for level in starts.LEVELS]
    first = reproduce(request, args.efforts, "short_before.json", efforts, intensity)
    second = reproduce(request, args.openings, "starts_before.json", openings, opening)
    args.output.mkdir()
    (args.output / "short_before.json").write_text(first)
    (args.output / "starts_before.json").write_text(second)


if __name__ == "__main__":
    main()

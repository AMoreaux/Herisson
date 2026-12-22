"""Reproduce the 2021 cross-check and the frozen pre-change checkpoint times."""
import json
from pathlib import Path
import re
import subprocess
import sys

import replays
import western

HERE = Path(__file__).resolve().parent


def finishers(year):
    records = western.rows(year)
    header = next(row for row in records if "Finish" in row.values())
    if [header[c] for c in ("B", "D", "E")] != ["Time", "First Name", "Last Name"]:
        raise ValueError(f"Unexpected columns for {year}")
    return header, [r for r in records if 0 < western.seconds(r.get("B")) < 108000]


def cohort_2021(*, include_spread=False, summary_fn=None):
    seen = set()
    for year in range(2022, 2027):
        _, finish = finishers(year)
        seen.update(western.identity(r["D"], r["E"]) for r in finish)
    header, records = finishers(2021)
    # The 2021 sheet has no Escarpment columns and no Ford's Bar times.
    indices = [i for i, name in enumerate(western.STATIONS) if name != "Ford's Bar (Cal-3)"]
    lookup = {name: col for col, name in header.items()}
    columns = [lookup[western.STATIONS[i]] for i in indices]
    for row in records:
        if western.seconds(row.get(lookup["Ford's Bar (Cal-3)"])):
            raise ValueError("Recheck missing station")
        for col in columns:
            # At stations with an entry and exit, use entry consistently.
            value = row.get(col, "")
            match = re.fullmatch(r"(\d+:\d\d:\d\d)-(\d+:\d\d:\d\d)", value)
            if match:
                if western.seconds(match[2]) < western.seconds(match[1]):
                    raise ValueError("Negative stop")
                row[col] = match[1]
    holdout = western.aggregate(2021, seen, records, columns, include_spread=include_spread, summary_fn=summary_fn)
    holdout["indices"] = indices
    return holdout


def build(cache, previous_binary):
    import race_data
    data = json.loads((HERE / "races.json").read_text())
    holdout = cohort_2021()
    cache.mkdir(exist_ok=True, parents=True)
    race_data.DATES["ws21"] = "2021-06-26"
    holdout["weather"] = race_data.weather(cache, "ws21", data["courses"]["ws"]["grid"])
    request = replays.inputs(data)
    request["days"]["ws21"] = holdout["weather"]
    old = json.loads(subprocess.check_output([previous_binary], input=json.dumps(request), text=True))
    return dict(holdout=holdout, sources=western.SOURCES,
                previous={key: [{"times": run["times"]} for run in runs] for key, runs in old.items()})


if __name__ == "__main__":
    result = build(Path(sys.argv[1]), sys.argv[2])
    (HERE / "endurance.json").write_text(json.dumps(result, separators=(",", ":"), allow_nan=False)+"\n")

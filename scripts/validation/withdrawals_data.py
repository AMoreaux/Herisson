"""Rebuild anonymous final checkpoint counts from the official WSER workbooks."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import western


def aggregate(rows):
    header = next(row for row in rows if "Finish" in row.values())
    columns = [next(c for c, name in header.items() if name == station)
               for station in western.STATIONS]
    if columns[-1] not in ("BA", "BC") or len(set(columns)) != len(columns):
        raise ValueError("WSER checkpoint layout changed")
    # Index 0 means no split at all. The final index includes late arrivals.
    last = [0] * (1 + len(western.STATIONS))
    late = 0
    for row in rows:
        if not row.get("A", "").isdigit():
            continue
        # 2021 also records intervals of the form HH:MM:SS-HH:MM:SS.
        values = [row.get(c) or "" for c in columns]
        stamps = [western.seconds(v.split("-", 1)[0] if ":" in v else v) for v in values]
        last[max((i for i, t in enumerate(stamps, 1) if t > 0), default=0)] += 1
        late += int(stamps[-1] >= 30 * 3600)
    return dict(last=last, late=late)


if __name__ == "__main__":
    import race_data

    editions = {f"ws{year % 100}": aggregate(western.rows(year))
                for year in range(2021, 2027)}
    output = dict(sources=western.SOURCES, stations=western.STATIONS, editions=editions)
    here = Path(__file__).parent
    grid = json.loads((here / "races.json").read_text())["courses"]["ws"]["grid"]
    race_data.DATES.update(ws22="2022-06-25", ws23="2023-06-24")
    with TemporaryDirectory() as cache:
        weather = {key: race_data.weather(Path(cache), key, grid) for key in ("ws22", "ws23")}
    (here / "withdrawals_weather.json").write_text(json.dumps(weather, separators=(",", ":")) + "\n")
    (here / "withdrawals.json").write_text(json.dumps(output, indent=2) + "\n")

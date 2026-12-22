"""Build anonymous aggregates outside CI. Provide the cached Hardrock 2026 spread."""
import json
from pathlib import Path
import sys
import endurance_data
import stop_data
import western
from long_efforts import distances, summary

HERE = Path(__file__).resolve().parent


def build(path):
    courses = json.loads((HERE / "races.json").read_text())["courses"]
    reference = json.loads((HERE / "endurance.json").read_text())
    hold = reference["holdout"]
    observed = {}
    seen = set()
    western.sample(2023, seen)
    for year in (2024, 2025, 2026):
        fn = summary(distances(courses["ws"], range(20)))
        observed[f"ws{year % 100}"] = western.sample(year, seen, summary_fn=fn)["groups"]
    fn = summary(distances(courses["ws"], hold["indices"]))
    observed["ws21"] = endurance_data.cohort_2021(summary_fn=fn)["groups"]
    if western.SOURCES != reference["sources"]:
        raise ValueError("Changement des sources Western States")
    if stop_data.edition(path).get("durability") != json.loads((HERE / "stops.json").read_text())["2026"]["durability"]:
        raise ValueError("Vérifier les passages Hardrock 2026")
    observed["hr26"] = stop_data.edition(path, summary_fn=summary(distances(courses["hr"], range(14))))
    return observed


if __name__ == "__main__":
    result = build(Path(sys.argv[1]))
    (HERE / "long_efforts.json").write_text(json.dumps(result, indent=2)+"\n")

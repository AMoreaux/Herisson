"""Rebuild Western States spread on exactly the existing timing cohorts."""
import json
from pathlib import Path

import endurance_data
import western


def build():
    seen = set()
    western.sample(2023, seen)
    cohorts = {f"ws{year % 100}": western.sample(year, seen, include_spread=True)["groups"]
               for year in (2024, 2025, 2026)}
    cohorts["ws21"] = endurance_data.cohort_2021(include_spread=True)["groups"]
    return cohorts


if __name__ == "__main__":
    Path(__file__).with_name("durability.json").write_text(json.dumps(build(), indent=2)+"\n")

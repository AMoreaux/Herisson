"""Rebuild paired finish times. Only grouped statistics leave this script."""
from collections import Counter
import json
from pathlib import Path
import re
from statistics import median
import subprocess
import western


def pikes(year):
    data = western.fetch(f"https://results.pikespeakmarathon.org/{year}/PPM/").decode()
    for row in re.split(r'"bib":', data.split("var resultsData = ", 1)[1])[1:]:
        def field(name):
            m = re.search(r'"' + name + r'":\s*"([^"]+)"', row)
            return m[1] if m else ""
        finish = re.search(r'"split_10":\s*\{\s*"display":\s*"(\d+:\d+:\d+)"', row)
        if finish and field("oa_place").isdigit():
            yield (field("first_name"), field("last_name"), field("sex"), field("age"),
                   western.seconds(finish[1]))


def cohort(year, pm):
    records = pikes(year) if pm else (
        (row["D"], row["E"], row["F"], row["G"], western.seconds(row.get("B")))
        for row in western.rows(year) if row.get("A", "").isdigit())
    rows = [(western.identity(a,b), sex, int(age), time) for a,b,sex,age,time in records
            if a and b and sex and age.isdigit() and 0 < time < 108000]
    count = Counter((name,sex) for name,sex,_,_ in rows)
    return {(name,sex): (age,time) for name,sex,age,time in rows if count[name,sex] == 1}


def build():
    root = Path(__file__).parent
    races = {}
    for key, year in (("pm", 2023), ("ws24", 2024), ("ws23", 2023), ("ws25", 2025), ("ws26", 2026)):
        before, after = (cohort(y, key == "pm") for y in (year-1,year))
        pairs = sorted((t,after[k][1]) for k,(age,t) in before.items()
                       if k in after and after[k][0]-age == 1)
        if len(pairs) < 10:
            raise ValueError(f"Check matching {key}: {len(pairs)}")
        # Form groups by previous time only, no target performance information.
        n = len(pairs)//5
        groups = [pairs[i*len(pairs)//n:(i+1)*len(pairs)//n] for i in range(n)]
        # A prospective, age-independent generic prior. Neither matched
        # entrant identity nor any target results influence the fallback.
        baseline = median(time for _,time in before.values())
        races[key] = dict(n=len(pairs), baseline=baseline, groups=[[median(a),median(b)] for a,b in (zip(*group) for group in groups)])
        # Individual errors printed here only. No raw pair or name written to disk.
        test = subprocess.run(["node", str(root/"repeat.mjs")], text=True, check=True,
                              input=json.dumps({key:dict(groups=pairs,baseline=baseline)}), capture_output=True)
        print(key, len(pairs), test.stdout.strip())
    (root/"repeat.json").write_text(json.dumps(dict(races=races, sources=western.SOURCES),indent=2)+"\n")


if __name__ == "__main__":
    build()

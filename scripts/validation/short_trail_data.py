"""Rebuild public race aggregates. No bib, name or individual split is retained."""
import csv
from io import StringIO
import json
from pathlib import Path
import re
from statistics import median
from tempfile import TemporaryDirectory

import western
from withdrawals_data import aggregate


def pikes_rows(code, year):
    page = western.fetch(f"https://results.pikespeakmarathon.org/{year}/{code}/").decode()
    data = page.split("var resultsData = ", 1)[1]
    # The marathon also reports separate rankings on the ascent and descent.
    # Only the first oa_place of each bib is the race classification.
    for row in re.split(r'"bib":', data)[1:]:
        status = re.search(r'"oa_place":\s*"([^"]+)"', row)[1]
        stamps = {int(i): western.seconds(t) for i, t in re.findall(
            r'"split_(\d+)":\s*\{\s*"display":\s*"(\d+:\d+:\d+)"', row)}
        yield status, stamps


def pikes(code, year=2023):
    arrivals, barr = [], []
    dnf = late = dq = 0
    last = (5 if year == 2022 else 6) if code == "PPA" else 10
    for status, stamps in pikes_rows(code, year):
        if status == "DQ":
            dq += 1
            continue
        if status == "DNF":
            if last in stamps:
                raise ValueError("DNF has finish time")
            dnf += 1
            continue
        if status != "OCO" and not status.isdigit():
            raise ValueError("Unknown race status")
        # Eight 2022 marathon cutoffs have no finish time. Do not
        # misclassify these as either explicit withdrawals or arrivals.
        if status == "OCO" and last not in stamps and year == 2022:
            continue
        late += int(status == "OCO")
        arrivals.append(stamps[last])
        if year == 2023 and 3 in stamps:
            barr.append(stamps[3])
    if year == 2022:
        return dict(arrivals=len(arrivals), dnf=dnf)
    return dict(arrivals=len(arrivals), dnf=dnf, late=late, dq=dq, median_s=median(arrivals),
                barr_n=len(barr), barr_s=median(barr))


def afton(km):
    page = western.fetch(f"https://www.aftontrailrun.com/{km}km-results/").decode()
    sheet = re.search(r'id="rsr-race-results"[^>]+data-key="([\w-]+)"', page)[1]
    url = f"https://docs.google.com/spreadsheets/d/{sheet}/gviz/tq?tqx=out:csv"
    rows = csv.DictReader(StringIO(western.fetch(url).decode()))
    arrivals = [western.seconds(row["Time"]) for row in rows if row["Year"] == "2024"]
    counts = afton_counts(km, 2024)
    if counts["arrivals"] != len(arrivals) or min(arrivals) <= 0:
        raise ValueError("Inconsistent Afton times")
    return dict(**counts, median_s=median(arrivals))


def afton_counts(km, year):
    # Started and DNFd columns in the official recap, excluding DNS.
    recap = western.fetch(f"https://www.aftontrailrun.com/afton-{year}-recap/").decode()
    text = " ".join(re.sub("<[^>]+>", " ", recap).split())
    row = re.search(fr"{km}K\s+\d+\s+(\d+)\s+\d+%\s+\d+\s+\d+%\s+(\d+)\s+\d+%\s+(\d+)", text)
    started, dnf, finish = map(int, row.groups())
    if started != finish + dnf:
        raise ValueError("Inconsistent Afton counts")
    return dict(arrivals=finish, dnf=dnf)


def build(cache):
    import race_data
    races = dict(pa=pikes("PPA"), pm=pikes("PPM"), a2=afton(25), a5=afton(50))
    weather = {}
    for key, day, lat, lon in (("pa", "2023-09-16", 38.75, -105.),
                               ("pm", "2023-09-17", 38.75, -105.),
                               ("af", "2024-07-06", 44.75, -92.75)):
        race_data.DATES[key] = day
        # The shared importer expects a multi-location response. Retain the
        # nearest cell and the first 36 hours, including the night before.
        series = race_data.weather(cache, key, [(lat, lon), (lat+.25, lon)])
        cell = series["cells"][0]
        cell["hours"] = cell["hours"][:36]
        weather[key] = dict(start=series["start"], cells=[cell], grid=[lat, lon])
    history = dict(pa=pikes("PPA", 2022), pm=pikes("PPM", 2022),
                   a2=afton_counts(25, 2023), a5=afton_counts(50, 2023),
                   ws=[aggregate(western.rows(year))["last"] for year in (2017, 2018, 2019)])
    return dict(races=races, history=history, weather=weather, sources=western.SOURCES)


if __name__ == "__main__":
    with TemporaryDirectory() as cache:
        data = build(Path(cache))
    Path(__file__).with_name("short_trail.json").write_text(json.dumps(data, indent=2)+"\n")

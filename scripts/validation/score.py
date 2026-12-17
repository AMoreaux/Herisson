"""Offline population checks. No private routes or network in the regression job."""
import json
import math
import os
from pathlib import Path
from statistics import mean, median
import subprocess

import equipment
import mountain_weather
import pacing
import physiology
import replays

HERE = Path(__file__).resolve().parent
TITLES = ["Durée par profil type", "Arrivée après pointage au km 39", "Montées", "Descentes", "Après Foresthill", "Dérive FC"]
GOALS = [10, 10, 12, 15, None, None]
# Allow small platform differences and modest changes on any one measure.
# Keep the initial gains even when the previous model missed its objective.
LIMITS = {False: [12, 7, 9, 14, 10, 1.5], True: [8, 6, 10, 12, 9, 1.5]}


def read(name):
    return json.loads((HERE / name).read_text())


def check(condition, message):
    if not condition:
        raise ValueError(message)


def ordered(values, n):
    check(len(values) == n and all(math.isfinite(b) and b > a for a, b in zip([0]+values, values)),
          "Missing, invalid or non-monotone checkpoints")


def error(predicted, observed):
    check(observed > 0 and math.isfinite(predicted), "Invalid durations")
    return 100 * abs(predicted / observed - 1)


def peaks(result):
    speeds = result["speeds"]
    check(len(speeds) == 3 and all(len(row) == 41 and all(math.isfinite(v) and v > 0 for v in row)
                                    for row in speeds), "Bad speed sweep")
    return [row.index(max(row))-20 for row in speeds]


def scores(result, course, pulse, test):
    legs = course["legs"]
    check(len(legs) == 20 and legs[2]["name"] == "Duncan Canyon" and
          legs[10]["name"] == "Foresthill", "Invalid course")
    slopes = [(l["heights"][-1]-l["heights"][0])/l["metres"] for l in legs]
    check([c["year"] for c in course["cohorts"]] == [2023, 2024, 2025, 2026], "Wrong editions")
    raw, finish, up, down, late = [], [], [], [], []
    for cohort in course["cohorts"]:
        if (cohort["year"] >= 2025) != test:
            continue
        check(len(cohort["groups"]) == 3, "Missing pace group")
        for group, sim in zip(cohort["groups"], result["times"], strict=True):
            ordered(sim, 20)
            ordered(group["elapsed"], 20)
            check(group["n"] >= 10 and len(group["splits"]) == 20, "Missing observations")
            # No access to later times when setting the pace scale.
            raw.append(error(sim[-1], group["elapsed"][-1]))
            scale = group["elapsed"][2] / sim[2]
            finish.append(error(scale*sim[-1], group["elapsed"][-1]))
            late.append(error(scale*(sim[-1]-sim[10]), group["last"]))
            for i in range(3, len(legs)):
                if abs(slopes[i]) >= 0.03:
                    errors = up if slopes[i] > 0 else down
                    errors.append(error(scale*(sim[i]-sim[i-1]), group["splits"][i]))
    check(len(result["drift"]) == 3 and all(math.isfinite(d) for d in result["drift"]), "Invalid FC")
    drift = pulse["test" if test else "development"]["drift_bpm"]
    return [mean(v) for v in (raw, finish, up, down, late)] + [abs(median(result["drift"]) - drift)]


def report(result, course, pulse, reference):
    lines = ["## Validation trail", "",
             "Écart absolu moyen sur les médianes de groupe, en %. FC en bpm.",
             "", "| Échantillon | Mesure | Référence | Actuel | Objectif |",
             "|---|---|---:|---:|---:|"]
    failures = []
    for test in (False, True):
        sample = "Test" if test else "Développement"
        old = scores(reference, course, pulse, test)
        new = scores(result, course, pulse, test)
        for label, a, b, goal, limit in zip(TITLES, old, new, GOALS, LIMITS[test], strict=True):
            lines.append(f"| {sample} | {label} | {a:.2f} | {b:.2f} | {goal or 'n.d.'} |")
            if b > limit:
                failures.append(f"{sample} {label} ({b:.2f} > {limit})")
    observed = course["pikes"]["ratio"]
    def pikes(data):
        values = data["pikes"]
        check(len(values) == 3 and all(math.isfinite(x) and x > 0 for x in values), "Invalid Pikes Peak")
        return error(median(values), observed)
    external = pikes(result)
    lines.append(f"| Pikes Peak | Ratio descente/montée | {pikes(reference):.2f} | {external:.2f} | n.d. |")
    if external > 11:
        failures.append("Pikes Peak")
    peak = peaks(result)
    lines += ["", f"Aux intensités de 45, 60 et 75 %, les pentes au pic de vitesse sont {peak} en %.",
              "La dérive compare les fenêtres 10–20 et 45–55 min à vitesse proche.",
              "Ces résultats agrégés ne mesurent pas la précision individuelle."]
    if any(abs(s+8) > 3 for s in peak):
        failures.append("Optimum de pente")
    return "\n".join(lines), failures


def main():
    course = read("western.json")
    inputs = json.dumps({"legs": course["legs"]})
    raw = subprocess.check_output(["cargo", "run", "--locked", "-p", "pyren3d-terrain",
                                   "--example", "validation"], cwd=HERE.parents[1],
                                  input=inputs, text=True)
    text, failures = report(json.loads(raw), course, read("fitrec.json"), read("reference.json"))
    extra, issues = physiology.replay(HERE.parents[1], read("malaga.json"))
    text += "\n" + extra
    failures.extend(issues)
    weather, issues = mountain_weather.replay(HERE.parents[1])
    text += "\n" + weather
    failures.extend(issues)
    runs, issues = replays.replay(HERE.parents[1], read("races.json"), read("races_before.json"),
                                  read("races_f83851f.json"), read("endurance.json"))
    text += "\n" + runs
    failures.extend(issues)
    gear, issues = equipment.replay(HERE.parents[1], read)
    text += "\n" + gear
    failures.extend(issues)
    strategy, issues = pacing.replay(HERE.parents[1], read)
    text += "\n" + strategy
    failures.extend(issues)
    print(text)
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
            print(text, file=file)
    if failures:
        raise SystemExit("Régression détectée pour " + ", ".join(failures))


if __name__ == "__main__":
    main()

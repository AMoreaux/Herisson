"""Absolute errors on published group means. See docs/validation-trail.md."""
import json
import math
from statistics import mean
import subprocess

# Controlled trials, in the order replayed by examples/physiology.rs.
# Baseline 9b09c42, rounded. The pulse baseline is computed from group inputs.
PROTOCOLS = {
    # PMC5079215, table 1. Two successive 30-minute periods, g/min to L.
    "humidity": ("Sueur à 31 °C, 5 humidités", "L",
                 [(a + b) * 0.03 for a, b in zip([20.8, 21.5, 20.4, 19.8, 19.4],
                                                 [28.3, 26.5, 27.6, 26.9, 27.6])],
                 [1.408, 1.542, 1.597, 1.652, 1.713], 0.08),
    # PMC10405772, separate 45 + 15 min protocol.
    "preload": ("Sueur à 30 °C", "L", [1.30], [1.659], 0.26),
    # PMC5605161, relative speed losses at LT and LTP (proxy).
    "heat": ("Ralentissement à 32 °C", "points",
             [100 * (1 - 11.7 / 12.3), 100 * (1 - 13.7 / 14.4)], [10.276, 11.883], 2.0),
    # PMID 32168107, PMID 20543747. Tracer-derived exogenous oxidation.
    "glucose": ("Glucose, 100 min", "g/min", [0.38, 0.31], [0.820, 0.747], 0.12),
    "blend": ("Mélange, deuxième heure", "g/min", [1.14], [1.000], 0.11),
}


def evaluate(result, cohorts):
    lines = ["", "## Physiologie sur tapis", "",
             "Écart absolu moyen entre les simulations et les moyennes des groupes.",
             "La FC utilise les pics observés et une FC de repos supposée de 55 bpm.",
             "La chaleur est une comparaison indirecte aux vitesses de seuil.", "",
             "| Protocole | Unité | 9b09c42 | Actuel | Limite |",
             "|---|---|---:|---:|---:|"]
    failures = []

    def check(title, unit, observations, previous, limit, values):
        if not isinstance(values, list):
            values = [values]
        if len(values) != len(observations) or not all(math.isfinite(x) for x in values):
            raise ValueError(title)
        errors = [abs(a - b) for a, b in zip(observations, values)]
        before = mean(abs(a - b) for a, b in zip(observations, previous))
        lines.append(f"| {title} | {unit} | {before:.3f} | {mean(errors):.3f} | {limit:.2f} |")
        if mean(errors) > limit or max(errors) > 2.5 * limit:
            failures.append(title)

    if len(result["hr"]) != 10:
        raise ValueError("FC")
    for start, key in [(0, "dev"), (5, "test")]:
        bands = cohorts[key]["bands"]
        observed = [b["hr"] for b in bands]
        baseline = [55 + b["reserve"] * (b["peak"] - 55) for b in bands]
        check(f"FC {key} ({cohorts[key]['people']} adultes)", "bpm",
              observed, baseline, 1.8, result["hr"][start:start + 5])
    for key, protocol in PROTOCOLS.items():
        check(*protocol, result[key])
    if result["glucose"][0] <= result["glucose"][1]:
        failures.append("Ordre des prises de glucose")
    # Rauch et al. (2022), first two hours. Absolute group means, g/min.
    carbs, fat = result["substrates"]
    lines.extend(["", "Oxydation sur tapis à 60 % de VO₂max, deux premières heures (28 coureurs)."])
    for label, measured, value in (("Glucides", 2.16, carbs), ("Lipides", 0.58, fat)):
        if not math.isfinite(value) or abs(value / measured - 1) > 0.20:
            failures.append(label)
        lines.append(f"* {label} observés {measured:.2f} g/min, simulés {value:.2f} g/min.")
    return "\n".join(lines), failures


def replay(root, cohorts):
    points = [[b["reserve"], b["peak"]] for key in ["dev", "test"] for b in cohorts[key]["bands"]]
    raw = subprocess.check_output(
        ["cargo", "run", "--locked", "-p", "pyren3d-terrain", "--example", "physiology"],
        cwd=root, input=json.dumps(points), text=True)
    return evaluate(json.loads(raw), cohorts)

"""Fixed scenarios, without any personal or inferred day-of-race records."""
from statistics import median
from pathlib import Path
import subprocess
import json

import downhill
from replays import require

SCENARIOS = dict(tired=dict(initial_fatigue=60), durable=dict(endurance=55), recovery=dict(recovery=55))


def add(request):
    for key in downhill.KEYS:
        prefix = downhill.prefix(key)
        source = f"{prefix}/downhill/none"
        for name, changes in SCENARIOS.items():
            tag = f"{prefix}/form/{name}"
            request["plans"][tag] = dict(request["plans"][source], **changes)
            request["days"][tag] = request["days"][source]


def report(short, reference, results):
    lines = ["", "## Forme au départ et aptitudes", "",
             "Écarts appariés en secondes face au même profil reposé à 50/100. "
             "État initial et aptitudes hypothétiques. Les points de passage servent uniquement à l’évaluation.", "",
             "| Course | Témoin | Fatigue 60/100 | Endurance 55 | Récupération 55 |",
             "|---|---:|---:|---:|---:|"]
    failures = []
    for key in downhill.KEYS:
        prefix = downhill.prefix(key)
        base = results[f"{prefix}/downhill/none"]
        row = [key, str(median(r["times"][-1] for r in base))]
        for name in SCENARIOS:
            runs = results[f"{prefix}/form/{name}"]
            require(len(runs) == len(base) == 3, "Profils manquants")
            for r in runs:
                downhill.verify(r)
            delta = median(r["time"]-b["time"] for r, b in zip(runs, base))
            if (delta <= 0 if name == "tired" else delta >= 0):
                failures.append(f"Réponse incohérente de {key} à {name}")
            row.append(f"{delta:+.1f}")
            if key in short["races"]:
                # Bound degradation relative to the unchanged public control.
                target = short["races"][key]["median_s"]
                def error(group):
                    return abs(median(r["time"] for r in group) / target - 1)
                if error(runs) > error(base) + 0.04:
                    failures.append(f"Écart à la médiane {key} accru de plus de 4 points")
            else:
                for (i, j), ref in zip([(7, 8), (10, 13)], reference["races"][key]):
                    split = median(r["times"][j]-r["times"][i] for r in runs)
                    if not ref["q1_s"] <= split <= ref["q3_s"]:
                        failures.append(f"Passage {key} hors intervalle interquartile à {j}")
        lines.append("| " + " | ".join(row) + " |")
    return lines, failures

def earlier_editions(data):
    races = data["races"]
    result = subprocess.run(["node", str(Path(__file__).with_name("repeat.mjs"))],
                            input=json.dumps(races), text=True, capture_output=True, check=True)
    stats = json.loads(result.stdout)
    lines = ["", "## Chrono avant départ, éditions successives", "",
             "Erreur absolue relative moyenne sur les médianes de groupes formés par temps antérieur. "
             "Aucune FC ni aucun pointage de l’édition cible ne participe au calcul.", "",
             "| Course | Paires | Groupes | Médiane antérieure du peloton | Repère personnalisé | "
             "Reprise du temps antérieur |", "|---|---:|---:|---:|---:|---:|"]
    failures = []
    for key in ("pm", "ws23", "ws24", "ws25", "ws26"):
        sample, row = races[key], stats[key]
        groups = sample["groups"]
        require(sample["n"] >= 10 and len(groups) == sample["n"]//5 and row["covered"] >= 1
                and all(0 < a < 108000 and 0 < b < 108000 for a,b in groups), "Cohorte invalide")
        lines.append(f"| {key} | {sample['n']} | {len(groups)} | {row['before']:.2f} % | "
                     f"{row['after']:.2f} % | {row['naive']:.2f} % |")
    if sum(stats[k]["after"] for k in ("ws25", "ws26")) >= sum(stats[k]["before"] for k in ("ws25", "ws26")):
        failures.append("Pas de gain face à la médiane des deux éditions antérieures")
    return lines, failures

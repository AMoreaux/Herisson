"""Field comparators and paired controls. See docs/validation-trail.md."""
import json
import math
from statistics import mean
import subprocess

# PMC9962197, Table 1, all finishers. Only the two dry editions define the scale.
OCC = [(2017, 1429, 37058), (2018, 1473, 37579), (2019, 1414, 37505), (2021, 1340, 36755)]
# PMC6527803, Table 1, group of 20 finishers, distance in km.
WINTER_MEAN, WINTER_SD = 78.7, 26.8


def validate(result):
    def series(row, n):
        if len(row) != n or not all(math.isfinite(x) and x >= 0 for x in row):
            raise ValueError("Mesures météo invalides")
        return row

    times = series(result["occ"], 4)
    if min(times) == 0:
        raise ValueError("Chrono nul")
    observed_dry = mean(OCC[i][2] for i in (1, 3))
    model_dry = mean(times[i] for i in (1, 3))
    lines = ["", "## Météo en montagne", "",
             "OCC, écart à la moyenne des deux éditions sèches de chaque série.",
             "Profil de course simplifié. Les écarts entre éditions ne mesurent pas la causalité.", "",
             "| Édition | Arrivées | Durée observée (h) | Simulée (h) | Écart observé | Simulé |",
             "|---|---:|---:|---:|---:|---:|"]
    failures = []
    for (year, count, actual), sim in zip(OCC, times):
        a, b = actual / observed_dry - 1, sim / model_dry - 1
        lines.append(f"| {year} | {count} | {actual/3600:.2f} | {sim/3600:.2f} | {a:+.1%} | {b:+.1%} |")
        if abs(a - b) > 0.05 or abs(sim / actual - 1) > 0.25:
            failures.append(f"OCC {year}")

    winter = [series(row, 2) for row in result["winter"]]
    if len(winter) != 3:
        raise ValueError("Profils hiver")
    for laps, total in winter:
        if not (0 <= total - laps < 11.4) or abs(laps - WINTER_MEAN) > WINTER_SD:
            failures.append("Lysá hora")
            break
    lines += ["", f"Lysá hora, moyenne observée sur 24 h {WINTER_MEAN} ± {WINTER_SD} km.",
              "Distances simulées en tours complets (distance totale entre parenthèses) " +
              ", ".join(f"{km:.1f} ({total:.1f})" for km, total in winter) + " km."]

    front, cross, back = series(result["wind"], 3)
    if not 0 < front < cross < back:
        failures.append("Direction du vent")
    dry, wet, shell, frost = (series(row, 2) for row in result["exposure"])
    if not (0 < wet[0] < dry[0] and wet[0] < shell[0] and wet[1] > max(dry[1], shell[1])):
        failures.append("Pluie et protection")
    if not (0 < frost[0] < dry[0] and frost[1] > dry[1]):
        failures.append("Froid")
    # PMID 39225023 reports increased oxygen consumption at matched speed.
    (v0, o0), (v1, o1) = (series(row, 2) for row in result["chamber"])
    if max(abs(v0 - 3), abs(v1 - 3)) > 0.01 or not 0 < o0 < o1:
        failures.append("Coût de la pluie avec vent à 10 °C")
    lines += ["", "Contrôles de sensibilité, hors chronos de terrain.",
              f"Vent de face / travers / dos sur 1 h à 12 °C, {front:.0f} / {cross:.0f} / {back:.0f} m.",
              f"VO₂ à 3 m/s et 10 °C, sec {o0:.2f}, pluie avec vent {o1:.2f} mL/kg/min."]
    return "\n".join(lines), failures


def replay(root):
    raw = subprocess.check_output(
        ["cargo", "run", "--locked", "-p", "pyren3d-terrain", "--example", "mountain_weather"],
        cwd=root, text=True)
    return validate(json.loads(raw))

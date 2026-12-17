"""Stratified checks after simulation. No observed split enters the runner."""
from statistics import mean

from replays import require


CONTROLS = ("ws21", "ws25", "ws26")
LEVELS = ("Rapide", "Intermédiaire", "Plus lent")


def report(data, held, baseline, runs):
    lines = ["", "## Allure automatique par niveau", "",
             "Erreur absolue relative sur les médianes de groupe, en %. "
             "Comparaison à 0061098 avec les mêmes profils synthétiques et arrêts simulés.", "",
             "| Édition | Niveau | N | Poste 3 | Arrivée |", "|---|---|---:|---:|---:|"]
    failures = []
    controls = [[] for _ in LEVELS]
    for key in ("ws24", "hr26", *CONTROLS):
        groups = (held if key == "ws21" else data["editions"][key])["groups"]
        for index, (level, group, old, run) in enumerate(
                zip(LEVELS, groups, baseline[key], runs[key], strict=True)):
            actual = group["elapsed"]
            times = run["times"]
            require(len(old) == 2 and 0 < old[0] < old[1] and 0 < times[2] < times[-1],
                    "Passages par niveau")
            pairs = [(100*abs(previous/actual[i]-1), 100*abs(times[i]/actual[i]-1))
                     for i, previous in zip((2, -1), old, strict=True)]
            cells = " | ".join(f"{before:.2f} → {after:.2f}" for before, after in pairs)
            lines.append(f"| {key} | {level} | {group['n']} | {cells} |")
            if any(after > before + 0.5 for before, after in pairs):
                failures.append(f"Allure {key}, {level}")
            if key in CONTROLS:
                controls[index].append(pairs)
    for level, sample in zip(LEVELS, controls, strict=True):
        for i, label in enumerate(("poste 3", "arrivée")):
            before, after = (mean(row[i][j] for row in sample) for j in (0, 1))
            lines.append(f"\nContrôle WS, {level}, {label} {before:.2f} → {after:.2f} %.")
            if level == LEVELS[0] and after >= before:
                failures.append(f"Allure rapide de contrôle, {label}")
    return lines, failures

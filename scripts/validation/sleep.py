"""Late night timing. The observation window is fixed by actual checkpoint times."""
from statistics import mean

from levels import CONTROLS, LEVELS
from replays import require, increasing


def metrics(groups, runs, indices, start_hour, moving_clock):
    arrivals, legs, finish = [], [], []
    for group, run in zip(groups, runs, strict=True):
        times = [run["times"][i] for i in indices]
        actual = group["elapsed"]
        require(increasing(actual, len(indices)) and increasing(times, len(indices)),
                "Chronologie nocturne")
        # Hardrock provides time between leaving one aid station and arriving
        # at the next. At WS the measured split includes station time.
        motion = moving_clock(run) if "stops" in group else run["times"]
        for j, t in enumerate(actual[:-1]):
            if j and t > 20*3600 and (t/3600 + start_hour) % 24 < 6:
                arrivals.append(abs(times[j]/t - 1))
                leg = motion[indices[j]] - motion[indices[j-1]]
                legs.append(abs(leg/group["splits"][j] - 1))
        finish.append(100*abs(times[-1]/actual[-1] - 1))
    require(arrivals and len(finish) == 3, "Pointages nocturnes absents")
    return len(arrivals), 100*mean(arrivals), 100*mean(legs), finish


def report(data, held, baseline, runs, moving_clock):
    lines = ["", "## Vigilance sur les ultras", "",
             "Écarts absolus moyens en % face aux médianes de groupe, de 9217ffa au moteur actuel. "
             "Passages après 20 h de course entre minuit et 6 h locales, arrivée exclue.", "",
             "| Édition | Pointages | Temps cumulé | Tronçon | Arrivée |", "|---|---:|---:|---:|---:|"]
    failures, controls = [], []
    for key in ("ws24", "hr26", *CONTROLS):
        groups = (held if key == "ws21" else data["editions"][key])["groups"]
        indices = held["indices"] if key == "ws21" else range(len(data["courses"][key[:2]]["stops"]))
        start = 6 if key == "hr26" else 5
        a, b = (metrics(groups, source[key], indices, start, moving_clock)
                for source in (baseline, runs))
        pairs = [(a[1], b[1]), (a[2], b[2]), (mean(a[3]), mean(b[3]))]
        cells = " | ".join(f"{u:.3f} → {v:.3f}" for u, v in pairs)
        lines.append(f"| {key} | {a[0]} | {cells} |")
        for level, old, new in zip(LEVELS, a[3], b[3], strict=True):
            if new > old + 0.5:
                failures.append(f"Arrivée après la nuit {key}, {level}")
        if key in CONTROLS:
            controls.append(pairs)
    for i, label in enumerate(("passages nocturnes", "tronçons nocturnes", "arrivée")):
        old, new = (mean(row[i][j] for row in controls) for j in (0, 1))
        lines.append(f"\nContrôle WS, {label} {old:.3f} → {new:.3f} %.")
        if i == 0 and new >= old:
            failures.append("Pointages de nuit")
    lines += ["", "Hardrock 2026, sensibilité aux micro-siestes simulées. "
              "Le sommeil des participants est inconnu.", "",
              "| Niveau | Sommeil (min) | Écart au chrono sans sieste (s) |", "|---|---:|---:|"]
    for level, run, awake in zip(LEVELS, runs["hr26"], runs["hr26/awake"], strict=True):
        require(awake["sleep_s"] == awake["naps"] == 0 and run["naps"] > 0
                and 600*run["naps"] <= run["sleep_s"] <= 1200*run["naps"],
                "Durées des siestes Hardrock")
        delta = run["times"][-1] - awake["times"][-1]
        lines.append(f"| {level} | {run['sleep_s']/60:.0f} | {delta:+d} |")
    return lines, failures

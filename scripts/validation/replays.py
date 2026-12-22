"""Offline checks for full GPX course vectors, ERA5 hours and station medians."""
import json
import math
from statistics import mean
import subprocess

LABELS = {"ws24": "Western States 2024", "ws25": "Western States 2025",
          "ws26": "Western States 2026", "hr26": "Hardrock 2026"}
# Number of original vertices, timing points, ERA5 cells, complete profiles per edition.
EXPECTED = {"ws": (15315, 20, 5), "hr": (5347, 14, 4)}
COUNTS = dict(zip(LABELS, [249, 228, 268, 115]))


def require(condition, label):
    if not condition:
        raise ValueError(label)


def increasing(times, size):
    return len(times) == size and all(math.isfinite(b) and b > a for a, b in zip([0]+times, times))


def validate(data):
    require(set(data["editions"]) == set(LABELS), "Éditions")
    for route, (size, stations, cells) in EXPECTED.items():
        course = data["courses"][route]
        points = course["samples"]
        stops = [i for i, _ in course["stops"]]
        require(len(points) == size and len(course["grid"]) == cells, route)
        require(increasing(stops, stations) and stops[-1] == size-1, "Postes")
        require(points[0][0] == 0 and all(a[0] <= b[0] for a, b in zip(points, points[1:])), "GPX")
        require(all(0 <= i < cells and -1800 <= deg <= 1800 and 0 < z < 50000
                    for _, z, deg, i in points), route)
    for key, edition in data["editions"].items():
        _, size, cells = EXPECTED[key[:2]]
        groups = edition["groups"]
        require(len(groups) == 3 and sum(g["n"] for g in groups) == COUNTS[key], key)
        for group in groups:
            require(increasing(group["elapsed"], size) and len(group["splits"]) == size
                    and min(group["splits"]) > 0, "Pointages")
            if key == "hr26":
                require(len(group["stops"]) == size and min(group["stops"]) >= 0, "Arrêts")
        require(len(edition["weather"]["cells"]) == cells, key)
        for cell in edition["weather"]["cells"]:
            require(len(cell["hours"]) == 96 and all(len(h) == 7 and all(map(math.isfinite, h))
                    for h in cell["hours"]), "Heures ERA5")


def inputs(data):
    # No measured athlete times, stops or outcomes enter the primary simulation.
    return {"courses": data["courses"],
            "days": {k: v["weather"] for k, v in data["editions"].items()}}


def metrics(groups, runs):
    raw, forecast, legs, predicted_legs = [], [], [], []
    for group, run in zip(groups, runs, strict=True):
        observed, simulated = group["elapsed"], run["times"]
        require(increasing(simulated, len(observed)), "Chronos simulés")
        scale = observed[2] / simulated[2]
        raw.append(abs(simulated[-1]/observed[-1]-1))
        forecast.append(abs(scale*simulated[-1]/observed[-1]-1))
        for i in range(3, len(observed)):
            ratio = (simulated[i]-simulated[i-1])/group["splits"][i]
            legs.append(abs(ratio-1))
            predicted_legs.append(abs(scale*ratio-1))
    return [100*mean(values) for values in (raw, legs, forecast, predicted_legs)]


def climb_indices(course):
    # All station-to-station net ascents immediately following a net
    # descent, after checkpoint 3. No timing data enter the selection.
    heights = [course["samples"][idx][1] for idx, _ in course["stops"]]
    return [i for i in range(3, len(heights)) if heights[i-2] > heights[i-1] < heights[i]]


def climb_error(groups, runs, indices):
    require(bool(indices), "Aucun enchaînement descente-montée")
    errors = []
    for group, run in zip(groups, runs, strict=True):
        t = run["times"]
        require(increasing(t, len(group["splits"])), "Chronos de montée")
        errors.extend(abs((t[i]-t[i-1])/group["splits"][i]-1) for i in indices)
    return 100 * mean(errors)


def report(data, baseline, results, stopped, previous):
    failures = []
    lines = ["", "## GPX et météo horaire", "",
             "Erreurs absolues moyennes sur les médianes de groupe, en %. Chaque paire compare "
             "le moteur de 63188de au moteur courant. WS 2024 sert au réglage.", "",
             "| Course | Effectif | Arrivée brute | Tronçons bruts | Arrivée recalée | Tronçons recalés |",
             "|---|---:|---:|---:|---:|"]
    for key, label in LABELS.items():
        groups = data["editions"][key]["groups"]
        before = metrics(groups, baseline[key])
        new = metrics(groups, results[key])
        pairs = " | ".join(f"{a:.2f} → {b:.2f}" for a, b in zip(before, new))
        lines.append(f"| {label} | {COUNTS[key]} | {pairs} |")
        if any(b > a + 0.5 for a, b in zip(before, new)):
            failures.append(label)
        for run in results[key]:
            hours = run["hourly"]
            require(len(hours) == math.ceil(run["times"][-1]/3600) or
                    abs(len(hours)*3600-run["times"][-1]) <= 1, "Couverture météo")
            require(all(0 <= h[0]-i*3600 < 1.01 and all(map(math.isfinite, h))
                        for i, h in enumerate(hours)), "Météo du coureur")
    pauses = data["editions"]["hr26"]["groups"]
    extra = metrics(pauses, stopped)[0]
    lines += ["", "Recalage au troisième poste uniquement. Les tronçons suivants excluent les "
              "arrêts mesurés à la Hardrock. Les temps de Western States incluent les arrêts.",
              f"Diagnostic indépendant du score avec les arrêts médians imposés à la Hardrock, "
              f"erreur sur la durée totale de {extra:.2f} %. Ces arrêts sont connus après la course."]
    lines += ["", "## Dynamique du terrain", "",
              "Erreurs brutes du moteur f83851f puis du moteur courant. Les remontées "
              "sont les tronçons en montée nette après une descente nette, après le 3e poste.",
              "", "| Course | Arrivée | Tronçons | Remontées | Nombre de remontées |",
              "|---|---:|---:|---:|---:|"]
    for key, label in LABELS.items():
        groups = data["editions"][key]["groups"]
        indices = climb_indices(data["courses"][key[:2]])
        def errors(runs):
            return metrics(groups, runs)[:2] + [climb_error(groups, runs, indices)]
        pairs = list(zip(errors(previous[key]), errors(results[key]), strict=True))
        cells = " | ".join(f"{a:.2f} → {b:.2f}" for a, b in pairs)
        lines.append(f"| {label} | {cells} | {len(indices)} |")
        if any(b > a + 0.5 for a, b in pairs):
            failures.append(f"{label} (terrain)")
    return "\n".join(lines), failures


def long_errors(course, groups, runs, indices):
    """Mean absolute error by group, full race and last third by GPX distance."""
    distances = [course["samples"][course["stops"][i][0]][0] for i in indices]
    cut = min(range(len(distances)), key=lambda i: abs(distances[i] / distances[-1] - 2/3))
    require(2 <= cut < len(distances)-1, "Bornes de fin de course")
    late = []
    selected = []
    for group, run in zip(groups, runs, strict=True):
        require(increasing(run["times"], len(course["stops"])), "Passages simulés")
        times = [run["times"][i] for i in indices]
        selected.append({"times": times})
        late.extend(abs((times[i]-times[i-1])/group["splits"][i]-1)
                    for i in range(cut+1, len(times)))
    return metrics(groups, selected)[:2] + [100*mean(late)]


def endurance_report(data, fixture, runs):
    held = fixture["holdout"]
    require(held["indices"] == [i for i in range(20) if i != 12], "Postes 2021")
    require([g["n"] for g in held["groups"]] == [34, 96, 29], "Groupes 2021")
    for group in held["groups"]:
        require(increasing(group["elapsed"], 19) and len(group["splits"]) == 19
                and all(math.isfinite(v) and v > 0 for v in group["splits"]), "Chronos 2021")
    lines = ["", "## Endurance sur les efforts longs", "",
             "Erreurs absolues moyennes en %, du moteur deaf253 au moteur actuel. "
             "Dernier tiers à partir du poste le plus proche des deux tiers du GPX.",
             "", "| Édition | Arrivée | Tronçons | Dernier tiers |", "|---|---:|---:|---:|"]
    failures = []
    for key, label in {**LABELS, "ws21": "Western States 2021 (contrôle)"}.items():
        course = data["courses"][key[:2]]
        groups = held["groups"] if key == "ws21" else data["editions"][key]["groups"]
        indices = held["indices"] if key == "ws21" else range(len(course["stops"]))
        old, new = (long_errors(course, groups, source[key], indices)
                    for source in (fixture["previous"], runs))
        pairs = list(zip(old, new, strict=True))
        cells = " | ".join(f"{a:.2f} → {b:.2f}" for a, b in pairs)
        lines.append(f"| {label} | {cells} |")
        if any(b > a + 0.5 for a, b in pairs):
            failures.append(f"{label} (endurance)")
    return "\n".join(lines), failures


def replay(root, data, baseline, previous, endurance):
    validate(data)

    def simulate(payload):
        return json.loads(subprocess.check_output(
            ["cargo", "run", "--locked", "-p", "pyren3d-terrain", "--example", "race_replay"],
            cwd=root, input=json.dumps(payload), text=True))

    request = inputs(data)
    weather = endurance["holdout"]["weather"]
    require(len(weather["cells"]) == 5 and all(len(c["hours"]) == 96
            and all(len(h) == 7 and all(map(math.isfinite, h)) for h in c["hours"])
            for c in weather["cells"]), "Météo 2021")
    request["days"]["ws21"] = weather
    runs = simulate(request)
    diagnostic = {"courses": {"hr": request["courses"]["hr"]}, "days": {"hr26": request["days"]["hr26"]},
                  "stops": {"hr26": [g["stops"] for g in data["editions"]["hr26"]["groups"]]}}
    summary, failed = report(data, baseline, runs, simulate(diagnostic)["hr26"], previous)
    extra, issues = endurance_report(data, endurance, runs)
    return summary + "\n" + extra, failed + issues

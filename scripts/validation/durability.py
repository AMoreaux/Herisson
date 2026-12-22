"""Paired forecasts using the same GPX, weather and synthetic abilities."""
from statistics import mean

from replays import require


def discrepancy(groups, observations, ratios):
    """Mean absolute gap in points, not a fit of scores to individual runners."""
    require(len(groups) == len(observations) == 3, "Profils manquants")
    gaps, widths = [], []
    for group, record, (slow, middle, fast) in zip(groups, observations, ratios, strict=True):
        q1, q2, q3 = record["quartiles"]
        require(group["n"] == record["n"] and 0 < q1 < q2 < q3, "Cohortes non comparables")
        require(0 < fast < middle < slow, "Inversion des profils d’endurance")
        predicted = 100*(slow-fast)/middle
        widths.append(predicted)
        gaps.append(abs(predicted-100*(q3-q1)/q2))
    return mean(gaps), mean(widths)


def ratios(runs, key, clock):
    # The 2021 missing time at Ford's Bar occurs AFTER the cut.
    cut = 8 if key == "hr26" else 11
    def profile(tag):
        for run in runs[tag]:
            times = clock(run) if key == "hr26" else run["times"]
            yield (times[-1]-times[cut])/times[2]
    return zip(profile(key+"/30"), profile(key), profile(key+"/70"), strict=True)


def report(data, held, observations, baseline, current, errors, clock):
    lines = ["", "## Variabilité et dernier tiers des ultras", "",
             "Comparaison à 851c1a7. Les scores 30 et 70 délimitent deux scénarios de "
             "sensibilité. Les quartiles réels ne mesurent pas les aptitudes individuelles.", "",
             "| Édition | N | Dispersion observée | Dispersion simulée | Écart absolu (points) "
             "| Dernier tiers | Arrivée |", "|---|---:|---:|---:|---:|---:|---:|"]
    failures = []
    controls = []
    for key in ("ws24", "hr26", "ws21", "ws25", "ws26"):
        course = data["courses"][key[:2]]
        indices = held["indices"] if key == "ws21" else range(len(course["stops"]))
        groups = held["groups"] if key == "ws21" else data["editions"][key]["groups"]
        obs = observations[key]
        def metrics(source):
            gap, width = discrepancy(groups, obs, ratios(source, key, clock))
            finish, splits, late = errors(course, groups, source[key], indices)
            return width, gap, late, finish, splits
        pairs = list(zip(metrics(baseline), metrics(current), strict=True))
        measured = mean(100*(q3-q1)/q2 for q1, q2, q3 in (g["quartiles"] for g in obs))
        cells = " | ".join(f"{a:.2f} → {b:.2f}" for a, b in pairs[:4])
        lines.append(f"| {key} | {sum(g['n'] for g in groups)} | {measured:.2f} | {cells} |")
        if any(b > a + 0.5 for a, b in pairs[2:]):
            failures.append(f"Chronos {key}")
        if key in ("ws21", "ws25", "ws26"):
            controls.append(pairs)
    for i, label in ((1, "écart à la dispersion réelle (points)"), (2, "erreur dernier tiers (%)"),
                     (3, "erreur à l’arrivée (%)")):
        old, new = (mean(c[i][j] for c in controls) for j in (0, 1))
        lines.append(f"\nContrôle WS 2021/25/26, {label} {old:.2f} → {new:.2f}.")
        if i in (1, 2) and new >= old:
            failures.append(f"Contrôle WS, {label}")
    return lines, failures

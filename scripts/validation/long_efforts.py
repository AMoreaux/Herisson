"""Late pace relative to early pace, before any finishing effort."""
from bisect import bisect_right
from statistics import mean, quantiles
from durability import discrepancy
from levels import CONTROLS, LEVELS
from replays import increasing, require


def distances(course, indices):
    return [course["samples"][course["stops"][j][0]][0]/100 for j in indices]


def late_ratio(times, metres):
    # Exclude the last 5 km. Interpolate position at 15 h on the same
    # timing grid in each pair (no Ford's Bar in the 2021 workbook).
    horizon = 15*3600
    require(len(metres) >= 5 and increasing(metres, len(metres))
            and increasing(times, len(metres)) and times[2] < horizon, "Chronologie des passages")
    end = bisect_right(metres, metres[-1]-5000)-1
    require(end > 2, "Distance insuffisante")
    if times[end] <= horizon:
        return None
    j = bisect_right(times, horizon)
    fraction = (horizon-times[j-1]) / (times[j]-times[j-1])
    start = metres[j-1] + fraction*(metres[j]-metres[j-1])
    return ((times[end]-horizon)/(metres[end]-start)) / (times[2]/metres[2])


def summary(metres):
    def compute(rows):
        values = [ratio for t in rows if (ratio := late_ratio(t, metres)) is not None]
        require(len(values) >= 10, "Groupe trop petit après 15 h")
        return {"n": len(rows), "used": len(values),
                "quartiles": [round(q, 6) for q in quantiles(values, n=4, method="inclusive")]}
    return compute


def report(data, held, observations, baseline, current, clock):
    lines = ["", "## Résistance après 15 h", "",
             "Dispersion relative des ratios d’allure tardive / initiale, en %. "
             "Comparaison à 04c7ac2, hors cinq derniers kilomètres au minimum. "
             "Arrêts compris à la Western States, arrêts aux postes déduits à la Hardrock.", "",
             "| Édition | N retenu | Dispersion observée | Simulée | Écart absolu (points) |",
             "|---|---:|---:|---:|"]
    failures, controls = [], []
    for key in ("ws24", "hr26", *CONTROLS):
        course = data["courses"][key[:2]]
        indices = held["indices"] if key == "ws21" else range(len(course["stops"]))
        groups = (held if key == "ws21" else data["editions"][key])["groups"]
        obs = observations[key]
        require(all(10 <= g["used"] <= g["n"] for g in obs), "Couverture après 15 h")
        metres = distances(course, indices)

        def ratios(source, suffix):
            for run in source[key+suffix]:
                times = clock(run) if key == "hr26" else run["times"]
                ratio = late_ratio([times[i] for i in indices], metres)
                require(ratio is not None, "Aucun passage simulé après 15 h")
                yield ratio

        def metrics(source):
            return discrepancy(groups, obs, zip(*(ratios(source, tag) for tag in ("/30", "", "/70")),
                                                strict=True))

        old, before = metrics(baseline)
        new, after = metrics(current)
        measured = mean(100*(c-a)/b for a,b,c in (g["quartiles"] for g in obs))
        lines.append(f"| {key} | {sum(g['used'] for g in obs)} | {measured:.2f} | "
                     f"{before:.2f} → {after:.2f} | {old:.2f} → {new:.2f} |")
        if key in CONTROLS:
            controls.append((old, new))
        for i, (level, group, prior, run) in enumerate(
                zip(LEVELS, groups, baseline[key], current[key], strict=True)):
            if not current[key+"/70"][i]["times"][-1] < run["times"][-1] < current[key+"/30"][i]["times"][-1]:
                failures.append(f"Ordre des chronos {key}, {level}")
            target = group["elapsed"][-1]
            if abs(run["times"][-1]-target) > abs(prior["times"][-1]-target) + 0.005*target:
                failures.append(f"Arrivée {key}, {level}")
    before, after = map(mean, zip(*controls, strict=True))
    lines.append(f"\nContrôle WS, écart après 15 h {before:.2f} → {after:.2f} points.")
    if after >= before:
        failures.append("Dispersion de contrôle après 15 h")
    return lines, failures

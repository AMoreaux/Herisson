"""Offline long-run pacing and station checks. Keep runner results out of the replay."""
from statistics import mean, median

import durability
import levels
import long_efforts
import sleep
import strategies
import downhill
import readiness
import starts
import withdrawals
import short_trail
from equipment import EDITIONS, execute
from replays import inputs, long_errors, require


def station_rows(edition, count, size):
    metres = edition["metres"]
    groups = edition["groups"]
    require(len(metres) == size+1 and all(a < b for a, b in zip([0]+metres, metres)),
            "Distances des postes")
    require(len(groups) == 3 and sum(g["n"] for g in groups) == count, "Effectif des arrêts")
    rows, targets = [], []
    for group in groups:
        moving = group["moving"]
        require(len(moving) == size and all(a < b for a, b in zip([0]+moving, moving)),
                "Horloge en mouvement")
        for i, (t, stop) in enumerate(zip(moving, group["stops"], strict=True)):
            require(stop >= 0, "Arrêt négatif")
            rows.append([metres[-1], metres[i], t, metres[i] - (metres[i-1] if i else 0),
                         i in edition["major"]])
            targets.append(stop)
    return rows, targets


def station_check(root, stations):
    lines = ["", "## Arrêts à la Hardrock", "",
             "Écart absolu moyen en minutes par poste, à temps en mouvement connu à l’entrée."]
    failures = []
    for year, count, size in (("2024", 119, 13), ("2025", 110, 14)):
        rows, targets = station_rows(stations[year], count, size)
        if year == "2024":
            constant = median(targets)
        predicted = execute(root, "station_stops", rows)
        require(all(0 <= t <= 1800 for t in predicted), "Durée d’arrêt")
        old = mean(abs(constant-t) for t in targets)/60
        new = mean(abs(s-t) for s, t in zip(predicted, targets, strict=True))/60
        lines.append(f"* {year} ({count} arrivants), médiane fixe 2024 {old:.2f} min, "
                     f"politique adaptative {new:.2f} min.")
        if new >= old:
            failures.append(f"Arrêts {year}")
    return lines, failures


def moving_clock(run):
    times, pauses = run["times"], run["breaks"]
    require(len(times) == len(pauses) and pauses[-1] == 0, "Arrêt à l’arrivée")
    moving, stopped = [], 0
    for arrival, pause in zip(times, pauses, strict=True):
        require(0 <= pause <= 1800, "Arrêt hors limites")
        moving.append(arrival-stopped)
        stopped += pause
    require(all(x < y for x, y in zip([0]+moving, moving)), "Temps en mouvement")
    return moving


def errors(course, groups, runs, indices):
    # All finish times include stops. Only Hardrock reports moving splits.
    require(len(runs) == len(groups) == 3, "Groupes d’allure")
    moving = [{"times": moving_clock(run)} if "breaks" in run else run for run in runs]
    values = long_errors(course, groups, runs, indices)
    if "stops" in groups[0]:
        values[1:] = long_errors(course, groups, moving, indices)[1:]
    return values


def spread_check(stations, results):
    lines = ["", "## Sensibilité à l’endurance", "",
             "Dispersion relative du ratio fin/début hors arrêts. Comparaison descriptive "
             "des scores 30 à 70 et de l’intervalle interquartile réel.", "",
             "| Profil | Hardrock 2024 | Hardrock 2026 | Simulation 2026 |", "|---|---:|---:|---:|"]
    failures = []
    for i, vo2 in enumerate([65, 55, 48]):
        def ratio(key):
            times = moving_clock(results[key][i])
            return (times[-1]-times[8])/times[2]
        low, middle, high = map(ratio, ["hr26/70", "hr26", "hr26/30"])
        spread = 100*(high-low)/middle
        observed = []
        for year in ("2024", "2026"):
            q1, q2, q3 = stations[year]["durability"][i]["quartiles"]
            require(0 < q1 < q2 < q3, "Quartiles Hardrock")
            observed.append(100*(q3-q1)/q2)
        lines.append(f"| {vo2} | {observed[0]:.2f} % | {observed[1]:.2f} % | {spread:.2f} % |")
        # Direction and a guard against near-collapse or exaggeration, not
        # a mapping of the unknown abilities of participants to percentiles.
        if not (low < middle < high and 4 < spread < max(observed)):
            failures.append(f"Dispersion {vo2}")
    return lines, failures


def replay(root, read):
    data = read("races.json")
    held = read("endurance.json")["holdout"]
    stations = read("stops.json")
    baseline = read("pacing_before.json")
    request = inputs(data)
    request["days"]["ws21"] = held["weather"]
    request["plans"] = {}
    for key in EDITIONS:
        major = [2, 5, 7, 9] if key == "hr26" else []
        request["plans"][key] = dict(major=major, endurance=50)
        strategies.add_plans(request, key)
        for score in [30, 70]:
            tag = f"{key}/{score}"
            request["days"][tag] = request["days"][key]
            request["plans"][tag] = dict(major=major, endurance=score)
    request["days"]["hr26/awake"] = request["days"]["hr26"]
    request["plans"]["hr26/awake"] = dict(request["plans"]["hr26"], no_naps=True)
    withdrawals.add_plans(request, read("withdrawals_weather.json"))
    short = read("short_trail.json")
    request["courses"] = request["courses"].copy()
    short_trail.add(request, short)
    starts.add(request)
    downhill.add(request)
    readiness.add(request)
    results = execute(root, "race_replay", request)
    failures = []
    lines = ["", "## Allure et arrêts prévus", "",
             "Erreurs en % sur les médianes de groupe, de db77adf au pilotage adaptatif. "
             "Les postes réels ne fournissent aucune durée au simulateur.", "",
             "| Édition | Arrivée | Tronçons | Dernier tiers |", "|---|---:|---:|---:|"]
    controls = []
    for key, label in EDITIONS.items():
        course = data["courses"][key[:2]]
        groups = held["groups"] if key == "ws21" else data["editions"][key]["groups"]
        indices = held["indices"] if key == "ws21" else range(len(course["stops"]))
        require(all("breaks" in r and sum(r["breaks"]) > 0 for r in results[key]), "Arrêts absents")
        old, new = (errors(course, groups, src[key], indices) for src in (baseline, results))
        pairs = list(zip(old, new, strict=True))
        cells = " | ".join(f"{a:.2f} → {b:.2f}" for a, b in pairs)
        lines.append(f"| {label} | {cells} |")
        if any(b > a + 0.5 for a, b in pairs):
            failures.append(f"Allure {label}")
        if key in ("ws21", "ws25", "ws26"):
            controls.append(pairs)
    for i, metric in enumerate(["arrivée", "tronçons", "dernier tiers"]):
        before, after = (mean(c[i][j] for c in controls) for j in (0, 1))
        lines.append(f"\nContrôle Western States 2021, 2025 et 2026, {metric} {before:.2f} → {after:.2f} %.")
        if i < 2 and after >= before:
            failures.append(f"Allure de contrôle, {metric}")
    lines.extend(["", "## Bilan énergétique des simulations", "",
                  "Moyennes par édition, trois niveaux aérobies et trois scores d’endurance. "
                  "Les grammes sont des sorties du modèle. Chaque rejeu vérifie la conservation de l’énergie.", "",
                  "| Édition | kJ | Glycogène (g) | Apports oxydés (g) | Lipides (g) |",
                  "|---|---:|---:|---:|---:|"])
    for key, label in EDITIONS.items():
        runs = [r for suffix in ("", "/30", "/70") for r in results[key+suffix]]
        require(len(runs) == 9 and all(0 < r["carbs_g"] <= r["demand_g"] + 1e-6
                                      and r["fat_g"] > 0 for r in runs), "Bilan métabolique")
        cells = " | ".join(f"{mean(r[field] for r in runs):.1f}"
                           for field in ("energy_kj", "stores_g", "dietary_g", "fat_g"))
        lines.append(f"| {label} | {cells} |")
    observations = dict(read("durability.json"), hr26=stations["2026"]["durability"])
    paired = durability.report(data, held, observations, read("durability_before.json"),
                               results, errors, moving_clock)
    stratified = levels.report(data, held, read("levels_before.json"), results)
    late = long_efforts.report(data, held, read("long_efforts.json"),
                               read("long_efforts_before.json"), results, moving_clock)
    night = sleep.report(data, held, read("sleep_before.json"), results, moving_clock)
    tactics = strategies.report(data, held, read("strategies_before.json"), results)
    for extra, issues in (station_check(root, stations), spread_check(stations, results),
                          paired, stratified, late, night, tactics,
                          readiness.earlier_editions(read("repeat.json")),
                          readiness.report(short, read("downhill.json"), results),
                          downhill.report(read("downhill.json"), short, results),
                          starts.report(read("starts.json"), read("starts_before.json"), results),
                          withdrawals.report(data, read("withdrawals.json"), results),
                          short_trail.report(short, read("short_before.json"),
                                             read("withdrawals.json"), results)):
        lines.extend(extra)
        failures.extend(issues)
    return "\n".join(lines), failures

"""Fixed scenarios, never individual withdrawal or nutrition records."""
from itertools import accumulate
from statistics import mean, median

from replays import require

DEVELOPMENT = ("ws21", "ws24", "ws25", "ws26")
CHECK = ("ws22", "ws23")
EDITIONS = DEVELOPMENT + CHECK
# Effort, g/h and fraction of the course with access to food.
PLANS = [(effort, carbs, 1.) for effort in (48, 65) for carbs in (30, 45, 60)]
PLANS += [(48, 75, 1.), (65, 45, .5)]
STRESS = (100, 60, 1.)


def tag(key, policy):
    effort, carbs, until = policy
    return f"{key}/supply/{effort}/{carbs}/{until}"


def add_plans(request, weather):
    for key in EDITIONS:
        for policy in [*PLANS, STRESS]:
            effort, carbs, until = policy
            name = tag(key, policy)
            day = weather[key] if key in CHECK else request["days"][key]
            require(len(day["cells"]) == 5 and all(len(c["hours"]) == 96 for c in day["cells"]),
                    "Météo WSER incomplète")
            request["days"][name] = day
            supply = dict(effort=effort, carbs_g_h=carbs, until=until)
            request["plans"][name] = dict(major=[], endurance=50, supply=supply)


def curve(last):
    # The checkpoint after the last known passage is the first missed one.
    total = sum(last)
    require(total > 0 and all(type(n) is int and n >= 0 for n in last), "Effectifs invalides")
    return [100 * n / total for n in accumulate(last[:-1])]


def histogram(runs, size):
    counts = [0] * (size + 1)
    for r in runs:
        n = len(r["times"])
        require(0 <= n <= size and (n == size) == (r["cause"] is None),
                "Pointage final incohérent")
        require(n == size or r["stops"] > 0, "Abandon sans tentative de récupération")
        counts[n] += 1
    return counts


def report(data, reference, results):
    stations = [name for _, name in data["courses"]["ws"]["stops"]]
    require(stations == reference["stations"], "Postes WSER différents")
    lines = ["", "## Western States, arrivées non pointées", "",
             "Écart absolu moyen en points sur les taux cumulés, rapportés aux partants. "
             "La référence suppose que tous finissent. Les arrivées tardives restent des arrivées. "
             "Grille synthétique, sans motifs d’abandon observés.", "",
             "| Édition | Sans arrivée | Arrivées tardives | "
             "Simulés sans arrivée | Écart avant → après | À 100 % (60 g/h) |",
             "|---|---:|---:|---:|---:|---:|"]
    failures = []
    # Predict the held-out editions using the same fixed grid. As a stronger
    # comparator, pool the four development curves with equal edition weights.
    prior = list(map(mean, zip(*(curve(reference["editions"][k]["last"]) for k in DEVELOPMENT))))
    check_errors = []
    pairs = []
    for key in EDITIONS:
        record = reference["editions"][key]
        last = record["last"]
        require(len(last) == len(stations)+1 and 0 <= record["late"] <= last[-1],
                "Effectifs WSER incohérents")
        observed = curve(last)
        scenarios = [results[tag(key, plan)] for plan in [*PLANS, STRESS]]
        require(all(len(s) == 3 for s in scenarios), "Profil WSER manquant")
        runs = [r for s in scenarios[:-1] for r in s]
        predicted = curve(histogram(runs, len(stations)))
        stress = histogram(scenarios[-1], len(stations))
        pairs.extend(zip(results[tag(key, (48, 60, 1.))], scenarios[-1]))
        # The 2021 workbook has an empty column at Ford's Bar.
        errors = [(x, abs(y-x)) for name, x, y in zip(stations, observed, predicted)
                  if key != "ws21" or name != "Ford's Bar (Cal-3)"]
        before, after = map(mean, zip(*errors))
        total = sum(last)
        lines.append(f"| {key} | {total-last[-1]}/{total} ({observed[-1]:.1f} %) | "
                     f"{record['late']} | {predicted[-1]:.1f} % | {before:.2f} → {after:.2f} | "
                     f"{3-stress[-1]}/3 |")
        if after >= before or abs(predicted[-1]-observed[-1]) >= observed[-1]:
            failures.append(f"Abandons {key}")
        if key in CHECK:
            check_errors.append((abs(predicted[-1]-observed[-1]), abs(prior[-1]-observed[-1]),
                                 after, mean(abs(x-y) for x, y in zip(prior, observed))))
    rate, simple_rate, posts, simple_posts = map(mean, zip(*check_errors))
    lines += ["", "Contrôle 2022 et 2023, écart absolu moyen en points. "
              f"Moyenne historique → moteur, arrivée {simple_rate:.2f} → {rate:.2f}, "
              f"postes {simple_posts:.2f} → {posts:.2f}."]
    if rate >= simple_rate or posts >= simple_posts:
        failures.append("Abandons sur les deux éditions de contrôle")
    both = [(a, b) for a, b in pairs if not a["cause"] and not b["cause"]]
    if both:
        delta = median(100*(b["time"]/a["time"] - 1) for a, b in both)
        low, high = (sum(bool(run["cause"]) for run in group) for group in zip(*pairs))
        lines += ["", f"À 60 g/h et à profil égal, {low}/{len(pairs)} abandons à 48 % "
                  f"et {high}/{len(pairs)} à 100 %. Sur les {len(both)} paires arrivées, "
                  f"écart médian de temps à 100 % de {delta:+.2f} %."]
    return lines, failures

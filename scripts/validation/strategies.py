"""Counterfactual slider inputs, kept separate from observed split times."""
from statistics import mean

from levels import CONTROLS
from replays import require

VARIANTS = {"": "Régulier", "/fast": "Départ 75", "/attack": "Départ 95",
            "/recover": "95 puis récupération", "/progressive": "Progressif",
            "/descend": "Descentes engagées"}


def add_plans(request, key):
    for suffix in VARIANTS:
        if suffix:
            tag = key + suffix
            request["days"][tag] = request["days"][key]
            request["plans"][tag] = dict(request["plans"][key], strategy=suffix[1:])


def report(data, held, baseline, runs):
    lines = ["", "## Intensité et stratégie sur les trois Western States de contrôle", "",
             "Écarts moyens en minutes par rapport à la stratégie régulière, à profil identique. "
             "Valeurs négatives pour un gain. Comparaison de cdf1d1d au moteur actuel. "
             "La dernière colonne compare chaque scénario aux mêmes médianes observées. "
             "Les consignes individuelles réelles sont inconnues.", "",
             "| Consigne | À 10 % | Dernier tiers seul | Arrivée | Réserve < 10 % (min en mouvement) "
             "| Écart absolu aux médianes (%) |", "|---|---:|---:|---:|---:|"]
    failures = []
    pairs = {}
    for key in ("ws24", "hr26", *CONTROLS):
        groups = (held if key == "ws21" else data["editions"][key])["groups"]
        for suffix in VARIANTS:
            tag = key + suffix
            require(len(groups) == len(baseline[tag]) == len(runs[tag]) == 3, "Profils de stratégie")
            for i, (g, old, r) in enumerate(zip(groups, baseline[tag], runs[tag], strict=True)):
                new = (r["opening_s"], r["late_s"], r["times"][-1])
                for opening, late, finish in (old, new):
                    require(0 < opening < finish - late < finish, "Chronologie de stratégie")
                require(new[0] < r["first_s"] < new[2]-new[1] and 0 <= r["spent_s"] <= new[2],
                        "Temps intermédiaires incohérents")
                if suffix == "/recover":
                    require(new[0] == runs[key+"/attack"][i]["opening_s"], "Départs non comparables")
                target = g["elapsed"][-1]
                errors = [100*abs(row[2]/target-1) for row in (old, new)]
                if not suffix and errors[1] > errors[0] + 0.5:
                    failures.append(f"Arrivée régulière {key}, profil {i+1}")
                if key in CONTROLS:
                    pairs.setdefault(suffix, []).append((old, new, errors, r["spent_s"]))

    def delta(suffix, column, other=""):
        return [mean((x[j][column]-y[j][column])/60 for x, y in
                     zip(pairs[suffix], pairs[other], strict=True)) for j in (0, 1)]

    def change(pair):
        return f"{pair[0]:.2f} → {pair[1]:.2f}"

    for suffix, label in VARIANTS.items():
        durations = " | ".join(change(delta(suffix, i)) for i in range(3))
        spent = mean(r[3] for r in pairs[suffix])/60
        errors = [mean(r[2][j] for r in pairs[suffix]) for j in (0, 1)]
        if errors[1] > errors[0] + 0.5:
            failures.append(f"Écart aux médianes de contrôle en hausse pour {label}")
        lines.append(f"| {label} | {durations} | {spent:.1f} | {change(errors)} |")

    for column, label in ((0, "au premier dixième"), (2, "à l’arrivée")):
        old, new = delta("/attack", column, "/fast")
        if new <= old or delta("/fast", 0)[1] >= 0:
            failures.append(f"Départs 95 et 75 insuffisamment différenciés {label}")
    if delta("/attack", 1)[1] <= 0 or delta("/progressive", 1)[1] >= 0:
        failures.append("Ordre des allures dans le dernier tiers")
    if delta("/recover", 1, "/attack")[1] >= 0:
        failures.append("Récupération sans effet sur la fin de course")
    old, new = delta("/descend", 0)
    if new >= old:
        failures.append("Engagement en descente sans gain initial supplémentaire")
    return lines, failures

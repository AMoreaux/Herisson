"""First checkpoint experiments with identical post-checkpoint pacing."""
from statistics import median
from replays import require
import short_trail
import withdrawals

KEYS = short_trail.RACES + ("ws24", "ws23")
LEVELS = (48, 75, 95)


def add(request, keys=KEYS):
    for key in keys:
        source = withdrawals.tag(key, (48, 60, 1.))
        for level in LEVELS:
            tag = f"{key}/start/{level}"
            request["plans"][tag] = dict(request["plans"][source], opening=level)
            request["days"][tag] = request["days"][source]


def verify(run, level):
    require(run.get("level") == level and run.get("switch") and run.get("after"),
            "Scénario de départ incomplet")
    start, damage, restriction = run["switch"]
    later, residual, absorbed = run["after"]
    require(0 < round(start) == run["times"][0] < run["times"][-1] - run["late"]
            and start + 1800 <= run["times"][-1] and run["late"] > 0,
            "Pointages de départ incohérents")
    require(0 <= damage <= later <= run["damage"] <= 1
            and 0 <= restriction <= 0.45 and 0 <= residual <= 0.45 and absorbed >= 0,
            "Dommages ou transit invalides")


def report(reference, before, results):
    lines = ["", "## Départ jusqu’au premier poste, puis consigne de 48 %", "",
             "Écarts médians appariés en secondes face à 48 % constant, à 60 g/h. "
             "Valeurs positives pour un retard. L’indice musculaire est sans unité. "
             "Le frein digestif résiduel est simulé, sans mesure physiologique des arrivants.", "",
             "| Course | Départ | Premier poste | Dernier tiers | Arrivée | Indice au poste "
             "| Frein au poste → 30 min plus tard |", "|---|---:|---:|---:|---:|---:|---:|"]
    failures, observations = [], []
    for key in KEYS:
        regular = results[f"{key}/start/48"]
        for level in LEVELS:
            tag = f"{key}/start/{level}"
            runs = results[tag]
            require(len(regular) == len(runs) == len(before[tag]) == 3, "Profils de départ")
            for r, (opening, finish, late) in zip(runs, before[tag]):
                verify(r, level)
                require(0 < opening < finish - late < finish, "Ancien chrono incohérent")
                if abs(r["times"][-1]/finish - 1) > 0.005:
                    failures.append(f"Variation du chrono supérieure à 0,5 % {tag}")

            def delta(fn):
                return median(fn(r)-fn(base) for r, base in zip(runs, regular))

            first = delta(lambda r: r["times"][0])
            late = delta(lambda r: r["late"])
            finish = delta(lambda r: r["times"][-1])
            damage = median(r["switch"][1] for r in runs)
            drag = median(r["switch"][2] for r in runs)
            residual = median(r["after"][1] for r in runs)
            lines.append(f"| {key} | {level} % | {first:+.0f} | {late:+.0f} | {finish:+.0f} | "
                         f"{damage:.5f} | {100*drag:.1f} → {100*residual:.1f} % |")
            if level == 95:
                if first >= 0 or not (drag > 0.03 and 0 < residual < drag):
                    failures.append(f"Effet du départ rapide {key}")
                if any(r["damage"] <= base["damage"] or r["switch"][2] <= base["switch"][2]
                       for r, base in zip(runs, regular)):
                    failures.append(f"Charge du départ rapide {key}")
            if level != 48:
                continue
            # Individual intensity and ingestion are unknown. Only use the
            # regular reference for regression checks against real medians.
            if key in reference["races"]:
                obs = reference["races"][key]
                bands = obs["bands_pct"]
                require(len(bands) == 10 and obs["n"] >= 100, "Groupes de pointages incomplets")
                field = obs["opening_pct"][1]
                initial = median(100*a/b for a, b, _ in before[tag])
                now = median(100*r["times"][0]/r["times"][-1] for r in runs)
                if abs(now-field) > abs(initial-field) + 0.5:
                    failures.append(f"Répartition du temps {key}")
                early, middle, rest = map(median, zip(*bands, strict=True))
                observations.append(f"| {key} | {obs['n']} | {field:.2f} | {initial:.2f} → "
                                    f"{now:.2f} | {early:+.2f} | {middle:+.2f} | {rest:+.2f} |")
    lines += ["", "Part du temps au premier poste en %. Trois dernières colonnes observées, "
              "départs rapides face aux plus lents par tranche de durée du deuxième secteur. "
              "Comparaison descriptive limitée aux arrivants.", "",
              "| Course | Nombre | Part réelle | Part simulée avant → après | "
              "Départ (%) | Deuxième secteur (%) | Reste (%) |",
              "|---|---:|---:|---:|---:|---:|---:|", *observations]
    return lines, failures

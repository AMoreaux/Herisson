"""Matched training histories on the same courses, profiles and pacing."""
from statistics import median
from replays import require
import short_trail
import withdrawals

KEYS = short_trail.RACES + ("ws24", "ws23")
TRAINED = [[7*i, 1200, 800] for i in range(1, 9)]
RECENT = [[1, 1200, 800]]
HISTORY = dict(none=[], once=[[21, 1200, 800]], trained=TRAINED, recent=RECENT, both=RECENT+TRAINED)


def check_descent(key, loss):
    samples = short_trail.landmarks(key)["samples"]
    expected = sum(max(0, a[1]-b[1]) for a, b in zip(samples, samples[1:])) / 10
    # Centred slopes smooth local extrema, especially on Afton's rolling loop.
    require(abs(loss-expected) <= 0.02*expected,
            f"D− {key} incohérent ({loss:.1f} m simulés pour {expected:.1f} m)")


def add(request):
    for key in KEYS:
        source = withdrawals.tag(key, (48, 60, 1.))
        for name, days in HISTORY.items():
            tag = f"{key}/downhill/{name}"
            request["plans"][tag] = dict(request["plans"][source], downhill=days)
            request["days"][tag] = request["days"][source]


def verify(run):
    times = run["times"]
    require(not run.get("cause") and times and round(run["time"]) == times[-1]
            and all(b > a for a, b in zip([0]+times, times))
            and 0 < run["late"] < run["time"] and 0 <= run["damage"] <= 1
            and 0 <= run["loss"] < 12000 and 0 <= run["ecc"] < 30000,
            "Simulation de descente incomplète")


def report(reference, short, results):
    lines = ["", "## Habituation à la descente", "",
             "Écart médian apparié à l’arrivée en secondes pour trois profils, à 48 % et 60 g/h. "
             "Historiques hypothétiques. Un chiffre négatif indique un gain.", "",
             "| Course | D− simulé (m) | Témoin (s) | Observé (s) | J−21 | 8 semaines | J−1 | 8 semaines et J−1 |",
             "|---|---:|---:|---:|---:|---:|---:|---:|"]
    failures = []
    splits = []
    for key in KEYS:
        trials = {name: results[f"{key}/downhill/{name}"] for name in HISTORY}
        for runs in trials.values():
            require(len(runs) == 3, "Profils de descente manquants")
            for r in runs:
                verify(r)
                if key in short_trail.RACES:
                    check_descent(key, r["loss"])
        base = trials["none"]
        for b, once, trained, recent, both in zip(*(trials[name] for name in HISTORY)):
            if key == "pa":
                require(b == trained == once and b["loss"] == 0, "Bonus sans descente")
            elif not (trained["ecc"] < once["ecc"] < b["ecc"]
                      and trained["time"] < once["time"] < b["time"]
                      and b["time"] - trained["time"] > 1):
                failures.append(f"Effet du D− insuffisant sur {key}")
            if not (0 < both["time"]-trained["time"] < recent["time"]-b["time"]):
                failures.append(f"Fatigue résiduelle incohérente sur {key}")
        actual = short["races"][key]["median_s"] if key in short_trail.RACES else "voir tronçons"
        delta = [median(r["time"]-b["time"] for r, b in zip(trials[name], base))
                 for name in HISTORY if name != "none"]
        loss = median(r["loss"] for r in base)
        lines.append(f"| {key} | {loss:.1f} | {median(r['times'][-1] for r in base)} | {actual} | "
                     + " | ".join(f"{d:+.1f}" for d in delta)+" |")
        legs = {"pm": [(3, -1)], "ws23": [(7, 8), (10, 13)], "ws24": [(7, 8), (10, 13)]}
        for idx, (start, end) in enumerate(legs.get(key, [])):
            obs = reference["races"][key][idx]
            lo, mid, hi = obs["q1_s"], obs["median_s"], obs["q3_s"]
            require(obs["n"] >= 100 and 0 < lo < mid < hi, "Pointages de descente invalides")
            values = [median(r["times"][end]-r["times"][start] for r in trials[name])
                      for name in ("none", "trained", "recent")]
            if not all(lo <= t <= hi for t in values):
                failures.append(f"Tronçon {key} {idx+1} hors intervalle interquartile")
            splits.append(f"| {key} {idx+1} | {obs['n']} | {mid:g} [{lo:g}, {hi:g}] | "
                          + " | ".join(map(str, values))+" |")
    lines.extend(["", "Temps de tronçon en secondes. Les résultats publics ne donnent pas "
                  "l’entraînement individuel.", "",
                  "| Tronçon | n | Médiane [Q1, Q3] | Témoin | 8 semaines | J−1 |",
                  "|---|---:|---:|---:|---:|---:|", *splits])
    return lines, failures

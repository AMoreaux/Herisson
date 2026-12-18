"""Matched training histories on the same courses, profiles and pacing."""
from math import ceil
from statistics import median
from replays import require
import withdrawals

KEYS = ("pa", "pm", "a2", "a5", "ws24", "ws23")
TRAINED = [[7*i, 1200, 800] for i in range(1, 9)]
RECENT = [[1, 1200, 800]]
HISTORY = dict(none=[], once=[[21, 1200, 800]], trained=TRAINED, recent=RECENT, both=RECENT+TRAINED)


def refine(course):
    # The replay uses the centred slope over 50 m at each sample. Long
    # checkpoint legs would otherwise flatten the first descent at a crest.
    samples, stops = [], []
    original = course["samples"]
    stations = dict(course["stops"])
    for i, (start, end) in enumerate(zip(original, original[1:])):
        if i in stations:
            stops.append([len(samples), stations[i]])
        n = ceil((end[0]-start[0])/2500)
        for j in range(n):
            samples.append([round(a+(b-a)*j/n) for a, b in zip(start, end)])
    stops.append([len(samples), stations[len(original)-1]])
    samples.append(original[-1])
    return dict(samples=samples, stops=stops)


def prefix(key):
    return "d"+key[1] if key in KEYS[:4] else key


def add(request):
    for key in KEYS:
        if prefix(key) != key:
            request["courses"][prefix(key)] = refine(request["courses"][key])
        source = withdrawals.tag(key, (48, 60, 1.))
        for name, days in HISTORY.items():
            tag = f"{prefix(key)}/downhill/{name}"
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
             "| Course | Témoin (s) | Observé (s) | J−21 | 8 semaines | J−1 | 8 semaines et J−1 |",
             "|---|---:|---:|---:|---:|---:|---:|"]
    failures = []
    splits = []
    for key in KEYS:
        trials = {name: results[f"{prefix(key)}/downhill/{name}"] for name in HISTORY}
        for runs in trials.values():
            require(len(runs) == 3, "Profils de descente manquants")
            for r in runs:
                verify(r)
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
        actual = short["races"][key]["median_s"] if key in KEYS[:4] else "voir tronçons"
        delta = [median(r["time"]-b["time"] for r, b in zip(trials[name], base))
                 for name in HISTORY if name != "none"]
        lines.append(f"| {key} | {median(r['times'][-1] for r in base)} | {actual} | "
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

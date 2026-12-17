"""Offline, paired equipment experiments. No athlete results enter the engine."""
import json
import math
import subprocess
from statistics import mean

from replays import LABELS, inputs, long_errors, metrics, require

EDITIONS = {**LABELS, "ws21": "Western States 2021 (contrôle)"}


def scenarios(key):
    # Equal weights, not estimated equipment prevalence. No poles on WS.
    for load, kg in (("light", 0.6), ("medium", 1.6), ("heavy", 3.2)):
        vest = "salomon-adv-skin-12" if load == "heavy" else "salomon-adv-skin-5"
        for shoe in ("salomon-s-lab-pulsar-4", "salomon-speedcross-6"):
            for poles in (False, True) if key == "hr26" else (False,):
                products = [vest, shoe] + (["kiprun-trail-carbone-120"] if poles else [])
                yield f"{key}/{load}/{shoe}/{int(poles)}", dict(products=products, contents_kg=kg)


def race_inputs(data, endurance):
    base = inputs(data)
    base["days"]["ws21"] = endurance["holdout"]["weather"]
    days, kits = {}, {}
    for key in EDITIONS:
        for name, kit in scenarios(key):
            days[name] = base["days"][key]
            kits[name] = kit
    return dict(courses=base["courses"], days=days, kits=kits)


def execute(root, example, request):
    return json.loads(subprocess.check_output(
        ["cargo", "run", "--release", "--locked", "-p", "pyren3d-terrain", "--example", example],
        cwd=root, input=json.dumps(request), text=True))


def series(values, count):
    require(len(values) == count and all(math.isfinite(x) and x > 0 for x in values),
            "Mesures manquantes ou non physiques")
    return values


def changes(values, count):
    base, *loaded = series(values, count)
    return [100 * (x / base - 1) for x in loaded]


def effects(result):
    require(result["duration"] == 15933 and 0 < result["legs"] <= 1, "Préfatigue")
    # PMID 40622586 reports the extra cost WITHOUT poles relative to WITH.
    pre, post = (changes(result[key][::-1], 2)[0] for key in ("pre", "post"))
    require(len(result["steep"]) == 3, "Pentes")
    steep = [-changes(pair, 2)[0] for pair in result["steep"]]
    return (changes(result["shoes"], 3) + changes(result["feet"], 2) +
            changes(result["load"], 4) + [pre, post] + steep)


def laboratory(obs, before, run):
    foot = obs["foot300_pct"]
    require(len(foot) == 14 and all(math.isfinite(v) for v in foot), "Mesures au pied")
    # PMID 27327023 per 100 g, Mendeley independent observations at 300 g,
    # PMC7523889 Table 2, PMID 40622586, PMID 31020400. All in percent.
    # A non-significant difference at PRE has no point target.
    targets = [1.11, 3 * 1.11, mean(foot), *changes([13.18, 13.49, 13.62, 13.69], 4),
               None, 2.50, 2.55, 2.79, 2.00]
    labels = ["Chaussure +100 g", "Chaussure +300 g (linéaire)", "Pied +300 g (contrôle)",
              "Torse +1,6 kg", "Torse +2,4 kg (interpolation)", "Torse +3,2 kg",
              "Sans bâtons 18,6° avant", "Sans bâtons 18,6° après", "Gain bâtons 25,4°",
              "Gain bâtons 29,8°", "Gain bâtons 35,5°"]
    old, new = effects(before), effects(run)
    lines = ["", "## Coût à vitesse fixe", "",
             "Écarts relatifs de puissance brute en %. Le simulateur utilise la consommation "
             "d’oxygène à équivalent énergétique constant.", "",
             "| Condition | Cible | bb0a407 | Actuel |", "|---|---:|---:|---:|"]
    failures = []
    # Engineering tolerances in points, not confidence intervals.
    limits = [0.24, 0.72, 1.1, 0.4, 0.45, 0.4, 1., 0.5, 0.8, 0.8, 0.8]
    for label, target, a, b, limit in zip(labels, targets, old, new, limits, strict=True):
        expected = "n.s." if target is None else f"{target:.2f}"
        lines.append(f"| {label} | {expected} | {a:.2f} | {b:.2f} |")
        if abs(b - (target or 0)) > limit:
            failures.append(label)
    def errors(pred):
        # Exclude the derived 300 g target and the non-significant PRE.
        return [mean(abs(pred[i] - targets[i]) for i in subset)
                for subset in ((0, 2), (3, 4, 5), (7, 8, 9, 10))]
    a, b = errors(old), errors(new)
    if any(v >= u for u, v in zip(a, b)) or new[7] <= new[6]:
        failures.append("Calibration des trois familles")
    def mae(pred):
        return mean(abs(pred - v) for v in foot)
    lines += ["", f"Erreur absolue au pied sur les 14 observations individuelles "
              f"de contrôle, {mae(old[2]):.2f} → {mae(new[2]):.2f} points. "
              "La mesure avant fatigue ne diffère pas significativement entre conditions."]
    preferred = [mean(series(row, 10)) for row in obs["transition_mps"]]
    modeled = series(run["transition"], 4)
    require(len(preferred) == 4, "Angles de transition")
    lines += ["", "| Inclinaison | Marche-course mesurée (m/s) | Simulée (m/s) |",
              "|---|---:|---:|"]
    for deg, x, y in zip([0, 5, 10, 15], preferred, modeled, strict=True):
        lines.append(f"| {deg}° | {x:.3f} | {y:.3f} |")
        if abs(x-y) > 0.10:
            failures.append("Transition marche-course")
    return "\n".join(lines), failures


def edition(course, groups, indices, scenarios_runs):
    """Mean absolute error across paired scenarios. Equal weight per profile."""
    heights = [course["samples"][course["stops"][i][0]][1] for i in indices]
    up = [i for i in range(3, len(indices)) if heights[i] > heights[i-1]]
    down = [i for i in range(3, len(indices)) if heights[i] < heights[i-1]]
    def leg_error(runs, legs):
        return 100 * mean(abs((r["times"][indices[i]] - r["times"][indices[i-1]]) /
                              g["splits"][i] - 1)
                          for g, r in zip(groups, runs, strict=True) for i in legs)
    values = []
    for runs in scenarios_runs:
        require(len(runs) == len(groups) == 3, "Profils")
        finish, legs, late = long_errors(course, groups, runs, indices)
        selected = [{"times": [r["times"][i] for i in indices]} for r in runs]
        _, _, forecast, adjusted = metrics(groups, selected)
        values.append([finish, legs, leg_error(runs, up), leg_error(runs, down),
                       late, forecast, adjusted])
    hits = 0
    for idx, group in enumerate(groups):
        times = [runs[idx]["times"][-1] for runs in scenarios_runs]
        hits += min(times) <= group["elapsed"][-1] <= max(times)
    return list(map(mean, zip(*values, strict=True))), hits


def field(data, endurance, before, after):
    keys = {name for key in EDITIONS for name, _ in scenarios(key)}
    require(set(before) == set(after) == keys, "Scénarios d’équipement incomplets")
    lines = ["", "## Rejeux avec équipement hypothétique", "",
             "Erreurs absolues moyennes en %, du moteur bb0a407 au moteur courant. "
             "Les médianes de groupe sont comparées à chaque scénario avec le même poids. "
             "Les deux prévisions recalées utilisent le temps au 3e poste. La dernière "
             "colonne compte les médianes observées entre les extrêmes simulés.",
             "", "| Épreuve | Arrivée | Tronçons | Montées | Descentes | Dernier tiers | "
             "Arrivée recalée | Tronçons recalés | Couverture |",
             "|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    failures = []
    for key, label in EDITIONS.items():
        course = data["courses"][key[:2]]
        held = endurance["holdout"]
        groups = held["groups"] if key == "ws21" else data["editions"][key]["groups"]
        indices = held["indices"] if key == "ws21" else range(len(course["stops"]))
        (a, hits_a), (b, hits_b) = (
            edition(course, groups, indices, [src[k] for k, _ in scenarios(key)])
            for src in (before, after))
        cells = " | ".join(f"{u:.2f} → {v:.2f}" for u, v in zip(a, b, strict=True))
        lines.append(f"| {label} | {cells} | {hits_a}/3 → {hits_b}/3 |")
        # Keep the existing practical tolerance, including the late sections.
        if any(v > u + 0.5 for u, v in zip(a, b, strict=True)):
            failures.append(f"Équipement {label}")
    return "\n".join(lines), failures


def replay(root, read):
    data, endurance = read("races.json"), read("endurance.json")
    text, failures = laboratory(read("equipment_data.json"), read("equipment_lab_before.json"),
                                execute(root, "equipment", {}))
    summary, issues = field(data, endurance, read("equipment_before.json"),
                            execute(root, "race_replay", race_inputs(data, endurance)))
    return text + "\n" + summary, failures + issues

"""Small races. Real station profiles and hourly conditions, hypothetical runners."""
from math import ceil
from statistics import median, mean

from replays import require
import withdrawals as ws

RACES = ("pa", "pm", "a2", "a5")
# Miles and feet from the Pikes Peak course notes. The marathon finish is
# on Ruxton, short of the starting line. The final climb is interpolated.
ASCENT = [(0., 6300), (1.22, 6600), (4.3, 8800), (7.6, 10200),
          (10.2, 12000), (13.3, 14050)]
# Major turns read from the organiser's elevation chart. Preserve the
# published gain rather than assuming missing short climbs are level.
LOOP = [(0., 850), (.5, 690), (.9, 720), (1.3, 925), (1.45, 910),
        (1.65, 965), (1.78, 935), (2., 955), (2.3, 940), (2.4, 950),
        (2.75, 750), (3., 730), (3.45, 925), (3.75, 770), (3.9, 780),
        (4., 755), (4.7, 975), (4.9, 955), (5.2, 975), (5.35, 920),
        (5.5, 950), (5.7, 950), (6., 750), (6.35, 690), (6.55, 715),
        (6.85, 765), (7.2, 940), (7.4, 975), (7.6, 965), (7.95, 840),
        (8.2, 695), (8.8, 705), (9., 745), (9.5, 965), (9.9, 940),
        (10.25, 690), (11.6, 685), (11.85, 860), (12.1, 900),
        (12.25, 875), (12.45, 915), (12.7, 890), (13.1, 800),
        (13.3, 825), (13.45, 945), (13.6, 920), (13.7, 965),
        (13.8, 920), (14.3, 815), (14.6, 760), (14.9, 890), (15.5, 850)]


def landmarks(key):
    if key.startswith("p"):
        points = ASCENT.copy()
        stations = [4.3, 7.6, 10.2, 13.3]
        if key == "pm":
            points += [(round(26.6-x, 2), z) for x, z in reversed(ASCENT[1:-1])]
            points.append((26.21, 6400))
            stations += [16.4, 19., 22.3, 26.21]
    else:
        turns = range(2 if key == "a5" else 1)
        gain = sum(max(b-a, 0) for (_, a), (_, b) in zip(LOOP, LOOP[1:]))
        points = [(0., 850)] + [(x+15.5*i, 850+(z-850)*2335/gain)
                                for i in turns for x, z in LOOP[1:]]
        stations = [d+15.5*i for i in turns for d in (2.5, 4., 6.25, 10.5, 12.5, 15.5)]
    # Split legs at stations. No recorded split time enters the replay.
    samples, stops = [], []
    for x in sorted(set(stations + [x for x, _ in points])):
        (a, u), (b, v) = next((p, q) for p, q in zip(points, points[1:]) if p[0] <= x <= q[0])
        z = u+(v-u)*(x-a)/(b-a)
        samples.append([round(x*160934.4), round(z*3.048), 0, 0])
        if x in stations:
            stops.append([len(samples)-1, str(x)])
    return dict(samples=samples, stops=stops)


def profile(key):
    # race_replay holds the centred grade (±25 m) until the next sample.
    # Limit the step to 25 m so a summit cannot flatten an entire descent.
    course = landmarks(key)
    original = course["samples"]
    samples, indices = [], []
    for start, end in zip(original, original[1:]):
        indices.append(len(samples))
        n = ceil((end[0]-start[0])/2500)
        for j in range(n):
            samples.append([round(a+(b-a)*j/n) for a, b in zip(start, end)])
    indices.append(len(samples))
    samples.append(original[-1])
    return dict(samples=samples, stops=[[indices[i], name] for i, name in course["stops"]])


REFERENCE = (90, 60, 1.)
SCALES = (0.85, 1., 1.15)


def add(request, data, western=ws.EDITIONS):
    for key in RACES:
        request["courses"][key] = profile(key)
        pikes = key.startswith("p")
        day = data["weather"][key if pikes else "af"]
        # Weather starts at 00 UTC, race at 07 MDT or 07:30 / 06:30 CDT.
        shift = 3600 if pikes else (1800 if key == "a2" else -1800)
        start = dict(day, start=day["start"]+shift, offset_s=shift, unknown_bearing=True,
                     local_hour=7 if pikes else (7.5 if key == "a2" else 6.5))
        for policy in [*ws.PLANS, ws.STRESS]:
            tag = ws.tag(key, policy)
            request["days"][tag] = start
            supply = dict(effort=policy[0], carbs_g_h=policy[1], until=policy[2])
            request["plans"][tag] = dict(major=[], endurance=50, supply=supply)

    for key in RACES + western:
        stress, ref = ws.tag(key, ws.STRESS), ws.tag(key, REFERENCE)
        plan = request["plans"][stress]
        request["plans"][ref] = dict(plan, supply=dict(plan["supply"], effort=90))
        request["days"][ref] = request["days"][stress]
        for policy in ws.PLANS:
            tag = ws.tag(key, policy)
            plan = request["plans"][tag]
            for factor in SCALES:
                if factor != 1.:
                    name = f"{tag}/{factor}"
                    request["days"][name] = request["days"][tag]
                    supply = dict(plan["supply"], sweat_scale=factor)
                    request["plans"][name] = dict(plan, supply=supply)


def forecast(curves, history):
    # Sensitivity to an unmeasured variable, not a confidence interval.
    # A single weight over the whole course keeps the CDF monotone.
    raw = curves[1]
    require(all(len(c) == len(history) > 0 for c in curves), "Postes incompatibles")
    rates = [c[-1] for c in curves]
    width = max(rates) - min(rates)
    weight = width / (width + raw[-1]) if raw[-1] else 1.
    return [(1-weight)*x + weight*y for x, y in zip(raw, history)]


def gaps(before, after):
    require(len(before) == len(after) == 2 and all(len(row) == 3 for row in [*before, *after]), "Profil manquant")
    return [(100*(b/a-1), 100*(d/c-1)) for a, b, c, d in zip(*before, *after)
            if None not in (a, b, c, d)]


def clock_error(predicted, actual):
    require(len(predicted) == 3 and all(t and t > 0 for t in predicted), "Arrivée manquante")
    return abs(100*(median(predicted)/actual-1))


def proportion(row):
    return ws.curve([row["dnf"], row["arrivals"]])


def report(data, before, western, results):
    history = data["history"]
    pooled = list(map(sum, zip(*history["ws"])))
    require(len(pooled) == 21 and sum(pooled) == 1107, "Historique WSER incomplet")
    lines = ["", "## Intensité et abandons par distance", "",
             "24 scénarios par course. Les taux incluent uniquement les départs. "
             "La prévision de peloton combine simulation et historique antérieur.", "",
             "| Course | Observé | Avant | Moteur brut | Peloton | Erreur aux postes avant → après |",
             "|---|---:|---:|---:|---:|---:|"]
    failures, clocks = [], []
    for panel, keys in (("21 à 50 km", RACES), ("WSER", ws.EDITIONS)):
        deltas, errors, stations, priors = [], [], [], []
        for key in keys:
            old = before[key]
            short = keys == RACES
            size = len(landmarks(key)["stops"]) if short else 20
            require(len(old["last"]) == size+1 and sum(old["last"]) == 24, "Grille initiale invalide")

            def runs(effort):
                return results[ws.tag(key, (effort, 60, 1.))]

            def times(effort):
                return [None if x["cause"] else x["time"] for x in runs(effort)]

            def scenario(scale):
                suffix = "" if scale == 1. else f"/{scale}"
                grid = [results[ws.tag(key, plan)+suffix] for plan in ws.PLANS]
                require(all(len(group) == 3 for group in grid), "Grille incomplète")
                return ws.curve(ws.histogram([z for group in grid for z in group], size))

            curves = [scenario(scale) for scale in SCALES]
            baseline = ws.curve(old["last"])
            deltas.extend(gaps([old["90"], old["100"]], [times(90), times(100)]))
            post = "n.d."
            station = None
            if short:
                race = data["races"][key]
                actual = proportion(race)
                prior = proportion(history[key])
                predicted = forecast([[c[-1]] for c in curves], prior)
                for level in (48, 65):
                    observed = race["median_s"]
                    a, b = [clock_error(row, observed) for row in (old[str(level)], times(level))]
                    clocks.append(f"| {key} | {level} % | {observed:g} | {median(times(level)):.0f} "
                                  f"| {a:.2f} → {b:.2f} |")
                    if b > a + (0.5 if level == 48 else 0.5):
                        failures.append(f"Arrivée {key}, consigne {level}")
                if key.startswith("p"):
                    split = [r["times"][1] for r in runs(48)]
                    a, b = [clock_error(row, race["barr_s"]) for row in (old["barr"], split)]
                    clocks.append(f"| {key} Barr Camp | 48 % | {race['barr_s']:g} | "
                                  f"{median(split):.0f} | {a:.2f} → {b:.2f} |")
                    if b > a + 0.5:
                        failures.append(f"Barr Camp {key}")
            else:
                actual = ws.curve(western["editions"][key]["last"])
                prior = ws.curve(pooled)
                predicted = forecast(curves, prior)
                # Omit Ford's Bar across all years to compare the same 19 stations.
                station = [mean(abs(x-y) for name, x, y in zip(western["stations"], actual, c)
                                if name != "Ford's Bar (Cal-3)") for c in (baseline, predicted)]
                stations.append(station)
                post = f"{station[0]:.2f} → {station[1]:.2f}"
            error = [abs(c[-1]-actual[-1]) for c in (baseline, predicted)]
            errors.append(error)
            priors.append(abs(prior[-1]-actual[-1]))
            if key == "ws24" and station and (error[1] >= error[0] or station[1] >= station[0]):
                failures.append("Prévision WSER 2024")
            lines.append(f"| {key} | {actual[-1]:.2f} % | {baseline[-1]:.2f} % | "
                         f"{curves[1][-1]:.2f} % | {predicted[-1]:.2f} % | {post} |")
        require(len(deltas) >= (12 if keys == RACES else 10), "Trop peu de paires comparables")
        old_gap, gap = map(median, zip(*deltas))
        old_error, error = map(mean, zip(*errors))
        if gap <= old_gap or error >= old_error:
            failures.append("Intensités ou abandon " + panel)
        lines.append(f"| **{panel}** | Écart 100 / 90, {len(deltas)} paires | "
                     f"{old_gap:+.2f} → {gap:+.2f} % | Erreur finale moyenne | "
                     f"{old_error:.2f} → {error:.2f} pts | Historique seul {mean(priors):.2f} pts |")
        if stations:
            a, b = map(mean, zip(*stations))
            lines.append(f"| Postes WSER | | | | | {a:.2f} → {b:.2f} |")
            if b >= a:
                failures.append("Courbes des abandons WSER")
    lines += ["", "| Parcours | Consigne | Médiane réelle (s) | Simulation (s) | Écart absolu (%) |",
              "|---|---:|---:|---:|---:|", *clocks]
    return lines, failures

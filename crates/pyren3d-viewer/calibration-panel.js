import { classifyOuting, setFinishHistory } from "./chrono.js";
import { accountCall } from "./coros.js";
import { calibrate, distinctOutings, downhillDays, enrich, formOfDay, skills } from "./calibration.js";

let active;
export function clearCalibration() {
  active?.abort();
  active = undefined;
}
const replay = (rows, scores) => JSON.parse(window.pyren3dReplay(JSON.stringify([rows, scores])));
const date = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  year: "2-digit",
  timeZone: "UTC",
});
const format = (n) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
const disciplines = { road: "Route", trail: "Trail" };
const percent = (factor) => format(100 * factor) + " %";

function efficiencyEditor(root) {
  const field = document.getElementById("pf-efficiency");
  const reset = root.querySelector(".ca-reset");
  const update = (patch) => {
    const values = { ...JSON.parse(field.value), ...patch };
    if (patch) {
      field.value = JSON.stringify(values);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    reset.hidden = values.road === 1 && values.trail === 1;
  };
  reset.onclick = () => update({ road: 1, trail: 1 });
  update();
  return update;
}

function resultPanel(report, result, update) {
  const { ratings, train, held, validation, efficiency } = result;
  const patch = {};
  const scores = Object.entries(ratings).filter(([, r]) => r.score != null);
  const rows = Object.entries(disciplines).map(([key, label]) => {
    const { n, factor } = efficiency[key];
    if (factor != null) patch[key] = factor;
    const v = validation?.[key];
    return `<tr><th scope="row">${label}</th><td>${factor == null ? "Insuffisant" : percent(factor)}</td>
      <td>${n} j</td><td>${v ? format(v.before) + " % → " + format(v.after) + " % · " + v.count + " sortie(s)" : "Sans contrôle"}</td></tr>`;
  });
  const targets = Object.keys(patch).length;
  report.innerHTML = `<p>${train} sorties analysées · ${held} réservées au contrôle</p>
    <table><thead><tr><th>Terrain</th><th>Rendement</th><th>Jours</th><th>Erreur avant → après</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table>
    <p class="ca-info">100 % correspond au modèle neutre à effort égal. Minimum de trois jours par terrain. Le type de course complète la carte. Tu peux le corriger ci-dessous.</p>
    ${
      validation
        ? `<p>Erreur de vitesse sur ${validation.count} sortie(s) · Neutre ${format(validation.before)} % · Rendement seul ${format(validation.adjusted)} % · Avec aptitudes <b>${format(validation.after)} %</b></p>
      <p class="ca-info">Médiane par sortie sur des portions de 3 min à FC mesurée. Les aptitudes non estimées restent à 50 pour ce test.</p>`
        : "<p>Pas assez de sorties récentes pour mesurer la précision.</p>"
    }
    <div class="ca-actions"></div><p role="status"></p>`;
  const message = report.querySelector("[role=status]");
  const worse =
    validation &&
    [validation, validation.road, validation.trail].some(
      (v) => v && v.after > Math.min(v.before, v.adjusted),
    );
  if (worse)
    message.textContent =
      "Les aptitudes augmentent l’erreur sur au moins un contrôle. Examine les propositions individuellement.";
  const apply = (label, withScores) => {
    const button = document.createElement("button");
    button.className = "pf-secondary";
    button.type = "button";
    button.textContent = label;
    button.onclick = () => {
      if (targets) update(patch);
      if (withScores)
        for (const [key, r] of scores) {
          const input = document.getElementById("pf-skill-" + key);
          input.value = String(r.score);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      message.textContent = "Brouillon mis à jour. Clique sur Enregistrer pour conserver ces réglages.";
    };
    report.querySelector(".ca-actions").append(button);
  };
  if (targets) apply("Appliquer le rendement", false);
  if (scores.length && !worse)
    apply(targets ? "Appliquer rendement et aptitudes" : "Appliquer les aptitudes", true);
}

function questionnaire(container, runs, compute, profile) {
  container.innerHTML =
    "<h4>Préciser mes sorties · facultatif</h4><p>Indique uniquement les conditions que tu connais. Une grande fatigue au départ exclut la sortie du calcul.</p>";
  const list = document.createElement("div");
  list.className = "ca-list";
  for (const run of [...runs].reverse()) {
    const row = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent =
      date.format(run.start * 1000) +
      " · " +
      run.source +
      " · " +
      (disciplines[run.discipline] || "Type inconnu") +
      " · " +
      run.segments.length * 3 +
      " min utiles";
    const category = classifyOuting(run, profile);
    const kind = category.kind === "race" ? "Compétition" : "Entraînement";
    const origin = { strava: "Strava", effort: "effort soutenu", default: "par défaut" };
    if (run.finish) {
      title.textContent += " · " + kind + " (" + origin[category.source] + ")";
      if (category.stops)
        title.textContent +=
          " · Arrêts longs estimés " + Math.round((run.finish.elapsed - run.finish.moving) / 60) + " min";
    }
    const originalTitle = title.textContent;
    row.append(title);
    for (const [field, label, choices] of [
      [
        "surface",
        "Terrain",
        [
          [1, "Route"],
          [1.18, "Trail"],
          [1.4, "Technique"],
        ],
      ],
      [
        "poles",
        "Bâtons",
        [
          ["yes", "Avec"],
          ["no", "Sans"],
        ],
      ],
      ["carbs", "Glucides (g/h)", null],
      [
        "intent",
        "Objectif",
        [
          ["training", "Entraînement"],
          ["race", "Compétition"],
        ],
      ],
      [
        "gut",
        "Digestion",
        [
          ["ok", "Bonne"],
          ["mild", "Gênes"],
          ["severe", "Difficile"],
        ],
      ],
      [
        "tired",
        "Départ",
        [
          ["fresh", "Frais"],
          ["high", "Très fatigué"],
        ],
      ],
    ]) {
      if (field === "intent" && !run.finish) continue;
      const holder = document.createElement("label");
      holder.textContent = label;
      const control = document.createElement(choices ? "select" : "input");
      if (choices) {
        control.add(new Option(["surface", "intent"].includes(field) ? "Auto" : "Inconnu", ""));
        for (const [value, name] of choices) control.add(new Option(name, value));
      } else {
        control.type = "number";
        control.min = "0";
        control.max = "150";
        control.placeholder = "g/h";
      }
      control.onchange = () => {
        run[field] = ["surface", "carbs"].includes(field) ? Number(control.value) : control.value;
        if (field === "intent") {
          title.textContent = originalTitle + (control.value ? " · Choix manuel" : "");
          if (control.value)
            title.textContent = title.textContent.replace(
              kind + " (" + origin[category.source] + ")",
              control.selectedOptions[0].textContent,
            );
        }
        compute();
      };
      holder.append(control);
      row.append(holder);
    }
    list.append(row);
  }
  container.append(list);
}

function showRating(key, result) {
  const slider = document.getElementById("pf-skill-" + key);
  const el = slider.closest(".ath-adjust").querySelector(".ca-evidence");
  const { score, range, confidence, n, dates, checked } = result;
  el.replaceChildren();
  const rating = document.createElement("strong");
  rating.textContent =
    score == null
      ? "Données insuffisantes"
      : "Estimation " +
        score +
        "/100 · plage " +
        range.join(" à ") +
        " · Confiance " +
        confidence.toLowerCase() +
        " · " +
        n +
        " sorties";
  const explanation = document.createElement("p");
  explanation.textContent =
    skills[key][1] +
    " " +
    (score == null
      ? "Trois jours d’observations comparables minimum."
      : checked
        ? "Contrôle sur " + checked + (checked === 1 ? " jour récent." : " jours récents.")
        : "Sans contrôle indépendant.");
  el.append(rating, explanation);
  if (dates.length) {
    const used = document.createElement("p");
    used.textContent =
      (result.sources?.join(" + ") || "Calcul") +
      " · " +
      dates.map((d) => date.format(new Date(d))).join(", ");
    el.append(used);
  }
  if (score != null) {
    const use = document.createElement("button");
    use.type = "button";
    use.className = "pf-secondary";
    use.textContent = "Appliquer " + score + "/100 à ma fiche";
    use.onclick = () => {
      slider.value = String(score);
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.focus();
    };
    el.append(use);
  }
}

// This is the only input path for calibration. Resolve the saved link for
// each selected service at analysis time, never from a previous account.
export async function readActivities(uid, source, stop, progress, call = accountCall, options = {}) {
  const services = source === "both" ? ["coros", "strava"] : [source];
  if (!uid || services.some((service) => !["strava", "coros"].includes(service)))
    throw new Error("Choisis un compte Strava ou COROS relié à ta fiche.");
  const all = [],
    warnings = [];
  let wellness;
  for (const service of services) {
    stop.throwIfAborted();
    const label = service === "coros" ? "COROS" : "Strava";
    progress("Lecture des sorties · " + label);
    try {
      const { link } = await call(uid, { action: "status" }, stop, service);
      if (!link) {
        warnings.push(label + " non connecté.");
        continue;
      }
      const data = await call(
        uid,
        {
          action: "calibrate",
          link,
          consent: true,
          extended: true,
          timings: true,
          ...(options.training ? { training: true } : {}),
          ...(options.wellness && service === "coros" ? { wellnessConsent: true } : {}),
        },
        stop,
        service,
      );
      if (data.link !== link || !Array.isArray(data.outings)) throw Error();
      if (service === "coros" && options.wellness) {
        wellness = data.wellness;
        if (!wellness || !Object.keys(wellness).length)
          warnings.push("Sommeil et récupération COROS indisponibles.");
      }
      for (const run of data.outings) all.push({ ...run, source: label });
      if (data.limited || data.skipped)
        warnings.push(label + (data.limited ? " · quota atteint." : " · délai atteint, analyse partielle."));
      if (data.failed) warnings.push(label + " · " + data.failed + " sortie(s) inexploitable(s).");
    } catch (e) {
      stop.throwIfAborted();
      warnings.push(label + " · " + (e.name === "CorosError" ? e.message : "Lecture indisponible."));
    }
  }
  return { all, warnings, ...(wellness ? { wellness } : {}) };
}

// Activation is independent of saving changes to the athlete profile.
function descentControls(box, scope, signal) {
  const active = document.createElement("div");
  box.querySelector(".ca-actions").before(active);
  const apply = (days) => {
    if (signal.aborted || !box.isConnected) return false;
    const ok = window.pyren3dDownhill(JSON.stringify([scope, days]));
    if (ok) refresh();
    return ok;
  };
  function action(label, click) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "pf-secondary";
    button.textContent = label;
    button.onclick = click;
    return button;
  }
  function refresh() {
    active.replaceChildren();
    const info = JSON.parse(window.pyren3dProfilInfo());
    if (info.scope !== scope || !info.downhill) return;
    const text = document.createElement("p");
    text.className = "ca-info";
    text.textContent =
      "Résistance en descente active · " +
      info.downhill.metres.toLocaleString("fr-FR") +
      " m de D− observés, dont " +
      info.downhill.recent +
      " m sur 72 h. Prochaine simulation dans cet onglet.";
    active.append(
      text,
      action("Désactiver le D−", () => apply([])),
    );
  }
  refresh();
  return (report, runs) => {
    const days = downhillDays(runs);
    const total = days.reduce((sum, d) => sum + d[1], 0);
    const hint = document.createElement("p");
    hint.className = "ca-info";
    report.append(hint);
    if (!total) {
      hint.textContent = "Aucune descente exploitable sur les 12 dernières semaines.";
      return;
    }
    hint.textContent =
      total.toLocaleString("fr-FR") +
      " m de D− observés sur " +
      days.length +
      " j en 12 semaines. Échantillon partiel. Les descentes répétées protègent les jambes, les plus récentes peuvent les fatiguer. " +
      "Cette option remplace l’historique actif dès la prochaine simulation locale. Elle expire au rechargement et ne modifie pas les classements serveur.";
    const use = action("Utiliser ce D− dans cet onglet", () => {
      if (apply(days)) {
        hint.remove();
        use.remove();
      }
    });
    report.append(use);
  };
}

function dailyControls(box, scope, signal) {
  const panel = document.createElement("div");
  box.querySelector(".ca-actions").before(panel);
  const refresh = () => {
    panel.replaceChildren();
    const info = JSON.parse(window.pyren3dProfilInfo());
    if (info.scope !== scope || !info.form) return;
    const label = document.createElement("p");
    label.className = "ca-info";
    label.textContent =
      "Forme du jour active · fatigue de départ " +
      info.form[0] +
      "/100 · jusqu’au " +
      new Date(info.form[1]).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
    const reset = document.createElement("button");
    reset.className = "pf-secondary";
    reset.type = "button";
    reset.textContent = "Revenir à la forme optimale";
    reset.onclick = () => {
      if (!signal.aborted && window.pyren3dForm(JSON.stringify([scope, null]))) refresh();
    };
    panel.append(label, reset);
  };
  refresh();
  return (report, form) => {
    const hint = document.createElement("p");
    report.append(hint);
    if (!form) {
      hint.textContent = "Forme du jour indisponible · aucune mesure récente exploitable.";
      return;
    }
    const names = { load: "charge observée sur 72 h", sleep: "sommeil", recovery: "récupération COROS" };
    hint.textContent =
      "Fatigue de départ estimée à " +
      form.fatigue +
      "/100 selon " +
      Object.keys(form.sources)
        .map((k) => names[k])
        .join(", ") +
      ". Indice de simulation sur données partielles. Prochains départs locaux uniquement, pendant 12 h au maximum.";
    const use = document.createElement("button");
    use.type = "button";
    use.className = "pf-secondary";
    use.textContent = "Simuler avec ma forme du jour";
    use.onclick = () => {
      if (signal.aborted || !box.isConnected) return;
      if (!window.pyren3dForm(JSON.stringify([scope, [form.fatigue, form.expires]]))) {
        hint.textContent = "Estimation expirée. Actualise les sorties.";
        return;
      }
      refresh();
      use.remove();
      hint.remove();
    };
    report.append(use);
  };
}

export function calibrationPanel(uid) {
  const scope = JSON.parse(window.pyren3dProfilInfo()).scope;
  const root = document.getElementById("pf-calibration");
  if (!root || root.firstChild) return;
  clearCalibration();
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  root.innerHTML = `<section class="ca-box" aria-labelledby="ca-title"><h3 id="ca-title" tabindex="-1">Calibrer avec mes sorties <span>12 derniers mois</span></h3>
    <p class="ca-info">Estime tes aptitudes à partir des activités de tes comptes Strava et COROS reliés.</p>
    <button type="button" class="pf-link ca-reset" hidden>Réinitialiser le rendement</button>
    </section>`;
  const update = efficiencyEditor(root);
  const box = root.querySelector(".ca-box");
  if (!uid) {
    box.querySelector(".ca-info").textContent =
      "Connecte-toi à Hérisson, puis relie Strava ou COROS sur ta fiche pour calibrer tes aptitudes.";
    return;
  }
  box.querySelector(".ca-reset").insertAdjacentHTML(
    "beforebegin",
    `
    <div class="ca-actions">
      <select aria-label="Source des sorties">
        <option value="both">COROS + Strava</option>
        <option value="coros">COROS</option>
        <option value="strava">Strava</option>
      </select>
      <button type="button" class="pf-primary" disabled>Analyser</button>
    </div>
    <label class="ca-consent"><input type="checkbox"> <span>J’autorise la lecture via Supabase du GPS, de la FC et des temps pour calibrer mes aptitudes, le D− et ma forme. Jusqu’à 36 sorties par service.</span></label>
    <label class="ca-consent"><input class="ca-deep" type="checkbox"> <span>Analyse approfondie · jusqu’à 50 sorties COROS et 60 Strava avec cadence et récupération cardiaque à 30, 60 et 120 s.</span></label>
    <label class="ca-consent"><input class="ca-wellness" type="checkbox"> <span>J’autorise aussi la lecture de mon sommeil sur 14 jours et de ma récupération actuelle COROS pour la forme du jour.</span></label>
    <label class="ca-consent"><input class="ca-weather" type="checkbox"> <span>Compléter la météo via Open-Meteo en envoyant les dates et une position par sortie arrondie à 0,1°.</span></label>
    <p class="ca-info">Les fichiers FIT comptent dans le quota COROS. Pas de stockage des tracés ou de la forme sur le serveur. Les plages indiquent la sensibilité de l’estimation, sans garantie statistique.</p>
    <p role="status"></p><div class="ca-results"></div><section class="ca-notes" hidden></section>
    <p class="ca-info">Terrain © OpenStreetMap · <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Météo estimée par Open-Meteo</a></p>`,
  );
  const deep = root.querySelector(".ca-deep"),
    wellness = root.querySelector(".ca-wellness"),
    weather = root.querySelector(".ca-weather");
  const source = root.querySelector("select");
  const consent = root.querySelector("[type=checkbox]"),
    button = root.querySelector(".ca-actions button");
  const notes = root.querySelector(".ca-notes"),
    status = root.querySelector("[role=status]");
  const report = root.querySelector(".ca-results");
  const offerDescent = descentControls(box, scope, signal);
  const offerForm = dailyControls(box, scope, signal);
  const evidence = [];
  for (const key of Object.keys(skills)) {
    const estimation = document.createElement("section");
    estimation.hidden = true;
    estimation.className = "ca-evidence";
    document.getElementById("pf-skill-" + key).closest(".ath-adjust").append(estimation);
    evidence.push(estimation);
  }
  let pending;
  const title = root.querySelector("#ca-title span");
  const clear = () => {
    title.textContent = "12 derniers mois";
    pending?.abort();
    pending = null;
    notes.hidden = true;
    notes.replaceChildren();
    report.replaceChildren();
    for (const el of evidence) {
      el.hidden = true;
      el.replaceChildren();
    }
    status.textContent = "";
    button.textContent = "Analyser";
    button.disabled = !consent.checked;
    source.disabled = false;
  };
  signal.addEventListener(
    "abort",
    () => {
      clear();
      consent.checked = false;
    },
    { once: true },
  );
  // A changed physiological draft invalidates both the neutral baseline and
  // its holdout. Never offer stale scores or auto-commit on an account change.
  root.closest("#profil-dialog").addEventListener(
    "input",
    (event) => {
      if (!event.target.matches(".pf-input, #pf-zones, [data-hr-zone]")) return;
      if (pending || report.textContent) {
        clear();
        status.textContent = "Physiologie modifiée. Relance l’analyse pour actualiser les estimations.";
      }
    },
    { signal },
  );
  for (const field of [deep, wellness, weather]) field.onchange = clear;
  source.onchange = () => {
    wellness.checked = false;
    wellness.disabled = source.value === "strava";
    consent.checked = false;
    clear();
  };
  source.onchange();
  consent.onchange = clear;
  button.onclick = async () => {
    if (pending) {
      clear();
      return;
    }
    if (!consent.checked || signal.aborted) return;
    clear();
    if (!replay([], {})) {
      status.textContent =
        "Complète le poids, la VO₂max et les fréquences cardiaques sur ta fiche avant l’analyse.";
      return;
    }
    const current = new AbortController();
    pending = current;
    const stop = current.signal;
    const progress = (text) => {
      if (!stop.aborted) status.textContent = text;
    };
    source.disabled = true;
    button.textContent = "Annuler";
    try {
      const {
        all,
        warnings,
        wellness: health,
      } = await readActivities(uid, source.value, stop, progress, accountCall, {
        training: deep.checked,
        wellness: wellness.checked,
      });
      stop.throwIfAborted();
      const runs = distinctOutings(all);
      if (!runs.length) {
        if (health && root.isConnected) offerForm(report, formOfDay([], null, health));
        progress("Aucune sortie récente avec FC, altitude et distance. " + warnings.slice(0, 2).join(" "));
        return;
      }
      await enrich(runs, stop, (i, n) => progress("Terrain et météo · " + i + " / " + n), weather.checked);
      stop.throwIfAborted();
      if (!root.isConnected) return;
      const { max, rest } = replay([], {}) ?? {};
      const physiology = { hr_max: max, hr_rest: rest };
      const form = formOfDay(runs, physiology, health);
      const compute = () => {
        if (!replay([], {})) {
          clear();
          progress("Complète la physiologie et relance l’analyse.");
          return;
        }
        const result = calibrate(runs, replay);
        const { ratings } = result;
        for (const [key, r] of Object.entries(ratings)) showRating(key, r);
        for (const el of evidence) el.hidden = false;
        const proposed = Object.values(ratings).filter((r) => r.score != null).length;
        title.textContent = proposed + " / 9 aptitudes estimées";
        resultPanel(report, result, update);
        offerForm(report, form);
        offerDescent(report, runs);
        const count = runs.filter((r) => r.finish && r.tired !== "high").length;
        if (
          count >= 3 ||
          runs.some((r) => r.finish && r.tired !== "high" && (r.intent || r.kind) === "race")
        ) {
          const use = document.createElement("button");
          use.type = "button";
          use.className = "pf-secondary";
          use.textContent =
            count === 1 ? "Utiliser ce chrono dans Course" : "Utiliser " + count + " chronos dans Course";
          const hint = document.createElement("p");
          hint.className = "ca-info";
          const selected = runs.filter((r) => r.finish && r.tired !== "high");
          const races = selected.filter((r) =>
            r.intent ? r.intent === "race" : classifyOuting(r, physiology).kind === "race",
          ).length;
          const stops = selected.filter((r) => classifyOuting(r, physiology).stops).length;
          hint.textContent =
            "Entraînement · " +
            (count - races) +
            "  |  Compétition · " +
            races +
            "  |  Dont arrêts longs · " +
            stops +
            ". Vérifie les objectifs dans « Préciser mes sorties ». Un effort soutenu peut être un entraînement. Chronos conservés dans cet onglet uniquement.";
          use.onclick = () => {
            if (signal.aborted || scope !== JSON.parse(window.pyren3dProfilInfo()).scope) return;
            setFinishHistory(scope, runs, physiology);
            hint.textContent =
              "Chronos activés dans Course · Départ. Tu peux les retirer depuis cet écran de départ.";
            use.disabled = true;
          };
          report.append(use, hint);
        }
      };
      compute();
      questionnaire(notes, runs, compute, physiology);
      notes.hidden = false;
      const covered = (key) => runs.filter((r) => r.segments.some((p) => p[key])).length;
      progress(
        runs.length +
          (runs.length === 1 ? " sortie distincte · Météo " : " sorties distinctes · Météo ") +
          covered("weather") +
          " · Terrain cartographié " +
          covered("map") +
          ". " +
          warnings.slice(0, 2).join(" "),
      );
    } catch {
      if (!stop.aborted) progress("Analyse interrompue. Vérifie ta fiche et réessaie.");
    } finally {
      if (!stop.aborted) {
        pending = null;
        button.textContent = "Actualiser";
        source.disabled = false;
      }
    }
  };
}

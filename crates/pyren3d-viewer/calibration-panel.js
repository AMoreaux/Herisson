import { classifyOuting, setFinishHistory } from "./chrono.js";
import { accountCall } from "./coros.js";
import { calibrate, distinctOutings, downhillDays, enrich, skills } from "./calibration.js";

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
  if (validation && [validation, validation.road, validation.trail].some((v) => v && v.after > v.before))
    message.textContent = "L’erreur augmente sur au moins un contrôle. Vérifie le terrain avant d’appliquer.";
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
  if (scores.length) apply(targets ? "Appliquer rendement et aptitudes" : "Appliquer les aptitudes", true);
}

function questionnaire(container, runs, compute, profile) {
  container.innerHTML =
    "<summary>Préciser mes sorties · facultatif</summary><p>Indique uniquement les conditions que tu connais. Une grande fatigue au départ exclut la sortie du calcul.</p>";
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
  const { score, confidence, n, dates, checked } = result;
  el.replaceChildren();
  const summary = document.createElement("summary");
  summary.textContent =
    score == null
      ? "Données insuffisantes"
      : "Estimation " + score + "/100 · Confiance " + confidence.toLowerCase() + " · " + n + " sorties";
  const explanation = document.createElement("p");
  explanation.textContent =
    skills[key][1] +
    " " +
    (score == null
      ? "Trois jours d’observations comparables minimum."
      : checked
        ? "Contrôle sur " + checked + (checked === 1 ? " sortie récente." : " sorties récentes.")
        : "Sans contrôle indépendant.");
  el.append(summary, explanation);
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
      el.open = false;
      slider.focus();
    };
    el.append(use);
  }
}

// This is the only input path for calibration. Resolve the saved link for
// each selected service at analysis time, never from a previous account.
export async function readActivities(uid, source, stop, progress, call = accountCall) {
  const services = source === "both" ? ["coros", "strava"] : [source];
  if (!uid || services.some((service) => !["strava", "coros"].includes(service)))
    throw new Error("Choisis un compte Strava ou COROS relié à ta fiche.");
  const all = [], warnings = [];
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
        { action: "calibrate", link, consent: true, extended: true, timings: true },
        stop,
        service,
      );
      if (data.link !== link || !Array.isArray(data.outings)) throw Error();
      for (const run of data.outings) all.push({ ...run, source: label });
      if (data.failed) warnings.push(label + " · " + data.failed + " sortie(s) inexploitable(s).");
    } catch (e) {
      stop.throwIfAborted();
      warnings.push(label + " · " + (e.name === "CorosError" ? e.message : "Lecture indisponible."));
    }
  }
  return { all, warnings };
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
    text.textContent = "Résistance en descente active · " + info.downhill.metres.toLocaleString("fr-FR") +
      " m de D− observés, dont " + info.downhill.recent + " m sur 72 h. Prochaine simulation dans cet onglet.";
    active.append(text, action("Désactiver le D−", () => apply([])));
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
    hint.textContent = total.toLocaleString("fr-FR") + " m de D− observés sur " + days.length +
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

export function calibrationPanel(uid) {
  const scope = JSON.parse(window.pyren3dProfilInfo()).scope;
  const compact = document.getElementById("pf-downhill");
  const root = compact ?? document.getElementById("pf-calibration");
  if (!root || root.firstChild || (compact && !uid)) return;
  clearCalibration();
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  root.innerHTML = `<details class="ca-box"><summary>Calibrer avec mes sorties <span>12 derniers mois</span></summary>
    <p class="ca-info">Estime tes aptitudes à partir des activités de tes comptes Strava et COROS reliés.</p>
    <button type="button" class="pf-link ca-reset" hidden>Réinitialiser le rendement</button>
    </details>`;
  const update = compact ? null : efficiencyEditor(root);
  const box = root.querySelector(".ca-box");
  if (!uid) {
    box.querySelector(".ca-info").textContent =
      "Connecte-toi à Pyrénées 3D, puis relie Strava ou COROS sur ta fiche pour calibrer tes aptitudes.";
    return;
  }
  const purpose = compact
    ? "Les dénivelés et les temps servent à estimer la résistance musculaire dans cet onglet. Aucun envoi à Open-Meteo."
    : "Les durées, distances, dénivelés et catégories de sortie servent à estimer le chrono. Les portions en descente permettent d’estimer la résistance musculaire dans cet onglet, sur activation. Pour la météo, le navigateur envoie à Open-Meteo les dates et une position par sortie arrondie à 0,1°.";
  box.querySelector(".ca-reset").insertAdjacentHTML("beforebegin", `
    <div class="ca-actions">
      <select aria-label="Source des sorties">
        <option value="both">COROS + Strava</option>
        <option value="coros">COROS</option>
        <option value="strava">Strava</option>
      </select>
      <button type="button" class="pf-primary" disabled>Analyser</button>
    </div>
    <label class="ca-consent"><input type="checkbox"> <span>J’autorise la lecture de la fréquence cardiaque et du GPS via Supabase pour 36 sorties maximum par service. ${purpose}</span></label>
    <p class="ca-info">Les fichiers FIT téléchargés via COROS comptent dans son quota. Aucun tracé enregistré. Seuls les réglages appliqués puis enregistrés sont conservés.</p>
    <p role="status"></p><div class="ca-results"></div><details class="ca-notes" hidden></details>
    ${compact ? "" : '<p class="ca-info">Terrain © OpenStreetMap · <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Météo estimée par Open-Meteo</a></p>'}`);
  if (compact) {
    box.querySelector("summary").innerHTML = "Résistance en descente <span>12 semaines</span>";
    box.querySelector(".ca-info").textContent = "Estime l’effet de tes descentes COROS et Strava sur les jambes.";
  }
  const source = root.querySelector("select");
  const consent = root.querySelector("[type=checkbox]"),
    button = root.querySelector(".ca-actions button");
  const notes = root.querySelector(".ca-notes"),
    status = root.querySelector("[role=status]");
  const report = root.querySelector(".ca-results");
  const offerDescent = descentControls(box, scope, signal);
  const evidence = [];
  for (const key of compact ? [] : Object.keys(skills)) {
    const details = document.createElement("details");
    details.hidden = true;
    details.className = "ca-evidence";
    document.getElementById("pf-hint-" + key).after(details);
    evidence.push(details);
  }
  let pending;
  const title = root.querySelector("summary span");
  const clear = () => {
    title.textContent = compact ? "12 semaines" : "12 derniers mois";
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
  if (!compact) root.closest("#profil-dialog").addEventListener(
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
  source.onchange = () => {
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
    if (!compact && !replay([], {})) {
      status.textContent = "Complète le poids, la VO₂max et les fréquences cardiaques sur ta fiche avant l’analyse.";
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
      const { all, warnings } = await readActivities(uid, source.value, stop, progress);
      stop.throwIfAborted();
      const runs = distinctOutings(all);
      if (!runs.length) {
        progress("Aucune sortie récente avec FC, altitude et distance. " + warnings.slice(0, 2).join(" "));
        return;
      }
      if (compact) {
        offerDescent(report, runs);
        progress(warnings.slice(0, 2).join(" "));
        return;
      }
      await enrich(runs, stop, (i, n) => progress("Terrain et météo · " + i + " / " + n));
      stop.throwIfAborted();
      if (!root.isConnected) return;
      const { max, rest } = replay([], {}) ?? {};
      const physiology = { hr_max: max, hr_rest: rest };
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
        offerDescent(report, runs);
        const count = runs.filter((r) => r.finish && r.tired !== "high").length;
        if (count >= 3) {
          const use = document.createElement("button");
          use.type = "button";
          use.className = "pf-secondary";
          use.textContent = "Utiliser " + count + " chronos dans Course";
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
          " sorties distinctes · Météo " +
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

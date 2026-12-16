import { accountCall } from "./coros.js";
import { calibrate, distinctOutings, enrich, skills } from "./calibration.js";
import { fitOuting } from "../../supabase/functions/_shared/coros/fit.js";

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

function questionnaire(container, runs, compute) {
  container.innerHTML =
    "<summary>Préciser mes sorties · facultatif</summary><p>Indique uniquement les conditions que tu connais. Une grande fatigue au départ exclut la sortie du calcul.</p>";
  const list = document.createElement("div");
  list.className = "ca-list";
  for (const run of [...runs].reverse()) {
    const row = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent =
      date.format(run.start * 1000) + " · " + run.source + " · " + run.segments.length * 3 + " min utiles";
    row.append(title);
    for (const [field, label, choices] of [
      [
        "surface",
        "Terrain",
        [
          [1, "Roulant"],
          [1.18, "Sentier"],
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
      const holder = document.createElement("label");
      holder.textContent = label;
      const control = document.createElement(choices ? "select" : "input");
      if (choices) {
        control.add(new Option(field === "surface" ? "Carte" : "Inconnu", ""));
        for (const [value, name] of choices) control.add(new Option(name, value));
      } else {
        control.type = "number";
        control.min = "0";
        control.max = "150";
        control.placeholder = "g/h";
      }
      control.onchange = () => {
        run[field] = ["surface", "carbs"].includes(field) ? Number(control.value) : control.value;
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

export function calibrationPanel(uid) {
  const root = document.getElementById("pf-calibration");
  if (!root || root.firstChild) return;
  clearCalibration();
  const controller = new AbortController();
  active = controller;
  const { signal } = controller;
  root.innerHTML = `<details class="ca-box"><summary>Calibrer avec mes sorties <span>12 derniers mois</span></summary>
    <div class="ca-actions">
      <select aria-label="Source des sorties">
        ${uid ? '<option value="both">COROS + Strava</option><option value="coros">COROS</option><option value="strava">Strava</option>' : ""}
        <option value="files">Fichiers FIT locaux</option>
      </select>
      <input type="file" accept=".fit" multiple aria-label="Fichiers FIT de course">
      <button type="button" class="pf-primary" disabled>Analyser</button>
    </div>
    <label class="ca-consent"><input type="checkbox"> <span></span></label>
    <p class="ca-info">La météo horaire est estimée par zone. Terrain © OpenStreetMap sur la carte des Pyrénées. Aucun tracé enregistré. Seules les notes que tu appliques puis enregistres sont conservées.</p>
    <p role="status"></p><div class="ca-results"></div><details class="ca-notes" hidden></details>
    <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Météo · Open-Meteo</a>
    </details>`;
  const source = root.querySelector("select"),
    files = root.querySelector("[type=file]");
  const consent = root.querySelector("[type=checkbox]"),
    button = root.querySelector("button");
  const notes = root.querySelector(".ca-notes"),
    status = root.querySelector("[role=status]");
  const report = root.querySelector(".ca-results");
  const evidence = [];
  for (const key of Object.keys(skills)) {
    const details = document.createElement("details");
    details.hidden = true;
    details.className = "ca-evidence";
    document.getElementById("pf-hint-" + key).after(details);
    evidence.push(details);
  }
  let pending;
  const title = root.querySelector("summary span");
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
    source.disabled = files.disabled = false;
  };
  signal.addEventListener(
    "abort",
    () => {
      clear();
      files.value = "";
      consent.checked = false;
    },
    { once: true },
  );
  // A changed physiological draft invalidates both the neutral baseline and
  // its holdout. Never offer stale scores or auto-commit on an account change.
  document.getElementById("pf-form")?.addEventListener(
    "input",
    () => {
      if (pending || report.textContent) {
        clear();
        status.textContent = "Physiologie modifiée. Relance l’analyse pour actualiser les estimations.";
      }
    },
    { signal },
  );
  source.onchange = () => {
    consent.checked = false;
    files.hidden = source.value !== "files";
    consent.nextElementSibling.textContent =
      (files.hidden
        ? "J’autorise la lecture de la FC et du GPS via Supabase pour 18 sorties maximum par service connecté. Les lectures FIT utilisent le quota COROS. "
        : "J’autorise la lecture locale de la FC et du GPS de mes fichiers FIT. ") +
      "Pour la météo, le navigateur envoie à Open-Meteo les dates et une position par sortie arrondie à 0,1°.";
    clear();
  };
  source.onchange();
  consent.onchange = clear;
  files.onchange = clear;
  button.onclick = async () => {
    if (pending) {
      clear();
      return;
    }
    if (!consent.checked || signal.aborted) return;
    clear();
    if (!replay([], {})) {
      status.textContent = "Complète les champs obligatoires dans Physiologie avant l’analyse.";
      return;
    }
    const current = new AbortController();
    pending = current;
    const stop = current.signal;
    const progress = (text) => {
      if (!stop.aborted) status.textContent = text;
    };
    source.disabled = files.disabled = true;
    button.textContent = "Annuler";
    const all = [],
      warnings = [];
    try {
      if (source.value === "files") {
        if (!files.files.length || files.files.length > 36) {
          progress("Choisis entre 1 et 36 fichiers FIT.");
          return;
        }
        for (const file of files.files) {
          stop.throwIfAborted();
          try {
            if (file.size > 10000000) throw Error();
            const r = fitOuting(new Uint8Array(await file.arrayBuffer()));
            if (!r) throw Error();
            all.push({ ...r, source: "FIT" });
          } catch {
            warnings.push("Fichier FIT inexploitable.");
          }
        }
      } else {
        for (const service of source.value === "both" ? ["coros", "strava"] : [source.value]) {
          const label = service === "coros" ? "COROS" : "Strava";
          progress("Lecture des sorties · " + label);
          try {
            const { link } = await accountCall(uid, { action: "status" }, stop, service);
            if (!link) {
              warnings.push(label + " non connecté.");
              continue;
            }
            const data = await accountCall(uid, { action: "calibrate", link, consent: true }, stop, service);
            if (data.link !== link || !Array.isArray(data.outings)) throw Error();
            for (const run of data.outings) all.push({ ...run, source: label });
            if (data.failed) warnings.push(label + " · " + data.failed + " sortie(s) inexploitable(s).");
          } catch (e) {
            stop.throwIfAborted();
            warnings.push(label + " · " + (e.name === "CorosError" ? e.message : "Lecture indisponible."));
          }
        }
      }
      stop.throwIfAborted();
      const runs = distinctOutings(all);
      if (!runs.length) {
        progress("Aucune sortie récente avec FC, altitude et distance. " + warnings.slice(0, 2).join(" "));
        return;
      }
      await enrich(runs, stop, (i, n) => progress("Terrain et météo · " + i + " / " + n));
      stop.throwIfAborted();
      if (!root.isConnected) return;
      const compute = () => {
        if (!replay([], {})) {
          clear();
          progress("Complète la physiologie et relance l’analyse.");
          return;
        }
        const { ratings, train, held, validation: v } = calibrate(runs, replay);
        for (const [key, r] of Object.entries(ratings)) showRating(key, r);
        for (const el of evidence) el.hidden = false;
        const proposed = Object.values(ratings).filter((r) => r.score != null).length;
        title.textContent = proposed + " / 9 aptitudes estimées";
        report.textContent =
          "Calcul sur " +
          train +
          " sorties · " +
          held +
          " réservées au contrôle. " +
          (v
            ? "Erreur médiane de vitesse sur " +
              v.count +
              (v.count === 1 ? " sortie" : " sorties") +
              " · profil neutre " +
              format(v.before) +
              " %, estimations " +
              format(v.after) +
              " %. "
            : "") +
          (v && v.after > v.before
            ? "Les estimations dégradent le résultat sur ce contrôle. Garde tes réglages en cas de doute. "
            : "") +
          (proposed
            ? "Ouvre une estimation sous chaque aptitude pour l’appliquer."
            : "Il faut au moins trois jours avec des observations comparables.");
      };
      compute();
      questionnaire(notes, runs, compute);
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
        source.disabled = files.disabled = false;
      }
    }
  };
}

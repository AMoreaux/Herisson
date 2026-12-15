import { connect, CorosError } from "./coros-client.js";

const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid] + sorted[mid - 1]) / 2;
};
const level = (n, cuts) => 1 + cuts.filter((c) => n >= c).length;
const fmt = (n) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

export function records(text) {
  const unique = new Map();
  for (const block of String(text)
    .split(/^\s*\d+\.\s+/m)
    .slice(1)) {
    const id = block.match(/LabelId:\s*(\d+)\s*\|\s*SportType:\s*(\d+)/i);
    const duration = block.match(/Duration:\s*(?:(\d+):)?(\d{1,2}):([0-5]\d)\s*\|/i);
    if (!id || ![100, 102].includes(+id[2]) || !duration || +duration[2] > 59) continue;
    const minutes = Number(duration[1] || 0) * 60 + Number(duration[2]) + duration[3] / 60;
    if (between(minutes, 10, 2880)) unique.set(id[1], { labelId: id[1], sportType: +id[2], minutes });
  }
  return [...unique.values()];
}

// One sample per outing. Never double-count the same effort in multiple lap groups.
export function lapSummary(data) {
  const laps = data?.lapGroups?.find((g) => Array.isArray(g.laps) && g.laps.length)?.laps || [];
  const summary = { peak: 0, climb: 0, descent: 0 };
  for (const lap of laps) {
    if (between(lap.maxHr, 120, 230) && lap.maxHr >= lap.avgHr)
      summary.peak = Math.max(summary.peak, lap.maxHr);
    if (
      !between(lap.time, 300, 7200) ||
      !between(lap.elevGain, 0, 5000) ||
      !between(lap.totalDescent, 0, 5000)
    )
      continue;
    const net = lap.elevGain - lap.totalDescent;
    const rate = Math.round((Math.abs(net) * 3600) / lap.time);
    if (Math.abs(net) < 60 || rate > 3000) continue;
    const k = net > 0 ? "climb" : "descent";
    summary[k] = Math.max(summary[k], rate);
  }
  return summary;
}

export function suggestions({ user, fitness, rest, runs = [], laps = [] }) {
  const rows = [];
  const add = (key, label, value, unit, why, estimate = false) =>
    rows.push({ key, label, value, unit, why, estimate });
  const mass = Number(String(user).match(/Weight:\s*(\d+(?:\.\d+)?)\s*kg/i)?.[1]);
  const age = Number(String(user).match(/\bAge:\s*(\d+)\b/i)?.[1]);
  const vo2 = Number(String(fitness).match(/VO[2₂]max:\s*(\d+(?:\.\d+)?)/i)?.[1]);
  const pace = String(fitness).match(/Threshold Pace:\s*(\d{1,2}):([0-5]\d)\s*\/km/i);
  const readings = new Map();
  for (const [, day, v] of String(rest).matchAll(/^(\d{4}-\d\d-\d\d):\s*(\d+)\s*bpm/gim))
    if (between(+v, 30, 110)) readings.set(day, +v);
  if (between(mass, 30, 200)) add("mass", "Poids", mass, "kg", "Profil COROS");
  if (between(age, 10, 100)) add("age", "Âge", age, "ans", "Profil COROS");
  if (between(vo2, 20, 90)) add("vo2max", "VO₂max", vo2, "ml/kg/min", "Estimation COROS");
  if (readings.size)
    add(
      "hrrest",
      "FC de repos",
      Math.round(median([...readings.values()])),
      "bpm",
      "Médiane sur " + readings.size + (readings.size === 1 ? " jour" : " jours"),
    );
  if (pace && between(+pace[1] * 60 + Number(pace[2]), 150, 900))
    add(
      "threshold",
      "Allure au seuil",
      pace[1] + ":" + pace[2],
      "/km",
      "Remplacera votre seuil en bpm",
    );
  const peaks = laps
    .map((x) => x.peak)
    .filter((n) => n > 0)
    .sort((a, b) => b - a);
  if (peaks.length >= 2)
    add(
      "hrmax",
      "FC max observée",
      peaks[1],
      "bpm",
      "Pic atteint sur au moins 2 sorties. Peut sous-estimer votre maximum.",
      true,
    );
  const longest = runs
    .map((r) => r.minutes)
    .sort((a, b) => b - a)
    .slice(0, 3);
  if (longest.length === 3)
    add(
      "endurance",
      "Endurance longue durée",
      level(longest[1], [45, 90, 150, 240]),
      "/5",
      "Deux sorties d’au moins " + Math.floor(longest[1]) + " min",
      true,
    );
  for (const [key, label, cuts] of [
    ["climb", "Endurance en montée", [400, 600, 800, 1050]],
    ["descent", "Endurance en descente", [550, 850, 1200, 1550]],
  ]) {
    const speeds = laps.map((l) => l[key]).filter((n) => n > 0);
    if (speeds.length < 3) continue;
    const speed = median(speeds);
    add(
      key,
      label,
      level(speed, cuts),
      "/5",
      fmt(speed) + " m/h · médiane des meilleurs tours de " + speeds.length + " sorties",
      true,
    );
  }
  return rows;
}

function dateKey(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((x) => String(x).padStart(2, "0"))
    .join("");
}

export async function collect(read, signal, status, now = new Date()) {
  const start = new Date(now);
  start.setDate(start.getDate() - 89);
  let failed = 0,
    firstError;
  async function optional(name, args) {
    signal.throwIfAborted();
    try {
      return await read(name, args);
    } catch (e) {
      signal.throwIfAborted();
      failed++;
      firstError ??= e;
      return null;
    }
  }
  const [user, fitness, rest, sports] = await Promise.all([
    optional("queryUserInfo"),
    optional("queryFitnessAssessmentOverview"),
    optional("queryRestingHeartRate", { days: 14 }),
    optional("querySportRecords", {
      startDate: dateKey(start),
      endDate: dateKey(now),
      sportTypeCodes: [100, 102],
      limit: 40,
    }),
  ]);
  if (failed === 4) throw firstError;
  const runs = records(sports);
  const sample = [
    ...runs.filter((r) => r.sportType === 102),
    ...runs.filter((r) => r.sportType === 100),
  ].slice(0, 6);
  const laps = [];
  for (let i = 0; i < sample.length; i += 2) {
    status("Analyse des tours · " + (i + 1) + " sur " + sample.length);
    const batch = await Promise.all(
      sample
        .slice(i, i + 2)
        .map(({ labelId, sportType }) => optional("queryActivityLapData", { labelId, sportType })),
    );
    for (const entry of batch) if (entry) laps.push(lapSummary(entry));
  }
  const rows = suggestions({ user, fitness, rest, runs, laps });
  if (!rows.length)
    throw new CorosError(
      "Aucune valeur compatible avec la fiche. Vérifiez la synchronisation de votre montre dans COROS.",
    );
  return { rows, failed, count: runs.length };
}

// Import state lives only as long as this editor, including across tab changes.
let pending = null,
  preview = null,
  notice = "";
const panel = () => document.getElementById("pf-coros");
function current(key) {
  const skill = ["climb", "descent", "endurance"].includes(key);
  return document.getElementById((skill ? "pf-skill-" : "pf-") + key)?.value || "";
}

function showPreview(host) {
  const { rows, count, failed } = preview;
  host.innerHTML =
    '<div class="co-top"><div><h3>Comparer avec ma fiche</h3><p></p></div><button type="button" class="pf-secondary">Effacer l’aperçu</button></div>' +
    '<div class="co-head"><span>Donnée</span><span>Ma fiche</span><span>COROS</span></div><div class="co-list"></div>' +
    '<p class="co-help">Les notes sur 5 sont des estimations du simulateur. Les tours retenus durent au moins 5 min avec 60 m de dénivelé net. Terrain, pauses et intensité peuvent fausser ces notes.</p>' +
    '<div class="co-bottom"><span>Vous pourrez vérifier le brouillon avant de l’enregistrer.</span><button type="button" class="pf-primary" data-pf="coros-apply"></button></div>';
  host.querySelector(".co-top p").textContent =
    count +
    " sortie" +
    (count === 1 ? "" : "s") +
    " sur 90 jours" +
    (failed ? " · Import partiel, certaines données sont indisponibles." : "");
  host.querySelector(".co-top button").onclick = () => {
    preview = null;
    corosPanel(false);
  };
  const action = host.querySelector("[data-pf=coros-apply]");
  const update = () => {
    const n = rows.filter((r) => r.selected).length;
    action.disabled = !n;
    action.textContent = n
      ? "Appliquer " + n + " valeur" + (n === 1 ? "" : "s")
      : "Choisir des valeurs";
  };
  for (const row of rows) {
    const old = current(row.key);
    const label = document.createElement("label");
    label.className = "co-row";
    label.innerHTML =
      '<input type="checkbox"><span><strong></strong><small></small></span><span class="co-old"></span><b></b>';
    const checkbox = label.querySelector("input");
    checkbox.id = "co-" + row.key;
    checkbox.value = String(row.value);
    // A manual edit on another tab takes precedence over an earlier selection.
    if (row.previous !== old) row.selected = !row.estimate && !old;
    row.previous = old;
    checkbox.checked = row.selected;
    checkbox.onchange = () => {
      row.selected = checkbox.checked;
      update();
    };
    label.querySelector("strong").textContent = row.label;
    label.querySelector("small").textContent = row.why;
    const oldHR = row.key === "threshold" && old && !old.includes(":");
    if (row.key === "threshold" && !oldHR)
      label.querySelector("small").textContent = "Allure estimée par COROS";
    const unit = oldHR ? "bpm" : row.unit;
    label.querySelector(".co-old").textContent = old ? old + " " + unit : "Non saisi";
    label.querySelector("b").textContent =
      (typeof row.value === "number" ? fmt(row.value) : row.value) + " " + row.unit;
    host.querySelector(".co-list").append(label);
  }
  update();
}

async function startImport() {
  if (pending) return;
  const controller = new AbortController();
  pending = controller;
  notice = "Connexion à COROS…";
  corosPanel(false);
  const status = (text) => {
    if (controller.signal.aborted) return;
    notice = text;
    const statusNode = panel()?.querySelector("[role=status]");
    if (statusNode) statusNode.textContent = text;
  };
  try {
    const read = await connect(controller.signal, status);
    const data = await collect(read, controller.signal, status);
    controller.signal.throwIfAborted();
    preview = data;
    notice = "";
  } catch (error) {
    if (controller.signal.aborted) return;
    notice =
      error instanceof CorosError
        ? error.message
        : "Connexion impossible. Vérifiez le réseau et réessayez.";
  } finally {
    if (pending === controller) {
      pending = null;
      corosPanel(false);
    }
  }
}

export function corosPanel(reset) {
  if (reset) {
    pending?.abort();
    pending = null;
    preview = null;
    notice = "";
    panel()?.replaceChildren();
    return;
  }
  const host = panel();
  if (!host || host.hidden) return;
  if (preview) {
    showPreview(host);
    return;
  }
  host.innerHTML =
    '<div class="co-intro"><div class="co-mark"><svg viewBox="0 0 56 56" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="11" y="11" width="34" height="34" rx="12"/><path d="M18 11 20 3h16l2 8M18 45l2 8h16l2-8M17 29h6l4-9 5 15 3-6h4M49 22v7"/></svg></div>' +
    "<div><h3>Utiliser mes données COROS</h3><p>Comparez vos mesures avec la fiche athlète et choisissez ce que vous souhaitez reprendre.</p></div></div>" +
    '<div class="co-cards"><div><strong>Physiologie</strong><p>Poids, âge, VO₂max, allure au seuil et fréquence cardiaque au repos sur 14 jours.</p></div>' +
    "<div><strong>Expérience en trail</strong><p>Jusqu’à 40 courses sur 90 jours et les tours de 6 sorties pour estimer l’endurance, la montée et la descente.</p></div></div>" +
    '<p class="co-help">Lecture à la demande. Les activités et le jeton restent en mémoire le temps de l’import. Seules les valeurs choisies peuvent être enregistrées avec la fiche, selon votre accord.</p>' +
    '<div class="co-bottom"><span role="status"></span><button type="button"></button></div>';
  host.querySelector("[role=status]").textContent = notice || "Autorisation dans une fenêtre COROS.";
  const button = host.querySelector("button");
  button.className = pending ? "pf-secondary" : "pf-primary";
  button.textContent = pending ? "Annuler la connexion" : "Connecter COROS";
  button.onclick = pending
    ? () => {
        corosPanel(true);
        notice = "Import annulé. Vous pouvez fermer la fenêtre COROS.";
        corosPanel(false);
      }
    : startImport;
}

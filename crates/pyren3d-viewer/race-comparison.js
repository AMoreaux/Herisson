// Both reports use the same units. Only compare measurements available on
// both sides, especially for runs where incidents were enabled mid-course.
const fields = [
  ["seconds", "Chrono", "time"],
  ["stoppedS", "Arrêts", "time"],
  ["cappedS", "Effort limité", "time"],
  ["unlitS", "Sans éclairage", "time"],
  ["chargePct", "Charge de la frontale", "%"],
  ["spares", "Rechanges restants", ""],
  ["drunkMl", "Volume bu", "ml"],
  ["carbsG", "Glucides ingérés", "g"],
  ["portions", "Portions", ""],
  ["gels", "Dont gels du sac", ""],
  ["energyPct", "Glycogène restant", "%"],
];

function clock(value) {
  const pad = n => String(n).padStart(2, "0");
  const min = Math.floor(value / 60);
  return (min >= 60 ? Math.floor(min / 60) + ":" + pad(min % 60) : min) + ":" + pad(value % 60);
}

function elapsed(seconds) {
  const parts = [];
  if (seconds >= 3600) parts.push(Math.floor(seconds / 3600) + " h");
  if (seconds >= 60) parts.push(Math.floor(seconds / 60) % 60 + " min");
  if (seconds % 60) parts.push(String(seconds % 60).padStart(parts.length ? 2 : 1, "0") + " s");
  return parts.join(" ");
}

function amount(value, unit, delta = false) {
  const sign = !delta || value === 0 ? "" : value > 0 ? "+" : "−";
  if (unit === "time") return sign + clock(Math.abs(value));
  if (delta && unit === "%") unit = Math.abs(value) <= 1 ? "pt" : "pts";
  return sign + Math.abs(value) + (unit ? " " + unit : "");
}

const valid = n => Number.isSafeInteger(n) && n >= 0;

// A single leg duplicates the finish row. Ignore stale or mismatched
// checkpoints rather than attributing a gain to a different distance.
function sectorTable(planned, actual) {
  const a = planned.splits, b = actual.splits;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || a.length !== b.length ||
      a.at(-1)?.at !== planned.seconds || b.at(-1)?.at !== actual.seconds) return "";

  const km = m => (m / 1000).toLocaleString("fr-FR");
  const rows = [];
  let start = 0, expected = 0, reached = 0;
  for (let i = 0; i < a.length; i++) {
    const end = a[i]?.m;
    if (!valid(end) || end <= start || end !== b[i]?.m ||
        !valid(a[i].at) || a[i].at < expected || !valid(b[i].at) || b[i].at < reached) return "";
    const target = a[i].at - expected, time = b[i].at - reached;
    const delta = time - target;
    const cumulative = b[i].at - a[i].at;
    const tone = delta < 0 ? "gain" : delta > 0 ? "changed" : "";
    rows.push(`<tr data-passage-s="${b[i].at}"><th scope="row">${km(start)} à ${km(end)} km</th>
      <td>${clock(target)}</td><td>${clock(time)}</td>
      <td class="${tone}">${amount(delta, "time", true)}<small>Cumul ${amount(cumulative, "time", true)}</small></td></tr>`);
    start = end;
    expected = a[i].at;
    reached = b[i].at;
  }
  return `<details class="plan-sectors"${a.length <= 6 ? " open" : ""}>
    <summary>Temps par secteur (${a.length})</summary>
    <table aria-label="Temps par secteur"><thead><tr><th scope="col">Secteur</th><th scope="col">Prévu</th><th scope="col">Réalisé</th><th scope="col">Écart</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table>
    <small>Arrêts compris. Cumul depuis le départ, en avance (−) ou en retard (+).</small>
  </details>`;
}

export function planDelta(comparison) {
  const { planned, actual } = comparison ?? {};
  if (![planned?.seconds, actual?.seconds].every(t => valid(t) && t > 0)) return "";
  const diff = actual.seconds - planned.seconds;
  return diff === 0 ? "Même chrono que prévu" :
    elapsed(Math.abs(diff)) + (diff < 0 ? " de moins que prévu" : " de plus que prévu");
}

export function planComparison(comparison) {
  const title = planDelta(comparison);
  if (!title) return "";
  const { planned, actual } = comparison;
  const rows = [];
  for (const [key, label, unit] of fields) {
    const a = planned[key], b = actual[key];
    if (!valid(a) || !valid(b)) continue;
    const delta = b - a;
    rows.push(`<tr><th scope="row">${label}</th><td>${amount(a, unit)}</td><td>${amount(b, unit)}</td><td${delta ? ' class="changed"' : ""}>${amount(delta, unit, true)}</td></tr>`);
  }
  return `<section class="plan-comparison" aria-label="Plan de départ et résultat">
    <h3>Ton plan de départ</h3><strong>${title}</strong>
    <table><thead><tr><th scope="col">Mesure</th><th scope="col">Prévu</th><th scope="col">Réalisé</th><th scope="col">Écart</th></tr></thead>
    <tbody>${rows.join("")}</tbody></table>
    <small>Écart = réalisé − prévu. La prévision exclut les nouvelles blessures et crampes. Les durées peuvent se chevaucher.</small>
    ${sectorTable(planned, actual)}
  </section>`;
}

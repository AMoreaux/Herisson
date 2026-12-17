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

export function planComparison(comparison) {
  const { planned, actual } = comparison ?? {};
  if (![planned?.seconds, actual?.seconds].every(t => valid(t) && t > 0)) return "";
  const diff = actual.seconds - planned.seconds;
  const title = diff === 0 ? "Même chrono que prévu" :
    elapsed(Math.abs(diff)) + (diff < 0 ? " de moins que prévu" : " de plus que prévu");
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
    <small>Écart = réalisé − prévu. La prévision suit les consignes automatiques, sans nouvelle blessure. Les durées peuvent se chevaucher.</small>
  </section>`;
}

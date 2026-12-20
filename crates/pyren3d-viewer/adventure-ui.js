import { esc } from "./course.js";

export const num = (n, d = 0) => Number(n || 0).toLocaleString("fr-FR", { maximumFractionDigits: d });
export const drops = (n) => num(n) + " goutte" + (n === 1 ? "" : "s");
export const metres = (n) => (n >= 1000 ? num(n / 1000, 2) + " km" : num(n) + " m");
export const clock = (s) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .slice(s >= 3600 ? 0 : 1)
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
export function lanternTime(seconds) {
  if (!seconds) return "Déchargée";
  if (seconds < 60) return seconds + " s de jeu";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours && hours + " h", minutes && minutes + " min"].filter(Boolean).join(" ") + " de jeu";
}
export const litres = (ml) => num(ml / 1000, 2) + " L";
export const button = (key, label, id = "", extra = "") =>
  `<button type="button" data-av="` +
  key +
  `" data-id="` +
  esc(id) +
  `" ` +
  extra +
  `>` +
  esc(label) +
  `</button>`;
export const main = (key, label, id) => button(key, label, id, 'class="av-primary"');
export const actions = (...a) => '<div class="av-actions">' + a.join("") + "</div>";
export const head = (k, v) => "<div><small>" + esc(k) + "</small><b>" + esc(v) + "</b></div>";
export const row = (k, v, tone = "") =>
  '<div class="av-line"><span>' + esc(k) + "</span><b" + (tone ? ' class="' + esc(tone) + '"' : "") + ">" + esc(v) + "</b></div>";
export const note = (t) => '<p class="av-note">' + esc(t) + "</p>";

export const drop =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C11 4 5 11 5 15a7 7 0 0 0 14 0c0-4-6-11-7-13Z" fill="#6bd3fc"/><path d="M8 15q0 3 3 3" fill="none" stroke="white" stroke-width="1.5" stroke-linecap="round"/></svg>';

export const icons = {
  logo: "M1 20 9 5l4 7 3-5 7 13h-6l-4-8-5 8z",
  trail:
    "M8 5h8a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h8 M8 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  user: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  back: "M20 12H4m7-7-7 7 7 7",
  next: "M4 12h16m-7-7 7 7-7 7",
  check: "m4 12 5 5L20 6",
  fit: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6 M10 12h4m-2-2v4",
  layers: "m2 8 10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
  bag: "M5 10a7 7 0 0 1 14 0v9q0 2-2 2H7q-2 0-2-2zM9 4V2h6v2M8 21v-8h8v8m-8-5h8",
  play: "M6 4v16l14-8z",
  plus: "M5 12h14M12 5v14",
  minus: "M5 12h14",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  rain: "M5 14a4 4 0 0 1 0-8A6 6 0 0 1 16 7a4 4 0 1 1 2 7H5M7 17l-1 3m6-3-1 3m6-3-1 3",
  snow: "M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M4 11l3-2-1-4m14 8-3 2 1 4M6 19l1-4-3-2M18 5l-1 4 3 2",
  wind: "M3 8h10a3 3 0 1 0-3-3M1 12h18a3 3 0 1 0-3-3M4 16h10a3 3 0 1 1-3 3",
  drop: "M12 2Q5 11 5 15a7 7 0 0 0 14 0q0-4-7-13Z",
  flag: "M5 22V3q4-2 8 0t7 0v10q-3 2-7 0t-8 0",
  watch: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  up: "m3 17 6-7 4 4 8-9m-6 0h6v6",
  down: "m3 7 6 7 4-4 8 9m-6 0h6v-6",
  close: "M6 6l12 12M18 6 6 18",
  pin: "M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
};
export const icon = (k) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[k]}"/></svg>`;
export const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export const fmt = (n, d = 0) =>
  n == null ? "?" : n.toLocaleString("fr-FR", { maximumFractionDigits: d });
export const km = (m) => fmt(m / 1000, 1) + " km";
export const duration = (s) =>
  `${Math.floor(Math.round(s / 60) / 60)} h ${String(Math.round(s / 60) % 60).padStart(2, "0")}`;
export const button = (action, body, attrs = "") =>
  `<button type="button" data-do="${action}" ${attrs}>${body}</button>`;
export const option = (id, label, picked) =>
  `<option value="${esc(id)}" ${picked ? "selected" : ""}>${esc(label)}</option>`;
export const toggle = (field, label, value) =>
  `<label class="rc-check"><input type="checkbox" data-field="${field}" ${value ? "checked" : ""}>${label}</label>`;
export const choice = (action, label, on) => button(action, label, `aria-pressed="${on}"`);
export const credit =
  '<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com (CC BY 4.0)</a>';
export const count = (n, label) => fmt(n) + " " + label + (n > 1 ? "s" : "");
export const note = (s, warn = false) => `<p class="rc-note ${warn ? "warn" : ""}">${s}</p>`;
export const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

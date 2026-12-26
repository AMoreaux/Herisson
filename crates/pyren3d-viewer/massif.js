import { analyticsEnabled } from "./analytics.js";
import { currentClient } from "./auth.js";
import { escape, icon } from "./itineraries.js";

const number = (value, maximumFractionDigits = 0) => value.toLocaleString("fr-FR", { maximumFractionDigits });

export function massifMarkup(data, peak) {
  const { distance_m, ascent_m, summits, aneto } = data ?? {};
  const totals = [distance_m, ascent_m, summits, aneto];
  if (!totals.every(n => Number.isFinite(n) && n >= 0) || !totals.some(Boolean)) return "";
  return `<section class="hm-massif" aria-labelledby="massif-title">
    <header>
      <h2 id="massif-title">${icon("mountain")}La vie du massif</h2>
      <span>La communauté en mode Aventure</span>
    </header>
    <dl>
      <div><dt>Distance totale</dt><dd>${number(distance_m / 1000, 1)} km</dd></div>
      <div><dt>Dénivelé positif</dt><dd>${number(ascent_m)} m</dd></div>
      <div><dt>Ascensions</dt><dd>${number(summits)}</dd></div>
      <div><dt>Dont l’Aneto</dt><dd>${number(aneto)}</dd></div>
    </dl>
    ${peak ? `<footer>${icon("flag-3")}<div>Sommet le plus gravi sur 7 jours<strong>${escape(peak)}</strong></div></footer>` : ""}
  </section>`;
}

async function peakName(id) {
  if (!Number.isSafeInteger(id) || id <= 0) return;
  try {
    const response = await fetch("assets/massif-peaks.json", { signal: AbortSignal.timeout(3000) });
    if (response.ok) return (await response.json())[id];
  } catch { /* The other totals are still useful without this catalogue. */ }
}

// Keep the request independent of login and navigation. The old main is
// detached if a new screen has already replaced this one.
export async function mountMassif(main, enabled = analyticsEnabled) {
  if (!enabled || !main) return;
  main.classList.add("hm-with-massif");
  try {
    const { data, error } = await currentClient().rpc("analytics_massif");
    if (error || !main.isConnected) return;
    const html = massifMarkup(data, await peakName(data?.top_id));
    if (html && main.isConnected) main.insertAdjacentHTML("afterend", html);
  } catch { /* Optional, including when offline. */ }
}

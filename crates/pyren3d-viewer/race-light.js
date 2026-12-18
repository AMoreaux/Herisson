import { lampModes, lampLimits } from "./race-catalog.js";
import { remaining } from "./race-decisions.js";

export function lampControls({ dialog = false } = {}) {
  const tag = dialog ? "dialog" : "section";
  const panel = dialog ? 'id="tv-lamp" closedby="any"' : 'data-light tabindex="-1"';
  return `<${tag} class="tv-light" ${panel} aria-label="Frontale">
 <div class="tv-light-heading"><strong data-light-title aria-live="polite"></strong>
 ${dialog ? '<button type="button" data-close-light aria-label="Fermer">×</button>' : ""}</div>
 <div data-charge></div>
 <div class="tv-presets" role="group" aria-label="Puissance">${lampModes.map((label, i) => `<button data-race-act="lampMode" data-value="${i}" title="${lampLimits[i]}">${label}</button>`).join("")}</div>
 <button data-race-act="lamp"></button>
 <button data-race-act="swapBattery" hidden>Remplacer la batterie · 30 s</button>
 </${tag}>`;
}

export function updateLamp(q, s) {
  const light = s.headlamp;
  const low = light.percent <= 20 && !light.swappingS;
  const panel = q(".tv-light");
  panel.classList.toggle("is-low", low);
  q("[data-gear=lamp]")?.classList.toggle("is-low", low);
  let title = s.lamp ? "Frontale allumée" : "Frontale éteinte";
  if (light.swappingS) title = "Frontale";
  else if (!light.percent) title = "Frontale déchargée";
  const header = q("[data-light-title]");
  if (header.textContent !== title) header.textContent = title;
  q("[data-charge]").textContent = lampStatus(light);
  for (const b of panel.querySelectorAll("[data-race-act=lampMode]")) {
    b.setAttribute("aria-pressed", String(+b.dataset.value === light.mode));
    b.disabled = !light.percent || !!light.swappingS;
  }
  const toggle = q("[data-race-act=lamp]");
  toggle.disabled = !light.percent || !!light.swappingS;
  toggle.textContent = s.lamp ? "Éteindre" : "Allumer";
  q("[data-race-act=swapBattery]").hidden = !low || !light.spares;
}

export function lampStatus({ percent, remainingS, spares, swappingS, auto }) {
  if (swappingS) return "Remplacement en cours · " + swappingS + " s";
  const hours = Math.floor(remainingS / 3600);
  const minutes = Math.floor((remainingS % 3600) / 60);
  const time = remainingS < 60 ? remainingS + " s"
    : [hours && hours + " h", minutes && minutes + " min"].filter(Boolean).join(" ");
  const stock = spares ? spares + " rechange" + (spares > 1 ? "s" : "") : "Aucun rechange";
  const charge = percent ? percent + " % · " + time : "0 %";
  return charge + " · " + stock + (auto && spares ? " · Relais automatique à 0 %" : "");
}

export function lampRecap(events = []) {
  const rows = events.filter((e) => e.headlamp);
  if (!rows.length) return "";
  return `<h3>Ta frontale</h3>${rows.map(({ start, headlamp: h }) => {
    const swap = h.swapAt == null ? "" : " · Remplacement " + (h.automatic ? "automatique" : "manuel");
    const outage = h.emptyAt == null ? "" : " · Panne après " + remaining(h.emptyAt, 0);
    return `<p>Charge faible à ${(start.m / 1000).toFixed(2).replace(".", ",") + " km"}${outage}${swap}</p>`;
  }).join("")}`;
}

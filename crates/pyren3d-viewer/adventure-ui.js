import { esc } from "./course-ui.js";
import { ADVENTURE_SPEED } from "./adventure-time.js";

export { ADVENTURE_SPEED };

const numbers = new Map();
export function num(n, d = 0) {
  if (!numbers.has(d)) numbers.set(d, new Intl.NumberFormat("fr-FR", { maximumFractionDigits: d }));
  return numbers.get(d).format(Number(n || 0));
}

export { setText } from "./live-panel.js";
export const drops = (n) => num(n) + " goutte" + (n === 1 ? "" : "s");
export const metres = (n) => (n >= 1000 ? num(n / 1000, 2) + " km" : num(n) + " m");
export function iceDistance(gate) {
  if (!gate?.crossingM && !gate?.iceDoneM) return "";
  const parts = [];
  if (gate.iceSurface) {
    const where = gate.firstIceM > 0 ? " à " + metres(gate.firstIceM) : "";
    parts.push("Surface estimée" + where + " · " + gate.iceSurface);
  }
  if (gate.iceDoneM) parts.push(metres(gate.iceDoneM) + " déjà parcourus sur ce glacier");
  if (gate.crossingM) parts.push(metres(gate.crossingM) + " sur les emprises de glace à venir");
  if (gate.longestIceM && (gate.iceDoneM || gate.longestIceM !== gate.crossingM))
    parts.push("Plus longue traversée continue · " + metres(gate.longestIceM));
  return note(parts.join(". ") + ".");
}

export const clock = (s) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60]
    .slice(s >= 3600 ? 0 : 1)
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
export function restTime(minutes, seconds = minutes * 60 / ADVENTURE_SPEED) {
  const planned = minutes < 60 ? minutes + " min" : minutes / 60 + " h";
  const real = Math.round(seconds / 60);
  const duration = [real >= 60 && Math.floor(real / 60) + " h", real % 60 && real % 60 + " min"];
  return planned + " · ≈ " + duration.filter(Boolean).join(" ") + " en temps réel";
}
export const canWake = rest => rest?.kind === "sleep" || rest?.kind === "nap";
export const restHint = "Tu peux fermer le jeu pendant le repos. Si tu te réveilles plus tôt, tu gardes la récupération acquise et l’étape continue.";
export const gearTime = (label, seconds) => (label || "Équipement") + " · " + clock(Math.ceil(seconds / ADVENTURE_SPEED));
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
// Native disabled buttons cannot receive focus or touch events. Keep the
// explanation reachable without giving the wrapper an action of its own.
export function unavailable(controls, reason, label) {
  if (!reason) return controls;
  return `<span class="av-unavailable" tabindex="0" role="group" aria-label="${esc(label)}" aria-description="${esc(reason)}">${controls}<span role="tooltip" popover="manual">${esc(reason)}</span></span>`;
}

export function actionButton(key, label, id, extra, reason) {
  if (!reason) return button(key, label, id, extra);
  return unavailable(button(key, label, id, (extra ? extra + " " : "") + "disabled"), reason, label);
}

export function lampError(pack, lamp, mode) {
  if (mode && lamp.chargePct === 0) return "Remplace la batterie.";
  const reason = pack.handErrors?.light || lamp.handError || (lamp.accessible === false && "Libère une main.");
  if (!reason) return "";
  if (pack.handActivity) return "Il faut une main libre. " + reason;
  if (pack.items.some(i => i.qty !== 0 && i.kind === "poles" && i.slot === "hand"))
    return "Tes mains sont prises. Range tes bâtons.";
  return "Tes deux mains sont prises. " + reason;
}

// Show hints above scrollable lists and dialogs, including near screen edges.
export function installActionHints(dialog) {
  let tip;
  function hide() {
    if (tip?.matches(":popover-open")) tip.hidePopover();
    tip = null;
  }
  function show(event) {
    const target = event.target.closest(".av-unavailable");
    if (!target || target === tip?.parentElement) return;
    hide();
    tip = target.querySelector('[role="tooltip"]');
    tip.showPopover();
    const { left, top, bottom, width } = target.getBoundingClientRect();
    const x = left + (width - tip.offsetWidth) / 2;
    const y = top - tip.offsetHeight - 8;
    tip.style.left = Math.max(8, Math.min(x, innerWidth - tip.offsetWidth - 8)) + "px";
    tip.style.top = (y >= 8 ? y : bottom + 8) + "px";
  }
  dialog.addEventListener("pointerover", e => { if (e.pointerType === "mouse") show(e); });
  dialog.addEventListener("pointerout", e => { if (e.pointerType === "mouse" && tip?.parentElement === e.target) hide(); });
  dialog.addEventListener("focusin", show);
  dialog.addEventListener("focusout", hide);
  dialog.addEventListener("click", show);
  dialog.addEventListener("scroll", hide, true);
  dialog.addEventListener("close", hide);
  dialog.addEventListener("keydown", event => {
    if (event.key === "Escape" && tip) {
      event.preventDefault();
      hide();
    }
  });
}

export const main = (key, label, id, reason) => actionButton(key, label, id, reason ? "" : 'class="av-primary"', reason);
export const actions = (...a) => '<div class="av-actions">' + a.join("") + "</div>";
export const head = (k, v) => "<div><small>" + esc(k) + "</small><b>" + esc(v) + "</b></div>";
export const row = (k, v, tone = "") =>
  '<div class="av-line"><span>' + esc(k) + "</span><b" + (tone ? ' class="' + esc(tone) + '"' : "") + ">" + esc(v) + "</b></div>";
export const note = (t) => '<p class="av-note">' + esc(t) + "</p>";

// Keep the native picker mounted while the selected page changes. Long
// titles wrap over it, including on narrow screens with large text.
export function reader(label, entries) {
  if (!entries.length) return "";
  const first = esc(entries[0].title);
  return `<div class="av-reader">
    ${entries.length === 1 ? `<b>${first}</b>` : `<div class="av-reader-choice">
      <select class="rh-compact" data-reader aria-label="${esc(label)}">
        ${entries.map(({ id, title }) => `<option value="${esc(String(id))}">${esc(title)}</option>`).join("")}
      </select>
      <span class="rh-choice-value" aria-hidden="true">${first}</span>
    </div>`}
    ${entries.map(({ html }, i) => `<section${i ? " hidden" : ""}>${html}</section>`).join("")}
  </div>`;
}

export function selectReading(select) {
  const page = select.selectedIndex;
  if (page < 0) return;
  select.nextElementSibling.textContent = select.options[page].textContent;
  select.closest(".av-reader").querySelectorAll(":scope > section").forEach((section, i) => {
    section.hidden = i !== page;
  });
}

export const drop =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C11 4 5 11 5 15a7 7 0 0 0 14 0c0-4-6-11-7-13Z" fill="#6bd3fc"/><path d="M8 15q0 3 3 3" fill="none" stroke="white" stroke-width="1.5" stroke-linecap="round"/></svg>';

export const date = (t) =>
  new Date(t * 1000).toLocaleDateString("fr-FR", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export function accessText(p) {
  if (!p) return "";
  const rule = p.closed
    ? "Fermé dans le jeu · orage ou fortes rafales"
    : p.minimum > 1
      ? "Cordée obligatoire · " + p.minimum + " pers. minimum"
      : p.approaches === 0
        ? "Approche non étudiée"
        : p.level;
  return [rule, p.passage, p.surface].filter(Boolean).join(" · ");
}

export function conditionsSource(p, compact = false) {
  if (!p?.reference) return "";
  const when = p.weatherAt
    ? " · " +
      new Date(p.weatherAt * 1000).toLocaleString("fr-FR", {
        timeZone: "Europe/Madrid",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const state =
    {
      live: "Météo du massif",
      adventure: "Climat du jeu",
      cached: "Ancienne météo · estimation",
      missing: p.weatherAt
        ? "Météo indisponible · dernière estimation conservée"
        : "Météo indisponible · estimation saisonnière",
      scenario: "Météo du secteur",
    }[p.weatherState] || "Conditions estimées";
  if (compact) return note(state + when);
  return note(
    state +
      when +
      ". Contours OSM archivés le " +
      date(Date.parse(p.reference) / 1000) +
      ". Date de relevé inconnue.",
  );
}

const refugeArt = new Map([
  ["refuge:way/220270171", "renclusa"],
  ["refuge:way/390374444", "llauset"],
  ["refuge:way/1190012180", "venasque"],
  ["refuge:way/326817179", "portillon"],
  ["refuge:way/188469292", "artiga"],
  ["refuge:way/850069362", "besurta"],
  ["refuge:way/374407667", "coronas"],
  ["refuge:way/188485906", "molieres"],
  ["refuge:way/390798950", "lliterola"],
  ["refuge:way/192747802", "santa-ana"],
  ["refuge:way/701745128", "ardones"],
  ["refuge:way/569386142", "anglios"],
  ["refuge:way/983797423", "pomero"],
  ["refuge:way/390281738", "cap-vall"],
  ["refuge:way/63820853", "hospice"],
  ["refuge:node/11190742937", "maupas"],
]);

export function questArt(kind, siteId) {
  const fallback = ["refuge", "col", "lac", "isard", "ours", "marmotte", "gypaete", "vautour", "mouton", "vache", "dplus1500"].includes(kind) ? kind : "sommet";
  const id = refugeArt.get(siteId) ?? fallback;
  return `<svg aria-hidden="true" viewBox="0 0 80 68"><use href="assets/refuge-quests.svg#${id}"/></svg>`;
}

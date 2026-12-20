import { sheetGrip, sheetStep } from "./mobile.js";

const massifTime = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Madrid",
  hour: "2-digit",
  minute: "2-digit",
});

export function adventureClock(scene, daylightS) {
  const hour = massifTime.format(scene * 1000);
  if (!Number.isFinite(daylightS)) return { hour, light: "Soleil indisponible" };
  if (daylightS <= 0) return { hour, light: "Il fait nuit" };
  const minutes = Math.floor(daylightS / 60);
  const remaining = minutes >= 60
    ? Math.floor(minutes / 60) + " h " + String(minutes % 60).padStart(2, "0")
    : (minutes || "< 1") + " min";
  return { hour, light: "Coucher dans " + remaining };
}

// The walker keeps the free navigation controls and reads the same committed
// effort as a race. The full breakdown is available under "Effort réel".
export const adventureVitals = `
  <dl id="rh-adventure" aria-label="Marche en aventure">
    <div><dt>Distance</dt><dd id="rh-adv-distance"></dd></div>
    <div><dt title="Dénivelé positif">D+</dt><dd id="rh-adv-ascent"></dd></div>
    <div><dt title="Fréquence cardiaque">FC</dt><dd id="rh-adv-hr"></dd></div>
    <div title="Le niveau le plus élevé des six fatigues. Ouvre Effort réel pour voir laquelle domine."><dt>Fatigue</dt><dd id="rh-adv-fatigue"></dd></div>
  </dl>`;

// Display bands only. The refuge keeper recommends resting above 0.6.
export function fatigueLevel(value) {
  if (value > 0.85) return { label: "Extrême", color: "#ff9098" };
  if (value > 0.6) return { label: "Forte", color: "#ffad78" };
  if (value > 0.35) return { label: "Modérée", color: "#ffcd81" };
  if (value >= 0.005) return { label: "Faible", color: "#72d7ca" };
  return { label: "Nulle", color: "#72d7ca" };
}

export function paintAdventure(s, { set, read, num }) {
  set("rh-adv-distance", read("rh-distance"));
  set("rh-adv-ascent", read("rh-climb"));
  set("rh-adv-hr", num(s.hr) + " bpm");
  const level = fatigueLevel(Math.max(...Object.values(s.fatigue)));
  set("rh-adv-fatigue", level.label).style.color = level.color;
  set("rh-current-pace", s.paused ? "En pause" : read("rh-velocity"));
}

export const adventureHelp = `
  <dl class="help-list help-adventure">
    <dt>Heure du massif</dt><dd>Le soleil et la météo suivent l’heure réelle, même en pause. La durée simulée se trouve dans Mesures.</dd>
    <dt>Clic sur le terrain</dt><dd>Rejoindre un point à pied. Un autre clic remplace la destination.</dd>
    <dt>ZQSD ou flèches</dt><dd>Marcher en manuel et interrompre le guidage.</dd>
    <dt>Échap</dt><dd>Arrêter le trajet GPS.</dd>
    <dt>Espace</dt><dd>Mettre l’aventure en pause ou reprendre.</dd>
    <dt>J / K</dt><dd>Baisser ou augmenter l’intensité d’un point.</dd>
    <dt>État</dt><dd>Suivre les jauges de course. Sélectionne une jauge pour voir son évolution et ses effets.</dd>
    <dt>3 · 4</dt><dd>Boire une gorgée ou manger une portion. Remplis tes flasques près d’une source ou au refuge.</dd>
    <dt>Effort réel</dt><dd>Voir comment le terrain et les six fatigues influencent ton effort.</dd>
    <dt>I</dt><dd>Activer ou couper le suivi des sentiers.</dd>
    <dt>C · M</dt><dd>Changer de caméra ou basculer entre carte et terrain.</dd>
    <dt>Maj + N</dt><dd>Ouvrir ou fermer le carnet naturaliste.</dd>
  </dl>`;

// A tap toggles the last open view. A long swipe crosses both stops.
export function adventureStep(step, dy, restoreDrawer) {
  if (!dy) return step ? 0 : restoreDrawer ? 2 : 1;
  if (Math.abs(dy) >= 120) return dy > 0 ? 2 : 0;
  return sheetStep(step, dy);
}

// Keep the current drawer as the source of truth, including changes made
// with État, Mesures or Escape. Folding never sends a simulation command.
export function adventureSheet(sheet, content, viewport, icon, drawer, panel) {
  const grip = document.createElement("button");
  grip.id = "rh-grip";
  grip.type = "button";
  grip.setAttribute("aria-controls", content.id);
  grip.title = "Glisser pour ajuster le panneau ou toucher pour le replier et le rouvrir";
  grip.innerHTML = `<span>${icon("trail")}<b id="rh-mini-distance"></b></span>
    <span>${icon("heart")}<b id="rh-mini-hr"></b></span>
    <b id="rh-mini-speed"></b>${icon("arrow")}`;
  sheet.prepend(grip);
  let restore = "";
  function fold(closed) {
    content.hidden = closed;
    grip.setAttribute("aria-expanded", String(!closed));
    if (closed) grip.setAttribute("aria-describedby", "rh-mini-distance rh-mini-hr rh-mini-speed");
    else grip.removeAttribute("aria-describedby");
    grip.setAttribute("aria-label", closed ? "Afficher les jauges et les actions" : "Replier les jauges et les actions");
    viewport.toggleAttribute("data-sheet", !closed);
  }
  sheetGrip(grip, dy => {
    const current = drawer();
    const open = current === "state" || current === "stats";
    const step = content.hidden ? 0 : open ? 2 : 1;
    const next = adventureStep(step, dy, restore);
    if (step === next) return;
    const top = sheet.getBoundingClientRect().top;
    if (step > 0) restore = open ? current : "";
    fold(next === 0);
    panel(next === 2 ? restore || "state" : "");
    content.scrollTop = 0;
    sheet.style.translate = "";
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const offset = top - sheet.getBoundingClientRect().top;
      sheet.animate([{ translate: "0 " + offset + "px" }, { translate: "none" }], {
        duration: 180, easing: "ease-out",
      });
    }
  }, dy => {
    sheet.style.translate = dy ? "0 " + Math.max(-18, Math.min(-dy, sheet.offsetHeight - grip.offsetHeight)) + "px" : "";
  });
  return active => {
    grip.hidden = !active;
    restore = "";
    content.hidden = false;
    sheet.style.translate = "";
    if (active) fold(false);
  };
}

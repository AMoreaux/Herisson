import { formReading } from "./race-vitals.js";
import { sheetGrip, sheetStep } from "./mobile.js";
import { tentOverlay } from "./tent-view.js";
import { dreamOverlay } from "./dream.js";
import { stories } from "./parentheses.js";
import { clock } from "./adventure-ui.js";

const eveningLabels = {
  installation: ["Installer le bivouac", "Installation du bivouac", "Fin du montage"],
  dinner: ["Le dîner au bivouac", "Dîner au bivouac", "Fin de la cuisson"],
  bedtime: ["Sous les étoiles", "Coucher au bivouac", "Avant le réveil"],
};

// One modal across the cut from the dream to the real campsite. Leaving
// the dream keeps sleep running. Leaving the sunrise reveals the report.
export function mountCampDream(back, pause, cook, changeView) {
  const dialog = document.createElement("dialog");
  dialog.id = "camp-dream";
  dialog.setAttribute("aria-labelledby", "camp-dream-title");
  dialog.innerHTML = `<div>
    <p id="camp-dream-title"></p>
    <section aria-label="Rêve au bivouac">
      <time aria-label="Avant le réveil"></time>
      <button autofocus aria-keyshortcuts="Space">Pause</button>
      <button data-tent hidden>Sous la toile</button>
      <button data-coffee hidden>Préparer le petit déjeuner<small></small></button>
      <button aria-keyshortcuts="Escape">Retour au bivouac</button>
    </section>
  </div>`;
  document.body.append(dialog);
  const [toggle, view, coffee, leave] = dialog.querySelectorAll("button");
  const time = dialog.querySelector("time");
  let overlay, hide, paused, phase;
  function reveal() {
    clearTimeout(hide);
    dialog.classList.remove("quiet");
    if (!paused) hide = setTimeout(() => dialog.classList.add("quiet"), coffee.hidden ? 3800 : 8000);
  }
  for (const type of ["pointermove", "pointerdown", "focusin"]) dialog.addEventListener(type, reveal);
  toggle.onclick = pause;
  view.onclick = () => {
    changeView(phase !== "tent");
    toggle.focus({ preventScroll: true });
  };
  coffee.onclick = () => {
    try {
      cook();
      toggle.focus({ preventScroll: true });
    } catch (error) {
      dialog.querySelector("p").textContent = error.message;
      reveal();
    }
  };
  leave.onclick = () => back(phase === "departure");
  dialog.oncancel = e => { e.preventDefault(); leave.click(); };
  return {
    key(e) {
      if (!dialog.open) return false;
      reveal();
      e.stopImmediatePropagation();
      if (e.code === "Space" && e.target !== leave && e.target !== coffee && e.target !== view) {
        e.preventDefault();
        if (!e.repeat) pause();
      }
      return true;
    },
    update(journal) {
      const dream = journal?.dream;
      const wake = journal?.wake;
      const departure = journal?.departure;
      const evening = journal?.evening;
      const dinner = evening?.kind === "dinner";
      const bedtime = evening?.kind === "bedtime";
      const tent = journal?.tent;
      view.hidden = tent ? !tent.canDream : !dream;
      const next = tent ? "tent" : evening?.kind ?? (departure ? "departure" : wake?.coffee ? "coffee" : wake ? "wake" : dream?.id);
      coffee.hidden = !!tent || wake?.breakfastG == null;
      if (!coffee.hidden) coffee.querySelector("small").textContent =
        `1 ration Café et tartines · ${wake.breakfastG} g de gaz · 1 allumage`;
      if (next !== phase) {
        phase = next;
        view.textContent = tent ? "Rêver" : "Sous la toile";
        clearTimeout(hide);
        overlay?.stop();
        overlay = null;
        dialog.querySelector("canvas")?.remove();
        if (!phase) return dialog.close();
        const labels = eveningLabels[evening?.kind];
        dialog.querySelector("p").textContent = tent ? "Sous la toile" : labels ? labels[0] :
          departure ? "Reprendre le chemin" : wake?.coffee ? "Le café chauffe" :
          wake ? "Le jour se lève" : stories.find(s => s.id === phase).title;
        dialog.querySelector("section").setAttribute("aria-label", tent ? "Vue depuis le duvet" : labels ? labels[1] :
          departure ? "Départ du bivouac" :
          wake ? "Réveil au bivouac" : "Rêve au bivouac");
        leave.textContent = evening && !bedtime ? "Vue libre" : departure ? "Passer" : wake ? "Voir le bilan" : "Retour au bivouac";
        time.hidden = !!departure || (!!wake && !wake.coffee);
        time.setAttribute("aria-label", labels ? labels[2] : wake ? "Avant le petit déjeuner" : "Avant le réveil");
        if (tent) overlay = tentOverlay(dialog);
        else if (!wake && !departure && !evening) overlay = dreamOverlay(dialog, phase);
        paused = null;
        if (!dialog.open) dialog.showModal();
      }
      if (!phase) return;
      const scene = tent ?? evening ?? departure ?? wake ?? dream;
      if (paused !== scene.paused) {
        paused = scene.paused;
        toggle.textContent = paused ? "Reprendre" : "Pause";
        reveal();
      }
      if (tent) {
        time.hidden = !!wake;
        if (!wake) time.textContent = clock(Math.ceil(journal.rest.remaining));
        leave.textContent = wake ? "Voir le bilan" : "Retour au bivouac";
        dialog.style.setProperty("--night", wake ? Math.max(0, 1 + wake.outside / .65) : 0);
        overlay.sync(tent);
        return;
      }
      if (evening) {
        const remaining = bedtime ? journal.rest.remaining :
          ((dinner ? journal.camp?.cooking?.remaining : journal.camp?.remaining) ?? 0) / 3.25;
        time.hidden = !remaining;
        time.textContent = clock(Math.ceil(remaining));
        dialog.style.setProperty("--night", Math.max(0, 1 - (evening.end - evening.linger) / 0.75));
        return;
      }
      if (departure) {
        dialog.style.setProperty("--night", Math.max(0, 1 - departure.remaining / 0.65));
        return;
      }
      if (wake?.coffee) {
        const remaining = (journal.camp?.cooking?.remaining ?? 0) / 3.25;
        time.textContent = clock(Math.ceil(remaining));
        dialog.style.setProperty("--night", Math.max(0, 1 - remaining));
        return;
      }
      if (wake) {
        const cut = wake.emerging ? Math.max(0, 1 - Math.abs(wake.outside - 7.75) / .48) : 0;
        dialog.style.setProperty("--night", Math.max(cut, 1 - Math.abs(wake.outside) / .9, 1 - (1 - wake.progress) * 32));
        return;
      }
      const remaining = journal.rest.remaining;
      time.textContent = clock(Math.ceil(remaining));
      dialog.style.setProperty("--night", Math.max(0, 1 - dream.remaining / 1.2));
      overlay.sync(dream);
    },
  };
}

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
    <div id="rh-form">
      <dt>Forme <span id="rh-form-trend" aria-hidden="true"></span></dt>
      <dd><button type="button" id="rh-form-button" aria-haspopup="dialog" aria-controls="rh-form-detail">
        <span class="rh-form-bar" aria-hidden="true"><i></i></span>
      </button></dd>
    </div>
  </dl>`;

export function mountForm(root) {
  const button = root.querySelector("#rh-form-button");
  const arrow = root.querySelector("#rh-form-trend");
  const fill = button.querySelector("i");
  const dialog = document.createElement("dialog");
  dialog.id = "rh-form-detail";
  dialog.className = "gauge-detail";
  dialog.setAttribute("aria-labelledby", "rh-form-title");
  dialog.setAttribute("closedby", "any");
  dialog.innerHTML = `<header><h2 id="rh-form-title">Forme</h2><button type="button" aria-label="Fermer">×</button></header>
    <strong></strong><div data-facts></div><p data-advice></p>
    <p>Quand la jauge est pleine, tu es en forme. Quand elle est vide, tu es à bout. Comme la fraîcheur, elle suit ta réserve la plus basse parmi le cardio, les jambes, les bras et le mental.</p>`;
  root.append(dialog);
  dialog.querySelector("button").onclick = () => dialog.close();
  for (const key of ["keydown", "keyup"]) dialog.addEventListener(key, e => e.stopPropagation());
  button.onclick = () => dialog.showModal();
  let last;
  return vitals => {
    const form = formReading(vitals);
    const description = [form.label, form.trend, form.sources].filter(Boolean).join(" · ");
    const key = form.value + description;
    if (key === last) return;
    last = key;
    const color = `hsl(${Math.min(1, form.value / 850) * 157} 70% 66%)`;
    button.style.color = color;
    fill.style.width = form.value / 10 + "%";
    arrow.textContent = form.arrow;
    button.title = "Forme · " + description + ". Pleine = en forme, vide = à bout.";
    button.setAttribute("aria-label", button.title);
    const level = dialog.querySelector("strong");
    level.textContent = form.label;
    level.style.color = color;
    dialog.querySelector("[data-facts]").textContent = [form.trend, form.sources && "Réserve la plus basse · " + form.sources].filter(Boolean).join("\n");
    dialog.querySelector("[data-advice]").textContent = form.advice;
  };
}

export { fatigueLevel } from "./race-vitals.js";

export function slopePercent(s) {
  if (s.swimming || !Number.isFinite(s.slope)) return "";
  const percent = Math.sign(s.slope) * Math.round(Math.abs(s.slope) * 100);
  return (percent > 0 ? "+" : "") + percent + " %";
}

export function paintAdventure(s, { set, read, num }) {
  set("rh-adv-distance", read("rh-distance"));
  set("rh-adv-ascent", read("rh-climb"));
  set("rh-adv-hr", num(s.hr) + " bpm");
  const speed = s.paused ? "En pause" : read("rh-velocity");
  set("rh-current-pace", [speed, slopePercent(s)].filter(Boolean).join(" · "));
}

// A visual pause only. Movement, hazards and the three-minute safety pause
// remain authoritative in the engine, regardless of pointer activity.
export function panoramaReady(s) {
  const j = s?.journal;
  return !!(s?.adventure && j && ["chase", "orbit", "drone", "eyes"].includes(s.camera)
    && !s.paused && !s.seated && !s.swimming && !s.fork && s.velocity === 0 && s.walkRemaining == null
    && !s.quick?.busy && !j.campPreview && !j.busy && !j.rest && !j.wake && !j.room && !j.sight && !j.waiting
    && !j.distress && !j.incident && !j.effect && !j.camp?.cooking && !(j.camp?.remaining > 0)
    && !j.cold?.blanket && !j.cold?.alert && !j.cold?.danger
    && (j.lampPct == null || j.lampPct > 20));
}

export function adventurePanorama(viewport) {
  let since = null;
  let camera = "";
  const wake = event => {
    if (since == null) return;
    since = null;
    if (!viewport.hasAttribute("data-panorama")) return;
    viewport.removeAttribute("data-panorama");
    // A first tap reveals the controls without sending the walker to the tap.
    if (event?.type === "pointerdown" && event.target === viewport) {
      event.stopPropagation();
      event.preventDefault();
    }
  };
  for (const type of ["pointermove", "pointerdown", "pointerup", "keydown", "wheel", "focusin", "blur"])
    window.addEventListener(type, wake, true);
  document.addEventListener("visibilitychange", wake);

  return (state, blocked) => {
    if (!panoramaReady(state) || blocked || document.hidden || document.querySelector(
      "dialog[open], :is(:popover-open), #credits-box[open], #race-hud :focus-visible, #av-quick :focus-visible, " +
      "#viewport:active, #help:not([hidden]), #fiche:not([hidden]), #trail-card:not([hidden]), " +
      "#reglages-drawer:not([hidden]), #rh-readings:not([hidden]) .is-strained, " +
      "#refuge-card:not([hidden]), #track-card:not([hidden]), #rh-view-list:not([hidden]), #rh-limit:not([hidden])"
    )) {
      wake();
      return;
    }
    if (camera !== state.camera) wake();
    camera = state.camera;
    const now = performance.now();
    since ??= now;
    const delay = state.ridge ? 900 : 6000;
    viewport.toggleAttribute("data-panorama", now - since >= delay);
  };
}

export const adventureHelp = `
  <dl class="help-list help-adventure">
    <dt>S’asseoir</dt><dd>Dehors, sur la terre ferme, assieds-toi et glisse pour regarder autour de toi. Touche le paysage pour retrouver les commandes. Se relever ou Échap rétablit la vue et reprend le trajet GPS.</dd>
    <dt>Regarder le paysage</dt><dd>En 3D, reste immobile six secondes. Bouge la souris, touche l’écran ou utilise le clavier pour retrouver les commandes. Le temps continue de passer.</dd>
    <dt>Heure du massif</dt><dd>Une journée dure 4 h réelles et une année environ 61 jours. Les saisons et la météo du jeu évoluent même en pause. Le délai avant la nuit est en temps réel.</dd>
    <dt>Carte 3D</dt><dd>Touche une zone déjà parcourue pour y aller, sans limite de distance.</dd>
    <dt>Clic sur le terrain</dt><dd>Avancer à vue par étapes de 80 m. Avec le GPS de randonnée, le clic calcule un itinéraire.</dd>
    <dt>ZQSD ou flèches</dt><dd>Marcher en manuel et interrompre le guidage.</dd>
    <dt>Refuge gardé</dt><dd>Suis la flèche orange de la boussole jusqu’à la porte puis sélectionne Entrer au refuge pour accéder aux services.</dd>
    <dt>Échap</dt><dd>Interrompre le guidage ou sortir du refuge.</dd>
    <dt>Espace</dt><dd>Mettre l’aventure en pause ou reprendre.</dd>
    <dt>J / K</dt><dd>Baisser ou augmenter l’intensité d’un point.</dd>
    <dt>État</dt><dd>Suivre les jauges de course. Sélectionne une jauge pour voir son évolution et ses effets.</dd>
    <dt>3 · 4</dt><dd>Boire une gorgée ou manger une portion. Remplis tes flasques près d’une source ou au refuge.</dd>
    <dt>Effort réel</dt><dd>Voir comment le terrain et les six fatigues influencent ton effort.</dd>
    <dt>I</dt><dd>Activer ou couper le suivi des sentiers.</dd>
    <dt>C</dt><dd>Changer de caméra.</dd>
    <dt>M · Boussole</dt><dd>Passe de la vue trail à la carte 3D et inversement. La montre GPS permet de suivre tes traces et d’afficher une mini-carte.</dd>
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
    <span id="rh-map-state">État</span>
    <b id="rh-mini-speed" title="Vitesse et pente"></b>${icon("arrow")}`;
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
  // The terrain and the map share gauges, but not the drawer position.
  let saved;
  function measure() {
    if (!saved) return;
    const h = viewport.clientHeight;
    if (!h) return;
    // offsetTop excludes the temporary slide transform during opening and closing.
    const bottom = sheet.offsetTop - viewport.getBoundingClientRect().top;
    const top = Math.min(120, h * 0.19, bottom * 0.6);
    viewport.dataset.mapWindow = [top / h, Math.max(top, bottom - 12) / h].join(",");
  }
  const observer = new ResizeObserver(measure);
  function map(active) {
    if (active === !!saved) return;
    if (active) {
      const current = drawer();
      saved = {
        closed: content.hidden, restore, scroll: content.scrollTop,
        drawer: ["state", "stats"].includes(current) ? current : "",
      };
      restore = "state";
      if (current !== "state" || content.hidden) {
        panel();
        fold(true);
      }
      observer.observe(sheet);
      observer.observe(viewport);
      measure();
    } else {
      observer.disconnect();
      delete viewport.dataset.mapWindow;
      restore = saved.restore;
      fold(saved.closed);
      panel(saved.drawer);
      content.scrollTop = saved.scroll;
      saved = undefined;
    }
  }
  function reset(active) {
    observer.disconnect();
    delete viewport.dataset.mapWindow;
    saved = undefined;
    grip.hidden = !active;
    restore = "";
    content.hidden = false;
    sheet.style.translate = "";
    if (active) fold(false);
  }
  return { reset, map };
}

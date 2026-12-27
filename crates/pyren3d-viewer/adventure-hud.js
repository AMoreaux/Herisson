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

// The engine reports daylight and travel times in real seconds (climate::RATE = 6).
export function massifHour(scene, realSeconds = 0) {
  return massifTime.format((scene + realSeconds * 6) * 1000);
}

export function adventureClock(scene, daylightS, sunrise) {
  const hour = massifHour(scene);
  if (!Number.isFinite(daylightS)) return { hour, light: "Soleil indisponible" };
  if (daylightS <= 0) {
    return { hour, light: Number.isFinite(sunrise) ? "Lever à " + massifHour(sunrise) : "Il fait nuit" };
  }
  return { hour, light: "Coucher à " + massifHour(scene, daylightS) };
}

export { fatigueLevel } from "./race-vitals.js";

export function slopePercent(s) {
  if (s.swimming) return "";
  if (!Number.isFinite(s.slope)) {
    const grade = String(s.metrics?.paceOrSlope ?? "").trim();
    return /^[+-]?\d+(?:[.,]\d+)?\s*%$/.test(grade) ? grade : "";
  }
  const percent = Math.sign(s.slope) * Math.round(Math.abs(s.slope) * 100);
  return (percent > 0 ? "+" : "") + percent + " %";
}

export function paintAdventure(s, { set, read, num, mobile }) {
  if (mobile) {
    const recording = s.journal?.recording;
    set("rh-mini-recording", recording ? recording.paused ? "Sortie en pause" : "Sortie en cours" : "");
    set("rh-mini-distance", read(recording === null ? "rh-alt" : "rh-distance"));
    set("rh-mini-hr", num(s.hr) + " bpm");
  }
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
      "#av-tutorial[data-mode=playing], #av-tutorial[data-mode=welcome], dialog[open], :is(:popover-open), #credits-box[open], #race-hud :focus-visible, #av-quick :focus-visible, " +
      "#rh-navigation > .rh-fold[aria-expanded=true] ~ #rh-stats-info :is(#av-expedition, #party-actions):not([hidden]), " +
      "#rh-sheet-body:not([hidden]) #rh-field:not([data-inactive]) :is(#av-expedition, #party-actions):not([hidden]), " +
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
    <dt>Regarder le paysage</dt><dd>En 3D, reste immobile six secondes. Bouge la souris, touche l’écran ou utilise le clavier pour retrouver les commandes. Le temps continue de passer.</dd>
    <dt>Heure du massif</dt><dd>Une journée dure 4 h réelles et une année environ 61 jours. Les saisons et la météo du jeu évoluent même en pause. Le délai avant la nuit est en temps réel.</dd>
    <dt>Carte 3D</dt><dd>Un voile bleu clair indique les zones aperçues de loin. Touche une zone déjà parcourue pour y retourner, sans limite de distance.</dd>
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

// Folding the sheet never sends a simulation command.
export function adventureSheet(sheet, content, viewport, icon, drawer, panel) {
  const grip = document.createElement("button");
  grip.id = "rh-grip";
  // Pointerup already moves the sheet. A synthetic click at the old position
  // could activate the history button underneath, especially with reduced motion.
  grip.ontouchend = event => event.preventDefault();
  grip.type = "button";
  grip.setAttribute("aria-controls", content.id);
  grip.title = "Glisser pour ajuster le panneau ou toucher pour le replier et le rouvrir";
  grip.innerHTML = `<span><i id="rh-mini-recording" hidden></i>${icon("trail")}<b id="rh-mini-distance"></b></span>
    <span>${icon("heart")}<b id="rh-mini-hr"></b></span>
    <time id="rh-trip-time" hidden></time><span id="rh-map-state">État</span>
    <b id="rh-mini-speed" title="Vitesse et pente"></b>${icon("arrow")}`;
  sheet.prepend(grip);
  let restore = "";
  function fold(closed) {
    content.hidden = closed;
    grip.setAttribute("aria-expanded", String(!closed));
    if (closed) grip.setAttribute("aria-describedby", "rh-mini-recording rh-mini-distance rh-mini-hr rh-mini-speed");
    else grip.removeAttribute("aria-describedby");
    grip.setAttribute("aria-label", closed ? "Afficher les jauges et les actions" : "Replier les jauges et les actions");
    viewport.toggleAttribute("data-sheet", !closed);
  }
  sheetGrip(grip, dy => {
    const gauges = content.querySelector(".rh-stats:not([data-inactive])");
    const open = gauges && !content.hasAttribute("data-compact");
    const step = content.hidden ? 0 : open ? 2 : 1;
    const next = adventureStep(step, dy, restore);
    if (step === next) return;
    const top = sheet.getBoundingClientRect().top;
    if (step > 0) restore = open ? "state" : "";
    if (gauges && next) {
      content.removeAttribute("data-minimal");
      content.toggleAttribute("data-compact", next === 1);
    }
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
  return { reset, map, fold };
}

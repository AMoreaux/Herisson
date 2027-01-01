import { gameText } from "./language.js";
import { refreshPanel } from "./live-panel.js";
import { assetUrl } from "./public-assets.js";
import { illustratedRunner } from "./adventure-outfit.js";
import { bindBatterySaver } from "./mobile.js";
import { characterGear, characterNav, characterProgress } from "./adventure-character.js";
import { skillAction } from "./adventure-skills.js";
import { refreshFeats, toggleFavorite } from "./adventure-feats.js";
import { mountParaglider } from "./adventure-paraglider.js";
import { showReturnFlight } from "./adventure-flight.js";
import { formReading } from "./race-vitals.js";
import { mountTutorial } from "./adventure-tutorial.js";
import { arrange, lampReading, updateEquipment } from "./adventure-equipment.js";
import { mountStorage } from "./adventure-storage.js";
import { canAdd, packChoices, packSequence, sequenceEditor } from "./adventure-sequence.js";
import { climbingTrial, currentLayout, departureOutfit, kitConfirmation, kitPlacement, nearbyPitch, refillPlan } from "./adventure-inventory.js";
import { cancelChoice, confirmImpact, modalChoice } from "./adventure-alerts.js";
import { wallSurface } from "./climbing/grip.js";
import { inventoryDrag } from "./adventure-drag.js";
import { exploration } from "./adventure-exploration.js";
import { mountFeed, nextGoals, trailEvents } from "./adventure-feed.js";
import { fieldAdvice } from "./adventure-guide.js";
import { adventureProgress, analyticsEnabled } from "./analytics.js";
import { adventureRoute, loadSport } from "./home.js";
import { adventurePauseLocked, adventureStatus, saveAndLeaveAdventure } from "./adventure-sync.js";
import { orderButton, refreshReadings, serviceView, sleepLabel } from "./adventure-services.js";
import { condition, previewNext, refreshForecast, stayPlan } from "./adventure-night.js";
import { refreshWardrobe } from "./adventure-wardrobe.js";
import { navigation } from "./adventure-navigation.js";
import { fallbackMap } from "./adventure-fallback.js";
import { refugeRoom } from "./adventure-room.js";
import { ADVENTURE_SPEED, button, canWake, gearTime, drop, installActionHints, lanternTime, selectReading, setText } from "./adventure-ui.js";
import { esc } from "./course.js";
import { ascentAtRisk, ascentLeft, expeditionCard, expeditionProgress, groupBriefing, objectiveImpact, previewOffers, sleepImpact, trackedExpedition, traverseStages } from "./adventure-expeditions.js";
import {
  activityLabel, activityProfile, activityStats, activitySummary, adviceCard, renderBook, journalHighlights, journalMission, summitChoices, chapters, milestones,
  routePreview, suggestChallenge,
  metres,
  num,
  drops,
  names,
  clock,
  slotNames,
  comparison,
  searchPlaces,
} from "./adventure-carnet.js";

const command = (op, extra = {}) => {
  const response = JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "adventure", op, ...extra })));
  if (response.error) throw new Error(response.error);
  if (response.journey?.guide) {
    for (const item of response.pack?.shop ?? []) {
      if (item.price > 0) {
        item.sponsored = true;
        item.price = 0;
      }
    }
  }
  return response;
};
export { command as adventureCommand };

// The game can hold the ordinary pitch between moves. Only the simulation
// advances position, checks gear and records effort, incidents and rewards.
export function prairieAvailable(s) {
  const j = s?.journal, r = j?.rock;
  return !!(s?.adventure && !s.paused && !s.fall && j?.size === 1 && !j.waiting &&
    !j.incident && !j.distress && !j.busy && !j.rest && !j.camp && !j.room &&
    r?.id === "prairie" && !r.closure && r.action === "rest" && r.section === 0 &&
    j.entryEquipped && !r.manual);
}

export function prairieSession(mount, send = command) {
  send("rock", { rock: "climb", manual: true });
  let active = true, dispose;
  function exit(status) {
    if (!active) return;
    active = false;
    try { send("manual-pitch", { exit: status }); }
    catch { /* The pitch or the Aventure session already ended. */ }
  }
  function interrupt() {
    exit("interrupt");
    dispose?.();
  }
  try {
    dispose = mount({
      adventure: true,
      onProgress(fraction) {
        if (!active || !Number.isFinite(fraction)) return;
        try { send("manual-pitch", { fraction }); }
        catch { interrupt(); }
      },
      onExit: exit,
    });
  } catch (error) {
    exit("interrupt");
    throw error;
  }
  return s => {
    const j = s?.journal, r = j?.rock;
    if (active && (!s?.adventure || s.paused || s.fall || j?.size !== 1 || j.waiting ||
      j.incident || j.distress || j.busy || j.rest || j.camp || j.room ||
      !r?.manual || r.id !== "prairie" || r.closure ||
      !(r.action === "climb" || (r.action === "rest" && r.section === 0)))) interrupt();
    return active;
  };
}

const heading = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"];
const book =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4a2 2 0 0 1 2-2h12v17H7a2 2 0 0 0 0 4h12M5 4v17m3-8 3-5 2 3 1-1 2 3H8Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';

export function mapPlace(place, route, enter = false) {
  const kinds = { rock: "Voie fictive · Départ", ferrata: "Via ferrata · Départ", refuge: place.guarded ? "Refuge gardé" : "Refuge", sommet: "Sommet", lac: "Lac", col: "Col", eau: "Point d’eau", bivouac: "Bivouac" };
  const details = [kinds[place.kind] || "Lieu visité"];
  if (place.alt != null) details.push((place.estimated ? "≈ " : "") + num(place.alt) + " m");
  const metrics = enter ? ["Sur place"] : route
    ? [metres(route.metres), "D+ " + num(route.up) + " m", "≈ " + clock(route.seconds)]
    : [metres(place.distance) + " à vol d’oiseau"];
  const info = '<button class="av-pin-close" aria-label="Fermer">×</button><small>' + esc(details.join(" · ")) +
    '</small><h2 id="av-place-title">' + esc(place.name) + '</h2><strong>' + esc(metrics.join(" · ")) +
    '</strong>';
  if (place.referenceOnly && !enter) return info + "<p>Repère non visité. Passe sur place pour débloquer le retour depuis la carte.</p>";
  const services = place.ice
    ? `Cascade fictive · ${Number(place.total)} longueurs. En hiver, le gel doit atteindre le pied de la voie. Vérifie le kit Glace raide dans ton sac. Retour en désescalade uniquement.`
    : place.school
    ? `Initiation · ${Number(place.total)} longueur${place.total === 1 ? "" : "s"} · Corde de ${Number(place.rope)} m dans le jeu. Kit gratuit auprès du gardien.`
    : place.kind === "rock"
    ? `${Number(place.total)} longueurs · Corde de ${Number(place.rope)} m minimum dans le jeu. Vérifie le kit Voie équipée dans ton sac. Rejoins le pied à vue. Arrêt à chaque relais.`
    : place.kind === "ferrata"
    ? "Dans le jeu, équipe le casque et le baudrier, garde la longe de via ferrata dans le sac et libère tes mains. Rejoins le départ à pied pour grimper."
    : place.kind === "eau" ? (place.potable ? "Eau potable dans le jeu" : "Eau non garantie") : place.guarded ? ["Eau", place.meal && "Repas", "Repos"].filter(Boolean).join(" · ") : "";
  const warning = route?.access?.firstBlock?.reason || route?.access?.reason;
  return info + (services ? "<p>" + services + "</p>" : "") +
    (warning ? '<p role="status">' + esc(warning) + '</p>' : "") +
    '<button class="av-pin-go">' + (enter ? "Entrer au refuge" : warning ? "Approcher" : "Rejoindre") + '</button>';
}

export function wallPlan(plan, gps) {
  if (!Number.isFinite(plan?.length)) return "";
  const time = plan.seconds > 0 ? " · ≈ " + clock(Math.ceil(plan.seconds / ADVENTURE_SPEED)) : "";
  const gear = plan.schoolKit ? (plan.equipped ? "Kit réservé sur place" : "Kit réservé · Libère tes deux mains")
    : plan.school && !plan.equipped ? "Réserve le kit gratuit au refuge ou prépare ton matériel personnel."
    : plan.equipped ? "Matériel prêt" : "Vérifie ton équipement et tes mains";
  return "<p>Paroi seule, hors pauses et imprévus · " + metres(plan.length) + " · D+ " + num(plan.gain) + " m" + time +
    "</p><p>" + gear + (plan.closure ? " · " + esc(plan.closure) : "") + "</p>" +
    (gps ? '<div class="av-wall-path"><button data-path="approach">Approche GPS</button><button data-path="bypass">Contourner</button></div><p role="status" hidden></p>' : "");
}

export function mapPlayer(peer) {
  const heading = '<button class="av-pin-close" aria-label="Fermer">×</button><small>Joueur · ' +
    esc(metres(peer.distance)) + ' à vol d’oiseau</small><h2 id="av-place-title" translate="no">' +
    esc(peer.name) + '</h2>';
  if (Number.isFinite(peer.altitude))
    return heading + '<p>Parapente à ' + Math.round(peer.altitude) + ' m d’altitude. Tu pourras le rejoindre après son atterrissage.</p>';
  return heading + '<p role="status">Le trajet s’adapte à ses déplacements. À moins de 30 m, tu le suis automatiquement.</p>' +
    '<button class="av-pin-go">Rejoindre</button>';
}

function placeIcon(kind) {
  const shape = {
    player: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a8 5 0 0 1 16 0v2",
    refuge: "M3 11 12 3 21 11M5 10V21H19V10M10 21V14H14V21",
    sommet: "M2 20 12 3 22 20ZM8 10 11 12 14 10 16 11",
    lac: "M2 10 8 4 14 10 18 6 22 10M2 14Q5 12 9 14T16 14T22 14M2 19Q5 17 9 19T16 19T22 19",
    col: "M2 5 10 14H14L22 5M12 14V3M12 3H18L16 6H12",
  }[kind] || "M12 22S4 14 4 10A8 8 0 1 1 20 10Q20 14 12 22ZM15 10A3 3 0 1 1 9 10A3 3 0 1 1 15 10";
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  const path = document.createElementNS(ns, "path");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  path.setAttribute("d", shape);
  icon.append(path);
  return icon;
}

export function lampStatus(j) {
  if (j.lampPct == null) return "";
  if (!j.lampPct) return "Frontale vide";
  if (j.lampPct <= 20) return "Frontale faible · " + j.lampPct + " %";
  return j.lamp ? "Frontale · " + j.lampPct + " %" : "";
}

export function packStatus(j) {
  if (j.rest?.kind === "recovery") return "";
  const c = j.cold;
  const protection = c?.blanket ? "Couverture " + clock(Math.ceil(c.blanket / ADVENTURE_SPEED)) : "";
  const lantern = j.camp?.lantern;
  const lighting = lantern && "Lanterne · " + lanternTime(lantern.remaining);
  return [c?.alert && c.label, protection, lampStatus(j), lighting].filter(Boolean).join(" · ");
}

export function fieldGoal(s, book) {
  const j = s.journal;
  const quest = j.quest && j.objective?.id === j.quest ? j.objective.name : expeditionProgress(j);
  if (quest) return quest;
  if (book?.journey?.pendingReturn) return "Retour au refuge";
  if (s.walkRemaining > 0 && s.walkName && s.walkName !== "À vue") return s.walkName;
  if (book?.ambition && !book.ambition.done) return book.ambition.name;
  if (j.goal) return j.goal.name || "Premier refuge";
  const choice = suggestChallenge(book, j);
  if (choice && choice.id !== "km") return "Idée · " + choice.name;
  const next = nextGoals(j.lifetime ? {
    distanceM: j.lifetime[0], ascentM: j.lifetime[1], nextBadges: book?.journey?.nextBadges,
  } : book?.journey)[0];
  return next ? next.title + " · encore " + metres(next.remaining) + (next.axis ? " D+" : "") : "Choisir mon sommet";
}

export function nextStep(j, gps, walkName) {
  const canApproach = gps == null || walkName === "À vue";
  if (j.distress) return "Secours · " + clock(Math.ceil(j.distress.remaining));
  if (j.incident) return "Imprévu · " + j.incident.title;
  if (j.camp && j.rest?.kind === "nap") return "Sieste · " + clock(Math.ceil(j.rest.remaining));
  if (j.camp && j.rest?.kind === "sleep") return "Sommeil · " + clock(Math.ceil(j.rest.remaining));
  if (j.camp?.cooking) return "Cuisson · " + clock(Math.ceil(j.camp.cooking.remaining / ADVENTURE_SPEED));
  if (j.busy > 0) return gearTime(j.busyLabel, j.busy);
  if (j.camp) return j.camp.remaining > 0
    ? "Montage · " + clock(Math.ceil(j.camp.remaining / ADVENTURE_SPEED))
    : "Bivouac · " + j.camp.name;
  if (j.door && !j.busy && !j.rest) {
    if (j.door.ready) return "Entrer au refuge";
    if (canApproach) return "Vers la porte · " + metres(j.door.distance);
  }
  if (j.waiting) return "Cordée en attente";
  if (j.effect) return j.effect.title + " · " + clock(j.effect.remaining / ADVENTURE_SPEED);
  if (j.rest?.kind === "recovery" && j.rescueCause)
    return j.rescueCause[0].toUpperCase() + j.rescueCause.slice(1) + " · Récupération " + clock(Math.ceil(j.rest.remaining));
  if (j.rest)
    return (
      (j.rest.kind === "nap" ? "Sieste" : j.rest.kind === "sleep" ? "Sommeil" : "Récupération") +
      " · " +
      clock(Math.ceil(j.rest.remaining))
    );
  if (j.guarded) return "Refuge · Boutique";
  if (j.goal && canApproach)
    return "Rejoindre · " + (j.goal.name || "Hospice de France") + " · " + metres(j.goal.distance) + " " + heading[Math.round(j.goal.bearing / 45) % 8];
  return j.snow ? j.snow + " · " + j.technique : "";
}

// Blocked sectors can be inspected. Only the engine can authorise setup.
export function campPreviewPanel(row, sites) {
  const sectors = heading.map((label, index) => {
    const site = index === row.site ? row : sites.find(s => s.site === index);
    if (!site) return "";
    const title = esc(site.direction + (site.error ? " · " + site.error : ""));
    return button("camp-turn", label, String(index),
      'aria-label="' + title + '" title="' + title + '" aria-pressed="' + (index === row.site) +
      '" class="' + (site.error ? "blocked" : "open") + '"');
  }).join("");
  const wind = row.windKmh == null ? "Météo indisponible" :
    row.windKmh ? "Vent " + esc(row.windFrom) + " · " + num(row.windKmh) + " km/h" : "Vent calme";
  const detail = row.error ? esc(row.error) : "Pente " + num(row.slope) + " % · " + esc(row.ground);
  const verdict = row.error ? "Bloqué" : "Disponible";
  return '<header><span>Aperçu 3D · ' + esc(row.name) + '</span><strong>' + verdict + '</strong></header>' +
    '<div class="av-bearings" role="group" aria-label="Direction de l’abri">' + sectors + '</div>' +
    '<div class="av-survey" role="status"><div><b>' + esc(row.direction) + '</b> · ' + detail + '</div>' +
    '<div>Entrée ' + esc(row.entrance) + ' · ' + wind + '</div>' +
    (row.error ? "" : '<div>' + (row.wind ? esc(row.wind) + ' · ' : '') +
      'Récupération estimée <b>' + num(row.qualityPct) + ' %</b></div>') + '</div>' +
    '<footer>' + button("camp-cancel", "Annuler") +
    button("camp-confirm", "Monter · " + num(row.minutes) + " min de jeu", "", row.error ? "disabled" : "") +
    '</footer>';
}

export function consumablePreview(pack, item, count = 1) {
  const before = { g: pack.massG, room: pack.capacityMl - pack.usedMl };
  const after = { ...before };
  if (item.kind !== "meal" && item.defaultSlot !== "reserve") {
    after.g += count * item.deltaG;
    if (item.defaultSlot === "bag") after.room -= count * item.volumeMl;
  }
  return { before, after };
}

function finishOuting(load, command, notice, quest) {
  command("record", { id: "finish" });
  load("outings", "");
  notice(quest ? "Sortie enregistrée. L’expédition continue." : "Sortie enregistrée.");
}

export function mountActivity(load, command, notice, warning = () => "", shared = () => "") {
  const panel = document.createElement("section");
  panel.id = "av-activity";
  const icon = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  panel.innerHTML = `
    <div class="av-quest-panel" hidden>
      <button data-action="details" aria-controls="av-expedition">
        ${icon("M5 21V4q3-2 7 0t7 0v10q-3 2-7 0t-7 0")}<b>Expédition</b><span></span>${icon("m9 6 6 6-6 6")}
      </button>
      <button id="av-group-status" type="button" hidden></button>
      <div id="av-expedition" hidden></div>
    </div>
    <section class="av-recording" aria-label="Sortie">
      <div class="av-reading" hidden>
        <b></b><time></time>
        <svg class="rh-chart" viewBox="0 0 200 34" preserveAspectRatio="none" role="img" aria-label="Profil de la sortie"><polyline fill="none" stroke="currentColor" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>
        <output></output>
      </div>
      <div class="av-actions-row">
        <button data-action="start">${icon("M7 4l12 8-12 8Z")}Enregistrer ma sortie</button>
        <button data-action="pause" aria-label="Suspendre l’enregistrement">${icon("M8 5v14M16 5v14")}Pause</button>
        <button data-action="resume">${icon("M7 4l12 8-12 8Z")}Reprendre l’enregistrement</button>
        <button data-action="finish" aria-label="Terminer la sortie">${icon("M6 6h12v12H6z")}Terminer</button>
        <button data-action="outings" title="Historique des sorties" aria-label="Historique des sorties">${icon("M3 5v5h5M3 10a9 9 0 1 1 2 8M12 7v5l3 2")}</button>
      </div>
    </section>
    <small role="alert"></small>`;
  document.getElementById("rh-stats-info").prepend(panel);
  const buttons = Object.fromEntries([...panel.querySelectorAll("button")].map(b => [b.dataset.action, b]));
  const reading = panel.querySelector(".av-reading");
  const profile = reading.querySelector("polyline");
  const error = panel.querySelector("small");
  const objective = panel.querySelector(".av-quest-panel");
  const card = panel.querySelector("#av-expedition");
  const partners = panel.querySelector("#av-group-status");
  let quest, meter, abandonButtons, groupWarning;
  function showExpedition(html = "") {
    card.innerHTML = html ? `
      <button data-action="back" aria-label="Retour à l’activité">${icon("m15 6-6 6 6 6")}Activité</button>
      <strong></strong><div class="av-shared"></div>${html}` : "";
    card.hidden = !html;
    meter = card.querySelector("progress");
    abandonButtons = card.querySelectorAll('[data-action="abandon"], [data-action="confirm"]');
    if (html) card.querySelector("button").focus({ preventScroll: true });
  }
  function confirmAbandon(ask) {
    const [actions, confirmation] = card.querySelectorAll(".av-quest-actions");
    const reason = card.querySelector(".av-group-warning");
    groupWarning = ask ? warning() : "";
    const impact = ask && objectiveImpact(command("info", { view: "book" }), "", groupWarning);
    reason.textContent = impact ? impact.lines.join(" ") : "";
    reason.hidden = !reason.textContent;
    actions.hidden = ask;
    confirmation.hidden = !ask;
    (ask ? confirmation : actions).querySelector("button").focus({ preventScroll: true });
  }
  panel.onclick = event => {
    const action = event.target.closest("button")?.dataset.action;
    if (!action) return;
    event.stopPropagation();
    error.textContent = "";
    try {
      if (action === "back") {
        showExpedition();
        buttons.details.focus({ preventScroll: true });
        return;
      }
      if (action === "details") {
        if (!quest) return load("autonomy", "");
        const state = command("info", { view: "board" });
        if (state.journey.pin === quest) showExpedition(expeditionCard(state, command));
        return;
      }
      if (action === "more") {
        if (quest === "isard") return load("animals", "");
        if (quest === "dplus1500") return load("athlete", "");
        return load("board", "", false, "board", quest);
      }
      if (action === "abandon" || action === "cancel") return confirmAbandon(action === "abandon");
      if (action === "confirm") {
        if (groupWarning !== warning()) return confirmAbandon(true);
        command("pin", { id: "" });
        return showExpedition();
      }
      if (action === "outings") return load(action, "");
      if (action === "finish") return finishOuting(load, command, notice, quest);
      command("record", { id: action });
    } catch (e) {
      error.textContent = e.message;
    }
  };
  return function updateActivity(j) {
    if (quest !== j.quest) {
      if (!card.hidden) showExpedition();
      error.textContent = "";
    }
    quest = j.quest;
    const r = j.recording;
    const goal = expeditionProgress(j);
    const timer = document.getElementById("rh-trip-time");
    if (timer) {
      timer.hidden = !r;
      setText(timer, r ? (r.paused ? "Ⅱ " : "● ") + clock(r.seconds) : "");
    }
    if (!card.hidden) {
      setText(card.querySelector("strong"), j.objective?.id === quest
        ? j.objective.name + " · " + metres(j.objective.distance) + " à vol d’oiseau" : goal);
      setText(card.querySelector(".av-shared"), shared(quest));
      if (meter && meter.value !== Math.floor(j.climbed)) meter.value = Math.floor(j.climbed);
      const reason = j.incident ? "Règle l’imprévu avant d’abandonner." : j.rest ? "Attends la fin du repos pour abandonner." :
        j.busy ? "Attends la fin du geste pour abandonner." : "";
      const blocked = !!reason;
      const hold = card.querySelector(".av-hold");
      setText(hold, reason);
      hold.hidden = !blocked;
      for (const button of abandonButtons) {
        if (button.disabled !== blocked) button.disabled = blocked;
      }
    }
    buttons.details.toggleAttribute("hidden", !goal);
    objective.toggleAttribute("hidden", !goal && partners.hidden);
    objective.toggleAttribute("data-site", !!quest && j.objective?.id === quest);
    const target = j.objective?.id === quest && j.objective?.name;
    setText(buttons.details.querySelector("span"), target && (j.guidedQuest || j.suspendedQuest) ? target : goal);
    const focus = document.activeElement;
    const recordingControl = focus === buttons.start || focus === buttons.pause || focus === buttons.resume;
    buttons.start.toggleAttribute("hidden", !!r);
    buttons.pause.toggleAttribute("hidden", !r || r.paused);
    buttons.resume.toggleAttribute("hidden", !r?.paused);
    buttons.finish.toggleAttribute("hidden", !r);
    reading.toggleAttribute("hidden", !r);
    if (recordingControl && focus.hidden) {
      const next = !r ? buttons.start : r.paused ? buttons.resume : buttons.pause;
      next.focus({ preventScroll: true });
    }
    if (!r) return;
    reading.classList.toggle("av-paused", r.paused);
    setText(reading.querySelector("b"), r.paused ? "En pause" : "Enregistrement");
    setText(reading.querySelector("time"), clock(r.seconds));
    setText(reading.querySelector("output"), activityStats(r));
    const line = activityProfile(r.profile);
    if (profile.getAttribute("points") !== line) profile.setAttribute("points", line);
  };
}

export function returnBrief(s) {
  const j = s.journal;
  if (!j || j.room || j.camp || j.rest || j.incident || j.distress || j.dream || j.wake || j.departure || j.evening) return null;
  const walking = s.walkRemaining > 0;
  const dark = Number.isFinite(s.daylightS) && s.daylightS <= Math.max(1800, s.adventureEtaS || 0);
  const warning = j.cold?.alert ? j.cold.label : dark && j.lampPct <= 20 && lampStatus(j);
  const name = j.rock?.pitch ? j.rock.name : j.sacs?.active ? "Via ferrata de Sacs" :
    walking ? s.walkName || "Trajet en cours" : j.quest ? j.objective?.name : s.suspendedWalk;
  if (!name && !warning) return null;
  const night = dark && (s.daylightS <= 0 ? "Il fait nuit" : `Nuit dans ${Math.ceil(s.daylightS / 60)} min`);
  return ["Retour dans les Pyrénées", name || warning,
    [walking && metres(s.walkRemaining) + " à parcourir", night, name && warning].filter(Boolean).join(" · ")];
}

export function rockLabel(uphill) {
  if (typeof uphill !== "boolean") return "";
  return uphill ? "Escalade hors voie" : "Désescalade hors voie";
}

export function passageInfo(rock, cable, support, equipped, offRoute) {
  if (!rock && !cable && typeof offRoute === "boolean") {
    return { title: rockLabel(offRoute), detail: "Rocher · Mains occupées" };
  }
  if (!rock && !cable) return support ? { title: "Passage en appui", detail: "Équilibre · Mains occupées" } : null;
  const { pitch, section, total } = rock || cable;
  const up = rock ? rock.action === "climb" : cable.forward;
  const active = rock ? rock.action !== "rest" : cable.active;
  const kind = !rock ? "Via ferrata" : rock.action === "rappel" ? "Rappel" : rock.ice ? "Glace" : "Escalade";
  const title = active ? `${kind} · ${section}/${total}` : kind;
  const gear = !rock ? "Longe" : rock.schoolKit ? "Kit école" : rock.ice ? "Piolet et crampons" : "Corde";
  const anchor = up ? section : section - 1;
  const next = anchor === total ? "Sortie" : anchor === 0 ? "Pied" : rock ? "Relais " + anchor : "Ancrage " + anchor;
  const progress = pitch?.length > 0 ? 1 - pitch.left / pitch.length : 0;
  const fraction = active ? (up ? section - 1 + progress : section - progress) : (rock ? section : up ? 0 : total);
  const missing = equipped === false && !active;
  const warning = rock?.closure || (cable?.closed && "Orage ou vent fort") ||
    (missing && (rock?.schoolKit ? "Libère tes deux mains" : "Vérifie ton équipement"));
  const distance = pitch ? `${next} à ${Math.ceil(pitch.left)} m` : "";
  const kit = active ? gear : !rock ? "Casque, baudrier et longe" : !rock.schoolKit && !rock.ice ? `Corde de ${rock.rope} m min.` : gear;
  return { title, checkPack: missing && !rock?.closure && !cable?.closed, detail: warning || [distance, kit].filter(Boolean).join(" · "), warning: !!warning,
    percent: total > 0 ? Math.round(100 * fraction / total) : null };
}

function showPassage(bar, goal, info, actionable) {
  if (!bar) return;
  if (info && actionable) {
    if (goal.parentNode !== bar) bar.append(goal);
  } else if (goal.parentNode === bar) document.getElementById("rh-destination").prepend(goal);
  bar.toggleAttribute("hidden", !info);
  if (!info) return;
  bar.toggleAttribute("data-warning", !!info.warning);
  const [title, detail, progress] = bar.firstElementChild.children;
  setText(title, info.title);
  setText(detail, info.detail);
  progress.toggleAttribute("hidden", info.percent == null);
  if (info.percent != null && progress.value !== info.percent) progress.value = info.percent;
}

// Only an explicit menu request may reopen the dialog during the same pause.
export function idleNotice(dialog, resume, blocked = () => false) {
  let paused = false;
  let pending = false;
  dialog.querySelector("button").addEventListener("click", () => {
    if (!paused || pending) return;
    pending = true;
    resume();
  });
  return (s, locked = false, reopen = false) => {
    const next = !!(s?.adventure && (s.idlePaused || (s.paused && s.journal)));
    if (locked && dialog.open) dialog.close();
    if (s?.journal?.saveError) pending = false;
    if (paused === next && !(reopen && paused && !pending && !dialog.open)) return;
    paused = next;
    pending = false;
    if (paused) {
      if (locked || blocked()) return;
      const brief = returnBrief(s);
      const reason = dialog.querySelector("#av-idle-reason");
      const recording = s.journal?.recording;
      const context = recording ? "Sortie · " + metres(recording.meters) + " · " + clock(recording.seconds)
        : brief?.slice(1).filter(Boolean).join(" · ");
      reason.textContent = [s.idlePaused && "Pause automatique après 3 minutes d’inactivité.",
        context || "La météo et l’heure du massif continuent d’évoluer."].filter(Boolean).join(" ");
      dialog.showModal();
    }
    else if (dialog.open) dialog.close();
  };
}

export function adventureDesk(stopWalk, showControls, offer, refresh) {
  const idleDialog = document.createElement("dialog");
  idleDialog.id = "av-idle";
  idleDialog.setAttribute("aria-labelledby", "av-idle-title");
  idleDialog.setAttribute("aria-describedby", "av-idle-reason");
  idleDialog.innerHTML = `
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zm8 0h4v16h-4z"/></svg>
    <h2 id="av-idle-title">Aventure en pause</h2>
    <p id="av-idle-reason"></p>
    <label><input type="checkbox" data-battery-choice>
      <span>Économie de batterie<small>30 images/s maximum, 10 à l’arrêt.</small></span>
    </label>
    <button type="button" autofocus><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4l13 8-13 8z"/></svg>Reprendre</button>
    <button type="button" data-pause="wake" data-av="wake" hidden>Se réveiller</button>
    <button type="button" data-pause="save">Sauvegarder et quitter</button>
    <small role="status"></small>
    <div role="alert"></div>
    <button type="button" data-pause="finish" hidden>Terminer la sortie</button>
    <button type="button" data-pause="reduce">Voir le terrain en pause</button>`;
  document.body.append(idleDialog);
  bindBatterySaver(idleDialog);
  const pauseError = idleDialog.querySelector("[role=alert]");
  const finish = idleDialog.querySelector("[data-pause=finish]");
  const wake = idleDialog.querySelector("[data-pause=wake]");
  wake.onclick = action;
  const pauseStatus = idleDialog.querySelector("[role=status]");
  const updateIdle = idleNotice(idleDialog, () => {
    if (!adventurePauseLocked()) document.getElementById("rh-pause").click();
  },
    () => document.hidden || document.querySelector("dialog[open]"));
  const pauseMenu = document.getElementById("av-pause-menu");
  function showPauseMenu() {
    const available = live?.adventure && live.journal && (live.paused || live.idlePaused) &&
      !adventurePauseLocked() && !idleDialog.open;
    pauseMenu?.toggleAttribute("hidden", !available);
    return available;
  }
  pauseMenu?.addEventListener("click", () => {
    updateIdle(live, adventurePauseLocked(), true);
    showPauseMenu();
  });
  idleDialog.addEventListener("close", () => {
    if (showPauseMenu()) pauseMenu?.focus({ preventScroll: true });
  });
  idleDialog.addEventListener("keydown", event => event.stopPropagation());
  idleDialog.querySelector("[data-pause=reduce]").onclick = () => idleDialog.close();
  idleDialog.querySelector("[data-pause=save]").onclick = () => {
    try {
      saveAndLeaveAdventure();
      idleDialog.close();
    } catch (error) {
      pauseStatus.textContent = "";
      pauseError.textContent = error.message + " La partie reste ouverte.";
    }
  };
  finish.onclick = () => {
    if (adventurePauseLocked() || !live?.journal?.recording ||
        !window.confirm(gameText("Terminer l’enregistrement de cette sortie ? Ton aventure continue."))) return;
    try {
      finishOuting(load, command, notice, live.journal.quest);
      idleDialog.close();
    } catch (error) {
      pauseError.textContent = error.message;
    }
  };
  const controls = document.createElement("section");
  controls.id = "av-quick";
  controls.hidden = true;
  controls.setAttribute("aria-label", "Aventure");
  controls.innerHTML =
    `<div class="av-shortcuts">
      <button data-av="character" type="button" aria-label="Personnage" title="Personnage">
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="7" r="5"/><path d="M2 22v-2q0-6 10-6t10 6v2Z"/></svg>
      </button><button data-av="book" type="button">` +
    book +
    "Carnet <span>" +
    drop +
    '<b>0</b></span></button><button type="button" data-av="rescue" title="Secours" aria-label="Secours">SOS</button></div><button type="button" id="av-goal" class="av-goal" data-av="suggest" hidden><span></span><small hidden>Expéditions au refuge</small></button>';
  const dialog = document.createElement("dialog");
  dialog.id = "av-dialog";
  installActionHints(dialog);
  dialog.className = "av-dialog";
  dialog.setAttribute("aria-labelledby", "av-heading");
  dialog.innerHTML =
    `<header><button type="button" data-av="back" aria-label="Retour au carnet">‹</button><h2 id="av-heading"></h2>${characterNav()}<strong title="Gouttes">` +
    drop +
    `<b id="av-balance"></b></strong><button type="button" aria-label="Fermer" data-av="close">×</button></header>
    <div class="av-scroll" tabindex="-1"></div>
    <button data-av="resume" class="av-primary" hidden>Pause automatique · Reprendre</button>
    <p class="av-notice" role="status" hidden></p>
    <footer><button type="button" data-av="sync" id="adventure-sync">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 18H6a5 5 0 0 1-.7-9.95A7 7 0 0 1 19 10a4 4 0 0 1-1 8h-1M12 20V10m-4 4 4-4 4 4"/></svg>
      <span id="adventure-status">Enregistré sur cet appareil</span> ›</button></footer>`;
  const party = document.createElement("section");
  party.id = "adventure-party";
  party.hidden = true;
  const optics = document.createElement("div");
  optics.id = "av-optics";
  optics.hidden = true;
  optics.innerHTML =
    '<button data-av="observe">Identifier</button><button data-av="sight">Ranger</button><span role="status"></span>';
  const marker = document.createElement("div");
  marker.id = "av-reticle";
  marker.hidden = true;
  const gap = document.createElement("span");
  gap.className = "av-gap";
  const pack = document.createElement("button");
  pack.type = "button";
  pack.dataset.av = "pack";
  pack.hidden = true;
  controls.append(pack, gap);
  const wing = document.createElement("button");
  wing.dataset.av = "paraglider";
  wing.type = "button";
  wing.textContent = "Parapente";
  wing.hidden = true;
  controls.append(wing);
  const direction = document.createElement("div");
  direction.id = "av-direction";
  direction.hidden = true;
  direction.innerHTML = '<button type="button" data-av="field-goal"><small>Objectif<em></em></small><strong></strong></button>' +
    '<button type="button" data-av="field-action" hidden></button>';
  const [objectiveButton, suggestionButton] = direction.children;
  controls.append(direction);
  let objectiveInfo;
  function updateDirection(s) {
    const j = s.journal, guide = tutorial.progress();
    const show = !dialog.open && !j.room && !j.rest && !j.sight && !j.incident && !j.distress && !j.camp &&
      !j.campPreview && !j.rock && !j.sacs && !j.evening && !j.wake && !j.departure && !s.idlePaused &&
      s.camera !== "map" && !["playing", "welcome", "choice"].includes(guide.mode);
    direction.toggleAttribute("hidden", !show);
    if (!show) return;
    // The full journal is only needed at a checkpoint, never on every HUD frame.
    if (!objectiveInfo || objectiveInfo.status?.rev !== j.rev || objectiveInfo.status?.trip !== j.trip) {
      try { objectiveInfo = flat.book() || command("info", { view: "book" }); }
      catch { objectiveInfo = null; }
    }
    const label = fieldGoal(s, objectiveInfo);
    setText(objectiveButton.querySelector("small").firstChild, j.quest === "dplus1500" ? "Objectif · avant de dormir" : "Objectif");
    setText(objectiveButton.querySelector("strong"), label);
    const title = "Voir les objectifs · " + label;
    if (objectiveButton.title !== title) objectiveButton.title = title;
    const suggestion = guide.tips && fieldAdvice(s, objectiveInfo);
    setText(objectiveButton.querySelector("em"), suggestion ? " · " + suggestion.title : "");
    suggestionButton.toggleAttribute("hidden", !suggestion);
    if (suggestion) {
      const [id, action] = suggestion.actions[0];
      if (suggestionButton.dataset.id !== id) suggestionButton.dataset.id = id;
      if (suggestionButton.title !== suggestion.detail) suggestionButton.title = suggestion.detail;
      setText(suggestionButton, suggestion.title + " · " + action);
    }
  }
  let partyUI;
  const paraglider = mountParaglider((op, data) => {
    if (data.command === "launch" && partyUI?.partyRequestPending())
      throw Error("Vérification du groupe en cours. Réessaie dans un instant.");
    return command(op, data);
  });
  const progress = analyticsEnabled ? adventureProgress : null;
  const feed = mountFeed(controls, progress);
  const sequence = packSequence(command, name => feed.announce({ kind: "context", name }), refresh);
  const stopSequence = document.createElement("button");
  stopSequence.type = "button";
  stopSequence.dataset.av = "sequence-stop";
  stopSequence.hidden = true;
  controls.append(stopSequence);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) sequence.stop("Suite interrompue.");
  });
  const onTrail = trailEvents(feed.announce, progress, () => tutorial.trailContext());
  const passage = document.getElementById("rh-passage");
  let returning = false;
  window.addEventListener("adventure-joined", e => {
    cancelChoice();
    onTrail(null);
    objectiveInfo = null;
    returning = !e.detail.created;
  });
  const warning = () => partyUI?.abandonWarning() || "";
  const updateActivity = mountActivity(load, command, notice, warning, id => partyUI?.sharedObjective(id) || "");
  let sleepingSkills, sleepForm;
  let nightPlan, morning;
  const placement = document.createElement("section");
  placement.id = "av-placement";
  placement.hidden = true;
  placement.setAttribute("aria-label", "Aperçu de l’emplacement du bivouac");
  document.body.append(controls, dialog, optics, marker, placement);
  let group, syncParty;
  function enableGroup() {
    group = import("./adventure-party.js")
      .then((m) => {
        m.installParty(command, compass, {
          stopWalk,
          alert: title => feed.announce({ kind: "context", name: title + " · Volet Activité" }),
          briefing: id => groupBriefing(command("info", { view: "board" }), id, command),
          pack: (id, detailed) => {
            if (detailed) {
              load("board", "", false, "board", id);
              selectQuest(id, command("info", { view: "reserve" }).pack);
            } else load("pack", "");
            dialog.addEventListener("close", () => {
              if (live?.journal?.room && !dialog.open) m.showGroup();
            }, { once: true });
          },
          guide: id => travel(id),
        });
        partyUI = m;
        syncParty = m.updateParty;
        syncParty(live);
        return m;
      })
      .catch(() => {
        group = null;
        notice("Cordées momentanément indisponibles.");
      });
  }
  const at = (s) => dialog.querySelector(s),
    content = at(".av-scroll"),
    resume = at('[data-av="resume"]'),
    goal = controls.querySelector(".av-goal");
  let live = null,
    state,
    page = "book",
    remote = "",
    questOrder = "ready",
    gear = {},
    sections = {},
    serial = 0,
    timer,
    lastIncident,
    lastReport;
  function notice(text) {
    clearTimeout(timer);
    at(".av-notice").textContent = text;
    at(".av-notice").hidden = !text;
    if (text) timer = setTimeout(() => notice(""), 4700);
  }
  let thumbnails, storageBindings;
  function showProducts() {
    thumbnails?.disconnect();
    const canvases = content.querySelectorAll("canvas[data-product]");
    if (!canvases.length) return;
    const pack = gear.stock || state.pack;
    const catalogue = gear.stock || page === "feats" || page === "shop" || page === "kitchen" || gear.section === "reserve";
    const rows = catalogue ? [...pack.items, ...pack.shop] : pack.items;
    const items = new Map(rows.map(item => [item.id, item]));
    import("./adventure-avatar.js").then(({ thumbnail }) => {
      if (!dialog.open || !canvases[0].isConnected) return;
      // Only draw nearby cards, once each, including after a filter change.
      thumbnails = new IntersectionObserver((entries, observer) => {
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting || !target.isConnected) continue;
          observer.unobserve(target);
          thumbnail(target, items.get(target.dataset.product));
        }
      }, { root: content, rootMargin: "200px" });
      for (const canvas of canvases) thumbnails.observe(canvas);
    });
  }
  const trail = [];
  let itineraryTrip, draftStages = [];
  const stageRequest = () => draftStages.map(({ id, stay, options }) => {
    if (stay) return { id, night: "refuge", stay };
    return options ? { id, night: "camp", options } : id;
  });
  function stageDraft(info, suggested, editing = false) {
    const plan = info.stages;
    const { ids, completed, comparisons } = plan.saved.plan;
    const nights = comparisons?.map(c => c?.refuge ? c.stay?.night ?? { service: "sleep", hours: 8 } : null);
    const camps = comparisons?.map(c => c?.campBudget?.options);
    const key = JSON.stringify([info.trip, ids, completed, nights, camps]);
    if (itineraryTrip !== key) {
      draftStages = [];
      itineraryTrip = key;
      editing = false;
    }
    plan.editing = editing;
    if (ids.length && !editing) {
      draftStages = ids.slice(completed).map((id, i) => ({ id, stay: nights?.[completed + i], options: camps?.[completed + i] }));
    } else {
      const available = (id, index) => plan.places.find(p => p.id === id && (index || !p.here && id !== ids[completed - 1]));
      if (!ids.length && suggested && available(suggested, 0) && suggested !== draftStages[0]?.id) draftStages = [{ id: suggested }];
      if (!draftStages.length) draftStages = [{ id: info.journey.pin || "" }];
      draftStages = draftStages.map(({ id, stay, options }, i) => {
        const site = available(id, i);
        if (!site || draftStages[i - 1]?.id === id) return { id: "" };
        if (i + 1 === draftStages.length) return { id };
        return { id, stay: site.guarded ? stay : null, options };
      });
    }
    plan.ids = draftStages.map(stage => stage.id);
    plan.stays = draftStages.map(stage => stage.stay);
    plan.camps = draftStages.map(stage => stage.options);
  }
  function editStages(index, field = "stage") {
    stageDraft(state, null, true);
    delete state.stages.result;
    const selector = '[data-' + field + '="' + index + '"]';
    paint(true, selector);
    at(selector)?.scrollIntoView({ block: "nearest" });
  }
  const questPage = () => page === "advice" || page === "board";
  const singleColumn = () => window.matchMedia("(max-width: 760px)").matches;
  const hasList = () => page === "board" && state.here?.guarded && gear.quest && singleColumn();
  let originPage = "";
  let fromRoom = false;
  const backToRoom = () => state.status.room && !originPage &&
    (questPage() || serviceView(page) || (fromRoom && ["pack", "shop", "map"].includes(page)));
  const readings = new Map();
  let swipe;
  content.addEventListener("touchstart", e => {
    swipe = Object.hasOwn(chapters, page) && !e.target.closest(".av-entries") && e.touches.length === 1 ? e.touches[0] : null;
  }, { passive: true });
  content.addEventListener("touchend", e => {
    const start = swipe;
    swipe = null;
    if (!start || !dialog.open) return;
    const dx = e.changedTouches[0].clientX - start.clientX;
    const dy = e.changedTouches[0].clientY - start.clientY;
    if (Math.abs(dx) < Math.max(55, 1.6 * Math.abs(dy))) return;
    const pages = Object.keys(chapters);
    const next = pages[pages.indexOf(page) - Math.sign(dx)];
    if (next) load(next, "");
  }, { passive: true });
  function load(view = page, id = remote, keep = false, section = view, quest = "", selection) {
    // The map and equipment can open either from the room or from the journal.
    // Keep that origin when returning from a subpage such as the route conditions.
    const journalRoot = Object.hasOwn(chapters, view) || view === "character";
    if (!dialog.open || journalRoot) {
      fromRoom = !journalRoot && !!live?.journal?.room;
      originPage = "";
    } else if (view === originPage) originPage = "";
    const editing = keep && state?.stages?.editing;
    const chest = view === "pack" && (keep ? gear.section : section) === "reserve";
    const source = { guide: "book", outings: "passport", collections: "records", character: "book", feats: "shop", wardrobe: "pack" };
    const previousTarget = page === "rescue" && view === "report" ? trackedExpedition(state) : "";
    state = command("info", { view: chest ? "reserve" : source[view] || view, id });
    if (state.status.room && (!nightPlan || nightPlan.avatar !== state.avatar?.id || nightPlan.room !== state.status.room))
      nightPlan = stayPlan(state.avatar?.id, state.status.room);
    if (previousTarget && !state.journey.pin) state.interruptedObjective = previousTarget;
    state.dailyRoute = adventureRoute;
    if (view === "passport") {
      state.discovery = id;
      if (id && !keep) readings.delete(view);
    }
    if (view === "guide" || view === "incident") state.tutorial = tutorial.progress();
    if (state.status.distress) {
      // The SOS panel replaces the open page without closing its parent dialog.
      cancelChoice();
      view = "rescue";
      trail.length = 0;
    }
    if (["incident", "book", "report"].includes(view) || !state.here?.guarded) trail.length = 0;
    const guide = tutorial.progress();
    const backFromGains = dialog.open && page === "rewards" && view === "feats" && !selection;
    const firstKm = !keep && view === "feats" && state.journey.achievements?.includes("1 km") &&
      (section === "first-km" || (!selection && !backFromGains && guide.mode === "playing" && guide.step === 9));
    if (!keep) {
      sections = {};
      const medals = view === "rewards" || backFromGains ? { completed: gear.completed, feat: gear.feat }
        : view === "feats" ? { feat: firstKm ? "1 km" : selection } : {};
      if (firstKm) section = "first-km";
      const sleepHours = (dialog.open && serviceView(view) && serviceView(page) ? gear.sleepHours : undefined)
        ?? nightPlan?.hours;
      if (view === "advice" && !quest && state.status.room) quest = nightPlan?.id || "";
      gear = { section, quest, ...medals, sleepHours };
      if (view === "athlete" && selection) gear.discipline = selection;
    }
    if (view === "autonomy" && state.stages) stageDraft(state, !keep && trail.at(-1)?.target, editing);
    page = view;
    remote = id;
    if (serviceView(page)) gear.minute = Math.floor((live?.scene || 0) / 60);
    if (state.status.room && ["dorm", "kitchen", "report"].includes(page)) {
      gear.vitals = live?.vitals;
      gear.morning = morning;
      gear.nextTrip = previewNext(nightPlan?.id || state.journey.pin, command);
    }
    if (questPage()) {
      state.canPropose = partyUI?.canPropose();
      state.preparingGoal = partyUI?.preparingGoal();
      gear.order = questOrder;
      gear.trips = previewOffers(state, command);
      if (gear.stock) gear.stock = state.status.room && state.here?.guarded &&
        gear.trips.some(t => t.site.id === gear.quest) ? command("info", { view: "reserve" }).pack : null;
      if (gear.quest && !gear.trips.some(item => item.site.id === gear.quest) &&
          !state.traverses?.some(t => t.id === gear.quest) && !["isard", "dplus1500"].includes(gear.quest)) gear.quest = "";
    }
    paint(keep);
    if (view === "feats" && (firstKm || selection)) feed.dismissReward();
    if (firstKm) {
      at('.av-achievements [data-first-km] [data-av=loot][aria-pressed="true"]')?.focus();
    }
  }
  // Keep this breakpoint in sync with .av-workbench in adventure.css.
  const compactShop = window.matchMedia("(max-width: 800px), (max-height: 510px)");
  compactShop.addEventListener("change", () => {
    if (dialog.open && page === "shop") paint(true);
  });
  function closeTrial() {
    if (at("[data-trial-result]:not([hidden])")) {
      try { command("climb-trial", { id: "close" }); } catch { /* Session already closed. */ }
    }
  }
  function updateAdvice() {
    const suggestion = at(".av-route-advice");
    if (!suggestion) return;
    const html = adviceCard(state, live);
    if (suggestion.dataset.last !== html) {
      refreshPanel(suggestion, html);
      suggestion.dataset.last = html;
    }
  }
  function paint(keep, focus, change) {
    closeTrial();
    resetInventoryDrag();
    const y = keep ? content.scrollTop : 0;
    const questScroll = keep && questPage() ? [...content.querySelectorAll(".av-quests > div")].map(panel => panel.scrollTop) : [];
    if (keep && at(".av-list")?.clientHeight) gear.scroll = at(".av-list").scrollTop;
    const detailTop = keep && !focus && change !== "filter" ? at(".av-info")?.scrollTop : 0;
    const active = keep ? document.activeElement : null;
    const field = active?.dataset?.field;
    const caret = active?.selectionStart;
    const draft = keep && at("#av-config")?.value;
    const isGear = page === "pack" || page === "shop";
    dialog.toggleAttribute("data-gear", isGear);
    dialog.toggleAttribute("data-quests", questPage());
    dialog.toggleAttribute("data-service", serviceView(page));
    const token = ++serial;
    const fieldPack = page === "pack" && !state.here?.guarded;
    const roster = page === "character" || page === "athlete" || page === "feats" || (isGear && !state.store);
    if (roster) dialog.dataset.roster = page;
    else delete dialog.dataset.roster;
    for (const tab of dialog.querySelectorAll(".av-roster button")) {
      if (tab.dataset.id === (isGear ? "pack" : page)) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
    const inBook = Object.hasOwn(chapters, page);
    at("#av-heading").textContent = inBook ? "Carnet" : isGear && !state.store ? "Équipement" :
      page === "map" && live?.map2d ? "Carte 2D" : names[page] || "Carnet";
    dialog.toggleAttribute("data-book", inBook);
    const emergency = !!state.status.distress;
    at("[data-av=back]").hidden = emergency || inBook || page === "character" || page === "incident";
    at("[data-av=close]").hidden = emergency;
    dialog.toggleAttribute("data-emergency", emergency);
    at("#av-balance").textContent = state.journey.guide ? "∞" : state.journey.drops;
    if (fieldPack) {
      gear.kit = null;
      gear.section = "pack";
    }
    if (page === "pack" && gear.section !== "reserve") {
      // Consuming the last portion closes its sheet. Changing the worn kit
      // can also remove the model that was open behind it.
      if (gear.selected && !state.pack.items.some(i => i.id === gear.selected && i.qty))
        gear.selected = gear.origin = "";
      if (gear.storage && !state.pack.storage?.some(model => model.id === gear.storage)) gear.storage = "";
      if (gear.stow && !state.pack.items.some(i => i.id === gear.stow.id && i.qty &&
          (!gear.stow.fromSlot || i.portions?.some(part => part.slot === gear.stow.fromSlot))))
        gear.stow = gear.destination = null;
    }
    const compact = page === "shop" && compactShop.matches;
    const panelOnly = compact && change === "selection";
    const layers = page === "map" && !state.status.room && !state.status.distress && !live?.journal?.campPreview;
    if (layers) {
      if (live?.camera !== "map") command("explore-view");
      explorer.start(state);
    }
    dialog.toggleAttribute("data-layers", layers);
    if (page === "outings" || page === "feats") state.moments = feed.moments;
    const markup = layers ? explorer.panel(state) : renderBook(page, state, compact ? { ...gear, compact, panelOnly } : gear, command);
    const storageOpen = page === "pack" && gear.storage && !gear.selected && at(".av-storage");
    // Declarative pages share the same live update path. Interactive editors
    // below have their own lifecycle for forms, filters and equipment previews.
    if (keep && (inBook || (roster && !isGear) || storageOpen || page === "passages" || page === "passport")) {
      refreshPanel(content, markup);
    } else if (panelOnly) {
      // Only a local selection changed. The grid and its drawn canvases remain valid.
      const workbench = at(".av-workbench");
      workbench.lastElementChild.outerHTML = markup;
      workbench.toggleAttribute("data-selected", !!at(".av-detail[data-item]"));
    } else if ((change === "arrange" || change === "filter" || change === "selection") && at(".av-equipment")) {
      const fragment = document.createElement("template");
      fragment.innerHTML = markup;
      const next = fragment.content.querySelector(".av-equipment");
      if (next) updateEquipment(at(".av-equipment"), next, change);
      else content.innerHTML = markup;
    } else if (change === "filter") {
      // Keep the search field mounted while typing, including mobile IME composition.
      const fragment = document.createElement("template");
      fragment.innerHTML = markup;
      const next = fragment.content.querySelector(".av-workbench");
      at(".av-list").replaceWith(next.querySelector(".av-list"));
      const workbench = at(".av-workbench");
      workbench.lastElementChild.replaceWith(next.lastElementChild);
      workbench.toggleAttribute("data-selected", next.hasAttribute("data-selected"));
      workbench.toggleAttribute("data-outfit", next.hasAttribute("data-outfit"));
    } else content.innerHTML = markup;
    if (readings.has(page)) {
      const picker = at("select[data-reader]");
      if (picker) {
        picker.value = readings.get(page);
        // The oldest climb or flight can leave the log while it is being read.
        if (picker.selectedIndex < 0) {
          readings.delete(page);
          picker.selectedIndex = 0;
        }
        selectReading(picker);
      }
    }
    if (page === "book") updateAdvice();
    const expedition = trail.at(-1);
    if (isGear && (expedition?.need || expedition?.action === "route-gear") && !panelOnly && change !== "filter") {
      const strip = document.createElement("button");
      strip.className = "av-return-trip";
      strip.dataset.av = "back-trip";
      strip.textContent = "‹ Retour à l’expédition";
      if (expedition.need) {
        try {
          const { name, supplies: plan } = command("preview", { id: expedition.target, outing: true });
          const water = expedition.need === "water";
          const missing = water ? plan.needMl - plan.waterMl : plan.needG - plan.carbsG;
          strip.textContent = "‹ " + name + " · " + (missing > 0 ? "Manque " + num(missing) + (water ? " ml" : " g de glucides") : water ? "Eau suffisante" : "Glucides suffisants");
        } catch { /* The route may have become unavailable. */ }
      }
      if (!at(".av-return-trip")) at(".av-workbench, .av-storage, .av-equipment")?.before(strip);
    }
    if (serviceView(page)) refreshReadings(content, live?.vitals, page);
    if (page === "wardrobe") refreshWardrobe(content, live?.vitals, state.pack.items, state.status.effect);
    const card = at(".av-detail[data-item]");
    if (card) {
      const item = (card.hasAttribute("data-offer") ? state.pack.shop : state.pack.items).find(i => i.id === card.dataset.item);
      card.item = item;
      if (card.querySelector(".av-compare")) compare(card, item);
      const image = card.querySelector(".av-stage canvas");
      if (image) import("./adventure-avatar.js").then(({ thumbnail }) => {
        if (image.isConnected) thumbnail(image, item);
      });
    }
    if (isGear && !at("[data-selected]")) gear.origin = gear.selected = "";
    for (const b of content.querySelectorAll("button[data-av]")) {
      const { av, id } = b.dataset;
      // A visited destination or a refuge itinerary can bypass the handheld GPS.
      if (av === "gps") continue;
      const reason = av === "decide" ? state.status?.incident?.choices?.find(c => c.id === id)?.handError
        : av === "move" ? state.pack?.items?.find(i => i.id === id)?.moveError
        : state.pack?.handErrors?.[av];
      if (!reason || b.disabled) continue;
      b.dataset.handError = reason;
      b.setAttribute("aria-disabled", "true");
      b.title = reason;
    }
    if (isGear && state.pack.busyS) {
      for (const b of content.querySelectorAll("button[data-av]"))
        if (["pitch", "lantern-on", "lantern-off", "lantern-charge", "cook", "fold", "camp-sleep", "camp-nap", "fill", "drink", "move", "eat", "light", "battery", "blanket", "load", "save", "kit-new", "kit-update", "pay"].includes(b.dataset.av))
          b.disabled = true;
    }
    const parent = trail.at(-1)?.page;
    const backLabel = page === "rewards" ? "Retour aux exploits" : !parent && originPage ? "Retour · " + (chapters[originPage] || names[originPage]) : parent === "pack" ? (state.here?.guarded ? "Retour à l’équipement" : "Retour au sac")
      : parent === "board" ? "Retour aux expéditions" : parent === "advice" ? "Retour au gardien"
      : parent === "dorm" ? "Retour au dortoir" : parent === "bench" ? "Retour au coin du feu"
      : parent === "wardrobe" ? "Retour au vestiaire" : parent === "report" ? "Retour au bilan"
      : parent === "refuge" || backToRoom() ? "Retour au refuge" : "Retour au carnet";
    at("[data-av=back]").setAttribute("aria-label", gear.kit ? "Retour à l’équipement"
      : gear.stock || gear.scores ? "Retour à l’expédition" : gear.selected || hasList() ? "Retour à la liste"
      : gear.storage ? "Retour à la tenue" : gear.stow || gear.destination ? "Retour à la tenue"
      : (page === "shop" || gear.section === "reserve") && !state.store && sections.pack && !trail.length
        ? "Retour à l’équipement" : backLabel);
    if (!dialog.open) dialog.showModal();
    if (page === "report") feed.move(dialog);
    if (at(".av-list")) at(".av-list").scrollTop = gear.scroll || 0;
    if (at(".av-info")) at(".av-info").scrollTop = detailTop || 0;
    if (draft && at("#av-config")) at("#av-config").value = draft;
    const restore = field ? at('[data-field="' + field + '"]') : active?.id === "av-config" ? at("#av-config")
      : active?.matches("select[data-reader]") ? at("select[data-reader]") : null;
    const questButton = keep && questPage() && ["pin", "identify", "school-kit"].includes(active?.dataset.av)
      ? at('[data-av="' + active.dataset.av + '"]') : null;
    let serviceFocus;
    if (keep && serviceView(page) && active?.closest(".av-service")) {
      if (active.id === "sleep-hours") serviceFocus = at("#sleep-hours");
      else if (active.name === "meal") serviceFocus = at('input[name="meal"]:checked');
      else if (page === "wardrobe" && active.dataset.id) {
        const item = '[data-id="' + CSS.escape(active.dataset.id) + '"]';
        serviceFocus = at(item + '[data-av="' + active.dataset.av + '"]:enabled') ||
          at(item + '[data-av="manage"]');
      } else if (active.dataset.av) serviceFocus = at('[data-av="' + active.dataset.av + '"]');
    }
    const target = restore || questButton || serviceFocus || (focus && at(focus));
    if (target || !active?.isConnected || active === document.body)
      (target?.getClientRects().length ? target : content).focus({ preventScroll: true });
    if (restore && caret != null) restore.setSelectionRange(caret, caret);
    if (content.scrollTop !== y) content.scrollTop = y;
    if (questScroll.length) content.querySelectorAll(".av-quests > div").forEach((panel, i) => {
      panel.scrollTop = questScroll[i] || 0;
    });
    if (!panelOnly && change !== "arrange") showProducts();
    const storage = at(".av-storage");
    storageBindings?.abort();
    if (storage) {
      storageBindings = new AbortController();
      mountStorage(storage, state.pack, gear, moveInventory, notice, storageBindings.signal);
    }
    if (page === "records")
      import("./adventure-records.js")
        .then((m) => {
          if (token === serial) m.records(content, state.records, command, notice);
        })
        .catch(() => notice("Chronos momentanément indisponibles."));
    for (const slot of content.querySelectorAll("[data-preview]")) {
      try {
        slot.innerHTML = routePreview(command("preview", { id: slot.dataset.preview }));
      } catch (e) {
        slot.textContent = e.message;
      }
    }
    const runner = content.querySelector('.av-portrait-art, .av-outfit > canvas[data-model="2d"], .av-wear > canvas[data-model="2d"]');
    if (runner && !runner.hasAttribute("data-mounted")) {
      // Selection and filtering preserve the existing outfit and its illustration.
      runner.setAttribute("data-mounted", "");
      showOutfit(runner, state.pack.items);
    }
  }

  async function showOutfit(canvas, items, onError) {
    const avatar = state.avatar || {};
    try {
      const { paintOutfit } = await import("./runner-portrait.js");
      if (canvas.isConnected) await paintOutfit(canvas, avatar, items);
    } catch {
      if (!canvas.isConnected) return;
      if (onError) return onError();
      const fallback = canvas.parentElement.querySelector(".av-portrait-fallback");
      if (fallback) {
        canvas.hidden = true;
        fallback.hidden = false;
        return;
      }
      // Keep the drop target usable even with an incomplete offline cache.
      const photo = new Image();
      photo.onload = () => {
        const size = photo.height;
        canvas.width = canvas.height = size;
        canvas.getContext("2d").drawImage(photo, (photo.width - size) / 2, 0, size, size, 0, 0, size, size);
      };
      canvas.setAttribute("aria-label", "Portrait · Tenue indisponible");
      photo.src = assetUrl("assets/athlete-" + (avatar.female ? "cretes" : "sommet") + ".webp");
    }
  }
  // A walk continues behind the journal. Sample the engine only when the
  // player moves or the save changes. Keep the illustration intact.
  let lastProgress = -Infinity;
  function refreshProgress(j) {
    const now = performance.now();
    if (now - lastProgress < 1000 || state.status.at !== j.at || (state.status.busy && !j.busy)) return;
    if (state.status.rev === j.rev && !j.lifetime?.some((n, i) => n !== state.status.lifetime?.[i])) return;
    lastProgress = now;
    const fresh = command("info", { view: page === "athlete" ? "athlete" : "book" });
    if (fresh.status.distress) return load(page, "", true);
    const previous = state.journey;
    if (page === "feats") {
      if (previous.achievements?.length !== fresh.journey.achievements?.length ||
          previous.stamps?.length !== fresh.journey.stamps?.length ||
          previous.animals?.length !== fresh.journey.animals?.length ||
          previous.autonomousReturns !== fresh.journey.autonomousReturns)
        return load(page, "", true);
      state.status = fresh.status;
      state.journey = fresh.journey;
      refreshFeats(content, fresh.journey);
      return;
    }
    const redress = page === "character" && characterGear(state.pack) !== characterGear(fresh.pack);
    state = fresh;
    if (redress) return paint(true);
    if (page === "character") return refreshPanel(at(".av-character-info"), characterProgress(state));
    // Current fatigue and specialty progress can change between XP gains.
    paint(true);
  }
  function goBack() {
    if (gear.kit || gear.selected) return toList();
    if (gear.storage) {
      const id = gear.storage;
      gear.storage = "";
      gear.stow = gear.destination = null;
      gear.scroll = gear.overviewScroll || 0;
      return paint(false, `[data-av=focus-gear][data-id="${CSS.escape(id)}"]`);
    }
    if (gear.stow || gear.destination) return arrange("cancel-stow", dialog, state, gear, paint, moveInventory, notice);
    if ((page === "shop" || gear.section === "reserve") && !state.store && sections.pack && !trail.length)
      return switchSection("pack");
    if (questPage() && (gear.stock || gear.scores)) return selectQuest(gear.quest);
    if (hasList()) {
      const id = gear.quest;
      gear.quest = "";
      paint(false);
      const entry = at('.av-quest-row[data-id="' + CSS.escape(id) + '"]');
      entry?.focus();
      return;
    }
    const previous = trail.pop();
    if (previous && state.here?.guarded) {
      load(previous.page, "", false, previous.page, previous.quest);
      const origin = previous.target && previous.action === "autonomy"
        ? at('.av-gear-links [data-av="autonomy"]')
        : previous.action === "route-gear" ? at('[data-av="route-gear"][data-id="' + CSS.escape(previous.kind) + '"]') || at(".av-quest-detail")
        : at('[data-av="' + previous.action + '"]');
      origin?.focus();
      return;
    }
    if (backToRoom()) {
      room.refreshOutfit();
      return dialog.close();
    }
    if (page === "rewards") return load("feats", "");
    load(originPage || "book", "");
  }
  function serving(kind, message) {
    // Preserve the kitchen and its explicit second-serving selection. A cup
    // requested from an itinerary must leave that itinerary open instead.
    if (page !== "kitchen") return false;
    return room.play(kind, message, () => {
      if (dialog.open || !live?.journal?.room || live.journal.incident || live.journal.rest) return;
      try {
        load("kitchen", remote, true);
        notice(message);
      } catch (error) {
        console.warn("Retour à la cuisine indisponible", error);
      }
    });
  }
  function change(op, data, message) {
    const item = state?.pack?.items?.find(i => i.id === data?.id);
    const result = command(op, data);
    if (result.access) return dialog.close();
    if (op === "move" && item?.kind === "jacket")
      message = data.slot === "worn" ? "Veste enfilée · Isolation renforcée" : "Veste retirée";
    if (op === "drink" && item?.waterMl && state.pack.sipMl)
      message = num(Math.min(item.waterMl, state.pack.sipMl)) + " ml bus";
    if (op === "eat" && !data.bottle && item?.carbsG)
      message = num(item.carbsG) + " g de glucides · Digestion";
    if (op === "drink" || op === "fill") tutorial.event(op);
    if (result.gesture && !live?.map2d) return dialog.close();
    if ((op === "cup" || op === "solidarity") && serving(op === "cup" ? "cup" : "meal", message))
      return dialog.close();
    const moved = gear.storage && op === "move";
    const overview = page === "pack" && gear.section === "pack" && !gear.storage;
    if (overview && (op === "move" || op === "eat")) {
      gear.stow = gear.destination = null;
      if (op === "move") gear.origin = gear.selected = "";
    }
    if (moved) gear.stow = { id: data.id, fromSlot: data.fromSlot && data.slot };
    load(page, remote, true);
    notice(state.pack?.busyS ? gearTime(state.pack.busyLabel, state.pack.busyS) : message);
    if (moved) at(".av-storage [data-av=stow][aria-pressed=true]")?.focus();
    if (overview && op === "move") {
      const slot = data.slot === "hand" ? data.side : data.slot;
      const target = slot === "worn" ? ".av-outfit [data-equipped]" : `.av-pocket[data-zone="${slot}"]`;
      at(`${target}[data-id="${CSS.escape(data.id)}"]`)?.focus();
    }
  }
  function switchSection(section, options) {
    if (at(".av-list")?.clientHeight) gear.scroll = at(".av-list").scrollTop;
    sections[gear.section] = { ...gear, selected: "", kit: null, stow: null, destination: null, storage: "" };
    const view = section === "shop" ? "shop" : "pack";
    state = command("info", { view: section, id: "" });
    page = view;
    remote = "";
    gear = options ? { section, ...options } : sections[section] || { section };
    paint(false, gear.selected ? ".av-info" : section === "pack" ? ".av-list" : ".av-equip-return button");
  }
  function showKit(name, updating = false) {
    gear.selected = "";
    gear.stow = gear.destination = null;
    gear.kit = { name, updating };
    // Let touch users review the selection before opening the keyboard.
    paint(true, name || matchMedia("(pointer: coarse)").matches ? ".av-info" : "#av-config");
  }
  function toList() {
    if (gear.kit) {
      gear.kit = null;
      return paint(true, "[data-av=kits]");
    }
    const id = gear.origin || gear.selected;
    gear.origin = gear.selected = "";
    const origin = `[data-id="${CSS.escape(id)}"]`;
    paint(true, gear.storage || gear.stow ? "[data-av=stow][aria-pressed=true]" :
      `[data-av=pick]${origin},[data-av=stow]${origin},[data-av=focus-gear]${origin}`, "selection");
  }
  function compare(card, item) {
    const pane = card.querySelector(".av-compare");
    const pay = card.querySelector("[data-av=pay]");
    const firstBag = pay && item.id === "salomon-adv-skin-5" && item.replace?.id === "ceinture-trail-2" &&
      item.available && !item.price && !item.sponsored;
    const swap = item.available && item.unlocked !== false && item.replace
      ? `<label><input type="checkbox" ${firstBag ? "checked" : ""}> Équiper et ranger l’ancien au coffre</label>` : "";
    pane.innerHTML = `${swap}<div aria-live="polite"></div>`;
    const result = pane.querySelector("[aria-live]");
    const quantity = card.querySelector("[data-quantity]");
    const update = () => {
      const count = Number(quantity?.value || 1);
      const balance = state.journey.drops - item.price * count;
      if (quantity && pay) pay.textContent = "Acheter · " + drops(item.price * count);
      const replace = pane.querySelector("input")?.checked ? item.replace.id : undefined;
      if (firstBag) pay.textContent = replace ? "Retirer et équiper le sac de 5 L" : "Retirer au coffre";
      const destination = card.querySelector("[data-destination]");
      if (destination) destination.textContent = item.kind === "meal" ? "Sur place" : slotNames[replace ? "worn" : item.defaultSlot];
      if (pay) {
        pay.disabled = true;
        destination.toggleAttribute("data-short", balance < 0);
        if (balance < 0) destination.textContent = "Il te manque " + drops(-balance);
      }
      try {
        // Consumables already carry their delivery slot and mass delta in the offer.
        const trial = item.consumable
          ? consumablePreview(state.pack, item, count)
          : command("compare", { id: item.id, replace, hut: remote });
        const reserve = !replace && item.defaultSlot === "reserve" && item.kind !== "meal";
        result.innerHTML = (reserve && !pay && item.available && item.unlocked !== false ? "<p>Cet objet restera dans le coffre.</p>" : "") +
          comparison(trial, state.journey.guide || item.requirement || (pay && balance < 0) ? null : balance) +
          (!item.available && !item.requirement ? "<p>Indisponible pour le moment.</p>" : "");
        if (firstBag && replace) destination.textContent = "La ceinture sera rangée au coffre";
        if (pay) {
          card.replaceId = replace;
          pay.disabled = !item.available || balance < 0 || !!state.pack.busyS;
        }
      } catch (e) {
        result.textContent = e.message;
      }
    };
    quantity?.addEventListener("change", update);
    pane.addEventListener("change", update);
    update();
  }
  function stageZoomLabel(stage) {
    const action = stage.hasAttribute("data-expanded") ? "Réduire" : "Agrandir";
    const subject = stage.hasAttribute("data-fitting") ? "l’essayage" : "l’image";
    stage.querySelector(".av-zoom-item").setAttribute("aria-label", action + " " + subject);
  }
  async function tryItem(card, tryOn, slot) {
    const stage = card.querySelector(".av-stage");
    stage.querySelector('[data-model="2d"]')?.remove();
    if (!tryOn) {
      delete stage.dataset.fitting;
      stageZoomLabel(stage);
      return;
    }
    const [{ fittingLayers }, { fittingItem }] = await Promise.all([
      import("./runner-equipment.js"), import("./adventure-avatar.js"),
    ]);
    if (!card.isConnected || stage.querySelector('[data-av="try"]').dataset.trying !== "true") return;
    const item = fittingItem(card.item);
    if (slot) item.slot = slot;
    const items = fittingLayers(state.pack.items, item);
    stage.dataset.fitting = items.at(-1).slot;
    const toggle = stage.querySelector('[data-av="try-slot"]');
    if (toggle) {
      const carrying = item.kind === "crampons" ? "worn" : "hand";
      toggle.dataset.slot = item.slot === "strap" ? carrying : "strap";
      toggle.textContent = { hand:"En main", worn:"Aux pieds", strap:"Au sac" }[toggle.dataset.slot];
    }
    stageZoomLabel(stage);
    stage.insertAdjacentHTML("beforeend", illustratedRunner("Essayage · " + item.name));
    const runner = stage.lastElementChild;
    stage.closest(".av-info").scrollTop = 0;
    showOutfit(runner, items, () => {
      runner.remove();
      delete stage.dataset.fitting;
      const button = stage.querySelector('[data-av="try"]');
      button.dataset.trying = "false";
      button.textContent = "Essayage indisponible";
      button.disabled = true;
      stageZoomLabel(stage);
    });
  }
  let candidate;
  function showPlacement(id, site) {
    const { candidate: row } = command("camp-preview", { id, site });
    candidate = { id, site };
    placement.innerHTML = campPreviewPanel(row, state.campSites[id]);
    placement.classList.toggle("blocked", !!row.error);
    placement.hidden = false;
    if (dialog.open) dialog.close();
    placement.querySelector('[aria-pressed="true"]').focus({ preventScroll:true });
  }
  function hidePlacement() {
    placement.hidden = true;
    placement.replaceChildren();
    candidate = null;
  }
  function cancelPlacement() {
    const {id, site} = candidate;
    command("camp-preview-close");
    hidePlacement();
    load("pack", "", true);
    const origin = at('[data-av="camp-preview"][data-id="' + CSS.escape(id) + '"]');
    const select = origin?.closest(".av-camp-sites")?.querySelector("select");
    if (select?.querySelector('option[value="' + site + '"]:enabled')) {
      select.value = String(site);
      select.dispatchEvent(new Event("change", { bubbles:true }));
    }
    origin?.focus();
  }
  function selectQuest(id, stock = null, scores = null) {
    gear.scores = scores;
    gear.stock = stock;
    const list = at(".av-quest-list");
    const scroll = list?.scrollTop;
    gear.quest = id;
    paint(false, ".av-quest-detail");
    if (list && !singleColumn()) at(".av-quest-list").scrollTop = scroll;
    if (!list && singleColumn()) at(".av-quest-detail").scrollIntoView({ block: "start" });
  }
  async function confirmObjective(id) {
    if (!state.journey.pin && !live.journal?.quest) return true;
    const current = command("info", { view: "book" });
    if (current.journey.pin !== state.journey.pin) return false;
    const group = warning();
    const impact = objectiveImpact(current, id, group);
    if (!impact) return true;
    if (!await confirmImpact({ ...impact, owner: dialog })) return false;
    // An arrival or a group change can happen while reading the dialog.
    if (current.journey.pin !== live.journal?.quest || group !== warning()) {
      notice("La situation a changé. Vérifie ton objectif avant de confirmer.");
      return false;
    }
    return true;
  }
  const roomItems = () => command("info", { view: "book" }).pack.items;
  async function checkDeparture(preview = false) {
    const items = roomItems();
    const { missing, add } = departureOutfit(items);
    if (!missing.length) return true;
    const restore = add.length === missing.length;
    const choice = await modalChoice(`<div class="av-scroll" tabindex="0">
      <h3 id="av-kit-question">Tenue incomplète</h3>
      <p>Tu pars sans ${missing.join(" ni ")}.</p>
      ${restore ? '<div class="av-kit-transfer"><b>À enfiler</b><ul>' +
        add.map(i => "<li>" + esc(i.name) + "</li>").join("") + "</ul>Ton sac et tes autres objets sont conservés.</div>" : ""}
      <form method="dialog" class="av-kit-actions">
        <button value="cancel">Annuler</button>
        ${preview ? "" : '<button value="leave">Partir quand même</button>'}
        <button class="av-primary" value="dress" autofocus>${restore ? "Remettre ma tenue" : "Voir mon équipement"}</button>
      </form></div>`, dialog.open ? dialog : document.getElementById("av-room"));
    if (!live?.journal?.room) return false;
    if (choice === "dress") {
      if (!restore) load("pack", "");
      else {
        const layout = currentLayout(items);
        for (const item of add) layout[item.id] = ["worn", 1];
        command("equip-plan", { layout });
        if (dialog.open) load(page, remote, true);
        else load("pack", "");
        notice("Tenue remise. Vérifie ton équipement avant de repartir.");
      }
    }
    return choice === "leave";
  }
  async function travel(id, op = "gps", { activate, path, record } = {}) {
    const current = live.suspendedWalk || (live.walkRemaining != null && live.walkName !== "À vue" && live.walkName);
    if (current && !window.confirm(gameText("Remplacer l’itinéraire « " + current + " » par ce trajet ?"))) return;
    let activated = false;
    try {
      if (live.journal?.room && !await checkDeparture()) return;
      if (activate) {
        if (!await confirmObjective(id)) return;
        command("pin", { id });
        activated = true;
      }
      command(op, op === "plan-guide" ? { id, trip: state.trip, expected: state.stages.saved.plan } : { id, wall: path, record });
      if (op === "gps" && id.startsWith("hospice-")) tutorial.event("loop");
      compass.aim(null);
      if (live.paused) document.getElementById("rh-pause").click();
      dialog.close();
    } catch (error) {
      if (activated) {
        gear.quest = id;
        load(page, remote, true);
        return notice("Objectif activé. Départ impossible. " + error.message);
      }
      if (!dialog.open) load("map", "");
      notice(error.message);
    }
  }
  // Paint before sampling routes. A canceled or edited draft must not be saved.
  async function beginProjection(el) {
    const token = serial;
    el.disabled = true;
    el.textContent = "Calcul en cours…";
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return dialog.open && token === serial;
  }

  // Keep the guardian underneath the exercise. Neither school sends
  // movement, equipment or completion commands to the expedition.
  let practice;
  function closePractice() {
    practice?.();
    practice = null;
  }
  async function practiceAtHut(button, sport) {
    if (practice || !state.here?.guarded || state.store || page !== "advice") return;
    const token = serial;
    button.disabled = true;
    try {
      const mount = await loadSport(sport);
      if (practice || !dialog.open || token !== serial || !button.isConnected) return;
      practice = mount(document.body, {
        owner: document.body.dataset.account, fromRefuge: true, onExit: closePractice,
      });
    } finally {
      button.disabled = false;
    }
  }

  async function action(e) {
    const lesson = e.target.closest("[data-lesson]");
    if (lesson) return tutorial.handle(lesson.dataset.lesson);
    const el = e.target.closest("[data-av]");
    if (!el || el.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    if (el.dataset.av === "free-hands") {
      const item = state.pack.items.find(i => i.id === el.dataset.id);
      if (!item) return;
      const op = item.kind === "food" ? "eat" : item.kind === "bottle" ? "drink" : item.kind === "battery" ? "battery" : "blanket";
      const verb = { eat: "manger", drink: "boire", battery: "changer la pile", blanket: "déplier la couverture" }[op];
      if (!offer?.(el, { op, id: item.id }, item.name, verb, item.handError, () => dialog.close()))
        notice(item.handError);
      return;
    }
    if (el.dataset.handError) return notice(el.dataset.handError);
    const { av, id = "", slot, name, mode } = el.dataset;
    notice("");
    try {
      if (av === "maia-trip") return load("board", "", false, "board", id);
      if (av === "plan-night" && page === "advice" && nightPlan && state.status.room &&
          gear.trips.some(t => t.site.id === id && t.route)) {
        nightPlan.id = id;
        nightPlan.save();
        if (trail.at(-1)?.page === "dorm") trail.pop();
        else trail.push({ page, action: av, quest: id });
        return load("dorm", "");
      }
      if (av === "morning-trip") {
        if (trail.at(-1)?.page === "advice") return goBack();
        trail.push({ page, action: av });
        return load("advice", "", false, "advice", id);
      }
      if (av === "roster" || av === "discipline") {
        const view = av === "discipline" ? "athlete" : id;
        if (page === "character") originPage = page;
        trail.length = 0;
        load(view, "", false, view, "", av === "discipline" ? id : "");
        at(".av-roster [aria-current]")?.focus({ preventScroll: true });
        return;
      }
      if (av === "character-loop" || av === "reward-bag") {
        originPage = "character";
        return av === "character-loop" ? load("board", "", false, "board", id) : load("feats", "", false, "first-km");
      }
      if (page === "athlete" && skillAction(el, state, gear))
        return paint(true, `[data-av="${av}"][data-id="${CSS.escape(id)}"]`);
      if (av === "field-goal") return load("book", "");
      if (av === "field-action") {
        if (id === "map") return live?.camera === "map" && dialog.open ? dialog.close() : toggleMap();
        if (id === "light" || id === "water") {
          load("pack", "");
          if (page !== "pack") return;
          if (id === "water") {
            const fill = at('[data-av="fill"]');
            if (!fill) return notice("Le point d’eau n’est plus à portée.");
            fill.scrollIntoView({ block: "nearest" });
            fill.focus();
            return;
          }
          const lamps = state.pack.items.filter(i => i.kind === "lamp" && i.qty);
          const lamp = lamps.find(i => i.slot === "worn") || lamps[0];
          if (!lamp) return notice("Aucune frontale emportée. Consulte ton coffre au refuge.");
          gear.selected = gear.origin = lamp.id;
          return paint(true, ".av-info", "selection");
        }
        return load(id, "");
      }
      if (av === "sequence-stop") {
        stopSequence.hidden = true;
        return sequence.stop();
      }
      if (av === "sequence-start") {
        sequence.start(gear.steps, live);
        gear.steps = [];
        return dialog.close();
      }
      if (av === "sequence-add" || av === "sequence-remove") {
        const steps = gear.steps ??= [];
        if (av === "sequence-add") {
          const step = packChoices(state)[id];
          if (step?.reason || !canAdd(steps, step)) return;
          steps.push(step);
        } else steps.splice(Number(id), 1);
        const editor = at(".av-sequence");
        editor.outerHTML = sequenceEditor(state, steps);
        const focus = at(`[data-av="${av}"][data-id="${id}"]:enabled`) ||
          at(".av-sequence button:enabled");
        focus?.focus();
        return;
      }
      if (av === "paraglider") {
        dialog.close();
        paraglider.open();
        return;
      }
      if (av === "rock") {
        const r = live.journal.rock;
        if (!r || e.detail > 1 || r.action === "rappel") return;
        if (r.action === "rest") return wallChoices(r);
        command("rock", { rock: r.action === "climb" ? "downclimb" : "climb" });
        return;
      }
      if (av === "sacs") {
        const route = live.journal.sacs;
        if (route && e.detail <= 1) {
          command("sacs", { forward: route.active ? !route.forward : route.forward });
          compass.aim(null);
        }
        return;
      }
      if (av === "climb-trial" || av === "climb-choose") {
        if (e.detail > 1) return;
        const panel = el.closest("[data-trial]");
        const start = panel.querySelector("[data-trial-start]");
        const result = panel.querySelector("[data-trial-result]");
        const trial = command("climb-trial", av === "climb-choose"
          ? { id: "choose", choice: id, clock: Number(el.dataset.clock) } : { id });
        start.hidden = !trial.left;
        result.hidden = !!trial.left;
        result.innerHTML = trial.left ? "" : climbingTrial(trial);
        (trial.left ? start.querySelector("button") : result).focus();
        return;
      }
      if (av === "finish-outing") {
        finishOuting(load, command, notice, state.journey.pin);
        at(".av-entries [aria-pressed=true]")?.focus();
        return;
      }
      if (av === "entry") {
        gear.entry = el.dataset.rowKey || Number(id);
        paint(true, ".av-log-detail");
        at('.av-entries [aria-pressed=true]').scrollIntoView({ block: "nearest", inline: "nearest" });
        at(".av-log-detail").scrollIntoView({ block: "nearest" });
        return;
      }
      if (av === "first-loop") return load("board", "", false, "board", "hospice-loop");
      if (av === "resume" || av === "sos-pause") return document.getElementById("rh-pause").click();
      if (av === "show-map") return dialog.close();
      if (av === "explore-view") return toggleMap();
      if (av === "check-outfit") return await checkDeparture(true);
      if (av === "exit") {
        if (await checkDeparture()) command("exit");
        return;
      }
      if (av === "close") {
        // The inventory can have changed since the last HUD frame.
        if (state.status.room) room.refreshOutfit();
        return dialog.close();
      }
      if (av === "back-trip") {
        gear.selected = gear.kit = null;
        return goBack();
      }
      if (av === "back" || av === "item-close") return goBack();
      if (av === "quest-scores") {
        const trek = state.traverses?.find(t => t.id === id);
        const stops = trek?.stops || [gear.trips.find(t => t.site.id === id).site];
        const from = state.here;
        const { attempts } = command("info", { view: "records" }).records;
        const token = serial;
        const { expeditionScores } = await import("./adventure-records-board.js");
        if (!dialog.open || token !== serial) return;
        const scores = {
          id, category: state.traverseTeam > 1 ? "rope" : "solo",
          result: { board: [], status: "Chargement…" },
          get html() {
            return expeditionScores(from, stops, trek?.times, attempts, this.result.board, this.result.status, this.category);
          },
        };
        selectQuest(id, null, scores);
        const result = await import("./adventure-records.js").then(m => m.publishedTimes())
          .catch(() => ({ board: [], status: "Classement indisponible" }));
        if (dialog.open && gear.scores === scores && at("[data-scores]")) {
          scores.result = result;
          at("[data-scores]").innerHTML = scores.html;
        }
        return;
      }
      if (av === "traverse-estimate" || av === "traverse-start") {
        const trek = state.traverses.find(t => t.id === id);
        const stages = traverseStages(trek);
        if (!await beginProjection(el)) return;
        try {
          if (av === "traverse-estimate") {
            gear.estimate = { id, legs: command("itinerary", { stages }).stages };
            return selectQuest(id);
          }
          command(av, { trip: state.trip, from: state.here.id, expected: state.savedPlan, stages });
          itineraryTrip = null;
          load("autonomy", "");
          notice("Traversée démarrée. Le carnet suit tes étapes, même après une nuit.");
        } catch (error) {
          selectQuest(id);
          throw error;
        }
        return;
      }
      if (av === "quest" || av === "quest-ready") return selectQuest(id);
      if (av === "group-return") {
        dialog.close();
        return partyUI?.showGroup();
      }
      if (av === "group-quest") {
        const party = await group;
        if (!party?.canPropose()) return notice("Vérifie ton groupe et ta connexion.");
        dialog.close();
        return party.proposeQuest(id);
      }
      if (av === "quest-start") return travel(id, "gps", { activate: true });
      if (av === "loop-override") {
        const choices = el.closest(".av-depart").querySelector("[data-override]");
        choices.hidden = false;
        el.hidden = true;
        choices.querySelector("button").focus();
        return;
      }
      if (av === "quest-pack") return selectQuest(id, command("info", { view: "reserve" }).pack);
      if (av === "practice") return await practiceAtHut(el, id);
      if (av === "school-kit") {
        if (e.detail > 1 || !state.here?.guarded || state.store) return;
        const reserve = !state.journey.schoolKit;
        return change("school-kit", { reserve }, reserve ? "Kit réservé · Cherche Le Rocher de la prairie sur la carte" : "Réservation annulée");
      }
      if (av === "tablet") return change("buy", { id: "pastille-eau" }, "Pastille de purification · −1 goutte");
      if (av === "quest-buy") {
        const offer = gear.stock?.shop.find(i => i.id === id);
        if (!offer?.available || !state.here?.guarded) return;
        return change("buy", { id }, offer.name + (offer.price ? " · −" + drops(offer.price) : " · Offert"));
      }
      if (av === "plan-guide") return travel(id, av);
      if (av === "plan-edit") return editStages(0);
      if (av === "plan-cancel") {
        if (state.stages.editing) delete state.stages.result;
        stageDraft(state);
        delete state.stages.confirm;
        return paint(true, '[data-av="plan-edit"]');
      }
      if (av === "plan-forget") {
        state.stages.confirm = true;
        return paint(true, '[data-av="plan-cancel"]');
      }
      if (av === "plan-save" || av === "plan-clear") {
        const clear = av === "plan-clear";
        const request = { trip: state.trip, expected: state.stages.saved.plan, stages: stageRequest() };
        if (!clear && !await beginProjection(el)) return;
        try {
          command(av, request);
        } catch (error) {
          paint(true, '[data-av="' + av + '"]');
          throw error;
        }
        itineraryTrip = null;
        load("autonomy", "");
        notice(clear ? "Plan effacé. Tes visites restent dans le carnet." : "Plan et prévisions enregistrés dans le carnet.");
        return;
      }
      if (av === "equip-plan") {
        const plan = gear.trips.find(t => t.site.id === id)?.route?.forecast?.plan;
        if (!plan) return;
        gear.quest = id;
        return change("equip-plan", { layout: plan.layout }, "Équipement ajusté. Estimation mise à jour.");
      }
      if (av === "ambition") {
        command("ambition", { id: id === "clear" ? "" : id });
        load(page, remote);
        notice(id === "clear" ? "Sommet retiré." : "Sommet enregistré.");
      }
      if (av === "stage-add") {
        if (draftStages.length + state.stages.saved.plan.completed < state.stages.limit) draftStages.push({ id: "" });
        return editStages(draftStages.length - 1);
      }
      if (av === "stage-remove") {
        draftStages.splice(Number(id), 1);
        return editStages(Math.min(Number(id), draftStages.length - 1));
      }
      if (av === "stage-alert") {
        const leg = at('[data-leg="' + id + '"]');
        leg.focus({ preventScroll: true });
        return leg.scrollIntoView({ block: "start" });
      }
      if (av === "stage-estimate") {
        if (!await beginProjection(el)) return;
        try {
          const info = command("info", { view: "autonomy" });
          stageDraft(info, null, state.stages.editing);
          state = info;
          state.stages.result = command("itinerary", { stages: stageRequest() }).stages;
        } catch (error) {
          delete state.stages.result;
          paint(true, '[data-av="stage-estimate"]');
          throw error;
        }
        paint(true, ".av-stages-result");
        at(".av-stages-result").scrollIntoView({ block: "start" });
        return;
      }
      if (el.dataset.section) return load(av, id, false, el.dataset.section);
      if (av === "section") {
        const need = trail.at(-1)?.need;
        return switchSection(id, need && !sections[id] ? { category: need } : undefined);
      }
      if (av === "route-gear" && questPage() && state.here?.guarded && state.status.room) {
        const target = el.closest(".av-quest-detail").dataset.target;
        const trip = gear.trips.find(t => t.site.id === target);
        const compatibleTools = (id === "axe" || id === "crampons") && trip?.route?.access?.gear?.compatibleTools;
        trail.push({ page, action: av, quest: target, target, kind: id });
        return switchSection("reserve", { category: id, compatibleTools });
      }
      if (av === "prepare" && questPage()) {
        const target = at(".av-quest-detail").dataset.target;
        const stock = state.pack.items.some(i => i.reserve && i.kind === (id === "water" ? "bottle" : "food"));
        trail.push({ page, action: av, quest: target, target, need: id });
        return switchSection(stock || id === "water" ? "reserve" : "shop", { category: id });
      }
      if (av === "department") {
        const select = at('[data-field="category"]');
        select.value = select.value === id ? "" : id;
        select.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      if (page === "wardrobe" && (av === "browse" || av === "manage"))
        trail.push({ page, action: av });
      if (av === "browse") return switchSection("reserve", { category: id });
      if (av === "manage") return switchSection(el.dataset.stock, { selected: id });
      if (av === "clear") {
        gear = { section: gear.section };
        return paint(false, ".av-list");
      }
      if (av === "sync") return (await import("./adventure-sync.js")).openAdventureSync();
      if (av === "people" || av === "notices" || av === "share") {
        const m = await import("./adventure-presence.js");
        if (av === "share") return m.shareSite(id);
        return av === "notices" ? m.openPeople("board", id || gear.quest) : m.openPeople();
      }
      if (av === "sight") {
        command("sight");
        optics.querySelector("span").textContent = "";
        return dialog.close();
      }
      if (av === "observe") {
        let result;
        try {
          const target = command("observe");
          result = target.name + " · " + (target.access.reason || target.access.level);
        } catch (e) {
          result = e.message;
        }
        optics.querySelector("span").textContent = result;
        return;
      }
      if (av === "identify") return change("identify", { id }, "Repère ajouté à ta carte.");
      if (av === "journal-door") {
        dialog.close();
        return goal.click();
      }
      if (av === "suggest") {
        if (live.journal.distress) return load("rescue", "");
        if (live.journal.incident) return load("incident", "");
        if (live.journal.camp) return load("pack", "");
        const door = live.journal.door;
        if (door && !live.journal.busy && !live.journal.rest) {
          const result = command(door.ready ? "enter" : "door", { id: door.id });
          if (result.starter) starter = true;
          if (live.paused) document.getElementById("rh-pause").click();
          return;
        }
        if (live.journal.effect || live.journal.waiting) return load("book", "");
        if (live.journal.rest?.kind === "recovery") return load("report", "");
        if (live.journal.rest || live.journal.busy) return load("book", "");
        if (live.journal.guarded) return load("refuge", "");
        if (live.journal.goal) return travel("", "approach");
        return load("start", "");
      }
      if (av === "storage" || av === "focus-gear") {
        if (gear.section === "reserve" || !state.pack.storage?.some(m => m.id === id))
          return switchSection("pack", { selected: id });
        gear.overviewScroll = at(".av-equipment .av-list")?.scrollTop ?? gear.scroll;
        gear.selected = gear.origin = "";
        gear.destination = null;
        gear.storage = id;
        gear.scroll = 0;
        return paint(false, ".av-storage-view");
      }
      if (["stow", "destination", "cancel-stow", "transfer"].includes(av)) {
        if (el.closest(".av-equipment")) return arrange(av, el, state, gear, paint, moveInventory, notice);
        return;
      }
      if (av === "loot-step") {
        const row = el.closest(".av-loot").querySelector(".av-prizes");
        const current = row.querySelector('[aria-pressed="true"]');
        const next = id === "right" ? current.nextElementSibling || row.firstElementChild
          : current.previousElementSibling || row.lastElementChild;
        next.click();
        return;
      }
      if (av === "loot") {
        const group = el.closest(".av-loot");
        group.querySelector('[aria-pressed="true"]').setAttribute("aria-pressed", "false");
        el.setAttribute("aria-pressed", "true");
        group.querySelector("small").textContent = el.getAttribute("aria-label");
        el.scrollIntoView({ block: "nearest", inline: "nearest" });
        return;
      }
      if (av === "feat-list") {
        gear.completed = id === "done";
        gear.feat = undefined;
        return paint(false, '.av-feat-switch [aria-pressed="true"]');
      }
      if (av === "feat" || av === "feat-favorite") {
        gear.feat = id;
        if (av === "feat-favorite") toggleFavorite(state, id);
        paint(true, av === "feat" ? '.av-feat[aria-pressed="true"]' : ".av-favorite");
        const detail = at(".av-showcase");
        if (detail && av === "feat" && detail.getBoundingClientRect().top < at(".av-feat-switch").getBoundingClientRect().bottom - 1) {
          detail.focus({ preventScroll: true });
          detail.scrollIntoView({ block: "start" });
        }
        return;
      }
      if (av === "pick") {
        if (page === "character") {
          originPage = page;
          return switchSection("pack", { selected: id, origin: id });
        }
        if (el.matches(".av-anchor") && gear.section !== "pack") return switchSection("pack", { selected: id });
        gear.kit = null;
        gear.origin = id;
        gear.selected = id;
        return paint(true, ".av-info", "selection");
      }
      if (av === "zoom-item") {
        const stage = el.closest(".av-stage");
        el.setAttribute("aria-expanded", String(stage.toggleAttribute("data-expanded")));
        stageZoomLabel(stage);
        stage.closest(".av-info").scrollTop = 0;
        return;
      }
      if (av === "try-slot") return tryItem(el.closest(".av-detail"), true, el.dataset.slot);
      if (av === "try") {
        const on = el.dataset.trying !== "true";
        el.dataset.trying = String(on);
        el.textContent = on ? "Voir l’objet" : "Essayer";
        return tryItem(el.closest(".av-detail"), on);
      }
      if (av === "cancel") return el.closest(".av-preview").remove();
      if (av === "pay") {
        const item = state.pack.shop.find(row => row.id === id);
        if (!item?.available || item.unlocked === false || item.seller || item.owned || !state.here?.guarded || state.store) return;
        const detail = el.closest(".av-detail");
        const replace = detail.replaceId;
        const count = Number(detail.querySelector("[data-quantity]")?.value || 1);
        if (count > 1 && count <= 9 && item.consumable && item.kind !== "meal" && !item.sponsored) {
          // Each purchase is validated separately by the engine, including bag capacity.
          let bought = 0, reason = "";
          try {
            for (; bought < count; bought++) command("buy", { id });
          } catch (error) {
            reason = " · " + error.message;
          }
          load(page, remote, true);
          return notice(`${item.name} ×${bought} · −${drops(item.price * bought)}${reason}`);
        }
        const place = item.kind === "meal" ? "Consommé sur place" : slotNames[replace ? "worn" : item.defaultSlot];
        return change("buy", { id, replace }, item.name + " · " + place + (item.sponsored ? " · Offert par le Hérisson" : item.requirement ? " · Retrait gratuit" : " · −" + drops(item.price)));
      }
      if (av === "bearing") {
        compass.aim(state.places.find(x => x.id === id));
        return dialog.close();
      }
      if (av === "route") {
        const route = command("preview", { id });
        content.querySelector(".av-preview")?.remove();
        const card = document.createElement("section");
        card.className = "av-preview";
        card.innerHTML =
          "<h3>" +
          esc(route.name) +
          "</h3>" +
          routePreview(route) +
          '<div class="av-actions"><button data-av="cancel">Retour</button>' +
          '<button class="av-primary" data-av="gps" data-id="' +
          esc(id) +
          '">' +
          (live.journal.room ? "Sortir et lancer le GPS" : route.access?.reason ? "Approcher au GPS" : "Lancer le GPS") +
          "</button></div>";
        content.prepend(card);
        content.scrollTop = 0;
        return;
      }
      if (["gps", "approach", "follow"].includes(av)) {
        return travel(id, av, { record: el.dataset.record });
      }
      if (av === "stop") {
        document.querySelector('[data-h="stop-walk"]').click();
        return dialog.close();
      }
      if (av === "camp-survey") {
        const result = content.querySelector("[data-camp-survey]");
        result.textContent = nearbyPitch(command("camp-survey").camp);
        result.hidden = false;
        return;
      }
      if (av === "camp-refresh") return load("pack", "", true);
      if (av === "camp-cancel") return cancelPlacement();
      if (av === "camp-turn") return showPlacement(candidate.id, Number(id));
      if (av === "camp-confirm") {
        command("camp-confirm");
        return hidePlacement();
      }
      if (av === "pitch" || av === "camp-preview") {
        const site = el.closest(".av-camp-sites")?.querySelector("[data-camp-site]")?.value ?? state.campSites[id][0].site;
        const now = command("info");
        if (Math.hypot(now.p[0] - state.p[0], now.p[1] - state.p[1]) > 0.5) {
          load("pack", "", true);
          return notice("Tu as bougé. Arrête-toi et choisis à nouveau ton emplacement.");
        }
        if (av === "camp-preview") return showPlacement(id, Number(site));
        command("pitch", {id, site:Number(site)});
        return dialog.close();
      }
      if (av === "camp-view" || av === "camp-inside" || av === "camp-dream" || av === "camp-fire" || av === "cook") {
        command(av, { id });
        return dialog.close();
      }
      if (av === "fold") {
        const message = state.status.camp?.remaining ? "Montage annulé." : "Abri replié.";
        if (command(av, { id }).departure) return dialog.close();
        load(page, remote, true);
        return notice(message);
      }
      if (av === "wake") {
        command("wake");
        dialog.close();
        idleDialog.close();
        return;
      }
      if (av === "sleep" || av === "half-board" || av === "camp-sleep") {
        const impact = sleepImpact(command("info", { view: "book" }));
        if (impact && (!await confirmImpact({ ...impact, owner: dialog }) || !el.isConnected)) return;
        command(av, av === "camp-sleep" ? { id } : { hours: at("#sleep-hours").valueAsNumber });
        return dialog.close();
      }
      if (av === "nap" || av === "camp-nap") {
        command(av, av === "camp-nap" ? { id } : {});
        return dialog.close();
      }
      if (av === "call") {
        command("rescue", {
          trip: state.trip, fee: state.journey.rescueCost, destination: state.journey.destination.id,
        });
        lastReport = "rescue";
        return dialog.close();
      }
      if (av === "rename") {
        const { createAvatar } = await import("./adventure-avatar.js");
        const avatar = await createAvatar(state.avatar);
        if (avatar) change("avatar", { avatar }, "Pseudo enregistré.");
        return;
      }
      if (av === "pin") {
        if (!await confirmObjective(id)) return;
        compass.aim(null);
        if (!id && !state.here?.guarded && questPage()) {
          command("pin", { id });
          return dialog.close();
        }
        if (questPage()) gear.quest = id || state.journey.pin;
        return change("pin", { id }, id ? "Expédition démarrée." : "Expédition abandonnée.");
      }
      if (av === "decide") {
        command("decide", { choice: id });
        return dialog.close();
      }
      if (av === "serve") {
        const meal = state.pack.shop.find(i => i.id === id && i.kind === "meal");
        if (!meal?.available || id !== at('input[name="meal"]:checked')?.value) return;
        command("buy", { id });
        // A second serving always requires a new selection.
        gear.meal = "";
        const label = meal.name + (meal.sponsored ? " · Offert par le Hérisson" : " · −" + drops(meal.price));
        if (serving("meal", label)) return dialog.close();
        load(page, remote, true);
        return notice(label);
      }
      if (av === "solidarity") return change(av, {}, "Repas solidaire servi");
      if (av === "cup") return change("cup", {}, "Eau du refuge · " + num(state.pack.sipMl) + " ml");
      if (av === "kits") return gear.kit ? toList() : showKit(state.pack.plans?.[0]?.name || "");
      if (av === "kit-close") return toList();
      if (av === "kit-cancel") {
        const previous = gear.kit.name || state.pack.plans[0]?.name;
        return previous ? showKit(previous) : toList();
      }
      if (["kit-new", "kit-update", "save", "load"].includes(av) && !state.here?.guarded)
        return notice("Rejoins un refuge gardé pour modifier ou équiper tes kits.");
      if (av === "kit-new") return showKit("");
      if (av === "kit-base") {
        gear.kit.empty = !gear.kit.empty;
        gear.kit.layout = gear.kit.empty ? {} : currentLayout(state.pack.items);
        return paint(true, "[data-av=kit-base]");
      }
      if (av === "kit-update") return showKit(gear.kit.name, true);
      if (av === "save") {
        const { updating } = gear.kit;
        const kitName = updating ? gear.kit.name : at("#av-config").value.trim();
        if (!updating && (!kitName || state.pack.plans.some(p => p.name === kitName))) {
          at("#av-config").focus();
          return notice(kitName ? "Ce nom de kit existe déjà." : "Donne un nom à ton kit.");
        }
        const invalid = at(".av-kit-choice:has(input:checked) input:invalid");
        if (invalid) return invalid.reportValidity();
        const layout = readKit();
        if (!Object.keys(layout).length) return notice("Sélectionne au moins un objet.");
        command("save", { name: kitName, layout });
        gear.kit = { name: kitName };
        load(page, remote, true);
        return notice(updating ? "Kit mis à jour." : "Kit créé.");
      }
      if (av === "load") {
        // The expedition shortcut uses the reserve snapshot, not the
        // lightweight pack attached to the route.
        const pack = gear.stock || state.pack;
        const plan = pack.plans.find(p => p.name === name);
        if (!plan || plan.error) return notice(plan?.error || "Kit introuvable.");
        const prompt = kitConfirmation(pack.items, plan);
        if (prompt && (await modalChoice(prompt, dialog) !== "apply" || !dialog.open || !el.isConnected)) return;
        if (command("load", { name }).access) return dialog.close();
        gear.kit = null;
        load(page, remote, true);
        return notice(state.pack.busyS ? "Changement d’équipement en cours." : "Kit équipé.");
      }
      if (av === "view-track") {
        if (state.status.room && !await checkDeparture()) return;
        if (state.status.room) command("exit");
        if (live?.camera !== "map") command("explore-view");
        explorer.start(command("info", { view: "map" }), id);
        return dialog.close();
      }
      if (["lantern-on", "lantern-off", "lantern-charge", "fill", "drink", "move", "eat", "light", "battery", "blanket"].includes(av)) {
        const refill = av === "fill" && refillPlan(command);
        if (refill?.impact) {
          if (!await confirmImpact({ ...refill.impact, owner: dialog }) || !el.isConnected) return;
          refill.verify();
        }
        return change(
          av,
          { id, slot, side: el.dataset.side, fromSlot: el.dataset.from, name, bottle: el.dataset.bottle, mode: mode == null ? undefined : Number(mode) },
          {
            fill: "Contenants remplis.",
            drink: "Gorgée prise.",
            eat: el.dataset.bottle && !state.pack.items.find(i => i.id === el.dataset.bottle)?.waterMl ? "Produit ajouté. Remplis le contenant." : id === "pastille-eau" ? "Eau traitée dans le contenant choisi." : el.dataset.bottle ? "Boisson préparée. Bois pour absorber les glucides." : "Apport enregistré.",
            "lantern-charge": "Lanterne rechargée.",
            "lantern-on": "Lanterne allumée.",
            "lantern-off": "Lanterne éteinte.",
            battery: "Batterie remplacée.",
            blanket: "Couverture dépliée. Tu te réchauffes progressivement.",
            light: "Éclairage réglé.",
            move: "Emplacement modifié.",
          }[av],
        );
      }
      if (Object.hasOwn(names, av)) {
        if (dialog.open && (page === "guide" || page === "collections" || page === "outings" || page === "character" || page === "map")) originPage = page;
        if (av === "feats" && el.dataset.feat)
          return load(av, "", false, el.dataset.feat === "1 km" ? "first-km" : "feats", "", el.dataset.feat);
        if (Object.hasOwn(chapters, av)) {
          load(av, "");
          at(".av-pages [aria-current]")?.focus({ preventScroll: true });
          return;
        }
        const target = el.hasAttribute("data-plan-list") ? "" : at(".av-quest-detail")?.dataset.target;
        if (dialog.open && (serviceView(page) || page === "autonomy") && trail.at(-1)?.page === av) return goBack();
        if (dialog.open && (questPage() || serviceView(page) || (page === "report" && serviceView(av)) ||
          (page === "pack" && av === "wardrobe") ||
          page === "refuge" && (serviceView(av) || ["board", "advice"].includes(av)))) {
          trail.push({ page, action: av, quest: gear.quest, target });
        }
        load(av, id, false, av, av === "board" && !singleColumn() ? target : "");
      }
    } catch (error) {
      if (candidate) cancelPlacement();
      else if (!dialog.open) load("book", "");
      notice(error.message);
    }
  }
  let starter = false;
  const room = refugeRoom(action, party, () => command("presence", { event: "self" }).look, roomItems,
    command, () => nightPlan?.id);
  const tutorial = mountTutorial(dialog, (view, km) => {
    if (view === "isard") return load("board", "", false, "board", "isard");
    if (view === "loop" || view === "meadow")
      return load("board", "", false, "board", km || view === "meadow" ? "hospice-2" : "hospice-loop");
    load(view, "");
  }, showControls, name => feed.announce({ kind: "context", name }), () => command("verification").avatar);
  const pins = document.createElement("section");
  pins.id = "av-visited";
  pins.hidden = true;
  pins.setAttribute("aria-label", "Joueurs et lieux sur la carte");
  const players = document.createElement("div");
  const placesLayer = document.createElement("div");
  const placePins = new Map();
  pins.append(players, placesLayer);
  document.body.append(pins);
  const flat = fallbackMap(command, name => feed.announce({ kind: "context", name }), () => tutorial.event("map-pan"));
  const explorer = exploration(flat.control, () => load("map", ""), () => { delete pins.dataset.rev; });
  const placeCard = document.createElement("dialog");
  placeCard.id = "av-place";
  placeCard.setAttribute("aria-labelledby", "av-place-title");
  document.body.append(placeCard);
  placeCard.onclick = e => {
    if (e.target !== placeCard) return;
    const r = placeCard.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) placeCard.close();
  };
  const playerPins = new Map();
  window.addEventListener("adventure-people", ({ detail }) => {
    const visible = new Set();
    for (const peer of detail?.peers || []) {
      if (!peer.outdoors) continue;
      visible.add(peer.id);
      let pin = playerPins.get(peer.id);
      if (!pin) {
        pin = document.createElement("button");
        pin.id = "av-peer-" + peer.id;
        pin.className = "av-player";
        pin.translate = false;
        pin.type = "button";
        pin.setAttribute("aria-haspopup", "dialog");
        pin.append(placeIcon("player"), document.createElement("span"));
        players.append(pin);
        playerPins.set(peer.id, pin);
      }
      setText(pin.lastChild, peer.altitude == null ? peer.name : peer.name + " · " + Math.round(peer.altitude) + " m");
      pin.onclick = () => {
        placeCard.innerHTML = mapPlayer(peer);
        placeCard.querySelector(".av-pin-close").onclick = () => placeCard.close();
        const go = placeCard.querySelector(".av-pin-go");
        if (go) go.onclick = () => {
          try {
            command("presence", { event: "rendezvous", id: peer.id });
            placeCard.close();
          } catch (error) {
            placeCard.querySelector('[role="status"]').textContent = error.message;
          }
        };
        placeCard.showModal();
      };
    }
    for (const [id, pin] of playerPins) {
      if (visible.has(id)) continue;
      pin.remove();
      playerPins.delete(id);
    }
  });
  const wall = document.createElement("dialog");
  let manualPitch;
  wall.className = "av-dialog";
  wall.id = "av-wall";
  wall.setAttribute("aria-labelledby", "av-wall-title");
  document.body.append(wall);
  function goalControl(s, info, rock, cable) {
    if (canWake(s.journal?.rest) && !s.journal.incident && !s.journal.distress)
      return ["wake", "Se réveiller · " + clock(Math.ceil(s.journal.rest.remaining))];
    if (s.idlePaused) return ["resume", resume.textContent];
    if ((rock || cable) && s.paused) return ["resume", "Reprendre"];
    if (info?.checkPack) return ["pack", "Ouvrir le sac"];
    if (rock) return ["rock", wallLabel(rock), rock.action === "rappel"];
    if (cable?.closed) return ["sacs", "Voie fermée · Orage ou vent fort", true];
    if (cable) return ["sacs", cable.active ? "Demi-tour" : cable.forward ? "Sacs · Grimper" : "Sacs · Désescalader"];
    return ["suggest", nextStep(s.journal, s.walkRemaining ?? (s.suspendedWalk ? 0 : null), s.walkName)];
  }

  function wallLabel({ action, section, total, closure, name, ice, belayed, belayedAscent, relay }) {
    if (belayed) return "Assuré · Demi-tour";
    if (relay && partyUI?.relayPartners().some(p => p.active)) {
      const station = section === 0 ? "Pied" : section === total ? "Sommet" : `Relais ${section}`;
      return station + " · Assurage en cours";
    }
    if (belayedAscent) return `Longueur ${section + 1}/${total} · Assuré · Grimper`;
    if (action === "rappel") return "Attends la fin du rappel";
    if (action !== "rest") return "Demi-tour";
    if (section > 0 && section < total) return `Relais ${section} · Choisir`;
    if (closure) return ice ? "Glace fermée · Détails" : "Voie fermée · Détails";
    return section === total ? "Sommet · Descendre" : name + " · Grimper";
  }
  function wallChoices(r) {
    const top = r.section === r.total;
    const relay = r.section > 0 && !top;
    const manual = prairieAvailable(live);
    const kit = r.schoolKit ? "Kit réservé sur place · Garde les mains libres" : r.ice ? "Glace raide · Casque, baudrier et crampons équipés, piolet en main" : `Corde de ${r.rope} m minimum`;
    const closed = r.closure;
    const partners = r.action === "rest" && r.relay && live.journal.size > 1 ? partyUI?.relayPartners() || [] : [];
    const active = partners.find(p => p.active);
    wall.innerHTML = `<header><h2 id="av-wall-title">${esc(r.name)}</h2></header>
      <div class="av-scroll"><p>Voie fictive · ${r.total} longueur${r.total === 1 ? "" : "s"} · ${esc(kit)}</p>
      ${manual ? `<p>Fatigue des bras au départ · <strong data-pitch-fatigue>${armFatigueLabel()}</strong></p>
        <p data-pitch-surface>${surfaceAdvice()}</p>` : ""}
      ${closed ? "<p>" + esc(r.closure) + "</p>" : ""}
      ${relay ? "<p>Repos au relais " + r.section + ". Tu récupères tant que le temps avance.</p>" : ""}
      ${!relay && !r.ice && !r.relay && live.journal.size > 1 ? "<p>Pour assurer, arrête-toi à un mètre au plus du pied ou du sommet, mains libres et kit prêt.</p>" : ""}
      ${partners.length ? `<p>${active ? "Tu assures " + esc(active.name) + ". Si tu pars, l’assurage prend fin." : "Reste ici pour retenir une glissade sur une longueur voisine."}</p>
      ${active ? '<button data-assure="">Arrêter d’assurer</button>' :
        partners.map(p => `<button data-assure="${esc(p.id)}">Assurer ${esc(p.name)}</button>`).join("")}` : ""}
      <p data-ascent-belay role="status" ${r.belayedAscent ? "" : "hidden"}>Assurage confirmé pour la montée.</p>
      <p class="av-notice" role="status" hidden></p></div>
      ${manual ? '<button data-manual-pitch>Grimper prise par prise · 3</button>' : ""}
      ${top || closed ? "" : '<button class="av-primary" data-rock="climb">Grimper la longueur ' + (r.section + 1) + '</button>'}
      ${r.section && !r.ice && (relay || !closed) ? '<button class="av-primary" data-rock="rappel">Descendre en rappel</button>' : ""}
      ${relay || (top && !closed) ? '<button data-rock="downclimb">Désescalader</button>' : ""}
      ${relay && live.journal.size > 1 ? '<button data-belay>Signaler « Suis-moi »</button>' : ""}
      <button value="close">${relay ? "Rester au relais" : "Fermer"}</button>`;
    wall.dataset.closure = r.closure || "";
    wall.showModal();
  }
  function armFatigueLabel() {
    return Math.round(100 * (live.fatigue?.arms ?? 0)) + " %";
  }
  function surfaceAdvice() {
    const surface = wallSurface(live.weather);
    return surface.label + (surface.severity
      ? " · Privilégie les gros bacs. Les prises marquées d’une goutte fatiguent davantage les bras."
      : " · Bonne adhérence des prises.");
  }
  wall.onclick = async e => {
    const button = e.target.closest("button");
    if (!button) return;
    try {
      if (button.hasAttribute("data-manual-pitch")) {
        button.disabled = true;
        const { mountClimb } = await import("./climbing/game.js");
        if (!wall.open || !button.isConnected) return;
        if (!prairieAvailable(live)) throw new Error("Vérifie les conditions au pied de la voie.");
        manualPitch = prairieSession(options => mountClimb(document.body, {
          ...options, readArmFatigue: () => live?.fatigue?.arms, readWeather: () => live?.weather,
        }));
        compass.aim(null);
      }
      if (button.hasAttribute("data-belay") && live.journal.size > 1) {
        window.dispatchEvent(new CustomEvent("adventure-party-gesture", { detail: { gesture: "follow" } }));
      }
      if (button.hasAttribute("data-assure")) {
        partyUI.assure(button.dataset.assure, live.journal.rock?.relay);
      }
      if (button.dataset.rock) {
        command("rock", { rock: button.dataset.rock });
        partyUI?.assure(null);
        compass.aim(null);
      }
      wall.close();
    } catch (error) {
      button.disabled = false;
      const problem = wall.querySelector(".av-notice");
      problem.textContent = error.message;
      problem.hidden = false;
    }
  };
  let sacsPin, rockPins = [], mapPlaces = [];
  placesLayer.addEventListener("click", e => {
    const id = e.target.closest("button")?.dataset.id;
    if (!id) return;
    const known = id === "sacs" ? sacsPin : rockPins.find(p => p.id === id) || explorer.known(id);
    const place = known && !known.visited ? known : command("visited", { id }).place;
    if (!place) return;
    let route;
    const enter = live.journal.door?.id === id && goal.classList.contains("av-enter");
    const direct = ["eau", "ferrata", "rock"].includes(place.kind);
    if (!place.referenceOnly && !direct && !enter && (live.journal.gps || live.journal.door?.ready)) {
      try { route = command("preview", { id }); } catch { /* Distance directe si le calcul est indisponible. */ }
    }
    if (direct) {
      const [x,y] = live.journal.position;
      place.distance = Math.hypot(place.xy[0]-x, place.xy[1]-y);
    }
    placeCard.innerHTML = mapPlace(place, route, enter);
    placeCard.querySelector(".av-pin-close").onclick = () => placeCard.close();
    const go = placeCard.querySelector(".av-pin-go");
    if (!go) return placeCard.showModal();
    const bearing = !enter && known && !known.visited && (!live.journal.gps || direct);
    if (bearing) go.textContent = "Indiquer le cap";
    go.onclick = () => {
      placeCard.close();
      if (bearing) return compass.aim(place);
      if (!enter) travel(id);
      else if (live.journal.door?.id === id && goal.classList.contains("av-enter")) goal.click();
    };
    if (["rock", "ferrata"].includes(place.kind)) {
      const plan = command("wall-plan", { id });
      go.insertAdjacentHTML("beforebegin", wallPlan(plan, live.journal.gps));
      for (const button of placeCard.querySelectorAll("[data-path]")) button.onclick = () => {
        const path = button.dataset.path;
        const status = placeCard.querySelector('[role="status"]');
        status.hidden = false;
        try {
          const preview = command("preview", { id, wall: path });
          const block = preview.access?.firstBlock?.reason || preview.access?.reason;
          if (block) { status.textContent = block; return; }
          if (!window.confirm(button.textContent + " · " + metres(preview.metres) + " · ≈ " + clock(preview.seconds) + " ?")) return;
          placeCard.close();
          travel(id, "gps", { path });
        } catch (error) { status.textContent = error.message; }
      };
    }
    placeCard.showModal();
  });
  function toggleMap() {
    try {
      command("explore-view");
      if (dialog.open) dialog.close();
    } catch (error) {
      if (dialog.open) notice(error.message);
      else load("map", "");
    }
  }
  const compass = navigation(flat.control, toggleMap);
  dialog.addEventListener("change", ({target}) => {
    if (target.matches("select[data-reader]")) {
      readings.set(page, target.value);
      return selectReading(target);
    }
    if (target.matches("[data-score-category]") && gear.scores) {
      gear.scores.category = target.value;
      at("[data-scores]").innerHTML = gear.scores.html;
      return;
    }
    if (target.matches("[data-quest-sort]")) {
      questOrder = gear.order = target.value;
      paint(true, "[data-quest-sort]");
      return;
    }
    if (target.matches(".av-family")) {
      gear.family = target.value;
      for (const section of content.querySelectorAll("[data-family]"))
        section.hidden = section.dataset.family !== target.value;
      return;
    }
    if (target.matches("[data-stage]")) {
      const index = Number(target.dataset.stage);
      draftStages[index] = { id: target.value };
      return editStages(index);
    }
    if (target.matches("[data-night]")) {
      const index = Number(target.dataset.night);
      const stage = draftStages[index];
      stage.stay = target.value === "camp" ? null : { service: target.value, hours: stage.stay?.hours ?? 8 };
      return editStages(index, "night");
    }
    if (target.matches("[data-meals], [data-light]")) {
      const field = target.hasAttribute("data-meals") ? "meals" : "light";
      const index = Number(target.dataset[field]);
      const stage = draftStages[index];
      stage.options = { meals: "dinner", light: "off", ...stage.options, [field]: target.value };
      return editStages(index, field);
    }
    if (target.matches("[data-hours]")) {
      const index = Number(target.dataset.hours);
      const stage = draftStages[index];
      stage.stay = { ...stage.stay, hours: Number(target.value) };
      return editStages(index, "hours");
    }
    if (target.matches("[data-keeper-destination]")) return selectQuest(target.value);
    if (target.matches("[data-camp-site]")) {
      target.closest(".av-camp-sites").querySelector("[data-site-estimate]").textContent =
        target.selectedOptions[0]?.dataset.estimate || "";
    }
  });
  placement.addEventListener("click", action);
  window.addEventListener("adventure-shop-progress", () => {
    if (dialog.open && (page === "shop" || page === "feats" || gear.section === "reserve")) load(page, remote, true);
  });
  window.addEventListener("keydown", event => {
    if (!candidate || event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    placement.querySelector('[data-av="camp-cancel"]').click();
  }, true);
  function moveInventory(op, data, message) {
    try {
      change(op, data, message);
    } catch (error) {
      notice(error.message);
    }
  }
  // The portrait uses a summary. Ask for the same move previews as the pack
  // only when the player starts handling a piece of worn gear.
  const resetInventoryDrag = inventoryDrag(dialog,
    () => page === "character" ? command("info", { view: "pack" }).pack : state?.pack,
    moveInventory, notice);
  dialog.addEventListener("click", action);
  controls.addEventListener("click", action);
  controls.addEventListener("inspect-pocket", ({ detail: id }) => {
    if (dialog.open || !id) return;
    originPage = "";
    load("pack", "");
    if (page === "pack" && state.pack.items.some(item => item.id === id && item.qty)) {
      gear.selected = gear.origin = id;
      paint(true, ".av-info", "selection");
    }
  });
  goal.addEventListener("click", action);
  optics.addEventListener("click", action);
  function readKit() {
    return Object.fromEntries([...dialog.querySelectorAll(".av-kit-choice input:checked")].map(box => {
      const row = box.closest("[data-kit-id]");
      const slot = row.querySelector("select").value;
      const qty = row.querySelector("input[type=number]")?.valueAsNumber ?? 1;
      const split = row.dataset.split && JSON.parse(row.dataset.split);
      return [row.dataset.kitId, kitPlacement(slot, qty, split)];
    }));
  }

  dialog.addEventListener("input", (e) => {
    if (e.target.matches(".av-summit-search")) {
      at(".av-summits").innerHTML = summitChoices(state, e.target.value);
      return;
    }
    const choice = e.target.closest(".av-kit-choice");
    if (choice) {
      const checked = choice.querySelector("input[type=checkbox]").checked;
      choice.querySelector(".av-kit-placement").hidden = !checked;
      const origin = choice.querySelector("[data-current]");
      origin.hidden = checked && origin.dataset.current === choice.querySelector("select").value;
      gear.kit.layout = readKit();
      at(".av-kit-title output").value = Object.keys(gear.kit.layout).length + " / " + state.pack.items.length;
      return;
    }
    if (e.target.id === "sleep-hours") {
      gear.sleepHours = e.target.valueAsNumber;
      if (nightPlan) {
        nightPlan.hours = gear.sleepHours;
        nightPlan.save();
      }
      refreshForecast(content, state, gear);
      const label = sleepLabel(e.target.valueAsNumber, state.nights);
      at(".av-sleep output").value = label;
      e.target.setAttribute("aria-valuetext", label);
      return;
    }
    const field = e.target.dataset.field;
    if (field && e.target.closest(".av-filters")) {
      // Filtering the carried list beside a saved kit leaves its preview open.
      gear.stow = gear.destination = null;
      gear[field] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
      gear.selected = "";
      paint(true, null, "filter");
      at(".av-list").scrollTop = 0;
    }
    if (e.target.matches(".av-search")) at(".av-results").innerHTML = !e.target.value && page === "map" && dialog.hasAttribute("data-layers") ? "" : searchPlaces(state, e.target.value);
  });
  dialog.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter" && event.target.id === "av-config" && !event.isComposing) {
      event.preventDefault();
      at("[data-av=save]")?.click();
    }
  });
  dialog.addEventListener("cancel", (e) => {
    if (state?.status.distress) return e.preventDefault();
    if (!gear.selected && !gear.kit && !gear.storage && !gear.stow && !gear.destination &&
        !hasList() && !trail.length && !((page === "shop" || gear.section === "reserve") && !state.store && sections.pack)) return;
    e.preventDefault();
    goBack();
  });
  dialog.addEventListener("close", () => {
    // close is queued. A new panel may have opened in the meantime.
    if (dialog.open) return;
    closePractice();
    readings.clear();
    trail.length = 0;
    ++serial;
    thumbnails?.disconnect();
    thumbnails = null;
    storageBindings?.abort();
    closeTrial();
    if (dialog.hasAttribute("data-roster") || dialog.hasAttribute("data-gear")) content.replaceChildren();
    notice("");
  });
  dialog.addEventListener("change", (e) => {
    if (e.target.matches('input[name="meal"]')) {
      gear.meal = e.target.value;
      const item = state.pack.shop.find(i => i.id === gear.meal && i.kind === "meal" && i.available);
      at(".av-order").innerHTML = orderButton(item);
      notice("");
      return;
    }
    if (e.target.matches("[data-kit-picker]")) return showKit(e.target.value);
    if (e.target.matches("[data-variant]")) {
      gear.selected = e.target.value;
      paint(true, "[data-variant]", "selection");
    }
    // Search results update on input. Redrawing on blur would replace the
    // selected button between pointerdown and click.
    if (e.target.matches('.av-layer-panel select, .av-layer-panel [type="checkbox"]')) return explorer.change(e.target, state);
  });
  return (s) => {
    const changeSession = !!live?.journal !== !!s?.journal;
    if (changeSession || s?.journal?.distress) cancelChoice();
    live = s;
    sequence.update(s);
    stopSequence.toggleAttribute("hidden", !sequence.remaining);
    if (sequence.remaining) setText(stopSequence, "Annuler la suite · " + sequence.remaining +
      (sequence.remaining > 1 ? " gestes restants" : " geste restant"));
    if (practice && (changeSession || !s?.adventure || page !== "advice" || !dialog.open)) closePractice();
    if (manualPitch && !manualPitch(s)) manualPitch = null;
    const menuOpen = idleDialog.open;
    updateIdle(s, adventurePauseLocked());
    showPauseMenu();
    if (idleDialog.open) {
      if (!menuOpen) pauseError.textContent = "";
      const j = s.journal;
      const inClimb = j?.sacs?.active || j?.rock?.pitch || (j?.rock?.section > 0 && j.rock.section < j.rock.total);
      wake.hidden = !canWake(j?.rest);
      finish.toggleAttribute("hidden", !j?.recording || !!(inClimb || j.rest || j.busy || j.incident || j.distress));
      setText(pauseStatus, pauseError.textContent ? "" : s.journal?.saveError || adventureStatus());
    }
    if (candidate && (!s?.adventure || !s.journal?.campPreview)) hidePlacement();
    if (!s?.journal?.room || nightPlan?.room !== s.journal.room) {
      if (s?.journal) nightPlan?.clear();
      nightPlan = morning = null;
      if (s?.journal?.room) nightPlan = stayPlan(command("verification").avatar, s.journal.room);
    }
    room(s, starter);
    if (s?.adventure) s.map2d = document.documentElement.dataset.renderMode === "2d";
    tutorial.tick(s, page);
    feed.move(dialog.open && page === "report" ? dialog :
      s?.journal?.room ? document.getElementById("av-room") : null, dialog.open ? dialog : null);
    if (s?.adventure && s.journal) feed.update(s);
    onTrail(s);
    if (changeSession) sleepingSkills = sleepForm = null;
    if (!s?.adventure || s.journal?.room) starter = false;
    const overview = s?.adventure && s.camera === "map" && !s.journal?.room;
    const explored = explorer.sync(overview, s?.journal);
    if (!overview && placeCard.open) placeCard.close();
    if (overview && (pins.hidden || pins.dataset.rev !== String(s.journal.rev))) {
      const places = [...(explored || command("visited").places)];
      const { xy, name, routes = [] } = command("sacs-map");
      rockPins = routes.map(r => ({ ...r, kind: "rock" }));
      places.push(...rockPins);
      if (xy) {
        sacsPin = { id: "sacs", xy, kind: "ferrata", name: name || "Via ferrata de Sacs" };
        places.push(sacsPin);
      }
      pins.dataset.rev = String(s.journal.rev);
      mapPlaces = places;
      // Journal updates can fall between map frames. Keep each button's
      // projection and keyboard focus until its place leaves the layer.
      const visible = new Set(places.map(place => place.id));
      for (const [id, pin] of placePins) {
        if (visible.has(id) && !pins.hidden) continue;
        pin.remove();
        placePins.delete(id);
      }
      for (const place of places) {
        const landmark = place.kind === "refuge" || place.kind === "sommet";
        let pin = placePins.get(place.id);
        if (!pin) {
          pin = document.createElement("button");
          pin.id = "av-visit-" + place.id;
          pin.setAttribute("aria-haspopup", "dialog");
          pin.dataset.id = place.id;
          pin.append(placeIcon(place.kind));
          if (landmark) {
            pin.classList.add("av-landmark", "av-" + place.kind);
            if (place.kind === "sommet" && !place.legendary) pin.classList.add("av-peak");
            pin.setAttribute("aria-label", place.name);
            const label = document.createElement("span");
            label.textContent = place.name;
            pin.append(label);
          } else pin.append(place.name);
          pin.title = "Voir la fiche de " + place.name;
          placesLayer.append(pin);
          placePins.set(place.id, pin);
        }
        pin.classList.toggle("av-identified", (!!explored || landmark) && !place.visited);
      }
    }
    const scale = flat.update(s, mapPlaces);
    if (scale) s.journal.mapScale = scale;
    compass.update(s);
    pins.toggleAttribute("hidden", !overview);
    if (changeSession && group) group.then((m) => m?.updateParty(s));
    else syncParty?.(s);
    if (!s?.journal || !s.adventure) {
      objectiveInfo = null;
      paraglider.close();
      if (wall.open) wall.close();
      if (changeSession) feed.clear();
      marker.hidden = optics.hidden = true;
      controls.hidden = true;
      if (dialog.open) dialog.close();
      lastIncident = lastReport = null;
      return;
    }
    const j = s.journal;
    if (returning) {
      returning = false;
      const brief = returnBrief(s);
      if (brief && !s.idlePaused && !adventureRoute && !dialog.open) feed.welcome(brief);
    }
    updateActivity(j);
    updateDirection(s);
    if (!group) enableGroup();
    controls.toggleAttribute("hidden", false);
    marker.toggleAttribute("hidden", !j.sight);
    optics.toggleAttribute("hidden", !j.sight);
    const labelPack = packStatus(j);
    pack.toggleAttribute("hidden", !labelPack);
    setText(pack, labelPack);
    const title = j.cold?.alert ? j.cold.effect + " " + j.cold.advice : "Équipement";
    if (pack.title !== title) pack.title = title;
    pack.classList.toggle("av-low", !!j.cold?.danger || (j.lampPct != null && j.lampPct <= 20));
    gap.toggleAttribute("hidden", !j.ghost);
    setText(gap, j.ghost || "");
    if (j.sight) setText(optics.querySelector("button"), "Identifier ×" + j.sight);
    resume.toggleAttribute("hidden", !s.idlePaused);
    const available = !j.incident && !j.distress && !j.busy && !j.rest && !j.camp && !j.room;
    wing.toggleAttribute("hidden", !available || !j.paraglider || !!j.sight || !!j.rock || !!j.sacs?.active);
    const cable = available && !s.idlePaused && j.sacs;
    const rock = available && !s.idlePaused && j.rock;
    if (wall.open && (rock?.action !== "rest" || changeSession || wall.dataset.closure !== (rock.closure || ""))) wall.close();
    if (wall.open) {
      wall.querySelector("[data-ascent-belay]").toggleAttribute("hidden", !rock.belayedAscent);
      const fatigue = wall.querySelector("[data-pitch-fatigue]");
      if (fatigue) setText(fatigue, armFatigueLabel());
      const surface = wall.querySelector("[data-pitch-surface]");
      if (surface) setText(surface, surfaceAdvice());
    }
    const support = available && !s.idlePaused && !s.fall && s.quick?.equipment?.handActivity === "En appui";
    const info = passageInfo(rock, cable, support, j.entryEquipped, j.offRoute);
    const [action, label, disabled = false] = goalControl(s, info, rock, cable);
    showPassage(passage, goal, info, rock || cable);
    goal.toggleAttribute("disabled", disabled);
    if (goal.dataset.av !== action) goal.dataset.av = action;
    goal.classList.toggle("av-enter", !!j.door?.ready && !s.idlePaused && !j.incident && !j.camp && !j.busy && !j.rest);
    goal.toggleAttribute("hidden", !label);
    setText(goal.firstElementChild, sequence.progress && j.packAccess ? sequence.progress + " · " + label : label);
    const refuge = label === "Entrer au refuge" || label.startsWith("Vers la porte ·") ||
      (j.goal?.guarded && label.startsWith("Rejoindre ·"));
    goal.lastElementChild.toggleAttribute("hidden", !!j.quest || !refuge);
    setText(controls.querySelector("b"), j.guide ? "∞" : String(j.drops));
    if (paraglider.opened && j.incident && !j.distress) return;
    if (j.distress) {
      if (paraglider.opened) paraglider.close();
      if (!dialog.open || !at(".av-distress")) load("rescue", "");
      const timer = at(".av-distress");
      if (timer) {
        timer.textContent = clock(Math.ceil(j.distress.remaining));
        at("[data-av=sos-pause]").textContent = s.paused ? "Reprendre" : "Pause";
        at("[data-av=call]").disabled = j.distress.remaining <= 0;
      }
      lastReport = null;
      lastIncident = null;
      return;
    }
    if (lastReport === "rescue" || (dialog.open && at(".av-distress"))) {
      // The room opens above the distress prompt. Put the result on top.
      lastReport = null;
      dialog.close();
      if (j.room && !j.rest) {
        const destination = state.journey.destination.name;
        load("report", "");
        if (state.journey.last?.died) showReturnFlight(dialog, destination);
      }
      return;
    }
    if (!j.incident && lastIncident?.kind === "gut" && page === "incident" && dialog.open) dialog.close();
    if (j.incident && !lastIncident) load("incident", "");
    else if (changeSession && adventureRoute && !j.incident && !dialog.open)
      load("map", "");
    lastIncident = j.incident;
    if (j.rest) morning = null;
    if (j.rest && sleepForm == null && s.vitals?.current)
      sleepForm = Math.round(formReading(s.vitals).value / 10);
    if (j.rest?.kind === "sleep" && !sleepingSkills)
      sleepingSkills = command("info", { view: "athlete" }).journey.skills;
    if (j.wake) {
      lastReport = "sleep";
      if (dialog.open) dialog.close();
      return;
    }
    // A night can finish while the game is closed. An early wake leaves the
    // outing open, so a previous report must not be presented as a new one.
    if (j.justWoke && (changeSession || lastReport === "sleep") && !j.rest && !j.incident) {
      morning = j.room ? { before: sleepForm, after: condition(s.vitals), scene: s.scene,
        daylightS: s.daylightS, weather: s.weather } : null;
      load("report", "");
      for (const skill of state.journey.skills) {
        const previous = sleepingSkills?.find(old => old.name === skill.name);
        if (previous && skill.active > previous.active)
          feed.announce({ kind: "skill", name: skill.name + " · " + skill.active, amount: 0 });
      }
    }
    if (!j.rest) sleepingSkills = null;
    if (!j.rest && sleepForm != null) {
      if (!j.incident && s.vitals?.current && dialog.open)
        notice(`Forme · ${sleepForm} % → ${Math.round(formReading(s.vitals).value / 10)} %`);
      sleepForm = null;
    }
    lastReport = j.rest?.kind;
    if (dialog.open) {
      if (page === "rescue") {
        const risk = at("[data-ascent-risk]");
        if (risk) {
          const progress = ascentAtRisk(j);
          setText(risk, progress);
          risk.parentElement.hidden = !progress;
        }
      }
      if (page === "character" || page === "athlete" || page === "feats") refreshProgress(j);
      if (page === "outings") {
        if (!!state.status.recording !== !!j.recording) return load("outings", "", true);
        if ((j.trip && state.trip !== j.trip) || state.status.climbRev !== j.climbRev) return load("outings", "", true);
        if (state.status.rev !== j.rev) {
          const fresh = command("info", { view: "book" });
          state.status = fresh.status;
          state.journey = fresh.journey;
          setText(at("[data-earned]"), drops(fresh.journey.earned));
          const highlights = at("[data-highlights]");
          const html = journalHighlights(fresh.journey, feed.moments);
          if (highlights && highlights.innerHTML !== html) refreshPanel(highlights, html);
        }
        state.status.recording = j.recording;
        setText(at("[data-trip-label]"), activityLabel(j.recording));
        setText(at("[data-trip]"), j.recording ? activitySummary(j.recording) : "");
      }
      if (page === "book") {
        if (state.status.rev !== j.rev || state.status.mapped !== j.mapped || state.status.room !== j.room) {
          if (state.status.mapped !== j.mapped || state.status.room !== j.room) load("book", "", true);
          else {
            const fresh = command("info", { view: "book" });
            const changed = ["guideCount", "pendingReturn", "pin", "ascentPaid"].some(key =>
              state.journey[key] !== fresh.journey[key]) || state.journey.animals?.length !== fresh.journey.animals?.length ||
              suggestChallenge(state)?.name !== suggestChallenge(fresh)?.name;
            state = fresh;
            if (changed) paint(true);
            else {
              const goals = at("[data-goals]");
              if (goals) refreshPanel(goals, milestones(fresh.journey));
            }
          }
        }
        updateAdvice();
        const distance = at("[data-target-distance]");
        if (distance && j.objective) setText(distance, metres(j.objective.distance) + " à vol d’oiseau");
        const ascent = at("[data-ascent]");
        if (ascent) {
          ascent.value = j.climbed ?? s.ascent;
          setText(at("[data-ascent-left]"), ascentLeft(ascent.value));
        }
        const mission = at(".av-mission");
        const html = journalMission(j, s, state.journey.pin);
        if (mission && mission.dataset.last !== html) {
          refreshPanel(mission, html);
          mission.dataset.last = html;
        }
      }
      at("#av-balance").textContent = j.guide ? "∞" : j.drops;
      if (serviceView(page)) refreshReadings(content, s.vitals, page);
      if (page === "wardrobe" && gear.updated !== Math.floor(s.scene / 12)) {
        gear.updated = Math.floor(s.scene / 12);
        refreshWardrobe(content, s.vitals, roomItems(), j.effect);
      }
      if (at(".av-remain")) at(".av-remain").textContent = j.rest ? clock(Math.ceil(j.rest.remaining)) : "Terminé";
      const busy = at("[data-gear-time]");
      if (busy) busy.textContent = gearTime(j.busyLabel, j.busy);
      if (page === "pack" && gear.section === "pack" && j.lampPct != null) {
        // The first drain makes a spare usable even while the reading rounds up to 100 %.
        const worn = i => i.kind === "lamp" && i.slot === "worn" && i.qty;
        const canReplace = state.status.lampPct === 100 && state.pack.items.find(worn)?.chargeFull &&
          (j.lampPct < 100 || s.quick?.equipment?.items?.find(worn)?.chargeFull === false);
        if (canReplace || j.lampPct !== state.status.lampPct || j.lamp !== state.status.lamp) {
          state.pack = command("info", { view: "pack" }).pack;
          state.status.lampPct = j.lampPct;
          state.status.lamp = j.lamp;
          const reading = at("[data-lamp-reading]");
          if (reading) setText(reading, lampReading(j.lamp, j.lampPct));
          // Leave searches and active drags alone when only the reading changes.
          if ((j.lampPct === 0 && at(".av-detail [data-av=light]")) || (canReplace && at(".av-detail [data-av=battery]")))
            paint(true, null, "selection");
          const editor = canReplace && at(".av-sequence");
          if (editor) editor.outerHTML = sequenceEditor(state, gear.steps);
        }
      }
      if (j.camp?.lantern) {
        const time = lanternTime(j.camp.lantern.remaining);
        for (const label of dialog.querySelectorAll(".av-lantern-time"))
          if (label.textContent !== time) label.textContent = time;
      }
      const cooking = at("[data-cook-time]");
      if (cooking && j.camp?.cooking) cooking.textContent = clock(Math.ceil(j.camp.cooking.remaining / ADVENTURE_SPEED));
      const countdown = at("[data-camp-time]");
      if (countdown && j.camp?.remaining) countdown.textContent = clock(Math.ceil(j.camp.remaining / ADVENTURE_SPEED));
      const campChanged = page === "pack" && (state.status.camp?.id !== j.camp?.id ||
        state.status.campFire !== j.campFire ||
        state.status.camp?.lantern?.id !== j.camp?.lantern?.id ||
        state.status.rest?.kind !== j.rest?.kind ||
        !!state.status.camp?.cooking !== !!j.camp?.cooking ||
        !!state.status.camp?.remaining !== !!j.camp?.remaining);
      const coldChanged = page === "pack" && (state.status.cold?.label !== j.cold?.label ||
        !!state.status.cold?.blanket !== !!j.cold?.blanket);
      const questChanged = questPage() && (!!state.status.busy !== !!j.busy || state.status.size !== j.size || state.status.waiting !== j.waiting ||
        !!state.status.rest !== !!j.rest || state.status.guarded !== j.guarded);
      const minute = Math.floor((s.scene || 0) / 60);
      let menuChanged = page === "kitchen" && gear.minute !== minute;
      // Ne pas recréer le curseur en pleine manipulation à chaque minute de jeu.
      if ((page === "dorm" || page === "bench") && gear.minute !== minute && state.here) {
        gear.minute = minute;
        const fresh = command("info", { view: page });
        menuChanged = state.here.meal !== fresh.here?.meal;
        if (!menuChanged && page === "dorm") {
          state.nights = fresh.nights;
          refreshForecast(content, state, gear, true);
        }
      }
      const serviceChanged = serviceView(page) && (!!state.status.rest !== !!j.rest ||
        !!state.status.busy !== !!j.busy || state.status.guarded !== j.guarded ||
        state.journey.guide !== j.guide || state.journey.drops !== j.drops || menuChanged);
      // The passport can be restored before lake and pass labels finish loading.
      const planChanged = page === "autonomy" && (state.status.planStep !== j.planStep ||
        state.status.rev !== j.rev && state.stages.saved.names.includes(null));
      if (planChanged || serviceChanged || questChanged || campChanged || coldChanged || state?.status?.at !== j.at || (state?.status?.busy && !j.busy)) load(page, remote, true);
    }
  };
}

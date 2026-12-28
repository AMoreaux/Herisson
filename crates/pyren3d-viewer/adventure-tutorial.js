import { advice, cues, fieldAdvice, tipText } from "./adventure-guide.js";

const firstHut = "refuge:way/63820853";
const distance = s => s.journal.lifetime?.[0] ?? 0;
const fresh = (created = false) => ({ mode: created ? "welcome" : "off", step: 1, tips: created, seen: [] });

export function readProgress(storage, key) {
  try {
    const p = JSON.parse(storage.getItem(key));
    if (["welcome", "playing", "paused", "off", "finished", "choice"].includes(p?.mode) &&
        Number.isInteger(p.step) && p.step >= 1 && p.step <= 10 && Array.isArray(p.seen))
      return p;
  } catch { /* The guide remains available without persistent preferences. */ }
  return fresh();
}

// Only committed actions and live game state advance a lesson. Never move the
// walker, accept a quest or alter a saved character on the player's behalf.
export function advance(p, s, event = "") {
  const j = s.journal;
  if (event === "start" || (event === "restore" && p.mode === "playing")) {
    if (p.mode !== "paused" && p.mode !== "playing") {
      Object.assign(p, { step: 1, drank: false, departed: false, origin: distance(s) });
    }
    // A refill may have happened with the lesson suspended. During normal
    // play the HUD can still show the pre-drink volume until the next tick.
    if (p.step === 5 && p.drank && s.capacity > 0 && s.water >= s.capacity) p.step++;
    if (event === "start") p.small = false;
    Object.assign(p, { mode: "playing", heading: j.heading, camera: s.camera, intensity: s.intensity });
    return true;
  }
  if (p.mode !== "playing") return false;
  const before = p.step;
  if (event === "skip") p.step++;
  const angle = Math.abs(j.heading - p.heading) % 360;
  if (p.step === 1 && (event === "map-pan" || Math.min(angle, 360 - angle) >= 5 || s.camera !== p.camera)) p.step++;
  if (p.step === 2 && distance(s) >= p.origin + 3) p.step++;
  const approaching = s.walkRemaining != null && ["Hospice de France", "La Rencluse"].includes(s.walkName);
  if (p.step === 3 && (j.door || j.room || approaching)) p.step++;
  if (p.step === 4 && j.room) p.step++;
  if (p.step === 5 && event === "drink") {
    p.drank = true;
    return true;
  }
  if (p.step === 5 && event === "fill" && p.drank) p.step++;
  if ((p.step === 5 || p.step === 6) && event === "loop") {
    p.departed = true;
    p.step = 7;
  }
  if (p.step === 7 && before !== 7) p.intensity = s.intensity;
  if (p.step === 7 && s.intensity !== p.intensity) p.step++;
  if (p.step === 8 && event === "book") p.step++;
  if (p.step === 9 && distance(s) >= 1000 && event === "feats") p.step++;
  if (p.step === 10 && j.room && event === "outings" && !j.recording) p.step++;
  if (p.step > 10) {
    p.step = 10;
    p.mode = event === "skip" ? "finished" : "choice";
  }
  return before !== p.step || p.mode !== "playing";
}

const button = (action, text) => `<button type="button" data-lesson="${action}">${text}</button>`;
const badge = '<img src="assets/app/mark.png" alt="" width="32" height="32">';
const book = '#av-quick [data-av="book"]';
const close = '[data-av="close"]';
const storageView = ".av-equipment:not([data-selected]), .av-storage";

const loopDetail = '.av-quest-detail[data-target^="hospice-"]';

// Follow the preparation actions on the selected loop. Never point to an
// override, a suggested alternative or a route on another card.
function departureLesson(detail, recording) {
  const action = detail?.querySelector('[data-av="light"], .av-depart > .av-launch > .av-primary')?.dataset.av;
  const target = loopDetail + ' .av-depart > .av-launch > .av-primary';
  switch (action) {
    case "light":
      return ["Éclaire le chemin", "Règle la frontale pour la partie de nuit. Vérifie son autonomie avant de partir.", loopDetail + ' [data-av="light"]'];
    case "quest-pack":
      return ["Prépare ton sac", "Vérifie ce qui manque. Choisis Préparer mon sac pour compléter tes provisions ou ton équipement.", target];
    case "quest-ready":
      if (detail.querySelector('[data-av="fill"]'))
        return ["Refais le plein", "Remplis tes flasques avant le départ.", loopDetail + ' [data-av="fill"]'];
      if (detail.querySelector('.av-provisioning :is(.av-quick-item, [data-av="prepare"])'))
        return ["Complète ton sac", "Vérifie les quantités et le coût avant de choisir tes provisions et ton matériel.", loopDetail + ' .av-provisioning :is(.av-quick-item, [data-av="prepare"])'];
      if (detail.querySelector(".av-short"))
        return ["Vérifie le matériel", "Ouvre Équipement pour corriger les éléments signalés avant le départ.", loopDetail + ' [data-av="pack"]'];
      return ["Vérifie ton équipement", "Contrôle le matériel conseillé, puis choisis Retour à l’expédition pour revoir le trajet.", target];
    case "bench":
      return ["Repose-toi", "Compare la sieste gratuite et la nuit au dortoir avant d’entreprendre la boucle.", target];
    case "gps":
      return ["Choisis ton départ", recording?.paused
        ? "Ton enregistrement est en pause. Reprends-le au départ ou garde la pause pendant le guidage."
        : recording ? "Ton enregistrement continue. Choisis Sortir et suivre l’itinéraire."
        : "Choisis Suivre et enregistrer pour garder un bilan dès le premier pas, ou Suivre seulement pour le guidage seul.", target];
    default:
      return ["Prépare ton départ", "Consulte la boucle du refuge et vérifie les conditions de départ.", '[data-av="quest"][data-id^="hospice-"]'];
  }
}

export function lesson(p, s, page, touch, detail) {
  const j = s.journal;
  const km = distance(s) >= 1000;
  const moving = s.walkRemaining != null;
  switch (p.step) {
    case 1:
    case 2:
      if (j.room) return ["Retrouve le sentier", "Sors du refuge pour essayer la caméra et les déplacements.", '[data-av="exit"]'];
      if (s.map2d && p.step === 1) return ["Explore la carte", touch ? "Glisse sur la carte. Pince pour zoomer." : "Fais glisser la carte pour la déplacer. Zoome avec la molette."];
      if (s.map2d) return ["Avance", (touch ? "Touche" : "Clique sur") + " la carte à quelques mètres du point orange."];
      if (p.step === 2) return ["Fais quelques pas", touch ? "Touche le sol loin du personnage ou utilise le joystick pour avancer de trois mètres." : "Clique sur le sol ou avance de trois mètres avec les flèches ou ZQSD."];
      return ["Regarde autour de toi", (touch ? "Glisse sur le paysage pour tourner. Pince pour zoomer." : "Fais glisser le paysage pour tourner. Zoome avec la molette.") +
        " Tu peux aussi changer de vue" + (touch ? "." : " avec C."), touch ? "#rh-mobile-view" : "#rh-view-toggle"];
    case 3:
      if (j.goal && moving && s.walkName !== "À vue")
        return ["Trouve le refuge", "Choisis Arrêter le trajet, puis Rejoindre pour te diriger vers le refuge.", '[data-h="stop-walk"]'];
      if (j.goal && s.suspendedWalk && !moving)
        return ["Trouve le refuge", "Annule l’itinéraire en attente pour rejoindre le refuge.", "#rh-cancel-route"];
      if (s.map2d && j.goal) return ["Va au refuge", "Choisis Rejoindre pour suivre le sentier.", "#av-goal"];
      return ["Trouve le refuge", j.goal ? "La boussole ouvre la carte. La flèche orange indique le cap. Choisis Rejoindre pour marcher automatiquement." : "Approche d’un refuge gardé en suivant un sentier. Tu peux aussi choisir un lieu sur ta carte.", j.goal ? "#av-goal" : s.map2d ? ".av-dial" : "#rh-view-toggle"];
    case 4:
      if (s.map2d && moving && !j.door?.ready) return ["Suis le guidage", "À l’arrivée, choisis Entrer au refuge.", "#av-goal"];
      return ["Entre au refuge", j.door?.ready ? "Entre pour recevoir ton kit. Le gardien propose des trajets, la cuisine des repas et le dortoir une nuit de repos." :
        moving ? "Le guidage te mène au refuge. Une direction manuelle l’interrompt. À l’arrivée, rejoins la porte pour entrer." :
        "Suis la flèche orange. Utilise Rejoindre ou Vers la porte, puis Entrer au refuge.", "#av-goal"];
    case 5:
      if (page === "pack") {
        if (detail?.matches?.(storageView)) {
          if (p.drank && detail.querySelector('[data-av="fill"]'))
            return ["Refais le plein", "Remplis tous tes contenants gratuitement au refuge.", '.av-equipment [data-av="fill"]'];
          const bottle = ':is([data-tutorial-bottle], [data-kind="bottle"])';
          const sheet = ':is(.av-arrange, .av-storage) [data-av="pick"]' + bottle;
          if (detail.querySelector(sheet))
            return ["Ouvre la fiche de la flasque", p.drank ? "Choisis Fiche pour refaire le plein." : "Choisis Fiche, puis Boire une gorgée.", sheet];
          const flask = bottle + '[data-av="stow"]';
          if (!detail.querySelector(flask) && detail.querySelector(".av-filters")) {
            const clear = '[data-av="clear"]';
            return ["Retrouve ta flasque", "Efface les filtres pour retrouver ta flasque.",
              detail.querySelector(clear) ? clear : '[data-av="find-gear"]'];
          }
          return ["Sélectionne ta flasque", "Dans Équipement, sélectionne ta flasque puis ouvre sa fiche.", flask];
        }
        if (detail?.matches?.(".av-detail[data-item]") && !detail.querySelector(p.drank ? '[data-av="fill"]' : '[data-av="drink"]'))
          return ["Retrouve ta flasque", "Reviens à Équipement et sélectionne ta flasque.", 'header [data-av="back"]'];
        if (!p.drank) return ["Prends une gorgée", "Choisis ta flasque puis Boire une gorgée. Regarde le volume restant.", '[data-av="drink"], [data-tutorial-bottle]'];
        if (detail?.querySelector('[data-av="fill"]'))
          return ["Refais le plein", "Choisis Remplir gratuitement pour faire le plein de toutes tes flasques.", '.av-detail [data-av="fill"]'];
        return ["Refais le plein", "Dans la liste, choisis Remplir d’eau. Le plein est gratuit au refuge.", '[data-av="fill"], .av-sheet-close'];
      }
      return ["Découvre ton kit", "Vérifie ta tenue et ta flasque. Garde un encas en poche pour le prendre en marchant.",
        detail ? '.hut-gift [data-av="pack"]' : null, detail ? "" : button("pack", "Voir mon kit")];
    case 6: {
      const loop = km ? "Boucle des prairies" : "Boucle de l’Hospice";
      if (page === "board" || page === "advice") {
        if (!detail && j.room === firstHut)
          return ["Choisis ta randonnée", "Ouvre la fiche de la boucle pour vérifier la durée et préparer ton sac.", '[data-av="quest"][data-id="' + (km ? "hospice-2" : "hospice-loop") + '"]', button("loop", loop)];
        return departureLesson(detail, j.recording);
      }
      if (page === "bench" || page === "dorm")
        return ["Choisis ton repos", "La sieste repose le mental. La nuit aide aussi tes jambes et termine la sortie. Reviens à la fiche quand tu es prêt.", '[data-av="back"]'];
      if (page) return ["Prépare ton départ", "Ferme ce panneau pour choisir ta première boucle au refuge.", close];
      return ["Choisis ta randonnée", j.room === firstHut ? "Le gardien propose une boucle sans GPS. Les succès débloquent du matériel, les gouttes paient les provisions." : "Reviens à l’Hospice de France pour préparer la boucle. Si tu explores ailleurs, tu peux passer cette étape.", '[data-av="first-loop"], [data-av="board"]',
        j.room === firstHut ? button("loop", loop) : ""];
    }
    case 7:
      return ["Ajuste ton effort", "Modifie la consigne" + (touch ? " dans les jauges" : " avec le curseur ou J et K") + ". Observe ton pouls et ta fatigue. Surveille aussi l’eau et la température.", "#rh-power"];
    case 8:
      return ["Explore à ton rythme", "Ouvre le Carnet. Dans Collections, retrouve les lieux et les animaux découverts. Chacun rapporte des gouttes.", book];
    case 9:
      if (km) return ["1 km cumulé", "Tous tes pas comptent, même hors enregistrement. Ouvre Exploits pour voir le sac de 5 L.", page === "collections" ? '[data-av="feats"]' : '[data-av="collections"]', button("feats", "Exploits")];
      if (page) return ["Cap sur 1 km", "Ferme le carnet pour retrouver ta marche et l’enregistrement dans Activité et guidage.", close];
      if (j.recording?.paused) return ["Enregistrement en pause", "Tes pas comptent pour le kilomètre. Choisis Reprendre l’enregistrement pour inclure la suite dans ton bilan.", '[data-action="resume"]'];
      if (j.recording) return ["Cap sur 1 km", "Le point orange indique que tu enregistres ta sortie. Retrouve son profil dans Activité et guidage."];
      return ["Cap sur 1 km", "Tes pas comptent toujours. Pour garder un bilan à partir d’ici, choisis Enregistrer ma sortie.", '[data-action="start"]'];
    case 10:
      if (j.room && page === "outings" && j.recording)
        return ["Ta sortie " + (j.recording.paused ? "est en pause" : "est en cours"), "Choisis Terminer et voir le bilan pour la sauvegarder. Pour la poursuivre, ferme le Journal.", '[data-av="finish-outing"]'];
      return j.room ? ["Retrouve tes sorties", "Ouvre le Journal pour consulter tes bilans. Seules les sorties enregistrées et terminées y figurent. Une nuit complète applique ta progression.", '[data-av="outings"]', button("outings", "Journal")] :
        ["Retour au refuge", "Suis le chemin jusqu’à la porte et entre. Si tu enregistres une sortie, Terminer ouvre son bilan. Ton expédition peut continuer.", page ? close : "#av-goal"];
  }
}

// Presence already filters hidden players. Retain neither their profile nor their position.
export function nearbyEncounter(detail) {
  return !!(detail?.online && !detail.flying && detail.peers?.some(p =>
    p.id && p.id !== detail.self && p.nearby && p.outdoors && p.altitude == null));
}

export function mountTutorial(dialog, open, showControls, notify, readAvatar) {
  const panel = document.createElement("section");
  panel.id = "av-tutorial";
  panel.setAttribute("aria-label", "Guide de l’aventurier");
  panel.setAttribute("aria-live", "polite");
  const touch = matchMedia("(pointer: coarse)");
  let key, live, page, lastStep, lastHTML, highlighted;
  let inStorage = false, expandStorage = false;
  let owner, created = false, nearby = false, guidedMeeting = false;
  let p = fresh(), tip, expires = 0, nextTip = 0;
  function save() {
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(p)); } catch { /* Session only. */ }
  }
  function reset() {
    owner = document.body.dataset.account;
    const avatar = readAvatar();
    // Account-only preferences cannot be attributed to a restored character.
    key = owner && avatar ? "herisson.guide.v2." + JSON.stringify([owner, avatar]) : null;
    p = created || !key ? fresh(created) : readProgress(localStorage, key);
    if (created) save();
    else event("restore");
    created = false;
    lastStep = null;
    tip = null;
    nextTip = 0;
    hide();
  }
  function leave() {
    nearby = guidedMeeting = false;
    live = null;
    key = null;
    hide();
  }
  // Restoring a snapshot can replace the walker between two HUD frames.
  window.addEventListener("adventure-joined", ({ detail }) => {
    leave();
    created = detail.created;
  });
  window.addEventListener("adventure-people", ({ detail }) => {
    nearby = nearbyEncounter(detail);
    if (!nearby) guidedMeeting = false;
  });
  window.addEventListener("adventure-online", ({ detail }) => {
    if (!detail.online) nearby = guidedMeeting = false;
  });
  function currentTip() {
    const now = performance.now();
    const active = cues(live, nearby);
    if (tip && (now >= expires || !active.includes(tip))) tip = null;
    if (!tip && now >= nextTip) {
      tip = active.find(id => !p.seen.includes(id));
      if (!tip) return;
      if (tip === "people" && nearby) guidedMeeting = true;
      p.seen.push(tip);
      save();
      expires = now + 14000;
      nextTip = now + 45000;
    }
    return tip;
  }
  const keepVisible = new ResizeObserver(() => {
    // Keep the highlighted flask or refill button clear of the edge of the list.
    highlighted?.scrollIntoView({ block: highlighted.closest(".av-equipment .av-list") ? "center" : "nearest" });
  });
  function mark(el) {
    if (el === highlighted) return;
    keepVisible.disconnect();
    highlighted?.removeAttribute("data-lesson-target");
    highlighted = el;
    el?.setAttribute("data-lesson-target", "");
    if (page === "pack" && el?.matches('[data-av="pick"], [data-av="stow"], [data-av="fill"], [data-av="drink"]'))
      keepVisible.observe(el.closest(".av-info, .av-list, .av-arrange, .av-storage") || dialog);
  }
  function hide() {
    mark(null);
    panel.remove();
  }
  function event(name) {
    if (live && advance(p, live, name)) save();
  }
  function handle(action) {
    if (!live) return;
    if (action === "start" || action === "skip") advance(p, live, action);
    else if (action === "tips") {
      p.tips = !p.tips;
      tip = null;
    } else if (action === "stop") {
      if (p.mode === "welcome") showControls?.("free");
      p.mode = "off";
    } else if (action === "pause") {
      p.mode = "paused";
      notify("Reprends le tutoriel dans Carnet › Guide");
    } else if (action === "fold" && inStorage) expandStorage = !expandStorage;
    else if (action === "fold") p.small = !p.small;
    else if (action === "dismiss") tip = null;
    else {
      if (p.mode === "choice") p.mode = "finished";
      if (action === "guide") tip = null;
      save();
      hide();
      if (action === "free") dialog.close();
      else open(action, distance(live) >= 1000);
      return;
    }
    save();
    if (action === "start" && dialog.open) dialog.close();
    if (dialog.open && dialog.querySelector(".trail-guide")) open("guide");
    else draw();
  }
  panel.onclick = e => {
    const control = e.target.closest("[data-lesson]");
    if (control) {
      e.stopPropagation();
      handle(control.dataset.lesson);
    }
  };
  function draw() {
    const j = live.journal;
    if (!dialog.open) page = "";
    const host = dialog.open ? dialog : j.room ? document.getElementById("av-room") : document.body;
    if (page === "guide" || j.incident || j.distress || j.rest || live.idlePaused || j.sight ||
        j.campPreview || j.evening || j.wake || j.dream || live.fall || live.camera === "map" && !j.room)
      return hide();
    const step = p.mode === "playing" ? p.step : p.mode === "welcome" ? 0 : null;
    if (step !== lastStep && host === document.body && step != null) showControls?.(step);
    if (host === document.body || step == null) lastStep = step;
    let html, target;
    const waiting = p.mode === "playing" && p.step === 9 && !p.small && distance(live) < 1000 && j.recording && !j.recording.paused;
    const available = !["playing", "choice", "welcome"].includes(p.mode) || waiting;
    if (available && p.tips && host === document.body && !live.paused && (waiting || !fieldAdvice(live)) && currentTip()) {
      const [title] = advice[tip];
      const text = tipText(tip, live);
      html = `<strong>${title}</strong><p>${text}</p><div>${button("guide", "Ouvrir le guide")}${button("dismiss", "Compris")}</div>`;
    } else if (p.mode === "welcome") {
      if (host !== document.body) return hide();
      html = `<div class="trail-brand">${badge} Mes premiers pas dans les Pyrénées</div>
        <h2>Bienvenue à l’Hospice de France</h2>
        <p>Je suis le gardien du refuge. Rejoins-moi pour récupérer ton équipement, puis pars pour ta première boucle de 1,14 km.</p>
        <p>Tu peux reprendre le tutoriel dans Carnet › Guide.</p>
        <div>${button("start", "Commencer le tutoriel")}${button("stop", "Explorer librement")}</div>`;
    } else if (p.mode === "choice") {
      html = `<div class="trail-brand">${badge} ${p.departed ? "Bravo, te voilà de retour !" : "Le mot du gardien"}</div>
        <h2>Quelle sera ta prochaine aventure ?</h2>
        <div>${j.room === firstHut ? button("meadow", "Boucle des prairies") : ""}${button("isard", "Observer un isard")}${button("summit", "Choisir un sommet")}${button("free", "Explorer librement")}</div>`;
    } else if (p.mode === "playing") {
      if (page && !["book", "pack", "board", "advice", "collections", "feats", "outings"].includes(page)) return hide();
      const storage = page === "pack" && host.querySelector(storageView);
      inStorage = !!storage;
      if (!inStorage) expandStorage = false;
      const folded = inStorage ? !expandStorage : p.small;
      const detail = step === 6 && dialog.open ? dialog.querySelector(loopDetail)
        : step === 5 ? storage || host.querySelector(page === "pack" ? ".av-detail" : ".hut-gift:not([hidden])") : null;
      const [title, body, selector, extra = ""] = lesson(p, live, page, touch.matches, detail?.getClientRects().length ? detail : null);
      if ((!folded || inStorage) && selector) {
        const matches = [...host.querySelectorAll(selector)].filter(el => el.getClientRects().length);
        target = matches.find(el => el.matches('[data-av="drink"], .av-anchor, [data-av="fill"]')) || matches[0];
      }
      html = `<div class="trail-line"><strong>${p.step}/10 · ${title}</strong>
        <button data-lesson="fold" aria-expanded="${!folded}" aria-label="${folded ? "Développer" : "Réduire"} le tutoriel">${folded ? "+" : "−"}</button></div>
        ${folded ? "" : `<progress value="${p.step}" max="10" aria-label="Étape"></progress><p>${body}</p>
          <div>${extra}${button("skip", "Passer l’étape")}${button("pause", "Suspendre le tutoriel")}</div>`}`;
    } else return hide();
    if (target !== highlighted && step === 6 && target?.closest(loopDetail) && !target.closest(".av-depart"))
      target.scrollIntoView({ block: "nearest" });
    mark(target);
    if (panel.parentElement !== host) {
      if (host === document.body) host.append(panel);
      else host.querySelector("header").after(panel);
    }
    if (panel.dataset.mode !== p.mode || lastHTML !== html) {
      const focused = panel.contains(document.activeElement) && document.activeElement.dataset.lesson;
      panel.dataset.mode = p.mode;
      lastHTML = html;
      panel.innerHTML = html;
      if (focused) (panel.querySelector('[data-lesson="' + focused + '"]') || panel.querySelector("button"))?.focus({ preventScroll: true });
      panel.scrollTop = 0;
    }
  }
  function tick(s, view) {
    if (!s?.adventure || !s.journal) {
      if (live) leave();
      return;
    }
    const joined = !live || owner !== document.body.dataset.account;
    live = s;
    if (joined) reset();
    page = dialog.open ? view : "";
    if (!p.tips && ["off", "paused", "finished"].includes(p.mode)) return hide();
    // The first route is a page named "start", not a request for a lesson.
    event(["book", "feats", "outings"].includes(page) ? page : "");
    draw();
  }
  function trailContext() {
    if (!p.tips || dialog.open || panel.isConnected || live?.camera === "map") return null;
    return { nearby: nearby && !guidedMeeting && !live?.journal?.partners?.length };
  }
  return { tick, event, handle, progress: () => p, trailContext };
}

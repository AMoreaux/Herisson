import { advice, cues, tipText } from "./adventure-guide.js";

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
  if (p.step === 1 && (Math.min(angle, 360 - angle) >= 5 || s.camera !== p.camera)) p.step++;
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
  if (p.step === 10 && j.room && event === "outings") p.step++;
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

export function lesson(p, s, page, touch) {
  const j = s.journal;
  const km = distance(s) >= 1000;
  const moving = s.walkRemaining != null;
  switch (p.step) {
    case 1:
    case 2:
      if (j.room) return ["Retrouve le sentier", "Sors du refuge pour essayer la caméra et les déplacements.", '[data-av="exit"]'];
      if (p.step === 2) return ["Fais quelques pas", touch ? "Touche le sol loin du personnage ou utilise le joystick pour avancer de trois mètres." : "Clique sur le sol ou avance de trois mètres avec les flèches ou ZQSD."];
      return ["Regarde autour de toi", (touch ? "Glisse sur le paysage pour tourner. Pince pour zoomer." : "Fais glisser le paysage pour tourner. Zoome avec la molette.") +
        " Tu peux aussi changer de vue" + (touch ? "." : " avec C."), touch ? "#rh-mobile-view" : "#rh-view-toggle"];
    case 3:
      return ["Trouve le refuge", j.goal ? "La boussole ouvre la carte. La flèche orange indique le cap. Choisis Rejoindre pour marcher automatiquement." : "Approche d’un refuge gardé en suivant un sentier. Tu peux aussi choisir un lieu sur ta carte.", j.goal ? "#av-goal" : "#rh-view-toggle"];
    case 4:
      return ["Entre au refuge", j.door?.ready ? "Entre pour recevoir ton kit. Le gardien propose des trajets, la cuisine des repas et le dortoir une nuit de repos." :
        moving ? "Le guidage te mène au refuge. Une direction manuelle l’interrompt. À l’arrivée, rejoins la porte pour entrer." :
        "Suis la flèche orange. Utilise Rejoindre ou Vers la porte, puis Entrer au refuge.", "#av-goal"];
    case 5:
      if (page === "pack") return p.drank
        ? ["Refais le plein", "Reviens à la liste et choisis Remplir d’eau. Le plein est gratuit au refuge.", '[data-av="fill"], .av-sheet-close']
        : ["Prends une gorgée", "Choisis ta flasque puis Boire une gorgée. Regarde le volume restant.", '[data-av="drink"], [data-tutorial-bottle]'];
      return ["Découvre ton kit", "Vérifie ta tenue et ta flasque. Garde un encas en poche pour le prendre en marchant.", '[data-av="pack"]', button("pack", "Mon équipement")];
    case 6: {
      const loop = km ? "Boucle des prairies" : "Boucle de l’Hospice";
      if (page === "board" || page === "advice") return ["Prépare ton départ", "Vérifie durée, dénivelé et provisions. Choisis Sortir et suivre l’itinéraire, puis confirme le changement de trajet si demandé.", '[data-av="gps"][data-id^="hospice-"]'];
      if (page) return ["Ton sac est prêt", "Ferme ce panneau pour choisir ta première boucle au refuge.", close];
      return ["Choisis ta randonnée", j.room === firstHut ? "Le gardien propose une boucle sans GPS. Les succès débloquent du matériel, les gouttes paient les provisions." : "Reviens à l’Hospice de France pour préparer la boucle. Si tu explores ailleurs, tu peux passer cette étape.", '[data-av="first-loop"], [data-av="board"]',
        j.room === firstHut ? button("loop", loop) : ""];
    }
    case 7:
      return ["Ajuste ton effort", "Modifie la consigne" + (touch ? " dans les jauges" : " avec le curseur ou J et K") + ". Observe ton pouls et ta fatigue. Surveille aussi l’eau et la température.", "#rh-power"];
    case 8:
      return ["Explore à ton rythme", "Ouvre le Carnet. Dans Collections, retrouve les lieux et les animaux découverts. Chacun rapporte des gouttes.", book];
    case 9:
      return km ? ["Ton premier kilomètre", "Consulte tes exploits. Au refuge, tu peux retirer un sac de 5 L dans le coffre.", page === "collections" ? '[data-av="feats"]' : '[data-av="collections"]', button("feats", "Exploits")] :
        ["Cap sur 1 km", "Continue à marcher. " + (page ? "Ferme le carnet. Pour garder un bilan, choisis Enregistrer ma sortie dans Activité et guidage." : j.recording ? "Le point orange indique que tu enregistres la sortie. Tu peux suivre son profil dans Activité et guidage." : "Les kilomètres comptent toujours. Pour garder un bilan, choisis Enregistrer ma sortie."), page ? close : '[data-action="start"]'];
    case 10:
      return j.room ? ["Retrouve tes sorties", "Ouvre le Journal pour consulter tes bilans. Seules les sorties enregistrées et terminées y figurent. Une nuit complète applique ta progression.", '[data-av="outings"]', button("outings", "Journal")] :
        ["Retour au refuge", "Suis le chemin jusqu’à la porte et entre. Si tu enregistres une sortie, Terminer ouvre son bilan. Ton expédition peut continuer.", page ? close : "#av-goal"];
  }
}

export function mountTutorial(dialog, open, showControls, notify, readAvatar) {
  const panel = document.createElement("section");
  panel.id = "av-tutorial";
  panel.setAttribute("aria-label", "Guide de l’aventurier");
  panel.setAttribute("aria-live", "polite");
  const touch = matchMedia("(pointer: coarse)");
  let key, live, page, lastStep, lastHTML, highlighted;
  let owner, created = false, nearby = false;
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
    nearby = false;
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
    nearby = detail?.peers?.some(peer => peer.nearby && peer.outdoors) ?? false;
  });
  window.addEventListener("adventure-online", ({ detail }) => {
    if (!detail.online) nearby = false;
  });
  function currentTip() {
    const now = performance.now();
    const active = cues(live, nearby);
    if (tip && (now >= expires || !active.includes(tip))) tip = null;
    if (!tip && now >= nextTip) {
      tip = active.find(id => !p.seen.includes(id));
      if (!tip) return;
      p.seen.push(tip);
      save();
      expires = now + 14000;
      nextTip = now + 45000;
    }
    return tip;
  }
  function mark(el) {
    if (el === highlighted) return;
    highlighted?.removeAttribute("data-lesson-target");
    highlighted = el;
    el?.setAttribute("data-lesson-target", "");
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
    } else if (action === "fold") p.small = !p.small;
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
    const waiting = p.mode === "playing" && p.step === 9 && !p.small && distance(live) < 1000 && j.recording;
    const available = !["playing", "choice", "welcome"].includes(p.mode) || waiting;
    if (available && p.tips && host === document.body && !live.paused && currentTip()) {
      const [title] = advice[tip];
      const text = tipText(tip, live);
      html = `<strong>${title}</strong><p>${text}</p><div>${button("guide", "Ouvrir le guide")}${button("dismiss", "Compris")}</div>`;
    } else if (p.mode === "welcome") {
      if (host !== document.body) return hide();
      html = `<div class="trail-brand">${badge} Mes premiers pas dans les Pyrénées</div>
        <h2>Bienvenue à l’Hospice de France</h2>
        <p>Je suis le gardien du refuge. Rejoins-moi pour récupérer ton équipement, puis pars pour ta première boucle de 1,14 km.</p>
        <div>${button("start", "Commencer le tutoriel")}${button("stop", "Explorer librement")}</div>`;
    } else if (p.mode === "choice") {
      html = `<div class="trail-brand">${badge} ${p.departed ? "Bravo, te voilà de retour !" : "Le mot du gardien"}</div>
        <h2>Quelle sera ta prochaine aventure ?</h2>
        <div>${j.room === firstHut ? button("meadow", "Boucle des prairies") : ""}${button("isard", "Observer un isard")}${button("summit", "Choisir un sommet")}${button("free", "Explorer librement")}</div>`;
    } else if (p.mode === "playing") {
      if (page && !["book", "pack", "board", "advice", "collections", "feats", "outings"].includes(page)) return hide();
      const [title, body, selector, extra = ""] = lesson(p, live, page, touch.matches);
      if (!p.small && selector) {
        const matches = [...host.querySelectorAll(selector)].filter(el => el.getClientRects().length);
        target = matches.find(el => el.matches('[data-av="drink"], .av-anchor, [data-av="fill"]')) || matches[0];
      }
      html = `<div class="trail-line"><strong>${p.step}/10 · ${title}</strong>
        <button data-lesson="fold" aria-label="${p.small ? "Développer" : "Réduire"} le tutoriel">${p.small ? "+" : "−"}</button></div>
        ${p.small ? "" : `<progress value="${p.step}" max="10" aria-label="Étape"></progress><p>${body}</p>
          <div>${extra}${button("skip", touch.matches ? "Passer" : "Passer l’étape")}${button("pause", "Suspendre")}</div>`}`;
    } else return hide();
    if (target !== highlighted && page === "pack" && target?.matches('[data-av="fill"], [data-av="drink"]'))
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
    event(page);
    draw();
  }
  return { tick, event, handle, progress: () => p };
}

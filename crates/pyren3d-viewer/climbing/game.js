import { footing, hint, move, options, pressure, probe, rest, routes, shift, start, syncArmFatigue, syncSurface, tick } from "./engine.js";
import { slippery } from "./grip.js";
import { createScene } from "./scene.js";
import { mountWall } from "./wall.js";

const labels = { lh: "Main gauche", rh: "Main droite", lf: "Pied gauche", rf: "Pied droit" };
const limbs = Object.keys(labels);
const grips = { reglette: "réglette", plat: "plat", pince: "pince", bac: "bac" };
const paths = {
  back: "M20 12H4m7-7-7 7 7 7",
  down: "m6 9 6 6 6-6",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2Q12 12 12 14m0 3v.2",
  pause: "M8 5v14m8-14v14",
  hint: "M9 17c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9Zm1 4h4",
  guide: "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  timer: "M20 14a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 14l3-4M10 2h4M19 5l1 1",
  hand: "M6 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v9l2-2c2-2 4 0 2 2l-5 6q-2 2-5 2c-5 0-7-4-8-7l-2-5q0-3 3-1Z",
  foot: "M6 4h7v4l3 5 5 2q2 1 1 5H3v-6Zm-3 13h19m-8-6-3 2m5 0-2 2",
  check: "m5 12 4 4L20 5",
  retry: "M3 11a9 9 0 1 1 2 7M3 4v7h7",
};
const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const clock = seconds => [Math.floor(seconds / 60), Math.floor(seconds % 60)]
  .map(n => String(n).padStart(2, "0")).join(":");
const height = metres => metres.toFixed(1).replace(".", ",") + " m";

// The notebook belongs to practice on this device. No Aventure save or verified result.
export function notebook(owner, route, result) {
  const key = "herisson.prairie.v1." + owner + "." + route.id;
  try {
    if (!owner) return null;
    const saved = Number(localStorage.getItem(key));
    const best = Number.isSafeInteger(saved) && saved > 0 ? saved : null;
    if (result?.status !== "won" || (best && best <= result.moves)) return best;
    localStorage.setItem(key, String(result.moves));
    return result.moves;
  } catch { return null; }
}

function layout(adventure) {
  return `<canvas tabindex="0" aria-label="Rocher de la prairie. Choisis un membre de 1 à 4, puis une prise avec les flèches. Entrée pour saisir."></canvas>
    <header>
      <button data-op="leave" aria-label="${adventure ? "Retour à l’Aventure" : "Accueil"}">${icon("back")}</button>
      <button class="pc-route" data-op="routes" ${adventure ? "disabled" : ""}>
        <b></b><span>${adventure ? '<small aria-live="polite"></small>' : '<small>Rocher de la prairie</small>'}
          <strong></strong></span>${adventure ? "" : icon("down")}
      </button>
      <button data-op="guide" aria-label="Conseils écrits" aria-pressed="true" title="Afficher ou masquer les conseils écrits">${icon("guide")}</button>
      <button data-op="help" aria-label="Comment grimper">${icon("help")}</button>
      <button data-op="pause" aria-label="Pause">${icon("pause")}</button>
    </header>
    <aside class="pc-load" aria-label="Fatigue des avant-bras">
      <small>Fatigue des bras</small>
      ${["lh","rh"].map((arm,i) => `<button data-arm="${arm}" aria-label="Délayer le bras ${i ? "droit" : "gauche"}">
        <b>${i ? "D" : "G"}</b><span><i></i></span><output>0 %</output><em>Délayer</em></button>`).join("")}
    </aside>
    <aside class="pc-height">
      <strong></strong><span> / 11 m</span><div><i></i></div>
      <small>${icon("timer")}<time></time><b></b></small>
    </aside>
    <footer>
      <div class="pc-tip" role="status"></div>
      <div class="pc-deck">
        <div class="pc-limbs">${limbs.map((limb,i) => `<button data-limb="${limb}" aria-label="${labels[limb]}">
          ${icon(i < 2 ? "hand" : "foot")}<span>${i < 2 ? "Main" : "Pied"} ${i%2 ? "D" : "G"}</span><kbd>${i+1}</kbd></button>`).join("")}</div>
        <label>Bassin<input type="range" min="-100" max="100" step="5" value="0" aria-label="Décaler le bassin"><span class="pc-feet"></span></label>
        <button data-op="hint">${icon("hint")}Indice</button>
      </div>
    </footer>
    <section class="pc-overlay" hidden><div role="dialog" aria-modal="true" aria-labelledby="pc-title"></div></section>`;
}

export function mountClimb(root, config) {
  if (config.adventure) return mountSchool(root, config);
  let dispose = mountWall(root, config, () => {
    dispose = mountSchool(root, config);
  });
  return () => dispose();
}

function mountSchool(root, { owner, adventure = false, readArmFatigue, readWeather, onExit, onProgress }) {
  const dialog = document.createElement("dialog");
  dialog.id = "prairie-climb";
  dialog.className = "prairie";
  dialog.setAttribute("aria-label", "Escalade · Rocher de la prairie");
  dialog.innerHTML = layout(adventure);
  root.append(dialog);
  dialog.showModal();
  const find = selector => dialog.querySelector(selector);
  const canvas = find("canvas"), overlay = find(".pc-overlay"), panel = overlay.firstElementChild;
  const tip = find(".pc-tip"), slider = find("input");
  const arms = [...dialog.querySelectorAll("[data-arm]")];
  const load = find(".pc-load");
  const buttons = [...dialog.querySelectorAll("[data-limb]")];
  const scene = createScene(canvas, find("footer"));
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const feet = find(".pc-feet");
  let state, initialHeight, limb, targets, focus, drag, pelvis, frame, last, screen, disposed = false;
  let guide = true;

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", hide);
    scene.destroy();
    dialog.close();
    dialog.remove();
  }
  function exit() {
    dispose();
    onExit(state.status);
  }
  function refresh() {
    find(".pc-route strong").textContent = state.route.name;
    find(".pc-route b").textContent = state.route.grade;
    find(".pc-height b").textContent = state.moves + (state.moves === 1 ? " geste" : " gestes");
    find(".pc-height strong").textContent = height(state.height);
    find(".pc-height i").style.width = 100 * state.height / state.route.top + "%";
    for (const button of buttons) button.setAttribute("aria-pressed", button.dataset.limb === limb);
    balance();
    meters();
  }
  function balance(contact) {
    const stance = contact ? { ...state, ...(contact.linked ?? contact.stance) } : state;
    slider.value = Math.round(stance.shift * 100);
    const text = Math.round(footing(stance) * 100) + " % sur les pieds";
    if (feet.textContent !== text) feet.textContent = text;
  }
  function meters() {
    if (adventure) {
      const base = Math.round(100 * state.expeditionFatigue) + "%";
      if (load.style.getPropertyValue("--expedition") !== base) {
        load.style.setProperty("--expedition", base);
        load.setAttribute("aria-description", "Fatigue commune de l’expédition · " + base);
      }
    }
    for (const button of arms) {
      const percent = Math.round(100 * state.fatigue[button.dataset.arm]);
      const output = button.querySelector("output");
      if (output.value === percent + " %") continue;
      output.value = percent + " %";
      button.querySelector("i").style.width = percent + "%";
      button.toggleAttribute("data-danger", percent >= 75);
    }
    const timer = find("time"), elapsed = clock(state.seconds);
    if (timer.textContent !== elapsed) timer.textContent = elapsed;
  }
  function select(key, id) {
    limb = key;
    targets = options(state, limb);
    focus = targets.find(p => p.id === id);
    tip.textContent = focus ? labels[limb] + " sur " + grips[focus.kind] + " à " + height(focus.z)
      + (slippery(state.surface, focus) ? " · Prise glissante" : "")
      : !targets.length ? "Aucune prise à portée. Déplace un autre membre."
      : labels[limb] + (guide ? " · Cherche une prise à portée." : " · Cherche un appui sur la roche.");
    refresh();
  }
  function showSurface() {
    dialog.dataset.surface = state.surface.id;
    find(".pc-route small").textContent = "Aventure · " + state.surface.label;
  }
  function begin(route) {
    state = start(route, readArmFatigue?.(), adventure ? readWeather?.() : undefined);
    if (adventure) showSurface();
    initialHeight = state.height;
    resume();
    const first = hint(state);
    select(first.limb, guide ? first.holdId : undefined);
    if (guide) tip.textContent = labels[limb] + " · Cherche un rebord et tire vers le bas.";
  }
  function place(hold, pull, step) {
    const previous = state.precise;
    const error = move(state, limb, hold?.id, pull, step?.id);
    refresh();
    if (error) {
      tip.textContent = error;
      return;
    }
    const precise = state.precise > previous;
    if (state.status !== "playing") return finish();
    const gain = (state.height - initialHeight) / (state.route.top - initialHeight);
    onProgress?.(Math.max(0, Math.min(1, gain)));
    const next = hint(state);
    select(next?.limb ?? limb, guide && state.moves < 4 ? next?.holdId : undefined);
    if (state.height === state.route.top) tip.textContent = "Pose les deux mains sur les prises à 11 m.";
    else if (step) tip.textContent = "Main et pied enchaînés · " + labels[limb] + " à déplacer.";
    else if (state.moves === 1 && guide && next?.limb === "lf") tip.textContent = "Pied gauche · Appuie sur la prise et pousse vers le bas.";
    else if (state.moves === 2 && guide) tip.textContent = "Une fois la main en appui, enchaîne le pied.";
    else if (precise) tip.textContent = "Appui précis · " + labels[limb] + " à déplacer.";
  }

  function show(name, title, content) {
    cancelGesture();
    screen = name;
    overlay.hidden = false;
    for (const el of dialog.children) el.inert = el !== overlay;
    panel.innerHTML = `<small>Rocher de la prairie · 11 m</small><h2 id="pc-title">${title}</h2>${content}`;
    panel.scrollTop = 0;
    panel.querySelector("button").focus({preventScroll:true});
  }
  function resume() {
    screen = "";
    overlay.hidden = true;
    for (const el of dialog.children) el.inert = false;
    panel.replaceChildren();
    last = performance.now();
    canvas.focus({preventScroll:true});
  }
  const action = (op, label, primary = false) =>
    `<button data-op="${op}" class="${primary ? "pc-primary" : ""}">${label}</button>`;
  function choose() {
    show("routes", "Choisir une voie", `<p>Moulinette · 40 prises par voie. Changer de voie relance l’essai.</p>`
      + routes.map((route,i) => {
        const best = notebook(owner, route);
        return `<button data-route="${i}"><b>${route.grade}</b> ${route.name}
          ${best ? "<span>" + best + " mvts " + icon("check") + "</span>" : ""}</button>`;
      }).join("") + action("resume", "Retour"));
  }
  function finish() {
    const won = state.status === "won";
    const best = !adventure && notebook(owner, state.route, state);
    const summary = `<p>${state.route.name} · ${state.route.grade}<br>${height(state.height)} · ${state.moves} mouvements · ${clock(state.seconds)}
      <br>${state.precise} appui${state.precise === 1 ? "" : "s"} précis${state.precise ? " · Économie de force sur ces gestes." : ""}</p>`;
    show("result", won ? "Voie enchaînée !" : "Prise lâchée", summary + (adventure
      ? action("exit", won ? "Finir la longueur en Aventure" : "Revenir au pied en Aventure", true)
      : (best ? `<p>Record local · ${best} mouvements</p>` : "") +
        action("retry", icon("retry") + " Réessayer", true) + action("routes", "Choisir une voie") + action("exit", "Accueil")));
  }
  function pause() {
    show("pause", "En pause", action("resume", "Reprendre", true) +
      (adventure ? "" : action("retry", "Recommencer")) + action("leave", adventure ? "Quitter la grimpe manuelle" : "Accueil"));
  }
  function help() {
    show("help", "Comment grimper", `<p>Amène les deux mains à 11 m. Choisis une main ou un pied, puis touche un relief à portée. Tu peux aussi glisser le membre jusqu’à la prise.</p>
      <p><b>Teste la prise.</b> Garde le doigt sur la roche et tire la prise vers ton épaule ou pousse avec le chausson. Si ça glisse, réduis la force ou change d’angle. Reviens au centre pour renoncer.</p>
      <p><b>Enchaîne sans lever le doigt.</b> Quand la main tient, continue le mouvement vers une prise de pied. Le pied du même côté monte dans le même geste. Au clavier, appuie sur F pour parcourir les appuis pendant la traction.</p>
      <p><b>Transfère ton poids.</b> Glisse le bassin pour te redresser ou te décaler, même avec un deuxième doigt. Monte les pieds. Délaye un bras avant 100 % de fatigue pour éviter la chute.</p>
      <p>L’œil active ou masque les conseils écrits.</p>
      <p><b>Clavier</b> · 1 à 4 pour les membres, flèches pour viser, Entrée pour saisir. Maintiens Espace et ajuste l’effort avec les flèches. Relâche pour valider. ZQSD pour le bassin, Échap pour la pause.</p>
      ${adventure ? `<p>Les conseils indiquent les prises glissantes. Vise les gros bacs et fais des gestes courts. L’indice tient compte de l’adhérence.</p>
        <p>En bleu, la fatigue des bras en Aventure (${Math.round(state.expeditionFatigue * 100)} %). Délaye jusqu’à ce niveau. Pour récupérer davantage, repose-toi au pied.</p>
        <p>Gagne de la hauteur pour avancer en Aventure. Une chute déclenche la descente.</p>` : ""}`
      + action("resume", "Grimper", true));
  }
  function hide() {
    if (document.hidden && !screen) pause();
  }
  document.addEventListener("visibilitychange", hide);
  function back() {
    if (!screen) pause();
    else if (screen === "result") exit();
    else if (state.status !== "playing") finish();
    else resume();
  }
  dialog.oncancel = e => { e.preventDefault(); back(); };
  dialog.onclick = e => {
    const b = e.target.closest("button");
    if (!b) return;
    cancelGesture();
    const { op, route, limb: key, arm } = b.dataset;
    if (key) {
      select(key);
      canvas.focus({preventScroll:true});
    }
    if (arm) {
      const error = rest(state, arm);
      if (!error) scene.shakeOut(arm, state.moves);
      tip.textContent = error || "Bras délayé · L’autre bras prend le relais.";
      meters();
    }
    if (route != null) begin(routes[route]);
    if (op === "routes") choose();
    if (op === "resume") back();
    if (op === "pause") pause();
    if (op === "help") help();
    if (op === "guide") {
      guide = !guide;
      b.setAttribute("aria-pressed", guide);
      select(limb);
      tip.textContent = guide ? "Conseils activés · Teste la prise avant de tirer."
        : "Conseils désactivés · Cherche les reliefs. Indice reste disponible.";
      canvas.focus({preventScroll:true});
    }
    if (op === "hint") {
      const next = hint(state);
      if (next) {
        select(next.limb, next.holdId);
        canvas.focus({preventScroll:true});
      } else tip.textContent = "Essaie de revenir sur une prise précédente.";
    }
    if (op === "leave") {
      if (!state.moves && !adventure) return exit();
      show("leave", "Quitter la voie ?", `<p>${adventure ? "Tu reprendras avec les commandes habituelles de l’Aventure." : "Cet essai ne sera pas enregistré."}</p>`
        + action("resume", "Continuer", true) + action("exit", "Quitter"));
    }
    if (op === "exit") exit();
    if (op === "retry") begin(state.route);
  };
  function cancelGesture() {
    if (!drag && !pelvis) return;
    drag = pelvis = null;
    select(limb, focus?.id);
  }
  function preview() {
    const contact = drag?.hold && probe(state, limb, drag.hold.id, drag.pull);
    if (drag) drag.contact = contact;
    if (!contact) return balance();
    const { force, slip, precise, target } = contact;
    let advice;
    if (drag.linking) {
      if (!contact.steps.includes(drag.step)) drag.step = undefined;
      if (drag.step) {
        const next = probe({ ...state, ...contact.stance }, contact.foot, drag.step.id);
        contact.linked = next.stance;
      }
      advice = drag.step ? "Relâche pour enchaîner main et pied."
        : contact.steps.length ? labels[contact.foot] + " · Choisis une prise de pied."
        : "L’appui a changé. Reviens sur la main.";
    } else if (force > pressure.limit) advice = "Trop fort · Rapproche-toi de la prise.";
    else if (slip) advice = "Ça glisse · Change d’angle.";
    else if (drag.tested && force <= pressure.rest) advice = "Relâche pour renoncer.";
    else if (precise && contact.steps.length) {
      advice = drag.id === "keyboard" ? "Appui précis · F pour enchaîner le pied."
        : guide ? "Relâche ou pose aussi le chausson." : "Relâche ou enchaîne le pied.";
    } else if (precise) advice = "Appui précis · Relâche pour le charger.";
    else if (force > pressure.high) advice = "Allège un peu l’appui.";
    else if (force > pressure.rest) advice = "Ça tient · Ajuste ton geste ou relâche.";
    else {
      const verb = limb[1] === "h" ? "Tire" : "Pousse";
      advice = verb + (guide && limb[1] === "h" ? " vers ton épaule." : " doucement vers le bas.");
    }
    balance(contact);
    const name = grips[target.kind];
    const text = name[0].toUpperCase() + name.slice(1) + " · " + advice;
    if (tip.textContent !== text) tip.textContent = text;
  }
  function applyPull(x, y) {
    drag.pull = { x, y };
    if (Math.hypot(x, y) > pressure.rest) drag.tested = true;
    preview();
  }
  function pullTo(p) {
    const x = (p.x - drag.start.x) / drag.radius, y = (p.y - drag.start.y) / drag.radius;
    const force = Math.hypot(x, y);
    // Sample the crossing even when a fast stroke skipped the arc between
    // two events. Keep its direction while the same finger guides the foot.
    if (limb[1] === "h" && !drag.linking && force > pressure.high && drag.contact.force < pressure.low) {
      // Intersect the sampled stroke with the unit circle at full pressure.
      const prev = drag.pull ?? { x: 0, y: 0 };
      const dx = x - prev.x, dy = y - prev.y;
      const d2 = dx * dx + dy * dy, dot = dx * prev.x + dy * prev.y;
      const t = (Math.sqrt(dot * dot + d2 * (1 - drag.contact.force ** 2)) - dot) / d2;
      applyPull(prev.x + t * dx, prev.y + t * dy);
    }
    if (force > pressure.high && drag.contact.steps.length && y > 0) drag.linking = true;
    if (drag.linking && force > 1.15) {
      drag.pointer = p;
      drag.step = closest(drag.contact.steps, p, drag.hit + 5);
      preview();
      return;
    }
    drag.linking = false;
    drag.pointer = drag.step = undefined;
    applyPull(x, y);
  }
  function release() {
    const { hold, pull, tested, contact, linking, step } = drag;
    if ((tested && contact?.force <= pressure.rest) || (linking && !step)) return cancelGesture();
    drag = pelvis = null;
    place(hold, tested ? pull : undefined, step);
  }
  function transfer(x, z) {
    shift(state, x, z);
    preview();
  }
  slider.oninput = () => transfer(slider.valueAsNumber / 100, state.extension);
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (screen || e.target === slider || e.ctrlKey || e.metaKey || e.altKey) return;
    const index = ["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(e.code);
    const key = e.key.toLowerCase();
    if (["z", "w", "a", "q", "s", "d"].includes(key)) {
      const dx = key === "d" ? 1 : key === "q" || key === "a" ? -1 : 0;
      transfer(state.shift + dx * .2, state.extension + (dx ? 0 : key === "s" ? -.2 : .2));
    } else if (e.code === "Space" && e.target === canvas && focus) {
      if (!drag && !e.repeat) {
        drag = { id: "keyboard", hold: focus, radius: 46 };
        applyPull(0, 0);
      }
    } else if (drag?.id === "keyboard" && key === "f" && drag.contact.steps.length) {
      const { steps } = drag.contact;
      drag.step = steps[(steps.indexOf(drag.step) + 1) % steps.length];
      drag.linking = true;
      preview();
    } else if (drag?.id === "keyboard" && e.key.startsWith("Arrow")) {
      drag.linking = false;
      drag.step = undefined;
      const { x, y } = drag.pull;
      const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      applyPull(x + dx * .2, y + (dx ? 0 : e.key === "ArrowUp" ? -.2 : .2));
    } else if (drag || pelvis) return;
    else if (index >= 0) select(limbs[index]);
    else if (e.key.startsWith("Arrow") && targets.length) {
      const delta = ["ArrowUp", "ArrowRight"].includes(e.key) ? 1 : -1;
      const i = focus ? targets.indexOf(focus) + delta : 0;
      select(limb, targets[(i + targets.length) % targets.length].id);
    } else if (e.key === "Enter" && e.target === canvas && focus) place(focus);
    else return;
    e.preventDefault();
    if (!screen) canvas.focus();
  };
  dialog.onkeyup = e => {
    if (e.code === "Space" && drag?.id === "keyboard") {
      e.preventDefault();
      release();
    }
  };
  canvas.onblur = () => {
    if (drag?.id === "keyboard") cancelGesture();
  };

  const point = e => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  function closest(points, p, radius) {
    let best;
    for (const candidate of points) {
      const q = scene.project(candidate);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < radius) {
        best = candidate;
        radius = d;
      }
    }
    return best;
  }
  canvas.onpointerdown = e => {
    if (screen || e.button !== 0 || (drag && pelvis)) return;
    const p = point(e);
    const radius = e.pointerType === "touch" ? 33 : 25;
    const hip = drag?.contact?.linked?.hip ?? drag?.contact?.stance.hip ?? state.hip;
    const contacts = { ...state.contacts, hip };
    const contact = closest([...Object.values(contacts), ...targets], p, radius);
    if (drag && contact !== contacts.hip) return;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus({preventScroll:true});
    if (contact === contacts.hip) {
      pelvis ??= { id: e.pointerId, start: p, shift: state.shift, extension: state.extension };
      return;
    }
    const key = Object.keys(contacts).find(k => contacts[k] === contact);
    if (key) select(key);
    // Pressing a hold anchors the fingers there. Sliding from that point
    // changes the force, never the chosen hold. A limb drag is free to roam.
    const maxPull = canvas.clientHeight < 520 ? 28 : e.pointerType === "touch" ? 40 : 48;
    drag = { id: e.pointerId, start: p, key, hit: radius, radius: maxPull,
      hold: key ? undefined : contact, anchored: !!contact && !key };
    if (drag.anchored) preview();
  };
  canvas.onpointermove = e => {
    const p = point(e);
    if (pelvis?.id === e.pointerId) {
      transfer(pelvis.shift + (p.x - pelvis.start.x) / 65, pelvis.extension - (p.y - pelvis.start.y) / 65);
      return;
    }
    if (drag?.id !== e.pointerId) return;
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if (drag.anchored) return pullTo(p);
    if (Math.hypot(dx, dy) < 5 && !drag.pointer) return;
    drag.pointer = p;
    drag.hold = closest(targets, p, drag.hit + 5);
    preview();
    tip.textContent = drag.hold ? "Relâche pour prendre appui." : "Approche-toi d’une prise.";
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (drag?.id === e.pointerId || pelvis?.id === e.pointerId) cancelGesture();
  };
  canvas.onpointerup = e => {
    if (pelvis?.id === e.pointerId) {
      pelvis = null;
      return;
    }
    if (drag?.id !== e.pointerId) return;
    if (drag.key && !drag.pointer) return cancelGesture();
    const p = point(e);
    if (drag.anchored) pullTo(p);
    else drag.hold = closest(targets, p, drag.hit + 5);
    release();
  };

  function draw(now) {
    // Limit canvas work on high-refresh screens, including during an expedition.
    const interval = !reduced.matches && (drag || pelvis || scene.moving(now)) ? 14 : 31;
    if (now - last < interval && frame != null) {
      frame = requestAnimationFrame(draw);
      return;
    }
    const elapsed = Math.max(0, Math.min(0.25, (now - last) / 1000));
    last = now;
    if (!screen) {
      if (adventure) {
        syncArmFatigue(state, readArmFatigue?.());
        if (syncSurface(state, readWeather?.())) {
          showSurface();
          if (drag) preview();
          else select(limb, focus?.id);
        }
      }
      tick(state, elapsed);
      meters();
      if (state.status !== "playing") finish();
    }
    if (!screen || screen === "result") {
      scene.draw(state, { limb: pelvis && !drag ? "hip" : limb, targets,
        dragging: !!(drag || pelvis), pointer: drag?.pointer, radius: drag?.radius,
        contact: drag?.contact, anchor: drag?.anchored ? drag.start : undefined,
        linking: drag?.linking, step: drag?.step, reducedMotion: reduced.matches });
    }
    frame = requestAnimationFrame(draw);
  }
  begin(routes[0]);
  draw(performance.now());
  return dispose;
}

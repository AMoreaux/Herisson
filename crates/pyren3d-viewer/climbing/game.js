import { hint, move, options, rest, routes, shift, start, syncArmFatigue, syncSurface, tick } from "./engine.js";
import { slippery } from "./grip.js";
import { createScene } from "./scene.js";

const labels = { lh: "Main gauche", rh: "Main droite", lf: "Pied gauche", rf: "Pied droit" };
const limbs = Object.keys(labels);
const grips = { reglette: "réglette", plat: "plat", pince: "pince", bac: "bac" };
const paths = {
  back: "M20 12H4m7-7-7 7 7 7",
  down: "m6 9 6 6 6-6",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2Q12 12 12 14m0 3v.2",
  pause: "M8 5v14m8-14v14",
  hint: "M9 17c0-4-4-4-4-9a7 7 0 1 1 14 0c0 5-4 5-4 9Zm1 4h4",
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
  return `<canvas tabindex="0" aria-label="Paroi du Rocher de la prairie. Choisis un membre puis une prise dorée."></canvas>
    <header>
      <button data-op="leave" aria-label="${adventure ? "Retour à l’Aventure" : "Accueil"}">${icon("back")}</button>
      <button class="pc-route" data-op="routes" ${adventure ? "disabled" : ""}>
        <span>${adventure ? '<small aria-live="polite"></small>' : '<small>Escalade · Rocher de la prairie</small>'}
          <strong></strong></span>${adventure ? "" : icon("down")}
      </button>
      <button data-op="help" aria-label="Comment grimper">${icon("help")}</button>
      <button data-op="pause" aria-label="Pause">${icon("pause")}</button>
    </header>
    <aside class="pc-load" aria-label="Fatigue des avant-bras">
      <small>Fatigue des bras</small>
      ${["lh","rh"].map((arm,i) => `<button data-arm="${arm}" aria-label="Délayer le bras ${i ? "droit" : "gauche"}">
        <b>${i ? "D" : "G"}</b><span><i></i></span><output>0 %</output><em>Délayer</em></button>`).join("")}
    </aside>
    <aside class="pc-height">
      <small>Hauteur</small><strong></strong><div><i></i></div><span>11 m</span>
      <time></time>
    </aside>
    <footer>
      <div class="pc-tip" role="status"></div>
      <div class="pc-deck">
        <div class="pc-limbs">${limbs.map((limb,i) => `<button data-limb="${limb}" aria-label="${labels[limb]}">
          ${icon(i < 2 ? "hand" : "foot")}<span>${i < 2 ? "Main" : "Pied"} ${i%2 ? "D" : "G"}</span></button>`).join("")}</div>
        <label>Décaler le bassin<input type="range" min="-100" max="100" step="5" value="0" aria-label="Décaler le bassin"></label>
        <button data-op="hint">${icon("hint")}Indice</button>
      </div>
    </footer>
    <section class="pc-overlay" hidden><div role="dialog" aria-modal="true" aria-labelledby="pc-title"></div></section>`;
}

export function mountClimb(root, { owner, adventure = false, readArmFatigue, readWeather, onExit, onProgress }) {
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
  let state, initialHeight, limb, targets, focus, drag, frame, last, screen, disposed = false;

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
    find(".pc-route strong").textContent = state.route.name + " · " + state.route.grade;
    find(".pc-height strong").textContent = height(state.height);
    find(".pc-height i").style.width = 100 * state.height / state.route.top + "%";
    for (const button of buttons) button.setAttribute("aria-pressed", button.dataset.limb === limb);
    slider.value = Math.round(state.shift * 100);
    meters();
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
      : labels[limb] + " · Choisis une prise dorée.";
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
    select(first.limb, first.holdId);
    tip.textContent = labels[limb] + " · Touche la prise indiquée pour démarrer.";
  }
  function place(hold) {
    const error = move(state, limb, hold?.id);
    if (error) {
      tip.textContent = error;
      return;
    }
    refresh();
    if (state.status !== "playing") return finish();
    const gain = (state.height - initialHeight) / (state.route.top - initialHeight);
    onProgress?.(Math.max(0, Math.min(1, gain)));
    const next = hint(state);
    select(next?.limb ?? limb);
    if (state.height === state.route.top) tip.textContent = "Pose les deux mains sur les prises à 11 m.";
    else if (state.moves < 4) tip.textContent = labels[limb] + " · Tu peux aussi choisir un autre appui.";
  }

  function show(name, title, content) {
    drag = null;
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
    const summary = `<p>${state.route.name} · ${state.route.grade}<br>${height(state.height)} · ${state.moves} mouvements · ${clock(state.seconds)}</p>`;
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
    show("help", "Comment grimper", `<p>Amène les deux mains à 11 m. Touche une main ou un pied, puis une prise dorée. Tu peux aussi glisser le membre sur la prise.</p>
      <p>Monte les pieds pour atteindre les prises hautes. Glisse le bassin vers le côté qui supportera le poids. Délaye un bras pour le reposer en chargeant l’autre. À 100 % de fatigue, tu lâches prise.</p>
      <p>Clavier · 1 à 4 pour les membres, flèches pour viser, Entrée pour saisir. Échap pour la pause.</p>
      ${adventure ? `<p>Une goutte signale une prise glissante. Vise les gros bacs et fais des gestes courts. L’indice tient compte de l’adhérence.</p>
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
  slider.oninput = () => shift(state, slider.valueAsNumber / 100);
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (screen || e.target === slider || e.ctrlKey || e.metaKey || e.altKey) return;
    const index = ["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(e.code);
    if (index >= 0) select(limbs[index]);
    else if (e.key.startsWith("Arrow") && targets.length) {
      const delta = ["ArrowUp", "ArrowRight"].includes(e.key) ? 1 : -1;
      const i = focus ? targets.indexOf(focus) + delta : 0;
      select(limb, targets[(i + targets.length) % targets.length].id);
    } else if (e.key === "Enter" && e.target === canvas && focus) place(focus);
    else return;
    e.preventDefault();
    if (!screen) canvas.focus();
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
    if (screen || drag || e.button !== 0 || !e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    const p = point(e);
    const radius = e.pointerType === "touch" ? 33 : 25;
    const contacts = { ...state.contacts, hip: state.hip };
    const contact = closest([...Object.values(contacts), ...targets], p, radius);
    const key = Object.keys(contacts).find(k => contacts[k] === contact);
    if (key && key !== "hip") select(key);
    drag = { id: e.pointerId, start: p, key, radius, shift: state.shift };
  };
  canvas.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const p = point(e), dx = p.x - drag.start.x;
    if (Math.hypot(dx, p.y - drag.start.y) < 5 && !drag.pointer) return;
    drag.pointer = p;
    if (drag.key === "hip") {
      shift(state, drag.shift + dx / 65);
      slider.value = Math.round(state.shift * 100);
    }
  };
  canvas.onlostpointercapture = e => { if (drag?.id === e.pointerId) drag = null; };
  canvas.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const { key, pointer, radius } = drag;
    drag = null;
    if (key === "hip" || (key && !pointer)) return;
    place(closest(targets, point(e), radius + 5));
  };

  function draw(now) {
    // Limit canvas work on high-refresh screens, including during an expedition.
    if (now - last < 31 && frame != null) {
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
          if (focus) select(limb, focus.id);
        }
      }
      tick(state, elapsed);
      meters();
      if (state.status !== "playing") finish();
    }
    if (!screen || screen === "result") {
      scene.draw(state, { limb: drag?.key === "hip" ? "hip" : limb, targets, hint: focus,
        pointer: drag?.pointer, reducedMotion: reduced.matches });
    }
    frame = requestAnimationFrame(draw);
  }
  begin(routes[0]);
  draw(performance.now());
  return dispose;
}

import { courses, start, preview, advance, rest, retreat, forecast, altitude, place, destination } from "./alpine-engine.js";
import { drawMountain } from "./alpine-scene.js";

const paths = {
  back: "M20 12H4m7-7-7 7 7 7",
  down: "m6 9 6 6 6-6",
  next: "M4 12h16m-7-7 7 7-7 7",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.2Q12 12 12 14m0 3v.2",
  pause: "M9 5v14m6-14v14",
  clear: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  wind: "M2 8h10a3 3 0 1 0-3-3M4 12h15a2 2 0 1 0-2-2M3 16h10a3 3 0 1 1-3 3",
  snow: "M12 2v20M3 7l18 10M3 17 21 7M9 4l3 3 3-3M9 20l3-3 3 3M3 10l4-1-1-4M18 19l-1-4 4-1M3 14l4 1-1 4M18 5l-1 4 4 1",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 3",
  energy: "m13 2-9 12h7l-1 8 10-13h-8z",
  flag: "M5 22V3h14l-4 5 4 5H5",
  boot: "M3 3h7v7l10 4 1 3v3H3zM3 16h17m-12-9h2",
  rope: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 12a2 2 0 0 0 0-4M19 18a9 9 0 1 0-10 2l12 1",
  axe: "M4 6q8-5 16 0M12 4 9 21m1-3 2 2M15 5l4 4",
  rest: "M3 8h14v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6ZM17 9h2a3 3 0 0 1 0 6h-2M7 3v2m5-2v2",
  return: "M9 3 3 9l6 6M3 9h12a6 6 0 0 1 0 12h-2",
};
const icon = name => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+ paths[name] +'"/></svg>';
const skies = { clear: "Ciel clair", wind: "Rafales", snow: "Neige" };
const clock = t => String(6 + Math.floor(t/60)).padStart(2, "0")+" h "+String(t%60).padStart(2, "0");
const height = n => n.toLocaleString("fr-FR")+" m";
const button = (key, label, title, attrs = "") =>
  '<button type="button" data-alp="'+key+'" '+(title ? 'aria-label="'+title+'" title="'+title+'"' : "")+' '+attrs+'>'+label+'</button>';

function bestTime(owner, s) {
  if (!owner) return 0;
  try {
    const key = "herisson.alpinisme.v1." + owner + "." + s.course.summit;
    const value = Number(localStorage.getItem(key));
    const previous = Number.isSafeInteger(value) && value > 0 && value <= s.course.window ? value : 0;
    if (s.status === "won" && (!previous || s.elapsed < previous)) {
      localStorage.setItem(key, String(s.elapsed));
      return s.elapsed;
    }
    return previous;
  } catch { return 0; }
}

function option(side, passage, selected) {
  const {name, time, cost, terrain, gear} = passage;
  const tool = terrain === "trail" ? "boot" : terrain === "ridge" ? "rope" : "axe";
  return button(side, `<span><b>${side ? "B" : "A"}</b>${name}</span>
    <small>${icon(tool)}${gear}</small>
    <span class="alp-cost">${icon("clock")}${time} min ${icon("energy")}−${cost} %</span>`, null, 'aria-pressed="'+(side===selected)+'"');
}

export function mountAlpine(root, {owner, onExit, fromRefuge = false}) {
  const dialog = document.createElement("dialog");
  const exitLabel = fromRefuge ? "Retour au refuge" : "Retour à l’accueil";
  dialog.id = "alpine-school";
  dialog.setAttribute("aria-label", "Alpinisme en cordée");
  dialog.innerHTML = `<div class="alp-stage">
      <header>${button("leave", icon("back"), exitLabel)}
      ${button("courses", '<span><small>Alpinisme</small><strong></strong></span>'+icon("down"))}
      ${button("help", icon("help"), "Comment jouer")}
      ${button("pause", icon("pause"), "Pause")}</header>
      <canvas aria-label="Itinéraire de la cordée du refuge au sommet. Le passage sélectionné est tracé en orange."></canvas>
      <div class="alp-stats"></div>
    </div>
    <section class="alp-deck"></section>
    <div class="alp-overlay" hidden><section role="dialog" aria-modal="true" aria-labelledby="alp-title"></section></div>`;
  root.append(dialog);
  dialog.showModal();
  const el = selector => dialog.querySelector(selector);
  const control = key => el('[data-alp="'+key+'"]');
  const deck = el(".alp-deck"), stage = el(".alp-stage"), sheet = el(".alp-overlay");
  const canvas = el("canvas");
  let s = start(), side = 0, fast = false, frame, lastFocus, targets, disposed = false;
  const draw = motion => { targets = drawMountain(canvas, s, side, forecast(s).sky, motion); };
  const resize = new ResizeObserver(() => draw());
  resize.observe(canvas);

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    resize.disconnect();
    dialog.close();
    dialog.remove();
  }
  function show(title, content) {
    if (sheet.hidden) lastFocus = document.activeElement;
    deck.inert = stage.inert = true;
    sheet.hidden = false;
    const panel = sheet.firstElementChild;
    panel.innerHTML = `<small>Alpinisme · Entraînement</small><h2 id="alp-title">${title}</h2>${content}`;
    panel.scrollTop = 0;
    panel.querySelector("button")?.focus({preventScroll:true});
  }
  function resume() {
    sheet.hidden = true;
    sheet.firstElementChild.replaceChildren();
    deck.inert = stage.inert = false;
    (lastFocus?.isConnected ? lastFocus : control("go"))?.focus({preventScroll:true});
  }
  const continueButton = button("resume","Continuer");
  const exitButton = button("exit",exitLabel);
  function pause() {
    show("En pause", continueButton + button("retry","Recommencer") + button("courses","Changer de course") + exitButton);
  }
  function choose() {
    const list = courses.map((course,i) => {
      const best = bestTime(owner,start(course));
      return button("course"+i, `<span>${course.name} · ${height(course.summit)}<small>${course.level} · Retour avant ${clock(course.window)}${best?" · Record "+best+" min":""}</small></span>${icon("next")}`);
    }).join("");
    show("Choisir une course", "<p>Trois itinéraires fictifs, chacun avec 605 m de montée. Choisir une course relance la sortie.</p>"+list+
      (s.status==="playing" ? button("resume","Annuler") : button("result","Retour au bilan")));
  }
  function result() {
    const [title, note] = {
      won: ["Cordée de retour !", "Vous avez atteint le sommet et rejoint le refuge à temps."],
      retreated: ["Repli réussi", "La cordée est rentrée au refuge avant la fermeture. Le sommet attendra."],
      late: ["Hors délai", "La météo a fermé la voie. Gagne du temps en réutilisant ton équipement et tes traces."],
      spent: ["Cordée épuisée", "Une pause au bon moment ou un passage plus long peut préserver tes forces."],
    }[s.status];
    const best = bestTime(owner,s);
    show(title, `<p>${note}</p><p>${s.course.name} · ${s.elapsed} min<br>Point haut · ${height(altitude(s,s.ascent.length))}
      ${best ? "<br>Meilleur aller-retour · "+best+" min" : ""}</p>`+
      button("retry","Recommencer") + button("courses","Changer de course") + exitButton);
  }
  function help() {
    show("Guider la cordée", `<p>Fais monter les trois alpinistes au sommet et ramène-les au refuge avant la fermeture. Le temps avance uniquement quand tu confirmes un passage ou une pause.</p>
      <p>Choisis A ou B. Le matériel se prépare automatiquement. Un changement ajoute 3 min. Les rafales pénalisent les arêtes, la neige ralentit les passages enneigés et glaciaires. Au retour, suivre tes traces gagne 2 min.</p>
      <p>Ces effets sont compris dans les chiffres affichés. L’allure soutenue coûte 4 points de plus par passage. Chaque pause rend jusqu’à 22 points en 15 min. Tu peux aussi faire demi-tour et guider la descente.</p>
      <p>Clavier · A ou B pour choisir, Entrée pour avancer, Échap pour la pause.</p>
      <p>Parcours fictif. L’exercice ne modifie ni ton sac ni tes succès en Aventure.</p>` + continueButton);
  }

  function render(focus, previous) {
    cancelAnimationFrame(frame);
    const {sky,next} = forecast(s);
    el("header strong").textContent = s.course.name;
    el(".alp-stats").innerHTML = `
      <div><strong>${icon("clock")}${clock(s.elapsed)}</strong><small>Retour ${clock(s.course.window)}</small></div>
      <div><strong>${icon(sky)}${skies[sky]}</strong><small>${next?skies[next[1]]+" à "+clock(next[0]):"Jusqu’au retour"}</small></div>
      <div><strong>${icon("energy")}${s.reserve} %</strong><small>Énergie</small>
        <i style="width:${s.reserve}%;background:${s.reserve<25?"#ff855f":"#75dfbb"}"></i></div>`;
    draw();
    if (s.status !== "playing") return result();
    const options = [0,1].map(n => preview(s,n,fast));
    const choice = options[side];
    const details = [choice.change?"Équipement +3 min":"",choice.known?"Traces −2 min":"",choice.effect].filter(Boolean).join(" · ");
    const late = s.elapsed+choice.time>s.course.window;
    const danger = s.reserve<choice.cost || (s.reserve===choice.cost && destination(s)>0);
    const step = s.down ? s.ascent.length - s.station : s.station;
    deck.innerHTML = `<div class="alp-goal" aria-live="polite">
      <small>${s.down?"Descente":"Montée"} · ${step+1} / ${s.down?s.ascent.length:5} · ${height(altitude(s))}</small>
      <h2>${place(s)} <span>${height(altitude(s,destination(s)))}</span></h2>
      <div>${icon("flag")}${s.down?"Rejoins le refuge avant la fermeture.":"Atteins le sommet et reviens au refuge."}</div>
    </div><div class="alp-pace">${button("easy","Régulier","Rythme régulier",'aria-pressed="'+!fast+'"')}${button("fast","Soutenu","Rythme soutenu",'aria-pressed="'+fast+'"')}</div>
    <div class="alp-options">${options.map((p,i)=>option(i,p,side)).join("")}</div>
    <div class="alp-hint" role="status">${danger||late ? "<b>"+(late?"Hors délai":"Énergie insuffisante")+"</b>":details || "Choisis A ou B sur la carte ou ci-dessus."}</div>
    ${button("go",`<span>${s.down?"Descendre":"Monter"} par ${side?"B":"A"}</span><span>${clock(s.elapsed+choice.time)} ${icon("next")}</span>`)}
    <div class="alp-extras">${button("rest",icon("rest")+`<span>Pause × ${s.breaks}<small>15 min · +22 %</small></span>`,null,!s.breaks||s.reserve===100?"disabled":"")}
      ${button("back",icon("return")+"Demi-tour",null,!s.station||s.down?"disabled":"")}</div>`;
    if (previous && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const initial = performance.now();
      const animate = now => {
        const t = Math.min(1,Math.max(0,(now-initial)/430));
        draw(t<1?{...previous,t:t*t*(3-2*t)}:null);
        if(t<1) frame=requestAnimationFrame(animate);
      };
      animate(initial);
    }
    if (focus !== undefined) control(focus).focus({preventScroll:true});
  }

  function act(key) {
    if (key==="exit" || (key==="leave" && !s.elapsed)) {
      dispose();
      onExit();
    } else if (key==="courses") choose();
    else if (key==="pause") pause();
    else if (key==="resume") resume();
    else if (key==="result") result();
    else if (key==="help") help();
    else if (key==="retry" || key.startsWith("course")) {
      s=start(key==="retry"?s.course:courses[Number(key.slice(6))]);
      side=0;
      fast=false;
      resume();
      render("go");
    } else if (key==="leave") {
      show("Quitter la course ?", "<p>La progression de cet essai sera perdue.</p>"+continueButton+exitButton);
    } else if (key==="back") {
      show("Faire demi-tour ?", "<p>La cordée redescendra depuis cette étape. Tu devras encore choisir le chemin du retour.</p>"+button("turn","Commencer la descente")+button("resume","Rester ici"));
    } else if(key==="turn" || key==="rest" || key==="go") {
      if (key==="turn") resume();
      const previous = key==="go"?{from:s.station,side}:null;
      s=key==="turn"?retreat(s):key==="rest"?rest(s):advance(s,side,fast);
      render("go",previous);
    } else if (key==="0" || key==="1") {
      side = Number(key);
      render(key);
    } else if (key==="easy" || key==="fast") {
      fast = key==="fast";
      render(key);
    }
  }
  dialog.onclick = e => {
    if (e.target===canvas) {
      const marker=targets?.find(p=>Math.hypot(p.x-e.offsetX,p.y-e.offsetY)<24);
      if (marker) act(String(marker.side));
      return;
    }
    const b=e.target.closest("[data-alp]");
    if (b && !b.disabled) act(b.dataset.alp);
  };
  dialog.oncancel = e => {
    e.preventDefault();
    if(sheet.hidden) pause();
    else if(s.status==="playing") resume();
    else if(control("result")) result();
    else act("exit");
  };
  dialog.onkeydown = e => {
    e.stopPropagation();
    if(!sheet.hidden || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key==="a" || e.key==="b") {
      side=Number(e.key==="b");
      render("go");
      e.preventDefault();
    } else if (e.key==="Enter" && (e.repeat || /^(0|1|easy|fast)$/.test(e.target.dataset.alp))) {
      if (!e.repeat) act("go");
      e.preventDefault();
    }
  };
  render("go");
  return dispose;
}

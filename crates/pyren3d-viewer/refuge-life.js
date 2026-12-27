// Presentation only. Meals follow an accepted command, sleep follows the
// authoritative rest timer and a skipped departure still exits exactly once.
export const serviceSeconds = 4;
export const passageSeconds = 7.28;
const duration = { arrival:passageSeconds, departure:passageSeconds, meal:serviceSeconds+3.26, cup:3.26, wake:2.16 };
const captions = {
  arrival:"Bienvenue au refuge",
  departure:"Préparation du départ",
  wake:"Réveil au dortoir",
  table:"Maïa · Tu viens t’asseoir un moment ?",
};

export function refugeLife(room, signal, reduced, readLook, actors, draw, resume) {
  const seat = room.querySelector("[data-seat]");
  const panel = room.querySelector(".hut-life");
  const caption = panel.querySelector("span");
  const skip = panel.querySelector("[data-skip]");
  const topics = panel.querySelector("[data-topics]");
  let view, kind, frame, start, previous, done, resting, paused, pauseStart;
  let signature, revision, busy;
  function refresh() {
    try {
      const look = readLook?.();
      if (!look?.style || !look.models) return false;
      const key = JSON.stringify(look);
      if (key === signature) return false;
      const next = actors(look);
      view?.dispose?.();
      view = next;
      signature = key;
      seat.hidden = false;
      return true;
    } catch (error) {
      console.warn("Portrait du refuge indisponible",error);
      return false;
    }
  }
  refresh();
  seat.hidden = !view;
  function stop(finish = false, redraw = true) {
    if (!kind) return false;
    const callback = done;
    done = kind = null;
    cancelAnimationFrame(frame);
    delete room.dataset.shot;
    if (!signal.aborted) {
      if (redraw) resume();
      if (panel.contains(document.activeElement)) room.querySelector(".hut-stage canvas").focus({preventScroll:true});
      if (finish) callback?.();
    }
    return true;
  }
  function tick(now) {
    if (!kind || signal.aborted || document.hidden) return;
    if (paused) return;
    const time = reduced.matches ? 3 : (now-start)/1000;
    if (time >= duration[kind]) return stop(true);
    // Keep idle poses stable after settling. The fireplace needs only a
    // handful of frames per second, even on high refresh rate displays.
    const interval = kind === "nap" || (kind === "sleep" && time > 2.2) ? 180 : 33;
    if (now-previous >= interval) {
      previous = now;
      draw(view,kind,time);
    }
    if (!reduced.matches) frame = requestAnimationFrame(tick);
  }
  function play(next, label, onEnd) {
    if (signal.aborted || room.hasAttribute("data-list") || ((paused || reduced.matches) && duration[next])) return false;
    // A meal can start immediately after an equipment change, before the next HUD tick.
    refresh();
    if (!view) return false;
    stop();
    kind = room.dataset.shot = next;
    caption.textContent = label || captions[next] || "";
    topics.hidden = next !== "table";
    skip.textContent = next === "table" ? "Au revoir" : "Passer";
    done = onEnd;
    previous = -Infinity;
    start = pauseStart = performance.now();
    draw(view,kind,reduced.matches ? 3 : 0);
    if (!reduced.matches) frame = requestAnimationFrame(tick);
    return true;
  }
  const on = (el,type,fn) => el.addEventListener(type,fn,{signal});
  signal.addEventListener("abort",() => {
    stop();
    view?.dispose?.();
    view = null;
    seat.hidden = true;
  },{once:true});
  on(seat,"click",() => {
    if (play("table")) topics.querySelector("button").focus({preventScroll:true});
  });
  on(skip,"click",() => stop(true));
  on(topics,"click",event => {
    const topic = event.target.closest("button")?.dataset.topic;
    if (!topic) return;
    caption.textContent = topic === "path"
      ? "Maïa · Avant de partir, je demande toujours au gardien comment passent les cols."
      : "Maïa · Mes affaires de pluie restent en haut du sac. Et toi ?";
  });
  on(reduced,"change",() => {
    if (!kind) return;
    cancelAnimationFrame(frame);
    if (reduced.matches && duration[kind]) stop(true);
    else if (reduced.matches) draw(view,kind,3);
    else frame = requestAnimationFrame(tick);
  });
  on(document,"visibilitychange",() => {
    cancelAnimationFrame(frame);
    if (kind && !document.hidden && !reduced.matches) frame = requestAnimationFrame(tick);
  });
  return {
    play,stop,
    get equipment() { return view?.equipment; },
    resize() {
      if (kind && (paused || reduced.matches)) draw(view,kind,reduced.matches ? 3 : (pauseStart-start)/1000);
    },
    update(s) {
      const j = s.journal;
      const rest = j.rest?.kind;
      // Refresh the gear on the bench after instant changes and delayed transfers.
      // Let the simulation release its mutable borrow before asking for the look.
      if (j.rev !== revision || (busy && !j.busy)) {
        revision = j.rev;
        queueMicrotask(() => {
          if (!signal.aborted && refresh() && !kind) resume();
        });
      }
      busy = j.busy;
      seat.disabled = !!j.rest || !!j.incident;
      if (paused !== !!s.paused) {
        paused = !!s.paused;
        if (paused) pauseStart = performance.now();
        else if (kind && !reduced.matches) {
          start += performance.now()-pauseStart;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(tick);
        }
      }
      if (j.incident || (kind==="departure" && j.busy)) {
        stop();
        resting = null;
        return;
      }
      if (rest !== resting) {
        if (rest === "sleep" || rest === "nap") play(rest);
        else if (kind === "sleep") {
          // Hand over the occupied beds without drawing an empty morning
          // frame between the end of accelerated sleep and the wake-up.
          stop(false,false);
          if (!play("wake")) resume();
        } else stop();
        resting = rest;
      }
    },
  };
}

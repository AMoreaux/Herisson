// Presentation only. Meals follow an accepted command, sleep follows the
// authoritative rest timer and a skipped departure still exits exactly once.
const duration = { arrival:7.28, departure:7.28, meal:3.26, cup:3.26, wake:2.16 };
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
  function refresh() {
    try {
      const look = readLook?.();
      if (look?.style && look.models) view = actors(look);
    } catch (error) {
      console.warn("Portrait du refuge indisponible",error);
    }
  }
  refresh();
  seat.hidden = !view;
  function stop(finish = false) {
    if (!kind) return false;
    const callback = done;
    done = kind = null;
    cancelAnimationFrame(frame);
    delete room.dataset.shot;
    if (!signal.aborted) {
      resume();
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
    if (!view || signal.aborted || room.hasAttribute("data-list") || ((paused || reduced.matches) && duration[next])) return false;
    stop();
    if (next === "departure" || next === "table") refresh();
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
          stop();
          play("wake");
        } else stop();
        resting = rest;
      }
    },
  };
}

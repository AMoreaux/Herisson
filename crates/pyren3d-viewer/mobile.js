// Commands go to the active world only. Never synthesize a click on release.
function send(change) {
  window.pyren3dCourse?.(JSON.stringify({ action: "hud-touch", ...change }));
}

export function transform(a, b, c, d) {
  const angle = (p, q) => Math.atan2(q.y - p.y, q.x - p.x);
  const distance = (p, q) => Math.max(12, Math.hypot(q.x - p.x, q.y - p.y));
  const turn = angle(c, d) - angle(a, b);
  return {
    scale: distance(c, d) / distance(a, b),
    rotation: Math.atan2(Math.sin(turn), Math.cos(turn)) * 180 / Math.PI,
    dy: (c.y + d.y - a.y - b.y) / 2,
  };
}

export function gestures(surface, issue, signal) {
  const points = new Map();
  let start, moved;
  function pointer(e) {
    if (e.pointerType !== "touch") return;
    if (surface.classList.contains("tv-stage") && !document.body.classList.contains("race-tv")) return;
    if (e.type === "pointerdown" && e.target.closest("button,a,input,select")) return;
    const id = e.pointerId;
    const p = { x: e.clientX, y: e.clientY };
    if (e.type !== "pointerdown" && !points.has(id)) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.type === "pointerdown") {
      surface.setPointerCapture(id);
      moved = points.size > 0;
      start = p;
      points.set(id, p);
      return;
    }
    const last = points.get(id);
    moved ||= Math.hypot(p.x - start.x, p.y - start.y) > 6;
    if (e.type !== "pointermove") {
      points.delete(id);
      if (!moved && e.type === "pointerup") issue({ tap: true, ...p });
      moved = true;
      return;
    }
    const [a, b] = points.values();
    points.set(id, p);
    if (points.size === 2) issue(transform(a, b, ...points.values()));
    if (points.size === 1 && moved) issue({ dx: p.x - last.x, dy: p.y - last.y });
  }
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"])
    surface.addEventListener(type, pointer, { capture: true, passive: false, signal });
}

// Both the broadcast and WASM renderer get the same animation timestamp.
// Keep one deadline so neither repeats a pose, even if callbacks swap order.
export function mobileClock() {
  const period = 1000 / 30;
  let next, accepted;
  return now => {
    if (now === accepted) return true;
    if (now + 2 < next) return false;
    accepted = now;
    // Allow normal vsync jitter. After a stall resume without a catch-up burst.
    next = (next == null || now - next >= period / 2 ? now : next) + period;
    return true;
  };
}

export const mobileFrameDue = mobileClock();

export function installMobile() {
  window.pyren3dMobileFrameDue = mobileFrameDue;
  document.getElementById("sac-dialog")?.remove();
  document.body.dataset.mobile = "";
  const canvas = document.getElementById("viewport");
  canvas.dataset.mobileMap = "";
  gestures(canvas, send);
}

export function mobileView(onChange) {
  const view = document.createElement("select");
  view.className = "mobile-view";
  view.setAttribute("aria-label", "Vue de la caméra");
  view.add(new Option("Carte", "map"));
  view.add(new Option("Drone", "drone"));
  view.add(new Option("Immersive", "eyes"));
  view.onchange = () => onChange(view.value);
  return view;
}

export function installRaceMap(stage, signal, onView) {
  const view = mobileView(onView);
  const centre = document.createElement("button");
  centre.className = "mobile-centre";
  centre.textContent = "Recentrer";
  centre.onclick = () => send({ reset: true });
  stage.append(centre, view);
  gestures(stage, (change) => {
    if (!change.tap && document.body.classList.contains("race-tv")) send(change);
  }, signal);
}

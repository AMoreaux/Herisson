// Keep the original CSS anchors. Only the player's offset changes.
export function boundedOffset(start, end, size, offset) {
  return Math.max(-start, Math.min(size - end, offset));
}

export function loadOffsets(key, storage = window) {
  try {
    const saved = JSON.parse(storage.localStorage.getItem(key));
    return new Map(Object.entries(saved ?? {}).filter(([, value]) =>
      Number.isFinite(value?.x) && Number.isFinite(value?.y)
    ));
  } catch {
    return new Map();
  }
}

// Leave taps and long presses untouched until the pointer clearly moves.
export function trackPanelDrag(start, begin, move, finish, target = window) {
  const gesture = new AbortController();
  const options = { capture: true, signal: gesture.signal };
  let active = false;
  function end(event) {
    if (event.pointerId != null && event.pointerId !== start.pointerId) return;
    gesture.abort();
    if (active) finish(event);
  }
  target.addEventListener("pointermove", event => {
    if (event.pointerId !== start.pointerId) return;
    const dx = event.clientX - start.clientX;
    const dy = event.clientY - start.clientY;
    if (!active) {
      if (Math.hypot(dx, dy) < 6) return;
      begin();
      active = true;
    }
    event.preventDefault();
    move(dx, dy);
  }, options);
  target.addEventListener("pointerup", end, options);
  target.addEventListener("pointercancel", end, options);
  target.addEventListener("blur", end, { signal: gesture.signal });
}

export function hudLayout(root, onDragStart, setExpanded) {
  const device = document.body.hasAttribute("data-mobile") ? "mobile" : "desktop";
  const key = "pyren3d.hud-layout.v1." + device;
  const offsets = loadOffsets(key);

  function save() {
    try {
      if (offsets.size) localStorage.setItem(key, JSON.stringify(Object.fromEntries(offsets)));
      else localStorage.removeItem(key);
    } catch {
      // The current layout still works when browser storage is unavailable.
    }
  }

  const editor = document.createElement("dialog");
  editor.id = "hud-layout";
  editor.setAttribute("aria-label", "Déplacer les commandes");
  editor.innerHTML = `<form method="dialog">
    <button type="button">Réinitialiser</button><button>Terminé</button>
  </form>`;
  document.body.append(editor);
  const zones = [];
  function setSummary(button, compact) {
    button.setAttribute("aria-expanded", String(!compact));
    button.title = compact ? "Afficher les dix jauges" : "Afficher les quatre jauges essentielles";
    button.setAttribute("aria-label", button.title);
  }
  let dragged;
  // A release over an action can still produce a click after pointer capture.
  root.addEventListener("pointerdown", () => { dragged = null; }, true);
  root.addEventListener("click", e => {
    if (!e.detail || !dragged?.contains(e.target)) return;
    dragged = null;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  const observer = new ResizeObserver(refresh);
  const selectors = [
    [".rh-route", "Parcours"], [".rh-clock", "Temps"], [".rh-weather", "Météo"],
    [".rh-stats", "Mesures"], [".rh-controls", "Effort"], [".rh-tools", "Options"],
    ["#rh-character", "Personnage"], ["#rh-hotbar", "Actions et équipement"],
    ["#rh-navigation", "Navigation"], ["#rh-views", "Caméra"],
  ];
  for (const [selector, label] of selectors) {
    const element = root.querySelector(selector);
    if (!element || element.closest("#rh-mobile")) continue;
    const separate = element.classList.contains("rh-dock");
    const handle = document.createElement("button");
    handle.type = "button";
    handle.setAttribute("aria-label", "Déplacer " + label);
    handle.title = "Glisser ou utiliser les flèches";
    editor.prepend(handle);
    const drawers = element.querySelectorAll(
      "#rh-speeds,#rh-readings,#rh-stats-info,#rh-route-info,#rh-conditions,#rh-view-list",
    );
    const { x = 0, y = 0, folded, compact } = offsets.get(selector) ?? {};
    const fold = element.querySelector(":scope > .rh-fold");
    const summary = element.querySelector(":scope > #rh-summary");
    const zone = { selector, element, handle, drawers, separate, fold, summary, x, y, dx: 0, dy: 0 };
    if (summary) {
      setSummary(summary, compact === true);
      summary.onclick = () => {
        setSummary(summary, summary.getAttribute("aria-expanded") === "true");
        move(zone, zone.x, zone.y);
        save();
      };
    }
    if (fold) {
      setExpanded(fold, folded !== true);
      fold.onclick = event => {
        if (event.detail) fold.blur();
        setExpanded(fold, fold.getAttribute("aria-expanded") !== "true");
        move(zone, zone.x, zone.y);
        save();
      };
    }
    zones.push(zone);
    observer.observe(element);
    for (const drawer of drawers) observer.observe(drawer);
    const origin = () => ({ left: zone.dx, top: zone.dy });
    if (selector !== ".rh-controls") {
      element.setAttribute("data-hud-movable", "");
      element.addEventListener("pointerdown", e => {
        if (root.dataset.view !== "adventure" || !e.isPrimary || e.button !== 0 ||
            e.target.closest("input,select,textarea,a,#rh-speeds,#rh-route-info,#rh-conditions,#rh-view-list")) return;
        const { left, top } = origin();
        trackPanelDrag(e, () => {
          element.setPointerCapture(e.pointerId);
          dragged = element;
          onDragStart();
        }, (dx, dy) => {
          element.setAttribute("data-hud-dragging", "");
          move(zone, left + dx, top + dy);
        }, () => {
          element.removeAttribute("data-hud-dragging");
          save();
        });
      });
      element.addEventListener("keydown", e => {
        if (root.dataset.view === "adventure" && e.altKey && !e.target.matches("input,select,textarea"))
          handle.onkeydown(e);
      });
    }
    let drag;
    handle.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      handle.setPointerCapture(e.pointerId);
      const { left, top } = origin();
      drag = { x: e.clientX - left, y: e.clientY - top };
    };
    handle.onpointermove = e => {
      if (!drag || !handle.hasPointerCapture(e.pointerId)) return;
      move(zone, e.clientX - drag.x, e.clientY - drag.y);
    };
    handle.onlostpointercapture = () => {
      drag = null;
      save();
    };
    handle.onkeydown = e => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!step) return;
      e.preventDefault();
      const { left, top } = origin();
      move(zone, left + step[0] * 10, top + step[1] * 10);
      save();
    };
  }

  function move(zone, x, y) {
    zone.x = x;
    zone.y = y;
    const folded = zone.fold?.getAttribute("aria-expanded") === "false";
    const compact = zone.summary?.getAttribute("aria-expanded") === "false";
    if (x || y || folded || compact) offsets.set(zone.selector, { x, y, folded, compact });
    else offsets.delete(zone.selector);
    place(zone);
  }

  function place(zone) {
    const { element, handle, dx, dy } = zone;
    const split = root.dataset.view === "adventure";
    const rect = element.getBoundingClientRect();
    handle.hidden = !rect.width || !rect.height || (zone.separate && !split)
      || (split && zone.selector === ".rh-controls")
      || getComputedStyle(element).visibility === "hidden";
    if (handle.hidden || (!zone.x && !zone.y)) {
      element.style.translate = "";
      zone.dx = zone.dy = 0;
      if (handle.hidden) return;
    } else {
      const bounds = [rect];
      if (zone.fold) bounds.push(zone.fold.getBoundingClientRect());
      for (const drawer of zone.drawers) bounds.push(...drawer.getClientRects());
      const left = Math.min(...bounds.map(r => r.left)) - dx;
      const right = Math.max(...bounds.map(r => r.right)) - dx;
      const top = Math.min(...bounds.map(r => r.top)) - dy;
      const bottom = Math.max(...bounds.map(r => r.bottom)) - dy;
      zone.dx = boundedOffset(left, right, innerWidth, zone.x);
      zone.dy = boundedOffset(top, bottom, innerHeight, zone.y);
      element.style.translate = zone.dx || zone.dy ? `${zone.dx}px ${zone.dy}px` : "";
    }
    if (editor.open) Object.assign(handle.style, {
      left: rect.left - dx + zone.dx + "px", top: rect.top - dy + zone.dy + "px",
      width: rect.width + "px", height: rect.height + "px",
    });
  }

  function refresh() {
    if (root.hidden) editor.close();
    for (const zone of zones) if (editor.open || zone.x || zone.y || zone.dx || zone.dy) place(zone);
  }
  window.addEventListener("resize", refresh);
  new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ["data-view", "data-map"] });
  function reset() {
    offsets.clear();
    for (const zone of zones) {
      zone.x = zone.y = 0;
      if (zone.fold) setExpanded(zone.fold, true);
      if (zone.summary) setSummary(zone.summary, false);
    }
    refresh();
    save();
  }
  editor.querySelector("form button").onclick = reset;
  editor.onclose = () => root.querySelector("#rh-more").focus();
  return {
    get open() { return editor.open; },
    start() {
      if (root.dataset.view === "adventure") {
        reset();
        root.querySelector("#rh-more").focus();
        return;
      }
      editor.showModal();
      refresh();
    },
  };
}

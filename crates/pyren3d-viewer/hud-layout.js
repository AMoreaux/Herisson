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

export function hudLayout(root) {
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
  const observer = new ResizeObserver(refresh);
  const selectors = [
    [".rh-route", "Parcours"], [".rh-clock", "Temps"], [".rh-weather", "Météo"],
    [".rh-stats", "Mesures"], [".rh-controls", "Effort"], [".rh-tools", "Options"],
    [".rh-effort", "Consigne et effort"], ["#rh-quick", "Actions rapides"],
    ["#rh-destination", "Destination"],
    ["#rh-views", "Caméra"], ["#rh-stop-walk", "Navigation GPS"],
  ];
  for (const [selector, label] of selectors) {
    const element = root.querySelector(selector);
    if (!element) continue;
    const separate = element.matches(".rh-effort,#rh-quick,#rh-destination");
    const floating = device === "mobile" && element.matches(".rh-effort,#rh-quick");
    if (!floating && (element.closest("#rh-mobile") || (device === "mobile" && separate))) continue;
    const handle = document.createElement("button");
    handle.type = "button";
    handle.setAttribute("aria-label", "Déplacer " + label);
    handle.title = "Glisser ou utiliser les flèches";
    editor.prepend(handle);
    const drawers = element.querySelectorAll(
      "#rh-speeds,#rh-readings,#rh-stats-info,#rh-route-info,#rh-conditions,#rh-view-list",
    );
    const { x, y } = offsets.get(selector) ?? (separate ? offsets.get(".rh-controls") : null) ?? { x: 0, y: 0 };
    const zone = { selector, element, handle, drawers, separate, floating, x, y, dx: 0, dy: 0 };
    zones.push(zone);
    observer.observe(element);
    for (const drawer of drawers) observer.observe(drawer);
    // Mobile panels start in the scrolling sheet. A drag detaches them to viewport coordinates.
    const origin = () => floating ? element.getBoundingClientRect() : { left: zone.dx, top: zone.dy };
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
    if (x || y || zone.separate) offsets.set(zone.selector, { x, y });
    else offsets.delete(zone.selector);
    place(zone);
  }

  function place(zone) {
    const { element, handle, dx, dy } = zone;
    const split = root.dataset.view === "adventure";
    const detached = split && zone.floating && offsets.has(zone.selector);
    if (zone.floating) element.toggleAttribute("data-detached", detached);
    const rect = element.getBoundingClientRect();
    handle.hidden = !rect.width || !rect.height || (zone.separate && !split)
      || (split && zone.selector === ".rh-controls")
      || getComputedStyle(element).visibility === "hidden";
    if (handle.hidden || (!detached && !zone.x && !zone.y)) {
      element.style.translate = "";
      zone.dx = zone.dy = 0;
      if (handle.hidden) return;
    } else {
      const bounds = [rect];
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
    for (const zone of zones) if (zone.floating || editor.open || zone.x || zone.y || zone.dx || zone.dy) place(zone);
  }
  window.addEventListener("resize", refresh);
  new MutationObserver(refresh).observe(root, { attributes: true, attributeFilter: ["data-view", "data-map"] });
  editor.querySelector("form button").onclick = () => {
    offsets.clear();
    for (const zone of zones) zone.x = zone.y = 0;
    refresh();
    save();
  };
  editor.onclose = () => root.querySelector("#rh-more").focus();
  return {
    get open() { return editor.open; },
    start() {
      editor.showModal();
      refresh();
    },
  };
}

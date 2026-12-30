// Viewer preferences and layout diagnostics.
export const DRAWER_KEY = "pyrenees3d.reglages.ouvert";
/** Width of the open drawer plus its 12 px gap, px (see ux.css). */
export const DRAWER_W = 284;

/** A card's `left`, px, kept 8 px from the left edge and the drawer. */
export function cardLeft(left, width, drawerLeft) {
  return Math.min(Math.max(left, 8), Math.max(drawerLeft - width - 8, 8));
}

/** The elements measured by `pyren3dUxInfo` (name → selector). */
export const WATCHED = {
  drawer: "#reglages-drawer",
  drawerToggle: "#reglages-toggle",
  raceTools: "#race-hud .rh-tools",
  dock: "#trail-dock",
  destCard: "#dest-card",
  refugeCard: "#refuge-card",
  credits: "#credits-open",
  modeBar: "#mode-switch",
  weatherPill: "#meteo-pill",
  searchBox: "#summit-search",
  decouvrirPanel: "#discover-panel",
  profilPill: "#profil-pill",
  // Beyond the list of the story: the other HUD pills they could meet.
  sunPill: "#sun-time",
  navTools: "#nav-tools",
};

/** Whether two rects `{x, y, w, h}` overlap (touching edges do not). */
export function intersects(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Pairs of visible rects that overlap, as `[name, name]` sorted by name,
 * minus the `allowed` pairs (intended containment, e.g. a panel and the
 * pill that opened it).
 */
export function collisions(rects, allowed = []) {
  const ok = new Set(allowed.map(([a, b]) => [a, b].sort().join("|")));
  const names = Object.keys(rects).filter((n) => rects[n] && rects[n].visible).sort();
  const out = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      const [a, b] = [names[i], names[j]];
      if (ok.has(`${a}|${b}`)) continue;
      if (intersects(rects[a], rects[b])) out.push([a, b]);
    }
  }
  return out;
}

/** « 1 » for the digit hint of a mode button, from its label text. */
export function modeKeys(buttons) {
  const out = {};
  for (const b of buttons) out[b.label] = b.key;
  return out;
}

// ---------------------------------------------------------------------------
// Browser side

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function rectOf(el) {
  if (!el) return { x: 0, y: 0, w: 0, h: 0, visible: false };
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  let visible =
    r.width > 0 &&
    r.height > 0 &&
    cs.visibility !== "hidden" &&
    cs.display !== "none" &&
    Number(cs.opacity) > 0.01 &&
    !el.closest("[hidden]");
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
    visible,
  };
}

function drawerOpen() {
  const d = document.getElementById("reglages-drawer");
  return !!d && !d.hidden;
}

/** The drawer's left edge minus its gap, as `drawer_left` (Rust). */
function drawerLeft() {
  const w = window.innerWidth;
  const d = document.getElementById("reglages-drawer");
  if (!d || d.hidden) return w;
  const l = d.getBoundingClientRect().left - 12;
  return l > 0 ? Math.min(l, w) : w;
}

function setStyle(el, prop, px) {
  const v = `${Math.round(px)}px`;
  if (el.style.getPropertyValue(prop) !== v) el.style.setProperty(prop, v);
}

// Move the destination card immediately, even if the next frame is slow.
function followDrawer() {
  const dl = drawerLeft();
  const card = document.getElementById("dest-card");
  if (card && !card.hidden) {
    const r = card.getBoundingClientRect();
    if (r.width > 0) setStyle(card, "left", cardLeft(r.left, Math.max(r.width, 250), dl));
  }
}

let soundButton;
function setDrawer(open, { remember = true, focus = false, sound = null } = {}) {
  const d = document.getElementById("reglages-drawer");
  const t = document.getElementById("reglages-toggle");
  if (!d) return;
  const previous = soundButton;
  previous?.setAttribute("aria-expanded", "false");
  soundButton = open ? sound : null;
  soundButton?.setAttribute("aria-expanded", "true");
  d.classList.toggle("sound-only", !!soundButton);
  d.querySelector(".rg-title").textContent = soundButton ? "Sons" : "Préférences";
  d.hidden = !open;
  if (open) d.querySelector(".rg-body").scrollTop = 0;
  document.documentElement.dataset.reglages = open ? "open" : "closed";
  if (t) t.setAttribute("aria-expanded", open ? "true" : "false");
  if (remember) {
    try {
      storage()?.setItem(DRAWER_KEY, open ? "1" : "0");
    } catch {}
  }
  followDrawer();
  requestAnimationFrame(followDrawer);
  if (focus) {
    if (open) d.querySelector(".rg-close")?.focus();
    else (previous || t)?.focus();
  }
}

function weatherBadges() {
  // The canonical badge (the pill) and the former duplicate line of the
  // Météo block: a visible one with text counts.
  let n = 0;
  for (const sel of ["#meteo-pill", "#meteo-summary"]) {
    const el = document.querySelector(sel);
    if (el && rectOf(el).visible && el.textContent.trim() !== "") n += 1;
  }
  return n;
}

function info() {
  const rects = {};
  for (const [name, sel] of Object.entries(WATCHED)) {
    rects[name] = rectOf(document.querySelector(sel));
  }
  const buttons = [...document.querySelectorAll("#mode-switch [data-mode]")].map((b) => ({
    label: [...b.childNodes]
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent)
      .join("")
      .trim(),
    key: b.dataset.key || b.querySelector(".mode-key")?.textContent || "",
  }));
  let loading = { visible: false, progress: 1 };
  try {
    const l = JSON.parse(window.pyren3dLoadingInfo?.() || "null");
    if (l) loading = l;
  } catch {}
  const bar = document.getElementById("load-bar");
  if (bar) loading.visible = bar.dataset.visible === "true";
  return {
    drawer: { open: drawerOpen() },
    loading,
    profilPill: { text: document.getElementById("profil-pill")?.textContent.trim() || "" },
    weatherBadges: weatherBadges(),
    modeKeys: modeKeys(buttons),
    rects,
    collisions: collisions(rects),
  };
}

export function canEditWeather(mode, trailView) {
  return mode === "vol" || mode === "sol" || (mode === "trail" && trailView === "discovery");
}

function wire() {
  const weather = document.getElementById("explore-weather");
  if (weather) {
    // Never let an exploration menu survive a transition into the planner or a run.
    const canEdit = () => !document.body.matches(".home-mode,.course-mode") &&
      canEditWeather(document.body.dataset.mode, document.querySelector("#race-hud:not([hidden])")?.dataset.view);
    weather.addEventListener("beforetoggle", (event) => {
      if (event.newState !== "open") return;
      if (!canEdit()) return event.preventDefault();
      if (drawerOpen()) setDrawer(false);
    });
    new MutationObserver(() => {
      if (weather.matches(":popover-open") && !canEdit()) weather.hidePopover();
    }).observe(document.body, { attributes: true, attributeFilter: ["class", "data-mode"] });
    weather.addEventListener("keydown", (event) => event.stopPropagation());
  }
  const d = document.getElementById("reglages-drawer");
  const t = document.getElementById("reglages-toggle");
  let stored = null;
  try {
    stored = storage()?.getItem(DRAWER_KEY);
  } catch {}
  setDrawer(stored === "1", { remember: false });
  // The HUD moved by --ux-drawer-w may animate (pills, cards): again at
  // the end of any transition, and on resize.
  document.addEventListener("transitionend", followDrawer);
  window.addEventListener("resize", followDrawer);
  document.addEventListener("click", (e) => {
    const sound = e.target.closest(".sound-toggle");
    if (sound) setDrawer(soundButton !== sound, { sound, focus: true, remember: false });
  }, true);
  t?.addEventListener("click", (e) => {
    e.preventDefault();
    setDrawer(!!soundButton || !drawerOpen(), { focus: e.detail === 0 });
    if (e.detail > 0) t.blur();
  });
  d?.addEventListener("click", (e) => {
    if (e.target.closest("[data-action='close-reglages']")) {
      e.preventDefault();
      setDrawer(false, { focus: true });
    }
  });
  d?.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      // Before the viewer: Échap closes the drawer only.
      e.preventDefault();
      e.stopPropagation();
      setDrawer(false, { focus: true });
    }
  });

  window.pyren3dUxInfo = () => JSON.stringify(info());
  window.pyren3dUxSet = (o = {}) => {
    if (typeof o.drawer === "boolean") setDrawer(o.drawer);
    return JSON.stringify(info());
  };

}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
}

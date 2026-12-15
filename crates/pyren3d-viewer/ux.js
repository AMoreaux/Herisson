// US-33 « Passe UX globale » — page side of the HUD changes that need no
// app state:
//   * S-1: the « Réglages · Couches » drawer on the right edge (Habillage,
//     Végétation et rochers, Densité, Météo, Détail du relief), toggled by
//     its pill, closed by × or Échap (focus inside), state remembered in
//     localStorage `pyrenees3d.reglages.ouvert` (closed by default). Its
//     width is published as `--ux-drawer-w` on <html> (0 when closed): the
//     right-anchored HUD (cards, weather pill, Trail dock and rail) moves
//     by it, so nothing ever sits under the drawer.
//   * S-3 (b): the « Bienvenue » card of the first visit (four map
//     gestures), non-modal, shown once: `pyrenees3d.bienvenue.vue` = "1"
//     once dismissed. It replaces the automatic opening of the Commandes.
//   * the test hooks `pyren3dUxInfo()`, `pyren3dUxSet({drawer, welcome})`
//     and `pyren3dWelcome(true|false)`.
// The loading bar (S-5) and the « Profil » pill (S-2) are painted by the
// wasm; this file only reads them back for `pyren3dUxInfo`.

export const DRAWER_KEY = "pyrenees3d.reglages.ouvert";
export const WELCOME_KEY = "pyrenees3d.bienvenue.vue";
/** Width of the open drawer plus its 12 px gap, px (see ux.css). */
export const DRAWER_W = 284;

/**
 * The rail's `left`, px: 8 px right of the dock, but left of the open
 * drawer (`drawerLeft` = its left edge minus its 12 px gap, the viewport
 * width when closed). Same formula as `dest_paint_rail` (app_destination.rs).
 */
export function railLeft(dockRight, drawerLeft) {
  return Math.min(dockRight + 8, Math.max(drawerLeft - 158, 0));
}

/** A card's `left`, px, kept 8 px from the left edge and the drawer. */
export function cardLeft(left, width, drawerLeft) {
  return Math.min(Math.max(left, 8), Math.max(drawerLeft - width - 8, 8));
}

/** The elements measured by `pyren3dUxInfo` (name → selector). */
export const WATCHED = {
  drawer: "#reglages-drawer",
  drawerToggle: "#reglages-toggle",
  actionRail: "#actions-rail",
  dock: "#trail-dock",
  destCard: "#dest-card",
  refugeCard: "#refuge-card",
  credits: "#credits-box",
  modeBar: "#mode-switch",
  weatherPill: "#meteo-pill",
  searchBox: "#summit-search",
  decouvrirPanel: "#discover-panel",
  welcomeCard: "#welcome-card",
  profilPill: "#profil-pill",
  // Beyond the list of the story: the other HUD pills they could meet.
  sunPill: "#sun-time",
  navTools: "#nav-tools",
  discoverPill: "#discover-toggle",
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

/**
 * Places what the wasm positions from the dock and the drawer (the US-37
 * action rail, the destination card) right away: the wasm does it once per
 * frame, which can be long after the toggle on a slow GPU. Same formulas
 * as app_destination.rs, so the next frame writes the same values.
 */
function followDrawer() {
  const dl = drawerLeft();
  const rail = document.getElementById("actions-rail");
  const dock = document.getElementById("trail-dock");
  if (rail && !rail.hidden && dock && !dock.hidden) {
    const r = dock.getBoundingClientRect();
    if (r.width > 0) setStyle(rail, "left", railLeft(r.right, dl));
  }
  const card = document.getElementById("dest-card");
  if (card && !card.hidden) {
    const r = card.getBoundingClientRect();
    if (r.width > 0) setStyle(card, "left", cardLeft(r.left, Math.max(r.width, 250), dl));
  }
}

function setDrawer(open, { remember = true, focus = false } = {}) {
  const d = document.getElementById("reglages-drawer");
  const t = document.getElementById("reglages-toggle");
  if (!d) return;
  d.hidden = !open;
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
    else t?.focus();
  }
}

function welcomeVisible() {
  const w = document.getElementById("welcome-card");
  return !!w && !w.hidden;
}

function setWelcome(show, { remember = true } = {}) {
  const w = document.getElementById("welcome-card");
  if (!w) return;
  w.hidden = !show;
  if (!show && remember) {
    try {
      storage()?.setItem(WELCOME_KEY, "1");
    } catch {}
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
    welcome: { visible: welcomeVisible() },
    loading,
    profilPill: { text: document.getElementById("profil-pill")?.textContent.trim() || "" },
    weatherBadges: weatherBadges(),
    modeKeys: modeKeys(buttons),
    rects,
    // A panel covering the pill that opened it is intended.
    collisions: collisions(rects, [["decouvrirPanel", "discoverPill"]]),
  };
}

export const TOUR_KEY = "pyrenees3d.tour.vue";

const steps = [
  ["Explorez la 3D", "Glissez pour explorer, zoomez à la molette et tournez au clic droit. En Réaliste, cliquez sur un sommet puis sur « Aller ici » pour le rejoindre.",
    '#mode-switch [data-mode="carte"]', "#nav-tools"],
  ["209 itinéraires", "Ouvrez Découvrir. Choisissez un refuge ou un parking, puis filtrez par durée, niveau et matériel. Importez vos GPX dans Traces · Photos.",
    "#discover-toggle", "#traces-toggle"],
  ["Profil et Sac", "Renseignez votre VO₂max et votre fréquence cardiaque dans Profil. Appuyez sur O pour ouvrir le Sac et choisir eau, vêtements, crampons et ravitaillement parmi 26 références.",
    "#profil-pill", "#discover-toggle"],
  ["Météo et refuges", "Dans Réglages, essayez les prévisions à 48 h ou une journée d’orage. En Réaliste, faites le plein aux refuges gardés.",
    "#reglages-toggle", "#meteo-pill"],
  ["Simulez votre sortie", "Choisissez Trail puis Réaliste. Buvez et mangez à la souris. Sur un itinéraire, lancez la course avec Y, accélérez avec K et ouvrez le bilan avec X. Vous pouvez aussi générer un fantôme GPX.",
    '#mode-switch [data-mode="trail"]', "#trail-dock"],
];

// Keep the bubble separate from the HUD, including when a panel opens.
export function tourPosition(anchor, obstacles, w, h, width, height) {
  const fits = (x, y) => x >= 16 && y >= 16 && x+w <= width-16 && y+h <= height-16 &&
    !obstacles.some((r) => r.visible && intersects({x:x-8, y:y-8, w:w+16, h:h+16}, r));
  if (anchor) {
    const a = anchor;
    const left = Math.max(16, Math.min(a.x, width-w-16));
    const top = Math.max(16, Math.min(a.y, height-h-16));
    for (const [x,y,side] of [
      [left,a.y+a.h+16,"top"], [a.x+a.w+16,top,"left"],
      [left,a.y-h-16,"bottom"], [a.x-w-16,top,"right"],
    ]) {
      if (fits(x,y)) return {x,y,side};
    }
  }
  const cx = Math.round((width-w)/2), cy = Math.round((height-h)/2);
  if (!fits(cx,cy)) {
    // All obstacle edges are potential free columns or rows.
    const xs = new Set([cx,16,width-w-16]), ys = new Set([cy,16,height-h-16]);
    for (const r of obstacles.filter((r) => r.visible)) {
      xs.add(r.x+r.w+8).add(r.x-w-8);
      ys.add(r.y+r.h+8).add(r.y-h-8);
    }
    for (const y of ys) for (const x of xs) if (fits(x,y)) return {x,y};
  }
  return {x:cx,y:cy};
}

function wireTour() {
  const byId = (id) => document.getElementById(id);
  const bubble = byId("tour"), ring = byId("tour-ring");
  const next = byId("tour-next"), prev = byId("tour-prev"), skip = byId("tour-skip");
  let index = -1, anchor = null, suspended = false, returnTo;
  const small = () => innerWidth < 1024 || innerHeight < 640;
  function place() {
    if (index < 0) return;
    const rects = info().rects;
    const extra = ["sortie-bar", "traces-panel", "fiche", "traces-toggle", "trails-toggle", "mp-toggle", "realiste-pause"];
    const obstacles = [...Object.values(rects), ...extra.map(id => rectOf(byId(id)))];
    const phase = document.querySelector("#sortie-bar [data-phase]")?.dataset.phase;
    const running = phase === "en-cours" || phase === "pause";
    const sel = !suspended && !running && steps[index].slice(2).find(s => rectOf(document.querySelector(s)).visible);
    const a = sel ? rectOf(document.querySelector(sel)) : null;
    // The Traces fallback shares a row with Sentiers. Keep the ring on
    // Traces while placing the bubble past the whole row.
    const row = sel === "#traces-toggle" ? rectOf(byId("trails-toggle")) : null;
    const placement = row?.visible ? {...a, w:Math.max(a.w, row.x + row.w - a.x)} : a;
    const {x,y,side} = tourPosition(placement, suspended ? [] : obstacles, bubble.offsetWidth, bubble.offsetHeight, innerWidth, innerHeight);
    bubble.style.left = x+"px";
    bubble.style.top = y+"px";
    bubble.dataset.side = side || "";
    anchor = side ? sel : null;
    ring.hidden = !anchor;
    if (anchor) {
      Object.assign(ring.style, {left:a.x-4+"px", top:a.y-4+"px", width:a.w+8+"px", height:a.h+8+"px"});
      const vertical = side === "top" || side === "bottom";
      const tip = vertical ? a.x+a.w/2-x : a.y+a.h/2-y;
      const limit = vertical ? bubble.offsetWidth : bubble.offsetHeight;
      bubble.style.setProperty("--tip", Math.max(18,Math.min(limit-18,tip))+"px");
    }
  }
  function paint() {
    suspended = small();
    const [title,copy] = steps[index];
    bubble.setAttribute("aria-label", "Visite guidée, étape "+(index+1)+" sur 5");
    byId("tour-count").textContent = "Étape "+(index+1)+" / 5";
    byId("tour-title").textContent = suspended ? "Agrandissez la fenêtre pour continuer" : title;
    byId("tour-copy").textContent = suspended ? "Le guide nécessite une fenêtre d’au moins 1 024 × 640 pixels." : copy;
    prev.hidden = suspended || index === 0;
    next.hidden = suspended;
    next.textContent = index === steps.length-1 ? "Terminer" : "Suivant";
    bubble.hidden = false;
    place();
    (suspended ? skip : next).focus({preventScroll:true});
  }
  function end() {
    index = -1;
    anchor = null;
    bubble.hidden = ring.hidden = true;
    try { storage()?.setItem(TOUR_KEY,"1"); } catch {}
    returnTo?.focus({preventScroll:true});
  }
  function show(n) {
    if (n === steps.length) return end();
    if (n < 0) return;
    index = n;
    if (welcomeVisible()) setWelcome(false);
    if (drawerOpen()) setDrawer(false);
    for (const sel of ["#help-close", ".pf-close", ".sac-close", "#discover-toggle[aria-expanded=true]",
      "#traces-toggle[aria-expanded=true]", "#mp-toggle[aria-expanded=true]", "#dest-card [data-dest=close]",
      "#fiche-close", ".tc-close"]) {
      for (const button of document.querySelectorAll(sel)) {
        if (rectOf(button).visible) button.click();
      }
    }
    paint();
    requestAnimationFrame(place);
  }
  for (const button of document.querySelectorAll("[data-tour-start]")) {
    button.addEventListener("click", () => {
      returnTo = byId(button.closest("#reglages-drawer") ? "reglages-toggle" : "help-open");
      show(0);
    });
  }
  skip.onclick = end;
  next.onclick = () => show(index+1);
  prev.onclick = () => show(index-1);
  window.addEventListener("keydown", (e) => {
    if (index < 0 || !["Tab","Escape","ArrowLeft","ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === "Escape") return end();
    if (e.key === "Tab") {
      const list = [skip,prev,next].filter(b => !b.hidden);
      const i = list.indexOf(document.activeElement);
      list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus();
    } else if (!suspended && !e.repeat) show(index+(e.key === "ArrowRight" ? 1 : -1));
  }, true);
  window.addEventListener("resize", () => {
    if (index >= 0 && suspended !== small()) paint();
    else place();
  });
  const panels = new MutationObserver(() => {
    if (index >= 0) requestAnimationFrame(place);
  });
  for (const sel of [...Object.values(WATCHED), "#traces-panel", "#sortie-bar", "#realiste-pause"]) {
    const el = document.querySelector(sel);
    if (el) panels.observe(el, {attributes:true, attributeFilter:["hidden"]});
  }
  window.pyren3dTourInfo = () => JSON.stringify({
    etape:index+1, total:steps.length, anchor, suspended:index >= 0 && suspended,
    rect: index < 0 ? null : rectOf(bubble),
  });
}

function wire() {
  wireTour();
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
  t?.addEventListener("click", (e) => {
    e.preventDefault();
    setDrawer(!drawerOpen(), { focus: e.detail === 0 });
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

  const w = document.getElementById("welcome-card");
  let seen = null;
  try {
    seen = storage()?.getItem(WELCOME_KEY);
  } catch {}
  setWelcome(seen === null, { remember: false });
  w?.addEventListener("click", (e) => {
    const a = e.target.closest("[data-action]")?.dataset.action;
    if (!a) return;
    e.preventDefault();
    setWelcome(false);
  });
  // Leaving the map (another mode) or opening Découvrir ends the welcome:
  // its gestures are those of the Carte, and it never sits on the panel.
  const follow = () => {
    if (!welcomeVisible()) return;
    const mode = document.body.dataset.mode;
    const disc = document.getElementById("discover-panel");
    if ((mode && mode !== "carte") || (disc && !disc.hidden)) setWelcome(false);
  };
  const obs = new MutationObserver(follow);
  obs.observe(document.body, { attributes: true, attributeFilter: ["data-mode"] });
  const disc = document.getElementById("discover-panel");
  if (disc) obs.observe(disc, { attributes: true, attributeFilter: ["hidden"] });

  window.pyren3dUxInfo = () => JSON.stringify(info());
  window.pyren3dUxSet = (o = {}) => {
    if (typeof o.drawer === "boolean") setDrawer(o.drawer);
    if (typeof o.welcome === "boolean") setWelcome(o.welcome);
    return JSON.stringify(info());
  };
  window.pyren3dWelcome = (show = true) => {
    setWelcome(!!show);
    return welcomeVisible();
  };
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
}

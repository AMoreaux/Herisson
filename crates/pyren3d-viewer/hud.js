import { icons, esc } from "./course.js";
const paths = {
  ...icons,
  pause: "M8 5v14M16 5v14",
  more: "M4 12h1m6 0h1m6 0h1",
  heart: "M12 21 3 12C-2 4 8 1 12 7c4-6 14-3 9 5Z",
  pulse: "M2 12h5l3-9 4 18 3-9h5",
  bolt: "M14 2 4 14h7l-1 8 10-13h-7z",
  ridge: "M1 19 9 5l5 8 3-5 6 11ZM6 10l3 2 3-2",
  arrow: "m6 9 6 6 6-6",
  stop: "M6 6h12v12H6z",
  cloud: "M5 18a4 4 0 0 1 0-8A6 6 0 0 1 17 9a4.5 4.5 0 0 1 1 9Z",
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const num = (n, d = 0) =>
  n == null ? "?" : (n + 0).toLocaleString("fr-FR", { maximumFractionDigits: d });
const km = (m) => num(m / 1000, 1) + " km";
const dist = (m) => (m < 1000 ? num(Math.max(0, m)) + " m" : km(m));
const pad = (n) => String(n).padStart(2, "0");
export const elapsed = (t) => [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(pad).join(":");
const paris = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
});
const local = (t) => paris.format(t * 1000);
const speeds = [1, 2, 5, 10, 20, 50];
const names = ["Sous Z1", "Récupération", "Endurance", "Tempo", "Seuil", "VO₂max"];
const colors = ["#9caec0", "#89c9ff", "#70dfab", "#ffc966", "#ff9554", "#ff727e"];
const weatherIcon = (text) =>
  /pluie|averse|bruine|orage/i.test(text)
    ? "rain"
    : /neige/i.test(text)
      ? "snow"
      : /clair|soleil|dégagé/i.test(text)
        ? "sun"
        : "cloud";
const press = (key, body, attrs = "") =>
  `<button type="button" data-h="${key}" ${attrs}>${body}</button>`;
const zones = () =>
  `<div class="rh-zones" role="group" aria-label="Intensité cible">${names
    .slice(1)
    .map((name, i) =>
      press(
        "z" + (i + 1),
        "Z" + (i + 1),
        `title="${name} · touche ${i + 1}" style="--zc:${colors[i + 1]}"`,
      ),
    )
    .join("")}</div>`;
const by = (id) => document.getElementById(id);
const read = (id) => by(id)?.textContent || "";
const set = (id, value) => {
  const el = by(id);
  if (el.textContent !== String(value)) el.textContent = value;
};
const call = (cmd, zone) =>
  JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "hud-" + cmd, zone })));
const native = (selector) => document.querySelector(selector)?.click();

export function upcoming(route, cursor) {
  if (!route) return [];
  return [
    ...route.water.map((w) => ({
      ...w,
      title: w.potable ? "Point d’eau" : "Source · potabilité inconnue",
      icon: "drop",
    })),
    ...route.huts.map((h) => ({ ...h, title: h.name, icon: "ridge" })),
  ]
    .filter((e) => e.m > cursor + 1)
    .sort((a, b) => a.m - b.m);
}
export function remaining(profile, d) {
  if (!profile?.length) return 0;
  const i = profile.findIndex((p) => p[0] >= d);
  if (i < 0) return 0;
  const [x, , a] = profile[i],
    prev = profile[Math.max(i - 1, 0)];
  return Math.max(0, profile.at(-1)[2] - a + ((a - prev[2]) * (x - d)) / Math.max(x - prev[0], 1));
}
function graph(route, cursor, large = false) {
  const pts = route?.profile;
  if (!pts?.length || !pts.at(-1)[0]) return "";
  const min = Math.min(...pts.map((p) => p[1])),
    max = Math.max(...pts.map((p) => p[1]));
  const width = large ? 840 : 260,
    height = large ? 126 : 34;
  const x = (d) => Math.min(width, (width * d) / pts.at(-1)[0]),
    y = (h) => height - 5 - ((height - 10) * (h - min)) / Math.max(max - min, 1);
  const line = pts.map(([d, h]) => x(d).toFixed(1) + "," + y(h).toFixed(1)).join(" ");
  const idx = pts.findIndex((p) => p[0] >= cursor);
  const here = pts[idx < 0 ? pts.length - 1 : idx],
    mark = x(cursor);
  const id = large ? "rh-big" : "rh-mini";
  return `<svg class="rh-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Profil de ${num(min)} à ${num(max)} mètres">
 <defs><linearGradient id="${id}" x2="0" y2="1"><stop stop-color="#ff995e" stop-opacity=".42"/><stop offset="1" stop-color="#ff8546" stop-opacity=".03"/></linearGradient>
 <clipPath id="${id}-past"><rect width="${mark}" height="${height}"/></clipPath></defs>
 <polygon fill="url(#${id})" points="0,${height} ${line} ${width},${height}"/>
 <polyline stroke="#f69c68" stroke-width="1.6" points="${line}" fill="none"/>
 <polyline clip-path="url(#${id}-past)" stroke="#fff" stroke-width="2" points="${line}" fill="none"/>
 ${
   large
     ? upcoming(route, cursor)
         .map(
           (p) =>
             `<circle cx="${x(p.m)}" cy="${y((pts.find((q) => q[0] >= p.m) || here)[1])}" r="4" fill="${p.icon === "drop" ? "#70ceff" : "#b9a2ff"}"><title>${esc(p.title)} · ${km(p.m)}</title></circle>`,
         )
         .join("")
     : ""
 }
 <line x1="${mark}" x2="${mark}" y1="0" y2="${height}" stroke="#fff" stroke-dasharray="2 3"/>
 <circle r="${large ? 5 : 3.5}" cx="${mark}" cy="${y(here[1])}" stroke="#fff" stroke-width="1.5" fill="#ff803b"/></svg>`;
}

const markup = () => `
  <section class="rh-route rh-glass" aria-label="Parcours">
  <header>${icon("ridge")}<strong id="rh-name"></strong></header>
  <div id="rh-profile"></div><div class="rh-between"><span id="rh-left"></span><span id="rh-up"></span></div></section>
  <div class="rh-clock rh-glass">
  ${press("pause", icon("pause"), 'id="rh-pause" aria-label="Pause" title="Pause · Espace"')}
  <time id="rh-timer"></time>
  ${press("speed", '<b id="rh-mult"></b>' + icon("arrow"), 'id="rh-speed" aria-label="Vitesse de simulation"')}
  ${press("end", icon("stop"), 'title="Terminer la sortie · X" aria-label="Terminer la sortie"')}
  <div class="rh-pop rh-glass" id="rh-speeds" hidden>${speeds.map((x, i) => press("s" + i, "×" + x)).join("")}</div></div>
  <section class="rh-weather rh-glass"><div><span id="rh-sky"></span><b id="rh-temp"></b>${icon("wind")}<span id="rh-wind"></span><time id="rh-hour"></time></div>
  <small id="rh-condition"></small><a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo · CC BY 4.0</a></section>
  <aside id="rh-near" hidden>${press("bag", icon("pin") + '<span id="rh-next"></span>' + icon("next"))}</aside>
  <section class="rh-health rh-glass" aria-label="État du coureur">
  <div>${icon("heart")}<b id="rh-hr"></b><span>bpm</span><strong id="rh-zone"></strong></div>
  <div>${icon("bolt")}<span>Énergie</span><b id="rh-energy"></b></div>
  <div>${icon("drop")}<span>Eau</span><b id="rh-water"></b></div>
  </section>
  <section class="rh-effort rh-glass"><div class="rh-between"><strong id="rh-target"></strong><small id="rh-bounds"></small></div>
  ${zones()}<div class="rh-data"><span id="rh-pace"></span><span id="rh-grade"></span><span id="rh-speed-val"></span></div>
  <div id="rh-limit" role="status" hidden></div></section>
  <nav class="rh-tools" aria-label="Course">
  ${press("plan", icon("pulse") + "Stratégie <kbd>Tab</kbd>", 'id="rh-plan"')}
  ${press("bag", icon("bag") + "Sac <kbd>B</kbd>", 'id="rh-bag" aria-controls="actions-rail"')}
  ${press("more", icon("more"), 'id="rh-more" aria-label="Options de course"')}
  </nav>
  <div id="rh-options" class="rh-pop rh-glass" hidden>
  <small>Décisions en course</small>
  <div>${press("auto", "Auto")}${press("ask", "Me demander")}</div>
  ${press("pilot", "", 'id="rh-pilot"')}
  ${press("full", "Interface détaillée")}
  ${press("help", "Commandes")}${press("settings", "Réglages")}
  </div>
  <div id="rh-bag-head" hidden>${icon("bag")}<b>Mon sac</b>${press("bag", icon("close"), 'aria-label="Fermer le sac"')}</div>
  <dialog id="rh-strategy" aria-labelledby="rh-title">
  <header><div><small>STRATÉGIE · EN PAUSE</small><h2 id="rh-title"></h2></div>${press("cancel", icon("close"), 'aria-label="Fermer la stratégie"')}</header>
  <div class="rh-body">
  <div class="rh-plan-top"><div><small id="rh-preview-zone">Intensité prévue</small>${zones()}</div><div id="rh-projected" aria-live="polite"></div></div>
  <div class="rh-between" id="rh-remaining"></div><div id="rh-plot"></div>
  <div id="rh-weather-row"></div>
  <div class="rh-grid"><section><h3>Prochains événements</h3><div id="rh-events"></div></section>
  <section><h3>Autonomie</h3><div id="rh-stock"></div><h3>Points de passage</h3><div id="rh-stops"></div></section></div>
  </div>
  <footer><small>Projection en gestion automatique · <a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo (CC BY 4.0)</a></small>${press("apply", "", 'id="rh-apply"')}</footer></dialog>`;

function selectZone(parent, zone) {
  for (const b of parent.querySelectorAll(".rh-zones button"))
    b.setAttribute("aria-pressed", b.dataset.h === "z" + zone);
}
function row(symbol, title, label) {
  return `<div class="rh-item">${icon(symbol)}<span>${esc(title)}</span><b>${esc(label)}</b></div>`;
}
function renderPlan(live, plan, choice) {
  const { scene, time } = live;
  const events = plan.events || [];
  set(
    "rh-preview-zone",
    "Cible Z" + choice + " · " + names[choice] + (plan.bounds ? " · " + plan.bounds : ""),
  );
  const at = (e) => local(scene + e.seconds - time);
  const actual = plan.arrived ? "Arrivée estimée" : "Arrêt prévu";
  const shortages = ["flasques-vides", "sac-vide"]
    .map((code) => events.find((e) => e.code === code))
    .filter(Boolean);
  const stock = plan.error
    ? ""
    : row("drop", "Eau à l’" + (plan.arrived ? "arrivée" : "arrêt"), num(plan.water, 2) + " L") +
      row("bolt", "Réserves finales", num(plan.energy) + " %");
  by("rh-projected").innerHTML = plan.error
    ? esc(plan.error)
    : `<div><small>${actual}</small><b>${plan.arrived ? at(plan) : km(plan.distance)}</b></div><div><small>Temps restant</small><b>${elapsed(Math.max(0, plan.seconds - time))}</b></div>`;
  by("rh-stock").innerHTML =
    row("drop", "Eau disponible", num(live.water, 2) + " / " + num(live.capacity, 2) + " L") +
    row("drop", "Déficit hydrique", num(live.deficit * 100, 1) + " %") +
    row("bag", "Glucides en sac", num(live.food) + " g") +
    row("pulse", "En absorption", num(live.digesting) + " g") +
    stock +
    shortages
      .map((e) =>
        row(
          "flag",
          e.code === "flasques-vides" ? "Flasques vides" : "Vivres épuisés",
          km(e.m) + " · " + at(e),
        ),
      )
      .join("");
  by("rh-weather-row").innerHTML = (plan.weather || [])
    .map(
      (w) =>
        `<div><small>${local(w.at)} · ${km(w.m)}</small><b>${icon(weatherIcon(w.label))}${num(w.temp)} °C</b><span>${esc(w.label)} · ${num(w.wind)} km/h</span></div>`,
    )
    .join("");
  by("rh-events").innerHTML =
    events
      .map((e) =>
        row(
          {
            water: "drop",
            food: "bag",
            warning: "flag",
            finish: "flag",
            gear: "layers",
            weather: "wind",
          }[e.kind],
          e.text.replace(/ \(auto\)$/, ""),
          km(e.m) + " · " + at(e),
        ),
      )
      .join("") || (plan.error ? "Suivre le tracé pour afficher la suite." : "Aucun événement prévu.");
}

function init() {
  const body = document.body,
    root = document.createElement("div");
  root.id = "race-hud";
  root.lang = "fr";
  root.hidden = true;
  root.innerHTML = markup();
  body.append(root);
  const dialog = by("rh-strategy"),
    rail = by("actions-rail");
  const back = document.createElement("button");
  back.id = "rh-back";
  back.hidden = true;
  back.textContent = "Vue immersive";
  body.append(back);
  const tools = document.createElement("button");
  tools.id = "rh-explore";
  tools.innerHTML = icon("layers") + "Outils";
  tools.setAttribute("aria-expanded", "false");
  by("traces-toggle").before(tools);
  function explore(open) {
    tools.setAttribute("aria-expanded", open);
    body.classList.toggle("rh-explore-open", open);
  }
  tools.onclick = () => explore(!body.classList.contains("rh-explore-open"));
  let live,
    route,
    key,
    drawn,
    menu = "",
    detailed = false,
    planFrame,
    resume,
    choice;
  function panel(name = "") {
    menu = name;
    by("rh-speeds").hidden = name !== "speed";
    by("rh-options").hidden = name !== "more";
    by("rh-bag-head").hidden = name !== "bag";
    body.classList.toggle("rh-packed", name === "bag");
    for (const k of ["bag", "more", "speed"]) by("rh-" + k).setAttribute("aria-expanded", name === k);
  }
  function project(z) {
    choice = z;
    selectZone(dialog, z);
    cancelAnimationFrame(planFrame);
    set("rh-apply", (resume ? "Reprendre" : "Valider") + " en Z" + z);
    set("rh-projected", "Calcul de la suite…");
    for (const id of ["rh-weather-row", "rh-events", "rh-stock"]) by(id).replaceChildren();
    const snapshot = live;
    function step(cmd) {
      const plan = call(cmd, z);
      if (plan.waiting) planFrame = requestAnimationFrame(() => step("next"));
      else renderPlan(snapshot, plan, z);
    }
    step("plan");
  }
  function openStrategy() {
    const held = call("pause");
    if (held.error) return;
    resume = held.resume;
    live = call("now");
    panel();
    set("rh-title", live.name || "Sortie libre");
    by("rh-remaining").innerHTML =
      `<b>${km(live.distance)} parcourus</b><span>${live.length ? dist(Math.max(0, live.length - live.cursor)) + " restants · D+ " + num(remaining(route.profile, live.cursor)) + " m" : "Altitude " + num(live.alt) + " m"}</span>`;
    by("rh-plot").innerHTML = graph(route, live.cursor, true);
    by("rh-stops").innerHTML =
      upcoming(route, live.cursor)
        .map((p) => row(p.icon, p.title, "dans " + dist(p.m - live.cursor)))
        .join("") || "Aucun point à venir sur ce tracé.";
    dialog.showModal();
    by("rh-plot").parentElement.scrollTop = 0;
    project(live.zone);
  }
  function closeStrategy(apply = false, abort = false) {
    cancelAnimationFrame(planFrame);
    call("cancel");
    if (apply) call("zone", choice);
    dialog.close();
    if (resume && !abort) call("resume");
    by("rh-plan").blur();
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    closeStrategy();
  };
  function view(on) {
    detailed = on;
    panel();
    back.hidden = !on;
    body.classList.toggle("rh-live", !on);
    root.hidden = on;
  }
  back.onclick = () => view(false);
  function activate(action) {
    if (/^z[1-5]$/.test(action)) {
      if (dialog.open) project(+action[1]);
      else call("zone", +action[1]);
      return;
    }
    if (["speed", "more", "bag"].includes(action)) return panel(menu === action ? "" : action);
    if (/^s\d$/.test(action)) native(`#sortie-bar [data-so=mult][data-i="${action[1]}"]`);
    switch (action) {
      case "plan":
        return openStrategy();
      case "apply":
        return closeStrategy(true);
      case "cancel":
        return closeStrategy();
      case "pause":
      case "end":
        native(`#sortie-bar [data-so="${action}"]`);
        break;
      case "pilot":
        native(`#sortie-bar [data-so="${live.auto ? "manuel" : "autoplay"}"]`);
        break;
      case "auto":
      case "ask":
        native(`#sortie-bar [data-so=gestion][data-v="${action === "ask" ? "demander" : "auto"}"]`);
        return;
      case "full":
        return view(true);
      case "help":
        by("help-open").click();
        break;
      case "settings":
        by("reglages-toggle").click();
        break;
    }
    panel();
  }
  root.addEventListener("click", (e) => {
    const button = e.target.closest("[data-h]");
    if (!button) return;
    e.stopPropagation();
    if (e.detail && !dialog.open) button.blur();
    activate(button.dataset.h);
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (menu && !root.contains(e.target) && !rail.contains(e.target)) panel();
      if (
        ![tools, by("traces-toggle"), by("trails-toggle"), by("mp-toggle"), by("profil-pill")].some(
          (el) => el.contains(e.target),
        )
      )
        explore(false);
    },
    true,
  );
  const obstructed = () =>
    document.querySelector(
      ":is(#sortie-overlay,#sortie-bilan,#help,#sac-dialog,#auth-dialog,#profil-dialog,#reglages-drawer,#traces-panel,#mp-panel,#discover-panel,#dest-card,#realiste-card,#fantome-pop,#tour):not([hidden])",
    );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && body.classList.contains("rh-explore-open")) {
        explore(false);
        return;
      }
      if (root.hidden || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const n = /^(Digit|Numpad)[1-5]$/.test(e.code) ? +e.code.at(-1) : 0;
      if (dialog.open) {
        e.stopImmediatePropagation();
        if (n) {
          e.preventDefault();
          if (!e.repeat) project(n);
        }
        return;
      }
      if (n && !by("sortie-overlay").hidden) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) native(`#sortie-overlay .so-alert [data-so=zone][data-v="${n}"]`);
        return;
      }
      if (
        !live?.free ||
        obstructed() ||
        e.target.closest("input,textarea,select,[contenteditable=true]")
      )
        return;
      const terrain = e.target === body || e.target.tagName === "CANVAS";
      let action = n
        ? "z" + n
        : e.code === "KeyB"
          ? "bag"
          : e.key === "Tab" && terrain && !e.shiftKey && !menu
            ? "plan"
            : null;
      if (e.key === "Escape" && menu) action = menu;
      if (!action) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) activate(action);
    },
    true,
  );
  function paint(s) {
    const nextKey = [s.name, s.length].join("/");
    if (key !== nextKey) {
      key = nextKey;
      route = s.length ? call("route") : null;
      drawn = null;
      set("rh-name", s.name || "Sortie libre");
    }
    if (drawn !== Math.floor(s.cursor / 10)) {
      drawn = Math.floor(s.cursor / 10);
      by("rh-profile").innerHTML = graph(route, s.cursor);
    }
    const left = Math.max(0, s.length - s.cursor);
    set(
      "rh-left",
      s.finished ? "Arrivée" : s.length ? dist(left) + " restants" : dist(s.distance) + " parcourus",
    );
    set(
      "rh-up",
      s.length ? "D+ " + num(remaining(route.profile, s.cursor)) + " m" : "Alt. " + num(s.alt) + " m",
    );
    set("rh-timer", elapsed(s.time));
    const pause = by("rh-pause"),
      label = s.paused ? "Reprendre" : "Pause";
    if (pause.dataset.label !== label) {
      pause.dataset.label = label;
      pause.title = label + " · Espace";
      pause.setAttribute("aria-label", label);
      pause.innerHTML = icon(s.paused ? "play" : "pause");
    }
    set("rh-mult", s.auto ? "×" + speeds[s.speed] : "Manuel");
    by("rh-speed").disabled = !s.auto;
    set("rh-pilot", s.auto ? "Passer en manuel" : "Suivre le tracé");
    for (const b of by("rh-speeds").children)
      b.setAttribute("aria-pressed", +b.dataset.h[1] === s.speed);
    for (const b of by("rh-options").querySelectorAll("div button"))
      b.setAttribute("aria-pressed", (b.dataset.h === "ask") === s.asking);
    const w = s.weather;
    const sky = by("rh-sky"),
      symbol = weatherIcon(w?.label);
    if (sky.dataset.symbol !== symbol) {
      sky.dataset.symbol = symbol;
      sky.innerHTML = icon(symbol);
    }
    set("rh-temp", w ? num(w.temp) + " °C" : "Indisponible");
    set("rh-wind", w ? num(w.wind) + " km/h" : "");
    set("rh-hour", local(s.scene));
    set(
      "rh-condition",
      [w?.label, document.querySelector("#meteo-pill .mp-note")?.textContent]
        .filter(Boolean)
        .join(" · "),
    );
    const near = s.auto && upcoming(route, s.cursor)[0];
    by("rh-near").hidden = !near || near.m - s.cursor > 175 || !!menu;
    if (!by("rh-near").hidden) set("rh-next", near.title + " dans " + dist(near.m - s.cursor));
    set("rh-hr", s.hr ? num(s.hr) : read("rg-hr"));
    set("rh-zone", s.actual ? "Z" + s.actual : "Sous Z1");
    by("rh-zone").style.color = colors[s.actual || 0];
    set("rh-energy", num(s.energy * 100) + " %");
    set("rh-water", num(s.water, 2) + " L");
    set("rh-target", "Cible Z" + s.zone + " · " + names[s.zone]);
    set("rh-bounds", s.bounds);
    selectZone(root.querySelector(".rh-effort"), s.zone);
    set("rh-pace", read("rg-pace") + " /km");
    set("rh-grade", (s.slope > 0 ? "+" : "") + num(s.slope * 100) + " %");
    set("rh-speed-val", num(s.velocity * 3.6, 1) + " km/h");
    const limit = read("rg-zsub")
      .replace(/^(Z\d · [^·]+|sous Z1)\s*·?\s*/, "")
      .trim();
    const stop = rail.querySelector(".is-busy .ar-s")?.textContent;
    const note =
      stop ||
      limit.replace(/chaleur \+(\d+)/, "Chaleur +$1 bpm") ||
      (s.breath < 0.95 ? "Souffle " + num(s.breath * 100) + " %" : "");
    by("rh-limit").hidden = !note;
    set("rh-limit", note);
  }
  function tick() {
    const active =
      !by("sortie-bar").hidden && window.pyren3dCourse && !body.classList.contains("course-mode");
    const s = active ? call("now") : null;
    if (!s || s.error) {
      if (live) {
        if (dialog.open) closeStrategy(false, true);
        panel();
        root.hidden = true;
        body.classList.remove("rh-live");
        back.hidden = true;
        live = null;
        key = null;
        detailed = false;
      }
      return;
    }
    if (!live) {
      explore(false);
      view(false);
    }
    live = s;
    if (detailed) return;
    if (!s.free || obstructed()) {
      if (menu) panel();
      if (dialog.open && !s.free) closeStrategy(false, true);
    }
    if (!dialog.open) paint(s);
  }
  setInterval(tick, 160);
}
if (typeof document !== "undefined") init();

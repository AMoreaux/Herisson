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
export const elapsed = (t) =>
  [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(pad).join(":");
const paris = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
});
const local = (t) => paris.format(t * 1000);
const speeds = [1, 2, 5, 10, 20, 50];
function pulseBand(s) {
  const z = s.actual || 0;
  const name = s.zoneNames[z];
  return !z || name === "Z" + z ? name : "Z" + z + " · " + name;
}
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
const slider = (id, label) =>
  `<input class="rh-slider" id="${id}" type="range" min="0" max="100" step="1" aria-label="${label}" value="65">`;
function updateSlider(el, n) {
  if (+el.value !== n) el.value = n;
  el.style.setProperty("--amount", n + "%");
  el.setAttribute("aria-valuetext", n + " %");
}
const by = (id) => document.getElementById(id);
const read = (id) => by(id)?.textContent || "";
const set = (id, value) => {
  const el = by(id);
  if (el.textContent !== String(value)) el.textContent = value;
};
const call = (cmd, intensity, extra) =>
  JSON.parse(window.pyren3dCourse(JSON.stringify({ action: "hud-" + cmd, intensity, ...extra })));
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
  <nav class="rh-modes" aria-label="Mode Trail">
    ${press("libre", icon("ridge") + "Découverte", 'id="rh-libre" title="Explorer librement, sans fatigue"')}
    ${press("realiste", icon("flag") + "Course", 'id="rh-realiste" title="Courir avec son profil et gérer son effort"')}
  </nav>
  ${press("route",icon("trail")+'<span id="rh-route-label">Parcours</span>'+icon("arrow"),'id="rh-route" aria-label="Parcours et destination" title="Parcours et destination" aria-controls="rh-route-info" aria-expanded="false"')}
  <div id="rh-route-info" hidden>
  <header>${icon("trail")}<strong id="rh-name"></strong></header>
  <div id="rh-profile"></div><div class="rh-between"><span id="rh-left"></span><span id="rh-up"></span></div>
  <div id="rh-eta" class="rh-between" hidden><span>Arrivée estimée</span><b id="rh-eta-time"></b></div>
  ${press("routes", icon("trail") + "Itinéraires à proximité", 'class="rh-discovery"')}
  ${press("destination", icon("pin") + '<span id="rh-dest-label"></span>', 'id="rh-destination"')}
  ${press("prepare", icon("flag") + "Préparer une course", 'id="rh-prepare"')}
  </div></section>
  <div class="rh-clock rh-glass">
  ${press("pause", icon("pause"), 'id="rh-pause" aria-label="Pause" title="Pause · Espace"')}
  ${press("vol", icon("back") + "Vol", 'class="rh-discovery" title="Retour en vol · R"')}
  <time id="rh-timer"></time>
  ${press("speed", '<b id="rh-mult"></b>' + icon("arrow"), 'id="rh-speed" aria-controls="rh-speeds" aria-expanded="false" aria-label="Vitesse de simulation"')}
  ${press("end", icon("stop"), 'title="Terminer la sortie · X" aria-label="Terminer la sortie"')}
  ${press("reset", "↺", 'class="rh-discovery" aria-label="Remettre les compteurs à zéro" title="Remettre les compteurs à zéro"')}
  <div class="rh-pop rh-glass" id="rh-speeds" hidden>${speeds.map((x, i) => press("s" + i, "×" + x)).join("")}</div></div>
  <section class="rh-weather rh-glass">
    ${press("weather",'<span id="rh-sky"></span><b id="rh-temp"></b><time id="rh-hour"></time>'+icon("arrow"),'id="rh-weather" title="Météo et heure" aria-controls="rh-conditions" aria-expanded="false"')}
    <div id="rh-conditions" hidden>
      <span>${icon("wind")} Vent <b id="rh-wind"></b></span>
      <small id="rh-condition"></small>
      <a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo · CC BY 4.0</a>
    </div>
  </section>
  <aside id="rh-near" hidden>${press("bag", icon("pin") + '<span id="rh-next"></span>' + icon("next"))}</aside>
  <div class="rh-stats rh-glass">
    ${press("stats",'<span class="rh-course">'+icon("heart")+'<b id="rh-pulse"></b> bpm</span><span class="rh-discovery">'+icon("ridge")+'<b id="rh-elevation"></b></span><span id="rh-covered"></span>Mesures'+icon("arrow"),'id="rh-stats" aria-controls="rh-stats-info" aria-expanded="false"')}
    <section id="rh-stats-info" hidden aria-label="Mesures en direct">
    <div class="rh-health rh-discovery" aria-label="Mesures du parcours">
    <div>${icon("ridge")}<span>Altitude</span><b id="rh-alt"></b></div>
    <div>${icon("up")}<span>Dénivelé +</span><b id="rh-climb"></b></div>
    <div>${icon("trail")}<span>Distance</span><b id="rh-distance"></b></div>
    ${press("profile", icon("user") + " Mon profil " + icon("next"))}
  </div>
  <div class="rh-discovery rh-travel">
    <div class="rh-between"><b id="rh-terrain"></b>${press("snap","Sentiers · I",'id="rh-snap" aria-label="Accrochage aux sentiers"')}</div>
    <svg id="rh-history" viewBox="0 0 200 40" preserveAspectRatio="none" aria-label="Altitude du dernier kilomètre"><polyline fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="rh-data"><span id="rh-walk"></span><span id="rh-slope"></span><span id="rh-velocity"></span></div>
    <small id="rh-move-help"></small>
  </div>
  <div class="rh-health rh-course" aria-label="État du coureur">
  <div>${icon("heart")}<b id="rh-hr"></b><span>bpm</span><strong id="rh-zone"></strong></div>
  <div>${icon("bolt")}<span>Énergie</span><b id="rh-energy"></b></div>
  <div>${icon("drop")}<span>Eau</span><b id="rh-water"></b></div>
  ${press("athlete", icon("user") + " Fiche athlète " + icon("next"), 'id="rh-athlete" aria-controls="rh-runner" aria-expanded="false"')}
  </div>
  <div class="rh-course rh-travel">
    <div class="rh-data"><span id="rh-pace"></span><span id="rh-grade"></span><span id="rh-speed-val"></span></div>
    <div class="rh-between rh-compact-distance"><small>Distance</small><b id="rh-run-distance"></b></div>
    <div class="rh-between"><small>En mouvement</small><b id="rh-moving"></b></div>
    <div class="rh-between"><small title="Ralentis pour reconstituer la réserve. La récupération dépend de la fatigue et de l’intensité.">Réserve intense</small><b id="rh-breath"></b></div>
    <small id="rh-body"></small>
    <div class="rh-between"><small>Altitude</small><b id="rh-location"></b></div>
    <small id="rh-ground"></small>
    <small id="rh-equipment"></small>
  </div>
  </section></div>
  <section class="rh-effort rh-glass rh-course">
  <div class="rh-between"><label for="rh-power" title="J et K pour ajuster par pas de 1 %">Intensité</label><small id="rh-current-pace"></small><strong id="rh-target"></strong></div>
  ${slider("rh-power", "Intensité de course")}
  <button type="button" id="rh-effort" data-h="effort" aria-controls="rh-explain" aria-expanded="false" aria-label="Comprendre mon effort réel">
  <span class="rh-between"><b>Effort réel ${icon("arrow")}</b><span id="rh-band"></span><strong id="rh-load"></strong></span>
  <span class="rh-meter" id="rh-meter" role="meter" aria-label="Effort réel" aria-valuemin="0" aria-valuemax="100"><span></span></span></button>
  <div id="rh-limit" role="status" hidden></div></section>
  <nav class="rh-tools" aria-label="Actions Trail">
  ${press("plan", icon("pulse") + "Stratégie", 'id="rh-plan" title="Stratégie · Tab"')}
  ${press("bag", icon("bag") + "Sac", 'id="rh-bag" title="Sac · B ou O" aria-keyshortcuts="B O" aria-controls="rh-pack"')}
  ${press("more", icon("more"), 'id="rh-more" aria-controls="rh-options" aria-expanded="false" aria-label="Options de course"')}
  </nav>
  <div id="rh-options" class="rh-pop rh-glass" hidden>
  <small class="rh-course">Décisions en course</small>
  <div class="rh-course">${press("auto", "Auto")}${press("ask", "Me demander")}</div>
  ${press("pilot", "", 'id="rh-pilot"')}
  ${press("camera", "Changer de caméra · C")}
  ${press("online", "Courir ensemble · P")}
  ${press("faune", "Carnet naturaliste · Maj+N")}
  ${press("snap", "", 'id="rh-course-snap" class="rh-course"')}
  ${press("last", "Dernière sortie", 'id="rh-last"')}
  ${press("search", "Rechercher un lieu · /")}
  ${press("traces", "Mes traces")}
  ${press("cancel-dest", "Annuler la destination", 'id="rh-cancel-dest"')}
  ${press("rejeu", "Rejouer une trace", 'id="rh-replay"')}
  ${press("vol", "Retour en vol · R", 'class="rh-course"')}
  ${press("help", "Commandes")}${press("settings", "Réglages")}
  </div>
  <aside class="rh-glass" id="rh-runner" hidden aria-label="Fiche athlète">
    <header class="rh-between">${icon("user")}<b>Fiche athlète</b>${press("athlete", icon("close"), 'aria-label="Fermer la fiche athlète"')}</header>
    <div id="rh-athlete-scroll" tabindex="0">
      <div id="rh-athlete-now" class="rh-between"></div>
      <div id="rh-athlete-card"></div>
    </div>
    <footer class="rh-between"><small>Profil au départ · lecture seule</small>${press("effort", icon("pulse") + " Effort et fatigue")}</footer>
  </aside>
  <aside class="rh-glass" id="rh-explain" hidden aria-label="Comprendre mon effort">
    <header class="rh-between">${icon("pulse")}<b>Mon effort</b>${press("effort", icon("close"), 'aria-label="Fermer le détail de l’effort"')}</header>
    <div id="rh-analysis" tabindex="0"></div>
    <footer class="rh-between"><small>Simulation · selon ton profil</small>${press("bag", icon("bag") + " Ouvrir le sac")}</footer>
  </aside>
  <aside class="rh-glass" id="rh-pack" hidden aria-label="Mon sac">
    <div id="rh-bag-head">${icon("bag")}<b>Mon sac</b><span id="rh-weight"></span>${press("bag", icon("close"), 'aria-label="Fermer le sac"')}</div>
    <div id="rh-comfort"></div><div id="rh-pack-status" hidden><span id="rh-message" role="status"></span>${press("cancel-action", "Annuler", 'id="rh-undo" hidden')}</div>
    <div id="rh-inventory"></div>
  </aside>
  <dialog id="rh-strategy" aria-labelledby="rh-title">
  <header><div><small>STRATÉGIE · EN PAUSE</small><h2 id="rh-title"></h2></div>${press("cancel", icon("close"), 'aria-label="Fermer la stratégie"')}</header>
  <div class="rh-body">
  <div class="rh-plan-top"><div><label for="rh-trial" id="rh-trial-label"></label>${slider("rh-trial", "Intensité à la reprise")}<small id="rh-preview-zone"></small></div><div id="rh-projected" aria-live="polite"></div></div>
  <div class="rh-between" id="rh-remaining"></div><div id="rh-plot"></div>
  <div id="rh-weather-row"></div>
  <div class="rh-grid"><section><h3>Prochains événements</h3><div id="rh-events"></div></section>
  <section><h3>Autonomie</h3><div id="rh-stock"></div><h3>Points de passage</h3><div id="rh-stops"></div></section></div>
  </div>
  <footer><small>Projection en gestion automatique · <a target="_blank" rel="noopener" href="https://open-meteo.com/">Open-Meteo (CC BY 4.0)</a></small>${press("apply", "", 'id="rh-apply"')}</footer></dialog>`;

function row(symbol, title, label) {
  return `<div class="rh-item">${icon(symbol)}<span>${esc(title)}</span><b>${esc(label)}</b></div>`;
}
function renderPlan(live, plan) {
  const { scene, time } = live;
  const events = plan.events || [];
  set(
    "rh-preview-zone",
    plan.error
      ? ""
      : `Effort moyen ${num(plan.mean * 100)} % · ${plan.zone ? "Z" + plan.zone : "Sous Z1"}`,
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
      .join("") ||
    (plan.error ? "Suivre le tracé pour afficher la suite." : "Aucun événement prévu.");
}

const comfortLabels = { froid: "Froid", confort: "Confort", chaud: "Chaud" };
const advice = {
  froid: "Récupération du souffle ralentie",
  confort: "Isolation adaptée",
  chaud: "Transpiration et effort accrus",
};
export function packRows(pack, actions) {
  function group(title, symbol, content, none) {
    return `<section><h3>${icon(symbol)}${title}</h3>${content.join("") || `<small>${none}</small>`}</section>`;
  }
  function line(name, meta, kind, i, title, disabled, bar = "") {
    return `<div class="rh-piece"><div><b>${esc(name)}</b><small>${esc(meta)}</small>${bar}</div>${press(
      `use:${kind}:${i}`,
      esc(title),
      `aria-label="${esc(title + " · " + name)}" ${pack.paused || disabled ? "disabled" : ""}`,
    )}</div>`;
  }
  const kit = (worn) => [
    ...pack.layers
      .filter((l) => l.worn === worn)
      .map((l) => {
        const after = l.after;
        const forecast = after
          ? `Prévision · ${comfortLabels[after.state]}${after.wet ? " · isolant mouillé" : ""}${after.state === "chaud" ? " · effort accru" : after.state === "froid" ? " · récupération ralentie" : ""}`
          : `${num(l.g)} g${l.shell ? " · imperméable" : ""}`;
        return line(
          l.name,
          forecast,
          "layer",
          l.index,
          `${worn ? "Retirer" : "Mettre"} · ${pack.change} s`,
          pack.busy,
        );
      }),
    ...pack.gear
      .filter((g) => g.worn === worn)
      .map((g) => {
        const state = actions[g.key];
        const label =
          g.key === "crampons" ? (worn ? "Déchausser" : "Chausser") : worn ? "Ranger" : "Sortir";
        const blocked = g.key === "batons" && g.hands && !worn;
        const meta = blocked
          ? "Passage technique · mains libres"
          : [g.label, state?.detail || num(g.g) + " g", g.usages].filter(Boolean).join(" · ");
        return line(g.name, meta, g.key, 0, label, blocked || pack.busy || !state?.enabled);
      }),
  ];
  const water = pack.water.map((c, i) => {
    const name = c.name + (c.number ? " n°" + c.number : "");
    const bar = `<div class="rh-fill"><i style="width:${(100 * c.ml) / c.max}%"></i></div>`;
    return line(
      name,
      `${num(c.ml)} / ${num(c.max)} ml`,
      "water",
      i,
      c.ml ? `Boire ${num(c.sip)} ml` : "Vide",
      !c.ml || pack.busy,
      bar,
    );
  });
  const refill = actions.ravitailler;
  if (refill)
    water.push(
      line(
        refill.label,
        refill.detail,
        "ravitailler",
        0,
        refill.enabled ? "Accéder" : "Indisponible",
        !refill.enabled || pack.busy,
      ),
    );
  const food = pack.food.map((f, i) =>
    line(
      f.name + " × " + f.qty,
      `${num(f.g)} g de glucides · sans arrêt`,
      "food",
      i,
      f.qty ? "Manger" : "Épuisé",
      !f.qty || pack.busy,
    ),
  );
  return (
    group("Sur moi", "layers", kit(true), "Aucun vêtement ou accessoire porté.") +
    group("Dans mon sac", "bag", kit(false), "Aucun équipement rangé.") +
    group("Hydratation", "drop", water, "Aucun contenant emporté.") +
    group("Alimentation", "bolt", food, "Aucune portion emportée.")
  );
}
// Only blocking dialogs take control of a race. Map cards and side panels
// can stay open across HUD refreshes, including a refuge's destination preview.
const raceDialogs = [
  "sortie-overlay", "sortie-bilan", "help", "sac-dialog", "auth-dialog", "profil-dialog", "tour",
];
export function raceMenuBlocked(free, lookup = by) {
  return !free || raceDialogs.some((id) => lookup(id)?.hidden === false);
}

// Keep the full resource readings in Mesures until there is a reason to act.
export function resourceWarning(s) {
  if (s.breath <= 0.3) return "Réserve intense · " + num(s.breath * 100) + " %";
  if (s.energy <= 0.25) return "Énergie · " + num(s.energy * 100) + " %";
  if (s.capacity > 0 && s.water <= 0.15 * s.capacity) return s.water > 0 ? "Eau · " + num(s.water, 2) + " L" : "Plus d’eau";
  return "";
}

export function trailView(s) {
  if (!s) return "off";
  return s.discovery ? "discovery" : s.ready ? "ready" : "race";
}

const drawers = { route: "rh-route-info", weather: "rh-conditions", stats: "rh-stats-info" };

function init() {
  const body = document.body,
    root = document.createElement("div");
  root.id = "race-hud";
  root.lang = "fr";
  root.hidden = true;
  root.innerHTML = markup() + `
    <div id="rh-ridge">${icon("ridge")}<b id="rh-ridge-alt"></b><span id="rh-ridge-distance"></span></div>
    <button id="rh-scenery" type="button" aria-expanded="false">${icon("layers")}<span>Commandes</span></button>
    <div id="rh-fork" hidden>Bifurcation · Garde ↑ et choisis avec ← ou →</div>
    <div id="rh-keys">↑ Avancer · ← → Tourner · Glisser pour diriger · Maj Courir · R Survol</div>`;
  const scenery = root.querySelector("#rh-scenery");
  function expandControls(open) {
    if (menu) panel();
    scenery.setAttribute("aria-expanded", String(open));
    scenery.querySelector("span").textContent = open ? "Paysage" : "Commandes";
  }
  scenery.onclick = (event) => {
    expandControls(scenery.getAttribute("aria-expanded") !== "true");
    if (event.detail) scenery.blur();
  };
  body.append(root);
  const dialog = by("rh-strategy"),
    rail = by("actions-rail");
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
    planFrame,
    resume,
    choice;

  let rows = "",
    lastMessage = "",
    until = 0;
  function paintPack(error) {
    const p = call("pack");
    if (p.error) return;
    const actions = {};
    for (const el of rail.querySelectorAll(".ar-btn")) {
      actions[el.dataset.act] = {
        label: el.querySelector(".ar-l").textContent,
        detail: el.querySelector(".ar-s").textContent,
        enabled: !el.classList.contains("is-off") && !el.closest(".is-busy"),
      };
    }
    set("rh-weight", num(p.kg, 2) + " kg");
    const thermal = by("rh-comfort");
    thermal.dataset.state = p.comfort || "";
    const text = p.comfort
      ? `${comfortLabels[p.comfort]} · ${advice[p.comfort]}`
      : "Bilan thermique indisponible";
    set("rh-comfort", text);
    if (error) {
      lastMessage = error;
      until = performance.now() + 3600;
    }
    const wait = rail.querySelector(".is-busy .ar-s")?.textContent;
    const message = p.paused
      ? "Reprends la course pour agir."
      : performance.now() < until
        ? lastMessage
        : p.busy
          ? wait || "Action en cours…"
          : "";
    const status = by("rh-pack-status");
    status.hidden = !message;
    set("rh-message", message);
    const undo = by("rh-undo");
    undo.hidden = !p.busy || p.paused;
    if (undo.hidden) set("rh-undo", "Annuler");
    const next = packRows(p, actions);
    const list = by("rh-inventory");
    if (rows !== next && !list.querySelector("button:active")) {
      const was = list.contains(document.activeElement) && document.activeElement.dataset.h;
      rows = next;
      const scroll = list.scrollTop;
      list.innerHTML = next;
      list.scrollTop = scroll;
      if (was) list.querySelector(`[data-h="${was}"]`)?.focus({ preventScroll: true });
    }
  }
  function drawIntensity(value) {
    set("rh-target", value + " %");
    updateSlider(by("rh-power"), value);
  }
  function changeIntensity(value) {
    if (!call("intensity", value).error) drawIntensity(value);
  }
  by("rh-power").oninput = (e) => changeIntensity(e.target.valueAsNumber);
  by("rh-trial").oninput = (e) => project(e.target.valueAsNumber);
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el.dataset.intensity === "alert")
      el.closest(".so-effort").querySelector("output").textContent = el.value + " %";
  });
  document.addEventListener("change", (e) => {
    const el = e.target;
    if (el.matches("input[data-intensity]")) changeIntensity(el.valueAsNumber);
  });
  let explainedAt;
  function paintEffort() {
    if (explainedAt === live.time) return;
    const d = call("effort");
    if (d.error) return;
    by("rh-analysis").innerHTML = effortMarkup(d);
    explainedAt = live.time;
  }
  function paintAthlete(s) {
    const zone = s.actual || 0;
    set(
      "rh-athlete-now",
      `${num(s.hr)} bpm · ${pulseBand(s)} · Effort ${num(100 * s.effort)} %`,
    );
    const card = by("rh-athlete-card");
    if (card.dataset.zone !== String(zone)) {
      card.dataset.zone = zone;
      card
        .querySelectorAll(".ath-zone")
        .forEach((row) => row.classList.toggle("is-current", Number(row.dataset.zone) === zone));
    }
  }
  function panel(name = "") {
    const runner = by("rh-runner");
    if (name === "athlete") {
      const result = call("athlete");
      const card = by("rh-athlete-card");
      delete card.dataset.zone;
      if (result.html) card.innerHTML = result.html;
      else card.textContent = result.error || "Profil indisponible.";
      paintAthlete(live);
      runner.hidden = false;
      by("rh-athlete-scroll").scrollTop = 0;
      runner.querySelector("button").focus({ preventScroll: true });
    } else {
      if (menu === "athlete" && !name && runner.contains(document.activeElement))
        by("rh-stats").focus({ preventScroll: true });
      runner.hidden = true;
      by("rh-athlete-card").replaceChildren();
    }
    const closingEffort =
      menu === "effort" && !name && by("rh-explain").contains(document.activeElement);
    by("rh-explain").hidden = name !== "effort";
    if (name === "effort") {
      explainedAt = null;
      paintEffort();
      by("rh-analysis").scrollTop = 0;
      by("rh-explain").querySelector("button").focus({ preventScroll: true });
    } else if (closingEffort) by("rh-effort").focus({ preventScroll: true });
    for (const [k, id] of Object.entries(drawers)) {
      const toggle = by("rh-" + k), content = by(id);
      if (!name && menu === k && content.contains(document.activeElement))
        toggle.focus({ preventScroll: true });
      content.hidden = k !== name;
      toggle.setAttribute("aria-expanded", k === name);
    }
    menu = name;
    by("rh-speeds").hidden = name !== "speed";
    by("rh-options").hidden = name !== "more";
    by("rh-pack").hidden = name !== "bag";
    if (name === "bag") {
      by("rh-pack-status").hidden = true;
      until = 0;
      set("rh-undo", "Annuler");
      paintPack();
      by("rh-inventory").scrollTop = 0;
    }
    body.classList.toggle("rh-packed", name === "bag" || name === "effort" || name === "athlete");
    for (const k of ["bag", "more", "speed", "effort", "athlete"])
      by("rh-" + k).setAttribute("aria-expanded", name === k);
  }
  function project(z) {
    choice = z;
    updateSlider(by("rh-trial"), z);
    set("rh-trial-label", "Intensité · " + z + " %");
    set("rh-preview-zone", "");
    cancelAnimationFrame(planFrame);
    set("rh-apply", (resume ? "Reprendre" : "Valider") + " à " + z + " %");
    set("rh-projected", "Calcul de la suite…");
    for (const id of ["rh-weather-row", "rh-events", "rh-stock"]) by(id).replaceChildren();
    const snapshot = live;
    function step(cmd) {
      const plan = call(cmd, z);
      if (plan.waiting) planFrame = requestAnimationFrame(() => step("next"));
      else renderPlan(snapshot, plan);
    }
    planFrame = requestAnimationFrame(() => step("plan"));
  }
  window.holdForJournal = () => {
    const held = call("pause");
    if (held.resume) return () => call("resume");
    return null;
  };
  function openStrategy() {
    const held = call("pause");
    if (held.error) return;
    clearEta();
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
    project(live.intensity);
  }
  function closeStrategy(apply = false, abort = false) {
    cancelAnimationFrame(planFrame);
    call("cancel");
    if (apply) call("intensity", choice);
    dialog.close();
    if (resume && !abort) call("resume");
    by("rh-plan").blur();
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    closeStrategy();
  };
  function activate(action) {
    if (action === "bag" && (live.discovery || live.ready)) {
      panel();
      return window.pyren3dSacOpen(by("sac-dialog").hidden);
    }
    if (action === "plan" && (live.discovery || live.ready)) action = "prepare";
    if (action.startsWith("use:")) {
      const [, kind, index] = action.split(":");
      const reply = call("use", undefined, { kind, index: Number(index) });
      paintPack(reply.error);
      return;
    }
    if (Object.hasOwn(drawers, action) || ["speed", "more", "bag", "effort", "athlete"].includes(action))
      return panel(menu === action ? "" : action);
    if (/^s\d$/.test(action)) native(`#sortie-bar [data-so=mult][data-i="${action[1]}"]`);
    switch (action) {
      case "camera":
        panel("");
        return window.pyren3dTrailSet({ toggleCamera: true });
      case "online":
        panel("");
        return by("mp-toggle")?.click();
      case "faune":
        panel("");
        return window.openNaturalist();
      case "cancel-action":
        if (read("rh-undo") !== "Confirmer") return set("rh-undo", "Confirmer");
        call("use", undefined, { kind: "cancel-stop" });
        set("rh-undo", "Annuler");
        clearEta();
        paintPack();
        return;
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
      case "libre":
      case "realiste":
      case "snap":
      case "reset":
      case "rejeu":
        native(`#trail-dock [data-ta="${action}"]`);
        break;
      case "vol":
        native('#trail-dock [data-ta="close"]');
        break;
      case "prepare":
        native("#course-open");
        break;
      case "routes":
        native("#discover-toggle");
        break;
      case "destination":
        native('#sortie-bar [data-dest="choose"]');
        break;
      case "last":
        native('#trail-dock [data-ta="bilan"]');
        break;
      case "profile":
        native("#profil-pill");
        break;
      case "cancel-dest":
        native('#sortie-bar [data-dest="cancel"]');
        break;
      case "search":
        by("summit-query").focus();
        break;
      case "traces":
        native("#traces-toggle");
        break;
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
        ![tools, by("fn-tools"), by("traces-toggle"), by("trails-toggle"), by("mp-toggle"), by("profil-pill")].some(
          (el) => el?.contains(e.target),
        )
      )
        explore(false);
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.target.closest?.("#feedback")) return;
      if (e.key === "Escape" && body.classList.contains("rh-explore-open")) {
        explore(false);
        return;
      }
      if (!live || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
      const bagKey = e.code === "KeyB" || e.code === "KeyO";
      if (root.hidden) return;
      if (dialog.open) {
        e.stopImmediatePropagation();
        return;
      }
      if (
        e.target.matches('input[type="range"]') &&
        [
          "ArrowRight",
          "ArrowLeft",
          "ArrowUp",
          "ArrowDown",
          "Home",
          "End",
          "PageUp",
          "PageDown",
        ].includes(e.key)
      ) {
        e.stopImmediatePropagation();
        return;
      }
      if (e.target.closest('input:not([type="range"]),textarea,select,[contenteditable=true]'))
        return;
      const inPanel = e.target.closest(
        "#reglages-drawer,#traces-panel,#mp-panel,#discover-panel,#dest-card,#realiste-card,#fantome-pop",
      );
      // Own both shortcuts during a race, even while a decision blocks the
      // inventory. Otherwise the viewer opens preparation or changes Trail mode.
      if (bagKey) {
        e.stopImmediatePropagation();
        if (inPanel) return;
        e.preventDefault();
        if (e.repeat) return;
        if (!by("sac-dialog").hidden) return window.pyren3dSacOpen(false);
        if (raceMenuBlocked(live.free)) return;
        return activate("bag");
      }
      if (inPanel || raceMenuBlocked(live.free)) return;
      if (!live.discovery && ["KeyJ", "KeyK"].includes(e.code)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        changeIntensity(
          Math.min(100, Math.max(0, +by("rh-power").value + (e.code === "KeyK" ? 1 : -1))),
        );
        return;
      }
      const terrain = e.target === body || e.target.tagName === "CANVAS";
      let action = e.key === "Tab" && !live.discovery && !live.ready && terrain && !e.shiftKey && !menu ? "plan" : null;
      if (e.key === "Escape" && menu) action = menu;
      if (!action) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) activate(action);
    },
    true,
  );
  // Separate, time-sliced simulation. Wait for the slider to settle and
  // discard obsolete jobs when the route, intensity or equipment changes.
  let etaFrame, etaTimer, etaKey, etaTime;
  function clearEta() {
    clearTimeout(etaTimer);
    cancelAnimationFrame(etaFrame);
    if (etaKey) call("eta-clear");
    etaKey = null;
  }
  function updateEta(s) {
    const line = by("rh-eta");
    line.hidden = !s.auto || !s.length || s.finished;
    if (line.hidden || !s.free) return clearEta();
    const id = [key, s.intensity, s.events].join("/");
    if (etaKey === id && s.time >= etaTime && s.time - etaTime < 120) return;
    if (etaKey !== id) set("rh-eta-time", "Calcul…");
    clearEta();
    etaKey = id;
    etaTime = s.time;
    function slice(cmd) {
      const result = call(cmd);
      if (result.waiting) {
        etaFrame = requestAnimationFrame(() => slice("eta-next"));
        return;
      }
      line.firstElementChild.textContent = result.stop != null ? "Arrêt prévu" : "Arrivée estimée";
      set(
        "rh-eta-time",
        result.arrival != null
          ? local(result.arrival)
          : result.stop != null
            ? km(result.stop)
            : "Indisponible",
      );
    }
    etaTimer = setTimeout(() => slice("eta"), 320);
  }
  function paintShared(s) {
    by("rh-fork").hidden = !s.fork || !!s.auto || !!s.paused || !!s.ready;
    const discovery = !!s.discovery;
    const preparing = discovery || !!s.ready;
    set("rh-timer", elapsed(Math.floor(s.time)));
    by("rh-libre").setAttribute("aria-pressed", discovery);
    by("rh-realiste").setAttribute("aria-pressed", !discovery);
    by("rh-prepare").hidden = !preparing;
    by("rh-plan").hidden = preparing;
    by("rh-pause").hidden = discovery;
    by("rh-speed").hidden = preparing || !s.auto;
    if (!s.auto && menu === "speed") panel();
    by("rh-timer").hidden = !!s.ready;
    set("rh-route-label", s.length ? dist(Math.max(0, s.length - s.cursor)) + " restants" : "Parcours");
    set("rh-covered", dist(s.distance));
    set("rh-elevation", num(s.alt) + " m");
    by("rh-pilot").hidden = discovery;
    by("rh-last").hidden = !s.ready || !document.querySelector("#trail-dock .so-last");
    by("rh-replay").hidden = !preparing || !document.querySelector('#trail-dock [data-ta="rejeu"]:enabled');
    root.querySelector('[data-h="end"]').hidden = preparing;
    const dest = document.querySelector('#sortie-bar [data-dest="choose"]');
    by("rh-cancel-dest").hidden = discovery || !document.querySelector('#sortie-bar [data-dest="cancel"]');
    by("rh-destination").hidden = discovery || !dest || (s.auto && dest.getAttribute("aria-pressed") !== "true");
    set("rh-dest-label", dest?.textContent || "");
    const snap = document.querySelector('#trail-dock [data-ta="snap"]');
    const on = snap?.getAttribute("aria-checked") === "true";
    for (const id of ["rh-snap", "rh-course-snap"]) {
      by(id).hidden = !snap || snap.hidden || snap.disabled;
      by(id).setAttribute("aria-pressed", on);
    }
    set("rh-course-snap", on ? "Désactiver l’accrochage · I" : "Suivre les sentiers · I");
    const w = s.weather;
    const sky = by("rh-sky"), symbol = weatherIcon(w?.label);
    if (sky.dataset.symbol !== symbol) {
      sky.dataset.symbol = symbol;
      sky.innerHTML = icon(symbol);
    }
    set("rh-temp", w ? num(w.temp) + " °C" : "Indisponible");
    set("rh-wind", w ? num(w.wind) + " km/h" : "Indisponible");
    set("rh-hour", local(s.scene));
    set("rh-condition", [w?.label, document.querySelector("#meteo-pill .mp-note")?.textContent].filter(Boolean).join(" · "));
  }
  function paintDiscovery(s) {
    set("rh-ridge-alt", num(s.alt) + " m");
    set("rh-ridge-distance", dist(s.distance));
    set("rh-name", s.swimming ? "Nage libre" : "Exploration libre");
    set("rh-left", "Sans fatigue simulée");
    set("rh-up", "");
    set("rh-alt", num(s.alt) + " m");
    set("rh-climb", num(s.ascent) + " m");
    set("rh-distance", dist(s.distance));
    set("rh-terrain", document.querySelector("#trail-dock .td-snap span:nth-child(2)")?.textContent || "Terrain libre");
    const points = by("td-km")?.getAttribute("points") || "";
    const history = by("rh-history");
    history.style.display = points.trim().includes(" ") ? "block" : "none";
    history.firstElementChild.setAttribute("points", points);
    set("rh-walk", s.swimming ? "Brasse" : s.velocity ? "En mouvement" : "À l’arrêt");
    set("rh-slope", s.swimming ? (s.velocity ? read("td-c1") + " /100 m" : "Sur place") : read("td-c1"));
    set("rh-velocity", num(s.velocity * 3.6, 1) + " km/h");
    set("rh-move-help", "ZQSD ou flèches · Maj pour " + (s.swimming ? "accélérer" : "courir"));
  }
  function paint(s) {
    paintShared(s);
    if (s.discovery) return paintDiscovery(s);
    const nextKey = [s.name, s.length].join("/");
    if (key !== nextKey) {
      key = nextKey;
      route = s.length ? call("route") : null;
      drawn = null;
      set("rh-name", s.name || "Départ libre");
    }
    updateEta(s);
    if (drawn !== Math.floor(s.cursor / 10)) {
      drawn = Math.floor(s.cursor / 10);
      by("rh-profile").innerHTML = graph(route, s.cursor);
    }
    const left = Math.max(0, s.length - s.cursor);
    set(
      "rh-left",
      s.finished
        ? "Arrivée"
        : s.length
          ? dist(left) + " restants"
          : dist(s.distance) + " parcourus",
    );
    set(
      "rh-up",
      s.length
        ? "D+ " + num(remaining(route.profile, s.cursor)) + " m"
        : "Alt. " + num(s.alt) + " m",
    );
    const pause = by("rh-pause"),
      label = s.ready ? "Démarrer" : s.paused ? "Reprendre" : "Pause";
    if (pause.dataset.label !== label) {
      pause.dataset.label = label;
      pause.title = label + " · Espace";
      pause.setAttribute("aria-label", label);
      pause.innerHTML = icon(s.ready || s.paused ? "play" : "pause") + (s.ready ? "Démarrer" : "");
    }
    set("rh-mult", s.auto ? "×" + speeds[s.speed] : "Manuel");
    by("rh-speed").disabled = !s.auto;
    set("rh-pilot", s.auto ? "Passer en manuel" : "Suivre le tracé");
    for (const b of by("rh-speeds").children)
      b.setAttribute("aria-pressed", +b.dataset.h[1] === s.speed);
    for (const b of by("rh-options").querySelectorAll(":scope > div > button"))
      b.setAttribute("aria-pressed", (b.dataset.h === "ask") === s.asking);
    const near = s.auto && upcoming(route, s.cursor)[0];
    by("rh-near").hidden = !near || near.m - s.cursor > 175 || !!menu;
    if (!by("rh-near").hidden) set("rh-next", near.title + " dans " + dist(near.m - s.cursor));
    set("rh-hr", s.hr ? num(s.hr) : read("rg-hr"));
    set("rh-pulse", read("rh-hr"));
    set("rh-zone", s.actual ? "Z" + s.actual : s.zoneNames[0]);
    by("rh-zone").style.color = colors[s.actual || 0];
    set("rh-energy", num(s.energy * 100) + " %");
    set("rh-water", num(s.water, 2) + " L");
    drawIntensity(s.intensity);
    const load = Math.round(s.effort * 100);
    set("rh-load", load + " %");
    set("rh-band", pulseBand(s));
    const meter = by("rh-meter");
    meter.setAttribute("aria-valuenow", load);
    meter.setAttribute("aria-valuetext", load + " % · " + read("rh-band"));
    if (meter.dataset.thresholds !== s.thresholds.join(",")) {
      meter.dataset.thresholds = s.thresholds.join(",");
      const bounds = s.thresholds.slice(0, 5);
      meter.title =
        "Réserve cardiaque · " +
        bounds.map((x, i) => "Z" + (i + 1) + " à " + num(x * 100, 1) + " %").join(" · ");
      meter.querySelectorAll("i").forEach((el) => el.remove());
      for (const edge of bounds) {
        const tick = document.createElement("i");
        tick.style.left = edge * 100 + "%";
        meter.append(tick);
      }
    }
    meter.firstElementChild.style.width = 100 * s.effort + "%";
    meter.parentElement.style.setProperty("--zone", colors[s.actual]);
    if (menu === "bag") paintPack();
    if (menu === "effort") paintEffort();
    if (menu === "athlete") paintAthlete(s);
    const pace = s.swimming && s.velocity > 0 ? Math.round(100 / s.velocity) : 0;
    const swimPace = pace ? Math.floor(pace / 60) + "′" + pad(pace % 60) + "″ /100 m" : "Sur place";
    set("rh-pace", s.ready ? "Au départ" : s.swimming ? swimPace : s.velocity > 0 ? read("rg-pace") + " /km" : "À l’arrêt");
    set("rh-grade", s.swimming ? "Nage" : (s.slope > 0 ? "+" : "") + num(s.slope * 100) + " %");
    set("rh-speed-val", num(s.velocity * 3.6, 1) + " km/h");
    set("rh-current-pace", s.ready ? "" : read("rh-pace"));
    if (menu === "stats") {
      set("rh-run-distance", dist(s.distance));
      set("rh-moving", read("so-moving") || "00:00:00");
      set("rh-breath", num(s.breath * 100) + " %");
      set("rh-body", [read("rg-hydra"), read("rg-thermo") && "Thermique · " + read("rg-thermo")].filter(Boolean).join(" · "));
      set("rh-location", num(s.alt) + " m");
      // The native line repeats altitude, slope, elapsed time and distance.
      const fields = read("td-line").split(" · ");
      set("rh-ground", fields.length > 5 ? [...fields.slice(2, -3), fields.at(-1)].join(" · ") : read("td-line"));
      set("rh-equipment", [read("td-mat-a"),read("td-mat-t"),read("td-mat-b")].filter(Boolean).join(" "));
    }
    const limit = read("rg-zsub")
      .replace(/^(Z\d · [^·]+|sous Z1)\s*·?\s*/, "")
      .trim();
    const stop = rail.querySelector(".is-busy .ar-s")?.textContent;
    const warning = resourceWarning(s);
    const note = s.ready ? "" : stop || limit.replace(/chaleur \+(\d+)/, "Chaleur +$1 bpm") || warning;
    by("rh-limit").hidden = !note;
    set("rh-limit", note);
  }
  function tick() {
    const active = !dock.hidden && window.pyren3dCourse && !body.classList.contains("course-mode");
    const state = active ? call("now") : null;
    // A busy bridge must not briefly replace the active UI with the native controls.
    if (active && state?.error && live && !dock.querySelector('[data-ta="rejeu"][aria-checked="true"]')
        && !by("sortie-bar").hidden) return;
    const next = state && !state.error ? state : null;
    if (trailView(next) !== trailView(live)) {
      if (dialog.open) closeStrategy(false, true);
      panel();
      clearEta();
      key = drawn = route = null;
      by("rh-profile").replaceChildren();
      by("rh-near").hidden = true;
      explore(false);
      root.hidden = !next;
      root.dataset.view = trailView(next);
      if (next?.discovery) expandControls(false);
      body.classList.toggle("rh-live", !!next);
    }
    live = next;
    if (!live) return;
    if (menu && raceMenuBlocked(live.free)) panel();
    if (dialog.open && !live.free) closeStrategy(false, true);
    if (!dialog.open) paint(live);
  }
  const dock = by("trail-dock");
  // Switch as soon as the engine mounts the Trail controls, before the next paint.
  new MutationObserver(tick).observe(dock, { attributes: true, attributeFilter: ["hidden"], childList: true });
  setInterval(tick, 160);
}
if (typeof document !== "undefined") init();

const loads = [
  ["cardio", "Cardio"],
  ["legs", "Jambes"],
  ["arms", "Bras"],
  ["mental", "Mental"],
  ["gut", "Digestion"],
  ["thermal", "Thermique"],
];
const pct = (n, d = 0) => num(n * 100, d) + " %";
const signed = (n, unit) => (n < 0 ? "−" : "+") + num(Math.abs(n) * 100, 1) + " " + unit;

function effortHint(d) {
  const l = d.load;
  if (d.swimming) return d.speed > 0 ? "Brasse · la résistance de l’eau et la fatigue des bras limitent ton allure." : "Nage sur place · avance pour repartir.";
  if (!l.moving) return "À l’arrêt, le cœur revient progressivement au repos.";
  if (d.limit) return d.limit + " · le moteur limite ta puissance.";
  if (d.capped) return "Allure limitée par le terrain ou le matériel. En descente, les jambes travaillent encore pour freiner.";
  if (d.hands) return "Passage technique, les mains doivent rester libres.";
  if (l.poles_cost > 0.005) return "Les bâtons coûtent de l’énergie ici. Tu peux les ranger.";
  const [main] = loads.reduce((a, b) => (l.costs[a[0]] >= l.costs[b[0]] ? a : b));
  if (l.costs[main] >= 0.015) {
    switch (main) {
      case "arms":
        return "Range les bâtons pour laisser récupérer tes bras.";
      case "legs":
        return "Réduis l’intensité pour soulager tes jambes.";
      case "cardio":
        return "Lève le pied pour faire redescendre le cardio.";
      case "mental":
        return "Ralentis dans les passages techniques.";
      case "gut":
        return "Ralentis pendant la digestion.";
      case "thermal":
        if (d.heat > 0 && d.comfort !== "chaud")
          return "La chaleur augmente le coût de l’effort. Réduis l’intensité.";
        return d.comfort === "confort"
          ? "Le stress thermique se dissipe progressivement."
          : "Vérifie tes couches dans le sac.";
    }
  }
  if (d.packed && !d.worn && !d.axe && l.grade > 0.035)
    return "Sors les bâtons en montée pour soulager tes jambes.";
  if (Math.abs(d.lag) > 0.03)
    return "Ton cœur réagit avec un décalage aux changements d’intensité et de pente.";
  return "L’effort suit ta fréquence cardiaque, entre repos et maximum.";
}

function skillComparison(change) {
  if (!Number.isFinite(change)) return "";
  const neutral = Math.abs(change) < 0.0005;
  const tone = neutral ? "" : change > 0 ? "rh-good" : "rh-tax";
  return `<div class="rh-between rh-caption"><b>Effet des aptitudes sur la vitesse</b>
    <strong class="${tone}">${neutral ? "0 %" : signed(change, "%")}</strong></div>
    <small>Comparaison avec 50/100 partout, à intensité et fatigue identiques.</small>`;
}

function enduranceMarkup(d) {
  const e = d.endurance;
  if (!e || Math.max(e.central, e.peripheral, e.metabolic) < 0.005) return "";
  const rows = [
    ["Centrale", e.central, "Capacité à maintenir la commande de l’effort"],
    ["Périphérique", e.peripheral, "Force des muscles sollicités à chaque appui"],
    ["Métabolique", e.metabolic, "Pression sur les réserves après utilisation des glucides absorbés"],
  ];
  return `<div class="rh-between rh-caption"><b>Fatigue de longue durée</b></div>
    ${rows.map(([label, level, explanation]) =>
      `<div class="rh-between" title="${explanation}"><span>${label}</span><b>${pct(level)}</b></div>`
    ).join("")}
    <small class="rh-note">Plafond d’effort réduit de ${pct(d.powerLoss, 1)}.${
      !d.swimming && d.strideLoss >= 0.0005 ? " Foulée raccourcie de " + pct(d.strideLoss, 1) + " à puissance égale." : ""
    }</small>`;
}

export function effortMarkup(d) {
  if (d.waiting) return "<p>Les premières données apparaîtront dès le départ.</p>";
  const l = d.load;
  const factors = [
    ["Pente", l.grade],
    [d.swimming ? "Résistance de l’eau" : "Technicité du terrain", l.terrain],
    [l.wind < 0 ? "Vent favorable" : "Résistance du vent", l.wind ?? 0],
    ["Altitude", l.altitude],
    ["Poids porté", l.pack],
    ["Bâtons", l.poles],
    ["Fatigue cumulée", l.fatigue],
    [d.limit || (d.capped ? "Limite du terrain" : "Plafond d’effort"), d.cap],
    ["Dérive cardiaque", d.drift],
    ["Chaleur", d.heat],
    ["Réponse à l’effort", d.exercise ?? 0],
    ["Réglage personnel", d.personal],
    [d.swimming ? "Variation d’effort" : "Changement de pente", d.transition],
    ["Réponse du cœur", d.lag],
  ];
  const delta = (label, n, unit) =>
    `<div class="rh-between"><span>${esc(label)}</span><b class="${n < 0 ? "rh-good" : "rh-tax"}">${signed(n, unit)}</b></div>`;
  // Keep the labels still as the runner crosses irregular slopes.
  const active = factors.filter(([, v]) => Math.abs(v) >= 0.0005);
  const hint = effortHint(d);
  const costs = loads.reduce((v, [k]) => v + l.costs[k], 0);
  const poleLine = d.swimming ? "Nage · mains libres" : d.hands
    ? "Mains libres · passage technique"
    : l.using_poles
      ? `Bâtons · ${signed(l.poles_cost, "%")} de coût${l.leg_relief > 0.005 ? ` · ${pct(l.leg_relief)} de charge en moins sur les jambes` : ""}`
      : d.worn
        ? "Bâtons en main"
        : "Bâtons rangés · poids toujours porté";
  return `<div class="rh-between rh-vitals"><strong>${pct(d.effort)}</strong><span>${num(d.hr)} bpm<small>Repos ${num(d.rest)} · Max ${num(d.max)}</small></span><b>${num(d.speed, 1)} km/h</b></div>
    <p class="rh-tip">${esc(hint)}</p>
    ${l.moving && Number.isFinite(d.metabolic) ? `<small>VO₂ de réserve utilisée ${pct(d.metabolic)} · Seuil estimé ${pct(d.sustainable)}</small>` : ""}
    ${l.moving ? skillComparison(l.skill_speed_delta) : ""}
    ${
      l.moving
        ? `<div class="rh-between rh-caption"><b>Effort cardiaque</b><span>Base ${pct(l.base, 1)}</span></div>
    ${active.map(([label, n]) => delta(label, n, "pt")).join("") || "<small>Aucun ajustement sensible</small>"}`
        : ""
    }
    <div class="rh-between rh-caption"><b>Fatigue</b><span>${l.moving ? "Coût +" + pct(costs, 1) : "Récupération"}</span></div>
    ${loads
      .map(([key, label]) => {
        const v = d.fatigue[key];
        return `<div class="rh-strain"><span>${label}</span><i><i style="width:${v * 100}%;background:${v > 0.65 ? "#ff907c" : v > 0.35 ? "#ffcd81" : "#72d7ca"}"></i></i><b>${pct(v)}</b><small>${l.moving && l.costs[key] >= 0.0005 ? "+" + pct(l.costs[key], 1) : "·"}</small></div>`;
      })
      .join("")}
    <small class="rh-note">À droite, le surcoût de déplacement à puissance égale.</small>
    ${d.ecc >= 0.005 ? `<div class="rh-between"><span>Usure musculaire ${pct(d.ecc)}</span><b>${l.moving && !d.swimming && d.penalty > 0 ? "+" + pct(d.penalty, 1) : ""}</b></div>` : ""}
    ${!d.swimming && l.moving && l.grade < -0.005
      ? '<small class="rh-note">Plus tu descends vite, plus le freinage fatigue tes jambes pour la prochaine montée.</small>'
      : !d.swimming && d.ecc >= 0.005
        ? '<small class="rh-note">Ralentir soulage tes jambes. L’usure musculaire reste jusqu’à la fin de la sortie.</small>'
        : ""}
    ${enduranceMarkup(d)}
    ${d.packed ? `<p class="rh-poles">${poleLine}</p>` : ""}
    <small class="rh-note">Réserves ${pct(d.energy)} · En digestion ${num(d.pending)} g<br>${d.deficit == null ? "" : "Déficit hydrique " + pct(d.deficit, 2) + " · "}${comfortLabels[d.comfort] || ""}</small>`;
}

import { drawTerrain, drawRoute } from "./adventure-navigation.js";
import { refuge } from "./adventure-services.js";
import { esc } from "./course.js";
import { expeditions } from "./adventure-expeditions.js";
import { accessText, actions, button, clock, conditionsSource, date, drops, head, main, metres, note, num, row } from "./adventure-ui.js";
import { autonomy, inventory, routeKit, sleepDetails, supplies } from "./adventure-inventory.js";

export { clock, drops, metres, num } from "./adventure-ui.js";
export { comparison, fact, slotNames } from "./adventure-inventory.js";

export const names = {
  records: "Records et fantômes",
  people: "Rencontres",
  passages: "État des voies",
  book: "Carnet",
  start: "Première sortie",
  athlete: "Mes aptitudes",
  pack: "Équipement",
  autonomy: "Autonomie du sac",
  shop: "Boutique",
  refuge: "Refuge",
  kitchen: "Cuisine",
  dorm: "Dortoir",
  bench: "Au coin du feu",
  passport: "Passeport",
  board: "Expéditions",
  advice: "Conseils du gardien",
  map: "Mes explorations",
  feats: "Exploits",
  rewards: "Récompenses",
  report: "Bilan",
  rescue: "Secours",
  incident: "Imprévu",
  animals: "Faune",
};
const families = {
  refuge: "Refuges",
  cabane: "Cabanes",
  gite: "Gîte",
  sommet: "Sommets",
  lac: "Lacs",
  col: "Cols",
};
const metric = (...a) => '<div class="av-kpis">' + a.join("") + "</div>";
const menu = (keys) => '<div class="av-menu">' + keys.map((k) => button(k, names[k])).join("") + "</div>";
const kit = (p) =>
  [
    p.crampons ? "Crampons" : "",
    p.axe ? "Piolet" : "",
    p.light ? "Frontale " + (p.light === 2 ? "standard" : "éco") : "",
    p.minimum > 1 ? "Corde et baudriers" : "",
  ]
    .filter(Boolean)
    .join(" · ");

function silhouettes(items) {
  const groups = new Map();
  for (const { name, access } of items) {
    if (name || !(access?.closed || access?.minimum > 1)) continue;
    const label = accessText(access);
    groups.set(label, (groups.get(label) || 0) + 1);
  }
  return [...groups].map(([label, n]) => row(n + " silhouette" + (n === 1 ? "" : "s"), label)).join("");
}

export function routePreview(r) {
  if (!r) return "";
  const limits = r.access || {};
  const first = limits.firstBlock;
  return (
    "<p>" +
    metres(r.metres) +
    " · D+ " +
    num(r.up) +
    " m · ≈ " +
    clock(r.seconds) +
    " à ×3,25</p>" +
    (limits.passage ? note(accessText(limits)) : "") +
    (limits.advice ? note(limits.advice) : "") +
    (!limits.gear && kit(limits) ? note(kit(limits)) : "") +
    (first
      ? note("Arrêt à " + metres(first.atM) + " · " + first.passage + " · " + first.reason)
      : limits.reason
        ? note(limits.reason)
        : "") +
    (limits.crossingM ? note(metres(limits.crossingM) + " sur les emprises de glace.") : "") +
    conditionsSource(limits) +
    (r.metres > 0 ? routeKit(limits, r.seconds, r.daylightS) + supplies(r.supplies) : "")
  );
}
function passages(s) {
  const rules = s.passages || [];
  const card = (p) => {
    return (
      "<article><h3>" +
      esc(p.name) +
      "</h3>" +
      row(
        p.level,
        p.closed
          ? "Accès fermé"
          : p.minimum === 1
            ? "Solo possible"
            : "Cordée obligatoire · " + p.minimum + " pers. minimum",
      ) +
      row("Tronçon étudié", metres(p.distanceM) + " · versant jusqu’à " + num(p.slope, 1) + "°") +
      (p.passage ? row(p.passage, p.surface) : "") +
      (p.crossingM ? note(metres(p.crossingM) + " sur les emprises de glace.") : "") +
      (p.estimatedCrossing
        ? note("Aucune traversée de référence. L’étendue de glace est estimée à partir du contour.")
        : "") +
      note(kit(p) ? "Matériel conseillé · " + kit(p) : "Pas de matériel technique conseillé pour ce passage.") +
      (p.unresolvedM
        ? note(
            "Passage non validé sur " +
              metres(p.unresolvedM) +
              " de pente excessive. Choisis une autre approche.",
          )
        : p.steepM
          ? note(
              metres(p.steepM) +
                " dépassent 50° sur la trace. Le GPS peut s’arrêter. Cherche un lacet en manuel.",
            )
          : "") +
      (p.unresolvedM ? "" : note(p.reason || p.advice || "Conditions de passage remplies dans le jeu.")) +
      "</article>"
    );
  };
  const peaks = new Map();
  for (const p of rules) {
    const key = p.target || p.summit;
    if (!peaks.has(key)) peaks.set(key, []);
    peaks.get(key).push(p);
  }
  return (
    note("Conditions simulées pour le jeu uniquement. N’utilise pas ces informations en montagne.") +
    conditionsSource(rules[0]) +
    (rules.length
      ? [...peaks.values()]
          .map((routes) => {
            const first = routes[0];
            return (
              "<details><summary>" +
              esc(first.summit) +
              " · " +
              routes.length +
              (routes.length === 1 ? " approche" : " approches") +
              "</summary>" +
              routes.map(card).join("") +
              (first.target && s.status?.gps !== false ? actions(button("route", "Calculer depuis ma position", first.target)) : "") +
              "</details>"
            );
          })
          .join("")
      : note("Aucune voie étudiée parmi tes sommets repérés.")) +
    actions(button("pack", "Vérifier mon équipement"), button("people", "Trouver une cordée"))
  );
}
function departure(avatar) {
  if (avatar.hospice) return "Hospice de France";
  if (avatar.nearHut) return "Dernier virage de La Rencluse";
  return avatar.approach ? "Sentier de La Rencluse" : "La Besurta";
}
// This target is independent of the short-term expedition and its reward.
export function summitGoal(s, edit = false) {
  const goal = s.ambition;
  const earned = name => s.journey.achievements?.includes(name);
  const items = s.pack?.items || [];
  const high = goal?.alt >= 3000;
  const minimum = goal?.access?.minimum || 1;
  const steps = goal ? [
    ["Entrer dans un refuge", earned("Premier refuge")],
    ["Cumuler 3 km", earned("3 km")],
    ["Cumuler 500 m de D+", earned("500 m D+")],
    ...(high ? [["Atteindre un premier sommet", earned("Premier sommet")]] : []),
    ...(high || goal.access?.crampons ? [["Obtenir des crampons au refuge", items.some(i => i.kind === "crampons" && (i.qty || i.reserve))]] : []),
    ...(minimum > 1 || high ? [[minimum > 1 ? "Réunir une cordée de " + minimum + " ou plus" : "Faire une première cordée", minimum > 1 ? s.status.size >= minimum : earned("Première cordée")]] : []),
    ["Atteindre " + goal.name, goal.done],
  ] : [];
  const next = steps.find(([, done]) => !done);
  const status = goal?.done ? "Sommet atteint" : next?.[0];
  if (!edit) return actions(button("passport", goal ? goal.name + " · " + status : "Choisir mon sommet"));
  const options = [...(s.summits || [])].sort((a,b) => a.name.localeCompare(b.name, "fr"));
  if (!options.length && !goal) return "";
  return `<section class="av-ambition">
    <h3>Mon sommet${goal ? " · " + esc(goal.name) : ""}</h3>
    ${goal?.done ? "<p>Sommet atteint !</p>" : goal ? `
      ${note("Étapes conseillées. Vérifie les conditions et la cordée avant le départ.")}
      <ol>${steps.map(([text,done]) => `<li${done ? ' class="av-done"' : ""}>${done ? "✓ " : ""}${esc(text)}</li>`).join("")}</ol>` : note("Garde un sommet en vue au fil de tes sorties. Tu peux toujours suivre une expédition en parallèle.")}
    <select data-summit aria-label="Sommet à viser"><option value="">Choisir un sommet…</option>
      ${options.map(o => `<option value="${esc(o.id)}"${goal?.id === o.id ? " selected" : ""}>${esc(o.name)}${o.alt ? " · " + num(o.alt) + " m" : ""}</option>`).join("")}
    </select>
    ${actions(main("ambition", goal ? "Changer de sommet" : "Viser ce sommet"), goal ? button("ambition", "Retirer", "clear") : "")}
  </section>`;
}

function passport(s) {
  const found = new Map(s.journey.stamps.map((t) => [t.id, t]));
  const collection = s.places;
  const rank = s.journey.rewards.tiers.map(([title, prize]) => {
    const all = collection.filter((x) => found.has(x.id) ? found.get(x.id).rarity === title : x.prize === prize);
    return row(title, all.filter((x) => found.has(x.id)).length + " / " + all.length);
  });
  const groups = Object.entries(families).map(([kind, label]) => {
    const items = collection.filter((i) => i.kind === kind);
    const count = items.filter((i) => found.has(i.id)).length;
    const listed = items
      .filter((i) => i.name)
      .sort((a, b) => a.distance - b.distance)
      .map((site) => {
        const stamp = found.get(site.id);
        const best = {};
        for (const track of s.tracks) {
          const seconds = track.arrivals?.[site.id];
          if (!seconds || track.assisted) continue;
          const key = track.start || departure(s.avatar);
          best[key] = Math.min(best[key] ?? Infinity, seconds);
        }
        return (
          "<article><strong>" +
          esc(site.name) +
          "</strong>" +
          note(
            (stamp ? stamp.rarity + " · " + date(stamp.at) + " · " + stamp.visits + " visite(s)" : "Repéré") +
              " · " +
              metres(site.distance),
          ) +
          (site.access ? note(accessText(site.access)) : "") +
          (site.access && kit(site.access) ? note(kit(site.access)) : "") +
          Object.entries(best)
            .map(([start, t]) =>
              row(
                "Départ · " + (collection.find((c) => c.id === start)?.name || start),
                clock(t),
              ),
            )
            .join("") +
          (site.alt == null
            ? ""
            : row(site.estimated ? "Altitude estimée" : "Altitude", num(site.alt) + " m")) +
          (s.journey.collective || [])
            .filter((v) => v.summit === site.id)
            .map((v) =>
              row("Cordée du " + date(v.at), v.partners.length + 1 + " personnes · " + drops(v.bonus)),
            )
            .join("") +
          actions(
            directions(s, site.id),
            button("share", "Montrer ce lieu", site.id),
            site.guarded && stamp ? button("shop", "Voir la boutique", site.id) : "",
          ) +
          "</article>"
        );
      });
    const mystery = items.length - listed.length;
    return (
      "<details><summary>" +
      label +
      " · " +
      count +
      " / " +
      items.length +
      "</summary>" +
      listed.join("") +
      silhouettes(items) +
      (mystery
        ? '<div class="av-unknown" aria-label="' +
          mystery +
          ' lieux inconnus">' +
          items
            .filter((i) => !i.name)
            .map((i) => '<i title="' + esc(accessText(i.access) || "Lieu inconnu") + '"></i>')
            .join("") +
          "</div>"
        : "") +
      "</details>"
    );
  });
  return (
    "<h3>" +
    found.size +
    " / " +
    collection.length +
    " lieux</h3>" +
    note("Un repère devient un tampon quand tu le rejoins à pied.") +
    groups.join("") +
    "<h3>Raretés</h3>" +
    rank.join("")
  );
}

export function territory(s) {
  const visits = new Map();
  for (const t of [...s.tracks, s.track]) {
    for (const cell of new Set(t.cells)) visits.set(cell, (visits.get(cell) || 0) + 1);
  }
  return { visits, percent: (100 * visits.size) / Math.max(1, s.grid.width * s.grid.height) };
}
function directions(s, id) {
  return s.status?.gps === false
    ? button("bearing", "Indiquer le cap", id)
    : button("route", "Voir le trajet", id);
}
function mapView(s) {
  if (s.status?.mapped === false && !s.dailyRoute) return note("Marche pour dessiner ta première trace dans le carnet.");
  const { percent, visits } = territory(s);
  const select =
    '<select aria-label="Expédition"><option value="">Toutes les traces</option><option value="live">En cours</option>' +
    s.tracks
      .map(
        (t, i) => '<option value="' + i + '">' + date(t.end_s) + " · " + metres(t.distance_m) + "</option>",
      )
      .reverse()
      .join("") +
    "</select>";
  const labels = {
    paths: "Traces",
    heat: "Fréquentation",
    peaks: "Sommets",
    huts: "Refuges",
    landmarks: "Lacs et cols",
    water: "Eau",
    fauna: "Faune",
  };
  return (
    '<div class="av-map">' +
    metric(
      head("Territoire", num(percent, 3) + " %"),
      head("Secteurs", visits.size),
      head("Passeport", num((100 * s.journey.stamps.length) / Math.max(1, s.places.length), 1) + " %"),
    ) +
    '<div class="av-actions">' + select +
    '<select aria-label="Étendue de la carte" class="av-scale"><option value="1600">Alentours · 1,6 km</option><option value="6500">Secteur · 6,5 km</option><option value="0"' + (s.dailyRoute ? " selected" : "") + '>Massif entier</option></select></div>' +
    '<div class="av-actions">' +
    Object.entries(labels)
      .map(([k, label]) => '<label><input type="checkbox" checked name="' + k + '"> ' + label + "</label>")
      .join("") +
    "</div>" +
    (s.status?.room ? "" : actions(button("explore-view", "Carte 3D / Trail"))) +
    note("Touche un carré plein pour rejoindre automatiquement un lieu visité, même sans GPS.") +
    '<canvas width="840" height="840" aria-label="Carte du massif, nord en haut"></canvas><div class="av-map-key"></div>' +
    silhouettes(s.places) +
    '<label>Rechercher un repère<input type="search" class="av-search" placeholder="Nom du lieu"></label><div class="av-results"></div></div>'
  );
}
export function searchPlaces(s, value) {
  const fold = (t) => t.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "");
  const needle = fold(value.trim());
  return (
    [...s.places, ...(s.sources || [])]
      .filter((x) => x.name && fold(x.name).includes(needle))
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
      .slice(0, 10)
      .map(
        (x) =>
          "<article><strong>" +
          esc(x.name) +
          "</strong>" +
          note(
            (x.kind === "eau"
              ? x.potable
                ? "Eau potable dans le jeu"
                : "Eau non garantie"
              : x.visited
                ? "Visité"
                : "Identifié") +
              (x.alt != null ? " · " + (x.estimated ? "≈ " : "") + num(x.alt) + " m" : "") +
              (x.distance != null ? " · " + metres(x.distance) : ""),
          ) +
          (x.access ? note(accessText(x.access)) : "") +
          (x.kind === "eau"
            ? ""
            : actions(x.visited ? button("gps", s.status?.room ? "Sortir et y aller" : "Y aller", x.id) : "", directions(s, x.id), button("share", "Montrer ce lieu", x.id))) +
          "</article>",
      )
      .join("") || note("Aucun repère identifié sous ce nom.")
  );
}
export function drawHistory(root, s, adventureRoute, travel) {
  const board = root.querySelector(".av-map");
  if (!board) return;
  const canvas = board.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const grid = s.grid,
    span = Number(board.querySelector(".av-scale").value),
    origin = span ? s.p.map(x => x - span / 2) : grid.origin,
    cell = canvas.width / (span ? span / grid.step : Math.max(grid.width, grid.height, 1)),
    selection = board.querySelector("select").value;
  const tracks =
    selection === "" ? [...s.tracks, s.track] : [selection === "live" ? s.track : s.tracks[+selection]];
  const show = (key) => board.querySelector('[name="' + key + '"]').checked;
  const at = (x, y) => [
    ((x - origin[0]) * cell) / grid.step,
    canvas.height - ((y - origin[1]) * cell) / grid.step,
  ];
  ctx.fillStyle = "#112939";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawTerrain(ctx, s.terrain, at, cell);
  ctx.strokeStyle = "#ffffff12";
  ctx.lineWidth = 1;
  for (let i = 0; i < canvas.width; i += cell * 10) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, canvas.height);
    ctx.moveTo(0, i);
    ctx.lineTo(canvas.width, i);
    ctx.stroke();
  }
  const rect = (id, spread) =>
    ctx.fillRect(
      ((id % grid.width) - spread + (grid.origin[0] - origin[0]) / grid.step) * cell,
      canvas.height - (Math.floor(id / grid.width) + 1 + spread + (grid.origin[1] - origin[1]) / grid.step) * cell,
      (2 * spread + 1) * cell,
      (2 * spread + 1) * cell,
    );
  if (show("heat")) {
    const counts = selection === "" ? territory(s).visits : new Map(tracks[0].cells.map((id) => [id, 1]));
    for (const [id, n] of counts) {
      ctx.fillStyle = "rgba(255,176,77," + Math.min(0.2 + n * 0.17, 0.95) + ")";
      rect(id, 0);
    }
  }
  if (show("fauna"))
    for (const id of Object.values(grid.sectors)) {
      ctx.fillStyle = "#7ae9b366";
      rect(id, 2);
    }
  if (adventureRoute) {
    ctx.strokeStyle = "#56e4ff";
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (const [x, y] of adventureRoute.points) ctx.lineTo(...at(x, y));
    ctx.stroke();
  }
  if (show("paths"))
    for (const track of tracks) {
      ctx.strokeStyle = track === s.track ? "#ff8b4e" : "#d4e5f4";
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (const [x, y] of track.points) ctx.lineTo(...at(x / 10, y / 10));
      ctx.stroke();
    }
  drawRoute(ctx, s.route, s.status?.partners, at);
  const markers = [];
  for (const place of [...s.places, ...(s.sources || [])]) {
    if (!place.xy) continue;
    const type =
      place.kind === "sommet"
        ? "peaks"
        : place.kind === "eau"
          ? "water"
          : ["lac", "col"].includes(place.kind)
            ? "landmarks"
            : "huts";
    if (!show(type)) continue;
    const [x, y] = at(...place.xy);
    if (place.kind !== "eau" && x >= 0 && y >= 0 && x <= canvas.width && y <= canvas.height)
      markers.push({ x, y, place });
    ctx.fillStyle = ctx.strokeStyle = {
      peaks: "#ffa554",
      huts: "#79d7ff",
      landmarks: "#d9adff",
      water: "#57e6d6",
    }[type];
    ctx.lineWidth = 2;
    if (place.visited) ctx.fillRect(x - 8, y - 8, 16, 16);
    else ctx.strokeRect(x - 6, y - 6, 12, 12);
    if (place.access?.closed || place.access?.minimum > 1) {
      ctx.font = "bold 17px sans-serif";
      ctx.fillStyle = place.access.closed ? "#ff766e" : "#ffe6c8";
      ctx.fillText(place.access.closed ? "×" : String(place.access.minimum), x + 7, y - 4);
    }
  }
  function pick(event) {
    const bounds = canvas.getBoundingClientRect();
    let nearest, radius = event.pointerType === "touch" ? 22 : 12;
    for (const { x, y, place } of markers) {
      const distance = Math.hypot(
        event.clientX - bounds.left - x * bounds.width / canvas.width,
        event.clientY - bounds.top - y * bounds.height / canvas.height,
      );
      if (distance <= radius) {
        nearest = place;
        radius = distance;
      }
    }
    return nearest?.visited ? nearest : null;
  }
  canvas.onpointermove = event => {
    const place = pick(event);
    canvas.style.cursor = place ? "pointer" : "";
    canvas.title = place ? "Rejoindre " + place.name : "";
  };
  canvas.onclick = event => {
    const place = pick(event);
    if (place) travel(place.id);
  };
  board.querySelector(".av-results").innerHTML = searchPlaces(s, board.querySelector(".av-search").value);
  const here = at(...s.p);
  ctx.beginPath();
  ctx.arc(...here, 9, 0, Math.PI * 2);
  ctx.strokeStyle = "#132b3f";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = "white";
  ctx.fill();
  const t = tracks[0];
  board.querySelector(".av-map-key").innerHTML =
    (adventureRoute ? note("Parcours du jour en bleu clair · " + adventureRoute.name) : "") +
    (s.status?.watch
      ? selection && t?.points.length > 1
        ? actions(button("follow", s.status.room ? "Sortir et suivre la trace" : "Suivre la trace", selection)) +
          note("Pars à moins de 35 m d’une extrémité. La trace peut se suivre dans les deux sens.")
        : note("Choisis une expédition pour suivre sa trace.")
      : note("La montre GPS débloque la mini-carte et le suivi de tes traces. Le GPS de randonnée permet aussi de calculer un trajet.")) +
    note("Le relief se dévoile en marchant. Les cartes des refuges révèlent les sentiers du secteur tant que tu les emportes. Seuls tes pas comptent pour le territoire exploré.") +
    note(
      "Nord en haut · Cordée rose · Itinéraire bleu · Position blanche · Sommets orange · Refuges bleus · Faune verte · Lacs et cols violets · Eau turquoise. Les carrés pleins indiquent les visites. Le chiffre indique l’effectif minimum de la cordée et × un accès fermé.",
    ) +
    (tracks.length === 1 && t.end_s
      ? row(
          t.died ? "Décès" : t.assisted ? "Secours" : "Sans assistance",
          metres(t.distance_m) + " · D+ " + num(t.ascent_m) + " m",
        )
      : "");
}

const fatigue = {
  cardio: "Cardio",
  legs: "Jambes",
  arms: "Bras",
  mental: "Mental",
  gut: "Digestion",
  digestive: "Digestion",
  thermal: "Thermique",
};
function fatigueRows(f) {
  return Object.entries(f || {})
    .map(([k, v]) => row(fatigue[k] || k, num(v * 100, 1) + " %"))
    .join("");
}
function report(s) {
  const j = s.journey;
  return (
    (j.last?.died ? note("Décès · retour au refuge. Solde remis à zéro et contenants vidés. Matériel et découvertes conservés.") : "") +
    metric(head("Secours", j.rescues), head("Autonomes", j.completed), head("Record", metres(j.longestM))) +
    (s.history.length
      ? [...s.history]
          .reverse()
          .map(
            (t, i) =>
              "<details " +
              (!i ? "open" : "") +
              "><summary>" +
              date(t.at) +
              " · " +
              (t.died ? "Décès · " : "") + esc(t.cause) +
              " · " +
              metres(t.distanceM) +
              "</summary>" +
              row("Effort", clock(t.elapsedS) + " · D+ " + num(t.ascentM) + " m") +
              row("Gagné", drops(t.earned)) +
              row(t.died ? "Gouttes perdues" : "Secours", drops(t.fee)) +
              row("Charge portée", num(t.carriedKg, 2) + " kg") +
              row("Déficit hydrique", num(t.waterDeficitL, 2) + " L") +
              row("Glycogène", num(t.glycogenG) + " g") +
              fatigueRows(t.fatigue) +
              (t.camp ? sleepDetails(t.camp, false) : "") +
              (t.incidents || [])
                .map((ev) => row(clock(ev.at) + " · " + ev.title, ev.choice + " · " + clock(ev.duration)))
                .join("") +
              "</details>",
          )
          .join("")
      : note("Un sommeil complet ou un secours clôture ta première sortie.")) +
    actions(button("map", "Revoir les traces"), button("athlete", "Ma progression"))
  );
}
export function renderBook(view, s, gear = {}, command) {
  const j = s.journey;
  switch (view) {
    case "records":
      return note("Chargement des chronos…");
    case "passages":
      return passages(s);
    case "start":
      return (
        "<h3>" + esc(s.status.goal?.name || "Hospice de France") + "</h3>" +
        note(
          `Récupère ton kit de départ au refuge. Le premier tampon rapporte ${drops(j.rewards.firstHut)}.`,
        ) +
        (s.status.goal
          ? actions(main("approach", "Aller à la porte"))
          : note("Destination indisponible.")) +
        note(
          "Touche le terrain ou utilise les flèches pour changer de cap.",
        )
      );
    case "athlete":
      return (
        metric(head("VO₂ max", j.vo2max), head("Au réveil", j.nextVo2max), head("Actif", clock(j.activeS))) +
        "<h3>Neuf aptitudes</h3>" +
        note("Les rangs acquis s’appliquent après un sommeil complet.") +
        j.skills
          .map(
            (a) =>
              '<div class="av-skill">' +
              row(a.name, "Rang " + a.rank + " / 5") +
              '<progress max="5" value="' +
              a.rank +
              '"></progress><small>' +
              esc(a.detail) +
              " · " +
              num(a.value, 1) +
              (a.next ? " / " + num(a.next) : "") +
              " " +
              esc(a.unit) +
              (a.active !== a.rank ? " · Rang actif " + a.active : "") +
              "</small></div>",
          )
          .join("") +
        "<h3>Fatigues actuelles</h3>" +
        fatigueRows(s.fatigue)
      );
    case "report":
      return report(s);
    case "map":
      return mapView(s);
    case "refuge":
    case "kitchen":
    case "bench":
    case "dorm":
      return refuge(view, s, gear);
    case "autonomy":
      return autonomy(s);
    case "pack":
    case "shop":
      return inventory(s, view, gear);
    case "passport":
      return summitGoal(s, true) + passport(s);
    case "advice":
    case "board":
      return expeditions(view, s, gear, command);
    case "animals":
      return (
        "<h3>" +
        j.animals.length +
        " / 7 espèces</h3>" +
        note(`Garde l’animal en vue depuis le sol. La première observation rapporte ${drops(j.rewards.animal)}.`) +
        note("Cherche la marmotte dans les pelouses rocheuses et l’isard dans les éboulis.") +
        j.animals.map((a) => row(a.name, date(a.at))).join("") +
        actions(button("map", "Secteurs observés"))
      );
    case "rewards": {
      const finds = [...j.stamps, ...j.animals.map(a => ({ ...a, rarity: "Faune" }))]
        .sort((a, b) => b.at - a.at);
      const pending = j.skills.filter(skill => skill.rank > skill.active);
      const next = j.skills.filter(skill => skill.next > skill.value)
        .sort((a, b) => b.value / b.next - a.value / a.next)[0];
      return row("Gains de la sortie", drops(j.earned)) +
        note("3 gouttes par km et 5 par 100 m de montée. Revenir un autre jour rapporte 20 % de la prime de base, une fois par lieu et par jour.") +
        (next ? `<div class="av-skill">${row(next.name + " · Rang " + (next.rank + 1), num(next.value, 1) + " / " + num(next.next) + " " + next.unit)}
          <progress aria-label="Prochain rang" max="${next.next}" value="${next.value}"></progress></div>` : "") +
        (pending.length ? "<h3>Au prochain réveil</h3>" +
        pending.map(skill => row(skill.name, "Rang " + skill.rank)).join("") : "") +
        "<h3>Découvertes</h3>" +
        (finds.length ? finds.map(f => `<div class="av-find"><div><b>${esc(f.name)}</b>
          <small>${esc(f.rarity)} · ${date(f.at)}</small></div>
          <strong>${f.reward ? "+" + drops(f.reward) : "✓"}</strong></div>`).join("")
          : note("Explore un lieu ou observe un animal pour obtenir ta première récompense.")) +
        actions(button("feats", "Exploits · " + j.achievements.length), button("athlete", "Mes aptitudes"));
    }
    case "feats":
      return (
        "<h3>" +
        j.achievements.length +
        " / 30 exploits</h3>" +
        note("Distance, dénivelé, effort, sommets, découvertes et cordées.") +
        j.achievements.map((a) => row(a, "✓")).join("")
      );
    case "rescue":
      if (s.status?.distress) {
        const { cause, remaining } = s.status.distress;
        const kit = s.status.incident?.kind === "fall" && !s.status.busy &&
          s.pack?.items.some(item => item.id === "trousse" && item.qty > 0);
        return (
          '<h3 class="av-emergency">Détresse · ' + esc(cause) +
          '<strong class="av-distress" role="timer">' + clock(Math.ceil(remaining)) + '</strong></h3>' +
          row("Retour", j.destination.name) +
          row("Évacuation en hélicoptère", drops(j.rescueCost)) +
          note("Les secours du jeu te ramènent au refuge. Tu gardes ton eau et tu récupères pendant deux minutes.") +
          (kit ? '<label class="av-first-aid"><input type="checkbox" data-first-aid> Utiliser une trousse pour récupérer en 10 s</label>' : "") +
          actions(main("call", "Appeler les secours"), button("sos-pause", "Pause")) +
          note("Sans appel avant la fin du décompte, ton personnage meurt. Tu reviens au refuge avec zéro goutte et les contenants vides. Tu gardes ton matériel et tes découvertes.")
        );
      }
      return (
        "<h3>Appeler les secours du jeu ?</h3>" +
        row("Retour", j.destination.name) +
        row("Gains de cette sortie", drops(j.earned)) +
        row("Retour volontaire", drops(j.rescueCost)) +
        note(
          "La sortie se termine. Tu conserves tes affaires et tes découvertes. Deux minutes de récupération seront nécessaires avant de repartir.",
        ) +
        actions(button("back", "Annuler"), main("call", "Confirmer · " + drops(j.rescueCost)))
      );
    case "incident": {
      const i = s.status.incident;
      if (!i) return note("L’imprévu est réglé.");
      return (
        "<h3>" +
        esc(i.title) +
        "</h3>" +
        note(i.reason) +
        actions(
          ...i.choices.map((c) =>
            button(
              "decide",
              c.label + (c.duration ? " · " + clock(c.duration) : "") + (c.item ? " · " + c.item : ""),
              c.id,
            ),
          ),
          button("rescue", "Appeler les secours"),
        )
      );
    }
    default: {
      const group = (title, items) => '<section><h3>' + title + '</h3>' + menu(items) + '</section>';
      return `<div class="av-journal">
        <div class="av-hero"><canvas width="276" height="350" data-model aria-label="Mon personnage"></canvas>
          <div><small>MON AVENTURE</small><h3>${esc(s.avatar.name)}</h3>
          <span data-trip>${metres(s.distance ?? j.distanceM)} · D+ ${num(s.ascent ?? j.ascentM)} m</span></div>
          ${button("rescue", "Secours")}
        </div>
        ${metric(head("Gains", drops(j.earned)), head("Eau", num(s.pack.waterMl) + " ml"), head("Charge", num(s.pack.massG) + " g"))}
        <div class="av-mission">${journalMission(s.status)}</div>
        ${summitGoal(s)}
        ${s.here && !s.here.guarded ? button("dorm", "Dormir gratuitement dans l’abri") : ""}
        <div class="av-chapters">
          ${group("Personnage", ["pack", "athlete"])}
          ${group("Aventure", [...(s.status.mapped === false && !s.dailyRoute ? [] : ["map"]), "report", ...(s.status.room ? ["board"] : [])])}
          ${group("Collection", ["passport", "feats", "animals", "records", "rewards"])}
          ${group("Monde", ["passages", "people"])}
        </div>
        ${j.pin ? actions(button("pin", "Retirer l’objectif"), s.status.gps !== false && j.pin.includes(":") ? button("route", "Trajet vers l’objectif", j.pin) : "") : ""}
        ${s.pack.zoom ? actions(button("sight", "Jumelles ×" + s.pack.zoom)) : ""}
      </div>`;
    }
  }
}

export function journalMission(status, live = {}) {
  if (status.incident) return main("incident", "Décision en attente");
  if (status.rest) return note("Repos · " + clock(Math.ceil(status.rest.remaining)));
  if (status.room) return actions(main("refuge", status.at || "Refuge"), button("shop", "Boutique"));
  if (status.door?.ready && !status.busy) return main("journal-door", "Entrer au refuge");
  if (live.walkRemaining != null)
    return '<small>' + (live.walkPaused || live.paused ? "En pause" : "En route") + '</small><b>' +
      esc(live.walkName || "Destination") + " · " + metres(live.walkRemaining) + "</b>";
  if (status.door) return main("journal-door", "Rejoindre la porte");
  if (status.goal) return main("start", "Rejoindre " + (status.goal.name || "le premier refuge"));
  return status.objective ? note("Objectif · " + status.objective.name) : "";
}

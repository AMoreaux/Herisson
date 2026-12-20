import { esc } from "./course.js";
import { expeditions } from "./adventure-expeditions.js";
import { accessText, actions, button, clock, conditionsSource, date, drops, head, main, metres, note, num, row } from "./adventure-ui.js";
import { inventory, routeKit, sleepDetails, supplies } from "./adventure-inventory.js";

export { clock, drops, metres } from "./adventure-ui.js";
export { comparison, fact, slotNames } from "./adventure-inventory.js";

export const names = {
  records: "Records et fantômes",
  people: "Rencontres",
  passages: "État des voies",
  book: "Carnet",
  start: "Première sortie",
  athlete: "Mes aptitudes",
  pack: "Équipement",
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
function hut(s, view) {
  const h = s.here;
  if (!h?.guarded) return note("Les services du jeu sont disponibles dans les six refuges gardés.");
  const meals = actions(
      button("cup", "Boire gratuitement · " + num(s.pack.sipMl) + " ml"),
      s.pack.items.some(i => i.kind === "bottle" && i.qty && i.waterMl < i.capacityMl)
        ? button("fill", "Remplir les flasques") : "",
    ) +
    "<h3>À manger sur place</h3>" +
    note("Petit-déjeuner à toute heure. Les repas chauds suivent les horaires du gardien.") +
    s.pack.shop.filter(i => i.kind === "meal" && i.available).map(i =>
      actions(button("serve", i.name + " · " + num(i.carbsG) + " g de glucides · " + drops(i.price),
        i.id, i.price > s.journey.drops ? "disabled" : ""))).join("");
  const rest =
    "<h3>Récupération gratuite</h3>" +
    note(
      "À l’arrêt au refuge, les glucides digérés rechargent tes réserves. Dormir accélère la digestion, clôture la sortie, sèche tes vêtements et applique les progrès. Pense à boire et à remplir tes flasques.",
    ) +
    actions(
      view === "dorm" ? "" : button("nap", "Sieste · 30 s"),
      view === "bench" ? "" : button("sleep", "Dormir · 2 min"),
    );
  if (view === "kitchen") return meals;
  if (view === "bench" || view === "dorm") return rest;
  return (
    "<h3>" +
    esc(h.name) +
    "</h3>" +
    note("Dans le jeu, boutique, coffre, eau et repos sont accessibles à toute heure.") +
    actions(
      main("shop", "Acheter du matériel"),
      button("pack", "Coffre", "", 'data-section="reserve"'),
    ) + meals + rest +
    "<h3>Gardien et expéditions</h3>" +
    note(h.hours || "Présence non confirmée.") +
    actions(
      button("advice", h.meal ? "Demander conseil" : "Conseils écrits"),
      button("board", "Tableau des expéditions"),
      button("rename", "Modifier mon pseudo"),
    )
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
      note(kit(p) || "Pas de matériel technique exigé pour ce passage.") +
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
      (p.unresolvedM ? "" : note(p.reason || "Conditions de passage remplies dans le jeu.")) +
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
              (first.target ? actions(button("route", "Calculer depuis ma position", first.target)) : "") +
              "</details>"
            );
          })
          .join("")
      : note("Aucune voie étudiée parmi tes sommets repérés.")) +
    actions(button("pack", "Vérifier mon équipement"), button("people", "Trouver une cordée"))
  );
}
function departure(avatar) {
  if (avatar.nearHut) return "Dernier virage de La Rencluse";
  return avatar.approach ? "Sentier de La Rencluse" : "La Besurta";
}
function passport(s) {
  const found = new Map(s.journey.stamps.map((t) => [t.id, t]));
  const rarity = { 50: "Commun", 100: "Peu commun", 150: "Rare", 500: "Épique", 1000: "Légendaire" };
  const collection = s.places;
  const rank = Object.entries(rarity).map(([price, title]) => {
    const all = collection.filter((x) => x.prize === +price || found.get(x.id)?.rarity === title);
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
            button("route", "Voir le trajet", site.id),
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
function mapView(s) {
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
    select +
    '<div class="av-actions">' +
    Object.entries(labels)
      .map(([k, label]) => '<label><input type="checkbox" checked name="' + k + '"> ' + label + "</label>")
      .join("") +
    "</div>" +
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
            : actions(button("route", "Voir le trajet", x.id), button("share", "Montrer ce lieu", x.id))) +
          "</article>",
      )
      .join("") || note("Aucun repère identifié sous ce nom.")
  );
}
export function drawHistory(root, s) {
  const board = root.querySelector(".av-map"),
    canvas = board.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const grid = s.grid,
    cell = canvas.width / Math.max(grid.width, grid.height, 1),
    selection = board.querySelector("select").value;
  const tracks =
    selection === "" ? [...s.tracks, s.track] : [selection === "live" ? s.track : s.tracks[+selection]];
  const show = (key) => board.querySelector('[name="' + key + '"]').checked;
  const at = (x, y) => [
    ((x - grid.origin[0]) * cell) / grid.step,
    canvas.height - ((y - grid.origin[1]) * cell) / grid.step,
  ];
  ctx.fillStyle = "#112939";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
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
      ((id % grid.width) - spread) * cell,
      canvas.height - (Math.floor(id / grid.width) + 1 + spread) * cell,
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
  if (show("paths"))
    for (const track of tracks) {
      ctx.strokeStyle = track === s.track ? "#ff8b4e" : "#d4e5f4";
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (const [x, y] of track.points) ctx.lineTo(...at(x / 10, y / 10));
      ctx.stroke();
    }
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
    ctx.fillStyle = ctx.strokeStyle = {
      peaks: "#ffa554",
      huts: "#79d7ff",
      landmarks: "#d9adff",
      water: "#57e6d6",
    }[type];
    ctx.lineWidth = 2;
    if (place.visited) ctx.fillRect(x - 6, y - 6, 12, 12);
    else ctx.strokeRect(x - 4, y - 4, 8, 8);
    if (place.access?.closed || place.access?.minimum > 1) {
      ctx.font = "bold 17px sans-serif";
      ctx.fillStyle = place.access.closed ? "#ff766e" : "#ffe6c8";
      ctx.fillText(place.access.closed ? "×" : String(place.access.minimum), x + 7, y - 4);
    }
  }
  board.querySelector(".av-results").innerHTML = searchPlaces(s, board.querySelector(".av-search").value);
  const here = at(...s.p);
  ctx.beginPath();
  ctx.arc(...here, 7, 0, Math.PI * 2);
  ctx.fillStyle = "white";
  ctx.fill();
  const t = tracks[0];
  board.querySelector(".av-map-key").innerHTML =
    note(
      "Nord en haut · Position blanche · Sommets orange · Refuges bleus · Faune verte · Lacs et cols violets · Eau turquoise. Les carrés pleins indiquent les visites. Le chiffre indique l’effectif minimum de la cordée et × un accès fermé.",
    ) +
    (tracks.length === 1 && t.end_s
      ? row(
          t.assisted ? "Secours" : "Sans assistance",
          metres(t.distance_m) + " · D+ " + num(t.ascent_m) + " m",
        )
      : "");
}

const fatigue = {
  cardio: "Cardio",
  legs: "Jambes",
  arms: "Bras",
  mental: "Mental",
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
              esc(t.cause) +
              " · " +
              metres(t.distanceM) +
              "</summary>" +
              row("Effort", clock(t.elapsedS) + " · D+ " + num(t.ascentM) + " m") +
              row("Gagné", drops(t.earned)) +
              row("Secours", drops(t.fee)) +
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
        "<h3>Rejoindre La Rencluse</h3>" +
        note(
          "Suis le GPS jusqu’à la porte et choisis « Entrer au refuge ». Tu pourras te réchauffer et boire gratuitement. Le premier tampon rapporte 50 gouttes. S’il fait froid, pense à la couverture de survie à 30 gouttes avant de repartir.",
        ) +
        (s.status.goal
          ? '<div data-preview="' +
            esc(s.status.goal.id) +
            '"></div>' +
            actions(main("gps", "Suivre le GPS", s.status.goal.id))
          : note("Destination indisponible.")) +
        note(
          "Règle l’intensité pour doser ton effort. Le sentier de départ est accessible sans crampons. Dirige-toi au clavier ou au toucher pour changer de cap.",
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
      return hut(s, view);
    case "pack":
    case "shop":
      return inventory(s, view, gear);
    case "passport":
      return passport(s);
    case "advice":
    case "board":
      return expeditions(view, s, gear, command);
    case "animals":
      return (
        "<h3>" +
        j.animals.length +
        " / 7 espèces</h3>" +
        note("Garde l’animal en vue depuis le sol. La première observation rapporte 50 gouttes.") +
        note("Cherche la marmotte dans les pelouses rocheuses et l’isard dans les éboulis.") +
        j.animals.map((a) => row(a.name, date(a.at))).join("") +
        actions(button("map", "Secteurs observés"))
      );
    case "feats":
      return (
        "<h3>" +
        j.achievements.length +
        " / 30 exploits</h3>" +
        note("Distance, dénivelé, effort, sommets, découvertes et cordées.") +
        j.achievements.map((a) => row(a, "✓")).join("")
      );
    case "rescue":
      return (
        "<h3>Appeler les secours du jeu ?</h3>" +
        row("Retour", j.destination.name) +
        row("Gains de cette sortie", drops(j.earned)) +
        row("Coût du secours", drops(j.rescueCost)) +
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
    default:
      return (
        '<div class="av-hero"><canvas width="276" height="350" data-model aria-label="Mon personnage"></canvas><div><small>MON AVENTURE</small><h3>' +
        esc(s.avatar.name) +
        "</h3><span>" +
        metres(j.distanceM) +
        " · D+ " +
        num(j.ascentM) +
        " m</span><p>" +
        esc(s.weather || "Conditions indisponibles") +
        "</p></div></div>" +
        (j.rest ? '<h3>Repos · <span class="av-remain">' + clock(j.rest.remaining) + "</span></h3>" : "") +
        metric(
          head("Cette sortie", drops(j.earned)),
          head("Eau", num(s.pack.waterMl) + " ml"),
          head("Charge", num(s.pack.massG) + " g"),
        ) +
        (s.status.incident ? main("incident", "Décision en attente") : "") +
        (s.here?.guarded
          ? actions(main("refuge", s.here.name), button("shop", "Boutique"))
          : s.status.goal
            ? actions(main("start", "Rejoindre La Rencluse"))
            : "") +
        (j.pin
          ? actions(
              button("pin", "Retirer l’objectif"),
              j.pin.includes(":") ? button("route", "Trajet vers l’objectif", j.pin) : "",
            )
          : "") +
        (s.pack.zoom ? actions(button("sight", "Jumelles ×" + s.pack.zoom)) : "") +
        menu([
          "pack",
          "athlete",
          "passport",
          "feats",
          "animals",
          "map",
          "passages",
          "people",
          "report",
          "records",
          "rescue",
        ])
      );
  }
}

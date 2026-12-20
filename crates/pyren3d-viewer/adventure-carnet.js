import { esc } from "./course.js";
import { actions, button, clock, drop, drops, head, main, metres, note, num, row } from "./adventure-ui.js";
import { inventory, sleepDetails, supplies } from "./adventure-inventory.js";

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
const date = (t) =>
  new Date(t * 1000).toLocaleDateString("fr-FR", {
    timeZone: "Europe/Madrid",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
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

function accessText(p) {
  if (!p) return "";
  const rule = p.closed
    ? "Fermé dans le jeu · orage ou fortes rafales"
    : p.minimum > 1
      ? "Cordée obligatoire · " + p.minimum + " pers. minimum"
      : p.approaches === 0
        ? "Approche non étudiée"
        : p.level;
  return [rule, p.passage, p.surface].filter(Boolean).join(" · ");
}

function conditionsSource(p) {
  if (!p?.reference) return "";
  const when = p.weatherAt
    ? " · " +
      new Date(p.weatherAt * 1000).toLocaleString("fr-FR", {
        timeZone: "Europe/Madrid",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const state =
    {
      live: "Météo du massif",
      cached: "Ancienne météo · estimation",
      missing: p.weatherAt
        ? "Météo indisponible · dernière estimation conservée"
        : "Météo indisponible · estimation saisonnière",
      scenario: "Météo simulée",
    }[p.weatherState] || "Conditions estimées";
  return note(
    state +
      when +
      ". Contours OSM archivés le " +
      date(Date.parse(p.reference) / 1000) +
      ". Date de relevé inconnue.",
  );
}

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
    (kit(limits) ? note(kit(limits)) : "") +
    (first
      ? note("Arrêt à " + metres(first.atM) + " · " + first.passage + " · " + first.reason)
      : limits.reason
        ? note(limits.reason)
        : "") +
    (limits.crossingM ? note(metres(limits.crossingM) + " sur les emprises de glace.") : "") +
    conditionsSource(limits) + (r.metres > 0 ? supplies(r.supplies) : "")
  );
}
const hutPaths = {
  shop: "M3 10v11h18V10M2 9l2-6h16l2 6a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0ZM9 21v-6h6v6",
  pack: "M9 5V3h6v2M5 10a7 5 0 0 1 14 0v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1ZM8 21v-7h8v7M9 10h6M2 13v5m20-5v5",
  chest: "M2 11V8a3 3 0 0 1 3-3h14a3 3 0 0 1 3 3v11H2Zm0 0h8m4 0h8m-12-1h4v4h-4ZM6 5v6m12-6v6",
  water: "M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13ZM9 15a3 3 0 0 0 3 3",
  nap: "M3 18h18M5 21h14M6 15a6 6 0 0 1 12 0M12 3v2M3 7l2 2m16-2-2 2M2 14h1m18 0h1",
  sleep: "M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11ZM17 3v6m-3-3h6",
  advice: "M5 18H3V4h18v14H10l-5 4ZM7 9h10m-10 4h6",
  board: "M2 19 10 4l5 9 3-5 5 11ZM7 10l3 2 3-2",
  next: "m9 6 6 6-6 6",
};
const hutIcon = key => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${hutPaths[key]}"/></svg>`;

function hut(s) {
  const h = s.here;
  if (!h?.guarded) return note("Rejoins un refuge gardé pour accéder aux services.");
  const { shop, items, sipMl, busyS } = s.pack;
  const meals = shop.filter(i => i.kind === "meal" && i.available).sort((a, b) => a.price - b.price);
  const refill = items.some(i => i.kind === "bottle" && i.qty && i.waterMl < i.capacityMl);
  const blocked = busyS ? " disabled" : "";
  const hours = h.hours?.replace(/^Gardé · ouvert /, "Présent ").replace(/^Hors horaires · ouvre /, "De retour ");
  const mealRow = i => {
    const short = i.price > s.journey.drops;
    const label = `${i.name}, ${num(i.carbsG)} g de glucides, ${drops(i.price)}`;
    return `<div class="av-meal">
      <span>${esc(i.name)}</span><span>${num(i.carbsG)} g</span>
      <button data-av="serve" data-id="${esc(i.id)}"${short || busyS ? " disabled" : ""}
        aria-label="${esc(label)}"${short ? ' title="Solde insuffisant"' : ""}>${drop}${num(i.price)}</button>
    </div>`;
  };
  return `<div class="av-hut">
    <nav aria-label="Matériel">
      <button data-av="pack">${hutIcon("pack")}Équipement</button>
      <button data-av="pack" data-section="reserve">${hutIcon("chest")}Coffre</button>
      <button data-av="shop" class="av-primary">${hutIcon("shop")}Boutique</button>
    </nav>
    <div class="av-hut-food">
      <div class="av-water">
        <button data-av="cup"${blocked}>${hutIcon("water")}Boire · ${num(sipMl)} ml<small>· Gratuit</small></button>
        ${refill ? `<button data-av="fill"${blocked}>Remplir les flasques</button>` : ""}
      </div>
      <div class="av-meal av-meal-head"><h3>Repas</h3><span>Glucides</span><span>Prix</span></div>
      ${meals.map(mealRow).join("") || note("Aucun repas disponible.")}
      ${h.meal ? "" : note("Les repas chauds sont servis en présence du gardien.")}
    </div>
    <div class="av-hut-stay">
      <h3>Repos <small>Gratuit</small></h3>
      <div class="av-rest">
        <button data-av="nap"${blocked}>${hutIcon("nap")}<span>Sieste<small>30 s</small></span></button>
        <button data-av="sleep"${blocked}>${hutIcon("sleep")}<span>Dormir<small>2 min · Fin de sortie</small></span></button>
      </div>
      <h3>Gardien <small>${esc(hours || "Présence non confirmée")}</small></h3>
      <button data-av="advice">${hutIcon("advice")}${h.meal ? "Demander conseil" : "Conseils écrits"}${hutIcon("next")}</button>
      <button data-av="board">${hutIcon("board")}Expéditions${hutIcon("next")}</button>
      <button data-av="rename">Modifier mon pseudo</button>
    </div>
  </div>`;
}

function trip(site, s, preview) {
  if (!site) return "";
  const pinned = s.journey.pin === site.id;
  const amount = site.visited ? 0 : Math.max(site.prize, site.kind === "refuge" ? 150 : 0);
  return (
    "<article><h3>" +
    esc(site.name) +
    "</h3>" +
    (preview ? routePreview(preview) : '<div data-preview="' + esc(site.id) + '"></div>') +
    note(site.visited ? "Déjà visité" : drops(amount) + " au total si épinglé") +
    actions(
      main("gps", "Lancer le GPS", site.id),
      button("identify", "Repérer", site.id),
      site.visited ? "" : button("pin", pinned ? "Désépingler" : "Épingler", pinned ? "" : site.id),
    ) +
    "</article>"
  );
}

function board(s) {
  if (!s.offers) return note("Ouvre le tableau dans un refuge gardé.");
  const objectives = [
    ["isard", "Observer un isard", 75],
    ["dplus1500", "Cumuler 1 500 m de D+ sur une sortie", 400],
  ];
  return (
    actions(button("notices", "Annonces du refuge"), button("passages", "Comparer les voies")) +
    note((s.weather || "Météo indisponible") + " · " + (s.sun < 0 ? "Nuit" : "Jour")) +
    s.offers.map((site) => trip(site, s)).join("") +
    objectives
      .map(([id, label, prize]) => {
        if (id === "isard" && s.journey.animals.some((a) => a.id === id)) return "";
        return (
          "<article><h3>" +
          esc(label) +
          "</h3>" +
          note(drops(prize) + " au total" + (id === "isard" ? " · Rencontre non garantie" : "")) +
          (s.journey.pin === id ? button("pin", "Désépingler") : button("pin", "Épingler", id)) +
          "</article>"
        );
      })
      .join("")
  );
}

const specialties = {
  "refuge:way/220270171": [
    "au départ des sentiers",
    "Commence par une flasque en main. Tu peux tester le poids de l’eau avant de choisir un sac.",
  ],
  "refuge:way/326817179": [
    "sur le versant du Portillon",
    "Inspecte chaque passage glaciaire et les places disponibles dans ta cordée.",
  ],
  "refuge:way/390374444": [
    "à Cap de Llauset",
    "Regarde tes réserves et la digestion en cours avant une longue marche.",
  ],
  "refuge:way/1190012180": [
    "à Vénasque",
    "Compare ton eau disponible à la durée du trajet et aux services à l’arrivée.",
  ],
  "refuge:node/11190742937": [
    "au Maupas",
    "Le poids de tes affaires compte. Dépose le surplus à la réserve avant de comparer tes temps.",
  ],
  "refuge:way/63820853": [
    "à l’Hospice de France",
    "Pense à garder une place pour la veste si tu dois la ranger après la montée.",
  ],
};
// The GPS preview runs the local simulator at the current effort and checks
// the actual path. A summit may have another open approach besides this one.
function assessTrip(s, site, command) {
  let route;
  try {
    route = command?.("preview", { id: site.id });
  } catch {
    // The local trail graph or terrain can be incomplete offline.
  }
  const access = route?.access;
  const afterDark = Number.isFinite(s.daylightS) ? route?.seconds > s.daylightS : s.sun < 0;
  let reason;
  if (!access || !(route.metres > 0) || !(route.seconds > 0) || !Number.isFinite(route.up)) {
    reason = "Je ne peux pas vérifier ce trajet avec les données disponibles.";
    route = null;
  } else if (access.firstBlock || access.reason) {
    // routePreview already explains the first obstruction and its location.
    reason = "Le GPS s’arrêtera avant l’arrivée.";
  } else if (access.closed || access.minimum > s.status.size) {
    reason = accessText(access);
  } else if (site.access?.closed || site.access?.minimum > s.status.size) {
    reason = accessText(site.access);
  } else if (site.access?.approaches === 0 || access.unresolvedM) {
    reason = "Approche non validée. Compare les voies avant de choisir.";
  } else if (access.light && s.pack.light < access.light) {
    reason = "Vérifie la puissance de ta frontale.";
  } else if (afterDark && !s.pack.light) {
    reason =
      s.daylightS === 0 || s.sun < 0
        ? "Il fait nuit. Allume une frontale ou attends le jour."
        : "La nuit devrait tomber avant ton arrivée. Prépare une frontale ou pars plus tôt.";
  } else {
    const lamp = s.pack.items.find((i) => i.kind === "lamp" && i.slot === "worn");
    if (s.pack.light && lamp?.remainingRealS < route.seconds && (access.light || afterDark))
      reason = "La charge de ta frontale ne couvrira pas le trajet à cette puissance.";
  }
  return { site, route, reason, afterDark };
}

function prepareKit(s, target) {
  if (!target) return "";
  const gate = target.route?.access || target.site.access;
  if (!gate || gate.closed || target.site.access?.closed) return "";
  const grouped = gate.minimum > 1 || target.site.access?.minimum > 1;
  const items = [];
  if (gate.crampons) items.push(["crampons", "Crampons", "worn", "À chausser"]);
  if (gate.axe) items.push(["axe", "Piolet", "hand", "À prendre en main"]);
  if (gate.light || target.afterDark) items.push(["lamp", "Frontale", "worn", "À mettre sur la tête"]);
  if (grouped) items.push(["harness", "Baudrier", "worn", "À enfiler"]);
  if (!items.length) return "";
  return (
    note("Pour " + target.site.name + ", vérifie la compatibilité des modèles.") +
    items
      .map(([kind, label, slot, equip]) => {
        const owned = s.pack.items.filter((i) => i.kind === kind);
        const active = owned.find((i) => i.slot === slot && i.qty);
        if (active) {
          if (kind === "lamp" && active.chargePct === 0) return row(label, "Batterie à changer");
          if (kind === "lamp" && s.pack.light < (gate.light || 1)) return row(label, "Puissance à régler");
          return row(label, active.name);
        }
        if (owned.some((i) => i.qty)) return row(label, equip);
        return row(label, owned.some((i) => i.reserve) ? "À reprendre en réserve" : "À chercher en boutique");
      })
      .join("") +
    (grouped ? note("Vérifiez aussi la corde commune.") : "")
  );
}

function advice(s, command) {
  if (!s.here?.guarded || !s.offers) return note("Rejoins un gardien pour en savoir plus.");
  const [where, text] = specialties[s.here.id] || ["au refuge", "Vérifie ton équipement."];
  const tired = Math.max(...Object.values(s.fatigue)) > 0.6;
  const offers = s.offers.map((site) => assessTrip(s, site, command));
  const high = offers.find((o) => o.site.kind === "sommet");
  const pinned = offers.find((o) => o.site.id === s.journey.pin);
  const open = offers.filter((o) => !o.reason).sort((a, b) => a.route.seconds - b.route.seconds);
  const easy = open.find((o) => o !== high) || open[0];
  const choice = pinned && !pinned.reason ? pinned : easy;
  const pause = s.status.waiting
    ? "Attends que la cordée soit de nouveau réunie avant de partir."
    : tired
      ? "Tes fatigues sont élevées. Repose-toi avant de repartir."
      : "";
  const unavailable = note(
    "Aucun trajet vérifié ne convient pour le moment. Repose-toi ou adapte ton équipement.",
  );
  const blocked = (o) =>
    note(o.site.name + " · " + o.reason) +
    (o.route ? routePreview(o.route) : conditionsSource(o.site.access));
  const answer = (q, a) => "<details><summary>" + esc(q) + "</summary>" + a + "</details>";
  const bottles = s.pack.items.filter((i) => i.kind === "bottle");
  const flask = bottles.find((i) => i.qty) || bottles[0];
  const last = s.journey.last;
  const suggestion = (o) => trip(o.site, s, o.route);
  function today() {
    if (pause) return note(pause);
    if (!choice) {
      const first = pinned || offers[0];
      return (first ? blocked(first) : "") + unavailable;
    }
    const intro =
      choice === pinned
        ? "Ton objectif épinglé est accessible avec ta préparation actuelle."
        : "À ton allure actuelle, compte environ " +
          clock(choice.route.seconds) +
          " pour l’aller. Prévois aussi le retour.";
    return (pinned?.reason ? blocked(pinned) : "") + note(intro) + suggestion(choice);
  }
  function summit() {
    if (pause) return note(pause);
    if (!high) return note("Pas de sommet proposé aujourd’hui.");
    if (!high.reason) return suggestion(high);
    return (
      blocked(high) +
      (easy ? note("Voici un autre trajet possible maintenant.") + suggestion(easy) : unavailable)
    );
  }
  return (
    "<h3>" +
    esc((s.here.meal ? "Bienvenue " : "Notes du gardien ") + where) +
    "</h3><p>" +
    esc(text) +
    "</p>" +
    note((s.weather || "Conditions indisponibles") + " · Conseils pour le jeu") +
    note(
      Number.isFinite(s.daylightS)
        ? s.daylightS > 0
          ? "Temps de jour restant · " + clock(s.daylightS)
          : "Il fait nuit."
        : "Heure du coucher du soleil indisponible.",
    ) +
    answer("Que me conseilles-tu aujourd’hui ?", today()) +
    answer(
      "Suis-je prêt pour un sommet ?",
      note(
        s.status.size > 1
          ? "Vous êtes " + s.status.size + " en cordée. Vérifiez le matériel de chaque membre."
          : "Tu es seul. Vérifie les voies accessibles en solo.",
      ) +
        summit() +
        button("passages", "Comparer les voies"),
    ) +
    answer(
      "Que manque-t-il dans mon sac ?",
      prepareKit(s, pinned || high || choice) +
        note(
          !flask
            ? "Une flasque te permet de boire en route."
            : !flask.qty
              ? "Ta flasque est dans la réserve."
              : s.pack.waterMl === 0
                ? "Il reste à remplir ta flasque."
                : "Tu emportes " + num(s.pack.waterMl) + " ml et " + num(s.pack.massG) + " g au total.",
        ) +
        actions(button("pack", "Équipement"), button("shop", "Boutique")),
    ) +
    answer(
      "Comment progresser ?",
      note(
        (last ? "Dernière sortie · " + num(last.ascentM) + " m de D+. " : "") +
          "La montée progresse avec le dénivelé réellement parcouru. Les nouveaux rangs s’appliquent après une nuit.",
      ) + button("athlete", "Mes rangs"),
    ) +
    answer(
      "Qui cherche un partenaire ?",
      globalThis.navigator?.onLine === false
        ? note("Hors ligne, les annonces des autres joueurs sont indisponibles.")
        : button("notices", "Annonces du refuge"),
    ) +
    answer(
      "Quels animaux puis-je observer ici ?",
      note(
        "Cherche la marmotte dans les pelouses rocheuses et l’isard sur les éboulis. Leur présence reste incertaine.",
      ),
    ) +
    actions(main("board", "Tableau des expéditions"))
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
          "Suis le sentier jusqu’au refuge, même sans provisions. Tu pourras te réchauffer et boire gratuitement. Le premier tampon rapporte 50 gouttes. S’il fait froid, pense à la couverture de survie à 30 gouttes avant de repartir.",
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
      return hut(s);
    case "pack":
    case "shop":
      return inventory(s, view, gear);
    case "passport":
      return passport(s);
    case "advice":
      return advice(s, command);
    case "board":
      return board(s);
    case "animals":
      return (
        "<h3>" +
        j.animals.length +
        " / 7 espèces</h3>" +
        note("Garde un animal en vue depuis le sol. La première observation rapporte 50 gouttes.") +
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

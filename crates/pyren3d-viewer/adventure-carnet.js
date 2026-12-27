import { renderFlightLog } from "./adventure-flight-log.js";
import { advice, fieldAdvice, fieldGuide, returnAdvice } from "./adventure-guide.js";
import { nextGoals } from "./adventure-feed.js";
import { refuge } from "./adventure-services.js";
import { esc } from "./course.js";
import { challenges, expeditions, trackedExpedition } from "./adventure-expeditions.js";
import { accessText, iceDistance, questArt, actions, button, clock, conditionsSource, date, drops, head, main, metres, note, num, row } from "./adventure-ui.js";
import { art, daylightMargin, fieldCharacter, itinerary, inventory, restActions, routeKit, sleepDetails, supplies } from "./adventure-inventory.js";

export { clock, drops, metres, num } from "./adventure-ui.js";
export { comparison, fact, slotNames } from "./adventure-inventory.js";

export const names = {
  records: "Records et fantômes",
  people: "Rencontres",
  passages: "État des voies",
  book: "Carnet",
  guide: "Guide",
  start: "Première sortie",
  athlete: "Mes aptitudes",
  pack: "Équipement",
  gestures: "Gestes à l’arrêt",
  autonomy: "Mon itinéraire",
  shop: "Boutique",
  refuge: "Refuge",
  kitchen: "Cuisine",
  dorm: "Dortoir",
  bench: "Au coin du feu",
  passport: "Passeport",
  summit: "Mon sommet",
  board: "Expéditions",
  advice: "Conseils du gardien",
  map: "Carte 3D",
  outings: "Journal",
  flights: "Carnet de vol",
  character: "Personnage",
  collections: "Collections",
  feats: "Exploits",
  rewards: "Historique des gains",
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
const menu = keys => '<div class="av-menu">' + keys.map(k => button(k, names[k])).join("") + "</div>";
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
    (r.metres > 0 && !first && !limits.reason && !limits.closed ? daylightMargin(r.seconds, r.daylightS) : "") +
    (limits.passage ? note(accessText(limits)) : "") +
    (limits.partyAdvice || limits.advice ? note(limits.partyAdvice || limits.advice) : "") +
    (!limits.gear && kit(limits) ? note(kit(limits)) : "") +
    (first
      ? note("Arrêt à " + metres(first.atM) + " · " + first.passage + " · " + first.reason)
      : limits.reason
        ? note(limits.reason)
        : "") +
    iceDistance(limits) +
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
      (p.variant ? note(p.variant) : "") +
      (p.entryM != null ? row("Altitude de départ", metres(p.entryM) + " · D+ " + metres(p.ascentM)) : "") +
      row("Tronçon étudié", metres(p.distanceM) + " · versant jusqu’à " + num(p.slope, 1) + "°") +
      (p.passage ? row(p.passage, p.surface) : "") +
      iceDistance(p) +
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
      (p.unresolvedM ? "" : note(p.reason || p.partyAdvice || p.advice || "Conditions de passage remplies dans le jeu.")) +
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
    note("Ces informations ne doivent pas servir à préparer une sortie en montagne.") +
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
const fold = (t) => t.toLocaleLowerCase("fr").normalize("NFD").replace(/\p{M}/gu, "");

export function summitChoices(s, query = "") {
  const needle = fold(query.trim());
  const options = (s.summits || []).filter(o => o.id !== s.ambition?.id && fold(o.name).includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));
  return options.map(o => button("ambition", o.name + (o.alt ? " · " + num(o.alt) + " m" : ""), o.id)).join("") ||
    note(needle ? "Aucun sommet trouvé." : "Aucun autre sommet disponible.");
}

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
  if (!edit) return goal
    ? actions(button("summit", goal.name + " · " + status)) +
      (goal.done ? "" : `<progress aria-label="Étapes conseillées" value="${steps.filter(([, done]) => done).length}" max="${steps.length}"></progress>`)
    : "";
  return (goal ? `<section class="av-ambition">
    <h3>${esc(goal.name)}${goal.alt ? " · " + num(goal.alt) + " m" : ""}</h3>
    ${goal.done ? note("Sommet atteint !") : `
      ${note("Étapes conseillées")}
      <ol>${steps.map(([text,done]) => `<li${done ? ' class="av-done"' : ""}>${done ? "✓ " : ""}${esc(text)}</li>`).join("")}</ol>`}
    ${actions(button("ambition", "Retirer le sommet", "clear"))}
  </section>` : "") + `
    <h3>${goal ? "Changer de sommet" : "Choisir mon sommet"}</h3>
    <input class="av-summit-search" type="search" aria-label="Rechercher un sommet" placeholder="Rechercher un sommet">
    <div class="av-summits">${summitChoices(s)}</div>`;
}

function passport(s) {
  const focus = s.places.find(site => site.id && site.id === s.discovery);
  const animals = s.journey.animals || [];
  const recent = [...s.journey.stamps, ...animals].sort((a,b) => b.at - a.at).slice(0, 3);
  const area = s.grid ? territory(s) : null;
  const found = new Map(s.journey.stamps.map((t) => [t.id, t]));
  const collection = s.places;
  const rank = s.journey.rewards.tiers.map(([title, prize]) => {
    const all = collection.filter((x) => found.has(x.id) ? found.get(x.id).rarity === title : x.prize === prize);
    return row(title, all.filter((x) => found.has(x.id)).length + " / " + all.length);
  });
  const filters = [];
  const groups = Object.entries(families).map(([kind, label]) => {
    const items = collection.filter((i) => i.kind === kind);
    if (!items.length) return "";
    const count = items.filter((i) => found.has(i.id)).length;
    const listed = items
      .filter((i) => i.name)
      .sort((a, b) => Number(b === focus) - Number(a === focus) || a.distance - b.distance)
      .map((site) => {
        const stamp = found.get(site.id);
        const best = {};
        for (const track of s.tracks) {
          const seconds = track.arrivals?.[site.id];
          if (!seconds || track.assisted) continue;
          const key = track.start || departure(s.avatar);
          best[key] = Math.min(best[key] ?? Infinity, seconds);
        }
        const title = `<strong>${esc(site.name)}</strong>`;
        const lodging = ["refuge", "cabane", "gite"].includes(kind);
        return (
          "<article>" +
          (lodging ? `<div class="av-lodging">${questArt("refuge", site.id)}${title}</div>` : title) +
          note(
            (stamp ? stamp.rarity + " · " + date(stamp.at) + " · " + stamp.visits + (stamp.visits === 1 ? " visite" : " visites") : "Repéré") +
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
            button("share", "Partager le lieu", site.id),
          ) +
          "</article>"
        );
      });
    const mystery = items.length - listed.length;
    const selected = focus ? focus.kind === kind : filters.length === 0;
    filters.push(`<option value="${kind}"${selected ? " selected" : ""}>${label} · ${count} / ${items.length}</option>`);
    return `<section data-family="${kind}"${selected ? "" : " hidden"}>
      ${listed.join("")}${silhouettes(items)}
      ${mystery ? note(mystery === 1 ? "1 lieu inconnu" : mystery + " lieux inconnus") : ""}
    </section>`;
  });
  return (
    metric(head("Territoire", area ? num(area.percent, 3) + " %" : "…"),
      head("Lieux", found.size + " / " + collection.length), head("Faune", animals.length + " / 7")) +
    (!focus && recent.length ? "<h3>Dernières découvertes</h3>" + recent.map(f => row(f.name, date(f.at))).join("") : "") +
    (filters.length ? '<select class="av-family" aria-label="Catégorie de lieux">' + filters.join("") + '</select>' : "") +
    groups.join("") +
    (rank.length ? "<h3>Raretés</h3>" + rank.join("") : "")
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
function mapLink(s, id = "") {
  if (s.status?.campPreview) return note("Termine le placement du bivouac pour ouvrir la carte.");
  return button("view-track", s.status?.room ? "Sortir et voir la carte" : "Voir sur la carte", id);
}

function replayHint(s, track) {
  if (!track?.points || track.points.length < 2) return "";
  if (!s.status.watch) return "Pour refaire une trace, équipe une montre GPS ou un GPS de randonnée.";
  const nearby = [track.points[0], track.points.at(-1)].some(([x, y]) =>
    Math.hypot(x / 10 - s.p[0], y / 10 - s.p[1]) <= 35);
  return nearby ? "" : "Pour refaire une trace, rejoins le départ ou l’arrivée à 35 m près.";
}

export function replay(s, track, id) {
  if (!track?.points || track.points.length < 2) return "";
  const hint = replayHint(s, track);
  if (hint) return note(hint);
  return button("follow", id === "live" ? "Revenir sur mes pas" : s.status.room ? "Sortir et refaire" : "Refaire", id);
}

export function activityLabel(r) {
  return r ? (r.paused ? "Sortie en pause" : "Sortie en cours") : "Aucune sortie en cours";
}

export function activitySummary(r) {
  return clock(r.seconds) + " · " + activityStats(r);
}

export function activityStats(r) {
  return metres(r.meters) + " · D+ " + num(r.up) + " m · D− " + num(r.down) + " m";
}

export function activityProfile(profile) {
  const heights = profile.map(point => point[1]);
  const low = Math.min(...heights);
  const span = Math.max(1, Math.max(...heights) - low);
  const length = Math.max(1, profile.at(-1)?.[0] || 0);
  return profile.map(([m,h]) => Math.round(200*m/length) + "," + Math.round(32-30*(h-low)/span)).join(" ");
}

function climbingHistory(climbs) {
  if (!climbs?.length) return "";
  const results = { ascent: "Montée terminée", descent: "Descente terminée", returned: "Demi-tour", interrupted: "Passage interrompu" };
  const distance = m => (m < 0.1 ? "< 0,1" : num(m, 1)) + " m";
  const entries = climbs.map(p => {
    const moving = p.seconds - p.relayS - p.stoppedS;
    return `<details><summary>${esc(p.route)} · ${clock(p.seconds)}
      <small>${date(p.at)} · ${esc(results[p.outcome] || "Passage")}</small></summary>
      ${p.partial ? note("Mesures partielles depuis la reprise de la partie.") : ""}
      ${row("En mouvement", clock(moving))}
      ${p.climbM ? row("Grimpe", distance(p.climbM)) : ""}
      ${p.downclimbM ? row("Désescalade", distance(p.downclimbM)) : ""}
      ${p.rappelM ? row("Rappel", distance(p.rappelM)) : ""}
      ${p.relays ? row("Passages au relais", num(p.relays)) : ""}
      ${p.relayS ? row("Temps au relais", clock(p.relayS)) : ""}
      ${p.stoppedS ? row("Autres arrêts", clock(p.stoppedS)) : ""}
    </details>`;
  });
  return `<details class="av-climb-log"><summary>Escalade · ${climbs.length} passage${climbs.length > 1 ? "s" : ""}
    <small>${esc(climbs[0].route)} · ${esc(results[climbs[0].outcome] || "Passage")}</small></summary>
    ${note("Les distances suivent la paroi. Le journal garde les 20 derniers passages, même en exploration libre.")}
    ${entries.join("")}</details>`;
}

const momentTime = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" });

export function journalHighlights(j, moments = []) {
  const finds = [...(j.stamps || []), ...(j.animals || []).map(a => ({ ...a, kind: "animal" }))]
    .sort((a,b) => b.at - a.at).slice(0, 3);
  const recent = finds.map(f => `<button type="button" data-av="${f.kind === "animal" ? "animals" : "passport"}" data-id="${esc(f.id || "")}">
    ${questArt(f.kind === "animal" ? f.id : f.kind, f.id)}<b>${esc(f.name)}</b>
    <small>${date(f.at)}${f.reward ? ` · <span>+${drops(f.reward)}</span>` : ""}</small></button>`).join("");
  const log = moments.map(m => `<li><time>${Number.isFinite(m.at) ? momentTime.format(m.at * 1000) : ""}</time>
    <div><small>${esc(m.title)}</small><b>${esc(m.name)}</b></div>
    ${m.amount ? `<span>+${drops(m.amount)}</span>` : ""}
    ${m.kind === "skill" || m.kind === "rank" ? button("athlete", "Aptitudes") :
      m.kind === "meeting" ? button("people", names.people) : ""}</li>`).join("");
  return (recent ? `<h3>Dernières découvertes</h3><div class="av-finds">${recent}</div>` : "") +
    (log ? `<h3>Temps forts de la sortie</h3><ol class="av-moments">${log}</ol>` : "");
}

function outings(s, selection) {
  const names = new Map((s.places || []).filter(p => p.name).map(p => [p.id, p.name]));
  // The clocks differ. Only link one-to-one matches. Keep original GPS indices.
  const key = (d, up, r) => JSON.stringify([d, up, !!r.assisted, !!r.died]);
  const history = s.history || [];
  const entries = history.map(report => ({ report }));
  const matches = new Map();
  for (const entry of entries) {
    const r = entry.report;
    const k = key(r.distanceM, r.ascentM, r);
    matches.set(k, matches.has(k) ? null : entry);
  }
  const tracks = s.tracks || [];
  const keys = tracks.map(t => key(t.distance_m, t.ascent_m, t));
  const unique = new Map();
  keys.forEach((key, index) => {
    if (!tracks[index].internal) unique.set(key, unique.has(key) ? null : index);
  });
  const unmatched = [];
  tracks.forEach((track, i) => {
    if (track.internal) return;
    const k = keys[i];
    const entry = matches.get(k);
    if (entry && unique.get(k) === i) Object.assign(entry, { track, i });
    else unmatched.push({ track, i });
  });
  const manual = (s.recordings || []).slice().reverse().map(recording => ({ recording }));
  const list = [...manual, ...entries.reverse(), ...unmatched.reverse()];
  const legacyStart = manual.length + history.length;
  const selected = list[selection] ? Number(selection) : 0;
  const cards = list.map(({ report: r, track: t, recording }, index) => {
    if (recording) return `<button data-av="entry" data-id="${index}" aria-pressed="${index === selected}">
      <small>${date(recording.at)}</small><b>Sortie · ${esc(recording.end)}</b>
      <span>${activitySummary(recording)}</span></button>`;
    const stops = Object.entries(t?.arrivals || {}).sort((a,b) => a[1] - b[1])
      .map(([id]) => names.get(id)).filter(Boolean);
    const route = [names.get(t?.start), ...stops].filter((v,i,a) => v && v !== a[i-1]);
    const title = route.length > 3 ? [route[0], "…", route.at(-1)] : route;
    const duration = r?.elapsedS ?? t?.points?.at(-1)?.[2];
    const label = title.join(" → ") || r?.cause || (r ? "Bilan" : "Trace GPS");
    const result = r || t;
    return `<button data-av="entry" data-id="${index}" aria-pressed="${index === selected}">
      <small>${date(r?.at ?? t?.end_s ?? 0)}${result.died ? " · Décès" : result.assisted ? " · Secours" : ""}</small>
      <b>${esc(label)}</b><span>${metres(r?.distanceM ?? t?.distance_m)} · D+ ${num(r?.ascentM ?? t?.ascent_m)} m${duration ? " · " + clock(duration) : ""}</span></button>`;
  });
  const { report: r, track: t, i, recording } = list[selected] || {};
  // A rescue closes the activity and the recovery report at the same instant.
  const linked = recording?.end === "Secours" && Number.isFinite(recording.at)
    ? entries.filter(({ report }) => report.at === recording.at && (report.assisted || report.died)) : [];
  const j = s.journey || {};
  const current = s.status?.recording;
  return `<section class="av-outings">
    <div class="av-current"><small data-trip-label>${activityLabel(current)}</small>
    <b data-trip>${current ? activitySummary(current) : ""}</b>
    <span data-earned>${drops(j.earned || 0)}</span>
    ${current ? main("finish-outing", "Terminer et voir le bilan") : ""}
    ${s.track?.points?.length > 1 ? mapLink(s, "live") : ""}</div>
    <div data-highlights>${journalHighlights(j, s.moments)}</div>
    ${climbingHistory(s.climbs)}
    ${list.length ? `<div class="av-history"><div class="av-entries">
      ${cards.slice(0, manual.length).join("")}
      ${manual.length && history.length ? "<h3>Bilans de récupération</h3>" : ""}
      ${cards.slice(manual.length, legacyStart).join("")}
      ${unmatched.length ? "<h3>Traces GPS</h3>" + cards.slice(legacyStart).join("") : ""}
    </div><article class="av-log-detail" tabindex="-1">
      ${recording ? `<small>Profil · ${date(recording.at)}</small>
        <svg viewBox="0 0 200 34" aria-label="Profil"><polyline fill="none" stroke="currentColor" points="${activityProfile(recording.profile)}"/></svg>`
        : `<small>${r ? "Bilan" : "Trace GPS"} · ${date(r?.at ?? t?.end_s ?? 0)}</small>`}
      ${t ? actions(mapLink(s, String(i)), replay(s, t, String(i))) : ""}
      ${recording ? xpGains(recording.xp) : ""}
      ${linked.length === 1 ? actions(button("entry", "Voir le bilan de secours", String(list.indexOf(linked[0])))) : ""}
      ${r ? reportDetails(r, j, selected === manual.length) : ""}
    </article></div>` : note("Tes sorties terminées apparaîtront ici.")}
    ${history.length ? metric(head("Secours", j.rescues), head("Sans secours", j.completed), head("Record", metres(j.longestM))) : ""}
    </section>`;
}

export function searchPlaces(s, value) {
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
            : actions(s.status?.room && x.visited && s.journey?.pin !== x.id ? button("pin", s.journey?.pin ? "Remplacer l’objectif" : "Démarrer l’expédition", x.id) : "",
                x.visited ? button("gps", s.status?.room ? "Sortir et y aller" : "Y aller", x.id) : "", directions(s, x.id), button("share", "Montrer ce lieu", x.id))) +
          "</article>",
      )
      .join("") || note("Aucun repère identifié sous ce nom.")
  );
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
function closestRank(skills = []) {
  return skills.filter(skill => skill.next > skill.value)
    .sort((a, b) => b.value / b.next - a.value / a.next)[0];
}

function nextRank(skills) {
  const next = closestRank(skills);
  return (next ? `<div class="av-skill">${row(next.name + " · Rang " + (next.rank + 1), num(next.value, 1) + " / " + num(next.next) + " " + next.unit)}
          <progress aria-label="Prochain rang" max="${next.next}" value="${next.value}"></progress></div>` : "");
}

function training(t, skills = []) {
  const p = t.progress;
  if (!p) return "";
  const changes = skills.filter(a => p.after[a.key] > p.before[a.key]);
  const aerobic = p.vo2After > p.vo2Before;
  if (!changes.length && !aerobic) return "";
  return `<section class="av-training"><h3>Progrès au réveil</h3>
    ${aerobic ? row("VO₂ max", num(p.vo2Before, 1) + " → " + num(p.vo2After, 1) + " ml/kg/min") : ""}
    ${changes.map(a => row(a.name, "Rang " + p.before[a.key] + " → " + p.after[a.key]) +
      "<small>" + esc(a.detail) + "</small>").join("")}
  </section>`;
}

function returnWarning(s) {
  const target = trackedExpedition(s);
  const bonus = s.journey.pendingReturn;
  return (bonus ? note("Secours ou décès · prime de retour annulée (" + drops(bonus) + ").") : "") +
    (target ? note("Secours ou décès · fin de l’expédition vers " + target + ".") : "") +
    (s.status?.traverse ? note("La traversée pourra continuer hors classement.") : "");
}

function xpGains(xp) {
  if (!xp) return "";
  const names = { trail: "Trail", trek: "Trek", climbing: "Escalade", alpinism: "Alpinisme" };
  const earned = Object.keys(names).filter(k => xp[k] > 0);
  return earned.length ? "<h3>Expérience gagnée</h3>" +
    earned.map(k => row(names[k], "+" + num(xp[k]) + " XP")).join("") : "";
}

function conditioning(items) {
  if (!items?.length) return "";
  return "<h3>Condition physique</h3>" +
    note("30 min par jour au maximum. La seconde moitié de chaque jauge réduit la fatigue. Après 3 jours sans pratique, la forme baisse et les niveaux restent acquis.") +
    items.map(({ name, value, max }) => {
      const hint = name === "Force" ? "Pente dès 10 % ou paroi" : name === "Acclimatation" ? "Dès 2 300 m" : "Marche, course ou paroi";
      return `<div class="av-skill">${row(name, value > max / 2 ? "Bonus actif" : "En préparation")}
        <progress aria-label="${esc(name)}" max="${max}" value="${value}"></progress>
        <small>${hint}</small></div>`;
    }).join("");
}

function experience(disciplines, compact = false, skills = []) {
  if (!disciplines?.length) return "";
  return "<h3>Expérience</h3>" + disciplines.map(d => {
    const title = row(d.name, d.grade + " · Niv. " + d.level);
    if (compact) return title;
    const attached = skills.filter(a => d.specialties?.includes(a.key));
    const specializations = attached.length ? `<details><summary>Spécialisations · ${attached.length}</summary>${skillRows(attached)}</details>` : "";
    const history = d.historical ? " · dont " + num(d.historical) + " XP estimés sur tes anciennes sorties" : "";
    const max = d.next == null ? 1 : d.next - d.start;
    const value = d.next == null ? 1 : d.xp - d.start;
    const hint = d.next == null ? "Niveau maximum" : "Encore " + num(d.next - d.xp) + " XP";
    const techniques = d.techniques || [];
    const count = techniques.filter(t => t.level <= d.level).length;
    const list = techniques.length ? `<details><summary>Techniques · ${count} / ${techniques.length}</summary>
      ${techniques.map(t => row(t.name, t.level <= d.level ? "Acquise" : "Niv. " + t.level)
        + `<small>${esc(t.incident)} · arrêt de ${num(t.stop)} s</small>`).join("")}</details>` : "";
    return `<div class="av-skill">${title}
      <progress aria-label="${esc(d.name)} · ${hint}" max="${max}" value="${value}"></progress>
      <small>${num(d.xp)} XP · ${hint}${history}</small>${specializations}${list}</div>`;
  }).join("");
}

function returnPlan(t, interruptedObjective) {
  const tip = returnAdvice(t);
  if (!tip) return "";
  const [message, page, label] = tip;
  const cause = t.died || t.assisted ? t.cause : "Dernier imprévu · " + t.incidents.at(-1).title;
  return (cause ? row("Motif", cause) : "") +
    (interruptedObjective ? row("Expédition interrompue", interruptedObjective) : "") +
    "<h3>Avant de repartir</h3>" + note(message) +
    actions(button(page, label), interruptedObjective ? button("board", "Choisir une expédition") : "");
}

function reportDetails(t, j, latest, interruptedObjective) {
  return returnPlan(t, interruptedObjective) + xpGains(t.xp) + training(t, j.skills) +
    (latest ? nextRank(j.skills) : "") +
    (t.returnPaid ? row("Retour autonome · inclus dans les gains", "+" + drops(t.returnPaid)) : "") +
    (t.returnLost ? row("Prime de retour annulée", drops(t.returnLost)) : "") +
    row("Effort", clock(t.elapsedS || 0) + " · D+ " + num(t.ascentM) + " m") +
    row("Gagné", drops(t.earned)) +
    row(t.died ? "Gouttes perdues" : "Secours", drops(t.fee)) +
    row("Charge portée", num(t.carriedKg, 2) + " kg") +
    row("Déficit hydrique", num(t.waterDeficitL, 2) + " L") +
    row("Glycogène", num(t.glycogenG) + " g") +
    fatigueRows(t.fatigue) +
    (t.camp ? sleepDetails(t.camp, false) : "") +
    (t.incidents || [])
      .map((ev) => row(clock(ev.at) + " · " + ev.title, ev.choice + (ev.duration ? " · " + clock(ev.duration) : "")) + (ev.reason ? note(ev.reason) : ""))
      .join("");
}

function report(s) {
  const j = s.journey;
  const last = s.history.at(-1);
  return (
    (j.last?.died ? note("Décès · retour au refuge. Solde remis à zéro et contenants vidés. Matériel et découvertes conservés.") : "") +
    metric(head("Secours", j.rescues), head("Sans secours", j.completed), head("Record", metres(j.longestM))) +
    (last
      ? "<h3>" + date(last.at) + " · " + esc(last.died ? "Décès" : last.assisted ? "Secours" : last.cause || "Sortie") + " · " + metres(last.distanceM) + "</h3>" +
        reportDetails(last, j, true, s.interruptedObjective)
      : note("Ton premier bilan apparaîtra après une nuit complète ou un secours.")) +
    actions(button("outings", names.outings), button("athlete", "Ma progression"))
  );
}
export function milestones(j) {
  const goals = nextGoals(j);
  if (!goals.length) return "";
  return `<section class="av-skill"><h3>Prochains objectifs</h3>${goals.map(g =>
    row((g.badge ? "Palier · " : "Succès · ") + g.title, "Encore " + (g.axis ? num(g.remaining) + " m D+" : metres(g.remaining))) +
    `<progress aria-label="${esc(g.title)}" value="${g.value}" max="${g.limit}"></progress>` +
    (g.badge ? `<small>Prochain succès · ${esc(g.badge)}</small>` : "")).join("")}
    <small>Seuls les succès comptent pour le statut.</small></section>`;
}

function guideCard(j, link = false) {
  if (!j.guideTarget) return "";
  const tag = link ? "button" : "section";
  const count = j.guideCount;
  const left = j.guideTarget - count;
  const next = j.level?.next;
  const heading = j.level ? "Parcours · Niv. " + j.level.number + " · " + j.level.title : "Parcours";
  return `<${tag} class="av-guide" ${link ? 'type="button" data-av="feats"' : ""}>
    <strong>${esc(heading)}${link ? " ›" : ""}</strong>
    <b>${j.guide ? "∞" : count + " / " + j.guideTarget}</b>
    ${next ? `<small>Prochain statut · ${esc(next[1])} dans ${next[0] - count} succès</small>` : ""}
    ${j.guide ? "" : `<progress aria-label="Progression vers le parrainage" value="${count}" max="${j.guideTarget}"></progress>`}
    <small>${j.guide ? "Sponsorisé · Gouttes illimitées · Achats, nuitées et secours offerts" :
      `Encore ${left} succès pour obtenir les gouttes illimitées du Hérisson`}</small>
    ${link ? nextGoals(j).map(g => `<small data-milestone="${g.axis}">${esc(g.title)} · encore ${g.axis ? num(g.remaining) + " m D+" : metres(g.remaining)}</small>`).join("") : ""}
    ${j.autonomousReturns ? `<small>Retours autonomes après sommet · ${num(j.autonomousReturns)}</small>` : ""}
    ${j.pendingReturn ? `<small>+${drops(j.pendingReturn)} en franchissant la porte d’un refuge sans secours</small>` : ""}
  </${tag}>`;
}

function progression(j) {
  const skills = [...(j.skills || []), ...(j.mountainSkills || [])];
  const attached = new Set((j.disciplines || []).flatMap(d => d.specialties || []));
  const other = rows => (rows || []).filter(a => !attached.has(a.key));
  const mountain = other(j.mountainSkills);
  return experience(j.disciplines, false, skills) +
    note("Les spécialisations progressent avec ta pratique. Les rangs en paroi et sur glacier sont actifs immédiatement, les autres après une nuit complète.") +
    skillRows(other(j.skills)) +
    (mountain.length ? "<h3>En paroi et sur glacier</h3>" + note("Sur glacier, 8 m de marche valent 1 à 4 m de pratique selon la pente.") + skillRows(mountain) : "") +
    conditioning(j.conditioning);
}

function skillRows(skills) {
  return skills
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
  .join("");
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
        guideCard(j, true) +
        progression(j) +
        "<h3>Fatigues actuelles</h3>" +
        fatigueRows(s.fatigue)
      );
    case "report":
      return report(s);
    case "map":
      return '<section class="av-map-entry">' + actions(mapLink(s), button("autonomy", names.autonomy), button("passages", names.passages)) +
        '<input type="search" class="av-search" placeholder="Rechercher un lieu" aria-label="Rechercher un lieu"><div class="av-results"></div>' +
        "</section>";
    case "flights":
      return renderFlightLog(s);
    case "outings":
      return chapter("outings", outings(s, gear.entry));
    case "collections":
      return chapter("collections", gallery(s));
    case "refuge":
    case "kitchen":
    case "bench":
    case "dorm":
      return refuge(view, s, gear);
    case "autonomy":
      return itinerary(s);
    case "gestures":
      return restActions(s, true);
    case "pack":
    case "shop":
      return inventory(s, view, gear);
    case "summit":
      return summitGoal(s, true);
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
        note(`Garde l’animal en vue depuis le sol. La première observation rapporte ${drops(j.rewards.animal)}.`) +
        note("Cherche la marmotte dans les pelouses rocheuses et l’isard dans les éboulis.") +
        j.animals.map(a => `<div class="av-find av-species">${questArt(a.id)}
          <div><b>${esc(a.name)}</b><small>${date(a.at)}</small></div></div>`).join("") +
        actions(mapLink(s))
      );
    case "rewards": {
      const finds = [...j.stamps, ...j.animals.map(a => ({ ...a, rarity: "Faune" }))]
        .sort((a, b) => b.at - a.at);
      const pending = j.skills.filter(skill => skill.rank > skill.active);
      return row("Gains de l’étape", drops(j.earned)) +
        note("3 gouttes par km et 5 par 100 m de montée. Revenir un autre jour rapporte 20 % de la prime de base, une fois par lieu et par jour.") +
        nextRank(j.skills) +
        (j.pendingReturn ? row("Prime en attente · retour sans secours", drops(j.pendingReturn)) : "") +
        (pending.length ? "<h3>Au prochain réveil</h3>" +
        pending.map(skill => row(skill.name, "Rang " + skill.rank)).join("") : "") +
        "<h3>Découvertes</h3>" +
        (finds.length ? finds.map(f => `<div class="av-find"><div><b>${esc(f.name)}</b>
          <small>${esc(f.rarity)} · ${date(f.at)}</small></div>
          <strong>${f.reward ? "+" + drops(f.reward) : "✓"}</strong></div>`).join("")
          : note("Explore un lieu ou observe un animal pour obtenir ta première récompense.")) +
        actions(button("athlete", "Mes aptitudes"));
    }
    case "feats":
      return exploits(s, gear);
    case "rescue":
      if (s.status?.distress) {
        const { cause, remaining } = s.status.distress;
        return (
          '<h3 class="av-emergency">Détresse · ' + esc(cause) +
          '<strong class="av-distress" role="timer">' + clock(Math.ceil(remaining)) + '</strong></h3>' +
          (s.status.incident?.fallReason ? note(s.status.incident.fallReason) : "") +
          row("Retour", j.destination.name) +
          returnWarning(s) +
          row("Évacuation en hélicoptère", drops(j.rescueCost)) +
          note("Les secours du jeu te ramènent au refuge. Tu gardes ton eau et tu peux repartir immédiatement.") +
          actions(main("call", "Appeler les secours"), button("sos-pause", "Pause")) +
          note("Sans appel avant la fin du décompte, ton personnage meurt. Tu reviens au refuge avec zéro goutte et les contenants vides. Tu gardes ton matériel et tes découvertes.")
        );
      }
      return (
        "<h3>Appeler les secours du jeu ?</h3>" +
        row("Retour", j.destination.name) +
        row("Gains de cette étape", drops(j.earned)) +
        returnWarning(s) +
        row("Retour volontaire", drops(j.rescueCost)) +
        note(
          (s.status?.recording ? "Les secours interrompent ta sortie. " : "") + "Tu conserves tes affaires et tes découvertes. Tu peux repartir immédiatement.",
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
        (i.fallReason ? note(i.fallReason) : "") +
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
        ) +
        (s.tutorial?.tips ? note(advice.incident[1]) : "")
      );
    }
    case "guide":
      return chapter("guide", fieldGuide(s.tutorial, s.here?.guarded));
    case "character":
      return character(s);
    default:
      return chapter("book", objectives(s));
  }
}

function gallery({ journey: j, records = {} }) {
  const count = j.achievements?.length || 0;
  const total = new Set([...(j.achievements || []), ...(j.badgeGroups || []).flatMap(([, titles]) => titles)]).size;
  const tile = (key, image, value, max, label) => `<button data-av="${key}">
    <svg aria-hidden="true" preserveAspectRatio="xMidYMid slice" viewBox="0 0 80 68"><use href="assets/refuge-quests.svg#${image}"/></svg>
    <span><b>${names[key]}</b><small>${num(value)}${max ? " / " + num(max) : ""} ${label}</small>
    ${max ? `<progress aria-label="${names[key]}" max="${max}" value="${value}"></progress>` : ""}</span>
    </button>`;
  const times = records.attempts?.length || 0;
  return `<div class="av-gallery">
    ${tile("passport", "refuge", records.visited ?? j.stamps?.length, records.total, "lieux")}
    ${tile("feats", "dplus1500", count, total, "exploits")}
    ${tile("animals", "isard", j.animals?.length, 7, "espèces")}
    ${tile("records", "sommet", times, null, times > 1 ? "chronos" : "chrono")}
  </div>`;
}

function exploits({ journey: j, pack, here }, { completed, section }) {
  const earned = new Set(j.achievements);
  const groups = j.badgeGroups || [];
  const remaining = groups.flatMap(([, titles]) => titles).filter(title => !earned.has(title)).length;
  const done = !remaining || (!!completed && earned.size > 0);
  const rewards = new Map();
  for (const item of pack?.shop || []) {
    if (!item.requirement || item.consumable) continue;
    for (const title of item.requirement.split(" ou ")) {
      if (!rewards.has(title)) rewards.set(title, []);
      rewards.get(title).push(item);
    }
  }
  const feat = title => {
    const items = rewards.get(title) || [];
    const bag = title === "1 km" && items.find(item => item.id === "salomon-adv-skin-5");
    const withdraw = bag && earned.has(title) && here?.guarded && bag.available && bag.unlocked && !bag.owned && !bag.seller && !bag.price && !bag.sponsored;
    const loot = (bag ? [bag, ...items.filter(item => item !== bag)] : items).map(item => {
      const status = item.owned ? "Obtenu" : item.unlocked ? item.seller || "À retirer au refuge"
        : item.verified && earned.has(title) ? "À valider en suivi vérifié" : "Verrouillé";
      return { item, label: esc((item === bag ? "Sac de 5 L · " : "") + item.name + " · " + status) };
    });
    return `<article${bag ? " data-first-km" : ""}><b>${esc(title)}${bag ? " cumulé" : ""}</b>${earned.has(title) ? '<strong aria-label="Accompli">✓</strong>' : ""}
      ${loot.length ? `<div class="av-loot">
        ${loot.map(({ item, label }, index) => `<button data-av="loot" aria-label="${label}" title="${label}"
          aria-pressed="${index === 0}" data-locked="${!item.unlocked && !item.owned}">${art(item)}</button>`).join("")}
        <small aria-live="polite">${loot[0].label}</small>
        ${withdraw ? button("manage", "Retirer au coffre", bag.id, 'data-stock="reserve"') : ""}
      </div>` : ""}</article>`;
  };
  const total = earned.size + remaining;
  const titles = section === "first-km" && earned.has("1 km") ? ["1 km", ...[...earned].filter(t => t !== "1 km")] : [...earned];
  return `<section class="av-achievements">
    <div class="av-achievement-head"><b>${earned.size} / ${total} exploits</b>${button("rewards", "Historique des gains")}</div>
    <progress aria-label="Exploits accomplis" max="${total || 1}" value="${earned.size}"></progress>
    <div class="av-feat-switch">${button("feat-list", "À accomplir · " + remaining, "todo", 'aria-pressed="' + !done + '"' + (!remaining ? " disabled" : ""))}
    ${button("feat-list", "Accomplis · " + earned.size, "done", 'aria-pressed="' + !!done + '"' + (!earned.size ? " disabled" : ""))}</div>
    ${!remaining ? note("Tous les exploits sont accomplis !") : ""}
    ${done ? titles.map(feat).join("") : groups.map(([group, titles]) => {
      const pending = titles.filter(title => !earned.has(title));
      return pending.length ? `<h3>${esc(group)}</h3>${pending.map(feat).join("")}` : "";
    }).join("")}
  </section>`;
}

function character({ avatar, journey: j, pack, here }) {
  const next = j.level?.next;
  const active = [...(j.skills || []), ...(j.mountainSkills || [])]
    .filter(skill => skill.active > 0).sort((a,b) => b.active - a.active).slice(0, 3);
  const rank = j.level ? "Parcours · Niv. " + j.level.number + " · " + j.level.title : "Personnage";
  const progress = next ? `<progress aria-label="Progression vers ${esc(next[1])}" max="${next[0]}" value="${j.guideCount}"></progress>
    <small>Prochain statut · ${esc(next[1])} · ${num(j.guideCount)} / ${num(next[0])} succès</small>` : "";
  return `<div class="av-character">
    <div class="av-identity"><small>${esc(rank)}</small><h3>${esc(avatar.name)}</h3>${progress}</div>
    ${fieldCharacter((pack.items || []).filter(i => i.qty), pack.handsFree ?? 2)}
    <div class="av-character-info">
      ${metric(head("Eau", num(pack.waterMl) + " ml"), head("Charge", num(pack.massG) + " g"))}
      ${main("pack", here?.guarded ? "Équipement" : "Mon sac")}
      ${experience(j.disciplines, true)}
      ${active.length ? "<h3>Spécialisations actives</h3>" + active.map(skill => row(skill.name, "Rang " + skill.active)).join("") : ""}
      ${menu(["athlete", "feats", "people"])}
      ${pack.zoom ? actions(button("sight", "Jumelles ×" + pack.zoom)) : ""}
    </div></div>`;
}

export const chapters = { book: "Objectifs", outings: "Journal", collections: "Collections", guide: "Guide" };

function chapter(current, body) {
  return `<nav class="av-pages" aria-label="Carnet">${Object.entries(chapters).map(([id, title]) =>
    button(id, title, "", current === id ? 'aria-current="page"' : "")).join("")}</nav>
    <div class="av-page">${body}</div>`;
}

export function adviceCard(s, live) {
  const suggestion = fieldAdvice(live, s);
  if (!suggestion) return "";
  return `<strong>${esc(suggestion.title)}</strong>${note(suggestion.detail)}${actions(...suggestion.actions.map(
    ([id, label]) => button("field-action", label, id)))}`;
}

// A suggestion is never pinned automatically. The field and Carnet use the same
// completed badges and live outing, without guessing which routes are passable.
export function suggestChallenge(s, status = s?.status) {
  const j = s?.journey;
  if (!status || !j?.achievements?.includes("Premier refuge") || j.pin || j.pendingReturn ||
      status.quest || status.goal || status.traverse || status.rest || status.camp || status.incident ||
      status.distress || status.waiting || (s.ambition && !s.ambition.done)) return null;
  const earned = title => j.achievements.includes(title);
  if (!earned("1 km")) return {
    id: "km", art: "refuge", name: "1 km cumulé", hint: "Marche à ton rythme pour débloquer le sac de 5 L.",
    action: ["feats", "Voir les exploits"],
  };
  const quests = challenges(s);
  const climb = quests.find(q => q.id === "dplus1500");
  if (climb && status.climbed >= 1000 && status.climbed < 1500 && status.light >= 0.55) return {
    ...climb, hint: "Avant la nuit · Vérifie tes réserves et le temps de retour.",
    action: status.room ? ["pin", "Démarrer", climb.id] : ["pack", "Vérifier mon sac"],
  };
  if (!s.ambition && earned("3 km") && earned("500 m D+") && !earned("Premier sommet")) return {
    id: "sommet", name: "Premier sommet", hint: "Tu as cumulé 3 km et 500 m de D+. Compare les sommets et les équipements requis.",
    action: ["summit", "Choisir mon sommet"],
  };
  const isard = quests.find(q => q.id === "isard");
  if (isard) return {
    ...isard, hint: "Cherche l’isard dans les éboulis et garde-le en vue depuis le sol.",
    action: status.room ? ["pin", "Démarrer", isard.id] : ["animals", "Consulter la faune"],
  };
  const skill = closestRank(j.skills?.filter(a =>
    a.value > 0 && a.rank === a.active && (a.unit === "m" || a.unit === "km")));
  if (!skill) return null;
  return {
    id: "skill", art: "dplus1500", name: skill.name + " · rang " + (skill.rank + 1),
    hint: "Prochain seuil à " + num(skill.next) + " " + skill.unit + " cumulés. Le rang s’active après un sommeil complet.",
    action: ["athlete", names.athlete],
  };
}

function objectives(s) {
  const { journey: j, status } = s;
  const quests = challenges(s);
  const site = status.objective;
  const target = quests.find(q => q.id === j.pin) || (!site?.id || site.id === j.pin ? site : null);
  const climbed = status.climbed ?? s.ascent ?? 0;
  const ascent = `<progress data-ascent aria-label="Dénivelé avant la nuit" max="1500" value="${climbed}"></progress>
    <small data-ascent-left>Encore ${num(Math.max(0, 1500 - climbed))} m D+</small>`;
  const mainGoal = !!(j.pin && target);
  const primarySummit = !mainGoal && s.ambition && !s.ambition.done;
  const choice = suggestChallenge(s);
  const suggestion = choice ? `<div class="av-target av-suggestion">${questArt(choice.art || choice.id)}
    <div><small>Défi suggéré</small><h3>${esc(choice.name)}</h3>
    <span>${esc(choice.hint)}${choice.prize ? " · " + drops(choice.prize) : ""}</span>
    ${choice.id === "dplus1500" ? ascent : ""}${button(...choice.action)}</div></div>` : "";
  const secondary = quests.filter(q => q.id !== j.pin && q.id !== choice?.id);
  const intro = !mainGoal && !primarySummit && status.goal
    ? `<div class="av-target">${questArt("refuge")}<div><small>Quête principale</small><h3>Premier refuge</h3></div></div>` : "";
  const summit = `<div class="av-target">${questArt("sommet")}<div><small>${primarySummit ? "Quête principale" : "Mon sommet"}</small>
    ${summitGoal(s) || button("summit", "Choisir mon sommet")}</div></div>`;
  const objective = mainGoal ? `<div class="av-target">${questArt(target.kind || target.id)}
    <div><small>Quête principale</small><h3>${esc(target.name)}</h3>
    ${target.distance != null ? `<span data-target-distance>${metres(target.distance)} à vol d’oiseau</span>` : esc(target.goal || "")}
    ${target.prize && target.goal ? " · " + drops(target.prize) : ""}
    ${target.id === "dplus1500" ? ascent : ""}</div></div>` : "";
  return `<div class="av-log-grid"><section>
    <div class="av-route-advice"></div>
    ${objective || (primarySummit ? summit : intro) || suggestion}
    ${j.pendingReturn ? note("Retour au refuge sans secours · +" + drops(j.pendingReturn)) : ""}
    <div class="av-mission">${journalMission(status, {}, j.pin)}</div>
    ${j.pin ? actions(status.gps !== false && j.pin.includes(":") ? main("route", "Calculer le trajet", j.pin) : "", button("pin", "Abandonner l’expédition")) : ""}
    ${status.room && s.here?.guarded ? actions(main("board", "Tableau des expéditions")) : ""}
    ${s.here && !s.here.guarded ? button("dorm", "Dormir gratuitement dans l’abri") : ""}
    ${primarySummit || choice?.id === "sommet" ? "" : !s.ambition && (intro || mainGoal || choice) ? actions(button("summit", "Choisir mon sommet")) : summit}
    <h3>Marche et vol</h3>
    ${note("Au coffre du refuge, récupère le casque après ton premier col, puis la voile et le sac de 20 L après ton premier sommet.")}
    ${actions(button("paraglider", "Parapente · Vérifier le décollage"), button("flights", names.flights))}
    </section><section>${secondary.length || !choice ? "<h3>Défis secondaires</h3>" : ""}
    ${secondary.map(q => `<div class="av-challenge">${questArt(q.id)}<div>
      <b>${esc(q.name)}</b><span>${esc(q.goal)}${q.prize ? " · " + drops(q.prize) : ""}</span>
      ${q.id === "dplus1500" ? ascent : ""}
      </div>${status.room ? button("pin", "Démarrer", q.id) : ""}</div>`).join("") || (choice ? "" : note(j.pin ? "Aucun autre défi" : "Défis terminés"))}
    <div data-goals>${milestones(j)}</div></section></div>`;
}

export function journalMission(status, live = {}, pin = "") {
  if (status.incident) return main("incident", "Décision en attente");
  if (status.rest) return note("Repos · " + clock(Math.ceil(status.rest.remaining)));
  if (status.room) return "";
  if (status.door?.ready && !status.busy) return main("journal-door", "Entrer au refuge");
  if (live.walkRemaining != null)
    return '<small>' + (live.walkPaused || live.paused ? "En pause" : "En route") + '</small><b>' +
      esc(live.walkName || "Destination") + " · " + metres(live.walkRemaining) + "</b>" +
      (live.walkTotal > 0 && !live.suspendedWalk ? `<progress aria-label="Trajet en cours" value="${Math.max(0, live.walkTotal - live.walkRemaining)}" max="${live.walkTotal}"></progress>` : "");
  if (status.door) return main("journal-door", "Rejoindre la porte");
  if (status.goal) return main("start", "Rejoindre " + (status.goal.name || "le premier refuge"));
  return status.objective || pin ? "" : note("Exploration libre");
}

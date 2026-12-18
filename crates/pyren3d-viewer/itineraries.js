// Place identifiers survive changes in the order of the trail graph and route estimates.
export const types = { boucle: "Boucle", "aller-retour": "Aller-retour", "aller-simple": "Aller simple" };
const slug = (id) => id.replace(/[:/]/g, "-");
const place = (id) => id.replace("-", ":").replace("-", "/");
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
export const escape = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export function routeSelection(id, featured) {
  const loop = featured.find((r) => r.id === id);
  if (loop) return { start: loop.start, dest: loop.dest, kind: "boucle" };
  const [start, dest, kind, extra] = id.split("--");
  if (!start || !dest || !Object.hasOwn(types, kind) || extra !== undefined) return null;
  return { start: place(start), destId: place(dest), kind };
}

export function catalogueEntries(groups) {
  // Alternate starting points so the first pages aren't all from a single refuge.
  const rows = [];
  const shapes = Object.keys(types);
  groups.forEach(([start, from, entries], i) => {
    const first = entries.findIndex((entry) => entry[2] === shapes[i % shapes.length]);
    entries.forEach(([destId, dest, kind, m, up, grade], index) => {
      const row = index === first ? 0 : index < first ? index + 1 : index;
      (rows[row] ??= []).push({
        id: [slug(start), slug(destId), kind].join("--"),
        start, from, destId, dest, kind, m, up, grade,
        search: fold(dest + " " + from),
      });
    });
  });
  return rows.flat();
}

export function selectEntries(entries, { start, kind, query }, featured = []) {
  if (!start && !kind && !query.trim()) {
    return entries.filter((r) => r.kind !== "boucle" ||
      !featured.some((card) => card.start === r.start && card.dest === r.dest));
  }
  const words = fold(query).split(/\s+/);
  return entries.filter((r) => (!start || r.start === start) && (!kind || r.kind === kind) &&
    words.every((word) => r.search.includes(word)));
}

let pending;
export function catalogue() {
  return pending ??= fetch("assets/itineraries.json")
    .then((response) => response.json())
    .then(catalogueEntries)
    .catch((error) => {
      pending = null;
      throw error;
    });
}

export const icon = (name) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${name}"/></svg>`;
export const distance = (m) => (m / 1000).toFixed(1).replace(".", ",") + " km";
export const climb = (m) => Math.round(m).toLocaleString("fr-FR") + " m D+";

const pageSize = 24;
export function showCatalogue(root, entries, state, prefix = "#course/", featured = []) {
  const starts = new Map(entries.map((r) => [r.start, r.from]));
  const options = (values) => [...values].map(([value, name]) =>
    `<option value="${escape(value)}">${escape(name)}</option>`).join("");
  root.innerHTML = `<div class="hm-filters">
      <h2>Parcours <span aria-live="polite"></span></h2>
      <input type="search" aria-label="Rechercher un parcours" placeholder="Rechercher un lieu…">
      <select aria-label="Point de départ"><option value="">Tous les départs</option>${options(starts)}</select>
      <select aria-label="Type de trajet"><option value="">Tous les types</option>${options(Object.entries(types))}</select>
    </div>
    <div class="hm-results"></div>
    <div class="hm-pages">
      <button aria-label="Page précédente">${icon("arrow-left")}</button>
      <span></span>
      <button aria-label="Page suivante">${icon("arrow-right")}</button>
    </div>`;
  const [query, start, kind] = root.querySelectorAll("input,select");
  const results = root.querySelector(".hm-results");
  const pages = root.querySelector(".hm-pages");
  const [prev, next] = pages.querySelectorAll("button");
  query.value = state.query;
  start.value = state.start;
  kind.value = state.kind;
  function paint() {
    const matches = selectEntries(entries, state, featured);
    const total = Math.ceil(matches.length / pageSize);
    const offset = state.page * pageSize;
    root.querySelector("h2 span").textContent = matches.length.toLocaleString("fr-FR");
    results.innerHTML = matches.slice(offset, offset + pageSize).map((r) =>
      `<a href="${prefix}${escape(r.id)}">
        <span class="hm-place">${icon(r.kind === "boucle" ? "route" : "flag-3")}</span>
        <span><strong>${escape(r.dest)}</strong> <small>${types[r.kind]} · Depuis ${escape(r.from)}</small></span>
        <span class="hm-measures">${distance(r.m)} <small>${climb(r.up)} · ${escape(r.grade)}</small></span>
        ${icon("chevron-right")}
      </a>`).join("") || "<p>Aucun parcours trouvé. Essaie un autre lieu ou élargis les filtres.</p>";
    pages.hidden = total < 2;
    pages.querySelector("span").textContent = `${state.page + 1} / ${total}`;
    prev.disabled = state.page === 0;
    next.disabled = state.page + 1 >= total;
  }
  query.oninput = start.onchange = kind.onchange = () => {
    Object.assign(state, { query: query.value, start: start.value, kind: kind.value, page: 0 });
    paint();
  };
  function turn(delta) {
    state.page += delta;
    paint();
    root.scrollIntoView({ block: "start" });
    results.querySelector("a").focus({ preventScroll: true });
  }
  prev.onclick = () => turn(-1);
  next.onclick = () => turn(1);
  paint();
}

import {
  actions,
  courses,
  sectorLimit,
  validEfforts,
  conditions,
  scheduleIssue,
  foods,
  genericFoods,
  kitFields,
  quantity,
  kitIssue,
  equipment,
  packed,
  inventory,
  gearKey,
} from "./race-catalog.js";
import { distances } from "./course-map.js";

const km = (m) => (m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 3 }) + " km";
const signed = (n) => (n > 0 ? "+" : "") + n;
const byDistance = (a, b) => a.m - b.m;

const matchesSuggestion = (efforts, parts) =>
  efforts?.length === parts.length && parts.every((s, i) => s.start === efforts[i]?.m);
export function makeTimeline(sectors, plan, course) {
  const saved = plan?.timeline;
  const validPace = (n) => Number.isInteger(n) && n >= 30 && n <= 95;
  const route = Object.keys(courses).find((id) => courses[id] === course);
  const sameRoute =
    (!plan?.kit || !kitIssue(plan.kit)) &&
    validEfforts(saved?.efforts, course) &&
    (saved.route === undefined ? matchesSuggestion(saved.efforts, sectors) : saved.route === route) &&
    !scheduleIssue(saved.events, plan, course);
  const efforts = sameRoute
    ? saved.efforts.map(({ m, pace }) => ({ m, pace }))
    : sectors.map(({ start, grade }) => ({
        m: start,
        pace:
          !saved && validPace(plan?.climb) && validPace(plan.descent)
            ? start < course.summit
              ? plan.climb
              : plan.descent
            : grade > 5
              ? 62
              : 68,
      }));
  return { route, efforts, events: sameRoute ? saved.events.map(({ m, kind }) => ({ m, kind })) : [] };
}

// A drag replaces the selected interval. Keep the efforts on either side,
// including the original pace at the end if the drag cuts across a boundary.
export function drawSector(efforts, course, from, to, replaceSuggested = false) {
  const start = Math.min(from, to),
    end = Math.max(from, to);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start === end || end > course.m)
    return null;
  const cuts = new Set([0, start, end]);
  if (!replaceSuggested) for (const { m } of efforts) if (m < start || m > end) cuts.add(m);
  cuts.delete(course.m);
  const next = [...cuts]
    .sort((a, b) => a - b)
    .map((m) => ({ m, pace: efforts.findLast((e) => e.m <= m).pace }));
  return validEfforts(next, course) ? next : null;
}

export function sectorInfo(efforts, course, defaults, changes, altitude) {
  return efforts.map(({ m: start }, i) => {
    const end = efforts[i + 1]?.m ?? course.m;
    const original = defaults.find((s) => s.start === start && s.end === end);
    if (original) return original;
    const gain = Math.round(altitude(end) - altitude(start));
    const difficulty = changes.reduce(
      (max, [m, grade], index) =>
        m < end && (changes[index + 1]?.[0] ?? course.m) > start ? Math.max(max, grade) : max,
      0,
    );
    return { start, end, gain, grade: Math.round((100 * gain) / (end - start)), difficulty };
  });
}

function profile(points) {
  const d = distances(points);
  const heights = points.map((p) => p[2]);
  const low = Math.min(...heights);
  const span = Math.max(1, Math.max(...heights) - low);
  return heights
    .map((h, i) => ((d[i] * 500) / d.at(-1)).toFixed(1) + "," + (92 - ((h - low) * 80) / span).toFixed(1))
    .join(" ");
}

const shapes = {
  drink: "M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0C19 11 14 6 12 2Z",
  eat: "M9 3h6v4l3 3-2 11H8L6 10l3-3ZM9 7h6M10 14h4",
  bar: "M4 13 14 3l7 7-10 10-7-7ZM8 9l7 7M12 5l7 7",
  puree: "M10 3h4v4l5 4-2 10H7L5 11l5-4ZM10 7h4M9 13h6",
  poles: "M4 21 10 3M7 4l5 2M12 21l6-18M15 4l5 2",
  jacket: "M9 3 3 6l-1 8 4 1 1-4v10h10V11l1 4 4-1-1-8-6-3-3 4ZM12 7v14",
  fleece: "M8 3 3 6v10h4v5h10v-5h4V6l-5-3v5H8ZM7 16h10",
  gloves:
    "M6 13V6a2 2 0 0 1 3 0v5-8a2 2 0 0 1 3 0v8-7a2 2 0 0 1 3 0v7-4a2 2 0 0 1 3 0v8l-3 6H9l-6-8a2 2 0 0 1 3 0Z",
  lamp: "M2 9h5m10 0h5M2 15h5m10 0h5M12 6a6 6 0 1 0 .01 0M12 10a2 2 0 1 0 .01 0",
};
const shape = (kind) => foods[kind]?.icon ?? (kind.startsWith("insulated") ? "jacket" : gearKey(kind));
const symbol = (kind) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${shapes[shape(kind)]}"/></svg>`;
const pinRow = (kind) =>
  ({ drink: 88, eat: 70, bar: 52, puree: 34, poles: 16, jacket: 34, fleece: 52, lamp: 70, gloves: 88 })[
    shape(kind)
  ];

export function mountTimeline(form, race, route, saved, board) {
  const course = courses[route.id];
  let sectors, tabs, bands;
  const plan = makeTimeline(race.sectors, saved, course);
  const { efforts, events } = plan;
  const area = form.querySelector("[data-timeline]");
  const q = (key) => form.querySelector(key);
  const pct = (m) => (100 * m) / course.m + "%";
  const f = form.elements;
  let cursor = 0,
    selected = 0,
    editing;
  const station = q("[data-station]");
  const mobileReview = q("[data-review]");
  let zoom = 1;
  area.innerHTML = `
    <div class="tl-stock" data-stock aria-live="polite"></div>
    <div class="tl-head"><b>Profil de course</b>
      <button type="button" data-zoom="-1" aria-label="Dézoomer" disabled>−</button>
      <span data-scale>×1</span><button type="button" data-zoom="1" aria-label="Zoomer">+</button>
    </div>
    <p data-cut-hint aria-live="polite"></p>
    <div class="tl-scroll"><div class="tl-track">
    <div class="tl-profile">
      <svg viewBox="0 0 500 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="0,100 ${profile(route.points)} 500,100"/>
      </svg>
      <span data-bands></span><span data-range-preview hidden></span>
      <span class="tl-markers"><button type="button" class="tl-aid" data-ravito style="left:${pct(course.aid)}" aria-label="Configurer le ravito">R</button>
      <span data-pins></span></span><span class="tl-needle"></span>
      <input type="range" min="0" max="${course.m - 1}" step="1" value="0" aria-label="Position sur le profil en mètres" data-cursor>
    </div>
    <div data-ranges></div></div></div>
    <input data-pan type="range" min="0" max="1000" hidden value="0" aria-label="Défiler le long du profil">
    <div class="tl-scale"><span>Départ</span><button type="button" data-ravito>R · Ravito à ${km(course.aid)}</button><span>${km(course.m)}</span></div>
    <nav class="tl-pages" aria-label="Préparer ma course">
      <button type="button" data-map-review>Parcours</button>
      <button type="button" data-tab="edit" aria-pressed="true">Stratégie</button>
      <button type="button" data-tab="log" aria-pressed="false">Feuille de route</button>
    </nav>
    <div class="tl-editor">
    <div class="tl-cut-tools">
      <b data-sector-count></b>
      <button type="button" data-undo-cut title="Annuler la dernière modification des secteurs">Annuler</button>
      <button type="button" data-default-cuts>Découpage suggéré</button>
    </div>
    <div class="tl-tabs" role="group" aria-label="Secteurs"></div>
    <div class="tl-focus">
      <b data-bounds></b><small data-grade></small>
      <label class="an-effort">Intensité du secteur <output data-effort></output><input type="range" min="30" max="95" data-intensity></label>
    </div>
    <div class="tl-cut-options">
      <details><summary>Saisir les limites</summary>
      <div class="tl-coordinates"><label>Début (km)<input data-from inputmode="decimal" placeholder="0"></label>
      <label>Fin (km)<input data-to inputmode="decimal" placeholder="${(course.m / 1000).toLocaleString("fr-FR")}"></label>
      <button type="button" data-enter-cut>Créer</button></div></details>
      <button type="button" data-merge></button>
    </div>
    <div class="tl-place"><label>Position en km<input data-distance type="number" step="0.001" min="0" max="${(course.m - 1) / 1000}" inputmode="decimal" value="0" required></label>
      <span data-local></span>
    </div>
    <p class="tl-note">Glisse un repère pour le déplacer ou choisis un kilomètre pour ajouter une action.</p>
    <div class="tl-actions" data-adds></div>
    <div data-moving hidden><strong></strong><div class="tl-actions"><button type="button" data-move>Déplacer ici</button><button type="button" data-cancel>Annuler</button><button type="button" data-remove>Supprimer</button></div></div>
    <p data-feedback aria-live="polite"></p>
    </div>
    <div class="tl-sheet">
    <h3>Feuille de route</h3>
    <div class="tl-log"></div></div>
    <p data-issue role="alert"></p>`;
  const position = q("[data-distance]");
  const slider = q("[data-cursor]");
  const level = q("[data-intensity]");

  const submit = q("[data-strategy] .hm-primary");
  const scroll = q(".tl-scroll"),
    track = q(".tl-track");
  const dist = distances(route.points);
  const tab = (name) => {
    area.classList.toggle("show-log", name === "log");
    for (const b of area.querySelectorAll("[data-tab]"))
      b.setAttribute("aria-pressed", b.dataset.tab === name);
  };
  const history = [];
  function altitude(m) {
    const target = (m / course.m) * dist.at(-1);
    const i = dist.findIndex((d) => d >= target);
    if (i <= 0) return route.points.at(i)[2];
    const a = route.points[i - 1][2],
      b = route.points[i][2];
    return a + ((b - a) * (target - dist[i - 1])) / (dist[i] - dist[i - 1]);
  }
  function renderSectors() {
    sectors = sectorInfo(efforts, course, race.sectors, race.difficultyChanges ?? [], altitude);
    q("[data-bands]").innerHTML = sectors
      .map(
        (s, i) =>
          `<i style="left:${pct(s.start)};width:${pct(s.end - s.start)}"></i>${i ? `<button type="button" class="tl-divider" data-divider="${i}" style="left:${pct(s.start)}" aria-label="Déplacer la limite de secteur à ${km(s.start)}" title="Déplacer la limite · ${km(s.start)}">↔</button>` : ""}`,
      )
      .join("");
    q(".tl-tabs").innerHTML = sectors
      .map((s, i) => `<button type="button" data-sector="${i}">S${i + 1}<strong></strong></button>`)
      .join("");
    tabs = [...area.querySelectorAll("[data-sector]")];
    bands = [...area.querySelectorAll("[data-bands] i")];
    q("[data-undo-cut]").disabled = !history.length;
    q("[data-default-cuts]").disabled = matchesSuggestion(efforts, race.sectors);
    q("[data-sector-count]").textContent = sectors.length + " / " + sectorLimit(course) + " secteurs";
    hint();
  }
  function hint(message) {
    q("[data-cut-hint]").textContent =
      message ||
      (matchesSuggestion(efforts, race.sectors)
        ? "Glisse sur le profil pour remplacer le découpage suggéré."
        : "Glisse pour créer un secteur ou déplace une limite ↔.");
  }
  function applyCuts(next, focus, remember = true) {
    if (remember) {
      history.push({ steps: efforts.map((e) => ({ ...e })), cursor });
      if (history.length > 40) history.shift();
    }
    efforts.splice(0, efforts.length, ...next);
    renderSectors();
    tab("edit");
    seek(focus);
    redraw();
  }
  function createSector(from, to) {
    const start = Math.min(from, to),
      end = Math.max(from, to);
    if (start === end) return hint("Choisis deux distances différentes.");
    const next = drawSector(efforts, course, start, end, matchesSuggestion(efforts, race.sectors));
    if (!next)
      return hint(`Maximum ${sectorLimit(course)} secteurs. Fusionne deux secteurs ou déplace une limite.`);
    applyCuts(next, start);
    hint(`Secteur ${selected + 1} · ${km(start)} à ${km(end)} · ${km(end - start)}`);
  }
  function moveBoundary(i, m) {
    const next = efforts.map((e, j) => (i === j ? { ...e, m } : e));
    if (!validEfforts(next, course)) return hint("La limite doit rester entre les deux secteurs voisins.");
    if (efforts[i].m !== m) applyCuts(next, m);
    else hint();
  }

  function focusMap(active) {
    board.section(active ? { ...sectors[selected], cursor, length: course.m } : null);
  }
  function updatePace() {
    const pace = efforts[selected].pace;
    tabs[selected].querySelector("strong").textContent = pace + " %";
    q("[data-effort]").textContent = pace + " %";
    const line = q(`[data-pace-label="${selected}"]`);
    if (line) line.textContent = pace + " %";
  }
  const pan = q("[data-pan]");
  pan.oninput = () => {
    scroll.scrollLeft = (+pan.value / 1000) * (track.clientWidth - scroll.clientWidth);
  };
  scroll.onscroll = () => {
    if (zoom > 1) pan.value = (1000 * scroll.scrollLeft) / (track.clientWidth - scroll.clientWidth);
  };
  function center() {
    scroll.scrollLeft = (cursor / course.m) * track.clientWidth - scroll.clientWidth / 2;
  }
  function seek(m, typing = false) {
    hint();
    cursor = Math.max(0, Math.min(course.m - 1, Math.round(m)));
    selected = sectors.findIndex((s) => s.end > cursor);
    const s = sectors[selected];
    q("[data-merge]").textContent = selected ? "Fusionner avec S" + selected : "Fusionner avec S2";
    q("[data-merge]").hidden = sectors.length < 2;
    slider.value = cursor;
    slider.setAttribute("aria-valuetext", km(cursor));
    if (!typing) position.value = cursor / 1000;
    q(".tl-needle").style.left = pct(cursor);
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-pressed", i === selected);
      bands[i].classList.toggle("tl-active", i === selected);
      tab.querySelector("strong").textContent = efforts[i].pace + " %";
    });
    q("[data-bounds]").textContent = `Secteur ${selected + 1} · ${km(s.start)} à ${km(s.end)}`;
    const terrain = s.difficulty ? "T" + s.difficulty + " max." : "Non coté";
    q("[data-grade]").textContent =
      `${signed(s.gain)} m nets · pente ${signed(s.grade)} % · ${terrain} · ${conditions[race.weather]?.name ?? ""}`;
    q("[data-local]").textContent =
      Math.round(altitude(cursor)) +
      " m · " +
      (cursor < course.aid
        ? "Ravito dans " + km(course.aid - cursor)
        : cursor === course.aid
          ? "Ravito"
          : "Arrivée dans " + km(course.m - cursor));
    level.value = efforts[selected].pace;
    updatePace();
    if (!q("[data-strategy]").hidden) focusMap(true);
    q("[data-feedback]").textContent = "";
    actionChoices();
  }

  function actionChoices() {
    for (const button of area.querySelectorAll("[data-add]")) {
      const kind = button.dataset.add,
        key = gearKey(kind);
      if (!equipment[key]) continue;
      const previous = events.findLast((e) => e.m <= cursor && gearKey(e.kind) === key);
      button.hidden = kind.endsWith("Off") !== !!previous?.kind.endsWith("On");
    }
  }

  function bag() {
    if (f.kit)
      return {
        ...kitFields(JSON.parse(f.kit.value)),
        refill: f.refill.checked,
        lamp: f.lamp.checked,
        gloves: f.gloves.checked,
      };
    const b = { flasks: +f.flasks.value, refill: f.refill.checked };
    for (const { key } of Object.values(genericFoods)) b[key] = +f[key].value;
    for (const key of Object.keys(equipment)) b[key] = !!f[key]?.checked;
    return b;
  }
  function validate() {
    const issue = scheduleIssue(events, bag(), course);
    q("[data-issue]").textContent = issue;
    submit.disabled = !!issue || !!editing;
    return !submit.disabled;
  }
  function summary() {
    const kit = bag();
    const { counts, water, capacity, issue } = inventory(events, kit, course);
    const [before, after] = water;
    const row = (name, n, total) =>
      `<div><span>${name}</span><b>${n} / ${total}${name.startsWith("Eau") ? " ml" : ""}</b><i style="--amount:${(100 * n) / (total || 1)}%"></i></div>`;
    const items = Object.entries(foods).filter(([, food]) => quantity(kit, food));
    const gear = Object.entries(equipment)
      .filter(([k]) => kit[k])
      .map(([, g]) => g.label)
      .join(" · ");
    q("[data-stock]").innerHTML = `<strong>Prises programmées</strong>${
      issue
        ? `<p>${issue}</p>`
        : `<div class="tl-budget">${kit.refill ? row("Eau avant", before, capacity) + row("Eau après", after, capacity) : row("Eau", before + after, capacity)}
    ${items.map(([k, food]) => row(food.label, counts[k] ?? 0, quantity(kit, food))).join("")}</div>`
    }
    ${gear ? `<small>${gear}</small>` : ""}`;
    // The shortcut has no name. Only the station field is submitted with the plan.
    q("[data-refill]").checked = f.refill.checked;
    const extras = [
      f.cup.checked && "Boire sur place",
      f.banana?.checked && "Banane",
      f.rest.checked && "Pause 2 min",
    ].filter(Boolean);
    const stop = q("[data-stop]");
    stop.hidden = !extras.length;
    stop.textContent = extras.join(" · ");
    validate();
  }
  function pins() {
    // Place neighbouring actions on distinct rows before falling back to zoom.
    const width = track.clientWidth || 320;
    const occupied = new Map([[16, (course.aid * width) / course.m]]);
    const placeRow = (e) => {
      const x = Math.max(12, Math.min(width - 12, (e.m * width) / course.m));
      const rows = [...new Set([pinRow(e.kind), 88, 70, 52, 34, 16])];
      const row = rows.find((y) => Math.abs(x - (occupied.get(y) ?? -Infinity)) >= 25) ?? rows[0];
      occupied.set(row, x);
      return row;
    };
    q("[data-pins]").innerHTML = events
      .map(
        (e, i) =>
          `<button type="button" data-pin="${i}" data-type="${shape(e.kind)}" title="${actions[e.kind]} · ${km(e.m)}" aria-label="${actions[e.kind]} à ${km(e.m)}" style="left:clamp(12px,${pct(e.m)},100% - 12px);top:${placeRow(e)}%">${symbol(e.kind)}</button>`,
      )
      .join("");
    const rows = [];
    for (const [key, g] of Object.entries(equipment)) {
      const marks = events.filter((e) => gearKey(e.kind) === key);
      if (!marks.length) continue;
      let start = null;
      const spans = [];
      for (const { m, kind } of [...marks, { m: course.m, kind: key + "Off" }]) {
        if (kind.endsWith("On")) start ??= m;
        else if (start !== null) {
          spans.push(
            `<i style="left:${pct(start)};width:${pct(m - start)}" title="${g.label} · ${km(start)} à ${km(m)}"></i>`,
          );
          start = null;
        }
      }
      if (spans.length)
        rows.push(`<div aria-label="${g.label}">${spans.join("")}<span>${g.label}</span></div>`);
    }
    q("[data-ranges]").innerHTML = rows.join("");
  }
  function redraw() {
    const kit = bag();
    pins();
    // Stable ordering at a shared distance matches the course clock.
    const list = [
      ...efforts.map((e, i) => ({ ...e, sector: i })),
      { m: course.aid, aid: true },
      ...events.map((e, index) => ({ ...e, index })),
    ].sort(byDistance);
    q(".tl-log").innerHTML =
      list
        .map(({ m, sector, pace, aid, kind, index }) => {
          const distance = `<span>${km(m)}</span>`;
          if (sector !== undefined)
            return `<button type="button" data-jump="${sector}">${distance}Secteur ${sector + 1}<b data-pace-label="${sector}">${pace} %</b></button>`;
          if (aid)
            return `<div class="tl-stop">${distance}<label class="an-check"><input type="checkbox" data-refill>Plein d’eau · 20 s par contenant</label></div>
          <button type="button" data-ravito data-stop hidden></button>`;
          const label = actions[kind];
          return `<div class="tl-item"><button type="button" data-type="${shape(kind)}" data-edit="${index}" aria-label="Déplacer · ${label} à ${km(m)}">${distance}${label}</button><button type="button" data-delete="${index}" aria-label="Supprimer · ${label} à ${km(m)}">×</button></div>`;
        })
        .join("") + `<div class="tl-end"><span>${km(course.m)}</span>Arrivée</div>`;
    q("[data-refill]").oninput = (e) => {
      f.refill.checked = e.target.checked;
      summary();
    };
    q("[data-adds]").hidden = !!editing;
    q("[data-moving]").hidden = !editing;
    if (editing) q("[data-moving] strong").textContent = actions[editing.kind] + " · " + km(editing.m);
    q("[data-adds]").innerHTML =
      Object.entries(actions)
        .filter(([kind]) => packed(kit, kind))
        .map(([kind, label]) => `<button type="button" data-add="${kind}">${symbol(kind)} ${label}</button>`)
        .join("") + '<button type="button" data-ravito>Ravito ↗</button>';
    actionChoices();
    summary();
  }

  function up() {
    tab("edit");
    center();
    slider.focus({ preventScroll: true });
    q(".tl-head").scrollIntoView({ block: "start" });
  }
  function place(kind, moving = editing) {
    if (!position.reportValidity()) return;
    const candidate = events
      .filter((e) => e !== moving)
      .concat({ m: cursor, kind })
      .sort(byDistance);
    const issue = scheduleIssue(candidate, bag(), course);
    if (issue) {
      q("[data-feedback]").textContent = issue;
      return;
    }
    events.splice(0, events.length, ...candidate);
    editing = null;
    redraw();
    q("[data-feedback]").textContent = actions[kind] + " · " + km(cursor);
    return true;
  }
  slider.oninput = () => {
    seek(+slider.value);
    const x = (cursor / course.m) * track.clientWidth - scroll.scrollLeft;
    if (x < 0 || x > scroll.clientWidth) center();
  };
  position.oninput = () => {
    if (position.value && position.validity.valid) {
      seek(position.valueAsNumber * 1000, true);
      center();
    }
  };
  level.oninput = () => {
    efforts[selected].pace = +level.value;
    updatePace();
  };
  function editMarker(index) {
    editing = events[index];
    seek(editing.m);
    redraw();
    up();
  }
  function selectSector(index) {
    seek(sectors[index].start);
    center();
  }
  station.oninput = summary;
  let drag;
  const graph = q(".tl-profile"),
    preview = q("[data-range-preview]");
  function metre(x, snap = false) {
    const rect = graph.getBoundingClientRect();
    const m = Math.max(0, Math.min(course.m, Math.round(((x - rect.left) / rect.width) * course.m)));
    if (!snap) return m;
    const anchors = [...efforts.map((e) => e.m), course.m, course.summit, course.aid];
    const nearest = anchors.reduce((best, n) => (Math.abs(n - m) < Math.abs(best - m) ? n : best));
    return Math.abs(nearest - m) <= (8 * course.m) / rect.width ? nearest : m;
  }
  function showRange(start, end) {
    preview.hidden = false;
    preview.style.left = pct(Math.min(start, end));
    preview.style.width = pct(Math.abs(end - start));
    hint(`${km(Math.min(start, end))} à ${km(Math.max(start, end))} · ${km(Math.abs(end - start))}`);
  }
  function boundaryAt(i, x) {
    const m = metre(x);
    return m > efforts[i - 1].m && m < (efforts[i + 1]?.m ?? course.m) ? m : efforts[i].m;
  }
  graph.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !e.isPrimary || drag || e.target.closest("[data-ravito]")) return;
    const pin = e.target.closest("[data-pin]");
    const divider = e.target.closest("[data-divider]");
    if (editing && (pin || divider)) return;
    e.preventDefault();
    const target = pin ?? divider ?? graph;
    target.setPointerCapture(e.pointerId);
    drag = {
      id: e.pointerId,
      x: e.clientX,
      from: metre(e.clientX, true),
      pin,
      divider: divider ? +divider.dataset.divider : null,
    };
  });
  graph.addEventListener("pointermove", (e) => {
    if (drag?.id !== e.pointerId) return;
    if (Math.abs(e.clientX - drag.x) < 5 && !drag.moved) return;
    drag.moved = true;
    if (drag.pin || editing) {
      seek(metre(e.clientX));
      if (drag.pin) drag.pin.style.left = pct(cursor);
    } else if (drag.divider !== null) {
      const m = boundaryAt(drag.divider, e.clientX);
      showRange(efforts[drag.divider - 1].m, m);
      hint("Limite · " + km(m));
    } else showRange(drag.from, metre(e.clientX, true));
  });
  function cancelDrag(e) {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    preview.hidden = true;
    pins();
    hint();
  }
  graph.addEventListener("pointercancel", cancelDrag);
  graph.addEventListener("lostpointercapture", cancelDrag);
  graph.addEventListener("pointerup", (e) => {
    if (drag?.id !== e.pointerId) return;
    const { pin, divider, from, moved, x } = drag;
    drag = null;
    preview.hidden = true;
    const dragged = moved || Math.abs(x - e.clientX) >= 5;
    if (pin) {
      if (dragged) {
        seek(metre(e.clientX));
        const marker = events[+pin.dataset.pin];
        if (!place(marker.kind, marker)) pins();
      }
    } else if (divider !== null) {
      if (dragged) moveBoundary(divider, boundaryAt(divider, e.clientX));
      else selectSector(divider);
    } else if (!dragged || editing) {
      seek(metre(e.clientX));
    } else createSector(from, metre(e.clientX, true));
  });
  graph.addEventListener("keydown", (e) => {
    const i = Number(e.target.dataset.divider);
    if (!i) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      selectSector(i);
      return;
    }
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    moveBoundary(i, efforts[i].m + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 50));
    q(`[data-divider="${i}"]`).focus({ preventScroll: true });
  });
  q(".tl-coordinates").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      q("[data-enter-cut]").click();
    }
  });
  area.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const a = b.dataset;
    if ("undoCut" in a && history.length) {
      const last = history.pop();
      applyCuts(last.steps, last.cursor, false);
      center();
    }
    if ("defaultCuts" in a) {
      applyCuts(makeTimeline(race.sectors, null, course).efforts, cursor);
      center();
    }
    if ("merge" in a && efforts.length > 1) {
      const remove = Math.max(selected, 1);
      applyCuts(
        efforts.filter((_, i) => i !== remove),
        cursor,
      );
    }
    if ("enterCut" in a) {
      const read = (selector) => {
        const text = q(selector).value.trim().replace(",", ".");
        return /^\d+(\.\d{1,3})?$/.test(text) ? Math.round(Number(text) * 1000) : NaN;
      };
      const from = read("[data-from]"),
        to = read("[data-to]");
      if (!(from >= 0 && to >= 0 && Math.max(from, to) <= course.m))
        return hint("Indique deux distances entre 0 et " + km(course.m) + ".");
      createSector(from, to);
      center();
    }
    if ("mapReview" in a) mobileReview.click();
    if (a.tab && position.reportValidity()) tab(a.tab);
    if ("zoom" in a) {
      zoom = Math.min(8, Math.max(1, zoom * 2 ** Number(a.zoom)));
      track.style.width = zoom * 100 + "%";
      pan.hidden = zoom === 1;
      pins();
      q("[data-scale]").textContent = "×" + zoom;
      q('[data-zoom="-1"]').disabled = zoom === 1;
      q('[data-zoom="1"]').disabled = zoom === 8;
      center();
    }
    if ("ravito" in a) {
      seek(course.aid);
      center();
      f.refill.focus({ preventScroll: true });
      station.scrollIntoView({ block: "center" });
    }
    if ("sector" in a) selectSector(+a.sector);
    if ("jump" in a) {
      selectSector(+a.jump);
      up();
    }
    if (a.add) place(a.add);
    if ("edit" in a || "pin" in a) editMarker(+(a.edit ?? a.pin));
    if ("move" in a) place(editing.kind);
    if ("cancel" in a || "delete" in a || "remove" in a) {
      if ("delete" in a) events.splice(+a.delete, 1);
      if ("remove" in a && editing) events.splice(events.indexOf(editing), 1);
      editing = null;
      q("[data-feedback]").textContent = "";
      redraw();
    }
  });
  renderSectors();
  seek(0);
  redraw();
  return {
    plan,
    validate,
    focusMap,
    refresh(active) {
      editing = null;
      seek(cursor);
      redraw();
      focusMap(active);
    },
  };
}

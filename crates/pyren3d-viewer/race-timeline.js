import {
  actions,
  beamActions,
  lampIn,
  lampLimits,
  courses,
  MAX_SECTORS,
  MAX_ACTIONS,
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
  gearKey,
} from "./race-catalog.js";
import { distances } from "./course-map.js";

const kmValue = (m) => (m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 3 });
const km = (m) => kmValue(m) + " km";
const signed = (n) => (n > 0 ? "+" : "") + n;
const byDistance = (a, b) => a.m - b.m;

const matchesSuggestion = (efforts, parts) =>
  efforts?.length === parts.length && parts.every((s, i) => s.start === efforts[i]?.m);
export function makeTimeline(sectors, plan, course) {
  const saved = plan?.timeline;
  const validPace = (n) => Number.isInteger(n) && n >= 30 && n <= 95;
  const route = course.id ?? Object.keys(courses).find((id) => courses[id] === course);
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
  const beam = beamActions[plan?.light?.mode ?? plan?.lampMode];
  const events = sameRoute ? saved.events.map(({ m, kind }) => ({
    m, kind: kind === "lampOn" && beam && lampIn(plan.kit ?? []) ? beam : kind,
  })) : [];
  return { route, efforts, events };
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

// Each run of colliding markers shares a centre. Leave room at the ends
// for the full button, without changing any of the underlying distances.
const minMarkerStep = 26;
export function markerPositions(metres, length, width) {
  const markerStep = Math.min(28, width / metres.length);
  const groups = [];
  for (const m of metres) {
    let group = { center: (m / length) * width, count: 1 };
    while (groups.length) {
      const prev = groups.at(-1);
      const count = prev.count + group.count;
      if (group.center - prev.center >= (count * markerStep) / 2) break;
      groups.pop();
      group = { center: (prev.center * prev.count + group.center * group.count) / count, count };
    }
    groups.push(group);
  }
  let edge = 0;
  let remaining = metres.length;
  return groups.flatMap(({ center, count }) => {
    const start = Math.max(edge, Math.min(center - (count * markerStep) / 2, width - remaining * markerStep));
    edge = start + count * markerStep;
    remaining -= count;
    return Array.from({ length: count }, (_, i) => start + (i + 0.5) * markerStep);
  });
}

// Reserve stock for all existing markers, including those after the selected point.
export function actionsAt(events, cursor, kit, course) {
  const options = [];
  const lamp = lampIn(kit.kit ?? []);
  for (const [kind, label] of Object.entries(actions)) {
    const key = gearKey(kind);
    if (!packed(kit, kind) || events.some((e) => e.m === cursor && gearKey(e.kind) === key)) continue;
    const beam = beamActions.indexOf(kind);
    if ((beam >= 0 && !lamp) || (kind === "lampOn" && lamp)) continue;
    if (equipment[key]) {
      const previous = events.findLast((e) => e.m < cursor && gearKey(e.kind) === key);
      if (beam >= 0) {
        if (previous?.kind === kind) continue;
      } else if (kind.endsWith("Off") !== !!previous?.kind.endsWith("On")) continue;
    }
    const issue = scheduleIssue([...events, { m: cursor, kind }].sort(byDistance), kit, course);
    let detail = beam < 0 ? "" : lamp.hours[beam] + " h · " + lampLimits[beam];
    if (foods[kind]) {
      const free = quantity(kit, foods[kind]) - events.filter((e) => e.kind === kind).length;
      detail = free > 0 ? free + " dispo." : "Tout prévu";
    } else if (kind === "drink") detail = issue ? "Indisponible" : "≤ 150 ml";
    options.push({ kind, label, issue, detail });
  }
  return options;
}

// Keep unavailable markers in the draft so undoing a bag or refill change
// restores them. Only send the actions the runner can actually carry out.
export function availableEvents(events, kit, course) {
  if (!scheduleIssue(events, kit, course)) return events;
  const kept = [];
  for (const e of events) {
    if (!scheduleIssue([...kept, e], kit, course)) kept.push(e);
  }
  return kept;
}

function sectorLabel(s, i, pace) {
  return `S${i + 1} · ${kmValue(s.start)} à ${km(s.end)} · ${pace} %`;
}

function sectorControls(sectors, efforts, i, detail = "") {
  const s = sectors[i], pace = efforts[i].pace;
  const full = sectors.length >= MAX_SECTORS;
  return `<small data-grade>${km(s.end - s.start)} · ${signed(s.gain)} m nets · pente ${signed(s.grade)} %${detail}</small>
    <label class="an-effort">Intensité <output data-effort>${pace} %</output>
      <input type="range" min="30" max="95" value="${pace}" aria-label="Intensité du secteur ${i + 1}" data-intensity="${i}">
    </label>
    <div class="tl-sector-tools">
      <button type="button" data-split ${full || s.end - s.start < 2 ? "disabled" : ""}>Scinder en deux</button>
      ${sectors.length > 1 ? `<button type="button" data-merge>Fusionner avec S${i || 2}</button>` : ""}
    </div>`;
}

export function sectorEditor(sectors, efforts, { solo, weather }) {
  if (solo) {
    const options = sectors.map((s, i) =>
      `<option value="${i}">${sectorLabel(s, i, efforts[i].pace)}</option>`);
    return `<select data-sector-picker aria-label="Choisir un secteur">${options.join("")}</select>
      <div class="tl-focus">${sectorControls(sectors, efforts, 0)}</div>`;
  }
  return sectors
    .map((s, i) => {
      const terrain = s.difficulty ? "T" + s.difficulty + " max." : "Non coté";
      const detail = ` · ${terrain} · ${conditions[weather]?.name ?? ""}`;
      return `<div class="tl-block">
        <button type="button" data-sector="${i}" aria-expanded="false" aria-controls="tl-settings-${i}">
          <b>Secteur ${i + 1}</b><span data-bounds>${km(s.start)} à ${km(s.end)}</span><strong>${efforts[i].pace} %</strong>
        </button>
        <div class="tl-focus" id="tl-settings-${i}" hidden>
          ${sectorControls(sectors, efforts, i, detail)}
        </div>
      </div>`;
    })
    .join("");
}

// Solo shares the profile, sector tools and history. Supply decisions remain
// with the solo simulator instead of competition aid-station commands.
export function mountTimeline(form, race, route, saved, board, onEfforts) {
  const solo = !!onEfforts;
  const course = route;
  let sectors, panels, picker, bands;
  const plan = makeTimeline(race.sectors, saved, course);
  const { efforts, events } = plan;
  const suggestion = makeTimeline(race.sectors, null, course).efforts;
  const isDefault = () =>
    matchesSuggestion(efforts, race.sectors) && efforts.every((e, i) => e.pace === suggestion[i].pace);
  const area = form.querySelector("[data-timeline]");
  const q = (key) => form.querySelector(key);
  const pct = (m) => (100 * m) / course.m + "%";
  const f = form.elements;
  let cursor = 0,
    selected = 0,
    editing;
  const station = q("[data-station]");
  const review = q("[data-review]");
  let zoom = 1;
  area.innerHTML = `
    <div class="tl-head"><b>Profil de course</b>
      <button type="button" class="tl-review" data-course-overview>Parcours et météo</button>
      <button type="button" data-zoom="-1" aria-label="Dézoomer" disabled>−</button>
      <span data-scale>×1</span><button type="button" data-zoom="1" aria-label="Zoomer">+</button>
    </div>
    ${solo ? '<p class="tl-draw-hint">Glisse sur le profil pour créer un secteur.</p>' : ""}
    <p data-cut-hint aria-live="polite"></p>
    <div class="tl-plot">
    <div data-tip role="tooltip" hidden><strong></strong><span></span><small></small></div>
    <div class="tl-scroll"><div class="tl-track">
    <div class="tl-profile">
      <svg viewBox="0 0 500 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="0,100 ${profile(route.points)} 500,100"/>
      </svg>
      <span data-bands></span><span data-range-preview hidden></span>
      <span class="tl-markers"><button type="button" class="tl-aid" data-ravito style="left:${pct(course.aid)}" aria-label="Configurer le ravito">R</button>
      <svg class="tl-links" aria-hidden="true"></svg><span data-pins></span></span><span class="tl-needle"></span>
      <span class="tl-guide" hidden></span>
      <input type="range" min="0" max="${course.m - 1}" step="1" value="0" aria-label="Position sur le profil en mètres, Entrée pour les actions" aria-haspopup="dialog" data-cursor>
    </div>
    <div data-ranges></div></div></div>
    <input data-pan type="range" min="0" max="1000" hidden value="0" aria-label="Défiler le long du profil">
    <div class="tl-scale"><span>Départ</span><button type="button" data-ravito>R · Ravito à ${km(course.aid)}</button><span>${km(course.m)}</span></div>
    </div>
    <div data-moving hidden><strong></strong><button type="button" data-cancel>Annuler</button></div>
    <dialog class="tl-menu" aria-labelledby="tl-menu-title">
      <header><div><h3 id="tl-menu-title"></h3><small data-location></small></div>
       <button type="button" data-close-menu aria-label="Fermer">×</button></header>
      <div class="tl-choices">
        <div data-planned></div>
        <div data-stop-options></div>
        <div data-adds></div>
        <p data-menu-error role="alert"></p>
      </div>
      <footer><button type="button" data-skip>Passer sans arrêt</button><button type="button" data-close-menu>Terminé</button></footer>
    </dialog>
    <nav class="tl-pages" aria-label="Préparer ma course">
      <button type="button" data-map-review>Parcours</button>
      <button type="button" data-tab="edit" aria-pressed="true">Stratégie</button>
      <button type="button" data-tab="log" aria-pressed="false">Feuille de route</button>
    </nav>
    <div class="tl-columns">
    <div class="tl-editor">
    <div class="tl-cut-tools">
      <h3>Secteurs</h3>
      <button type="button" data-undo-cut title="Annuler la dernière modification des secteurs">Annuler</button>
      <button type="button" data-default-cuts>Découpage suggéré</button>
    </div>
    <div class="tl-sectors" role="group" aria-label="Réglages par secteur"></div>
    </div>
    <div class="tl-sheet">
    <h3>Feuille de route</h3>
    <ol class="tl-log" aria-label="Feuille de route"></ol></div></div>
    <p data-omitted role="status" hidden></p>`;
  const slider = q("[data-cursor]");
  const settings = q(".tl-sectors");

  const submit = q("[data-strategy] .hm-primary");
  const scroll = q(".tl-scroll"),
    track = q(".tl-track");
  const dist = distances(route.points);
  const tab = (name) => {
    area.classList.toggle("show-log", name === "log");
    for (const b of area.querySelectorAll("[data-tab]"))
      b.setAttribute("aria-pressed", b.dataset.tab === name);
  };
  const graph = q(".tl-profile"),
    preview = q("[data-range-preview]"),
    plot = q(".tl-plot"),
    tip = q("[data-tip]"),
    menu = q(".tl-menu");
  if (solo) {
    area.querySelectorAll("[data-ravito], .tl-markers, .tl-review, .tl-pages, .tl-sheet, .tl-menu").forEach(el => el.remove());
    q(".tl-cut-tools").before(settings);
    slider.removeAttribute("aria-haspopup");
    slider.setAttribute("aria-label", "Position sur le profil en mètres");
    q(".tl-scale").prepend(q("[data-cut-hint]"));
  } else q("[data-stop-options]").append(station);
  const services = course.banana ? "Eau · Banane · Pause" : "Eau · Pause";
  const heightLabel = (m) =>
    (m === course.aid ? course.aidAlt : Math.round(altitude(m))).toLocaleString("fr-FR") + " m";
  const nextLandmark = (m) =>
    m < course.aid
      ? "Ravito dans " + km(course.aid - m)
      : m === course.aid
        ? "Ravito"
        : m === course.m
          ? "Arrivée"
          : "Arrivée dans " + km(course.m - m);
  function hideTip() {
    tip.hidden = true;
    q(".tl-guide").hidden = true;
  }
  function showTip(m, element, y) {
    if (menu.open) return;
    const event = events[element?.dataset.pin];
    const divider = element?.dataset.divider;
    const aid = element?.hasAttribute("data-ravito");
    const range = element?.dataset.range;
    if (event) m = event.m;
    if (divider) m = efforts[divider].m;
    if (aid) m = course.aid;
    const index = efforts.findLastIndex((e) => e.m <= m);
    const atStation = m === course.aid;
    const text = event
      ? actions[event.kind]
      : divider
        ? "Limite S" + divider + " / S" + (+divider + 1)
        : atStation
          ? "Ravito"
          : "Secteur " + (index + 1) + " · " + efforts[index].pace + " %";
    tip.querySelector("strong").textContent = km(m) + " · " + heightLabel(m);
    tip.querySelector("span").textContent = range || text;
    tip.querySelector("small").textContent = divider
      ? "Glisse pour ajuster la limite"
      : atStation
        ? services
        : nextLandmark(m);
    const rect = graph.getBoundingClientRect(),
      bounds = plot.getBoundingClientRect();
    const x = rect.left - bounds.left + (m / course.m) * rect.width;
    const guide = q(".tl-guide");
    guide.style.left = pct(m);
    guide.hidden = false;
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(x - tip.offsetWidth / 2, bounds.width - tip.offsetWidth)) + "px";
    const above = y - bounds.top - tip.offsetHeight - 17;
    tip.style.top = (above >= 0 ? above : y - bounds.top + 17) + "px";
  }
  function describePoint(target, x, y) {
    const element = target.closest("[data-pin],[data-divider],[data-ravito],[data-range]");
    showTip(pointAt(x), element, y);
  }
  plot.addEventListener("pointermove", (e) => {
    if (drag || e.pointerType === "touch") return;
    if (e.target.closest(".tl-profile,[data-ravito],[data-ranges]"))
      describePoint(e.target, e.clientX, e.clientY);
    else hideTip();
  });
  plot.addEventListener("pointerleave", hideTip);
  q("[data-ranges]").addEventListener("click", (e) => openMenu(pointAt(e.clientX)));
  plot.addEventListener("focusin", (e) => {
    if (!e.target.matches(":focus-visible")) return;
    const rect = e.target.getBoundingClientRect();
    if (e.target === slider) showTip(cursor, null, rect.top + rect.height / 2);
    else if (e.target.matches("[data-pin],[data-divider],[data-ravito]"))
      describePoint(e.target, rect.left + rect.width / 2, rect.top + rect.height / 2);
  });
  plot.addEventListener("focusout", hideTip);
  scroll.addEventListener("scroll", hideTip);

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
          `<i style="left:${pct(s.start)};width:${pct(s.end - s.start)}">${solo ? `<b aria-hidden="true">S${i + 1}</b>` : ""}</i>` +
          (i ? `<button type="button" class="tl-divider" data-divider="${i}" style="left:${pct(s.start)}" aria-label="Déplacer la limite de secteur à ${km(s.start)}">↔</button>` : ""),
      )
      .join("");
    settings.innerHTML = sectorEditor(sectors, efforts, { solo, weather: race.weather });
    if (solo) {
      q(".tl-head b").textContent = sectors.length === 1 ? "1 secteur" : sectors.length + " secteurs";
      picker = q("[data-sector-picker]");
      picker.onchange = () => selectSector(+picker.value);
    } else panels = [...settings.children];
    bands = [...area.querySelectorAll("[data-bands] i")];
    q("[data-undo-cut]").disabled = !history.length;
    q("[data-default-cuts]").disabled = isDefault();
    hint();
  }
  function hint(message) {
    q("[data-cut-hint]").textContent = message || (!solo
      ? "Appuie pour ajouter une action. Glisse pour tracer un secteur."
      : sectors.length >= MAX_SECTORS
        ? `${MAX_SECTORS} secteurs maximum. Fusionne pour en ajouter.`
        : "");
  }
  function rememberSectors() {
    const steps = efforts.map((e) => ({ ...e }));
    history.push({ steps, cursor });
    if (history.length > 40) history.shift();
    q("[data-undo-cut]").disabled = false;
    return steps;
  }
  function applyCuts(next, focus, remember = true) {
    if (remember) rememberSectors();
    efforts.splice(0, efforts.length, ...next);
    renderSectors();
    tab("edit");
    seek(focus);
    redraw();
    onEfforts?.(efforts);
  }
  function createSector(from, to) {
    const start = Math.min(from, to),
      end = Math.max(from, to);
    if (start === end) return hint("Choisis deux distances différentes.");
    const next = drawSector(efforts, course, start, end, !solo && isDefault());
    if (!next) return hint(`Maximum ${MAX_SECTORS} secteurs. Fusionne deux secteurs ou déplace une limite.`);
    applyCuts(next, start);
    if (!solo) hint(`Secteur ${selected + 1} · ${km(start)} à ${km(end)} · ${km(end - start)}`);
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
  // Preview every input, but keep a single undo step for the whole slider drag.
  if (solo) settings.addEventListener("change", ({ target }) => {
    if (!target.matches("[data-intensity]") || target.defaultValue === target.value) return;
    const previous = rememberSectors();
    previous[target.dataset.intensity].pace = +target.defaultValue;
    target.defaultValue = target.value;
  });
  settings.addEventListener("input", (e) => {
    const level = e.target;
    if (!level.matches("[data-intensity]")) return;
    const i = +level.dataset.intensity;
    efforts[i].pace = level.valueAsNumber;
    q("[data-default-cuts]").disabled = isDefault();
    const label = level.value + " %";
    level.closest(".an-effort").querySelector("[data-effort]").textContent = label;
    if (solo) {
      picker.options[i].textContent = sectorLabel(sectors[i], i, level.valueAsNumber);
      onEfforts(efforts);
    } else {
      panels[i].querySelector("strong").textContent = label;
      q(`[data-pace-label="${i}"]`).textContent = label;
    }
  });
  function expand(i, open) {
    const panel = panels[i];
    panel.querySelector("[data-sector]").setAttribute("aria-expanded", String(open));
    panel.querySelector(".tl-focus").hidden = !open;
  }
  const pan = q("[data-pan]");
  pan.oninput = () => {
    scroll.scrollLeft = (+pan.value / 1000) * (track.clientWidth - scroll.clientWidth);
  };
  scroll.onscroll = syncPan;
  function syncPan() {
    const overflow = track.clientWidth - scroll.clientWidth;
    pan.hidden = overflow <= 0;
    if (!pan.hidden) pan.value = (1000 * scroll.scrollLeft) / overflow;
  }
  function center() {
    scroll.scrollLeft = (cursor / course.m) * track.clientWidth - scroll.clientWidth / 2;
  }
  function seek(m) {
    hint();
    cursor = Math.max(0, Math.min(course.m - 1, Math.round(m)));
    selected = sectors.findIndex((s) => s.end > cursor);
    slider.value = cursor;
    slider.setAttribute("aria-valuetext", solo ? km(cursor) + " · Secteur " + (selected + 1) : km(cursor));
    q(".tl-needle").style.left = pct(cursor);
    bands.forEach((band, i) => band.classList.toggle("tl-active", i === selected));
    if (solo) {
      // Keep the native picker focused while arrow keys move between sectors.
      picker.value = selected;
      if (!settings.querySelector(`[data-intensity="${selected}"]`))
        q(".tl-focus").innerHTML = sectorControls(sectors, efforts, selected);
    } else {
      panels.forEach((panel, i) => {
        const expanded = !panel.querySelector(".tl-focus").hidden;
        if (expanded !== (i === selected)) expand(i, i === selected);
      });
    }
    positionDividers();
    if (solo || !q("[data-strategy]").hidden) focusMap(true);
  }
  function positionDividers() {
    // Hide distant handles only when the solo drag targets would overlap.
    const gap = solo ? (48 * course.m) / graph.clientWidth : 0;
    const dense = solo
      ? sectors.some(s => s.start > 0 && s.end < course.m && s.end - s.start < gap)
      : sectors.length > 8;
    graph.classList.toggle("tl-dense", dense);
    for (const handle of graph.querySelectorAll("[data-divider]")) {
      const i = +handle.dataset.divider;
      handle.hidden = dense && i !== selected && i !== selected + 1;
      handle.classList.toggle("tl-right-edge", dense && i === selected + 1 && selected > 0);
    }
  }
  function actionChoices() {
    const kit = bag();
    const planned = events.filter((e) => e.m === cursor);
    q("[data-planned]").innerHTML = planned
      .map((e) => {
        const i = events.indexOf(e);
        return `<div><strong>${actions[e.kind]}</strong>
        <button type="button" data-relocate="${i}">Déplacer</button>
        <button type="button" data-delete="${i}" aria-label="Supprimer · ${actions[e.kind]}">Supprimer</button></div>`;
      })
      .join("");
    const options = actionsAt(availableEvents(events, kit, course), cursor, kit, course).map(
      ({ kind, label, issue, detail }) =>
        `<button type="button" data-add="${kind}" data-type="${shape(kind)}" ${issue ? "disabled" : ""}>${symbol(kind)}<span>${label}</span><small>${detail}</small></button>`,
    );
    const list =
      options.join("") ||
      (planned.length
        ? "<p>Toutes les actions disponibles sont déjà prévues ici.</p>"
        : "<p>Aucune action disponible avec ce sac. Tu peux t’arrêter au ravito.</p>");
    q("[data-adds]").innerHTML =
      cursor === course.aid
        ? options.length
          ? `<details><summary>Ajouter une action du sac</summary>${list}</details>`
          : ""
        : list;
  }
  function openMenu(m, bringIntoView = false) {
    hideTip();
    seek(m);
    if (solo) return;
    if (bringIntoView) up();
    if (editing) {
      place(editing.kind, editing);
      return;
    }
    const aid = cursor === course.aid;
    const rect = graph.getBoundingClientRect();
    const x = rect.left + (rect.width * cursor) / course.m;
    q("#tl-menu-title").textContent = (aid ? "Ravito · " : "") + km(cursor);
    q("[data-location]").textContent =
      heightLabel(cursor) +
      " · " +
      (aid ? services : "Secteur " + (selected + 1) + " · " + nextLandmark(cursor));
    q("[data-menu-error]").textContent = "";
    station.hidden = !aid;
    q(".tl-menu footer").hidden = !aid;
    actionChoices();
    menu.showModal();
    q(".tl-choices").scrollTop = 0;
    menu.style.setProperty("--point-x", x + "px");
    menu.style.setProperty("--point-y", rect.bottom + 8 + "px");
  }
  function beginMove(index) {
    editing = events[index];
    menu.close();
    seek(editing.m);
    redraw();
    up();
  }
  function cancelMove() {
    editing = null;
    redraw();
    hint();
  }
  menu.addEventListener("click", (e) => {
    if (e.target !== menu) return;
    const r = menu.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) menu.close();
  });
  menu.addEventListener("close", hideTip);
  area.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.open) {
      hideTip();
      if (editing) cancelMove();
    }
  });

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
    submit.disabled = !!editing;
    return !editing;
  }
  function refreshStation() {
    const kit = bag();
    f.refill.parentElement.hidden = !kit.flasks;
    if (!kit.flasks) f.refill.checked = kit.refill = false;
    const extras = [
      f.refill.checked && "Plein d’eau",
      f.cup.checked && "Boire sur place",
      f.banana?.checked && "Banane",
      f.rest.checked && "Pause 2 min",
    ].filter(Boolean);
    const stop = q("[data-stop]");
    stop.textContent = extras.join(" · ") || "Sans arrêt";
    q(".tl-aid").classList.toggle("tl-stopping", !!extras.length);
    q(".tl-aid").setAttribute(
      "aria-label",
      "Ravito · " + km(course.aid) + " · " + services + " · " + stop.textContent,
    );
    validate();
    const available = availableEvents(events, kit, course);
    pins(available);
    const omitted = q("[data-omitted]");
    omitted.hidden = available.length === events.length;
    omitted.textContent = omitted.hidden ? "" : "Les actions grisées ne seront pas enregistrées avec ce sac et ces arrêts.";
    const rows = area.querySelectorAll(".tl-item");
    events.forEach((event, i) => rows[i].classList.toggle("tl-omitted", !available.includes(event)));
  }
  function positionPins() {
    const width = graph.clientWidth;
    if (!width || drag) return;
    if (solo) {
      positionDividers();
      return syncPan();
    }
    const markers = [...q("[data-pins]").children].map((button, i) => ({ button, m: events[i].m }));
    markers.push({ button: q(".tl-aid"), m: course.aid });
    markers.sort(byDistance);
    const positions = markerPositions(
      markers.map(({ m }) => m),
      course.m,
      width,
    );
    const links = [];
    markers.forEach(({ button, m }, i) => {
      button.style.left = positions[i] + "px";
      const anchor = (width * m) / course.m;
      if (Math.abs(anchor - positions[i]) > 1) links.push(`<path d="M${anchor} 0 L${positions[i]} 13"/>`);
    });
    q(".tl-links").innerHTML = links.join("");
    syncPan();
  }
  new ResizeObserver(positionPins).observe(scroll);
  function sizeTrack() {
    const minimum = (events.length + 1) * minMarkerStep;
    track.style.width = `max(${zoom * 100}%, ${zoom * minimum}px)`;
  }
  function pins(available = availableEvents(events, bag(), course)) {
    sizeTrack();
    q("[data-pins]").innerHTML = events
      .map(
        (e, i) =>
          `<button type="button" data-pin="${i}" data-type="${shape(e.kind)}"
            ${available.includes(e) ? "" : 'class="tl-omitted"'} aria-label="${actions[e.kind]} à ${km(e.m)}${available.includes(e) ? "" : " · non enregistrée"}">${symbol(e.kind)}</button>`,
      )
      .join("");
    positionPins();
    const rows = [];
    for (const [key, g] of Object.entries(equipment)) {
      const marks = available.filter((e) => gearKey(e.kind) === key);
      if (!marks.length) continue;
      let start = null;
      const spans = [];
      for (const { m, kind } of [...marks, { m: course.m, kind: key + "Off" }]) {
        if (kind.endsWith("On")) start ??= m;
        else if (start !== null) {
          spans.push(
            `<i style="left:${pct(start)};width:${pct(m - start)}" data-range="${g.label} · ${km(start)} à ${km(m)}"></i>`,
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
    if (solo) return sizeTrack();
    // Stable ordering at a shared distance matches the course clock.
    const list = [
      ...efforts.map((e, i) => ({ ...e, sector: i })),
      { m: course.aid, aid: true },
      ...events,
    ].sort(byDistance);
    q(".tl-log").innerHTML =
      list
        .map(({ m, sector, pace, aid, kind }) => {
          const distance = `<span>${km(m)}</span>`;
          if (sector !== undefined)
            return `<li class="tl-sector">${distance}Secteur ${sector + 1}<b data-pace-label="${sector}">${pace} %</b></li>`;
          if (aid)
            return `<li class="tl-stop">${distance}<strong>Ravito <small data-stop></small></strong></li>`;
          return `<li class="tl-item" data-type="${shape(kind)}">${distance}${actions[kind]}</li>`;
        })
        .join("") + `<li class="tl-end"><span>${km(course.m)}</span>Arrivée</li>`;
    q("[data-moving]").hidden = !editing;
    if (editing)
      q("[data-moving] strong").textContent =
        actions[editing.kind] + " · Choisis le nouvel emplacement sur le profil.";
    refreshStation();
  }

  function up() {
    tab("edit");
    center();
    slider.focus({ preventScroll: true });
    q(".tl-head").scrollIntoView({ block: "start" });
  }
  function place(kind, moving = editing) {
    const kit = bag();
    const remaining = events.filter((e) => e !== moving);
    const marker = { m: cursor, kind };
    const candidate = [...remaining, marker].sort(byDistance);
    const existing = availableEvents(remaining, kit, course);
    const active = candidate.filter(e => e === marker || existing.includes(e));
    const issue = scheduleIssue(candidate.length > MAX_ACTIONS ? candidate : active, kit, course);
    if (issue) {
      q("[data-menu-error]").textContent = issue;
      hint(issue);
      return;
    }
    events.splice(0, events.length, ...candidate);
    editing = null;
    redraw();
    hint(actions[kind] + " · " + km(cursor));
    return true;
  }
  slider.oninput = () => {
    seek(+slider.value);
    const x = (cursor / course.m) * track.clientWidth - scroll.scrollLeft;
    if (x < 0 || x > scroll.clientWidth) center();
    showTip(cursor, null, graph.getBoundingClientRect().top + graph.clientHeight / 2);
  };
  slider.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openMenu(cursor);
    }
  });
  function selectSector(index) {
    seek(sectors[index].start);
    center();
  }
  if (!solo) station.oninput = () => {
    refreshStation();
    // Changing the refill can free water for an action at this same point.
    if (menu?.open && cursor === course.aid) actionChoices();
  };
  let drag, pendingPoint;
  function pointAt(x) {
    const rect = graph.getBoundingClientRect();
    if (x - rect.left <= 4) return 0;
    if (Math.abs(x - rect.left - (rect.width * course.aid) / course.m) <= 4) return course.aid;
    return Math.min(course.m - 1, metre(x));
  }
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
    if (e.button !== 0 || !e.isPrimary || drag) return;
    pendingPoint = undefined;
    if (e.target.closest("[data-ravito]")) return;
    const pin = e.target.closest("[data-pin]");
    const divider = e.target.closest("[data-divider]");
    hideTip();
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
      if (drag.pin) drag.pin.style.left = `clamp(12px, ${pct(cursor)}, 100% - 12px)`;
      showTip(cursor, null, e.clientY);
    } else if (drag.divider !== null) {
      const m = boundaryAt(drag.divider, e.clientX);
      showRange(efforts[drag.divider - 1].m, m);
      hint("Limite · " + km(m));
    } else showRange(drag.from, metre(e.clientX, true));
  });
  function cancelDrag(e) {
    if (drag?.id !== e.pointerId) return;
    drag = null;
    hideTip();
    preview.hidden = true;
    if (!solo) pins();
    hint();
  }
  graph.addEventListener("pointercancel", cancelDrag);
  graph.addEventListener("lostpointercapture", cancelDrag);
  graph.addEventListener("pointerup", (e) => {
    if (drag?.id !== e.pointerId) return;
    const { pin, divider, from, moved, x } = drag;
    drag = null;
    hideTip();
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
      pendingPoint = pointAt(e.clientX);
    } else createSector(from, metre(e.clientX, true));
  });
  // Wait for the click so a tap on WebKit cannot also activate the new dialog.
  graph.addEventListener("click", (e) => {
    if (pendingPoint === undefined || e.target.closest("button")) return;
    const m = pendingPoint;
    pendingPoint = undefined;
    openMenu(m);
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
      applyCuts(
        suggestion.map((e) => ({ ...e })),
        cursor,
      );
      center();
    }
    if ("split" in a) {
      const { start, end } = sectors[selected];
      const next = drawSector(efforts, course, Math.floor((start + end) / 2), end);
      if (next) applyCuts(next, start);
    }
    if ("merge" in a && efforts.length > 1) {
      const remove = Math.max(selected, 1);
      applyCuts(
        efforts.filter((_, i) => i !== remove),
        cursor,
      );
    }
    if ("split" in a || "merge" in a) {
      center();
      const control = solo ? picker : panels[selected].querySelector("[data-sector]");
      control.focus({ preventScroll: true });
      (solo ? settings : panels[selected]).scrollIntoView({ block: "nearest" });
    }
    if ("mapReview" in a || "courseOverview" in a) review.click();
    if (a.tab) tab(a.tab);
    if ("zoom" in a) {
      zoom = Math.min(8, Math.max(1, zoom * 2 ** Number(a.zoom)));
      sizeTrack();
      positionPins();
      q("[data-scale]").textContent = "×" + zoom;
      q('[data-zoom="-1"]').disabled = zoom === 1;
      q('[data-zoom="1"]').disabled = zoom === 8;
      center();
    }
    if ("ravito" in a) {
      openMenu(course.aid, !b.closest(".tl-profile"));
    }
    if ("closeMenu" in a) menu.close();
    if ("skip" in a) {
      for (const field of station.querySelectorAll("input")) field.checked = false;
      refreshStation();
      menu.close();
    }
    if ("sector" in a) {
      if (b.getAttribute("aria-expanded") === "true") expand(selected, false);
      else {
        selectSector(+a.sector);
        panels[selected].scrollIntoView({ block: "nearest" });
      }
    }
    if (a.add && place(a.add)) menu.close();
    if ("pin" in a) openMenu(events[+a.pin].m);
    if ("relocate" in a) beginMove(+a.relocate);
    if ("cancel" in a) cancelMove();
    if ("delete" in a) {
      if (menu?.open) menu.close();
      events.splice(+a.delete, 1);
      cancelMove();
    }
  });
  renderSectors();
  seek(0);
  redraw();
  return {
    get plan() {
      if (solo) return plan;
      return { ...plan, events: availableEvents(events, bag(), course) };
    },
    validate,
    focusMap,
    refresh(active) {
      if (menu?.open) menu.close();
      hideTip();
      editing = null;
      seek(cursor);
      redraw();
      focusMap(active);
    },
  };
}

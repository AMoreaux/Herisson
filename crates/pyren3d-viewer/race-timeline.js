import { actions, courses, scheduleIssue } from "./race-catalog.js";
import { distances } from "./course-map.js";

const km = (m) => (m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 3 }) + " km";
const signed = (n) => (n > 0 ? "+" : "") + n;
const byDistance = (a, b) => a.m - b.m;

export function makeTimeline(sectors, plan, course) {
  const saved = plan?.timeline;
  const validPace = (n) => Number.isInteger(n) && n >= 30 && n <= 95;
  const sameRoute =
    saved?.efforts?.length === sectors.length &&
    sectors.every(({ start }, i) => saved.efforts[i]?.m === start && validPace(saved.efforts[i].pace)) &&
    !scheduleIssue(saved.events, plan, course);
  const efforts = sectors.map(({ start, grade }, i) => ({
    m: start,
    pace: sameRoute
      ? saved.efforts[i].pace
      : !saved && validPace(plan?.climb) && validPace(plan.descent)
        ? start < course.summit
          ? plan.climb
          : plan.descent
        : grade > 5
          ? 62
          : 68,
  }));
  return { efforts, events: sameRoute ? saved.events.map(({ m, kind }) => ({ m, kind })) : [] };
}

function profile(points, length) {
  const d = distances(points);
  const heights = points.map((p) => p[2]);
  const low = Math.min(...heights);
  const span = Math.max(1, Math.max(...heights) - low);
  return heights.map((h, i) => ({ m: (d[i] / d.at(-1)) * length, height: (h - low) / span }));
}

// Each row occupies one unit vertically. Interpolate the elevation at every
// instruction so even two actions at the same kilometre stay on the contour.
export function logProfile(samples, markers) {
  let i = 0;
  const points = [];
  for (const [row, m] of markers.entries()) {
    const from = markers[row - 1];
    while (i + 1 < samples.length && samples[i + 1].m < m) {
      const sample = samples[++i];
      if (sample.m > from) points.push([sample.height, row - 0.5 + (sample.m - from) / (m - from)]);
    }
    const a = samples[i], b = samples[i + 1] ?? a;
    const t = (m - a.m) / (b.m - a.m || 1);
    points.push([a.height + (b.height - a.height) * t, row + 0.5]);
  }
  return points;
}

function backdrop(samples, markers) {
  const line = logProfile(samples, markers)
    .map(([height, y]) => (12 + 80 * height).toFixed(2) + "," + y.toFixed(4))
    .join(" ");
  return `<svg class="tl-relief" viewBox="0 0 100 ${markers.length}" preserveAspectRatio="none" aria-hidden="true">
    <polygon points="0,0.5 ${line} 0,${markers.length - 0.5}"/>
    <polyline points="${line}" vector-effect="non-scaling-stroke"/>
  </svg>`;
}

export function mountTimeline(form, race, route, saved) {
  const course = courses[route.id];
  const sectors = race.sectors;
  const samples = profile(route.points, course.m);
  const contour = samples
    .map(({ m, height }) => ((m / course.m) * 500).toFixed(1) + "," + (92 - height * 80).toFixed(1))
    .join(" ");
  const plan = makeTimeline(sectors, saved, course);
  const { efforts, events } = plan;
  const area = form.querySelector("[data-timeline]");
  const q = (key) => form.querySelector(key);
  const pct = (m) => (100 * m) / course.m + "%";
  const f = form.elements;
  let cursor = 0,
    selected = 0,
    editing;
  area.innerHTML = `
    <div class="tl-profile">
      <svg viewBox="0 0 500 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points="0,100 ${contour} 500,100"/>
      </svg>
      ${sectors.map((s) => `<i style="left:${pct(s.start)};width:${pct(s.end - s.start)}"></i>`).join("")}
      <b class="tl-aid" style="left:${pct(course.aid)}">R</b>
      <span data-pins></span><span class="tl-needle"></span>
      <input type="range" min="0" max="${course.m - 1}" step="1" value="0" aria-label="Position sur le profil en mètres" data-cursor>
    </div>
    <div class="tl-scale"><span>Départ</span><span>R · Eau à ${km(course.aid)}</span><span>${km(course.m)}</span></div>
    <div class="tl-tabs" role="group" aria-label="Secteurs">
    ${sectors.map((s, i) => `<button type="button" data-sector="${i}">S${i + 1}<strong></strong></button>`).join("")}
    </div>
    <div class="tl-focus">
      <b data-bounds></b><small data-grade></small>
      <label class="an-effort">Intensité du secteur <output data-effort></output><input type="range" min="30" max="95" data-intensity></label>
    </div>
    <div class="tl-place"><label>Position en km<input data-distance type="number" step="0.001" min="0" max="${(course.m - 1) / 1000}" inputmode="decimal" value="0" required></label>
      <span>Déplace le curseur sur le profil ou saisis une distance.</span>
    </div>
    <div class="tl-actions">${Object.entries(actions)
      .map(([kind, label]) => `<button type="button" data-add="${kind}">+ ${label}</button>`)
      .join("")}</div>
    <div data-moving hidden><strong></strong><div class="tl-actions"><button type="button" data-move>Déplacer ici</button><button type="button" data-cancel>Annuler</button></div></div>
    <p data-feedback aria-live="polite"></p>
    <p class="tl-note">Une prise programmée remplace l’automatisme correspondant sur toute la boucle. Touche une action dans la liste pour la déplacer.</p>
    <h3>Feuille de route</h3>
    <p data-summary></p>
    <div class="tl-log"></div>
    <p data-issue role="alert"></p>`;
  const position = q("[data-distance]");
  const slider = q("[data-cursor]");
  const level = q("[data-intensity]");
  const tabs = [...area.querySelectorAll("[data-sector]")];
  const bands = [...area.querySelectorAll(".tl-profile i")];
  const submit = q("[data-strategy] .hm-primary");

  function updatePace() {
    const pace = efforts[selected].pace;
    tabs[selected].querySelector("strong").textContent = pace + " %";
    q("[data-effort]").textContent = pace + " %";
    const line = q(`[data-pace-label="${selected}"]`);
    if (line) line.textContent = pace + " %";
  }
  function seek(m, typing = false) {
    cursor = Math.max(0, Math.min(course.m - 1, Math.round(m)));
    selected = sectors.findIndex((s) => s.end > cursor);
    const s = sectors[selected];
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
    q("[data-grade]").textContent = `${signed(s.gain)} m nets · pente moyenne ${signed(s.grade)} %`;
    level.value = efforts[selected].pace;
    updatePace();
    q("[data-feedback]").textContent = "";
  }

  function bag() {
    return {
      flasks: +f.flasks.value,
      gels: +f.gels.value,
      jacket: f.jacket.checked,
      poles: f.poles.checked,
      refill: f.refill.checked,
    };
  }
  function validate() {
    const issue = scheduleIssue(events, bag(), course);
    q("[data-issue]").textContent = issue;
    submit.disabled = !!issue || !!editing;
    return !submit.disabled;
  }
  function summary() {
    const count = (key) => events.filter((e) => e.kind === key).length;
    const drinks = count("drink");
    const gels = count("eat");
    const water = drinks
      ? drinks + (drinks === 1 ? " gorgée" : " gorgées")
      : +f.drink.value
        ? "Toutes les " + f.drink.value + " min"
        : "À la demande";
    const food = gels
      ? gels + (gels === 1 ? " gel" : " gels")
      : !+f.gels.value
        ? "Sans gel"
        : +f.fuel.value
          ? f.fuel.value + " g/h"
          : "À la demande";
    q("[data-summary]").textContent = "Eau · " + water + "   /   Alimentation · " + food;
  }
  function redraw() {
    const kit = bag();
    q("[data-pins]").innerHTML = events
      .map((e) => `<em data-type="${e.kind}" style="left:clamp(6px,${pct(e.m)},100% - 6px)"></em>`)
      .join("");
    const list = [...efforts.map((e, i) => ({ ...e, i })), { m: course.aid, aid: true }, ...events].sort(
      byDistance,
    );
    // Keep the actual aid control when rebuilding the chronological list.
    const refill = f.refill.closest("label");
    q(".tl-log").innerHTML =
      backdrop(samples, [...list.map((e) => e.m), course.m]) +
      list
        .map((e) => {
          const distance = `<span>${km(e.m)}</span>`;
          if (e.aid) return `<div class="tl-stop">${distance}<div data-stop></div></div>`;
          if (e.pace)
            return `<button type="button" data-jump="${e.i}">${distance}Secteur ${e.i + 1}<b data-pace-label="${e.i}">${e.pace} %</b></button>`;
          const label = actions[e.kind];
          return `<div class="tl-item"><button type="button" data-type="${e.kind}" data-edit="${events.indexOf(e)}" aria-label="Déplacer · ${label} à ${km(e.m)}">${distance}${label}</button><button type="button" data-delete="${events.indexOf(e)}" aria-label="Supprimer · ${label} à ${km(e.m)}">×</button></div>`;
        })
        .join("") + `<div class="tl-end"><span>${km(course.m)}</span>Arrivée</div>`;
    q("[data-stop]").append(refill);
    q(".tl-actions").hidden = !!editing;
    q("[data-moving]").hidden = !editing;
    if (editing) q("[data-moving] strong").textContent = actions[editing.kind] + " · " + km(editing.m);
    for (const button of area.querySelectorAll("[data-add]")) {
      const kind = button.dataset.add;
      button.disabled = kind.startsWith("poles")
        ? !kit.poles
        : kind.startsWith("jacket")
          ? !kit.jacket
          : kind === "eat" && !kit.gels;
    }
    const manual = (key) => events.some((e) => e.kind.startsWith(key));
    f.fuel.disabled = !kit.gels || manual("eat");
    f.drink.disabled = manual("drink");
    f.layers.disabled = !kit.jacket || manual("jacket");
    for (const input of [f.fuel, f.drink, f.layers]) input.closest("label").hidden = input.disabled;
    summary();
    validate();
  }
  function up() {
    slider.focus({ preventScroll: true });
    area.scrollIntoView({ block: "start" });
  }
  function place(kind) {
    if (!position.reportValidity()) return;
    const candidate = events
      .filter((e) => e !== editing)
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
  }
  slider.oninput = () => seek(+slider.value);
  position.oninput = () => {
    if (position.value && position.validity.valid) seek(position.valueAsNumber * 1000, true);
  };
  level.oninput = () => {
    efforts[selected].pace = +level.value;
    updatePace();
  };
  f.refill.oninput = validate;
  f.drink.oninput = f.fuel.oninput = summary;
  area.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const a = b.dataset;
    if ("sector" in a) seek(sectors[+a.sector].start);
    if ("jump" in a) {
      seek(sectors[+a.jump].start);
      up();
    }
    if (a.add) place(a.add);
    if ("edit" in a) {
      editing = events[+a.edit];
      seek(editing.m);
      redraw();
      up();
    }
    if ("move" in a) place(editing.kind);
    if ("cancel" in a || "delete" in a) {
      if ("delete" in a) events.splice(+a.delete, 1);
      editing = null;
      q("[data-feedback]").textContent = "";
      redraw();
    }
  });
  seek(0);
  redraw();
  return {
    plan,
    validate,
    refresh() {
      editing = null;
      seek(cursor);
      redraw();
    },
  };
}

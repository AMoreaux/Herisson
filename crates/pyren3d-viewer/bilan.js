import { mountAnalysis } from "./run-analysis.js";
import { accountId } from "./access.js";
import { broadcast } from "./broadcast.js";
import { raceShot } from "./race-shot.js";
import { courseMap, distances } from "./course-map.js";
import { installRaceMap } from "./mobile.js";
import {
  stageControls,
  personalRecord,
  personalImpact,
  soloRecordKey,
  soloRetryAdvice,
  soloSummary,
  soloProfile,
  thermalPeaks,
  measuredSectors,
} from "./race-results.js";
import { planComparison } from "./race-comparison.js";
import {
  decisionReport,
  mountJournal,
  mountSectorJournals,
  reportEvents,
  soloJournal,
} from "./race-journal.js";

// The renderer saves the report at the line. Removing the attribute early
// skips the rest of the camera movement and releases the report next frame.
const canvas = document.getElementById("viewport");
const finish = raceShot();
new MutationObserver(() => {
  const result = canvas.dataset.soloFinish;
  if (result) finish.finish(JSON.parse(result), () => delete canvas.dataset.soloFinish);
  else finish.clear();
}).observe(canvas, { attributeFilter: ["data-solo-finish"] });

// The Rust view owns the dialog and its axes. Reattach after an axis change.
const root = document.getElementById("sortie-bilan");
const labels = [
  "Intensité demandée",
  "Effort",
  "Réserve intense",
  "Cardio",
  "Jambes",
  "Bras",
  "Mental",
  "Digestion",
  "Thermique",
  "Centrale",
  "Périphérique",
  "Métabolique",
];
const colors = [
  "#ffa46e",
  "#6fdcfe",
  "#9ae4a7",
  "#ff8787",
  "#ffbd69",
  "#91cfff",
  "#caabff",
  "#61e1b5",
  "#f99acc",
  "#c1a8ff",
  "#ffba76",
  "#6fdcbb",
];
let selection = "overview";
const stamp = (t) =>
  [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
    .map((x, i) => String(x).padStart(i ? 2 : 1, "0"))
    .join(":");

function enhanceLegacyChart(chart) {
  const series = JSON.parse(chart.dataset.series);
  const curves = JSON.parse(chart.dataset.curves);
  const endurance = JSON.parse(chart.dataset.endurance || "null");
  const longRun = endurance?.length > 0 && endurance.length === curves?.length;
  if (longRun) curves.forEach((row, i) => row.push(...endurance[i]));
  const incidents = JSON.parse(chart.dataset.incidents || "null");
  const entries = soloJournal(reportEvents(JSON.parse(chart.dataset.events)), incidents);
  if (incidents) chart.insertAdjacentHTML("afterend", decisionReport(incidents));
  const byTime = chart.querySelector('[data-v="temps"]').ariaPressed === "true";
  const axis = byTime ? 1 : 0;
  const max = Math.max(series.at(-1)[axis], 1);
  const x = (i) => series[i][axis] / max;
  const svg = chart.querySelector("svg");
  const legend = chart.querySelector(".so-legend");
  const original = legend.cloneNode(true);
  const base = [...svg.querySelectorAll("path")];
  const title = chart.querySelector(".so-k");
  const originalTitle = title.textContent;
  const switcher = document.createElement("select");
  switcher.setAttribute("aria-label", "Courbes du bilan");
  switcher.add(new Option("Vue générale", "overview"));
  if (curves?.length === series.length) {
    switcher.add(new Option("Intensité et effort", "effort"));
    switcher.add(new Option("Réserve intense", "reserve"));
    switcher.add(new Option("Fatigues immédiates", "all"));
    if (longRun) switcher.add(new Option("Fatigue de longue durée", "long"));
    labels
      .slice(3, longRun ? 12 : 9)
      .forEach((label, i) => switcher.add(new Option("Fatigue · " + label, i + 3)));
    title.replaceWith(switcher);
    if (![...switcher.options].some((opt) => opt.value === selection)) selection = "overview";
    switcher.value = selection;
  } else selection = "overview";

  const plot = document.createElement("div");
  plot.className = "db-plot";
  svg.before(plot);
  plot.append(svg);
  const status = document.createElement("div");
  status.className = "db-read";
  chart.append(status);
  const cursor = document.createElement("div");
  cursor.className = "db-cursor";
  plot.append(cursor);
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = 0;
  slider.max = series.length - 1;
  slider.className = "db-scrub";
  slider.setAttribute("aria-label", "Explorer les mesures du parcours");
  plot.after(slider);
  chart.querySelector(".so-chart-f").hidden = true;
  let active = [],
    index = series.length - 1;
  function show(i) {
    index = i;
    const [d, t, h, hr, fuel] = series[i];
    cursor.style.left = 100 * x(i) + "%";
    slider.value = i;
    const values = active.length
      ? active.map((k) => labels[k] + " " + curves[i][k] + " %")
      : [Math.round(h) + " m", Math.round(hr) + " bpm", "Énergie " + Math.round(fuel * 100) + " %"];
    status.textContent = [stamp(t), (d / 1000).toFixed(2).replace(".", ",") + " km", ...values].join(
      "   ·   ",
    );
    slider.setAttribute("aria-valuetext", status.textContent);
  }
  function draw() {
    active = { overview: [], effort: [0, 1], reserve: [2], all: [3, 4, 5, 6, 7, 8], long: [9, 10, 11] }[
      selection
    ] ?? [Number(selection)];
    svg.querySelectorAll(".db-line").forEach((el) => el.remove());
    base.forEach((el) => (el.style.display = active.length ? "none" : ""));
    legend.replaceChildren(...original.cloneNode(true).childNodes);
    if (active.length) {
      legend.replaceChildren();
      for (const k of active) {
        const path = document.createElementNS(svg.namespaceURI, "path");
        path.setAttribute("class", "db-line");
        path.setAttribute("stroke", colors[k]);
        path.setAttribute(
          "d",
          curves
            .map(
              (row, i) => (i ? "L" : "M") + (560 * x(i)).toFixed(1) + "," + (114 - 1.08 * row[k]).toFixed(1),
            )
            .join(" "),
        );
        svg.append(path);
        const key = document.createElement("i");
        key.style.background = colors[k];
        legend.append(key, labels[k]);
      }
    }
    svg.setAttribute("aria-label", active.length ? legend.textContent + " en pourcentage" : originalTitle);
    show(index);
  }
  switcher.onchange = () => {
    selection = switcher.value;
    draw();
  };
  slider.oninput = () => show(slider.valueAsNumber);
  plot.onpointermove = (e) => {
    const rect = plot.getBoundingClientRect();
    const at = (e.clientX - rect.left) / rect.width;
    let i = series.findIndex((_, j) => x(j) >= at);
    if (i < 0) i = series.length - 1;
    if (i > 0 && at - x(i - 1) < x(i) - at) i--;
    show(i);
  };
  if (entries.length) {
    const fallback = root.querySelector(".so-events");
    if (fallback) {
      fallback.hidden = true;
      fallback.closest("details").querySelector("summary").textContent = "Comparaison des traces";
    }
    const jump = (t) => {
      const i = series.findIndex((r) => r[1] >= t);
      show(i < 0 ? series.length - 1 : i);
      slider.focus({ preventScroll: true });
      chart.scrollIntoView({ block: "nearest" });
    };
    let last = -1;
    for (const event of [...entries].reverse()) {
      const i = series.findIndex((r) => r[1] >= event.at);
      const at = x(i < 0 ? series.length - 1 : i);
      const label = stamp(event.at) + " · " + event.text;
      // Keep every event in the journal, including coincident stops.
      if (at - last < 0.026) continue;
      last = at;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "db-pin";
      button.style.left = 100 * at + "%";
      button.title = label;
      button.setAttribute("aria-label", label);
      button.onclick = () => jump(event.at);
      plot.append(button);
    }
    const log = document.createElement("section");
    log.className = "db-journal";
    chart.after(log);
    const action = { label: "Voir sur la courbe", activate: (e) => jump(e.at) };
    mountSectorJournals(root, entries, action);
    const journal = mountJournal(log, {
      categories: incidents ? ["me", "decisions", "actions", "race", "weather"] : ["me", "race", "weather"],
      initial: "mini",
      actionFor: () => action,
      activate: action.activate,
    });
    journal.update(entries);
  }
  draw();
}

const clock = (seconds) => stamp(seconds).padStart(8, "0");
const icon = (id) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${id}"/></svg>`;

function mountResults(dialog, report, showAnalysis) {
  const mobile = document.body.hasAttribute("data-mobile");
  const narrow = matchMedia("(max-width:970px)");
  const controller = new AbortController();
  const { signal } = controller;
  const route = report.replay;
  const q = (s) => dialog.querySelector(s);
  const title = q(".so-bt"),
    subtitle = q(".so-bsub"),
    close = q(".so-close");
  const body = q(".so-body"),
    actions = q(".so-foot"),
    chart = q(".so-chart");
  const entries = soloJournal(reportEvents(report.events), report.incidents);
  const record = report.demo ? "" : personalRecord(soloRecordKey(report, accountId()), report.seconds, clock, true);
  const series = JSON.parse(chart?.dataset.series || "[]");
  const tabs = [
    ["run", "flag-3", "Bilan"],
    ["analysis", "gauge", "Analyse"],
    ...(route ? [["map", "map", "Replay"]] : []),
    ...(entries.length ? [["journal", "clock", "Journal"]] : []),
  ];
  dialog.id = "solo-results";
  dialog.className = "is-live aneto";
  dialog.classList.toggle("saved-results", !route);
  dialog.innerHTML = `<header class="tv-title"><h1 id="so-bt"></h1>
      <button class="result-more" aria-label="Options du bilan" popovertarget="result-actions">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h.2M12 12h.2M19 12h.2" stroke-width="4"/></svg>
      </button></header>
    <nav class="result-nav" aria-label="Bilan de la sortie">${tabs.map(([k,g,text]) =>
      `<button data-pane="${k}">${icon(g)}${text}</button>`).join("")}</nav>
    <section class="tv-stage">
      ${route ? `<div class="hm-relief"><canvas class="race-map" aria-label="Parcours de la sortie"></canvas>
      <div class="hm-loading" role="status">Chargement du relief…</div><div class="race-scale"></div>
      <canvas class="race-chart" aria-label="Profil de la course"></canvas>
      <small>© IGN / CNIG · Copernicus · © OpenStreetMap</small></div>${stageControls(mobile, report.seconds)}` : ""}
    </section>
    <aside class="tv-rail">
      <section class="tv-run">
        <h2>${icon(report.completed ? "check" : "flag-3")}<span></span></h2>
        <p data-reason></p>
        <p data-advice></p>
        ${soloSummary(report, clock)}
        ${record}
        <div class="result-links"></div>
      </section>
    </aside>
    <section class="solo-analysis" aria-label="Analyse de la sortie" hidden>
      <div class="result-topics" role="group" aria-label="Rubriques de l’analyse"></div>
      <select aria-label="Rubrique de l’analyse"></select>
    </section>`;
  const stage = q(".tv-stage"), rail = q(".tv-rail"), analysis = q(".solo-analysis");
  q(".tv-title").prepend(close);
  close.innerHTML = icon("arrow-left");
  close.title = "Fermer le bilan";
  q("h1").textContent = (report.demo ? "Profil fictif · " : "") + title.textContent;
  if (report.demo) {
    actions.querySelector('[data-so="delete-bilan"]')?.remove();
    actions.querySelector('[data-so="export"]')?.remove();
    q(".result-links").insertAdjacentHTML("beforebegin", "<p>Essai avec un profil fictif · Bilan non enregistré</p>");
  }
  if (route && report.retry) {
    const retry = document.createElement("button");
    retry.innerHTML = `Refaire ce parcours${icon("chevron-right")}`;
    retry.addEventListener("click", () => {
      // Let the viewer finish its transition from #explorer to #accueil.
      // An earlier change of hash would be rejected by the session guard.
      window.addEventListener("hashchange", () => {
        if (location.hash === "#accueil") document.getElementById("course").prepareAgain(report.retry);
      }, { once: true });
      close.click();
    }, { signal });
    q(".result-links").append(retry);
  }
  q("h2 span").textContent = report.completed ? "Arrivée" :
    subtitle.querySelector(".so-state")?.textContent || "Sortie écourtée";
  q("[data-reason]").textContent = report.reason || "";
  q("[data-advice]").textContent = soloRetryAdvice(report);
  q(".result-stats").insertAdjacentHTML("beforebegin", soloProfile(series));
  actions.id = "result-actions";
  actions.setAttribute("popover", "auto");
  actions.querySelector('[data-so="close-bilan"]').remove();
  dialog.append(actions);

  // The analytical views reuse the original report sections and actions. The
  // non-enhanced report still works for older saves without an analysis.
  const selector = q(".solo-analysis > select");
  function topic(id, name) {
    const panel = document.createElement("section");
    panel.dataset.topic = id;
    panel.setAttribute("aria-label", name);
    analysis.append(panel);
    selector.add(new Option(name, id));
    const button = document.createElement("button");
    button.dataset.section = id;
    button.textContent = name;
    q(".result-topics").append(button);
    return panel;
  }
  function showTopic(id) {
    selector.value = id;
    for (const panel of analysis.querySelectorAll("[data-topic]")) panel.hidden = panel.dataset.topic !== id;
    for (const b of analysis.querySelectorAll("[data-section]"))
      b.setAttribute("aria-pressed", b.dataset.section === id);
    analysis.scrollTop = 0;
  }
  selector.onchange = () => showTopic(selector.value);
  const move = (parent, ...nodes) => parent.append(...nodes.filter(Boolean));
  function unpack(parent, el) {
    const heading = document.createElement("h3");
    heading.textContent = el.querySelector("summary").textContent;
    parent.append(heading, ...Array.from(el.children).slice(1));
    el.remove();
  }
  let jump;
  if (series.length) {
    const curves = JSON.parse(chart.dataset.curves || "null");
    const endurance = JSON.parse(chart.dataset.endurance || "null");
    const panel = topic("curves", "Courbes");
    const graph = document.createElement("section");
    panel.append(graph);
    jump = mountAnalysis(graph, series.map((sample,i) => [sample, curves?.[i], endurance?.[i]]), entries);
    chart.remove();
    move(panel, body.querySelector(".so-figs"));
  }
  const plan = topic("plan", "Stratégie");
  plan.innerHTML = (report.completed ? planComparison(report.comparison) : "") + measuredSectors(report, clock);
  body.querySelector("[data-plan-comparison]")?.remove();
  move(plan, body.querySelector(".db-plan"));
  const stops = body.querySelector('[data-report="stops"]');
  if (stops) unpack(plan, stops);
  plan.insertAdjacentHTML("beforeend", personalImpact(report.incidents));
  const sectors = plan.querySelector(".plan-sectors");
  if (sectors) {
    const splits = topic("sectors", "Secteurs");
    splits.classList.add("plan-comparison", "plan-sectors");
    unpack(splits, sectors);
    plan.querySelector(".plan-comparison:empty")?.remove();
  }
  const athlete = topic("body", "État physique");
  move(athlete, body.querySelector(".db-brief"));
  const physiology = body.querySelector('[data-report="body"]');
  if (physiology) {
    physiology.querySelector("summary").remove();
    athlete.append(...physiology.children);
    physiology.remove();
  }
  const peaks = thermalPeaks(report.thermalSectors);
  if (peaks) athlete.insertAdjacentHTML("beforeend",
    `<section class="plan-comparison"><h3>Pics de fatigue thermique par secteur</h3>${peaks}</section>`);
  const course = topic("route", "Parcours");
  move(course, subtitle, athlete.querySelector('[data-report="play"]'),
    athlete.querySelector('[data-report="conditions"]'), body.querySelector(".so-credit"));
  const traces = body.querySelector('[data-report="route"]');
  if (traces) {
    traces.querySelector("summary").remove();
    if (entries.length) traces.querySelector(".so-events")?.remove();
    traces.replaceWith(...traces.children);
  }
  course.append(...body.children);
  showTopic(selector.value);
  for (const [id, label] of [[sectors ? "sectors" : "plan", sectors ? "Temps par secteur" : "Stratégie"],
    [series.length ? "curves" : "body", series.length ? "Explorer les courbes" : "État physique"]]) {
    q(".result-links").insertAdjacentHTML("beforeend",
      `<button data-open-topic="${id}">${label}${icon("chevron-right")}</button>`);
  }

  let scene, board;
  const viewport = document.getElementById("viewport");
  if (route) {
    const d = distances(route.points);
    const peak = route.points.reduce((a, b) => (a[2] >= b[2] ? a : b));
    board = courseMap(dialog, null, { preview: true, atlas: true });
    board.set(
      route.points,
      [{ x: peak[0], y: peak[1], alt: peak[2], kind: "sommet", name: "Point haut" }],
      null,
      route.grid,
    );
    if (route.aid) {
      const i = d.findIndex((m) => m >= (route.aid / route.m) * d.at(-1));
      if (i >= 0) board.hydration([{ pos: route.points[i], label: "R" }]);
    }
    const notify = (message) => {
      q("[data-weather]").textContent = message;
    };
    scene = broadcast({
      root: dialog,
      route,
      d,
      board,
      mobile,
      loadViewer: async () => {},
      notify,
      clock,
      initialCamera: "map",
    });
    if (mobile) {
      // The 3D viewer projects the marker even when the map is panned.
      const marker = document.createElement("div");
      marker.id = "aneto-labels";
      marker.setAttribute("aria-hidden", "true");
      marker.innerHTML =
        '<span style="transform:var(--bib-0,translate(-500px,-500px)) translate(-50%,-50%)"></span>';
      stage.prepend(marker);
      installRaceMap(stage, signal, (camera) => {
        marker.hidden = camera !== "map";
        scene.setMobileCamera(camera);
      });
    }
    scene.update({
      solo: true,
      gestures: route.gestures,
      phase: "finished",
      now: Date.now(),
      start: report.start,
      me: { plan: { flasks: route.flasks } },
      rows: [
        {
          me: true,
          bib: 0,
          name: "Mon coureur",
          time: report.seconds,
          m: report.distance,
          status: report.completed ? "finished" : "out",
          trace: route.trace,
        },
      ],
    });
  }
  function pane(key) {
    if (key === "map" && !narrow.matches) key = "run";
    dialog.dataset.screen = key;
    analysis.hidden = key !== "analysis";
    q(".tv-run").hidden = key !== "run";
    log.hidden = key !== "journal";
    for (const b of dialog.querySelectorAll("[data-pane]"))
      b.setAttribute("aria-pressed", b.dataset.pane === key);
    if (mobile) viewport.toggleAttribute("data-sheet", narrow.matches && key !== "map");
    rail.scrollTop = 0;
  }
  const log = document.createElement("section");
  log.className = "tv-journal";
  rail.append(log);
  const action = scene || jump ? {
    label: scene ? "Revoir ce moment" : "Voir sur la courbe",
    activate(e) {
      if (scene) {
        scene.seek(e.at);
        if (narrow.matches) pane("map");
        else if (!analysis.hidden) pane("journal");
        q("[data-scrub]").focus({ preventScroll: true });
      } else {
        pane("analysis");
        showTopic("curves");
        jump(e.at);
      }
    },
  } : null;
  const journal = mountJournal(log, {
    categories: ["decisions", "actions", "race", "weather"].filter(key =>
      entries.some(e => e.tags.includes(key))),
    actionFor: () => action,
    activate: action?.activate,
    initial: "full",
  });
  journal.update(entries);
  mountSectorJournals(dialog, entries, action);
  narrow.addEventListener("change", () => pane(dialog.dataset.screen), { signal });
  dialog.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (actions.matches(":popover-open")) {
      e.stopPropagation();
      actions.hidePopover();
      q(".result-more").focus();
    } else if (dialog.dataset.screen !== "run") {
      e.stopPropagation();
      pane("run");
      q('[data-pane="run"]').focus();
    }
  }, { signal });
  dialog.addEventListener(
    "input",
    (e) => {
      if (e.target.hasAttribute("data-scrub")) scene.seek(+e.target.value);
    },
    { signal },
  );
  dialog.addEventListener(
    "click",
    (e) => {
      const button = e.target.closest("button");
      if (!button) return;
      if (button.dataset.pane) pane(button.dataset.pane);
      if (button.dataset.section) showTopic(button.dataset.section);
      if (button.dataset.openTopic) {
        pane("analysis");
        showTopic(button.dataset.openTopic);
        (narrow.matches ? selector : q('.result-topics [aria-pressed="true"]')).focus({preventScroll:true});
      }
      if (actions.contains(button)) actions.hidePopover();
      scene?.action(button);
    },
    { signal },
  );
  pane(showAnalysis ? "analysis" : "run");
  close.focus({ preventScroll: true });
  return () => {
    controller.abort();
    scene?.destroy();
    board?.destroy();
    viewport.removeAttribute("data-sheet");
    dialog.remove();
  };
}

let active, dispose;
if (root)
  new MutationObserver(() => {
    const dialog = root.hidden ? null : root.firstElementChild;
    if (dialog === active) return;
    const reopen = active?.dataset.screen === "analysis";
    dispose?.();
    dispose = null;
    active = dialog;
    if (!dialog) {
      selection = "overview";
      if (root.hidden && location.hash === "#bilan") location.replace("#courses");
      return;
    }
    const report = JSON.parse(window.pyren3dCourse?.(JSON.stringify({ action: "hud-results" })) || "null");
    if (report?.seconds) {
      dispose = mountResults(dialog, report, reopen);
      return;
    }
    // Old saved outings may predate the simulation analysis.
    const placeholder = root.querySelector("[data-plan-comparison]");
    if (placeholder) placeholder.innerHTML = planComparison(JSON.parse(placeholder.dataset.planComparison));
    const chart = root.querySelector(".so-chart[data-series]");
    if (chart) enhanceLegacyChart(chart);
  }).observe(root, { childList: true, attributes: true, attributeFilter: ["hidden"] });

import { planComparison } from "./race-comparison.js";
import { decisionReport, mountJournal, mountSectorJournals, reportEvents, soloJournal } from "./race-journal.js";

// The Rust view owns the dialog and its axes. Reattach after an axis change.
const root = document.getElementById("sortie-bilan");
const labels = ["Intensité demandée", "Effort", "Réserve intense", "Cardio", "Jambes", "Bras", "Mental", "Digestion", "Thermique", "Centrale", "Périphérique", "Métabolique"];
const colors = ["#ffa46e", "#6fdcfe", "#9ae4a7", "#ff8787", "#ffbd69", "#91cfff", "#caabff", "#61e1b5", "#f99acc", "#c1a8ff", "#ffba76", "#6fdcbb"];
let selection = "overview";
const stamp = t => [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60]
  .map((x,i) => String(x).padStart(i ? 2 : 1,"0")).join(":");

function enhance(chart) {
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
  const x = i => series[i][axis] / max;
  const svg = chart.querySelector("svg");
  const legend = chart.querySelector(".so-legend");
  const original = legend.cloneNode(true);
  const base = [...svg.querySelectorAll("path")];
  const title = chart.querySelector(".so-k");
  const originalTitle = title.textContent;
  const switcher = document.createElement("select");
  switcher.setAttribute("aria-label", "Courbes du bilan");
  switcher.add(new Option("Vue générale","overview"));
  if (curves?.length === series.length) {
    switcher.add(new Option("Intensité et effort","effort"));
    switcher.add(new Option("Réserve intense","reserve"));
    switcher.add(new Option("Fatigues immédiates","all"));
    if (longRun) switcher.add(new Option("Fatigue de longue durée","long"));
    labels.slice(3, longRun ? 12 : 9).forEach((label,i) => switcher.add(new Option("Fatigue · " + label,i+3)));
    title.replaceWith(switcher);
    if (![...switcher.options].some(opt => opt.value === selection)) selection = "overview";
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
  slider.setAttribute("aria-label","Explorer les mesures du parcours");
  plot.after(slider);
  chart.querySelector(".so-chart-f").hidden = true;
  let active = [], index = series.length - 1;
  function show(i) {
    index = i;
    const [d,t,h,hr,fuel] = series[i];
    cursor.style.left = 100*x(i) + "%";
    slider.value = i;
    const values = active.length ? active.map(k => labels[k] + " " + curves[i][k] + " %")
      : [Math.round(h) + " m", Math.round(hr) + " bpm", "Énergie " + Math.round(fuel*100) + " %"];
    status.textContent = [stamp(t), (d/1000).toFixed(2).replace(".",",") + " km", ...values].join("   ·   ");
    slider.setAttribute("aria-valuetext",status.textContent);
  }
  function draw() {
    active = {overview:[],effort:[0,1],reserve:[2],all:[3,4,5,6,7,8],long:[9,10,11]}[selection] ?? [Number(selection)];
    svg.querySelectorAll(".db-line").forEach(el => el.remove());
    base.forEach(el => el.style.display = active.length ? "none" : "");
    legend.replaceChildren(...original.cloneNode(true).childNodes);
    if (active.length) {
      legend.replaceChildren();
      for (const k of active) {
        const path = document.createElementNS(svg.namespaceURI,"path");
        path.setAttribute("class","db-line");
        path.setAttribute("stroke",colors[k]);
        path.setAttribute("d",curves.map((row,i) => (i ? "L" : "M") + (560*x(i)).toFixed(1) + "," + (114-1.08*row[k]).toFixed(1)).join(" "));
        svg.append(path);
        const key = document.createElement("i");
        key.style.background = colors[k];
        legend.append(key,labels[k]);
      }
    }
    svg.setAttribute("aria-label",active.length ? legend.textContent + " en pourcentage" : originalTitle);
    show(index);
  }
  switcher.onchange = () => {selection = switcher.value;draw();};
  slider.oninput = () => show(slider.valueAsNumber);
  plot.onpointermove = e => {
    const rect = plot.getBoundingClientRect();
    const at = (e.clientX-rect.left)/rect.width;
    let i = series.findIndex((_,j) => x(j)>=at);
    if (i<0) i = series.length-1;
    if (i>0 && at-x(i-1)<x(i)-at) i--;
    show(i);
  };
  if (entries.length) {
    const log = document.createElement("section");
    log.className = "db-journal";
    chart.after(log);
    const fallback = root.querySelector(".so-events");
    if (fallback) {
      fallback.hidden = true;
      fallback.closest("details").querySelector("summary").textContent = "Comparaison des traces";
    }
    const jump = t => {
      const i = series.findIndex(r=>r[1]>=t);
      show(i<0 ? series.length-1 : i);
      slider.focus({ preventScroll: true });
      chart.scrollIntoView({ block: "nearest" });
    };
    let last = -1;
    for (const event of [...entries].reverse()) {
      const i = series.findIndex(r=>r[1]>=event.at);
      const at = x(i<0 ? series.length-1 : i);
      const label = stamp(event.at) + " · " + event.text;
      // Keep every event in the journal, including coincident stops.
      if (at-last < 0.026) continue;
      last = at;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "db-pin";
      button.style.left = 100*at + "%";
      button.title = label;
      button.setAttribute("aria-label",label);
      button.onclick = () => jump(event.at);
      plot.append(button);
    }
    const action = { label: "Voir sur le profil", activate: e => jump(e.at) };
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
if (root) new MutationObserver(() => {
  const placeholder = root.querySelector("[data-plan-comparison]");
  if (placeholder) {
    const comparison = JSON.parse(placeholder.dataset.planComparison);
    placeholder.removeAttribute("data-plan-comparison");
    placeholder.innerHTML = planComparison(comparison);
  }
  const chart = root.querySelector(".so-chart[data-series]");
  if (!chart) selection = "overview";
  else if (!chart.querySelector(".db-plot")) enhance(chart);
}).observe(root,{childList:true,subtree:true});

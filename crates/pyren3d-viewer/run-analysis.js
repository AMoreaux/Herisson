// Both reports use metres, elapsed seconds, altitude, bpm and glycogen fraction,
// followed by the solo engine's effort and fatigue percentages.
const fmt = n => n.toLocaleString("fr-FR", {maximumFractionDigits: 2});
const km = d => fmt(d / 1000) + " km";
const clock = t => [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t % 60)]
  .map(n => String(n).padStart(2, "0")).join(":");
const colors = ["#ff8960", "#62dafa", "#b3a5ff"];
const names = ["Distance", "Temps", "Altitude", "Fréquence cardiaque", "Glycogène restant",
  "Intensité demandée", "Effort réel", "Réserve intense", "Cardio", "Jambes", "Bras",
  "Mental", "Fatigue digestive", "Thermique", "Centrale", "Périphérique", "Métabolique"];
const unit = i => i === 3 ? " bpm" : i === 2 ? " m" : " %";

export function reportRows(points) {
  return points.map(([[d,t,h,hr,fuel], curves, endurance]) =>
    [d, t, h, hr, fuel * 100, ...(curves ?? []), ...(endurance ?? [])]);
}

export function reportStats(rows, i) {
  const values = rows.map(row => row[i]);
  let sum = 0;
  for (let j = 1; j < rows.length; j++)
    sum += (values[j] + values[j-1]) / 2 * (rows[j][1] - rows[j-1][1]);
  const duration = rows.at(-1)[1] - rows[0][1];
  return { low: Math.min(...values), high: Math.max(...values),
    mean: duration > 0 ? sum / duration : values[0] };
}

export function mountAnalysis(host, points, events = []) {
  const rows = reportRows(points);
  if (!rows.length) return;
  const last = rows.at(-1);
  const views = [
    ["Cardio", [3]], ["Effort", [5,6]], ["Énergie", [4,7]], ["Fatigue", [8,9,11]],
    ["Altitude", [2]], ["Muscles", [9,10]], ["Digestion et température", [12,13]],
    ["Endurance", [14,15,16]],
  ].filter(([, keys]) => keys.every(k => rows.every(row => Number.isFinite(row[k]))));
  let axis = 1, index = rows.length - 1, view = 0;
  const q = sel => host.querySelector(sel);
  host.classList.add("run-curves");
  host.innerHTML = `<div class="run-axes"><h3>Mesures de course</h3>
    <div role="group" aria-label="Axe horizontal"><button type="button" data-axis="1">Temps</button><button type="button" data-axis="0">Distance</button></div></div>
    <div class="run-modes" role="group" aria-label="Courbes">${views.slice(0,4).map(([name],i) =>
      `<button type="button" data-mode="${i}">${name}</button>`).join("")}</div>
    <div class="run-metrics"></div>
    <div class="run-plot"><svg viewBox="0 0 640 180" preserveAspectRatio="none" role="img"></svg>
      <span class="run-max"></span><span class="run-min"></span><div class="run-pointer"></div></div>
    <div class="run-labels"></div>
    <input type="range" min="0" max="${rows.length-1}" aria-label="Explorer les mesures du parcours">
    <div class="run-values"></div>
    <span class="run-event" role="status"></span>
    <select aria-label="Autres courbes"><option value="" disabled>Autres courbes</option>${views.slice(4).map(([name],i) => `<option value="${i+4}">${name}</option>`).join("")}</select>`;
  const svg = q("svg"), plot = q(".run-plot"), slider = q("input");
  const x = row => row[axis] / Math.max(1, last[axis]);
  function show(i) {
    index = i;
    q(".run-event").textContent = "";
    const row = rows[i];
    slider.value = i;
    q(".run-pointer").style.left = x(row)*100 + "%";
    const text = clock(row[1]) + " · " + km(row[0]);
    const values = views[view][1].map(k => names[k] + " " + Math.round(row[k]) + unit(k));
    q(".run-values").innerHTML = `<b>${text}</b>${values.map((v,j) =>
      `<span style="color:${colors[j]}">${v}</span>`).join("")}`;
    slider.setAttribute("aria-valuetext", [text, ...values].join(", "));
  }
  function draw() {
    const [name, keys] = views[view];
    const k = keys[0], stats = reportStats(rows,k);
    const low = k < 4 ? Math.floor((stats.low-1)/10)*10 : 0;
    const high = k < 4 ? Math.ceil((stats.high+1)/10)*10 : 100;
    q("select").value = view < 4 ? "" : view;
    q("select").hidden = views.length <= 4;
    for (const b of host.querySelectorAll("[data-mode]"))
      b.setAttribute("aria-pressed", String(+b.dataset.mode === view));
    for (const b of host.querySelectorAll("[data-axis]"))
      b.setAttribute("aria-pressed", String(+b.dataset.axis === axis));
    q(".run-min").textContent = low + unit(k);
    q(".run-max").textContent = high + unit(k);
    q(".run-metrics").innerHTML = keys.map((id,j) => {
      const { mean, high } = reportStats(rows,id);
      return `<div><b style="color:${colors[j]}">${names[id]}</b>
        <span>Moy. <strong>${Math.round(mean)}${unit(id)}</strong></span>
        <span>Max. <strong>${Math.round(high)}${unit(id)}</strong></span></div>`;
    }).join("");
    svg.setAttribute("aria-label", name + (axis ? " selon le temps" : " selon la distance"));
    svg.innerHTML = keys.map((id,j) => {
      const line = rows.map(row => (x(row)*640).toFixed(2)+","+((high-row[id])*180/(high-low)).toFixed(2)).join(" ");
      return `<polyline points="${line}" fill="none" stroke="${colors[j]}" stroke-width="2.25" vector-effect="non-scaling-stroke"/>`;
    }).join("");
    q(".run-labels").innerHTML = [0,.5,1].map(f => `<span>${(axis ? clock : km)(last[axis]*f)}</span>`).join("");
    plot.querySelectorAll(".run-mark").forEach(el => el.remove());
    let previous = -1;
    for (const event of [...events].sort((a,b) => a.at-b.at)) {
      const i = rows.findIndex(row => row[1] >= event.at);
      if (i < 0 || x(rows[i])-previous < .08) continue;
      const mark = document.createElement("button");
      mark.type = "button";
      mark.className = "run-mark";
      previous = x(rows[i]);
      mark.style.left = previous * 100 + "%";
      mark.title = clock(event.at) + " · " + event.text;
      mark.setAttribute("aria-label",mark.title);
      mark.onclick = () => {
        show(i);
        q(".run-event").textContent = mark.title;
      };
      plot.append(mark);
    }
    show(index);
  }
  q("select").onchange = e => { view = +e.target.value; draw(); };
  for (const b of host.querySelectorAll("[data-mode]")) b.onclick = () => { view = +b.dataset.mode; draw(); };
  for (const b of host.querySelectorAll("[data-axis]")) b.onclick = () => { axis = +b.dataset.axis; draw(); };
  q('[data-axis="0"]').disabled = !last[0];
  slider.oninput = () => show(slider.valueAsNumber);
  function seek(e) {
    if (e.target.closest(".run-mark")) return;
    const box = plot.getBoundingClientRect();
    const position = (e.clientX-box.left)/box.width;
    let i = rows.findIndex(row => x(row) >= position);
    if (i < 0) i = rows.length-1;
    if (i && position-x(rows[i-1]) < x(rows[i])-position) i--;
    show(i);
  }
  plot.onpointerdown = plot.onpointermove = seek;
  draw();
  return t => {
    const i = rows.findIndex(row => row[1] >= t);
    show(i < 0 ? rows.length-1 : i);
    host.scrollIntoView({block:"nearest"});
    slider.focus({preventScroll:true});
  };
}

// All levels come from the runner's private frame, including the 60 s reference.
// The signed hydration scale is relative to the engine's deficit threshold.
const paths = {
  water: "M12 2Q5 11 5 15a7 7 0 0 0 14 0q0-4-7-13Z",
  carbs: "M14 2 4 14h7l-1 8 10-13h-7z",
  gut: "M9 2v5c0 3 3 5 1 7-2 2-6 1-7 6l3 2c1-3 3-3 5-2 6 3 11-2 10-8-1-5-5-5-6-4-2 1-2-2-2-6Z",
  comfort: "M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 10v8m6-12h2m-2 4h2",
  fresh: "M2 12h5l3-9 4 18 3-9h5",
  cardio: "M3 9C1 4 8 1 12 6c4-5 11-2 9 3M5 15l7 6 7-6M2 12h6l2-4 4 8 2-4h6",
  legs: "M4 13c-1-3-2-9 2-9s5 5 4 9H4ZM5 16h5v2a2.5 2.5 0 0 1-5 0zM14 10c-1-4 0-9 4-9s3 6 2 9h-6ZM14 13h5v2a2.5 2.5 0 0 1-5 0z",
  arms: "M7 13 9 8 7 6l2-2 3 2 2-2-4-2H6L2 14l2 5c5 3 14 2 17-2 2-4-1-8-5-7-2 0-3 1-4 3-2-1-4-1-5 0Z",
  mental: "M12 5a4 4 0 0 0-8 1v2a5 5 0 0 0 0 8 4 4 0 0 0 8 3V5a4 4 0 0 1 8 1v2a5 5 0 0 1 0 8 4 4 0 0 1-8 3M4 8l3 1m13-1-3 1M8 14l-2 2m10-2 2 2",
  reserve: "M3 18a10 10 0 1 1 18 0H3ZM12 14l5-6M6 12h1m5-6v1m5 5h1",
  heart: "M12 21 3 12C-2 4 8 1 12 7c4-6 14-3 9 5Z",
};
const icon = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const groups = { cardio: "Cardio", legs: "Jambes", arms: "Bras", mental: "Mental" };
const digestion = {
  comfortable: "Confort",
  bloating: "Ballonnements",
  nausea: "Nausées",
  vomiting: "Vomissements",
  recovering: "Récupération",
};
const clothing = { froid: "Froid", confort: "Confort", chaud: "Chaud" };
const thermalCauses = {
  ambient: "Air ambiant",
  layers: "Tenue trop chaude",
  wet: "Vêtements mouillés",
  insulation: "Isolation faible",
  recovery: "Récupération",
  neutral: "Équilibre",
};
const percent = (level) => Math.round(level / 10) + " %";
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toLocaleString("fr-FR");
const weakest = (levels) => Object.keys(groups).reduce((a, b) => levels[a] <= levels[b] ? a : b);

function trend(now, before, axis, threshold = 3) {
  // Ignore tiny fluctuations below 0.3 percentage point in a minute.
  if (before == null || now == null || Math.abs(now - before) < threshold) return "";
  const up = now > before;
  const direction = axis ? axis[Number(up)] : up ? "En hausse" : "En baisse";
  const label = direction + " sur 1 min";
  return `<span class="tv-trend" role="img" aria-label="${label}" title="${label}">${axis ? (up ? "→" : "←") : (up ? "↗" : "↘")}</span>`;
}

function thermalReading(levels) {
  const t = levels?.thermal;
  return t && [t.heat, t.cold].every(n => Number.isFinite(n) && n >= 0 && n <= 1000) ? t : null;
}

function thermalGauge(current, previous) {
  const t = thermalReading(current);
  if (!t) {
    // Older frames only have a clothing category. Keep its label and
    // direction, without implying a measured position on the new scale.
    const rank = { froid: -1, confort: 0, chaud: 1 };
    return gauge("comfort", "Thermique", clothing[current.comfort] ?? "En attente",
      trend(rank[current.comfort], rank[previous?.comfort], ["Plus froid", "Plus chaud"], 1),
      '<div aria-hidden="true" class="tv-track"></div>');
  }
  const prior = thermalReading(previous);
  // Compare the same component even after a switch from heat to cold.
  // A residual load must never cancel the other side of the scale.
  const dominant = t.cold === t.heat && prior ? prior : t;
  const side = dominant.cold > dominant.heat ? "cold" : "heat";
  const value = t[side] ? (side === "cold" ? "Froid " : "Chaud ") + thermalPercent(t[side]) : "Confort";
  const bar = `<div aria-hidden="true" class="tv-track tv-thermal" data-side="${t[side] ? side : "neutral"}"
    style="--cold:${t.cold / 20}%;--heat:${t.heat / 20}%"></div>`;
  return gauge("comfort", "Thermique", value,
    trend(t[side], prior?.[side]), bar, ["Froid", thermalCauses[t.cause] ?? "", "Chaud"]);
}

const thermalNumber = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
function thermalPercent(level) {
  return thermalNumber.format(level / 10) + " %";
}

function thermalPair(t) {
  return "Froid " + thermalPercent(t.cold) + " · Chaud " + thermalPercent(t.heat);
}

// History counts seconds of active exposure. Its peaks include any load
// still present during recovery. Missing data on old runs stays absent.
export function thermalRows(history) {
  if (!history) return [];
  const rows = [
    ["Froid", history.coldS, history.coldPeak],
    ["Chaleur", history.heatS, history.heatPeak],
  ];
  return rows
    .filter(([, s, peak]) => Number.isInteger(s) && s >= 0 && Number.isFinite(peak) && peak >= 0 && peak <= 1)
    .map(([label, s, peak]) => {
      const pad = n => String(n).padStart(2, "0");
      const time = [Math.floor(s / 3600), pad(Math.floor(s / 60) % 60), pad(s % 60)].join(":");
      const max = thermalNumber.format(100 * peak);
      return [label, time + " · pic " + max + " %"];
    });
}

function track(level, balance = false) {
  const pos = Math.max(0, Math.min(100, level / 10));
  return `<div aria-hidden="true" class="tv-track${balance ? " tv-balance" : ""}" style="--v:${pos}%"><i></i></div>`;
}

function gauge(key, label, value, arrow, bar, notes = [], alert = false) {
  return `<div class="tv-gauge${alert ? " is-strained" : ""}" data-gauge="${key}">
    ${icon(key)}<div class="tv-reading"><div class="tv-caption">${label}<b>${arrow}${value}</b></div>
    ${bar}${notes.length ? `<div class="tv-legend">${notes.map((n) => `<span>${n}</span>`).join("")}</div>` : ""}</div></div>`;
}

export function runnerGauges(s, compact = false) {
  const v = s.vitals;
  const heart = `<div class="tv-heart"><b>${icon("heart")}${s.bpm ? s.bpm + " bpm" : "Départ"}</b>
    ${s.bpm ? `<span>Z${s.zone}</span>` : ""}
    ${v ? `<span>Dérive <b>${signed(v.drift)} %</b></span>` : ""}</div>`;
  if (!v) return heart; // Older frames have no private readings.
  const { current: c, previous: p } = v;
  const weak = weakest(c);
  const detail = Object.entries({ ...groups, reserve: "Relance" }).map(([key, name]) =>
    gauge(key, name, percent(c[key]), trend(c[key], p?.[key]), track(c[key])),
  ).join("");
  return `<section class="tv-meters" aria-label="État du coureur">
    <div class="tv-gauge-list">
    ${gauge("water", "Hydratation", v.balanceMl == null ? "Indisponible" : signed(v.balanceMl) + " ml",
      trend(c.water, p?.water, ["Bilan en baisse", "Bilan en hausse"]),
      track(500 + c.water / 2, true),
      v.dilution > 0 ? ["Manque", "Excès · Risque de dilution"] : ["Manque", "Équilibre", "Excès"],
      v.dilution > 0 || c.water <= -1000)}
    ${gauge("carbs", "Glucides", percent(c.carbs), trend(c.carbs, p?.carbs), track(c.carbs))}
    ${gauge("gut", "Digestion", digestion[v.digestion] ?? "Indisponible", trend(c.gut, p?.gut),
      track(c.gut), [(v.absorbingMl ?? 0) + " ml à absorber", v.digestingG + " g à digérer"], v.digestion !== "comfortable")}
    ${thermalGauge(c, p)}
    ${gauge("fresh", "Fraîcheur", (!compact && c[weak] < 995 ? groups[weak] + " · " : "") + percent(c[weak]),
      trend(c[weak], p && p[weakest(p)]), track(c[weak]))}
    ${detail}
    </div>
    ${heart}
  </section>`;
}

const explanations = {
  water: "Le bilan compare l’eau absorbée aux pertes. Une valeur négative indique un déficit, une valeur positive un excédent.",
  carbs: "Ces réserves de glycogène diminuent plus vite à haute intensité. Les glucides consommés doivent d’abord être digérés.",
  gut: "La jauge monte quand les prises s’accumulent plus vite que la digestion.",
  comfort: "Le vent, la température, les vêtements et l’effort modifient le confort thermique.",
  fresh: "La fraîcheur reprend la plus basse des quatre jauges de fatigue.",
  cardio: "Cette réserve diminue avec l’effort cardiovasculaire prolongé.",
  legs: "Les montées sollicitent les jambes. En descente, le freinage musculaire les fatigue aussi.",
  arms: "Les bâtons sollicitent les bras pour soulager les jambes.",
  mental: "La fatigue mentale s’accumule au fil de la course. Une valeur basse indique moins de fraîcheur mentale.",
  reserve: "Cette réserve permet les efforts intenses. Réduis l’intensité pour la reconstituer.",
};

export function gaugeDetail(key, { vitals: v, bpm, zone, weather }) {
  const c = v.current, p = v.previous;
  const lines = [];
  let explanation = explanations[key];
  if (key === "water" || key === "gut") lines.push((v.absorbingMl ?? 0) + " ml à absorber");
  if (key === "water" && v.dilution > 0) lines.push("Risque de dilution");
  if (key === "gut" || key === "carbs") lines.push(v.digestingG + " g à digérer");
  if (key === "gut") lines.push("Charge digestive · " + percent(c.gut));
  if (key === "comfort") {
    const t = thermalReading(c);
    if (t) {
      explanation = "La jauge suit la fatigue accumulée. Chaque côté part du centre et peut rester chargé quand les conditions changent.";
      lines.push(thermalPair(t));
      if (thermalCauses[t.cause]) lines.push("En ce moment · " + thermalCauses[t.cause]);
      if (clothing[c.comfort]) lines.push("Tenue · " + clothing[c.comfort]);
      const prior = thermalReading(p);
      if (prior) lines.push("Il y a 1 min · " + thermalPair(prior));
      for (const row of thermalRows(v.thermalHistory)) lines.push(row.join(" · "));
    }
    if (Number.isFinite(weather?.temp) && Number.isFinite(weather.wind)) {
      lines.push(Math.round(weather.temp) + " °C · Vent " + Math.round(weather.wind) + " km/h");
    }
  }
  if (key === "fresh") {
    const lowest = c[weakest(c)];
    lines.push(Object.keys(groups).filter(k => c[k] === lowest).map(k => groups[k]).join(", "));
  }
  if (key === "cardio" && bpm) lines.push(bpm + " bpm · Z" + zone + " · Dérive " + signed(v.drift) + " %");
  if (p && !["water", "comfort", "gut"].includes(key)) {
    lines.push("Il y a 1 min · " + percent(key === "fresh" ? p[weakest(p)] : p[key]));
  }
  return { explanation, lines };
}

export function mountReadings(host, interactive) {
  let last, state, dialog, selected;
  if (interactive) {
    dialog = document.createElement("dialog");
    dialog.className = "gauge-detail";
    dialog.setAttribute("aria-labelledby", "gauge-title");
    dialog.setAttribute("closedby", "any");
    dialog.innerHTML = `<header><h2 id="gauge-title"></h2><button type="button" aria-label="Fermer">×</button></header>
      <strong></strong><div data-facts></div><p></p>`;
    host.after(dialog);
    dialog.querySelector("button").onclick = () => dialog.close();
    for (const key of ["keydown", "keyup"]) dialog.addEventListener(key, e => e.stopPropagation());
    host.addEventListener("click", e => {
      const gauge = e.target.closest("[data-gauge]");
      if (!gauge) return;
      selected = gauge.dataset.gauge;
      showDetail();
      dialog.showModal();
    });
  } else {
    // The exposure clock can advance while all rounded levels stay unchanged.
    host.addEventListener("pointerover", e => {
      const gauge = e.target.closest('[data-gauge="comfort"]');
      if (!gauge || !thermalReading(state?.vitals?.current)) return;
      const { lines, explanation } = gaugeDetail("comfort", state);
      gauge.title = [...lines, explanation].join("\n");
    });
  }

  function showDetail() {
    const caption = host.querySelector(`[data-gauge="${selected}"] .tv-caption`);
    if (!caption) return dialog.close();
    const { explanation, lines } = gaugeDetail(selected, state);
    const side = caption.parentElement.querySelector(".tv-thermal")?.dataset.side ?? "";
    if (dialog.dataset.thermalSide !== side) dialog.dataset.thermalSide = side;
    const trend = caption.querySelector(".tv-trend");
    if (trend && ["water", "comfort", "gut"].includes(selected)) lines.push(trend.title);
    const set = (selector, value) => {
      const field = dialog.querySelector(selector);
      if (field.textContent !== value) field.textContent = value;
    };
    set("h2", caption.firstChild.textContent);
    set("strong", caption.querySelector("b").lastChild.textContent);
    set("[data-facts]", lines.join("\n"));
    set("p", explanation);
  }

  return next => {
    state = next;
    const html = runnerGauges(state, interactive);
    if (html !== last) {
      last = html;
      if (!interactive || !state.vitals || !host.querySelector(".tv-meters")) {
        host.innerHTML = html;
        if (interactive) for (const gauge of host.querySelectorAll("[data-gauge]")) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "gauge-hit";
          button.setAttribute("aria-haspopup", "dialog");
          gauge.append(button);
        }
      } else {
        // Keep the tap targets and keyboard focus stable while the simulation runs.
        const template = document.createElement("template");
        template.innerHTML = html;
        for (const gauge of template.content.querySelectorAll("[data-gauge]")) {
          const current = host.querySelector(`[data-gauge="${gauge.dataset.gauge}"]`);
          current.className = gauge.className;
          current.querySelector(".tv-reading").replaceWith(gauge.querySelector(".tv-reading"));
        }
        host.querySelector(".tv-heart").replaceWith(template.content.querySelector(".tv-heart"));
      }
      for (const button of host.querySelectorAll(".gauge-hit")) {
        const caption = button.parentElement.querySelector(".tv-caption");
        button.setAttribute("aria-label", caption.firstChild.textContent + " · " + caption.querySelector("b").textContent);
      }
    }
    if (dialog?.open) showDetail();
  };
}

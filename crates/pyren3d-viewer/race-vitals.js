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
const thermal = { froid: 150, confort: 500, chaud: 850 };
const percent = (level) => Math.round(level / 10) + " %";
const precisePercent = level => (level / 10).toLocaleString("fr-FR") + " %";
// Same cutoffs as the low-reserve and pending-food events, in private frame units.
const lowReserve = c => c.carbs <= 250;
const pendingLimitG = 80;
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toLocaleString("fr-FR");
const weakest = (levels) => Object.keys(groups).reduce((a, b) => levels[a] <= levels[b] ? a : b);

function trend(now, before, axis) {
  // Ignore tiny fluctuations below 0.3 percentage point in a minute.
  if (before == null || now == null || Math.abs(now - before) < 3) return "";
  const up = now > before;
  const direction = axis ? axis[Number(up)] : up ? "En hausse" : "En baisse";
  const label = direction + " sur 1 min";
  return `<span class="tv-trend" role="img" aria-label="${label}" title="${label}">${axis ? (up ? "→" : "←") : (up ? "↗" : "↘")}</span>`;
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
  const position = thermal[c.comfort];
  const temperature = { froid: "Froid", confort: "Confort", chaud: "Chaud" }[c.comfort];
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
    ${gauge("carbs", "Glucides", percent(c.carbs), trend(c.carbs, p?.carbs), track(c.carbs),
      [lowReserve(c) ? "Réserve basse" : "Glycogène restant", v.digestingG == null ? "" : v.digestingG + " g à digérer"], lowReserve(c))}
    ${gauge("gut", "Digestion", digestion[v.digestion] ?? "Indisponible", trend(c.gut, p?.gut),
      track(c.gut), ["Charge · " + percent(c.gut), v.absorbingMl == null ? "" : v.absorbingMl + " ml à absorber"],
      v.digestion !== "comfortable")}
    ${gauge("comfort", "Thermique", temperature ?? "En attente",
      trend(position, thermal[p?.comfort], ["Plus froid", "Plus chaud"]),
      position == null ? '<div class="tv-track" aria-hidden="true"></div>' : track(position, true), ["Froid", "Confort", "Chaud"])}
    ${gauge("fresh", "Fraîcheur", (!compact && c[weak] < 995 ? groups[weak] + " · " : "") + percent(c[weak]),
      trend(c[weak], p && p[weakest(p)]), track(c[weak]))}
    ${detail}
    </div>
    ${heart}
  </section>`;
}

const explanations = {
  water: "À 0 ml, l’eau absorbée compense tes pertes. Le signe − indique un manque, le signe + un excédent. Une gorgée compte après absorption.",
  comfort: "Le centre indique que tu es à l’aise. Le vent et la pluie te refroidissent, l’effort te réchauffe. Adapte tes vêtements pour retrouver le confort.",
  fresh: "Ta fraîcheur suit la plus basse des quatre jauges Cardio, Jambes, Bras et Mental. Si tes jambes fatiguent le plus, c’est leur valeur qui compte.",
  cardio: "Cette jauge baisse quand tu forces longtemps. Si ton pouls redescend mais que la jauge reste basse, garde une allure facile pour récupérer.",
  legs: "En montée, tes jambes te propulsent. En descente, elles freinent à chaque foulée. Elles peuvent donc fatiguer même quand ton cœur ralentit.",
  arms: "Avec les bâtons, tes bras prennent une partie de l’effort des jambes. Ranger les bâtons sur un passage facile permet à tes bras de récupérer.",
  mental: "Les passages techniques demandent de la concentration. Ralentir sur ces portions préserve ton mental, surtout quand tes réserves de glucides sont basses.",
  reserve: "Tu puises dans cette réserve quand tu dépasses ton rythme soutenable, par exemple pour attaquer. Sous 30 %, tes accélérations perdent en puissance. Ralentis pour la recharger.",
};

function nutritionAdvice(v, portions) {
  // A symptom can persist even after the stomach has emptied.
  switch (v.digestion) {
    case "vomiting":
    case "recovering":
      return "Ralentis et attends la fin de la récupération avant de reprendre les aliments.";
    case "nausea":
      return "Ralentis et suspends les prises alimentaires tant que les nausées persistent.";
    case "bloating":
      return "Ralentis et espace les prises jusqu’au retour du confort.";
    case "comfortable":
      break;
    default:
      return "";
  }
  if (v.digestingG == null) return "";
  if (v.digestingG > pendingLimitG) return "Beaucoup de glucides sont en attente. Réduis l’effort et espace les prises.";
  if (lowReserve(v.current)) {
    if (v.digestingG > 0) return "Réduis l’effort pendant la digestion. Un autre gel ne fera pas remonter ta réserve.";
    return portions === 0
      ? "Réduis l’effort pour économiser ta réserve. Tu n’as plus de portion dans le sac."
      : "Réduis l’effort. Vérifie la prochaine prise prévue avant de puiser dans ton sac.";
  }
  if (portions === 0) return v.digestingG > 0
    ? "Laisse le temps à ton dernier apport d’agir. Tu n’as plus de portion dans le sac."
    : "Tu n’as plus de portion dans le sac. Une allure plus facile économise ta réserve.";
  return v.digestingG > 0
    ? "Inutile d’ajouter un gel parce que la réserve baisse. Attends la prochaine prise prévue."
    : "Suis ton plan de ravitaillement. Il est normal que la réserve baisse au fil de l’effort.";
}

function nutritionDetail(v, portions) {
  const c = v.current;
  const lines = [
    "Glycogène restant · " + precisePercent(c.carbs),
    "Charge digestive · " + precisePercent(c.gut) + (digestion[v.digestion] ? " · " + digestion[v.digestion] : ""),
  ];
  if (v.digestingG != null) lines.push(v.digestingG + " g de glucides à digérer");
  if (v.absorbingMl != null) lines.push(v.absorbingMl + " ml d’eau à absorber");
  return {
    lines,
    advice: nutritionAdvice(v, portions),
    explanation: "Une fois utilisés, les glucides absorbés ralentissent la baisse de ta réserve sans la faire remonter. Sous 25 %, ton effort maximal diminue. La charge dépend des aliments, de l’eau et de l’effort. Elle peut rester nulle pendant la digestion.",
  };
}

export function gaugeDetail(key, { vitals: v, bpm, zone, weather, food }) {
  const c = v.current, p = v.previous;
  if (key === "carbs" || key === "gut") return nutritionDetail(v, food);
  const lines = [];
  if (key === "water") lines.push((v.absorbingMl ?? 0) + " ml à absorber");
  if (key === "water" && v.dilution > 0) lines.push("Risque de dilution");
  if (key === "comfort" && Number.isFinite(weather?.temp) && Number.isFinite(weather.wind)) {
    lines.push(Math.round(weather.temp) + " °C · Vent " + Math.round(weather.wind) + " km/h");
  }
  if (key === "fresh") {
    const lowest = c[weakest(c)];
    lines.push(Object.keys(groups).filter(k => c[k] === lowest).map(k => groups[k]).join(", "));
  }
  if (key === "cardio" && bpm) lines.push(bpm + " bpm · Z" + zone + " · Dérive " + signed(v.drift) + " %");
  if (p && !["water", "comfort"].includes(key)) {
    lines.push("Il y a 1 min · " + percent(key === "fresh" ? p[weakest(p)] : p[key]));
  }
  return { explanation: explanations[key], lines };
}

export function mountReadings(host, compact) {
  let last, state, selected;
  const dialog = document.createElement("dialog");
  dialog.className = "gauge-detail";
  dialog.setAttribute("aria-labelledby", "gauge-title");
  dialog.setAttribute("closedby", "any");
  dialog.innerHTML = `<header><h2 id="gauge-title"></h2><button type="button" aria-label="Fermer">×</button></header>
    <strong></strong><div data-facts></div><p data-advice></p><p data-explanation></p>`;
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

  function showDetail() {
    const caption = host.querySelector(`[data-gauge="${selected}"] .tv-caption`);
    if (!caption) return dialog.close();
    const { explanation, lines, advice } = gaugeDetail(selected, state);
    const nutrition = selected === "carbs" || selected === "gut";
    const trend = caption.querySelector(".tv-trend");
    if (trend && ["water", "comfort", "gut"].includes(selected)) {
      lines.push(selected === "gut" ? "Charge · " + trend.title : trend.title);
    }
    if (selected === "carbs" && state.vitals.previous) {
      lines.push("Glycogène il y a 1 min · " + precisePercent(state.vitals.previous.carbs));
    }
    const set = (selector, value) => {
      const field = dialog.querySelector(selector);
      if (field.textContent !== value) field.textContent = value;
    };
    set("h2", nutrition ? "Glucides et digestion" : caption.firstChild.textContent);
    set("strong", nutrition ? "" : caption.querySelector("b").lastChild.textContent);
    set("[data-facts]", lines.join("\n"));
    set("[data-advice]", advice ?? "");
    set("[data-explanation]", explanation);
  }

  return next => {
    state = next;
    const html = runnerGauges(state, compact);
    if (html !== last) {
      last = html;
      if (!state.vitals || !host.querySelector(".tv-meters")) {
        host.innerHTML = html;
        for (const gauge of host.querySelectorAll("[data-gauge]")) {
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
    if (dialog.open) showDetail();
  };
}

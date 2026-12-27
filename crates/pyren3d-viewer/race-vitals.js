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
export const digestion = {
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
};
const percent = (level) => Math.round(level / 10) + " %";
const precisePercent = level => (level / 10).toLocaleString("fr-FR") + " %";
// Same cutoffs as the low-reserve and pending-food events, in private frame units.
const lowReserve = c => c.carbs <= 250;
const pendingLimitG = 80;
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toLocaleString("fr-FR");
const weakest = (levels) => Object.keys(groups).reduce((a, b) => levels[a] <= levels[b] ? a : b);

// Display bands only. The refuge keeper recommends resting above 0.6.
export function fatigueLevel(value) {
  if (value > 0.85) return { label: "Extrême", damage: "Extrêmes", color: "#ff9098" };
  if (value > 0.6) return { label: "Forte", damage: "Importants", color: "#ffad78" };
  if (value > 0.35) return { label: "Modérée", damage: "Modérés", color: "#ffcd81" };
  if (value >= 0.005) return { label: "Faible", damage: "Faibles", color: "#72d7ca" };
  return { label: "Nulle", damage: "Aucun", color: "#72d7ca" };
}

export function formReading({ current, previous }) {
  const value = current[weakest(current)];
  const before = previous && previous[weakest(previous)];
  const change = before == null ? 0 : value - before;
  const sources = Object.keys(groups).filter(k => current[k] === value);
  const label = value >= 850 ? "Pleine forme" : value >= 650 ? "En forme" :
    value >= 400 ? "Forme moyenne" : value >= 150 ? "Fatigue forte" : "Épuisement";
  const advice = {
    cardio: "Réduis l’intensité pour laisser redescendre le cardio.",
    legs: "Garde une allure facile pour soulager tes jambes.",
    arms: "Range les bâtons si tu les utilises et laisse tes bras récupérer.",
    mental: "Accorde-toi une halte pour retrouver ta concentration.",
  };
  return {
    value, label,
    arrow: change >= 3 ? "↗" : change <= -3 ? "↘" : "",
    trend: before == null ? "" : Math.abs(change) < 3 ? "Stable sur 1 min" :
      change > 0 ? "En hausse sur 1 min" : "En baisse sur 1 min",
    sources: value >= 995 ? "" : sources.map(k => groups[k]).join(", "),
    advice: value >= 850 ? "" : change >= 3 ? "Garde ce rythme de récupération, ta forme remonte." : sources.length === 1 ? advice[sources[0]] :
      "Réduis l’intensité ou fais une halte pour récupérer.",
  };
}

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

const thermalNumber = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const thermalAxis = ["Froid", "Équilibre", "Chaud"];
// Display convention only. The engine keeps both loads for fatigue and rescue.
const degreesPerSide = 2;
const comfortLimit = 80; // The green band runs from 46% to 54% of the track.
const balance = t => t.heat - t.cold;

function thermalDisplay(current, previous) {
  const t = thermalReading(current);
  if (!t) return null;
  const prior = thermalReading(previous);
  const position = balance(t);
  const side = position < -comfortLimit ? "cold" : position > comfortLimit ? "heat" : "neutral";
  const mixed = side === "neutral" && Math.max(t.cold, t.heat) > comfortLimit;
  const label = mixed ? "Charges mixtes" : { cold: "Froid", neutral: "Équilibre", heat: "Chaud" }[side];
  const delta = prior ? position - balance(prior) : null;
  const bar = `<div aria-hidden="true" class="tv-track tv-balance tv-thermal" data-side="${side}"
    style="--v:${(1000 + position) / 20}%"><i></i></div>`;
  if (delta == null) return { bar, label, value: label, direction: "Première minute de mesure", arrow: "" };
  if (Math.abs(delta) < 3) return { bar, label, value: "Stable", direction: "Stable", arrow: "" };
  // The reference is exactly one simulated minute old, independent of playback speed.
  const hourlyChange = delta / 1000 * degreesPerSide * 60;
  const rate = Math.round(hourlyChange * 10) / 10;
  const direction = rate > 0 ? "Tu te réchauffes" : "Tu te refroidis";
  const arrow = trend(position, balance(prior), ["Refroidissement simulé", "Réchauffement simulé"]);
  return { bar, label, value: signed(rate) + " °C/h", direction, arrow };
}

function thermalGauge(current, previous) {
  const display = thermalDisplay(current, previous);
  if (!display) {
    // Older frames only have a clothing category, with no numerical position.
    const rank = { froid: -1, confort: 0, chaud: 1 };
    return gauge("comfort", "Thermique", clothing[current.comfort] ?? "En attente",
      trend(rank[current.comfort], rank[previous?.comfort], ["Plus froid", "Plus chaud"], 1),
      '<div aria-hidden="true" class="tv-track"></div>');
  }
  return gauge("comfort", "Thermique", display.value, display.arrow, display.bar, thermalAxis);
}

function thermalPair(t) {
  return "Froid " + thermalNumber.format(t.cold / 10) + " % · Chaud " + thermalNumber.format(t.heat / 10) + " %";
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

// Local frames use m/s, competition frames use km/h. Only an explicit zero
// means rest. A paused simulation can still hold a moving sample.
function atRest({ velocity, speed }) {
  return (velocity ?? speed) === 0;
}

export function runnerGauges(s, compact = false, summary = false) {
  const v = s.vitals;
  const heart = `<div class="tv-heart"><b>${icon("heart")}${s.bpm ? s.bpm + " bpm" : "Départ"}</b>
    ${s.bpm && s.zone ? `<span>Z${s.zone}</span>` : ""}
    ${v && atRest(s) ? "<span>Au repos</span>" : v ? `<span>Dérive <b>${signed(v.drift)} %</b></span>` : ""}</div>`;
  if (!v) return heart; // Older frames have no private readings.
  const { current: c, previous: p } = v;
  const weak = weakest(c);
  const detail = summary ? "" : Object.entries({ ...groups, reserve: "Relance" }).map(([key, name]) =>
    gauge(key, name, percent(c[key]), trend(c[key], p?.[key]), track(c[key])),
  ).join("");
  return `<section class="tv-meters" aria-label="État du coureur">
    <div class="tv-nutrition">
    ${v.hunger ? '<strong class="tv-hunger">Fringale' + (v.hunger.critical ? ' · Risque d’abandon' : '') + '</strong>' : ""}
    ${v.availableG && lowReserve(c) ? `<small class="tv-fuel">Glucides absorbés disponibles · ${Number(v.availableG)} g</small>` : ""}
    </div>
    <div class="tv-gauge-list">
    ${gauge("water", "Hydratation", v.balanceMl == null ? "Indisponible" : signed(v.balanceMl) + " ml",
      trend(c.water, p?.water, ["Bilan en baisse", "Bilan en hausse"]),
      track(500 + c.water / 2, true),
      v.dilution > 0 ? ["Manque", "Excès · Risque de dilution"] : ["Manque", "Équilibre", "Excès"],
      v.dilution > 0 || c.water <= -1000)}
    ${gauge("carbs", "Glucides", percent(c.carbs), trend(c.carbs, p?.carbs), track(c.carbs),
      [lowReserve(c) ? "Réserve basse" : "Glycogène restant", v.digestingG == null ? "" : v.digestingG + " g à digérer"], lowReserve(c))}
    ${summary ? "" : gauge("gut", "Digestion", digestion[v.digestion] ?? "Indisponible", trend(c.gut, p?.gut),
      track(c.gut), ["Charge · " + percent(c.gut), v.absorbingMl == null ? "" : v.absorbingMl + " ml à absorber"],
      v.digestion !== "comfortable")}
    ${thermalGauge(c, p)}
    ${s.solo ? '<h3 class="tv-reserve-heading">Réserves disponibles</h3>' : ""}
    ${gauge("fresh", summary ? "Forme" : "Fraîcheur", (!compact && c[weak] < 995 ? groups[weak] + " · " : "") + percent(c[weak]),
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

function nutritionAdvice(v, portions, adventure, easy) {
  // A symptom can persist even after the stomach has emptied.
  switch (v.digestion) {
    case "vomiting":
    case "recovering":
      return "Attends la fin de la récupération pour éviter de surcharger ton estomac.";
    case "nausea":
      return "Suspends les prises pour ne pas aggraver les nausées.";
    case "bloating":
      return "Pour soulager ton estomac, espace les prises jusqu’au retour du confort.";
    case "comfortable":
      break;
    default:
      return "";
  }
  if (v.digestingG == null) return "";
  if (v.digestingG > pendingLimitG) return "Beaucoup de glucides sont en attente, espace les prises pour laisser ton estomac se vider.";
  if (adventure) {
    if (v.digestingG > 0) return "Laisse le temps à ton dernier apport d’agir.";
    if (!portions) return "Tu n’as plus de portion. Prévois un arrêt au refuge.";
    return lowReserve(v.current) ? "Prévois une halte au refuge pour reconstituer tes réserves." : "Prévois ton prochain encas avant de manquer d’énergie, la digestion prend du temps.";
  }
  if (lowReserve(v.current)) {
    if (easy && v.digestingG > 0) return "Attends que la digestion avance pour profiter du dernier apport.";
    if (easy) return portions === 0
      ? "Ménage tes réserves jusqu’au ravitaillement, tu n’as plus de portion."
      : "Vérifie la prochaine prise prévue pour éviter de manquer d’énergie.";
    if (v.digestingG > 0) return "Réduis l’effort pendant la digestion. Un autre gel ne fera pas remonter ta réserve.";
    return portions === 0
      ? "Réduis l’effort pour économiser ta réserve. Tu n’as plus de portion dans le sac."
      : "Réduis l’effort pour économiser tes réserves jusqu’à la prochaine prise prévue.";
  }
  if (portions === 0) return v.digestingG > 0
    ? "Laisse le temps à ton dernier apport d’agir. Tu n’as plus de portion dans le sac."
    : "Tu n’as plus de portion dans le sac. Une allure plus facile économise ta réserve.";
  return v.digestingG > 0
    ? "Inutile d’ajouter un gel parce que la réserve baisse. Attends la prochaine prise prévue."
    : "Suis ton plan de ravitaillement. Il est normal que la réserve baisse au fil de l’effort.";
}

function nutritionDetail(v, portions, adventure, easy) {
  const c = v.current;
  const lines = [
    "Glycogène restant · " + precisePercent(c.carbs),
    ...(v.availableG ? [v.availableG + " g absorbés encore disponibles"] : []),
    "Charge digestive · " + precisePercent(c.gut) + (digestion[v.digestion] ? " · " + digestion[v.digestion] : ""),
  ];
  if (v.digestingG != null) lines.push(v.digestingG + " g de glucides à digérer");
  if (v.absorbingMl != null) lines.push(v.absorbingMl + " ml d’eau à absorber");
  return {
    lines,
    advice: nutritionAdvice(v, portions, adventure, easy),
    explanation: adventure
      ? "En marche, les glucides digérés ralentissent la baisse de ta réserve. À l’arrêt au refuge, le surplus la recharge. Dormir accélère la digestion. Sous 25 %, ton effort maximal diminue."
      : "Une fois utilisés, les glucides absorbés ralentissent la baisse de ta réserve sans la faire remonter. Sous 25 %, ton effort maximal diminue. La charge dépend des aliments, de l’eau et de l’effort. Elle peut rester nulle pendant la digestion.",
  };
}

export function gaugeDetail(key, state) {
  const { vitals: v, bpm, zone, weather, food, cold, adventure } = state;
  const c = v.current, p = v.previous;
  if (key === "carbs" || key === "gut") return nutritionDetail(v, food, adventure, (state.velocity ?? state.speed) <= 1);
  const lines = [];
  const explanation = explanations[key];
  if (key === "water") lines.push((v.absorbingMl ?? 0) + " ml à absorber");
  if (key === "water" && v.dilution > 0) lines.push("Risque de dilution");
  if (key === "comfort") {
    const t = thermalReading(c);
    const display = thermalDisplay(c, p);
    if (display) {
      const title = cold?.alert ? cold.label : display.label;
      if (cold?.alert) lines.push(cold.effect);
      if (t.heat && t.cold) lines.push(thermalPair(t));
      else if (!cold?.alert && thermalCauses[t.cause]) {
        lines.push(thermalCauses[t.cause]);
      }
      return {
        title, display, lines,
        advice: cold?.alert || cold?.blanket ? cold.advice : "",
        explanation: `Sur 1 min de jeu · Échelle simulée ±${degreesPerSide} °C`,
      };
    }
    if (cold?.alert || cold?.blanket) lines.push(cold.label + " · " + cold.effect, cold.advice);
    if (Number.isFinite(weather?.temp) && Number.isFinite(weather.wind)) {
      lines.push(Math.round(weather.temp) + " °C · Vent " + Math.round(weather.wind) + " km/h");
    }
  }
  if (key === "fresh") {
    const lowest = c[weakest(c)];
    lines.push(Object.keys(groups).filter(k => c[k] === lowest).map(k => groups[k]).join(", "));
  }
  const loads = key === "arms" ? v.armLoads : key === "legs" ? v.legLoads : null;
  if (loads) {
    const { acute, deep, damage } = loads;
    const level = x => fatigueLevel(x / 1000).label;
    lines.push("Fatigue aiguë · " + level(acute), "Fatigue profonde · " + level(deep),
      "Dommages musculaires · " + fatigueLevel(damage / 1000).damage);
    if (p) lines.push("Réserve il y a 1 min · " + percent(p[key]));
    return {
      lines,
      explanation: key === "arms"
        ? "Range les bâtons sur terrain facile pour reposer tes bras. La fatigue aiguë baisse en quelques minutes, la fatigue profonde en plusieurs heures. Les dommages liés aux appuis, aux tractions et à la nage intense diminuent plus lentement. Le sommeil accélère la récupération."
        : "Une halte soulage la fatigue aiguë en quelques minutes. La fatigue profonde demande plusieurs heures. Les dommages liés au freinage en descente et aux efforts intenses diminuent surtout pendant le sommeil ou un repos prolongé.",
    };
  }
  if (key === "cardio" && bpm) {
    const drift = atRest(state) ? "Au repos" : "Dérive " + signed(v.drift) + " %";
    lines.push(bpm + " bpm" + (zone ? " · Z" + zone : "") + " · " + drift);
  }
  if (p && !["water", "comfort"].includes(key)) {
    lines.push("Il y a 1 min · " + percent(key === "fresh" ? p[weakest(p)] : p[key]));
  }
  return { explanation, lines };
}

// Both local modes expose the runner's private readings from the same engine.
export function localReadings(s) {
  return { ...(s.adventure && { adventure: true }), vitals: s.vitals, velocity: s.velocity, cold: s.journal?.cold, food: s.portions, bpm: Math.round(s.hr), zone: s.actual, weather: s.weather };
}

export function mountReadings(host, compact) {
  let last, state, selected, dialog, lastScale;
  if (!compact) {
    // The exposure clock can advance while all rounded levels stay unchanged.
    host.addEventListener("pointerover", e => {
      const gauge = e.target.closest('[data-gauge="comfort"]');
      if (!gauge) return;
      const t = thermalReading(state?.vitals?.current);
      if (!t) return gauge.removeAttribute("title");
      const history = thermalRows(state.vitals.thermalHistory)
        .map(row => row.join(" · "));
      gauge.title = [thermalPair(t), ...history].join("\n");
    });
  }
  host.addEventListener("click", e => {
    const gauge = e.target.closest("[data-gauge]");
    if (!gauge) return;
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.className = "gauge-detail";
      const titleId = host.id ? host.id + "-title" : "gauge-title";
      dialog.setAttribute("aria-labelledby", titleId);
      dialog.setAttribute("closedby", "any");
      dialog.innerHTML = `<header><h2 id="${titleId}"></h2><button type="button" aria-label="Fermer">×</button></header>
        <strong></strong><div data-thermal hidden></div><div data-facts></div><p data-advice></p><p data-explanation></p>`;
      host.after(dialog);
      dialog.querySelector("button").onclick = () => dialog.close();
      for (const key of ["keydown", "keyup"]) dialog.addEventListener(key, e => e.stopPropagation());
    }
    selected = gauge.dataset.gauge;
    showDetail();
    dialog.showModal();
  });

  function showDetail() {
    const caption = host.querySelector(`[data-gauge="${selected}"] .tv-caption`);
    if (!caption) return dialog.close();
    const { explanation, lines, advice, title, display } = gaugeDetail(selected, state);
    const nutrition = selected === "carbs" || selected === "gut";
    const side = selected === "comfort" && state.cold?.alert ? "cold"
      : caption.parentElement.querySelector(".tv-thermal")?.dataset.side ?? "";
    if (dialog.dataset.thermalSide !== side) dialog.dataset.thermalSide = side;
    const trend = caption.querySelector(".tv-trend");
    if (trend && !display && ["water", "comfort", "gut"].includes(selected)) {
      lines.push(selected === "gut" ? "Charge · " + trend.title : trend.title);
    }
    if (selected === "carbs" && state.vitals.previous) {
      lines.push("Glycogène il y a 1 min · " + precisePercent(state.vitals.previous.carbs));
    }
    const set = (selector, value) => {
      const field = dialog.querySelector(selector);
      if (field.textContent !== value) field.textContent = value;
    };
    const heading = selected === "legs" ? "Réserve des jambes"
      : selected === "arms" ? "Réserve des bras" : caption.firstChild.textContent;
    set("h2", nutrition ? "Glucides et digestion" : heading);
    set("strong", title ?? (nutrition ? "" : caption.querySelector("b").lastChild.textContent));
    const scale = dialog.querySelector("[data-thermal]");
    scale.hidden = !display;
    if (display) {
      const rate = display.arrow ? `<b>${display.arrow}${display.value}</b>` : "";
      const direction = advice && rate ? "Tendance" : display.direction;
      const html = `<div class="tv-caption">${direction}${rate}</div>${display.bar}` +
        `<div class="tv-legend">${thermalAxis.map(label => `<span>${label}</span>`).join("")}</div>`;
      if (lastScale !== html) {
        scale.innerHTML = html;
        lastScale = html;
      }
    }
    set("[data-facts]", lines.join("\n"));
    set("[data-advice]", advice ?? "");
    set("[data-explanation]", explanation);
  }

  let previousSummary = false;
  return (next, summary = false) => {
    state = next;
    const html = runnerGauges(state, compact, summary);
    if (html !== last) {
      last = html;
      if (summary !== previousSummary || !state.vitals || !host.querySelector(".tv-meters")) {
        previousSummary = summary;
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
        for (const selector of [".tv-nutrition", ".tv-heart"]) {
          host.querySelector(selector).replaceWith(template.content.querySelector(selector));
        }
      }
      for (const button of host.querySelectorAll(".gauge-hit")) {
        const caption = button.parentElement.querySelector(".tv-caption");
        const thermal = button.parentElement.dataset.gauge === "comfort" &&
          thermalDisplay(state.vitals.current, state.vitals.previous);
        const reading = thermal ? [thermal.label, thermal.direction, thermal.arrow && thermal.value].filter(Boolean).join(" · ")
          : caption.querySelector("b").textContent;
        const reserve = state.solo && Object.hasOwn(groups, button.parentElement.dataset.gauge);
        button.setAttribute("aria-label", caption.firstChild.textContent + " · " + reading + (reserve ? " disponibles" : ""));
      }
    }
    if (dialog?.open) showDetail();
  };
}

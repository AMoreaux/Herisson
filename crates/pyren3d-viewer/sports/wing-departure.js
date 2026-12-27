const pad = n => String(n).padStart(2, "0");
const clock = minute => pad(Math.floor(minute / 60)) + ":" + pad(minute % 60);
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" });

// The selection lives only in the flight dialog. Rust keeps the corresponding
// instant, recomputes the wind and checks the strip again at inflation.
export function mountDeparture(panel, call, bearing, map, preview) {
  const el = selector => panel.querySelector(selector);
  const scene = el(".wing-brief");
  const area = el(".wing-picker");
  const slot = el("[data-clock]");
  const slider = el("[data-timeline]");
  const warning = el("[data-conditions]");
  const near = el("[data-do=near]");
  const launch = el("[data-do=launch]");
  const choose = el("[data-do=choose]");
  let selection = { site: 0 };
  let survey, chart, terrain;

  function display(s) {
    survey = s;
    const site = selection.site;
    const { point, flight, heading, target, flow, minute, blocked } = s;
    const mark = m => el('[data-do="' + m + '"]');
    for (const event of ["sunrise", "sunset"]) {
      mark(event).querySelector("b").textContent = clock(s[event]);
      mark(event).setAttribute("aria-pressed", String(minute === s[event]));
    }
    const date = dateFormat.format(Date.UTC(s.year, s.month - 1, s.day));
    el("[data-date]").textContent = date;
    if (document.activeElement !== slot) slot.value = clock(minute);
    slider.value = minute;
    slider.setAttribute("aria-valuetext", clock(minute));
    slider.style.setProperty("--start", (100 * s.sunrise / 1439) + "%");
    slider.style.setProperty("--end", (100 * s.sunset / 1439) + "%");
    mark("restore").hidden = !s.custom && selection.moment == null && selection.minute == null;
    el("[data-index]").textContent = s.custom ? "Vol libre" : `Départ ${site + 1} / ${s.sites.length}`;
    el(".wing-place h2").textContent = s.custom ? "Point libre" : s.sites[site];
    const km = (s.range / 1000).toFixed(1).replace(".", ",");
    el("[data-meadow-label]").textContent = target ? `Vers ${target.name} · ${km} km à vol d’oiseau` :
      `${s.lat.toFixed(5)}° N · ${s.lon.toFixed(5)}° E`;
    el("[data-weather]").textContent = s.altitude == null ? "" :
      `${Math.round(s.altitude)} m · ${Math.round(s.temperature.air)} °C · Vent de ${bearing(flow.windDirDeg)} à ${Math.round(flow.windMps * 3.6)} km/h`;
    const message = blocked || `Cap de décollage ${bearing(heading)}`;
    if (warning.textContent !== message) warning.textContent = message;
    scene.toggleAttribute("data-blocked", !!blocked);
    near.hidden = !blocked || !s.canSearch;
    launch.disabled = !!blocked || !slot.value;
    if (!area.hidden) chart.update({ ...terrain, point, heading, blocked: !!blocked });
    preview(flight || { position: [point.x, point.y, s.altitude], headingDeg: heading }, target);
  }

  function select(next = selection) {
    const s = call("select", next);
    selection = next;
    el("[data-search-result]").textContent = "";
    display(s);
  }

  function pick(p) {
    try {
      if (p.site != null) select({ ...selection, site: p.site, point: undefined });
      else select({ ...selection, point: p });
    } catch (e) {
      el("[data-search-result]").textContent = e.message;
    }
  }

  function toggleMap(open) {
    if (open && !chart) {
      terrain = call("chart");
      chart = map.planner(el(".wing-picker canvas"), pick);
    }
    area.hidden = !open;
    scene.toggleAttribute("data-planning", open);
    choose.setAttribute("aria-expanded", String(open));
    choose.querySelector("span").textContent = open ? "Voir le départ" : "Choisir sur la carte";
    if (open) display(survey);
    else choose.focus();
  }

  function time(minute, moment) {
    select({ ...selection, minute, moment });
  }
  slot.addEventListener("input", () => {
    if (slot.value) time(slot.valueAsNumber / 60000);
    else launch.disabled = true;
  });
  slot.addEventListener("blur", () => {
    if (!survey) return;
    slot.value = clock(survey.minute);
    launch.disabled = !!survey.blocked;
  });
  slider.addEventListener("input", () => time(slider.valueAsNumber));

  function action(id) {
    switch (id) {
      case "choose": toggleMap(area.hidden); break;
      case "zoom-in": chart.zoom(2); break;
      case "zoom-out": chart.zoom(.5); break;
      case "fit": chart.fit(); break;
      case "near":
        try {
          select({ ...selection, point: call("near").point });
          el("[data-search-result]").textContent = "Point voisin sélectionné";
        } catch (e) { el("[data-search-result]").textContent = e.message; }
        break;
      case "restore": select({ site: selection.site }); break;
      case "previous":
      case "next": {
        const n = survey.sites.length;
        pick({ site: (selection.site + n + (id === "next" ? 1 : -1)) % n });
        break;
      }
      case "sunrise":
      case "sunset": time(undefined, id); break;
      default: return false;
    }
    return true;
  }
  return {
    select, action,
    get planning() { return !area.hidden; },
    refresh() { display(call("check")); },
    hideMap() { if (!area.hidden) toggleMap(false); },
    dispose() { chart?.dispose(); },
  };
}

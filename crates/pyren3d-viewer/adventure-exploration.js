import { adventureRoute as daily } from "./home.js";
import { date, metres, num } from "./adventure-ui.js";
import { replay, territory } from "./adventure-carnet.js";
import { esc } from "./course.js";

const filters = {
  paths: "Mes traces", trails: "Sentiers", huts: "Refuges", peaks: "Sommets",
  water: "Sources", landmarks: "Lacs et cols", fauna: "Faune", heat: "Fréquentation",
};
const group = { sommet: "peaks", lac: "landmarks", col: "landmarks", eau: "water" };
const colours = { paths: "#ff934a", trails: "#ddd5bf", heat: "#ffbc50", fauna: "#73edb4",
  water: "#55ddff", huts: "#ffc18c", peaks: "#ff905b", landmarks: "#cab1ff" };

export function expeditionLayers(s, enabled, selection) {
  const layers = { live: [] };
  const tracks = selection === "" ? [...s.tracks, s.track] : [selection === "live" ? s.track : s.tracks[Number(selection)]];
  const places = [...s.places, ...(s.sources || [])].filter(p => p.xy && p.id && enabled.has(group[p.kind] || "huts"));
  const { step, width, origin } = s.grid;
  function square(id, spread) {
    const x = origin[0] + (id % width - spread) * step;
    const y = origin[1] + (Math.floor(id / width) - spread) * step;
    const size = step * (1 + spread * 2);
    return [[x,y], [x+size,y], [x+size,y+size], [x,y+size]];
  }
  if (enabled.has("heat")) {
    layers.heat = [];
    layers.hot = [];
    const counts = selection === "" ? territory(s).visits : new Map((tracks[0]?.cells || []).map(id => [id, 1]));
    for (const [id, count] of counts) layers[count > 1 ? "hot" : "heat"].push(square(id, 0));
  }
  if (enabled.has("fauna")) layers.fauna = Object.values(s.grid.sectors || {}).map(id => square(id, 2));
  if (enabled.has("trails")) layers.trails = (s.terrain?.trails || []).map(([x,y,u,v]) => [[x,y],[u,v]]);
  if (s.dailyRoute) layers.daily = [s.dailyRoute.points];
  let bounds;
  for (const track of tracks) {
    if (!track) continue;
    for (const points of [...(track.before_flights || []), track.points]) {
      if (!points?.length) continue;
      const line = points.map(([x,y]) => [x/10, y/10]);
      if (enabled.has("paths")) (layers[track === s.track ? "live" : "past"] ??= []).push(line);
      if (selection) for (const [x,y] of line) {
        bounds ??= [x,y,x,y];
        bounds = [Math.min(bounds[0],x), Math.min(bounds[1],y), Math.max(bounds[2],x), Math.max(bounds[3],y)];
      }
    }
  }
  return { layers, places, bounds };
}

export function exploration(command, openSettings, invalidate) {
  const bar = document.createElement("div");
  bar.id = "av-map-switch";
  bar.hidden = true;
  bar.innerHTML = '<button type="button" aria-pressed="false">Explorer</button><button type="button" hidden aria-label="Calques et traces"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 7 12 2 22 7 12 12Z M2 12 12 17 22 12 M2 17 12 22 22 17"/></svg></button>';
  const [toggle, settings] = bar.children;
  const svg = document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.id = "av-overlays";
  svg.setAttribute("aria-hidden", "true");
  document.body.append(svg, bar);
  let snapshot, places, selection = "", rev;
  const enabled = new Set(Object.keys(filters).filter(k => k !== "heat"));
  function update(data, fit = false) {
    snapshot = data;
    snapshot.dailyRoute = daily;
    rev = data.status.rev;
    const result = expeditionLayers(data, enabled, selection);
    places = result.places;
    svg.innerHTML = Object.keys(result.layers).map(key => '<path id="av-layer-' + key + '"/>').join("");
    command("map-layers", { layers: result.layers, bounds: fit ? result.bounds : undefined });
    invalidate();
  }
  function mode(on) {
    settings.hidden = !on;
    toggle.textContent = on ? "Navigation" : "Explorer";
    toggle.setAttribute("aria-pressed", String(on));
    bar.classList.toggle("exploring", on);
  }
  function leave() {
    snapshot = places = rev = undefined;
    svg.replaceChildren();
    invalidate();
    mode(false);
  }
  function start(data, track) {
    if (track !== undefined) {
      selection = track;
      enabled.add("paths");
    }
    update(data || command("info", { view: "map" }), (track !== undefined || !snapshot) && !!selection);
    mode(true);
  }
  toggle.onclick = () => {
    if (!snapshot) return start();
    command("map-layers");
    leave();
    document.getElementById("rh-center")?.click();
  };
  settings.onclick = openSettings;
  function panel(state) {
    const { percent, visits } = territory(state);
    const options = [["", "Toutes les traces"], ["live", "En cours · " + metres(state.distance)],
      ...state.tracks.map((t,i) => [String(i),date(t.end_s) + " · " + metres(t.distance_m)]).reverse()];
    return '<div class="av-layer-panel"><div class="av-map-progress"><span>Territoire <b>' + num(percent,3) +
      ' %</b></span><span>Secteurs <b>' + visits.size + '</b></span><span>Passeport <b>' + state.journey.stamps.length +
      ' / ' + state.places.length + '</b></span></div>' +
      '<label>Expédition<select aria-label="Expédition">' + options.map(([key,label]) =>
        '<option value="' + key + '"' + (selection === key ? " selected" : "") + '>' + esc(label) + '</option>').join("") +
      '</select></label><div class="av-track-info">' + follow(state) + '</div>' +
      '<div class="av-actions"><button data-av="autonomy">Mon itinéraire</button><button data-av="passages">État des voies</button></div><fieldset><legend>Calques</legend>' + Object.entries(filters).map(([key,title]) =>
        '<label style="--ink:' + colours[key] + '"><input type="checkbox" name="' + key + '"' +
        (enabled.has(key) ? " checked" : "") + '>' + title + '</label>').join("") + '</fieldset>' +
      (daily ? '<p>Parcours du jour · ' + esc(daily.name) + '</p>' : '') +
      '<input class="av-search" type="search" placeholder="Rechercher un lieu" aria-label="Rechercher un lieu"><div class="av-results"></div>' +
      '<button class="av-primary" data-av="show-map">Voir la carte</button></div>';
  }
  function follow(s) {
    if (!selection) return "";
    const track = selection === "live" ? s.track : s.tracks[Number(selection)];
    if (track?.before_flights?.length && track.points.length < 2) return "Après un vol, seule la nouvelle marche peut être suivie au GPS.";
    if (!track || track.points.length < 2) return "Trace trop courte";
    return (track.end_s ? "D+ " + num(track.ascent_m) + " m · " + (track.died ? "Décès" : track.assisted ? "Secours" : "Sans assistance") + " · " : "") +
      replay(s, track, selection);
  }
  return {
    panel, start,
    known(id) { return places?.find(p => p.id === id); },
    change(field, state) {
      if (field.tagName === "SELECT") {
        selection = field.value;
        if (selection) enabled.add("paths");
        field.closest(".av-layer-panel").querySelector('[name="paths"]').checked = enabled.has("paths");
        field.closest(".av-layer-panel").querySelector(".av-track-info").innerHTML = follow(state);
      } else if (field.checked) enabled.add(field.name);
      else enabled.delete(field.name);
      update(state, field.tagName === "SELECT");
    },
    sync(overview, journal) {
      bar.toggleAttribute("hidden", !overview);
      if (!overview && snapshot) leave();
      if (!journal) selection = "";
      if (overview && snapshot && rev !== journal.rev) update(command("info", { view: "map" }));
      return places;
    },
  };
}

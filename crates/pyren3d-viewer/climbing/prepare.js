import { sites, heightLabel, siteLabel } from "./sites.js";
import { loadOverview } from "./panorama.js";
import { ascent, resumeAscent } from "./wall-engine.js";
import { gearWeight } from "./gear.js";

export const kg = weight => weight.toFixed(1).replace(".", ",") + " kg";
const shoes = { comfort: "Confort", precision: "Précision" };
const bedding = { none: "Aucun", bag: "Duvet", ledge: "Duvet + tente suspendue" };
const symbols = {
  back: "M20 12H4m7-7-7 7 7 7",
  peak: "M1 20 9 5l5 8 3-5 6 12ZM6 11l3 2 3-2",
  pack: "M9 5V3h6v2M5 10a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v10H5ZM5 12H2v6h3m14-6h3v6h-3M8 20v-6h8v6M9 9h6",
  lamp: "m3 9 8-2v10l-8-2ZM11 8l3-1v10l-3-1M17 8l4-2m-4 6h5m-5 4 4 2",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  down: "m6 9 6 6 6-6",
};
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[name]}"/></svg>`;

export function gearSummary(state) {
  const { shoes: shoe, rack, sleep, lamp } = state.gear;
  return `<p>Chaussons ${shoes[shoe].toLowerCase()} · ${rack} dégaines<br>
    ${sleep === "none" ? "Sans couchage" : bedding[sleep]} · ${lamp ? "Frontale" : "Sans frontale"}</p>`;
}

function choices(name, title, values) {
  return `<fieldset><legend>${title}</legend><div class="kit-options">${values.map(([id, label, mass]) =>
    `<label><input type="radio" name="${name}" value="${id}"><span>${label}<em>${mass}</em></span></label>`
  ).join("")}</div><p data-info="${name}"></p></fieldset>`;
}

// Keep the draft separate from each saved attempt. Changing cliff, going
// back or closing the screen cannot replace a game in progress.
export function prepareGear(dialog, { route, current, owner, retry, back, school, play }) {
  const screen = document.createElement("section");
  screen.className = "bw-kit";
  screen.tabIndex = -1;
  screen.setAttribute("aria-label", "Préparation de la voie");
  screen.innerHTML = `
    <div class="kit-layout">
      <div class="kit-art">
        <img alt="">
        <button data-kit="back" aria-label="${current ? "Retour au grimpeur" : "Accueil"}">${icon("back")}</button>
        <button data-kit="preview" aria-pressed="false"></button>
        <label class="kit-caption">
          <small>${icon("peak")} Choisir la falaise</small>
          <span><strong></strong>${icon("down")}</span>
          <select aria-label="Choisir la falaise">${[true, false].map(scanned =>
            `<optgroup label="${scanned ? "Relevés LiDAR" : "Parois imaginaires"}">` +
            sites.filter(c => !!c.scan === scanned).map(c =>
              `<option value="${c.id}">${siteLabel(c)}</option>`).join("") + "</optgroup>").join("")}</select>
          <span class="kit-details"></span>
        </label>
      </div>
      <div class="kit-form">
        <div class="kit-heading">
          <h2>Équipement</h2>
          <output aria-live="polite">${icon("pack")}<strong></strong></output>
        </div>
        <p class="kit-base">Sac, casque, baudrier et corde inclus · 4,5 kg</p>
        ${choices("shoes", "Chaussons", [["comfort", "Confort", "500 g"], ["precision", "Précision", "400 g"]])}
        ${choices("rack", "Dégaines", [[6, "6", "600 g"], [12, "12", "1,2 kg"], [24, "24", "2,4 kg"]])}
        ${choices("sleep", "Couchage", [["none", "Aucun", "0 g"], ["bag", "Duvet", "1,2 kg"], ["ledge", "Suspendu", "4,8 kg"]])}
        <label class="kit-lamp">${icon("lamp")}Frontale <em>100 g</em><input name="lamp" type="checkbox" role="switch"></label>
        <p data-info="lamp"></p>
        <div class="kit-bottom">
          <p role="status"></p>
          <button data-kit="start" class="pc-primary"><strong></strong>${icon("arrow")}</button>
          <button data-kit="reset">Changer d’équipement et repartir du pied</button>
          <button data-kit="school">École du Rocher de la prairie · 11 m</button>
        </div>
      </div>
    </div>`;
  for (const child of dialog.children) child.inert = true;
  dialog.append(screen);
  const find = sel => screen.querySelector(sel);
  const select = find("select");
  const preview = find('[data-kit="preview"]');
  const lamp = find("[name=lamp]");
  const radios = Array.from(screen.querySelectorAll("input[type=radio]"));
  let run, locked, replacing, showingWall = false;
  let draft = current && { ...current.gear };

  function update() {
    const gear = locked ? run.gear : draft;
    const photo = find(".kit-art img");
    const src = showingWall ? run.route.scan.src
      : gear.sleep === "none" ? "assets/climbing/kit-light.webp" : "assets/climbing/kit.webp";
    preview.hidden = !run.route.scan;
    preview.setAttribute("aria-pressed", showingWall);
    preview.textContent = showingWall ? "Voir le sac" : "Voir le relevé LiDAR";
    photo.classList.toggle("kit-scan", showingWall);
    photo.alt = showingWall ? "Relief scanné · " + run.route.name : "";
    if (photo.getAttribute("src") !== src) photo.src = src;
    for (const control of radios) {
      control.checked = control.value === String(gear[control.name]);
      control.disabled = locked;
    }
    lamp.checked = gear.lamp;
    lamp.disabled = locked;
    find("output strong").textContent = kg(gearWeight(gear));
    find('[data-info="shoes"]').textContent = gear.shoes === "comfort"
      ? "Moins d’effort sur les gros bacs." : "Moins d’effort sur les pinces et les réglettes.";
    find('[data-info="rack"]').textContent = `${gear.rack} points reliés à la fois. Récupération en descente.`;
    find('[data-info="sleep"]').textContent = {
      none: "Plus léger, sans possibilité de dormir.",
      bag: "Nuit au sol ou sur une vire.",
      ledge: "Duvet et tente pour dormir aussi en pleine paroi.",
    }[gear.sleep];
    find('[data-info="lamp"]').textContent = gear.lamp
      ? "Éclaire tes prises de nuit, de 20 h à 6 h." : "À la nuit tombée, tu grimpes dans la pénombre.";
    const notice = find('[role="status"]');
    notice.hidden = !locked && !replacing;
    notice.textContent = locked ? "Matériel de ta tentative en cours · Jour " + run.day
      : replacing ? "Le départ remplacera ta tentative sur cette voie." : "";
    find('[data-kit="reset"]').hidden = !locked && !replacing;
    find('[data-kit="reset"]').textContent = locked ? "Changer d’équipement et repartir du pied" : "Conserver ma tentative";
    find('[data-kit="start"] strong').textContent = locked
      ? "Reprendre à " + (run.rope?.hip ?? run.hip).z.toFixed(1).replace(".", ",") + " m"
      : replacing ? "Recommencer la voie" : "Commencer l’ascension";
  }
  function choose(cliff, restart = false) {
    select.value = cliff.id;
    if (!cliff.scan) showingWall = false;
    loadOverview(cliff.scan);
    run = cliff === current?.route && current.status === "playing" ? current : resumeAscent(cliff, owner);
    draft ??= { ...run.gear };
    const ongoing = Boolean(run.moves || run.anchors.length || run.hour !== 7 || run.day !== 1 || run.bag || run.shift || run.extension);
    locked = ongoing && !restart;
    replacing = ongoing && restart;
    find(".kit-caption strong").textContent = cliff.name;
    const type = cliff.id === "elcap" ? "Yosemite · Tracé de jeu" : cliff.scan ? "Section scannée" : "Paroi fictive";
    find(".kit-details").textContent = [type, heightLabel(cliff), cliff.grade].join(" · ");
    update();
  }
  choose(route, retry);
  screen.onchange = event => {
    const control = event.target;
    if (control === select) return choose(sites.find(c => c.id === select.value));
    if (locked) return;
    draft[control.name] = control === lamp ? control.checked : control.name === "rack" ? Number(control.value) : control.value;
    update();
  };
  find('[data-kit="back"]').onclick = back;
  preview.onclick = () => { showingWall = !showingWall; update(); };
  find('[data-kit="school"]').onclick = school;
  find('[data-kit="reset"]').onclick = () => {
    if (locked) draft = { ...run.gear };
    replacing = locked;
    locked = !locked;
    update();
  };
  find('[data-kit="start"]').onclick = () => play(locked ? run : ascent(run.route, draft));
  screen.focus({preventScroll:true});
  return () => {
    screen.remove();
    for (const child of dialog.children) child.inert = false;
  };
}

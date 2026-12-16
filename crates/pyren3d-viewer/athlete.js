import { zonesMarkup, mountZones } from "./heart-zones.js";
import { sportButtons } from "./sport-import.js";

const labels = {
  climb: "Montée", descent: "Descente", technique: "Technique", poles: "Bâtons",
  digestion: "Digestion", heat: "Chaleur", altitude: "Altitude", endurance: "Endurance",
  recovery: "Récupération",
};
const format = (n) => n?.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) ?? "À saisir";
const icon = (name) => `<svg aria-hidden="true"><use href="assets/navigation.svg#${name}"/></svg>`;

function metrics(p) {
  const pace = Math.round(p.threshold_pace_s_per_km);
  const threshold = pace ? Math.floor(pace / 60) + "′" + String(pace % 60).padStart(2, "0") : format(p.threshold_hr);
  return [
    ["Âge", format(p.age), p.age && "ans"],
    ["Poids", format(p.mass_kg), "kg"],
    ["VO₂max", format(p.vo2max), "ml/kg/min", p.vo2max_estimated],
    ["FC au repos", format(p.hr_rest), "bpm"],
    ["FC max", format(p.hr_max), "bpm", p.hr_max_estimated],
    ["Seuil", threshold, pace ? "/km" : p.threshold_hr && "bpm"],
  ].map(([label, value, unit, estimated]) => `<div>
      <dt>${label}${estimated ? "<small>Estimée</small>" : ""}</dt>
      <dd>${value} <small>${unit || ""}</small></dd>
    </div>`).join("");
}

export function sheet({ profile, skills }) {
  return `<section class="runner-id">
      <div class="hm-kicker">Fiche coureur</div>
      <h1 tabindex="-1"></h1>
      <button class="runner-link" data-edit>Personnaliser mon avatar</button>
      <form class="runner-alias" hidden>
        <label>Prénom ou pseudo<input name="alias" maxlength="24" autocomplete="off"></label>
        <button type="button" data-portrait>Changer de portrait</button>
        <small>Sur cet appareil uniquement</small>
        <button class="hm-primary">Valider</button>
        <button type="button" data-dismiss>Annuler</button>
      </form>
      ${profile ? `<dl>${metrics(profile)}</dl>
        <button data-action="profile">Modifier ma fiche ${icon("chevron-right")}</button>
        <button data-view="zones">Zones cardiaques ${icon("chevron-right")}</button>`
      : `<p>Renseigne ton profil pour personnaliser la simulation. Les aptitudes commencent à 50 sur 100.</p>`}
      <button data-view="imports">Données importées ${icon("chevron-right")}</button>
      <button class="runner-link" data-action="logout">Me déconnecter</button>
    </section>
    <section class="runner-skills">
      <h2>Aptitudes trail <small>sur 100</small></h2>
      ${skills.map(([key, title, , score]) => `<label class="runner-skill">
        <span>${labels[key] || title}</span>
        <input type="range" min="0" max="100" step="1" value="${score}" aria-label="${title}" data-skill="${key}">
        <output>${score}</output>
      </label>`).join("")}
      <div class="runner-help"><strong></strong><div></div></div>
    </section>
    <section class="runner-imports" hidden>
      <h2>Données importées</h2>
      <p>Compare les estimations de tes activités avec ta fiche, puis choisis les valeurs à conserver.</p>
      ${sportButtons()}
      <p class="runner-pending" hidden>Enregistre ou annule les réglages en cours avant de comparer tes données.</p>
    </section>
    ${profile ? zonesMarkup() : ""}
    <div class="runner-actions">
      <button class="hm-primary" data-save>${profile ? "Enregistrer" : "Créer ma fiche"}</button>
      <button data-cancel>Annuler</button>
    </div>`;
}

function identity(root, notify) {
  const key = "pyrenees3d.avatar.v1." + document.body.dataset.account;
  let saved;
  try { saved = JSON.parse(localStorage.getItem(key)); } catch { /* use defaults */ }
  const form = root.querySelector(".runner-alias");
  const input = form.elements.alias;
  const title = root.querySelector("h1");
  const edit = root.querySelector("[data-edit]");
  function reset() {
    input.value = typeof saved?.alias === "string" ? saved.alias.slice(0, 24) : "";
    title.textContent = input.value || "Mon athlète";
    root.classList.toggle("summit", saved?.summit === true);
    form.hidden = true;
    edit.hidden = false;
  }
  reset();
  edit.onclick = () => {
    form.hidden = false;
    edit.hidden = true;
    input.focus();
  };
  form.querySelector("[data-portrait]").onclick = () => root.classList.toggle("summit");
  form.querySelector("[data-dismiss]").onclick = reset;
  form.onsubmit = (e) => {
    e.preventDefault();
    saved = { alias: input.value.trim(), summit: root.classList.contains("summit") };
    try { localStorage.setItem(key, JSON.stringify(saved)); }
    catch { notify("Stockage indisponible. Portrait temporaire."); }
    reset();
    edit.focus();
  };
}

export function mountAthlete(root, { loadViewer, notify, modal }) {
  root.innerHTML = `<header class="hm-nav">
      <a class="hm-brand" href="#accueil"><img src="assets/favicon.svg" alt="">Pyrénées 3D</a>
      <a href="#accueil" class="runner-close">Fermer ${icon("plus")}</a>
    </header>
    <main class="runner"><p>Chargement de la fiche…</p></main>
    <div role="status"></div>`;
  const main = root.querySelector("main");
  let previous, timer, awaitingSave = false;
  const waiting = setTimeout(() => {
    if (!previous && main.isConnected) main.innerHTML =
      '<p>La fiche tarde à se charger. Vérifie ta connexion. <button data-action="logout">Me déconnecter</button></p>';
  }, 10000);
  function show(info) {
    main.innerHTML = sheet(info);
    identity(root, notify);
    const original = Object.fromEntries(info.skills.map(([key, , , score]) => [key, score]));
    const skills = { ...original };
    let zones = info.profile?.hr_zones;
    const save = main.querySelector("[data-save]");
    const cancel = main.querySelector("[data-cancel]");
    function buttons() {
      const dirty = Object.keys(skills).some(key => skills[key] !== original[key])
        || JSON.stringify(zones) !== JSON.stringify(info.profile?.hr_zones);
      save.disabled = !!info.profile && !dirty;
      cancel.disabled = !dirty;
      // The separate editor must not overwrite adjustments still pending here.
      main.querySelectorAll("[data-provider], [data-action=profile]").forEach(b => {
        b.disabled = dirty;
        b.title = dirty ? "Enregistre ou annule tes réglages avant de continuer." : "";
      });
      main.querySelector(".runner-pending").hidden = !dirty;
      return dirty;
    }
    function view(name) {
      main.dataset.view = name;
      for (const section of ["skills", "zones", "imports"]) {
        const node = main.querySelector(".runner-" + section);
        if (node) node.hidden = name !== section;
      }
      main.querySelectorAll("[data-view]").forEach((btn) => {
        const active = name === btn.dataset.view;
        btn.innerHTML = active
          ? icon("arrow-left") + "Retour aux aptitudes"
          : (btn.dataset.view === "zones" ? "Zones cardiaques" : "Données importées") + icon("chevron-right");
        btn.setAttribute("aria-expanded", active);
        btn.onclick = () => view(active ? "skills" : btn.dataset.view);
      });
      const footer = main.querySelector(".runner-actions");
      footer.hidden = name === "imports" && !buttons();
      if (name === "zones") root.scrollTop = 0;
      if (name === "imports") main.querySelector(".runner-imports").scrollIntoView({ block: "nearest" });
    }
    const help = main.querySelector(".runner-help");
    function describe(key) {
      const [, title, hint] = info.skills.find(([id]) => id === key);
      help.firstElementChild.textContent = title + " · " + skills[key] + " / 100";
      help.lastElementChild.textContent = hint;
    }
    main.querySelectorAll("[data-skill]").forEach((input) => {
      const key = input.dataset.skill;
      input.onfocus = () => describe(key);
      input.oninput = () => {
        skills[key] = input.valueAsNumber;
        input.nextElementSibling.value = input.value;
        describe(key);
        buttons();
      };
    });
    describe("endurance");
    if (info.profile) mountZones(main.querySelector(".runner-zones"), info, (value) => {
      zones = value;
      buttons();
    });
    buttons();
    view("skills");
    cancel.onclick = () => {
      show(info);
      main.querySelector("h1").focus({ preventScroll: true });
    };
    save.onclick = () => {
      const { scope, version } = info;
      awaitingSave = window.pyren3dProfilAdjust(JSON.stringify({ scope, version, skills, hr_zones: zones }));
      if (!awaitingSave) notify("La fiche a changé. Vérifie les valeurs avant de réessayer.");
      update();
    };
  }
  function update() {
    if (!window.pyren3dProfilInfo || document.hidden || document.querySelector(modal)) return;
    const info = JSON.parse(window.pyren3dProfilInfo());
    if (!info.version || (info.role !== "visitor" && ["unknown", "loading"].includes(info.server_state))) return;
    clearTimeout(waiting);
    if (!previous || previous.scope !== info.scope || previous.version !== info.version) {
      if (awaitingSave && previous?.scope === info.scope) notify("Fiche enregistrée");
      previous = info;
      show(info);
    }
    awaitingSave = false;
  }
  loadViewer().then(() => {
    if (!main.isConnected) return;
    update();
    timer = setInterval(update, 800);
  }).catch(() => {
    clearTimeout(waiting);
    main.innerHTML = "<p>Fiche indisponible. Recharge la page pour réessayer.</p>";
  });
  return () => {
    clearTimeout(waiting);
    clearInterval(timer);
  };
}

import { zonesMarkup, mountZones } from "./heart-zones.js";
import { sportButtons } from "./sport-import.js";

const labels = {
  climb: "Montée", descent: "Descente", technique: "Technique", poles: "Bâtons",
  digestion: "Digestion", heat: "Chaleur", altitude: "Altitude", endurance: "Endurance",
  recovery: "Récupération",
};
const options = '<option value="female">Féminin</option><option value="male">Masculin</option>';

export function identityMarkup() {
  return `<div class="hm-kicker">Fiche coureur</div>
    <h1><input aria-label="Prénom ou pseudo" maxlength="24" autocomplete="off" placeholder="Mon athlète" id="runner-name"></h1>
    <input type="hidden" id="pf-avatar">
    <div class="runner-choice">
      <label>Sexe <small>facultatif</small>
        <select name="sex"><option value="">Non renseigné</option><option value="female">Femme</option><option value="male">Homme</option></select>
      </label>
      <details>
        <summary>Personnaliser mon avatar</summary>
        <label>Portrait<select name="portrait"><option value="">Automatique</option>${options}</select></label>
        <label>Personnage 3D<select name="runner"><option value="">Automatique</option>${options}</select></label>
        <small>Le sexe guide les choix automatiques. Ces préférences suivent ta fiche privée. Le pseudo reste sur cet appareil.</small>
      </details>
    </div>`;
}

export function portrait({ portrait, sex }) {
  return portrait || sex || "female";
}

function writeDraft(input, value) {
  input.value = JSON.stringify(value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function identity(root, avatar) {
  const box = root.querySelector("#runner-identity");
  box.innerHTML = identityMarkup();
  const alias = box.querySelector("#runner-name");
  alias.value = avatar.alias;
  const selects = [...box.querySelectorAll("select")];
  for (const select of selects) select.value = avatar.appearance[select.name] || "";
  const preview = (look) => root.classList.toggle("summit", portrait(look) === "male");
  preview(avatar.appearance);
  function change() {
    const appearance = Object.fromEntries(selects.map(s => [s.name, s.value || null]));
    preview(appearance);
    writeDraft(box.querySelector("#pf-avatar"), { alias: alias.value.trim(), appearance });
  }
  alias.oninput = change;
  for (const select of selects) select.onchange = change;
}

function skills(host) {
  const container = host.querySelector("#pf-skills");
  const help = container.querySelector(".runner-help");
  function describe(input) {
    const hint = host.querySelector("#pf-hint-" + input.dataset.apt);
    help.textContent = hint.textContent;
  }
  for (const input of container.querySelectorAll("[data-apt]")) {
    const label = input.labels[0];
    input.setAttribute("aria-label", label.textContent);
    label.textContent = labels[input.dataset.apt] || label.textContent;
    input.onfocus = () => describe(input);
    input.oninput = () => describe(input);
  }
  describe(container.querySelector('[data-apt="endurance"]'));
  const calibration = host.querySelector("#pf-calibration");
  host.querySelector(".runner-extra").before(calibration);
  calibration.append(container.querySelector(".ath-intro"));
}

// Keep the real editor mounted so validation, calibration, imports and consent
// all work against a single draft. Only the in-game HUD uses the modal layout.
export function mountAthlete(root, { loadViewer, notify }) {
  root.innerHTML = `<header class="hm-nav">
      <a class="hm-brand" href="#accueil"><img src="assets/favicon.svg" alt="">Pyrénées 3D</a>
      <a href="#accueil" class="runner-close">Fermer <svg aria-hidden="true"><use href="assets/navigation.svg#plus"/></svg></a>
    </header>
    <div role="status"></div>
    <main class="runner"><p>Chargement de la fiche…</p></main>
    <button class="runner-logout" data-action="logout">Me déconnecter</button>`;
  const main = root.querySelector("main");
  const host = document.getElementById("profil-dialog");
  const anchor = document.createComment("profil-dialog");
  host.before(anchor);
  host.setAttribute("data-inline", "");
  main.append(host);
  const controller = new AbortController();
  const { signal } = controller;
  const read = () => JSON.parse(window.pyren3dProfilInfo());
  let timer, lastVersion, expanded = false;
  function refresh() {
    if (signal.aborted) return;
    // On desktop the terrain loads asynchronously before Rust wires the editor.
    const info = window.pyren3dProfilInfo && read();
    if (!info?.version || (info.role !== "visitor" && ["unknown", "loading"].includes(info.server_state))) {
      timer ??= setInterval(refresh, 300);
      return;
    }
    clearTimeout(waiting);
    clearInterval(timer);
    timer = null;
    main.querySelector(":scope > p")?.remove();
    if (!info.sheet || !host.querySelector("#runner-identity")) {
      if (lastVersion != null && lastVersion !== info.version) notify("Fiche mise à jour");
      window.pyren3dProfilOpen();
      return;
    }
    lastVersion = info.version;
    const { avatar, zones, saving, tab } = info.sheet;
    identity(root, avatar);
    const details = host.querySelector(".runner-choice details");
    details.open = expanded;
    details.ontoggle = () => { if (details.isConnected) expanded = details.open; };
    skills(host);
    const heart = host.querySelector("#runner-heart");
    heart.innerHTML = zonesMarkup();
    const updateZones = mountZones(heart, zones, value => writeDraft(heart.querySelector("#pf-zones"), value));
    const links = host.querySelector(".runner-imports");
    links.innerHTML = sportButtons();
    for (const button of links.querySelectorAll("[data-provider]")) {
      const name = button.dataset.provider;
      button.dataset.pf = "tab";
      button.dataset.v = name;
      button.id = "pf-tab-" + name;
      button.setAttribute("aria-expanded", tab === name);
      button.setAttribute("aria-controls", "pf-" + name);
    }
    // Registered after the editor's delegated listener, so the selected panel
    // and the dirty flag already reflect the click.
    host.onclick = (event) => {
      const service = event.target.closest("[data-provider]")?.dataset.provider;
      if (service) {
        const panel = host.querySelector("#pf-" + service);
        if (!panel.hidden) panel.scrollIntoView({ block: "nearest" });
      }
      if (event.target.closest("[data-pf=neutral]")) buttons(read().sheet);
    };
    const actions = host.querySelector(".pf-actions");
    host.inert = saving;
    function buttons(state) {
      actions.hidden = !info.confirm_revoke && !state.saving && !state.dirty;
    }
    buttons(info.sheet);
    host.oninput = (event) => {
      // The WebAssembly listener on the host reads the changed field first.
      const state = read().sheet;
      if (!state) return;
      buttons(state);
      if (event.target.closest("#pf-form")) updateZones(state.zones);
      if (event.target.matches(".pf-input, [data-apt], #pf-avatar, #pf-zones, #pf-consent, #pf-efficiency")) {
        links.querySelector('[aria-expanded="true"]')?.click();
      }
    };
    if (host.querySelector(".runner-extra [aria-invalid=true]")) host.querySelector(".runner-extra").open = true;
    if (info.errors.length) host.querySelector("[aria-invalid=true]")?.scrollIntoView({ block: "nearest" });
    else if (info.message) host.querySelector(".pf-msg")?.scrollIntoView({ block: "nearest" });
  }
  host.addEventListener("sheet-render", () => queueMicrotask(refresh), { signal });
  const fail = () => {
    const text = main.querySelector(":scope > p");
    if (text) text.textContent = "Fiche indisponible. Vérifie ta connexion puis recharge la page.";
  };
  const waiting = setTimeout(fail, 10000);
  loadViewer().then(refresh).catch(fail);
  return () => {
    controller.abort();
    clearTimeout(waiting);
    clearInterval(timer);
    host.onclick = host.oninput = null;
    host.inert = false;
    window.pyren3dProfilLeaveSheet?.();
    host.removeAttribute("data-inline");
    anchor.replaceWith(host);
  };
}

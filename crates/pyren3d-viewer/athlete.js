import { zonesMarkup, mountZones } from "./heart-zones.js";
import { sportButtons } from "./sport-import.js";

const options = '<option value="female">Féminin</option><option value="male">Masculin</option>';

const sexChoices = [
  ["female", "Femme", '<circle cx="12" cy="8.5" r="6"/><path d="M12 14.5V22m-3.5-3.5h7"/>'],
  ["male", "Homme", '<circle cx="9.5" cy="14.5" r="6.5"/><path d="M14.1 9.9 21 3m-6 0h6v6"/>'],
  ["", "Non renseigné", '<circle cx="12" cy="12" r="9" stroke-dasharray="2.71 3.57"/><path d="M8.5 12h7"/>'],
];

export function identityMarkup(sex) {
  const choices = sexChoices.map(([value, label, icon]) => `<label>
    <input type="radio" name="sex" value="${value}"${value === (sex || "") ? " checked" : ""}>
    <svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${label}
  </label>`).join("");
  return `<div class="hm-kicker">Fiche coureur</div>
    <h1><input aria-label="Prénom ou pseudo" maxlength="24" autocomplete="off" placeholder="Mon athlète" id="runner-name"></h1>
    <input type="hidden" id="pf-avatar">
    <div class="runner-choice">
      <fieldset class="runner-sex">
        <legend>Sexe <small>facultatif</small></legend>
        <div>${choices}</div>
      </fieldset>
      <details>
        <summary>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/></svg>
          Personnaliser mon avatar
          <svg aria-hidden="true"><use href="assets/navigation.svg#chevron-right"/></svg>
        </summary>
        <label><svg aria-hidden="true"><use href="assets/navigation.svg#user"/></svg>Portrait<select name="portrait"><option value="">Automatique</option>${options}</select></label>
        <label><svg aria-hidden="true"><use href="assets/navigation.svg#run"/></svg>Personnage 3D<select name="runner"><option value="">Automatique</option>${options}</select></label>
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
  box.innerHTML = identityMarkup(avatar.appearance.sex);
  const alias = box.querySelector("#runner-name");
  alias.value = avatar.alias;
  const selects = [...box.querySelectorAll("select")];
  for (const select of selects) select.value = avatar.appearance[select.name] || "";
  const preview = (look) => root.classList.toggle("summit", portrait(look) === "male");
  preview(avatar.appearance);
  function change() {
    const sex = box.querySelector('input[name="sex"]:checked').value || null;
    const appearance = { sex, ...Object.fromEntries(selects.map(s => [s.name, s.value || null])) };
    preview(appearance);
    writeDraft(box.querySelector("#pf-avatar"), { alias: alias.value.trim(), appearance });
  }
  alias.oninput = change;
  box.querySelector(".runner-choice").onchange = change;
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
  let timer, pendingSave = false, expanded = false;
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
    root.querySelector(".runner-logout").hidden = info.role === "visitor";
    if (!info.sheet || !host.querySelector("#runner-identity")) {
      window.pyren3dProfilOpen();
      return;
    }
    const { avatar, zones, saving, tab } = info.sheet;
    const status = host.querySelector("#pf-sync");
    if (pendingSave && !saving && !info.message && !info.sheet.dirty && status &&
        status.getBoundingClientRect().bottom < 0) notify(status.textContent);
    pendingSave = saving && !info.confirm_revoke;
    identity(root, avatar);
    const details = host.querySelector(".runner-choice details");
    details.open = expanded;
    details.ontoggle = () => { if (details.isConnected) expanded = details.open; };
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
      if (state.dirty && root.querySelector(":scope > [role=status]")?.textContent) notify("");
      if (event.target.closest("#pf-form")) updateZones(state.zones);
      if (event.target.matches(".pf-input, [data-apt], #pf-avatar, #pf-zones, #pf-consent")) {
        links.querySelector('[aria-expanded="true"]')?.click();
      }
    };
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

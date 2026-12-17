import { accountId, mountSignIns } from "./access.js";
import { bibWarning, defaultBibName } from "./bib-account.js";
import { zonesMarkup, mountZones } from "./heart-zones.js";
import { raceNameIssue } from "./race-catalog.js";
import { avatars, avatarId, avatarIcon } from "./race-avatar.js";
import { sportButtons } from "./sport-import.js";

const sexChoices = [
  ["female", "Femme", '<circle cx="12" cy="8.5" r="6"/><path d="M12 14.5V22m-3.5-3.5h7"/>'],
  ["male", "Homme", '<circle cx="9.5" cy="14.5" r="6.5"/><path d="M14.1 9.9 21 3m-6 0h6v6"/>'],
  ["", "Non renseigné", '<circle cx="12" cy="12" r="9" stroke-dasharray="2.71 3.57"/><path d="M8.5 12h7"/>'],
];

export function identityMarkup(sex, badge) {
  const options = Object.entries(avatars).map(([id, label]) => `<label title="${label}">
    <input type="radio" name="badge" aria-label="${label}" value="${id}"${id === avatarId(badge) ? " checked" : ""}>
    ${avatarIcon(id)}
  </label>`).join("");
  const choices = sexChoices.map(([value, label, icon]) => `<label>
    <input type="radio" name="sex" value="${value}"${value === (sex || "") ? " checked" : ""}>
    <svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${label}
  </label>`).join("");
  return `<div class="hm-kicker">Fiche coureur</div>
    <h1><label for="runner-name">Pseudo en compétition</label>
      <span class="runner-edit"><input maxlength="24" autocomplete="nickname" placeholder="Choisir mon pseudo" id="runner-name" aria-describedby="runner-name-hint">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15z"/></svg></span></h1>
    <fieldset class="runner-avatars">
      <legend>Mon avatar <span>${avatars[avatarId(badge)]}</span></legend>
      <div>${options}</div>
    </fieldset>
    <small id="runner-name-hint" aria-live="polite"></small>
    <a class="runner-return" hidden>Retour à la compétition</a>
    <input type="hidden" id="pf-avatar">
    <fieldset class="runner-sex">
      <legend>Sexe <small>facultatif</small></legend>
      <div>${choices}</div>
    </fieldset>`;
}

export function portrait({ sex }) {
  return sex === "male" ? "male" : "female";
}

function writeDraft(input, value) {
  input.value = JSON.stringify(value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function identity(root, avatar, raceId) {
  const box = root.querySelector("#runner-identity");
  box.innerHTML = identityMarkup(avatar.appearance.sex, avatar.badge);
  const alias = box.querySelector("#runner-name");
  const fallback = defaultBibName(accountId());
  alias.value = avatar.alias || fallback;
  if (fallback) alias.placeholder = fallback;
  const hint = box.querySelector("#runner-name-hint");
  const back = box.querySelector(".runner-return");
  if (raceId) back.href = "#competition/" + raceId;
  function draftName() {
    const name = alias.value.trim().normalize("NFC");
    // Editing another field must not turn a suggestion into a custom name.
    return !avatar.alias && name === fallback ? "" : name;
  }
  function validateName() {
    const name = draftName();
    const issue = name ? raceNameIssue(name) : "";
    alias.setAttribute("aria-invalid", String(!!issue));
    hint.textContent = issue || bibWarning(accountId()) ||
      (!name && fallback
        ? "Pseudo automatique. Tu peux le modifier ici."
        : "Ton compte conserve ce pseudo et cet avatar pour tes prochains dossards.");
  }
  validateName();
  const preview = (look) => root.classList.toggle("summit", portrait(look) === "male");
  preview(avatar.appearance);
  function change() {
    validateName();
    const sex = box.querySelector('input[name="sex"]:checked').value || null;
    const badge = box.querySelector('input[name="badge"]:checked').value;
    box.querySelector(".runner-avatars legend span").textContent = avatars[badge];
    const appearance = { sex };
    preview(appearance);
    writeDraft(box.querySelector("#pf-avatar"), { alias: draftName(), badge, appearance });
  }
  alias.oninput = change;
  box.querySelector(".runner-avatars").onchange = change;
  box.querySelector(".runner-sex").onchange = change;
}

// Keep the real editor mounted so validation, calibration, imports and consent
// all work against a single draft. Only the in-game HUD uses the modal layout.
export function mountAthlete(root, { loadProfile, notify, raceId }) {
  const main = root.querySelector("main");
  const host = document.getElementById("profil-dialog");
  const anchor = document.createComment("profil-dialog");
  host.before(anchor);
  host.setAttribute("data-inline", "");
  main.append(host);
  const signIns = document.createElement("section");
  signIns.className = "runner-signins";
  main.append(signIns);
  const controller = new AbortController();
  const { signal } = controller;
  const read = () => JSON.parse(window.pyren3dProfilInfo());
  let timer, pendingSave = false;
  function refresh() {
    if (signal.aborted) return;
    // The Rust account bridge publishes the profile asynchronously.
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
    if (!signIns.hasChildNodes() && info.role !== "visitor") {
      mountSignIns(signIns, () => {
        const sheet = read().sheet;
        return !sheet || sheet.dirty || sheet.saving;
      });
    }
    const { avatar, zones, saving, tab } = info.sheet;
    const status = host.querySelector("#pf-sync");
    if (pendingSave && !saving && !info.message && !info.sheet.dirty && status) {
      const bounds = status.getBoundingClientRect();
      if (bounds.bottom < 0 || bounds.top >= root.clientHeight) notify(status.textContent);
    }
    pendingSave = saving && !info.confirm_revoke;
    identity(root, avatar, raceId);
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
      host.querySelector(".runner-return").hidden = !raceId || !actions.hidden;
      const save = host.querySelector("#pf-save");
      if (save && !state.saving) save.disabled = host.querySelector("#runner-name").getAttribute("aria-invalid") === "true";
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
  loadProfile().then(refresh).catch(fail);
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

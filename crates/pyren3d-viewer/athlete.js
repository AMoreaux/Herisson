import { mountLanguageChoice } from "./language.js";
import { accountId, mountSignIns, takePrefill } from "./access.js";
import { bibWarning, defaultBibName } from "./bib-account.js";
import { zonesMarkup, mountZones } from "./heart-zones.js";
import { raceNameIssue } from "./race-catalog.js";
import { avatars, avatarId, avatarIcon } from "./race-avatar.js";
import { accountCall, prefillActivity } from "./coros.js";
import { mountAnalyticsChoice } from "./analytics.js";
import { currentClient, hasCorosGrant } from "./auth.js";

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

function identity(root, avatar, raceId, conflict) {
  const box = root.querySelector("#runner-identity");
  box.innerHTML = identityMarkup(avatar.appearance.sex, avatar.badge);
  mountLanguageChoice(box);
  const alias = box.querySelector("#runner-name");
  const fallback = defaultBibName(accountId());
  alias.value = avatar.alias || fallback;
  if (fallback) alias.placeholder = "Pseudo automatique";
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
    const issue = (name === avatar.alias && conflict) || (name ? raceNameIssue(name) : "");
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

const services = ["coros", "strava"];

function servicesMarkup(member) {
  return `<h2>Mes services</h2>
    ${member ? `<p class="runner-account-note" aria-live="polite"></p>` : ""}
    <div class="runner-services">${services.map(service => {
      const name = service === "coros" ? "COROS" : "Strava";
      return `<div>
        <button type="button" data-provider="${service}" aria-label="Activités ${name}">
          <img alt="" src="assets/${service}.${service === "coros" ? "png" : "svg"}">
          <span>Importer</span>
        </button>
        ${member ? `<button type="button" data-sport="custom:${service}" disabled>Associer à mon compte</button>` : ""}
      </div>`;
    }).join("")}
      <button type="button" id="pf-tab-physio" data-pf="tab" data-v="physio" aria-controls="pf-form">Saisie manuelle</button>
    </div><p role="status"></p>`;
}

function showSources(host, sources) {
  const maximum = host.querySelector("#pf-hrmax-badge");
  if (maximum) maximum.textContent = sources.hrmax === "strava" ? "Observée" : "Estimée";
  for (const label of host.querySelectorAll('label[for^="pf-"]')) {
    const field = label.htmlFor.replace(/^pf-(skill-)?/, "");
    const service = sources[field];
    const current = label.querySelector(".runner-source");
    if (current && current.dataset.source === service) continue;
    current?.remove();
    if (!services.includes(service)) continue;
    const badge = document.createElement("img");
    badge.className = "runner-source";
    badge.dataset.source = service;
    badge.alt = service === "coros" ? "COROS" : "Strava";
    badge.title = field === "hrmax" ? "Pic observé sur plusieurs sorties Strava" : badge.alt;
    badge.src = "assets/" + (service === "coros" ? "coros.png" : "strava.svg");
    label.append(badge);
  }
}

export function canPrefill(info, scope) {
  return info.scope === scope && info.active === "none" && info.server_state === "loaded" &&
    !!info.sheet && !info.sheet.dirty && !info.sheet.saving && !services.includes(info.sheet.tab);
}

export function showManualForm(form, event) {
  // Typing also selects this tab. Leave that field and its caret in place.
  if (!event.isTrusted) return;
  form.scrollIntoView({ block: "start" });
  // A tap should reveal the fields without bringing up the on-screen keyboard.
  if (event.detail === 0) form.querySelector("#pf-mass").focus({ preventScroll: true });
}

// Keep the real editor mounted so validation, calibration, imports and consent
// all work against a single draft. Only the in-game HUD uses the modal layout.
export function mountAthlete(root, { loadProfile, notify, raceId, showCompetition }) {
  const main = root.querySelector("main");
  const host = document.getElementById("profil-dialog");
  const anchor = document.createComment("profil-dialog");
  host.before(anchor);
  host.setAttribute("data-inline", "");
  main.append(host);
  const controller = new AbortController();
  const { signal } = controller;
  mountAnalyticsChoice(main, currentClient(), accountId(), signal);
  const read = () => JSON.parse(window.pyren3dProfilInfo());
  let pendingSave = false;
  const statuses = {};
  let initialized = false, autoReading = false;
  function paintStatus(service) {
    showCompetition?.(services.some(provider => !!statuses[provider]?.link));
    const button = host.querySelector(`[data-provider="${service}"]`);
    if (!button) return;
    const linked = statuses[service]?.link;
    button.classList.toggle("linked", !!linked);
    const imported = host.querySelector(`.runner-source[data-source="${service}"]`);
    const status = linked ? "Activités reliées" : statuses[service] === null ? "Vérifier l’accès"
      : imported && service === "coros" ? "Import ponctuel" : "Importer";
    button.querySelector("span").textContent = status;
    button.setAttribute("aria-label", (service === "coros" ? "COROS" : "Strava") + " · " + status);
  }
  host.addEventListener("activity-status", ({ detail }) => {
    statuses[detail.provider] = detail.failed ? null : { link: detail.link };
    paintStatus(detail.provider);
  }, { signal });

  async function loadServices(uid, scope) {
    await Promise.all(services.map(async service => {
      let status;
      try {
        status = await accountCall(uid, { action: "status" }, signal, service);
      } catch {
        status = null;
      }
      if (signal.aborted || accountId() !== uid || service in statuses) return;
      statuses[service] = status;
      paintStatus(service);
    }));
    // Leaving the sheet during the status checks must not consume the login.
    if (signal.aborted || accountId() !== uid || !canPrefill(read(), scope) || !takePrefill(uid)) return;
    // Read COROS first. Never start a new authorization or save in the background.
    autoReading = true;
    try {
      for (const service of services) {
        if (signal.aborted || accountId() !== uid || read().scope !== scope) return;
        const status = statuses[service];
        if (!status?.link && !(service === "coros" && hasCorosGrant(uid))) continue;
        const note = host.querySelector(".runner-imports [role=status]");
        note.textContent = service === "coros" ? "Lecture des mesures COROS…" : "Lecture des sorties Strava…";
        if (!await prefillActivity(uid, service, status)) {
          if (!signal.aborted && note.isConnected) note.textContent = "Vérifie les informations du service ci-dessous.";
          return;
        }
      }
      if (!signal.aborted && canPrefill(read(), scope)) {
        const links = host.querySelector(".runner-imports");
        links.querySelector("[role=status]").textContent =
          "Choisis ton service pour autoriser la lecture de tes activités.";
        links.scrollIntoView({ block: "center" });
      }
    } finally {
      autoReading = false;
    }
  }
  function refresh() {
    if (signal.aborted) return;
    // The Rust account bridge publishes the profile asynchronously.
    const info = window.pyren3dProfilInfo && read();
    if (!info?.version || (info.role !== "visitor" && ["unknown", "loading"].includes(info.server_state))) {
      return;
    }
    clearTimeout(waiting);
    main.querySelector(":scope > p")?.remove();
    if (!info.sheet || !host.querySelector("#runner-identity")) {
      window.pyren3dProfilOpen();
      return;
    }
    const { avatar, zones, saving, tab } = info.sheet;
    const status = host.querySelector("#pf-sync");
    if (pendingSave && !saving && !info.message && !info.sheet.dirty && status) {
      const bounds = status.getBoundingClientRect();
      if (bounds.bottom < 0 || bounds.top >= root.clientHeight) notify(status.textContent);
    }
    pendingSave = saving && !info.confirm_revoke;
    identity(root, avatar, raceId, info.sheet.bib_taken && info.message);
    const heart = host.querySelector("#runner-heart");
    heart.innerHTML = zonesMarkup();
    const updateZones = mountZones(heart, zones, value => writeDraft(heart.querySelector("#pf-zones"), value));
    const links = host.querySelector(".runner-imports");
    const member = info.role !== "visitor" && accountId();
    links.innerHTML = servicesMarkup(member);
    const manual = links.querySelector("#pf-tab-physio");
    manual.setAttribute("aria-pressed", !services.includes(tab));
    if (member) {
      mountSignIns(links, () => {
        const sheet = read().sheet;
        return !sheet || sheet.dirty || sheet.saving;
      });
    }
    showSources(host, info.sheet.sources);
    for (const button of links.querySelectorAll("[data-provider]")) {
      const name = button.dataset.provider;
      paintStatus(name);
      button.dataset.pf = "tab";
      button.dataset.v = name;
      button.id = "pf-tab-" + name;
      button.setAttribute("aria-pressed", tab === name);
      button.setAttribute("aria-controls", "pf-" + name);
    }
    // Registered after the editor's delegated listener, so the selected panel
    // and the dirty flag already reflect the click.
    host.onclick = (event) => {
      if (event.target === manual) showManualForm(host.querySelector("#pf-form"), event);
      const service = event.target.closest("[data-provider]")?.dataset.provider;
      if (service) {
        const panel = host.querySelector("#pf-" + service);
        if (!panel.hidden && !autoReading) panel.scrollIntoView({ block: "start" });
        links.querySelector("[role=status] button")?.remove();
      }
      if (event.target.closest("[data-pf=neutral]")) {
        const state = read().sheet;
        showSources(host, state.sources);
        buttons(state);
      }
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
      if (event.target.matches(".pf-input, [data-apt]")) {
        showSources(host, state.sources);
        paintStatus("coros");
      }
      if (state.dirty && root.querySelector(":scope > [role=status]")?.textContent) notify("");
      if (event.target.closest("#pf-form")) updateZones(state.zones);
      if (event.target.matches(".pf-input, [data-apt], #pf-avatar, #pf-zones, #pf-consent")) {
        if (links.querySelector('[data-provider][aria-pressed="true"]')) manual.click();
      }
    };
    if (!initialized && member && info.server_state === "loaded" && !info.dev) {
      initialized = true;
      loadServices(member, info.scope);
    }
    if (info.sheet.bib_taken) {
      host.querySelector(".pf-msg")?.remove();
      host.querySelector("#runner-name").focus();
    } else if (info.errors.length) host.querySelector("[aria-invalid=true]")?.scrollIntoView({ block: "nearest" });
    else if (info.sheet.import_notice) {
      host.querySelector(".pf-msg")?.remove();
      const notice = links.querySelector("[role=status]");
      notice.textContent = info.message;
      if (services.includes(tab)) {
        const panel = host.querySelector("#pf-" + tab);
        if (!autoReading) panel.scrollIntoView({ block: "start" });
        else {
          notice.textContent = "Fiche préremplie. ";
          const review = document.createElement("button");
          review.className = "pf-link";
          review.textContent = "Voir les écarts";
          review.onclick = () => panel.scrollIntoView({ block: "start" });
          notice.append(review);
        }
      } else if (!autoReading) links.scrollIntoView({ block: "nearest" });
    } else if (info.message) host.querySelector(".pf-msg")?.scrollIntoView({ block: "nearest" });
  }
  host.addEventListener("sheet-render", () => queueMicrotask(refresh), { signal });
  const fail = () => {
    const text = main.querySelector(":scope > p");
    if (text) {
      text.classList.remove("hm-loading");
      text.textContent = "Fiche indisponible. Vérifie ta connexion puis recharge la page.";
    }
  };
  const waiting = setTimeout(fail, 10000);
  loadProfile().then(refresh).catch(fail);
  return () => {
    controller.abort();
    clearTimeout(waiting);
    host.onclick = host.oninput = null;
    host.inert = false;
    window.pyren3dProfilLeaveSheet?.();
    host.removeAttribute("data-inline");
    anchor.replaceWith(host);
  };
}

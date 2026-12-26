import { incidentHelp } from "./race-preparation.js";
import { lampModes, lightingProducts, lightPlan, product } from "./race-catalog.js";
import { crampPolicyMarkup, decisionMarkup, incidentTitle, jumpToIncident, pendingIncidents, pendingLamp, updateDeadline } from "./race-decisions.js";
import { lampControls, updateLamp } from "./race-light.js";

export function soloLight(id, spares, mode, auto) {
  if (!id) return null;
  return lightPlan(product(id), spares, mode, auto);
}

export function nextIncident(state) {
  const events = state?.raceEvents ?? [];
  return pendingIncidents(events)[0] ?? pendingLamp(events);
}

const automaticRule = "Sans réponse, la consigne s’applique si l’imprévu persiste après 2 minutes simulées.";

export function soloDecisions(state, asking) {
  const choices = decisionMarkup(state.raceEvents, state);
  const event = pendingIncidents(state.raceEvents)[0];
  const detail = event && (event.cramp ?? event.injury ?? event.weather ?? event.digestion);
  if (detail?.deadline == null) return choices;
  const pause = asking ? "Avec « Me demander », la course se met en pause. " : "";
  return `<p>${pause}Le décompte reprend avec la course. ${automaticRule}</p>${choices}`;
}

const options = choices => Object.entries(choices).map(([key,label]) =>
  `<option value="${key}">${label}</option>`).join("");
const injury = options({ slow:"Ralentir", steady:"Maintenir un effort modéré", rest:"S’arrêter" });

function setup(planning) {
  const lamps = lightingProducts.filter(p => p.hours);
  return `${planning ? "" : "<p>Les réglages s’appliquent à partir de maintenant et restent fixes jusqu’au bilan.</p>"}
    <label>Imprévus<select name="mode">
      ${planning ? '<option value="">Désactivés</option>' : ""}
      <option value="realiste">Réaliste</option><option value="aventure">Imprévus renforcés</option>
    </select></label>
    <p>${incidentHelp}</p>
    <div data-settings>
    <h3>Éclairage de nuit</h3>
    <label>Frontale<select name="model">${lamps.map(p => `<option value="${p.id}">${p.produit}</option>`).join("")}
      <option value="">Sans frontale</option></select></label>
    <fieldset>
      <label>Mode<select name="beam">${lampModes.map((name,i) => `<option value="${i}" ${i === 1 ? "selected" : ""}>${name}</option>`).join("")}</select></label>
      <label>Rechanges<select name="spares"><option>0</option><option selected>1</option><option>2</option><option>3</option></select></label>
      <label><input type="checkbox" name="swap" checked> Remplacer à la panne</label>
    </fieldset>
    <p data-weight></p>
    <details><summary>Consignes automatiques</summary>
      <p>${automaticRule} Avec « Me demander », la course se met en pause pour te laisser choisir.</p>
      <label>Nausées<select name="digest">${options({slow:"Ralentir",hold:"Suspendre les prises prévues",rest:"Pause de 5 min",continue:"Garder le plan"})}</select></label>
      <label>Pluie<select name="rain">${options({continue:"Garder le plan",slow:"Ralentir",jacket:"Enfiler l’imperméable si disponible"})}</select></label>
      <p data-shell-note hidden>Ajoute une veste imperméable pour pouvoir l’enfiler sous la pluie. Un coupe-vent seul ne suffit pas.</p>
      <label>À l’éclaircie<select name="clearing">${options({continue:"Garder la veste",remove:"Retirer la veste"})}</select></label>
      <label>Rafales<select name="gust">${options({slow:"Ralentir",continue:"Garder le plan",rest:"Pause de 2 min"})}</select></label>
      ${crampPolicyMarkup()}
      <label>Chute<select name="fall">${injury}</select></label>
      <label>Ampoule<select name="blister">${injury}</select></label>
    </details>
    </div>
    ${planning ? "" : '<button type="submit" class="se-primary">Activer les imprévus</button>'}`;
}

export function soloForm(planning) {
  const form = document.createElement("form");
  form.className = "se-form";
  form.innerHTML = setup(planning);
  form.onsubmit = e => e.preventDefault();
  form.onchange = () => {
    const {light,mode} = read(form);
    form.querySelector("[data-settings]").hidden = !mode;
    form.querySelector("fieldset").hidden = !light;
    form.querySelector("[data-weight]").textContent = light
      ? `${light.grams} g ajoutés au sac · ${light.hours[light.mode]} h par jeu. Allumage au crépuscule et extinction à l’aube.`
      : planning ? "" : "Sans frontale, tu marches de nuit.";
  };
  form.onchange();
  return form;
}

export function setSoloShell(form, available) {
  const rain = form.elements.rain;
  rain.querySelector('[value="jacket"]').disabled = !available;
  if (!available && rain.value === "jacket") rain.value = "continue";
  form.querySelector("[data-shell-note]").hidden = available;
  form.elements.clearing.closest("label").hidden = !available;
}

export function soloSettings(form) {
  const data = read(form);
  return data.mode ? data : null;
}

function read(form) {
  const { mode, model, spares, beam, swap, rain, clearing, gust, digest, cramp, fall, blister } = Object.fromEntries(new FormData(form));
  return { mode, rain, clearing, gust, digest, cramp, fall, blister, light: soloLight(model, +spares, +beam, !!swap) };
}

// Opening the panel borrows the normal pause. Never resume a manually
// paused outing, an unrelated run or an outstanding terrain alert.
export function soloPanel(root, call, tick) {
  const dialog = document.createElement("dialog");
  dialog.id = "rh-incidents";
  dialog.setAttribute("aria-labelledby","se-title");
  dialog.innerHTML = `<header><h2 id="se-title">Imprévus de course</h2><button aria-label="Fermer">×</button></header>
    <div data-content></div><p role="status"></p>`;
  root.append(dialog);
  const content = dialog.querySelector("[data-content]");
  const message = dialog.querySelector('[role="status"]');
  const notice = root.querySelector("#rh-incident-now");
  const button = root.querySelector("#rh-incidents-open");
  let session, resume = false, notified, seenLamp, lightOnly;
  function close() {
    dialog.close();
    if (resume && call("now")?.runId === session) call("resume");
    resume = false;
    tick();
  }
  dialog.oncancel = e => { e.preventDefault(); close(); };
  dialog.querySelector("header button").onclick = close;
  function prompt(state, s) {
    lightOnly = lightOnly && !!state.headlamp;
    dialog.toggleAttribute("data-lamp-only", lightOnly);
    const choices = lightOnly ? "" : soloDecisions(state, s.asking);
    content.innerHTML = lightOnly ? lampControls() : `<p>${s.ready ? "Prêt au départ" : "Sortie en pause"} · ${state.mode === "aventure" ? "Imprévus renforcés" : "Réaliste"}</p>
      ${choices || "<p>Aucune décision en attente.</p>"}
      ${state.paceCap === 20 ? "<p>Marche uniquement</p>" : state.paceCap ? `<p>Effort plafonné à ${state.paceCap} %</p>` : ""}
      ${state.headlamp ? lampControls() : "<p>Sans frontale, tu marches de nuit.</p>"}
      <button class="se-primary" data-back>Retour à la sortie</button>`;
    updateDeadline(content,s.time);
    if (state.headlamp) {
      updateLamp(sel => content.querySelector(sel),state);
      if (lightOnly) dialog.querySelector("#se-title").textContent = content.querySelector("[data-light-title]").textContent;
      if (s.ready) for (const b of content.querySelectorAll("[data-race-act]")) b.disabled = true;
    }
  }
  function open(s, entry, prompted = false) {
    if (!s?.free || s.finished || dialog.open) return;
    session = s.runId;
    resume = prompted;
    if (!s.ready && !s.paused) {
      const pause = call("pause");
      if (!pause.resume) return;
      resume = true;
    }
    lightOnly = !!entry?.lamp && document.body.hasAttribute("data-mobile");
    dialog.removeAttribute("data-lamp-only");
    dialog.querySelector("#se-title").textContent = "Imprévus de course";
    message.textContent = "";
    if (s.incidents) {
      const current = call("incidents");
      const next = nextIncident(current);
      if (next?.headlamp) seenLamp = [session, next.id, next.headlamp.emptyAt].join("/");
      prompt(current,s);
    }
    else {
      const form = soloForm(false);
      setSoloShell(form, s.rainShell);
      content.replaceChildren(form);
      form.onsubmit = e => {
        e.preventDefault();
        const result = call("enable-events", undefined, {runId:session, settings:read(form)});
        if (result.error) message.textContent = result.error;
        else close();
      };
    }
    dialog.showModal();
    const target = entry?.lamp ? "[data-light]" : entry?.episode ? `[data-decision="${Number(entry.episode)}"]` : "[data-decision]";
    const first = !entry && content.querySelector(".tv-overview button");
    (first || content.querySelector(target))?.focus();
  }
  content.addEventListener("click", e => {
    if (e.target.closest("[data-back]")) return close();
    const jump = e.target.closest("[data-jump-incident]");
    if (jump) return jumpToIncident(content, jump.dataset.jumpIncident);
    const button = e.target.closest("[data-race-act]");
    if (!button) return;
    const {raceAct:kind, episode, choice, value} = button.dataset;
    const decision = {kind, episode:episode && +episode, choice, value:value && +value};
    const result = call("decide",undefined,{runId:session,decision});
    if (result.error) { message.textContent = result.error; return; }
    const state = call("incidents");
    if (lightOnly && kind !== "lampMode") return close();
    if (episode && !nextIncident(state)) return close();
    prompt(state,call("now"));
    message.textContent = episode ? "Décision enregistrée." : "Éclairage mis à jour.";
    const next = nextIncident(state);
    if (next) jumpToIncident(content, next.headlamp ? "light" : next.id);
    else content.querySelector("[data-light]")?.focus();
  });
  return {
    open,
    dialog,
    update(s, state) {
      if (dialog.open && (!s?.free || s.runId !== session)) {
        resume = false;
        dialog.close();
      }
      const next = nextIncident(state);
      const acknowledged = next?.headlamp && seenLamp === [s.runId,next.id,next.headlamp.emptyAt].join("/");
      notice.hidden = !s?.free || s.finished || ((!next || acknowledged) && !state?.stopS);
      if (!notice.hidden) {
        const label = next && !acknowledged
          ? incidentTitle(next) + " · " + (next.headlamp ? "Gérer" : "Décider")
          : "Arrêt en cours · " + state.stopS + " s";
        if (notice.textContent !== label) notice.textContent = label;
      }
      const caption = state ? "Imprévus et frontale" : "Imprévus de course";
      if (button.textContent !== caption) button.textContent = caption;
      // Ask once in interactive mode. Auto mode keeps the simulated deadline.
      const id = next && !next.headlamp ? s.runId + "/" + next.id : null;
      if (id && notified !== id && s.free && (!s.paused || state.prompt) && !dialog.open && !document.querySelector("dialog[open]") && s.asking) {
        notified = id;
        open(s, undefined, state.prompt);
      }
      return !notice.hidden && next && !acknowledged ? incidentTitle(next) : "";
    },
  };
}

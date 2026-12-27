import { mountVideo } from "./studio-video.js";

// The renderer owns the local film and the previous play/pause state.
// All commands are visual. A PNG leaves the page only via a local download.
export function studioControls({
  duration, rawDuration = duration, cursor, playing, free, group, partners = 0, clips = 0, montage, timelapse,
}) {
  const film = cursor != null;
  const seconds = value => value.toFixed(1).replace(".", ",");
  let hint = film
    ? montage ? `${clips} plan${clips > 1 ? "s" : ""} de l’expédition · Glisse le curseur pour choisir un instant.`
      : "Glisse le curseur pour choisir un instant."
    : !free ? "Pose capturée · Termine ton geste et libère tes mains pour changer de pose."
      : group ? partners ? "Le cadrage libre inclut les partenaires proches."
        : "Pour une photo de groupe, rapproche-toi de ta cordée."
      : "Aventure en pause · Choisis ta pose et ton cadrage.";
  if (film && timelapse) hint += " Le soleil suit le curseur. L’heure de l’aventure reste inchangée.";
  return {
    film,
    canReplay: rawDuration >= 1,
    canEdit: clips > 0,
    title: rawDuration < 1 ? "Rejeu en préparation" : `Rejeu · ${seconds(rawDuration)} s`,
    toggle: playing ? "Pause" : cursor >= duration ? "Revoir" : "Lecture",
    time: film ? `${seconds(cursor)} / ${seconds(duration)} s` : "",
    hint: group ? `La cordée continue en direct. ${hint}` : hint,
  };
}

export function mountStudio(command, canvas) {
  const dialog = document.createElement("dialog");
  dialog.id = "av-studio";
  dialog.setAttribute("aria-label", "Photo et rejeu");
  dialog.innerHTML = `
    <header>
      <button type="button" data-id="photo" aria-pressed="true">Photo</button>
      <button type="button" data-id="replay" aria-pressed="false">Rejeu</button>
      <button type="button" data-id="highlights" aria-pressed="false">Moments forts</button>
      <button type="button" data-id="preview" aria-expanded="true" aria-controls="av-studio-tools">Aperçu</button>
      <button type="button" data-id="close" title="Fermer · Échap" autofocus>Fermer</button>
    </header>
    <div data-id="tools" id="av-studio-tools">
      <div data-id="cameras">
        <label>Caméra<select data-id="lens" aria-label="Caméra">
          <option value="standard">Libre / suivi</option>
          <option value="chest">Poitrine</option>
          <option value="eyes">Subjective</option>
          <option value="tripod">Bord du sentier</option>
          <option value="aerial">Drone cinéma</option>
        </select></label>
        <button type="button" data-id="keep">Garder en marche</button>
      </div>
      <div data-id="framing">
        <label>Pose<select data-id="pose" aria-label="Pose">
          <option value="natural">Sur le vif</option><option value="wave">Salut</option>
          <option value="victory">Victoire</option><option value="lookout">À l’horizon</option>
        </select></label>
        <label>Angle<input type="range" min="-180" max="180" step="1" value="150" data-id="angle"></label>
        <label>Distance<input type="range" min="1.25" max="12" step=".05" value="3.4" data-id="distance"></label>
        <label>Hauteur<input type="range" min="-10" max="55" step="1" value="8" data-id="elevation"></label>
      </div>
      <fieldset data-id="director" hidden>
        <legend>Mode réalisateur</legend>
        <label>Plan
          <select data-id="shot" aria-label="Plan caméra">
            <option value="classic">Classique</option>
            <option value="drone">Drone automatique</option>
            <option value="ridge">Travelling de crête</option>
            <option value="low">Contre-plongée</option>
          </select>
        </label>
        <label><input type="checkbox" data-id="timelapse"> Du lever au coucher</label>
        <span data-id="solar-time"></span>
      </fieldset>
      <div data-id="transport" hidden>
        <button type="button" data-id="toggle">Lecture</button>
        <input aria-label="Position du rejeu" data-id="time" type="range" min="0" step=".01">
        <span data-id="progress"></span>
      </div>
      <footer>
        <label><input type="checkbox" data-id="details"> Plans rapprochés</label>
        <button type="button" data-id="png">Enregistrer la photo</button>
        <button type="button" data-id="video" hidden title="Rejeu complet, sans son ni menus">Exporter la vidéo</button>
      </footer>
    </div>
    <p role="status" data-id="hint"></p>`;
  document.body.append(dialog);
  const el = key => dialog.querySelector(`[data-id="${key}"]`);
  let timer, pending, state, lastFocus;
  const hint = message => { el("hint").textContent = message; };
  const send = (id, args) => command("cinema", { id, ...args });
  const paint = (next, message = true) => {
    state = next;
    if (!next.active) return dialog.close();
    const ui = studioControls(next);
    el("photo").setAttribute("aria-pressed", String(!ui.film));
    el("replay").setAttribute("aria-pressed", String(ui.film && !next.montage));
    el("highlights").setAttribute("aria-pressed", String(!!next.montage));
    el("highlights").disabled = !ui.canEdit;
    const lens = next.lens || "standard";
    el("lens").value = lens;
    el("shot").disabled = !(next.canDirect ?? lens === "standard");
    el("shot").title = el("shot").disabled ? "Choisis Libre / suivi pour changer de plan." : "";
    el("keep").hidden = lens === (next.walking || "standard");
    el("keep").textContent = lens === "standard" ? "Reprendre la vue normale" : "Garder en marche";
    for (const key of ["angle", "distance", "elevation"]) {
      el(key).parentElement.hidden = lens !== "standard";
    }
    el("replay").textContent = ui.title;
    el("replay").disabled = !ui.canReplay;
    el("details").checked = next.details;
    el("pose").disabled = !next.free;
    el("framing").hidden = ui.film;
    el("director").hidden = !ui.film;
    el("details").closest("label").hidden = ui.film;
    el("png").textContent = ui.film || dialog.hasAttribute("data-preview") ? "Photo PNG" : "Enregistrer la photo";
    el("transport").hidden = !ui.film;
    el("toggle").textContent = ui.toggle;
    if (ui.film) {
      el("shot").value = next.shot ?? "classic";
      el("timelapse").checked = !!next.timelapse;
      el("solar-time").textContent = next.solarTime ?? "";
      el("time").max = next.duration;
      el("time").value = next.cursor;
      el("time").setAttribute("aria-valuetext", ui.time);
      el("progress").textContent = ui.time;
    }
    if (message) hint(ui.canReplay || ui.canEdit || next.group ? ui.hint
      : "Le rejeu sera disponible après une seconde sur le sentier.");
    video.sync(next);
  };
  const refresh = (id, args) => {
    try {
      paint(send(id, args), id !== "status");
    } catch (error) {
      if (id === "status") dialog.close();
      else hint(error.message);
    }
  };
  const video = mountVideo({ canvas, dialog, el, send, hint });
  const photo = () => refresh("photo", {
    pose: el("pose").value,
    angle: el("angle").valueAsNumber,
    distance: el("distance").valueAsNumber,
    elevation: el("elevation").valueAsNumber,
  });
  const finish = message => {
    clearTimeout(pending?.timer);
    pending = null;
    canvas.removeAttribute("data-studio-capture");
    el("png").disabled = false;
    el("video").disabled = false;
    hint(message);
  };
  const failed = "Capture indisponible sur cet appareil.";
  const capture = () => {
    if (state.playing) refresh("toggle");
    el("png").disabled = true;
    el("video").disabled = true;
    canvas.setAttribute("data-studio-capture", "");
    pending = { timer: setTimeout(() => finish(failed), 6000) };
  };
  canvas.addEventListener("herisson-photo", () => {
    if (!pending?.timer) return;
    // The timeout guards a missing frame. Once it arrives, let the GPU
    // readback and PNG encoding finish even on a slow device. Closing
    // the dialog still invalidates this exact request.
    const token = pending;
    clearTimeout(token.timer);
    token.timer = null;
    hint("Préparation de la photo…");
    try {
      canvas.toBlob(blob => {
        if (token !== pending) return;
        if (!blob) return finish(failed);
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `herisson-${Date.now()}.png`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 15000);
        finish("Téléchargement de la photo demandé.");
      }, "image/png");
    } catch {
      finish(failed);
    }
  });
  el("close").onclick = () => dialog.close();
  const preview = (hidden) => {
    dialog.toggleAttribute("data-preview", hidden);
    el("preview").textContent = hidden ? "Réglages" : "Aperçu";
    el("preview").setAttribute("aria-expanded", String(!hidden));
    el("png").textContent = hidden || state?.cursor != null ? "Photo PNG" : "Enregistrer la photo";
  };
  el("preview").onclick = () => preview(!dialog.hasAttribute("data-preview"));
  el("photo").onclick = photo;
  el("framing").oninput = photo;
  el("replay").onclick = () => refresh("replay");
  el("highlights").onclick = () => refresh("highlights");
  el("lens").onchange = () => refresh("lens", { lens: el("lens").value });
  el("keep").onclick = () => {
    try {
      send("keep");
      dialog.close();
    } catch (error) {
      hint(error.message);
    }
  };
  el("director").onchange = () => refresh("director", {
    shot: el("shot").value,
    timelapse: el("timelapse").checked,
  });
  el("toggle").onclick = () => refresh("toggle");
  el("details").onchange = () => refresh("details", { enabled: el("details").checked });
  el("time").oninput = () => refresh("seek", { time: el("time").valueAsNumber });
  el("png").onclick = capture;
  dialog.addEventListener("close", () => {
    clearInterval(timer);
    video.cancel();
    finish("");
    if (state?.active) {
      try { send("close"); } catch { /* The adventure has ended. */ }
    }
    state = null;
    dialog.removeAttribute("data-active");
    lastFocus?.focus?.({ preventScroll: true });
  });
  return {
    open() {
      if (dialog.open || state || document.querySelector("dialog[open]")) return;
      lastFocus = document.activeElement?.closest?.("#rh-options") ? document.getElementById("rh-more") : document.activeElement;
      preview(false);
      dialog.showModal();
      el("pose").value = "natural";
      for (const key of ["angle", "distance", "elevation"]) el(key).value = el(key).defaultValue;
      try {
        paint(send("open"));
        dialog.setAttribute("data-active", "");
        el("tools").hidden = el("highlights").hidden = el("preview").hidden = el("photo").hidden = el("replay").hidden = false;
        timer = setInterval(() => refresh("status"), 150);
      } catch (error) {
        el("tools").hidden = el("highlights").hidden = el("preview").hidden = el("photo").hidden = el("replay").hidden = true;
        hint(error.message);
      }
    },
    key(event) {
      if (!dialog.open) return false;
      event.stopImmediatePropagation();
      if (event.code === "KeyP" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        if (!event.repeat) dialog.close();
      }
      return true;
    },
    update(live) {
      if (dialog.open && !live?.adventure) dialog.close();
    },
  };
}

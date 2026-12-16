import { currentClient } from "./auth.js";

const STORAGE_KEY = "pyren3d.sortie.bilan.v1";
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const screens = { monde: "Monde ouvert", preparation: "Préparation", course: "Course", bilan: "Bilan" };

// Only attach a matching save. A short outing, another tab, or a full disk
// can leave the previous run in the only storage slot.
export function savedRun(screen, expected, read = () => localStorage.getItem(STORAGE_KEY + "." + document.body.dataset.account)) {
  try {
    const saved = JSON.parse(read());
    if (!UUID.test(saved?.run_id)) return null;
    if (screen === "monde") return saved.run_id;
    if (screen === "preparation" || expected !== saved.run_id) return null;
    return saved.run_id;
  } catch {
    return null;
  }
}

export async function sendFeedback(kind, message, screen, runId, client = currentClient()) {
  const text = message.trim();
  if (!["bug", "improvement"].includes(kind) || !Object.hasOwn(screens, screen) ||
      !text || text.length > 2000 || (runId != null && !UUID.test(runId))) {
    throw new Error("invalid");
  }
  if (!client) throw new Error("offline");
  const { error } = await client.from("feedback")
    .insert({ kind, message: text, screen, run_id: runId ?? null })
    .abortSignal(AbortSignal.timeout(15000));
  if (error) throw error;
}

function init() {
  const dialog = document.createElement("dialog");
  dialog.id = "feedback";
  dialog.lang = "fr";
  dialog.setAttribute("aria-labelledby", "fb-title");
  dialog.innerHTML = `
    <button type="button" class="fb-close" aria-label="Fermer">×</button>
    <div class="fb-place"></div>
    <h2 id="fb-title">Donner un avis</h2>
    <form>
      <fieldset aria-label="Type de retour">
        <label><input type="radio" name="kind" value="bug" checked>
          <svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="15" rx="6"/><path d="M9 6 6 3m9 3 3-3M3 9l3 2m12 0 3-2M2 14h4m12 0h4M3 20l4-3m10 0 4 3M6 12h12m-6 0v9"/></svg>Signaler un bug</label>
        <label><input type="radio" name="kind" value="improvement">
          <svg viewBox="0 0 24 24"><path d="M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9ZM10 21h4"/></svg>Proposer une idée</label>
      </fieldset>
      <div class="fb-label"><label for="fb-message"></label><output for="fb-message"></output></div>
      <textarea id="fb-message" name="message" rows="5" required maxlength="2000"></textarea>
      <label class="fb-run" hidden><input type="checkbox" name="attach"><span></span></label>
      <p class="fb-hint">L’équipe reçoit ton message, l’écran concerné et l’identifiant de ton compte. Aucune trace GPS ni donnée physiologique n’est jointe.</p>
      <p role="alert"></p>
      <div class="fb-buttons"><button type="button" class="fb-cancel">Annuler</button><button type="submit">Envoyer</button></div>
    </form>
    <div class="fb-success" hidden><p role="status">Merci ! L’équipe a bien reçu ton retour.</p><button type="button">Fermer</button></div>`;
  document.body.append(dialog);
  const find = (s) => dialog.querySelector(s);
  const form = find("form"), { message, attach, kind } = form.elements;
  const send = find('[type="submit"]'), alert = find('[role="alert"]');
  let screen, runId, resume, sending = false;
  function refresh() {
    const bug = kind.value === "bug";
    find(".fb-label label").textContent = bug ? "Que s’est-il passé ?" : "Que voudrais-tu améliorer ?";
    message.placeholder = bug
      ? "Décris les étapes, le résultat obtenu et ce que tu attendais."
      : "Explique ton idée et ce qu’elle changerait pour toi.";
    find("output").textContent = message.value.length + " / 2 000";
    send.disabled = sending || !message.value.trim();
  }
  form.oninput = refresh;
  document.addEventListener("click", (event) => {
    const opener = event.target.closest?.("[data-feedback]");
    if (!opener || dialog.open || document.querySelector("dialog[open]")) return;
    screen = opener.dataset.feedback;
    let expected = opener.dataset.runId;
    if (screen === "monde" && document.querySelector('#race-hud[data-view="race"]:not([hidden])')) {
      screen = "course";
      const command = (action) => JSON.parse(window.pyren3dCourse(JSON.stringify({ action })));
      const held = command("hud-pause");
      expected = held.runId;
      if (held.resume) resume = () => command("hud-resume");
    }
    runId = savedRun(screen, expected);
    find(".fb-place").textContent = "Pyrénées 3D  /  " + screens[screen];
    find(".fb-run").hidden = !runId;
    attach.checked = !!runId && screen !== "monde";
    find(".fb-run span").textContent = runId
      ? (screen === "monde" ? "Joindre l’identifiant du dernier bilan" : "Joindre l’identifiant de cette sortie") + " · " + runId.slice(0, 8)
      : "";
    refresh();
    dialog.showModal();
    message.focus();
  });
  dialog.onclose = () => {
    resume?.();
    resume = null;
    form.reset();
    form.hidden = false;
    find(".fb-success").hidden = true;
    alert.textContent = "";
  };
  dialog.oncancel = (e) => { if (sending) e.preventDefault(); };
  for (const b of dialog.querySelectorAll('button[type="button"]')) b.onclick = () => dialog.close();
  for (const key of ["keydown", "keyup"]) dialog.addEventListener(key, (e) => e.stopPropagation());
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (sending || !message.value.trim()) return;
    sending = true;
    alert.textContent = "";
    send.textContent = "Envoi…";
    for (const el of dialog.querySelectorAll("button,input,textarea")) el.disabled = true;
    try {
      await sendFeedback(kind.value, message.value, screen, attach.checked ? runId : null);
      form.hidden = true;
      find(".fb-success").hidden = false;
    } catch {
      alert.textContent = "Envoi impossible. Vérifie ta connexion et réessaie. Ton texte est conservé ici.";
    } finally {
      sending = false;
      for (const el of dialog.querySelectorAll("button,input,textarea")) el.disabled = false;
      send.textContent = "Envoyer";
      (form.hidden ? find(".fb-success button") : message).focus();
    }
  };
}

if (typeof document !== "undefined") init();

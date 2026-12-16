import { accountToken } from "./access.js";
// Sports providers return the original five levels. Keep their verified
// values intact for race entry and show them on the athlete card scale.
export const skillScore = (level) => (level - 1) * 25;

export function sportButtons() {
  return `<div class="sport-links" role="group" aria-label="Connecter mes activités">
    <button type="button" data-provider="strava">Strava</button>
    <button type="button" data-provider="coros">COROS</button>
  </div>`;
}

export function requirement(data) {
  if (!data.linked) return "Relie ce service à ton compte dans Athlète, puis vérifie à nouveau tes sorties.";
  const missing = [
    ["climb", "montée"],
    ["descent", "descente"],
    ["endurance", "endurance"],
  ]
    .filter(([key]) => !data.scores[key])
    .map(([, label]) => label);
  if (!data.eligible)
    return `${data.count} sortie(s) sur 90 jours. Il faut trois sorties exploitables pour chaque indicateur manquant · ${missing.join(" · ") || "volume insuffisant"}.`;
  const s = data.scores;
  return `${data.count} sorties · Montée ${skillScore(s.climb)}/100 · Descente ${skillScore(s.descent)}/100 · Endurance ${skillScore(s.endurance)}/100 · Technique commune 50/100 · ${s.vo2 ? "VO₂max " + s.vo2 : "Base aérobie commune"}.`;
}

export function eligibilityMarkup(real) {
  return `<fieldset class="an-gate" data-ability ${real ? "" : "hidden disabled"}>
    <h3 data-lock>Réaliste verrouillé</h3>
    <p>Trois sorties sur 90 jours avec montée, descente et endurance mesurables. Aucune saisie manuelle.</p>
    <p>En choisissant un service, tu autorises le serveur à vérifier tes sorties et à conserver les notes pendant 15 minutes au maximum.</p>
    <div class="an-grid"><button type="button" data-check="strava">Vérifier Strava</button><button type="button" data-check="coros">Vérifier COROS</button></div>
    <p data-result aria-live="polite"></p>
    <a href="#athlete">Gérer mes connexions sportives</a>
    <label class="an-check" hidden><input type="checkbox" name="consent" required disabled>J’accepte de figer ces valeurs privées pour cette course jusqu’à mon arrivée ou son expiration.</label>
  </fieldset>`;
}

export function lockEntry(form, message = "") {
  const box = form.querySelector("[data-ability]");
  if (!box) return;
  const consent = form.elements.consent;
  consent.checked = false;
  consent.disabled = consent.parentElement.hidden = true;
  delete box.dataset.ticket;
  box.querySelector("[data-result]").textContent = message;
  box.querySelector("[data-lock]").textContent = "Réaliste verrouillé";
  form.querySelector(".hm-primary").disabled = !box.disabled;
}

export async function verifySport(button, signal) {
  const form = button.form,
    box = form.querySelector("[data-ability]");
  const provider = button.dataset.check;
  const choices = box.querySelectorAll("button");
  const fresh = () => box.isConnected && !box.disabled && !signal.aborted && box.dataset.pending === provider;
  box.dataset.pending = provider;
  lockEntry(form, "Vérification des sorties…");
  choices.forEach((b) => (b.disabled = true));
  try {
    const response = await fetch("/api/aneto", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await accountToken()) },
      body: JSON.stringify({ op: "qualify", provider, consent: true }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    });
    const data = await response.json();
    if (!fresh()) return;
    if (!response.ok) throw new Error(data.error);
    box.querySelector("[data-result]").textContent = requirement(data);
    if (!data.eligible || !data.ticket) return;
    box.dataset.ticket = data.ticket;
    box.querySelector("[data-lock]").textContent =
      "Profil vérifié · " + (provider === "strava" ? "Strava" : "COROS");
    form.elements.consent.disabled = form.elements.consent.parentElement.hidden = false;
    const timeout = setTimeout(() => {
      if (box.isConnected && box.dataset.ticket === data.ticket)
        lockEntry(form, "Vérification expirée. Actualise les données.");
    }, data.ttl);
    signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
  } catch (error) {
    if (fresh())
      lockEntry(
        form,
        error instanceof TypeError || error.name === "TimeoutError"
          ? "Connexion interrompue. Réessaie."
          : error.message,
      );
  } finally {
    choices.forEach((b) => (b.disabled = false));
  }
}

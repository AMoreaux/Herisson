import { currentClient } from "./auth.js";
import { accountId, accountToken } from "./access.js";
// Verified race levels and older imports use the profile storage scale.
export const skillScore = (level) => Math.round((level - 1) * 25);

export function sportButtons() {
  return `<div class="sport-links" role="group" aria-label="Connecter mes activités">
    <button type="button" data-provider="strava">Strava</button>
    <button type="button" data-provider="coros">COROS</button>
  </div>`;
}

export function requirement(data) {
  if (!data.linked) return "Relie ce service à ta fiche Athlète.";
  const missing = [
    ["climb", "montée"],
    ["descent", "descente"],
    ["endurance", "endurance"],
  ]
    .filter(([key]) => !data.scores[key])
    .map(([, label]) => label);
  if (!data.eligible)
    return `${data.count} sortie${data.count === 1 ? "" : "s"} sur 90 jours. Il faut trois sorties exploitables.${missing.length ? " Données manquantes en " + missing.join(", ") + "." : ""}`;
  const s = data.scores;
  return `${data.count} sorties · Montée ${skillScore(s.climb)}/100 · Descente ${skillScore(s.descent)}/100 · Endurance ${skillScore(s.endurance)}/100 · Technique commune 50/100 · ${s.vo2 ? "VO₂max " + s.vo2 : "Base aérobie commune"}.`;
}

const services = ["coros", "strava"];
const labels = { coros: "COROS", strava: "Strava" };
const metrics = ["climb", "descent", "endurance"];

export function athleteAlias(uid, storage) {
  try {
    const { alias } = JSON.parse((storage ?? localStorage).getItem("pyrenees3d.avatar.v1." + uid));
    return typeof alias === "string" ? alias.trim().slice(0, 24) : "";
  } catch {
    return "";
  }
}

// A saved preference only applies to the same live connection. It never grants
// eligibility. Try a second linked provider only if the first cannot qualify.
export function athleteSources(profile, statuses) {
  function priority(source) {
    const sync = profile?.[source + "_sync"];
    return sync?.link === statuses[source].link && Array.isArray(sync.fields)
      ? metrics.filter((k) => sync.fields.includes(k)).length
      : 0;
  }
  const last = (source) => Date.parse(statuses[source].lastRead) || 0;
  return services
    .filter((s) => statuses[s]?.link)
    .sort((a, b) => priority(b) - priority(a) || last(b) - last(a));
}

async function athlete(uid, signal) {
  const { accountCall } = await import("./coros.js");
  const statuses = {};
  const prefs = currentClient()
    .from("profil_physio")
    .select("coros_sync,strava_sync")
    .eq("user_id", uid)
    .maybeSingle();
  const [profile, ...results] = await Promise.allSettled([
    prefs,
    ...services.map((s) => accountCall(uid, { action: "status" }, signal, s)),
  ]);
  signal.throwIfAborted();
  results.forEach((result, i) => {
    if (result.status === "fulfilled") statuses[services[i]] = result.value;
  });
  const sources = athleteSources(profile.value?.data, statuses);
  const unavailable = results.some((result) => result.status === "rejected");
  return { sources, unavailable };
}

export function eligibilityMarkup(real) {
  return `<fieldset class="an-gate" data-ability ${real ? "" : "hidden disabled"}>
    <h3 data-lock>Fiche Athlète</h3>
    <p data-result aria-live="polite"></p>
    <div data-ratings role="group" hidden>
      <span>Montée<b></b></span><span>Descente<b></b></span><span>Endurance<b></b></span>
    </div>
    <label class="an-check" hidden><input type="checkbox" name="consent" required disabled>
      <span>J’autorise l’analyse de mes sorties des 90 derniers jours. Mes notes privées sont conservées 15 min, puis jusqu’à mon arrivée ou la fin de la course si je participe.</span></label>
    <a href="#athlete">Gérer ma fiche Athlète</a>
    <button data-retry type="button" hidden>Réessayer</button>
  </fieldset>`;
}

async function qualify(provider, signal) {
  const response = await fetch("/api/aneto", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + (await accountToken()) },
    body: JSON.stringify({ op: "qualify", provider, consent: true }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

export async function resolveAthlete(sources, signal, read = qualify) {
  const messages = [];
  for (const source of sources) {
    signal.throwIfAborted();
    try {
      const data = await read(source, signal);
      signal.throwIfAborted();
      if (data.eligible && data.ticket) return { source, data };
      messages.push(labels[source] + " · " + requirement(data));
    } catch (error) {
      signal.throwIfAborted();
      messages.push(
        labels[source] + " · " + (error.name === "Error" ? error.message : "Lecture indisponible. Réessaie."),
      );
    }
  }
  return { message: messages.join(" ") };
}

// One controller per form, including invitations and rematches. Credentials
// never leave this form or survive a change of account, consent or race mode.
export function bindAthlete(form, signal) {
  const box = form.querySelector("[data-ability]");
  if (!box) return;
  const consent = form.elements.consent;
  const submit = form.querySelector(".hm-primary");
  const title = box.querySelector("[data-lock]");
  const message = box.querySelector("[data-result]");
  const ratings = box.querySelector("[data-ratings]");
  const link = box.querySelector("a");
  const retry = box.querySelector("[data-retry]");
  const uid = accountId();
  let active,
    sources = [],
    grant,
    timer;
  function reset() {
    active?.abort();
    active = new AbortController();
    clearTimeout(timer);
    grant = null;
    ratings.hidden = true;
    ratings.removeAttribute("aria-label");
    ratings.querySelectorAll("b").forEach((value) => (value.textContent = ""));
    retry.hidden = true;
    submit.disabled = !box.disabled;
    return AbortSignal.any([signal, active.signal]);
  }
  const fresh = (stop) => !stop.aborted && form.isConnected && uid === accountId();
  function ready() {
    title.textContent = "Fiche Athlète · " + sources.map((s) => labels[s]).join(" et ");
    message.textContent = "Trois sorties avec montée, descente et endurance mesurables sont nécessaires.";
  }
  async function load() {
    box.hidden = box.disabled = form.elements.mode?.value === "strategie";
    const stop = reset();
    consent.checked = false;
    consent.disabled = consent.parentElement.hidden = true;
    sources = [];
    if (box.disabled) return;
    title.textContent = "Fiche Athlète";
    message.textContent = "Chargement des connexions…";
    link.textContent = "Gérer ma fiche Athlète";
    try {
      const profile = await athlete(uid, stop);
      if (!fresh(stop)) return;
      sources = profile.sources;
      if (!sources.length) {
        if (profile.unavailable) throw new Error();
        title.textContent = "Relie tes activités";
        message.textContent = "Connecte Strava ou COROS dans ta fiche Athlète pour courir en mode Réaliste.";
        link.textContent = "Connecter mes activités";
        return;
      }
      ready();
      consent.disabled = consent.parentElement.hidden = false;
    } catch {
      if (!fresh(stop)) return;
      message.textContent = "Connexions sportives indisponibles. Réessaie dans un instant.";
      retry.hidden = false;
    }
  }
  async function prepare() {
    const stop = reset();
    ready();
    if (!consent.checked || box.disabled) return;
    message.textContent = "Calcul des aptitudes de course…";
    try {
      const result = await resolveAthlete(sources, stop);
      if (!fresh(stop)) return;
      if (!result.data) {
        message.textContent = result.message;
        retry.hidden = false;
        return;
      }
      const { source, data } = result;
      title.textContent = "Prêt pour la course · " + labels[source];
      message.textContent =
        data.count +
        " sorties · " +
        (data.scores.vo2 ? "VO₂max " + data.scores.vo2 : "Base aérobie commune") +
        " · Technique 50/100";
      ratings.querySelectorAll("b").forEach((value, i) => {
        value.textContent = skillScore(data.scores[metrics[i]]) + "/100";
      });
      ratings.setAttribute("aria-label", requirement(data));
      ratings.hidden = false;
      grant = data.ticket;
      submit.disabled = false;
      timer = setTimeout(() => {
        if (!fresh(stop)) return;
        grant = null;
        message.textContent = "Tes aptitudes seront actualisées à l’inscription.";
      }, data.ttl);
    } catch {
      if (!fresh(stop)) return;
      retry.hidden = false;
      message.textContent = "Lecture interrompue. Réessaie.";
    }
  }
  form.addEventListener("input", (e) => {
    if (e.target.name === "mode") load();
    if (e.target === consent) prepare();
  });
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  retry.onclick = () => (consent.checked ? prepare() : load());
  load();
  return {
    async ticket() {
      if (!consent.checked || box.disabled || submit.disabled) return;
      if (!grant) await prepare();
      if (fresh(signal) && consent.checked && !box.disabled) return grant;
    },
    consumed() {
      clearTimeout(timer);
      grant = null;
    },
  };
}

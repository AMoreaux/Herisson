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
  if (!uid) return "";
  try {
    const { alias } = JSON.parse((storage ?? localStorage).getItem("pyrenees3d.avatar.v1." + uid));
    return typeof alias === "string" ? alias.trim().normalize("NFC") : "";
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

// Request a single-use ticket only when the runner confirms this entry.
export function confirmRealEntry(form, signal, join) {
  if (signal.aborted || form.querySelector("[data-real-entry]")) return;
  const uid = accountId();
  const dialog = document.createElement("dialog");
  dialog.className = "an-pair";
  dialog.dataset.realEntry = "";
  dialog.setAttribute("aria-labelledby", "real-entry-title");
  dialog.innerHTML = `<h2 id="real-entry-title">Rejoindre en mode Réaliste</h2>
    <p>Pour calculer tes aptitudes, le jeu analyse tes sorties Strava ou COROS des 90 derniers jours. Tes notes privées sont conservées 15 min, puis jusqu’à ton arrivée ou la fin de la course si tu participes.</p>
    <p data-result aria-live="polite" hidden></p>
    <a href="#athlete" hidden>Connecter mes activités</a>
    <button type="button" class="hm-primary">Autoriser et rejoindre</button>
    <button type="button" class="an-link" autofocus>Annuler</button>`;
  form.append(dialog);
  const allow = dialog.querySelector(".hm-primary");
  const message = dialog.querySelector("[data-result]");
  const link = dialog.querySelector("a");
  const controller = new AbortController();
  const stop = AbortSignal.any([signal, controller.signal]);
  const current = () => !stop.aborted && dialog.open && dialog.isConnected && uid === accountId();
  dialog.onclose = () => {
    controller.abort();
    dialog.remove();
  };
  dialog.querySelector(".an-link").onclick = () => dialog.close();
  signal.addEventListener("abort", () => dialog.close(), { once: true, signal: controller.signal });
  allow.onclick = async () => {
    if (!current() || allow.disabled) return;
    allow.disabled = true;
    message.hidden = false;
    message.textContent = "Vérification de tes sorties…";
    try {
      const { sources, unavailable } = await athlete(uid, stop);
      if (!current()) return;
      if (!sources.length) {
        if (unavailable) throw new Error();
        message.textContent = "Relie Strava ou COROS pour participer.";
        link.hidden = false;
        allow.hidden = true;
        return;
      }
      const result = await resolveAthlete(sources, stop);
      if (!current()) return;
      if (result.data) {
        dialog.close();
        return join(result.data.ticket);
      }
      message.textContent = result.message;
    } catch {
      if (!current()) return;
      message.textContent = "Connexions sportives indisponibles. Réessaie dans un instant.";
    }
    allow.disabled = false;
  };
  dialog.showModal();
}

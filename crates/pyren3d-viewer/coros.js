import { connect, connectStrava } from "./coros-client.js";
import { collect, CorosError, reader } from "../../supabase/functions/_shared/coros/data.js";
import { skillScore } from "./sport-import.js";
import { currentClient, hasCorosGrant, takeCorosGrant } from "./auth.js";
const fmt = (n) => n.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

// Import state lives only as long as this editor, including across tab changes.
let pending = null,
  preview = null,
  notice = "";
// Ephemeral, scoped to one account in this tab, including one-off imports.
let samples;
const currentScope = () => JSON.parse(window.pyren3dProfilInfo?.() || "{}").scope;
export function courseSamples() {
  if (!samples || samples.scope !== currentScope()) samples = undefined;
  return samples?.rows;
}

export function openSport(service) {
  if (!["strava", "coros"].includes(service)) return;
  window.pyren3dProfilOpen();
  const tab = document.getElementById("pf-tab-" + service);
  tab.click();
  tab.focus();
}
function closeSport() {
  document.querySelector("#profil-dialog .pf-close")?.click();
}

let provider = "coros";
const brand = () => (provider === "strava" ? "Strava" : "COROS");
const panel = () => document.getElementById("pf-" + provider);
function current(key) {
  const skill = ["climb", "descent", "endurance"].includes(key);
  return document.getElementById((skill ? "pf-skill-" : "pf-") + key)?.value || "";
}

// A saved selection can be empty after manual corrections. Only a new
// connection or a one-off import starts with all compatible COROS values.
export function selectActivityRow(row, old, service, fields) {
  if (row.previous === undefined) {
    if (fields !== null && (fields.length || service === "coros"))
      row.selected = fields.includes(row.key);
    else row.selected = service === "coros" || (!row.estimate && !old);
  } else if (row.previous !== old) {
    row.selected = false;
  }
  row.previous = old;
}

// The second highest lap peak is not the athlete's configured maximum.
// This also protects existing links that previously synced that estimate.
export function activityValues(data, service) {
  const rows = data.rows.flatMap((row) => {
    if (service === "coros" && row.key === "hrmax") return [];
    if (!["climb", "descent", "endurance"].includes(row.key)) return [row];
    const legacy = row.score === undefined;
    if (legacy && (!Number.isInteger(row.value) || row.value < 1 || row.value > 5)) return [];
    const value = legacy ? skillScore(row.value) : row.score;
    if (!Number.isInteger(value) || value < 0 || value > 100) return [];
    return [{ ...row, value, unit: "/100" }];
  });
  const result = { ...data, rows };
  if (service === "coros") result.peak = data.rows.find((row) => row.key === "hrmax")?.value;
  return result;
}

function showPreview(host) {
  const { rows, count, failed } = preview;
  host.innerHTML =
    '<div class="co-top"><div><h3>Comparer avec ma fiche</h3><p></p></div><button type="button" class="pf-secondary">Effacer l’aperçu</button></div>' +
    '<div class="co-head"><span>Donnée</span><span>Ma fiche</span><span>' +
    brand() +
    '</span></div><div class="co-list"></div>' +
    '<p class="co-help">Les aptitudes sont estimées sur 100 et ajustables au point près. Les tours retenus durent au moins 5 min avec 60 m de dénivelé net. Terrain, pauses et intensité peuvent fausser ces notes. Les champs choisis ici ne seront plus actualisés par Strava.</p>' +
    '<div class="co-bottom"><span>Vous pourrez vérifier le brouillon avant de l’enregistrer.</span><button type="button" class="pf-primary" data-pf="activity-apply"></button></div>';
  // Keep the measurements from the current draft visible during comparison.
  const metrics = document.createElement("dl");
  metrics.className = "co-metrics";
  for (const [key, title, unit] of [
    ["vo2max", "VO₂max", "ml/kg/min"], ["hrrest", "FC au repos", "bpm"], ["hrmax", "FC max", "bpm"],
  ]) {
    const value = current(key);
    if (!value) continue;
    const metric = document.createElement("div");
    const label = document.createElement("dt");
    const number = document.createElement("dd");
    label.textContent = title;
    number.textContent = value + " " + unit;
    metric.append(label, number);
    metrics.append(metric);
  }
  if (metrics.childElementCount) host.prepend(metrics);
  host.querySelector(".co-top button").onclick = () => {
    preview = null;
    render();
  };
  if (provider === "coros") {
    const hint = document.createElement("p");
    hint.className = "co-help";
    hint.textContent =
      (preview.peak ? "Pic observé sur plusieurs sorties · " + fmt(preview.peak) + " bpm. " : "") +
      "COROS ne transmet pas votre FC max configurée. Vérifiez le champ FC maximale de votre fiche.";
    host.querySelector(".co-head").before(hint);
    if (!rows.length) {
      host.querySelector(".co-head").remove();
      host.querySelector(".co-list + .co-help").remove();
      host.querySelector(".co-bottom").remove();
      return;
    }
  }
  if (provider === "strava")
    host.querySelector(".co-help").textContent =
      "Powered by Strava · Montée et descente estimées sur 100 à partir de séquences de 5, 10 ou 15 min et au moins 60 m de dénivelé net. Un champ choisi ici ne sera plus actualisé par COROS.";
  if (!rows.length && provider === "strava") {
    host.querySelector(".co-head").remove();
    host.querySelector(".co-help").textContent =
      "Pas assez de mesures exploitables. Il faut au moins deux sorties avec fréquence cardiaque ou trois courses de 10 min ou plus sur 90 jours.";
  }
  host.querySelector(".co-top p").textContent =
    count +
    " sortie" +
    (count === 1 ? "" : "s") +
    " sur 90 jours" +
    (failed ? " · Import partiel, certaines données sont indisponibles." : "");
  const action = host.querySelector("[data-pf=activity-apply]");
  if (preview.link) {
    action.dataset.v = preview.link;
    host.querySelector(".co-bottom span").textContent =
      "Une fois enregistrés, les champs cochés pourront être actualisés en un clic.";
  }
  const update = () => {
    const n = rows.filter((r) => r.selected).length;
    action.disabled = !n;
    action.textContent = n
      ? "Appliquer " + n + " valeur" + (n === 1 ? "" : "s")
      : "Choisir des valeurs";
  };
  const fields = preview.link && preview.link === preference?.link ? chosen() : null;
  for (const row of rows) {
    const old = current(row.key);
    const label = document.createElement("label");
    label.className = "co-row";
    label.innerHTML =
      '<input type="checkbox"><span><strong></strong><small></small></span><span class="co-old"></span><b></b>';
    const checkbox = label.querySelector("input");
    checkbox.id = "co-" + row.key;
    checkbox.setAttribute("aria-label", "Retenir " + row.label);
    checkbox.value = String(row.value);
    selectActivityRow(row, old, provider, fields);
    checkbox.checked = row.selected;
    checkbox.onchange = () => {
      row.selected = checkbox.checked;
      update();
    };
    label.querySelector("strong").textContent = row.label;
    label.querySelector("small").textContent = row.why;
    const oldHR = row.key === "threshold" && old && !old.includes(":");
    if (row.key === "threshold" && !oldHR)
      label.querySelector("small").textContent = "Allure estimée par COROS";
    const unit = oldHR ? "bpm" : row.unit;
    label.querySelector(".co-old").textContent = old ? old + " " + unit : "Non saisi";
    label.querySelector("b").textContent =
      (typeof row.value === "number" ? fmt(row.value) : row.value) + " " + row.unit;
    if (row.unit === "/100") {
      for (const [selector, value] of [[".co-old", old], ["b", row.value]]) {
        if (value === "") continue;
        const bar = document.createElement("progress");
        bar.max = 100;
        bar.value = Number(value);
        bar.setAttribute("aria-hidden", "true");
        label.querySelector(selector).append(bar);
      }
    }
    host.querySelector(".co-list").append(label);
  }
  update();
  return action;
}

function introduction(host) {
  if (provider === "strava") {
    host.innerHTML =
      '<div class="co-intro"><div class="co-mark"><svg viewBox="0 0 48 48" width="46" height="46" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 35 17 13 24 24 31 16 44 35H4ZM12 22l6 2 4-3M29 27l4 2 4-3"/></svg></div>' +
      "<div><h3>Utiliser mes sorties Strava</h3><p>Comparez vos 90 derniers jours de course avec votre fiche et choisissez les valeurs à reprendre.</p></div></div>" +
      '<div class="co-cards"><div><strong>Endurance et FC maximale observée</strong><p>Jusqu’à 40 courses et trails en extérieur. Les activités « Moi uniquement » sont exclues.</p></div>' +
      "<div><strong>Montée et descente</strong><p>Analyse du temps et de l’altitude sur vos six parcours les plus vallonnés. Aucun tracé GPS enregistré.</p></div></div>" +
      '<p class="co-help">En connectant Strava, vous autorisez Pyrénées 3D à conserver un accès chiffré en lecture seule dans votre compte. Actualisation à la demande. Déconnexion à tout moment.</p>' +
      '<div class="co-bottom"><span role="status"></span><button type="button"></button></div>';
    return;
  }
  host.innerHTML =
    '<div class="co-intro"><div class="co-mark"><svg viewBox="0 0 56 56" width="48" height="48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="11" y="11" width="34" height="34" rx="12"/><path d="M18 11 20 3h16l2 8M18 45l2 8h16l2-8M17 29h6l4-9 5 15 3-6h4M49 22v7"/></svg></div>' +
    "<div><h3>Utiliser mes données COROS</h3><p>Les mesures disponibles sont sélectionnées par défaut. Renseignez la FC maximale de votre montre sur la fiche.</p></div></div>" +
    '<div class="co-cards"><div><strong>Physiologie</strong><p>Poids, âge, VO₂max, allure au seuil et FC de repos sur 14 jours.</p></div>' +
    "<div><strong>Expérience en trail</strong><p>Jusqu’à 40 courses sur 90 jours et les tours de 6 sorties pour estimer l’endurance, la montée et la descente.</p></div></div>" +
    '<p class="co-help">Lecture à la demande. Les activités et le jeton restent en mémoire le temps de l’import. Seules les valeurs choisies peuvent être enregistrées avec la fiche, selon votre accord.</p>' +
    '<div class="co-bottom"><span role="status"></span><button type="button"></button></div>';
}

let owner = "",
  preference = null,
  connection = null;
const labels = {
  age: "Âge",
  mass: "Poids",
  hrrest: "FC de repos",
  hrmax: "FC max",
  vo2max: "VO₂max",
  threshold: "Allure au seuil",
  climb: "Montée",
  descent: "Descente",
  endurance: "Endurance",
};
function chosen() {
  return connection?.link && preference?.link === connection.link
    ? preference.fields.filter(
        (key) => Object.hasOwn(labels, key) && (provider !== "coros" || key !== "hrmax"),
      )
    : [];
}

export async function accountCall(uid, body, signal, service = "coros") {
  const client = currentClient();
  const session = (await client?.auth.getSession())?.data?.session;
  if (!uid || session?.user?.id !== uid) throw new CorosError("Reconnectez-vous à Pyrénées 3D.");
  signal.throwIfAborted();
  const { data, error } = await client.functions.invoke(service, {
    body,
    headers: { Authorization: "Bearer " + session.access_token },
    signal: AbortSignal.any([signal, AbortSignal.timeout(["read", "calibrate"].includes(body.action) ? 110000 : 25000)]),
  });
  signal.throwIfAborted();
  if (error) {
    const code = await error.context
      ?.json?.()
      .then((d) => d.error)
      .catch(() => null);
    const name = service === "strava" ? "Strava" : "COROS";
    const messages = {
      scope: "Lecture des activités non autorisée. Déconnectez puis reconnectez Strava.",
      rate_limit: "Limite de lecture Strava atteinte. Réessayez plus tard.",
      revoke_failed: "Déconnexion non confirmée par Strava. Réessayez.",
      configuration: "La connexion " + name + " n’est pas encore configurée.",
      reconnect: "Autorisation expirée. Reconnectez " + name + ".",
      busy: "Une autre actualisation est en cours. Réessayez dans un instant.",
      login: "Reconnectez-vous à Pyrénées 3D.",
      oauth_failed: "Connexion refusée par " + name + ". Relancez l’autorisation.",
    };
    throw new CorosError(
      messages[code] || "Connexion au service " + name + " indisponible. Réessayez.",
      code,
    );
  }
  return data;
}

async function start(task) {
  if (pending) return;
  if (globalThis.isSecureContext === false) {
    notice = "Ouvrez Pyrénées 3D en HTTPS ou sur localhost pour utiliser " + brand() + ".";
    render();
    return;
  }
  const scope = currentScope();
  if (provider === "coros" && task !== "status") samples = undefined;
  const controller = new AbortController();
  const signal = controller.signal;
  pending = controller;
  notice =
    {
      status: "Vérification de la connexion…",
      disconnect: "Déconnexion…",
      read: "Lecture des données " + brand() + "…",
      sync: "Actualisation de la fiche…",
    }[task] || "Connexion à " + brand() + "…";
  render();
  const status = (text) => {
    if (signal.aborted) return;
    notice = text;
    const node = panel()?.querySelector("[role=status]");
    if (node) node.textContent = text;
  };
  const call = async (action, extra = {}) => {
    signal.throwIfAborted();
    if (action === "link" || action === "disconnect") {
      const button = panel()?.querySelector(".co-bottom button");
      if (button) {
        button.disabled = true;
        button.textContent = "Enregistrement…";
      }
    }
    const data = await accountCall(owner, { action, ...extra }, signal, provider);
    signal.throwIfAborted();
    connection = {
      link: data.link,
      lastRead: data.lastRead,
      client: data.client ?? connection?.client,
    };
    if (action === "link") render();
    return data;
  };
  let autoAction;
  try {
    if (task === "status" || task === "disconnect") {
      await call(task, task === "disconnect" ? { link: connection.link } : {});
      notice = task === "disconnect" ? brand() + " déconnecté. Votre fiche est conservée." : "";
      return;
    }
    let data;
    if (task === "once") {
      const token = takeCorosGrant(owner);
      const read = token
        ? reader("https://mcpeu.coros.com", token, signal)
        : await connect(signal, status);
      data = await collect(read, signal, status);
    } else {
      if (task === "link") {
        const save = (params) => call("link", { ...params, consent: true });
        if (provider === "strava")
          await save(await connectStrava(connection.client, signal, status));
        else await connect(signal, status, save);
      }
      signal.throwIfAborted();
      data = await call("read", { link: connection.link });
    }
    signal.throwIfAborted();
    preview = activityValues(data, provider);
    if (
      provider === "coros" &&
      !data.failed &&
      data.observations?.length >= 3 &&
      Number.isInteger(scope) &&
      scope === currentScope()
    ) {
      samples = { scope, rows: data.observations };
    }
    notice = "";
    // Only a complete response for the explicitly selected fields may be
    // saved directly. Missing data, a changed draft or a hidden tab => review.
    const fields = chosen();
    if (task === "sync") {
      if (
        !data.failed &&
        fields.length > 0 &&
        fields.every((key) => preview.rows.some((row) => row.key === key))
      )
        autoAction = "activity-sync";
      else preview.review = true;
    } else if (provider === "coros" && !data.failed && (task === "link" || task === "once")) {
      autoAction = "activity-prefill";
    }
  } catch (e) {
    if (signal.aborted) return;
    if (e.status === "reconnect") connection = provider === "strava" ? null : { link: null };
    if (e.status === "busy") connection = null;
    notice =
      task === "status"
        ? provider === "strava"
          ? "Connexion Strava indisponible. Vérifiez la configuration du service."
          : "Connexion durable indisponible. Import ponctuel possible."
        : e instanceof CorosError
          ? e.message
          : "Connexion impossible. Vérifiez le réseau et réessayez.";
  } finally {
    if (pending === controller) {
      pending = null;
      const button = render();
      if (autoAction && button && !button.disabled) {
        button.dataset.pf = autoAction;
        button.click();
        button.dataset.pf = "activity-apply";
      }
    }
  }
}

function render() {
  const host = panel();
  if (!host || host.hidden) return;
  if (preview) {
    const button = showPreview(host);
    if (preview.review)
      host.querySelector(".co-top p").textContent =
        "Données incomplètes. Vérifiez les valeurs avant de les appliquer.";
    return button;
  }
  introduction(host);
  const footer = host.querySelector(".co-bottom");
  const help = host.querySelector(".co-help");
  const info = host.querySelector("[role=status]");
  const button = footer.querySelector("button");
  const main = (label, task) => {
    button.className = "pf-primary";
    button.textContent = label;
    button.onclick = () => start(task);
  };
  const secondary = (parent, label, fn) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pf-secondary";
    b.textContent = label;
    b.onclick = fn;
    parent.append(b);
  };
  if (connection?.link) {
    host.classList.add("co-linked");
    host.querySelector("h3").textContent = brand() + " connecté";
    host.querySelector(".co-intro p").textContent = connection.lastRead
      ? "Dernière lecture le " +
        new Date(connection.lastRead).toLocaleString("fr-FR", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "Connecté à votre compte Pyrénées 3D";
    const fields = chosen();
    const cards = host.querySelector(".co-cards");
    cards.className = "co-selection";
    cards.innerHTML = "<strong></strong><div></div>";
    cards.firstChild.textContent = fields.length
      ? "Champs actualisés en un clic"
      : "Comparer mes données " + brand();
    for (const key of fields) {
      const tag = document.createElement("span");
      tag.textContent = labels[key];
      cards.lastChild.append(tag);
    }
    help.textContent = fields.length
      ? "Actualiser enregistre directement ces valeurs. Une correction manuelle retire le champ de la liste." +
        (provider === "coros" ? " La FC maximale se règle sur la fiche." : "")
      : "Vérifiez les valeurs avant de les appliquer. Enregistrez votre fiche pour mémoriser votre sélection.";
    if (!pending) {
      secondary(host.querySelector(".co-intro"), "Déconnecter", () => {
        info.textContent = "Supprimer la connexion et garder la fiche ?";
        button.textContent = "Confirmer la déconnexion";
        button.onclick = () => start("disconnect");
        footer.querySelector(".pf-secondary")?.remove();
        secondary(footer, "Annuler", render);
      });
      if (fields.length) secondary(footer, "Choisir les champs", () => start("read"));
    }
    main(
      fields.length ? "Actualiser ma fiche" : "Comparer mes données",
      fields.length ? "sync" : "read",
    );
    info.textContent = notice || "Lecture à la demande uniquement.";
  } else {
    host.classList.remove("co-linked");
    if (provider === "strava") {
      if (!owner) {
        const signedIn = JSON.parse(window.pyren3dAuthState?.() || "{}").auth === "signed_in";
        button.className = "pf-primary";
        if (signedIn) {
          button.remove();
          notice =
            "En attente de la fiche en ligne. Si le service reste indisponible, réessayez plus tard.";
        } else {
          button.textContent = "Me connecter à Pyrénées 3D";
          button.onclick = () => {
            closeSport();
            window.pyren3dOpenAuth();
          };
          notice = "Connectez-vous à Pyrénées 3D, puis rouvrez Strava pour autoriser la lecture.";
        }
      } else if (connection?.client) {
        main("Connecter Strava", "link");
      } else {
        main("Réessayer", "status");
      }
    } else if (hasCorosGrant(owner)) {
      main("Importer mes sorties", "once");
      help.textContent = "Utilise ta connexion COROS pour remplir le brouillon de ta fiche. Tu choisis ensuite les valeurs à enregistrer.";
      if (connection && !pending) secondary(footer, "Connecter et mémoriser", () => start("link"));
    } else if (connection && owner) {
      help.textContent =
        "En connectant COROS, vous autorisez Pyrénées 3D à conserver un accès chiffré dans votre compte Supabase pour vos prochaines actualisations. Vous pouvez le supprimer à tout moment.";
      main("Connecter et mémoriser", "link");
      if (!pending) secondary(footer, "Importer une fois", () => start("once"));
    } else {
      main("Connecter COROS", "once");
      if (owner && !pending) secondary(footer, "Réessayer", () => start("status"));
      if (!owner) help.textContent += " Connectez-vous à Pyrénées 3D pour mémoriser la connexion.";
    }
    info.textContent = notice || (provider === "coros" && hasCorosGrant(owner)
      ? "Import ponctuel. Connecter et mémoriser conserve un accès chiffré pour les prochaines actualisations."
      : "Autorisation dans une fenêtre " + brand() + ".");
  }
  if (pending) {
    button.className = "pf-secondary";
    button.textContent = "Annuler";
    button.onclick = () => {
      pending?.abort();
      pending = null;
      notice = "Import annulé. Vous pouvez fermer la fenêtre " + brand() + ".";
      render();
    };
  }
}

export function activityPanel(reset, uid = "", sync = "null", service = "coros") {
  if (reset || owner !== uid || provider !== service) {
    pending?.abort();
    pending = null;
    preview = null;
    notice = "";
    connection = null;
    preference = null;
    owner = uid;
    panel()?.replaceChildren();
    if (reset) {
      return;
    }
    provider = service;
  }
  preference = JSON.parse(sync);
  if (owner && !connection && !pending && !preview) {
    start("status");
    return;
  }
  render();
}

// Only static, public route data is available here, without any account code.
import { catalogue, selectEntries, types, escape, distance, climb } from "./itineraries.js";

import { savedLanguage } from "./language.js";
import { createTranslator, localizePage } from "./locales/translate.js";
import common from "./locales/common.js";

const language = savedLanguage();
if (language !== "fr") localizePage(document, createTranslator(common))(language);

const results = document.querySelector("section");
const count = document.querySelector("h2");
const search = document.querySelector("input");
const range = document.querySelector("select");
const retry = document.querySelector("#retry");

// A navigation fallback keeps the original address, including a race link.
// Reload it explicitly: changing only a hash would leave the reader open.
if (location.pathname !== "/offline.html" && !location.search.startsWith("?aventure=")) {
  retry.onclick = event => {
    event.preventDefault();
    location.reload();
  };
}

function connection() {
  document.querySelector("#network").textContent = navigator.onLine ? "Catalogue local" : "Hors connexion";
  retry.textContent = navigator.onLine ? "Retour au jeu" : "Réessayer la connexion";
}
window.addEventListener("online", connection);
window.addEventListener("offline", connection);
connection();

// This hint controls visibility only. The catalogue never reads credentials
// or saves. The game checks the session and owner again before opening.
const lastAccount = "pyren3d.aventure.last-account";
const resume = document.getElementById("adventure-cache");
function canOfferResume() {
  try {
    return lastAccount in localStorage;
  } catch {
    return false;
  }
}
async function offerAdventure() {
  if (!canOfferResume()) {
    resume.hidden = true;
    return;
  }
  resume.hidden = false;
  for (const name of (await caches.keys()).reverse()) {
    const version = /^pyrenees3d-adventure-([a-f0-9]{24})$/.exec(name)?.[1];
    if (!version) continue;
    const cache = await caches.open(name);
    const marker = await cache.match("/adventure-cache.json");
    if (!marker) continue;
    const data = await marker.json();
    const keys = new Set((await cache.keys()).map(key => key.url));
    if (data.accountRequired !== true || version !== data.version || !data.files.every(file => keys.has(location.origin + file.path))) continue;
    const link = document.createElement("a");
    link.href = "/index.html?aventure=" + version + "#aventure";
    link.textContent = "Reprendre Aventure sur le terrain de base";
    resume.replaceChildren(link);
    return;
  }
}
// The page that requested the bundle may already be gone by the time the
// worker writes its final marker. Check again after those writes settle.
navigator.serviceWorker?.addEventListener("message", event => {
  if (event.data?.type === "adventure-checked") offerAdventure().catch(() => {});
});
navigator.serviceWorker?.controller?.postMessage({ type: "check-adventure" });
window.addEventListener("storage", event => {
  if (!event.key || event.key === lastAccount) offerAdventure().catch(() => {});
});
window.addEventListener("pageshow", event => {
  if (event.persisted) offerAdventure().catch(() => {});
});
offerAdventure().catch(() => {});

try {
  const entries = await catalogue();
  function paint() {
    const matches = selectEntries(entries, { query: search.value, range: range.value });
    count.textContent = matches.length > 1 ? matches.length + " parcours" : matches.length ? "1 parcours" : "Aucun parcours";
    results.innerHTML = matches.map(r => `<article>
      <div><strong translate="no">${escape(r.dest)}</strong><small>Depuis ${escape(r.from)}</small>
        <small>${types[r.kind]} · ${escape(r.grade)}</small></div>
      <div>${distance(r.m)}<small>${climb(r.up)}</small></div>
    </article>`).join("");
  }
  search.oninput = range.onchange = paint;
  paint();
} catch {
  count.textContent = "Catalogue indisponible. Rouvre le jeu une fois en ligne.";
}

// Only static, public route data is available here, without any account code.
import { catalogue, selectEntries, types, escape, distance, climb } from "./itineraries.js";

const results = document.querySelector("section");
const count = document.querySelector("h2");
const search = document.querySelector("input");
const range = document.querySelector("select");
const retry = document.querySelector("#retry");

// A navigation fallback keeps the original address, including a race link.
// Reload it explicitly: changing only a hash would leave the reader open.
if (location.pathname !== "/offline.html") {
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

try {
  const entries = await catalogue();
  function paint() {
    const matches = selectEntries(entries, { query: search.value, range: range.value });
    count.textContent = matches.length > 1 ? matches.length + " parcours" : matches.length ? "1 parcours" : "Aucun parcours";
    results.innerHTML = matches.map(r => `<article>
      <div><strong>${escape(r.dest)}</strong><small>Depuis ${escape(r.from)}</small>
        <small>${types[r.kind]} · ${escape(r.grade)}</small></div>
      <div>${distance(r.m)}<small>${climb(r.up)}</small></div>
    </article>`).join("");
  }
  search.oninput = range.onchange = paint;
  paint();
} catch {
  count.textContent = "Catalogue indisponible. Rouvre le jeu une fois en ligne.";
}
